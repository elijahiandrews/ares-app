// My rentals (Scale Plan 10M §7.1; Elijah, Dec 9: "build it, 20 rentals"). Signed in only.
//  - add { address, zip?, note? }: finds the house in county records and saves it to the account's rentals.
//    Outside a loaded market the rental is saved with its ZIP and valued once that county is loaded.
//    The free plan keeps 20 (checked in the database: trigger rentals_cap); paid plans keep as many as they own.
//  - list: every rental with its value from county sales (same math as an analysis), the comps behind it,
//    the ZIP's 6-month price trend and how many active cash buyers work that ZIP. One county read per ZIP,
//    through the shared county cache, so twenty rentals in one ZIP cost one lookup.
//  - remove { id }.
// Nothing here contacts anyone or sends anything. No analysis quota is used.
import { buyersNear, rentalValue, trendLine, zipTrend, type BuyerLite } from "../../../packages/engine/src/market";
import { countyLine, readAddress } from "../../../packages/engine/src/addressSearch";
import type { Sale } from "../../../packages/engine/src/types";
import { deskIdFrom } from "../_shared/auth";
import { countyFetch } from "../_shared/countyCache";
import { detroitParcel, detroitSales } from "../_shared/detroitCopy";
import { eq, insert, remove, rpc, select } from "../_shared/db";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });

/** ZIPs with county sales loaded today (City of Detroit). Other markets join as Atlas and Build load them. */
const LOADED = /^482\d{2}$/;
const SOURCE = "City of Detroit Office of the Assessor, property sales, last 12 months";

type Row = {
  id: string;
  address: string;
  zip: string;
  parcel_id: string | null;
  sqft: number | null;
  year_built: number | null;
  lat: number | null;
  lng: number | null;
  note: string | null;
  created_at: string;
};

async function add(userId: string, b: { address?: unknown; zip?: unknown; note?: unknown }) {
  const address = String(b.address ?? "").trim();
  const zip = String(b.zip ?? "").replace(/\D/g, "").slice(0, 5);
  const note = b.note ? String(b.note).slice(0, 500) : null;
  if (!/^\d+\s+\S/.test(countyLine(readAddress(address)))) return json({ error: "Type the house number and street, like 123 Main St." }, 400);
  if (zip && zip.length !== 5) return json({ error: "A ZIP code is five digits." }, 400);

  let row: Omit<Row, "id" | "created_at"> | null = null;
  if (!zip || LOADED.test(zip)) {
    try {
      const p = await detroitParcel(address, countyFetch(9000));
      if (p && (!zip || p.zip === zip)) {
        row = { address: p.address, zip: p.zip, parcel_id: p.parcelId, sqft: p.sqft, year_built: p.yearBuilt, lat: p.location?.lat ?? null, lng: p.location?.lng ?? null, note };
      }
    } catch {
      return json({ error: "Detroit's county records aren't answering right now. Try again in a few minutes." }, 502);
    }
  }
  if (!row) {
    if (!zip) return json({ error: "We couldn't find that address in the county records we cover. Add its ZIP code and it will be saved and valued when that county is loaded." }, 404);
    if (LOADED.test(zip)) return json({ error: "Detroit's records have no house at that address in that ZIP. Check the number and street." }, 404);
    row = { address: countyLine(readAddress(address)), zip, parcel_id: null, sqft: null, year_built: null, lat: null, lng: null, note };
  }
  try {
    const [saved] = await insert<Row>("user_rentals", { ...row, user_id: userId });
    return json({ rental: saved });
  } catch (e) {
    const msg = String(e);
    const cap = msg.match(/rentals_cap: ([^"\\]+)/);
    if (cap) return json({ error: cap[1].trim(), code: "rentals_cap" }, 409);
    if (/23505|duplicate key/.test(msg)) return json({ error: "That house is already in your rentals." }, 409);
    throw e;
  }
}

async function list(userId: string) {
  const rows = await select<Row>(`user_rentals?user_id=${eq(userId)}&order=created_at.asc`);
  let limit: { count: number; cap: number | null } = { count: rows.length, cap: null };
  try {
    limit = { count: rows.length, cap: await rpc<number | null>("rentals_cap", { p_user: userId }) };
  } catch {
    // before migration 0038 is applied there is no cap function; the list still works
  }

  const zips = [...new Set(rows.map((r) => r.zip))];
  const county = countyFetch(9000);
  let asOf: string | null = null;
  const perZip = new Map<string, { sales: Sale[] | null; buyers: BuyerLite[]; down: boolean }>();
  await Promise.all(
    zips.map(async (zip) => {
      let sales: Sale[] | null = null;
      let down = false;
      if (LOADED.test(zip)) {
        try {
          const got = await detroitSales(zip, new Date(), county);
          sales = got.sales;
          if (got.asOf) asOf = got.asOf;
        } catch {
          down = true;
        }
      }
      let buyers: BuyerLite[] = [];
      try {
        buyers = await select<BuyerLite>(`market_buyers?active=is.true&zips=cs.{${zip}}&select=active,zips,tier&limit=1000`);
      } catch {
        // the Buyer Engine table is missing or slow: show the rental without buyer counts
      }
      perZip.set(zip, { sales, buyers, down });
    }),
  );

  const rentals = rows.map((r) => {
    const z = perZip.get(r.zip)!;
    const trend = z.sales ? zipTrend(z.sales, r.zip) : null;
    const value = !LOADED.test(r.zip)
      ? { note: "Values come when this county is loaded. Acq.Desk is adding counties state by state." }
      : z.down || !z.sales
        ? { note: "Detroit's county records aren't answering right now. The value will show on your next visit." }
        : !r.parcel_id
          ? { note: "This house wasn't found in the county records, so it can't be valued yet." }
          : rentalValue({ address: r.address, zip: r.zip, sqft: r.sqft ?? 0, yearBuilt: r.year_built ?? undefined, lat: r.lat, lng: r.lng }, z.sales);
    return {
      id: r.id,
      address: r.address,
      zip: r.zip,
      note: r.note,
      sqft: r.sqft,
      yearBuilt: r.year_built,
      covered: LOADED.test(r.zip),
      value,
      trend,
      trendLine: LOADED.test(r.zip) && z.sales ? trendLine(trend) : null,
      buyers: buyersNear(r.zip, z.buyers),
      source: LOADED.test(r.zip) ? SOURCE : null,
    };
  });
  return json({ rentals, limit, countyAsOf: asOf ?? county.staleSince(), checkedAt: new Date().toISOString() });
}

export async function handle(req: Request): Promise<Response> {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "Use POST." }, 405);
  const who = await deskIdFrom(req);
  if (!who) return json({ error: "Sign in to keep your rentals." }, 401);
  // rentals belong to the person who added them (a teammate's own rentals aren't the desk owner's)
  const userId = who.userId;
  let b: { action?: unknown; address?: unknown; zip?: unknown; note?: unknown; id?: unknown };
  try {
    b = await req.json();
  } catch {
    return json({ error: "Send JSON like { \"action\": \"list\" }." }, 400);
  }
  try {
    if (b.action === "add") return await add(userId, b);
    if (b.action === "remove") {
      const id = String(b.id ?? "");
      if (!/^[0-9a-f-]{36}$/.test(id)) return json({ error: "Which rental?" }, 400);
      await remove("user_rentals", `id=${eq(id)}&user_id=${eq(userId)}`);
      return json({ removed: id });
    }
    return await list(userId);
  } catch (e) {
    console.error("rentals failed", e instanceof Error ? e.message : String(e));
    return json({ error: "Your rentals didn't load just now. Try again in a minute." }, 500);
  }
}
