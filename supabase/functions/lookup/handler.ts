// Source for the `lookup` Edge Function. Bundled into index.js by `npm run build:functions`.
// POST { address } -> the three answers (DealAnswer) from live Detroit county data.
import { answer, boxFromProfile, scoreBuyBox, type BoxLead, type BuyBox, type BuyBoxProfile, type NetworkBuyer } from "../../../packages/engine/src/index";
import { fetchDetroitSales, findDetroitParcel, normalizeAddress, type DetroitParcel } from "../../../packages/engine/src/sources/detroit";
import { deskIdFrom, userIdFrom } from "../_shared/auth";
import { countyFetch } from "../_shared/countyCache";
import { fromCron } from "../_shared/cron";
import { rpc } from "../_shared/db";
import { findMarketParcel, liveMarkets, marketForAddress, marketSalesNear, marketSource, valueOptionsFor } from "../_shared/markets";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });

// Used when the caller isn't signed in or hasn't finished onboarding.
const DEFAULT_BOX: BuyBox = { strategy: "wholesale", buyerPercentOfArv: 0.7, minFee: 10000 };

declare const Deno: { env: { get(k: string): string | undefined } };
const env = (k: string) => (typeof Deno !== "undefined" ? Deno.env.get(k) : undefined) ?? "";

/** The signed-in user (from their own token) and their buy box. Row-level security applies. */
type Level = "light" | "medium" | "heavy";
const DEFAULT_RATES = { light: 25, medium: 40, heavy: 60 };

async function callerBox(req: Request, level: Level): Promise<{ userId: string | null; box: BuyBox; network: NetworkBuyer[] }> {
  const auth = req.headers.get("Authorization") ?? "";
  const url = env("SUPABASE_URL"), anon = env("SUPABASE_ANON_KEY");
  const fallback = { userId: null, box: { ...DEFAULT_BOX, rehabPerSqft: DEFAULT_RATES[level], rehabLevel: level }, network: [] };
  if (!auth || !url || !anon) return fallback;
  try {
    const who = await deskIdFrom(req);
    if (!who) return fallback;
    const userId = who.deskId; // a teammate prices with the desk owner's buy box and buyers
    const h = { headers: { Authorization: auth, apikey: anon }, signal: AbortSignal.timeout(5000) };
    const [r, n] = await Promise.all([
      fetch(`${url}/rest/v1/profiles?id=eq.${userId}&select=strategy,mode,buyer_percent_of_arv,min_fee,price_min,price_max,max_budget,sqft_min,sqft_max,year_built_min,rehab_light,rehab_medium,rehab_heavy`, h),
      fetch(`${url}/rest/v1/buyer_contacts?select=id,name,phone,email,zips,max_price,do_not_contact`, h),
    ]);
    const p = r.ok ? ((await r.json()) as (BuyBoxProfile & { strategy: string | null })[])[0] : undefined;
    const rows = n.ok ? ((await n.json()) as { id: string; name: string; phone: string | null; email: string | null; zips: string[] | null; max_price: number | null; do_not_contact: boolean }[]) : [];
    const network: NetworkBuyer[] = rows.map((b) => ({ id: b.id, name: b.name, phone: b.phone, email: b.email, zips: b.zips ?? [], maxPrice: b.max_price, doNotContact: b.do_not_contact }));
    if (!p?.strategy) return { userId, box: fallback.box, network };
    return { userId, network, box: boxFromProfile(p, level) };
  } catch {
    return fallback;
  }
}

/** Keep a record of the search for the user (their history, and for the agents later). */
async function saveSearch(req: Request, row: Record<string, unknown>) {
  const url = env("SUPABASE_URL"), anon = env("SUPABASE_ANON_KEY");
  try {
    await fetch(`${url}/rest/v1/searches`, {
      method: "POST",
      headers: {
        Authorization: req.headers.get("Authorization") ?? "",
        apikey: anon,
        "Content-Type": "application/json",
        Prefer: "return=minimal",
      },
      body: JSON.stringify(row),
      signal: AbortSignal.timeout(5000),
    });
  } catch {
    // history is best-effort; never fail the lookup over it
  }
}

