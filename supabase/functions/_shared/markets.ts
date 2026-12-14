// Live markets beyond Detroit: which ones customers can use (app_config `markets_live`), and their comps from the
// shared `market_sales` table (loaded daily by the `markets` function). Service role reads; users never touch the table.
import { boxAround, fromMarketRows, LIVE_MARKETS, parcelFromSales, splitAddress, type MarketParcel, type MarketSaleRow } from "../../../packages/engine/src/markets";
import { coverageFor, valueOptionsFor, type Coverage } from "../../../packages/engine/src/coverage";
import { normalizeAddress, SALES_MONTHS } from "../../../packages/engine/src/sources/detroit";
import type { Sale } from "../../../packages/engine/src/types";
import { select } from "./db";

const COLS = "market,sale_key,parcel_id,address,street,zip,sale_date,price,sqft,lat,lng,arms_length,buyer_business,seller_business,facts";

let liveCache: { at: number; ids: Set<string> } | null = null;
/** Markets switched on for customers (Detroit is always on and isn't listed). */
export async function liveMarkets(): Promise<Set<string>> {
  if (liveCache && Date.now() - liveCache.at < 60_000) return liveCache.ids;
  const v = (await select<{ value: string }>("app_config?key=eq.markets_live&select=value").catch(() => []))[0]?.value ?? "";
  liveCache = { at: Date.now(), ids: new Set(v.split(",").map((s) => s.trim()).filter((id) => id in LIVE_MARKETS)) };
  return liveCache.ids;
}

/** The market a typed-in address belongs to, when it carries a ZIP outside Detroit. */
export function marketForAddress(address: string): { zip: string; coverage: Coverage } | null {
  const { zip } = splitAddress(address);
  if (!zip) return null;
  const coverage = coverageFor(zip);
  return coverage.market?.id === "detroit" ? null : { zip, coverage };
}

const sinceIso = (now = new Date()) => {
  const d = new Date(now);
  d.setUTCMonth(d.getUTCMonth() - SALES_MONTHS);
  return d.toISOString().slice(0, 10);
};

async function pages(path: string, max = 30000): Promise<MarketSaleRow[]> {
  const out: MarketSaleRow[] = [];
  for (let off = 0; off < max; off += 5000) {
    const page = await select<MarketSaleRow>(`${path}&limit=5000&offset=${off}`);
    out.push(...page);
    if (page.length < 5000) break;
  }
  return out;
}

/** A market's house sales of the last SALES_MONTHS within ~1.6 miles of a point (or in its ZIP when there's no point). */
export async function marketSalesNear(market: string, at: { lat: number; lng: number } | null, zip: string): Promise<Sale[]> {
  const base = `market_sales?market=eq.${market}&sale_date=gte.${sinceIso()}&select=${COLS}&order=sale_date.desc`;
  if (!at) return fromMarketRows(await pages(`${base}&zip=eq.${encodeURIComponent(zip)}`));
  const b = boxAround(at.lat, at.lng, 1.6);
  return fromMarketRows(await pages(`${base}&lat=gte.${b.minLat}&lat=lte.${b.maxLat}&lng=gte.${b.minLng}&lng=lte.${b.maxLng}`));
}

/** Find a typed-in house: the market's own parcel records, else its newest sale among the loaded sales. */
export async function findMarketParcel(market: string, address: string, zip: string, f: typeof fetch = fetch): Promise<MarketParcel | null> {
  const m = LIVE_MARKETS[market];
  if (!m) return null;
  if (m.findParcel) return m.findParcel(address, zip, f);
  const street = normalizeAddress(address).replace(/[%*,()]/g, "");
  const rows = await select<MarketSaleRow>(`market_sales?market=eq.${market}&street=like.${encodeURIComponent(street + "*")}&zip=eq.${zip}&select=${COLS}&order=sale_date.desc&limit=20`);
  return parcelFromSales(fromMarketRows(rows), address);
}

export const marketSource = (market: string) => `${LIVE_MARKETS[market]?.source ?? market}, house sales of the last ${SALES_MONTHS} months`;
export { valueOptionsFor };
