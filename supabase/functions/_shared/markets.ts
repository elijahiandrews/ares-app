// Live markets beyond Detroit: which ones customers can use (app_config `markets_live`), and their comps from the
// shared `market_sales` table (loaded daily by the `markets` function). Service role reads; users never touch the table.
import { boxAround, fromMarketRows, LIVE_MARKETS, parcelFromSales, splitAddress, type MarketParcel, type MarketSaleRow } from "../../../packages/engine/src/markets";
import { coverageFor, valueOptionsFor, type Coverage } from "../../../packages/engine/src/coverage";
import { AUTO_MARKETS, autoMarketById, autoMarketFor } from "../../../packages/engine/src/autoValues";
import { numberForms, pickHouse, readAddress, type House } from "../../../packages/engine/src/addressSearch";
import { SALES_MONTHS } from "../../../packages/engine/src/sources/detroit";
import type { Sale } from "../../../packages/engine/src/types";
import { select } from "./db";

const COLS = "market,sale_key,parcel_id,address,street,zip,sale_date,price,sqft,lat,lng,arms_length,buyer_business,seller_business,facts";

let liveCache: { at: number; ids: Set<string> } | null = null;
/** Markets switched on for customers (Detroit is always on and isn't listed). */
export async function liveMarkets(): Promise<Set<string>> {
  if (liveCache && Date.now() - liveCache.at < 60_000) return liveCache.ids;
  const v = (await select<{ value: string }>("app_config?key=eq.markets_live&select=value").catch(() => []))[0]?.value ?? "";
  liveCache = { at: Date.now(), ids: new Set(v.split(",").map((s) => s.trim()).filter((id) => id in LIVE_MARKETS || AUTO_MARKETS.some((m) => m.id === id))) };
  return liveCache.ids;
}

/** The market a typed-in address belongs to, when it carries a ZIP outside Detroit. */
export function marketForAddress(address: string): { zip: string; coverage: Coverage } | null {
  const { zip } = splitAddress(address);
  if (!zip) return null;
  const coverage = coverageFor(zip);
  return coverage.market?.id === "detroit" ? null : { zip, coverage };
}

/** The market whose records value houses in a ZIP outside Detroit: a city's or county's own, else its state's. */
export const marketIdForZip = (zip: string): string | null => coverageFor(zip).market?.id ?? autoMarketFor(zip)?.id ?? null;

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

/** Loaded house sales with this house number in the given markets, for choices and for markets without a parcel feed. */
export async function salesHousesAt(markets: string[], number: string, zip: string | null = null): Promise<House[]> {
  if (!markets.length || !/^\d+[A-Z]?$/.test(number)) return [];
  const forms = numberForms(number).map((n) => `street.like."${n} *"`).join(",");
  const rows = await select<{ market: string; address: string; zip: string; parcel_id: string | null }>(
    `market_sales?market=in.(${markets.join(",")})&or=(${encodeURIComponent(forms)})${zip ? `&zip=eq.${zip}` : ""}&select=market,address,zip,parcel_id&order=sale_date.desc&limit=1000`,
  );
  return rows.map((r) => ({ address: r.address, zip: r.zip, market: r.market, parcelId: r.parcel_id }));
}

/** Find a typed-in house: the market's own parcel records, else its newest sale among the loaded sales. */
export async function findMarketParcel(market: string, address: string, zip: string | null, f: typeof fetch = fetch): Promise<MarketParcel | null> {
  const m = LIVE_MARKETS[market];
  if (!m) return null;
  const listed = m.findParcel ? await m.findParcel(address, zip, f) : null;
  if (listed) return listed;
  const typed = readAddress(address);
  if (!typed.number) return null;
  const h = pickHouse(typed, await salesHousesAt([market], typed.number, zip));
  if (!h) return null;
  const rows = await select<MarketSaleRow>(`market_sales?market=eq.${market}&address=eq.${encodeURIComponent(h.address)}&zip=eq.${h.zip}&select=${COLS}&order=sale_date.desc&limit=20`);
  return parcelFromSales(fromMarketRows(rows), h.address);
}

export const marketSource = (market: string) => autoMarketById(market)?.salesThrough ? `${autoMarketById(market)!.source}, house sales through ${autoMarketById(market)!.salesThrough}` : `${LIVE_MARKETS[market]?.source ?? autoMarketById(market)?.source ?? market}, house sales of the last ${SALES_MONTHS} months`;
export { valueOptionsFor };