/**
 * County parcel server down? Any earlier search of this address (by anyone) already recorded the
 * house's public facts: address, ZIP, size, year built, location. Use those. Users' numbers stay private.
 */
async function parcelFromPastSearches(address: string): Promise<DetroitParcel | null> {
  const url = env("SUPABASE_URL"), key = env("SUPABASE_SERVICE_ROLE_KEY");
  const n = normalizeAddress(address).replace(/[%_*,()]/g, "");
  if (!url || !key || !/^\d+\s+\S/.test(n)) return null;
  try {
    const r = await fetch(`${url}/rest/v1/searches?address=ilike.${encodeURIComponent(n + "*")}&select=answer->subject&order=created_at.desc&limit=1`, {
      headers: { apikey: key, Authorization: `Bearer ${key}` },
      signal: AbortSignal.timeout(3000),
    });
    const row = r.ok ? ((await r.json()) as { subject: { address: string; zip: string; sqft: number; yearBuilt?: number; lat?: number | null; lng?: number | null } | null }[])[0] : null;
    const sub = row?.subject;
    if (!sub?.address || !sub.sqft) return null;
    return {
      parcelId: "",
      address: sub.address,
      zip: sub.zip,
      sqft: sub.sqft,
      yearBuilt: sub.yearBuilt ?? null,
      location: sub.lat != null && sub.lng != null ? { lat: sub.lat, lng: sub.lng } : null,
    };
  } catch {
    return null;
  }
}

const BOX_FIELDS = "strategy,mode,buyer_percent_of_arv,min_fee,price_min,price_max,max_budget,sqft_min,sqft_max,year_built_min,rehab_light,rehab_medium,rehab_heavy";

/**
 * Buy box, server side (Scale Plan fix C): score the user's valued leads here instead of downloading them all.
 * Runs with the caller's own token, so row-level security limits it to their leads.
 * box_preview { box }: how many fit, typical max offer, top reasons the rest miss, leads still waiting.
 * box_rescore: re-check every valued lead against the saved buy box and save the changed ones (rescore_leads).
 */
async function buyBox(req: Request, action: "box_preview" | "box_rescore", draft: Partial<BuyBoxProfile> | undefined): Promise<Response> {
  const auth = req.headers.get("Authorization") ?? "";
  const url = env("SUPABASE_URL"), anon = env("SUPABASE_ANON_KEY");
  const who = await deskIdFrom(req);
  if (!who || !url || !anon) return json({ error: "Sign in again to use your buy box." }, 401);
  if (action === "box_rescore" && who.deskId !== who.userId) return json({ error: "Only the account owner changes the buy box." }, 403);
  const userId = who.deskId;
  const h = { Authorization: auth, apikey: anon };
  const get = async <T>(path: string, extra: Record<string, string> = {}) => {
    const r = await fetch(`${url}/rest/v1/${path}`, { headers: { ...h, ...extra }, signal: AbortSignal.timeout(15000) });
    if (!r.ok) throw new Error(`${path.split("?")[0]} ${r.status}`);
    return r;
  };
  const saved = ((await (await get(`profiles?id=eq.${userId}&select=${BOX_FIELDS}`)).json()) as BuyBoxProfile[])[0];
  if (!saved) return json({ error: "Finish setting up your account first." }, 400);
  const profile = { ...saved, ...(action === "box_preview" ? draft ?? {} : {}) } as BuyBoxProfile;

  const rows: BoxLead[] = [];
  for (let from = 0; from < 100000; from += 1000) {
    const r = await get(`leads?select=id,arv_low,rehab,sqft,comps,max_offer,fits_box,price_note&priced_at=not.is.null&arv_low=not.is.null&status=neq.dismissed&order=id`, { Range: `${from}-${from + 999}` });
    const page = (await r.json()) as BoxLead[];
    rows.push(...page);
    if (page.length < 1000) break;
  }
  const score = scoreBuyBox(rows, profile);

  if (action === "box_preview") {
    const c = await get(`leads?select=id&priced_at=is.null&status=neq.dismissed`, { Prefer: "count=exact", Range: "0-0" });
    const waiting = Number(c.headers.get("content-range")?.split("/")[1] ?? 0) || 0;
    return json({ total: score.total, fit: score.fit, typical: score.typical, misses: score.misses, waiting });
  }
  let saved_ = 0;
  for (let i = 0; i < score.changed.length; i += 1000) {
    const r = await fetch(`${url}/rest/v1/rpc/rescore_leads`, {
      method: "POST",
      headers: { ...h, "Content-Type": "application/json" },
      body: JSON.stringify({ rows: score.changed.slice(i, i + 1000) }),
      signal: AbortSignal.timeout(20000),
    });
    if (!r.ok) return json({ error: "Saved your buy box, but couldn't re-check your leads. Your agents will pick it up on their next run.", fit: score.fit }, 500);
    saved_ += Number(await r.json()) || 0;
  }
  return json({ total: score.total, fit: score.fit, changed: saved_ });
}

