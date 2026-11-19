// Source for the `lookup` Edge Function. Bundled into index.js by `npm run build:functions`.
// POST { address } -> the three answers (DealAnswer) from live Detroit county data.
import { answer, type BuyBox } from "../../../packages/engine/src/index";
import { fetchDetroitSales, findDetroitParcel } from "../../../packages/engine/src/sources/detroit";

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
async function callerBox(req: Request): Promise<{ userId: string | null; box: BuyBox }> {
  const auth = req.headers.get("Authorization") ?? "";
  const url = env("SUPABASE_URL"), anon = env("SUPABASE_ANON_KEY");
  if (!auth || !url || !anon) return { userId: null, box: DEFAULT_BOX };
  try {
    const u = await fetch(`${url}/auth/v1/user`, { headers: { Authorization: auth, apikey: anon }, signal: AbortSignal.timeout(5000) });
    if (!u.ok) return { userId: null, box: DEFAULT_BOX };
    const userId = ((await u.json()) as { id?: string }).id ?? null;
    if (!userId) return { userId: null, box: DEFAULT_BOX };
    const r = await fetch(
      `${url}/rest/v1/profiles?id=eq.${userId}&select=strategy,buyer_percent_of_arv,min_fee,price_min,price_max`,
      { headers: { Authorization: auth, apikey: anon }, signal: AbortSignal.timeout(5000) },
    );
    const p = r.ok ? ((await r.json()) as { strategy: BuyBox["strategy"] | null; buyer_percent_of_arv: number; min_fee: number; price_min: number | null; price_max: number | null }[])[0] : undefined;
    if (!p?.strategy) return { userId, box: DEFAULT_BOX };
    return {
      userId,
      box: {
        strategy: p.strategy,
        buyerPercentOfArv: Number(p.buyer_percent_of_arv) || 0.7,
        minFee: p.min_fee ?? 0,
        priceMin: p.price_min ?? undefined,
        priceMax: p.price_max ?? undefined,
      },
    };
  } catch {
    return { userId: null, box: DEFAULT_BOX };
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

export async function handle(req: Request): Promise<Response> {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "Use POST with { address }." }, 405);

  let address = "";
  try {
    address = String(((await req.json()) as { address?: unknown }).address ?? "");
  } catch {
    return json({ error: "Send JSON like { \"address\": \"303 Marston\" }." }, 400);
  }
  if (!address.trim()) return json({ error: "Type an address first." }, 400);

  try {
    const parcel = await findDetroitParcel(address);
    if (!parcel) {
      return json({ error: "A.R.E.S. covers Detroit for now. Try a Detroit street address like 303 Marston." }, 404);
    }
    if (!parcel.sqft) {
      return json({ error: `The county has no size on file for ${parcel.address}, so it can't be priced yet.` }, 422);
    }
    const [{ userId, box }, sales] = await Promise.all([callerBox(req), fetchDetroitSales(parcel.zip)]);
    const result = answer(
      { address: parcel.address, zip: parcel.zip, sqft: parcel.sqft, yearBuilt: parcel.yearBuilt ?? undefined },
      sales,
      box,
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
    return json({ ...result, source: "City of Detroit Office of the Assessor, property sales, last 12 months", parcelId: parcel.parcelId, location: parcel.location });
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    if (/No renovated county sales/.test(msg)) {
      return json({ error: "Not enough renovated sales in this ZIP in the last year to price it." }, 422);
    }
    console.error("lookup failed", msg);
    return json({ error: "The county data service didn't answer. Try again in a minute." }, 502);
  }
}
