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

// Defaults until onboarding saves each user's own buy box.
const DEFAULT_BOX: BuyBox = { strategy: "wholesale", buyerPercentOfArv: 0.7, minFee: 10000 };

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
    const sales = await fetchDetroitSales(parcel.zip);
    const result = answer(
      { address: parcel.address, zip: parcel.zip, sqft: parcel.sqft, yearBuilt: parcel.yearBuilt ?? undefined },
      sales,
      DEFAULT_BOX,
    );
    return json({ ...result, source: "City of Detroit Office of the Assessor, property sales, last 12 months", parcelId: parcel.parcelId });
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    if (/No renovated county sales/.test(msg)) {
      return json({ error: "Not enough renovated sales in this ZIP in the last year to price it." }, 422);
    }
    console.error("lookup failed", msg);
    return json({ error: "The county data service didn't answer. Try again in a minute." }, 502);
  }
}