export async function handle(req: Request): Promise<Response> {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "Use POST with { address }." }, 405);

  let address = "";
  let level: Level = "medium";
  let warmZips: string[] = [];
  try {
    const b = (await req.json()) as { address?: unknown; rehabLevel?: unknown; warmZips?: unknown; action?: unknown; box?: Partial<BuyBoxProfile> };
    if (b.action === "box_preview" || b.action === "box_rescore") {
      try {
        return await buyBox(req, b.action, b.box);
      } catch (e) {
        console.error("buy box failed", e instanceof Error ? e.message : String(e));
        return json({ error: "Couldn't check your leads just now. Try again in a minute." }, 500);
      }
    }
    address = String(b.address ?? "");
    if (b.rehabLevel === "light" || b.rehabLevel === "heavy") level = b.rehabLevel;
    if (Array.isArray(b.warmZips)) warmZips = b.warmZips.map(String).filter((z) => /^482\d{2}$/.test(z)).slice(0, 5);
  } catch {
    return json({ error: "Send JSON like { \"address\": \"303 Marston\" }." }, 400);
  }
  // Scheduled job: refresh saved county sales for these ZIPs so users never wait on the county.
  if (warmZips.length) {
    if (!(await fromCron(req))) return json({ error: "Not allowed." }, 403);
    const warmed: string[] = [];
    for (const z of warmZips) {
      try {
        await fetchDetroitSales(z, new Date(), countyFetch(60000));
        warmed.push(z);
      } catch {
        // try again next run
      }
    }
    return json({ warmed });
  }

  if (!address.trim()) return json({ error: "Type an address first." }, 400);

  // The gateway's verify_jwt accepts the public anon key. Only a real account may spend a county lookup.
  const userId = userIdFrom(req);
  if (!userId) return json({ error: "Sign in to analyze an address." }, 401);
  try {
    const desk = (await deskIdFrom(req))?.deskId ?? userId; // analyses count against the desk's plan
    const gate = await rpc<{ allow?: boolean; reason?: string | null }>("take_analysis", { p_user: desk });
    if (gate && gate.allow === false) {
      return json({ error: gate.reason || "You've used today's analyses on this plan.", code: "plan_cap" }, 429);
    }
  } catch (e) {
    const msg = String(e);
    if (!/take_analysis|PGRST202|404/.test(msg)) console.error("plan analysis gate failed", msg);
    let allowed = true;
    try {
      allowed = await rpc<boolean>("use_quota", { uid: userId, what: "analyses" });
    } catch (err) {
      const m = String(err);
      if (!/analyses|23514|usage_daily_kind/.test(m)) console.error("analysis quota failed", m);
    }
    if (!allowed) return json({ error: "You've used today's analyses. They reset overnight.", code: "analysis_cap" }, 429);
  }

  const county = countyFetch(9000);
  // An address with a ZIP outside Detroit goes to its own market, if that market is switched on.
  const other = marketForAddress(address);
  if (other) {
    const id = other.coverage.market?.id ?? null;
    if (!id || !(await liveMarkets()).has(id)) {
      const where = other.coverage.market?.name ?? other.coverage.state ?? "That area";
      return json({ error: `${where} isn't open on Acq.Desk yet. Acq.Desk values Detroit houses today, with more markets coming.`, code: "market_closed" }, 404);
    }
    try {
      const parcel = await findMarketParcel(id, address, other.zip);
      if (!parcel) return json({ error: "We couldn't find a house at that address in the county's records (Acq.Desk values single-family houses). Check the house number, street and ZIP." }, 404);
      if (!parcel.sqft) return json({ error: `The county has no size on file for ${parcel.address}, so it can't be priced yet.` }, 422);
      const [{ box, network }, sales] = await Promise.all([callerBox(req, level), marketSalesNear(id, parcel.location, parcel.zip)]);
      const result = answer(
        { address: parcel.address, zip: parcel.zip, sqft: parcel.sqft, yearBuilt: parcel.yearBuilt ?? undefined, lat: parcel.location?.lat ?? null, lng: parcel.location?.lng ?? null, facts: parcel.facts },
        sales, box, new Date(), network, valueOptionsFor(id),
      );
      await saveSearch(req, { user_id: userId, address: parcel.address, zip: parcel.zip, low_arv: result.valuation.lowArv, high_arv: result.valuation.highArv, max_offer: result.offer.maxOffer, answer: result });
      return json({ ...result, source: marketSource(id), market: id, parcelId: parcel.parcelId, location: parcel.location, countyAsOf: null });
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      if (/No renovated county sales/.test(msg)) return json({ error: "Not enough renovated sales near this house yet to price it." }, 422);
      console.error("lookup market failed", id, msg);
      return json({ error: "The county's records aren't answering right now. Try again in a minute.", countyDown: true }, 502);
    }
  }
  try {
    let parcel: DetroitParcel | null;
    try {
      parcel = await findDetroitParcel(address, county);
    } catch (e) {
      parcel = await parcelFromPastSearches(address);
      if (!parcel) throw e;
    }
    if (!parcel) {
      return json({ error: "Acq.Desk covers Detroit for now. Check the house number and street name, like 123 Main St." }, 404);
    }
    if (!parcel.sqft) {
      return json({ error: `The county has no size on file for ${parcel.address}, so it can't be priced yet.` }, 422);
    }
    const [{ box, network }, sales] = await Promise.all([
      callerBox(req, level),
      fetchDetroitSales(parcel.zip, new Date(), county, parcel.location),
    ]);
    const result = answer(
      {
        address: parcel.address,
        zip: parcel.zip,
        sqft: parcel.sqft,
        yearBuilt: parcel.yearBuilt ?? undefined,
        lat: parcel.location?.lat ?? null,
        lng: parcel.location?.lng ?? null,
      },
      sales,
      box,
      new Date(),
      network,
    );
    if (userId) {
      await saveSearch(req, {
        user_id: userId,
        address: parcel.address,
        zip: parcel.zip,
        low_arv: result.valuation.lowArv,
        high_arv: result.valuation.highArv,
        max_offer: result.offer.maxOffer,
        answer: result,
      });
    }
    return json({
      ...result,
      source: "City of Detroit Office of the Assessor, property sales, last 12 months",
      parcelId: parcel.parcelId,
      location: parcel.location,
      // set when the county didn't answer and saved county data was used instead
      countyAsOf: county.staleSince(),
    });
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    if (/No renovated county sales/.test(msg)) {
      return json({ error: "Not enough renovated sales in this ZIP in the last year to price it." }, 422);
    }
    console.error("lookup failed", msg);
    return json({ error: "Detroit's county records aren't answering right now.", countyDown: true }, 502);
  }
}
