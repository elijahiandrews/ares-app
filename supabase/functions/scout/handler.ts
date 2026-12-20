// Source for the `scout` Edge Function. Bundled into index.js by `npm run build:functions`.
// POST {} with the user's token -> finds leads in the user's ZIPs and saves them to their leads (row-level security applies).
import { scoutDetroit, type ScoutLead } from "../../../packages/engine/src/sources/detroitLeads";
import { deskIdFrom, viewerRefusal } from "../_shared/auth";
import { countyFetch } from "../_shared/countyCache";
import { hasAccess, NO_ACCESS } from "../_shared/db";
import { isDetroitZip, scoutZip } from "../_shared/marketLeads";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });

declare const Deno: { env: { get(k: string): string | undefined } };
const env = (k: string) => (typeof Deno !== "undefined" ? Deno.env.get(k) : undefined) ?? "";

export async function handle(req: Request): Promise<Response> {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  const auth = req.headers.get("Authorization") ?? "";
  const url = env("SUPABASE_URL"), anon = env("SUPABASE_ANON_KEY");
  const h = { Authorization: auth, apikey: anon };
  try {
    const who = await deskIdFrom(req);
    if (!who) return json({ error: "Sign in again to run Scout." }, 401);
    const viewOnly = viewerRefusal(who);
    if (viewOnly) return viewOnly;
    const userId = who.deskId; // a teammate scans for the desk they joined
    if (!(await hasAccess(userId))) return json({ error: NO_ACCESS }, 402);
    const p = await fetch(`${url}/rest/v1/profiles?id=eq.${userId}&select=markets`, { headers: h, signal: AbortSignal.timeout(5000) });
    const zips = p.ok ? (((await p.json()) as { markets: string[] | null }[])[0]?.markets ?? []) : [];
    if (!zips.length) return json({ error: "Add your ZIP codes in Settings first." }, 400);

    const county = countyFetch(20000);
    const picked = zips.slice(0, 10);
    const detroit = picked.filter(isDetroitZip);
    // Detroit ZIPs in one county query; every other ZIP from the parcel records already loaded for its market
    const found: ScoutLead[] = detroit.length ? await scoutDetroit(detroit, new Date(), county) : [];
    for (const z of picked.filter((z) => !isDetroitZip(z))) found.push(...(await scoutZip(z, county)));
    const seen = new Set<string>();
    const leads = found.filter((l) => !seen.has(l.parcel_id) && !!seen.add(l.parcel_id));
    for (let i = 0; i < leads.length; i += 500) {
      const r = await fetch(`${url}/rest/v1/leads?on_conflict=user_id,parcel_id`, {
        method: "POST",
        headers: { ...h, "Content-Type": "application/json", Prefer: "resolution=merge-duplicates,return=minimal" },
        body: JSON.stringify(leads.slice(i, i + 500).map((l) => ({ ...l, user_id: userId }))),
        signal: AbortSignal.timeout(15000),
      });
      if (!r.ok) {
        console.error("scout save failed", r.status, await r.text());
        return json({ error: "Scout found leads but couldn't save them. Try again." }, 500);
      }
    }
    return json({ found: leads.length, zips, countyAsOf: county.staleSince() });
  } catch (e) {
    console.error("scout failed", e instanceof Error ? e.message : String(e));
    return json({ error: "Detroit's county records aren't answering right now. Your saved leads are still here. Try Scout again in a few minutes.", countyDown: true }, 502);
  }
}
