// Values houses outside Detroit for the agents, a ZIP at a time, from the sales already loaded into `market_sales` and each
// house's own size from its county or state record (engine `autoValues.ts` says where, and why there). Service role only.
import { answer, type BuyBox, type DealAnswer, type NetworkBuyer } from "../../../packages/engine/src";
import { HOUSE_NOTES, type AutoMarket } from "../../../packages/engine/src/autoValues";
import { boxAround, cookHouses, fromMarketRows, type MarketParcel, type MarketSaleRow } from "../../../packages/engine/src/markets";
import { ARC_COUNTIES, arcPoint } from "../../../packages/engine/src/sources/arcCounties";
import { cityHomes } from "../../../packages/engine/src/sources/cityHomes";
import { SALES_MONTHS } from "../../../packages/engine/src/sources/detroit";
import { FULTON_BUILDINGS, fultonParcelId, fultonSize, type FultonBuilding } from "../../../packages/engine/src/sources/fulton";
import type { HouseFacts, Sale } from "../../../packages/engine/src/types";
import { select } from "./db";
import { timed, workSpent } from "./workBudget";

export interface WaitingHouse { parcel_id: string; address: string; zip: string }
interface HouseSize { sqft: number | null; yearBuilt: number | null; lat: number | null; lng: number | null; facts?: HouseFacts }
export type HouseValue = { a: DealAnswer } | { note: string };

const COLS = "market,sale_key,parcel_id,address,street,zip,sale_date,price,sqft,lat,lng,arms_length,buyer_business,seller_business,facts";
const chunks = <T,>(xs: T[], n: number) => Array.from({ length: Math.ceil(xs.length / n) }, (_, i) => xs.slice(i * n, i * n + n));
const num = (v: unknown) => { const n = Number(v); return Number.isFinite(n) && n > 0 ? n : null; };
const quoted = (ids: string[]) => encodeURIComponent(`(${ids.map((i) => `"${i.replace(/["\\]/g, "")}"`).join(",")})`);

/** Parcel ids as SQL text for a public layer: quotes doubled, anything that isn't id-like refused. */
const sqlIds = (ids: string[]) => ids.filter((i) => /^[\w .:/-]{1,60}$/.test(i)).map((i) => `'${i}'`).join(",");

async function sizesFromLayer(layerId: string, ids: string[], f: typeof fetch): Promise<Map<string, HouseSize>> {
  const c = ARC_COUNTIES.find((x) => x.id === layerId);
  if (!c?.fields.sqft) throw new Error(`no sized layer ${layerId}`);
  const out = new Map<string, HouseSize>();
  for (const part of chunks(ids, 60)) {
    const list = sqlIds(part);
    if (!list) continue;
    const p = new URLSearchParams({
      where: `${c.fields.id} IN (${list})`, outFields: [c.fields.id, c.fields.sqft, c.fields.yearBuilt].filter(Boolean).join(","), outSR: "4326", f: "json",
      ...(c.location === "point" ? { returnGeometry: "true" } : c.location === "centroid" ? { returnGeometry: "false", returnCentroid: "true" } : { returnGeometry: "false" }),
    });
    const r = await f(`${c.layer}/query?${p}`, { signal: AbortSignal.timeout(20_000) });
    if (!r.ok) throw new Error(`county service failed: HTTP ${r.status}`);
    const b = (await r.json()) as { error?: unknown; features?: { attributes: Record<string, unknown>; geometry?: { x?: number; y?: number }; centroid?: { x?: number; y?: number } }[] };
    if (b.error) throw new Error("county service failed: service error");
    for (const x of b.features ?? []) {
      const at = arcPoint(x);
      const year = num(x.attributes[c.fields.yearBuilt ?? ""]);
      out.set(String(x.attributes[c.fields.id]).trim(), { sqft: num(x.attributes[c.fields.sqft]), yearBuilt: year, lat: at?.lat ?? null, lng: at?.lng ?? null, facts: { yearBuilt: year } });
    }
  }
  return out;
}

/** Fulton's building file, for houses with no sale on file. */
async function fultonBuildings(ids: string[], f: typeof fetch): Promise<Map<string, HouseSize>> {
  const out = new Map<string, HouseSize>(), asked = new Map(ids.map((id) => [fultonParcelId(id), id]));
  for (const part of chunks([...asked.keys()], 60)) {
    const list = sqlIds(part);
    if (!list) continue;
    const p = new URLSearchParams({ where: `ParcelID IN (${list})`, outFields: "ParcelID,AreaSqFt,Stories,YearBuilt", returnGeometry: "false", returnCentroid: "true", outSR: "4326", f: "json" });
    const r = await f(`${FULTON_BUILDINGS}?${p}`, { signal: AbortSignal.timeout(20_000) });
    if (!r.ok) throw new Error(`county service failed: HTTP ${r.status}`);
    const b = (await r.json()) as { error?: unknown; features?: { attributes: FultonBuilding; centroid?: { x?: number; y?: number } }[] };
    if (b.error) throw new Error("county service failed: service error");
    for (const [key, id] of asked) {
      const own = (b.features ?? []).filter((x) => fultonParcelId(String(x.attributes.ParcelID ?? "")) === key);
      const z = fultonSize(own.map((x) => x.attributes)), at = own[0] ? arcPoint(own[0]) : null;
      if (z) out.set(id, { ...z, lat: at?.lat ?? null, lng: at?.lng ?? null, facts: { yearBuilt: z.yearBuilt } });
    }
  }
  return out;
}

export async function houseSizes(m: AutoMarket, ids: string[], f: typeof fetch): Promise<Map<string, HouseSize>> {
  const s = m.size;
  if (s.from === "roll") throw new Error(`${m.id} is valued by typed address only`);
  if (s.from === "layer") return sizesFromLayer(s.layer, ids, f);
  if (s.from === "cook") return cookHouses(ids, f);
  if (s.from === "records") {
    // answered in the id each house is waiting under
    const c = cityHomes(m.id)!, got = new Map((await Promise.all(chunks(ids, 200).map((p) => c.houses({ ids: p }, f)))).flat().map((h) => [h.parcelId, h]));
    return new Map(ids.flatMap((id) => { const h = got.get(id); return h ? [[id, { sqft: h.sqft, yearBuilt: h.yearBuilt, lat: h.location?.lat ?? null, lng: h.location?.lng ?? null, facts: h.facts }] as const] : []; }));
  }
  const out = new Map<string, HouseSize>();
  for (const part of chunks(ids, 100)) {
    const filling = s.from === "parcels" && s.filling;
    if (s.from === "parcels") {
      const rows = await select<{ parcel_id: string; year_built: number | null; sqft: number | null; lat: number | null; lng: number | null; beds: number | null; baths: number | null }>(
        `market_parcels?market=eq.${s.market}&parcel_id=in.${quoted(part)}&select=parcel_id,year_built,sqft:data->livingSqft,lat:data->lat,lng:data->lng,beds:data->beds,baths:data->baths`,
      );
      for (const r of rows) if (r.sqft != null || !filling) out.set(r.parcel_id, { sqft: num(r.sqft), yearBuilt: r.year_built, lat: r.lat, lng: r.lng, facts: { yearBuilt: r.year_built, beds: num(r.beds), baths: num(r.baths) } });
    }
    const missing = s.from === "own-sale" || s.from === "fulton" ? part : filling ? part.filter((id) => !out.get(id)?.sqft) : [];
    if (missing.length) {
      const rows = await select<MarketSaleRow>(`market_sales?market=eq.${m.id}&parcel_id=in.${quoted(missing)}&sqft=gt.0&select=${COLS}&order=sale_date.asc`);
      for (const r of rows) if (r.parcel_id) out.set(r.parcel_id, { sqft: num(r.sqft), yearBuilt: r.facts?.yearBuilt ?? null, lat: r.lat, lng: r.lng, facts: r.facts ?? undefined });
    }
  }
  if (s.from === "fulton") for (const [id, z] of await fultonBuildings(ids.filter((id) => !out.get(id)?.sqft), f)) out.set(id, z);
  return out;
}

async function pages(path: string, max = 30_000): Promise<MarketSaleRow[]> {
  const out: MarketSaleRow[] = [];
  for (let off = 0; off < max; off += 5000) {
    const page = await select<MarketSaleRow>(`${path}&limit=5000&offset=${off}`);
    out.push(...page);
    if (page.length < 5000) break;
  }
  return out;
}

/** The area a house is compared in: its ZIP, or its town (the first part of a New Jersey parcel id). */
export const areaOf = (m: AutoMarket, h: { parcel_id: string; zip: string }) => (m.area === "town" ? h.parcel_id.split("_")[0] : h.zip);

/** The day a market's houses are valued as of: today, or the last day of a county's yearly report. */
const valuedOn = (m: AutoMarket, now: Date) => (m.salesThrough && m.salesThrough < now.toISOString().slice(0, 10) ? new Date(`${m.salesThrough}T00:00:00Z`) : now);

async function areaSales(m: AutoMarket, area: string, at: { lat: number; lng: number } | null, now: Date): Promise<Sale[]> {
  const d = new Date(valuedOn(m, now));
  d.setUTCMonth(d.getUTCMonth() - SALES_MONTHS);
  const base = `market_sales?market=eq.${m.id}&sale_date=gte.${d.toISOString().slice(0, 10)}&select=${COLS}&order=sale_date.desc,sale_key`;
  const rows = await pages(m.area === "town" ? `${base}&parcel_id=like.${encodeURIComponent(`${area}_*`)}` : `${base}&zip=eq.${area}`);
  if (at && m.area === "zip") {
    // sales just across a ZIP line, where sales carry a location
    const b = boxAround(at.lat, at.lng, 1.6);
    const seen = new Set(rows.map((r) => r.sale_key));
    for (const r of await pages(`${base}&lat=gte.${b.minLat}&lat=lte.${b.maxLat}&lng=gte.${b.minLng}&lng=lte.${b.maxLng}`)) if (!seen.has(r.sale_key)) rows.push(r);
  }
  // in a town-matched state the town stands in for the ZIP on both sides
  return timed(() => fromMarketRows(m.only ? rows.filter((r) => r.facts?.style === m.only) : rows).map((s) => (m.area === "town" ? { ...s, zip: area } : s)));
}

/** These files carry no buyer names, only "a business": never name one. The house keeps its own ZIP. */
const cleaned = (a: DealAnswer, zip: string): DealAnswer => ({ ...a, subject: { ...a.subject, zip }, buyers: a.buyers.filter((b) => b.name !== "BUSINESS LLC" && b.name !== "PERSON") });

/** One house someone typed, valued from the same sales with the same settings. A thin value comes back marked thin (VERIFY). */
export async function valueTyped(m: AutoMarket, h: MarketParcel, box: BuyBox, network: NetworkBuyer[], now = new Date()): Promise<DealAnswer> {
  const area = areaOf(m, { parcel_id: h.parcelId, zip: h.zip });
  const sales = (await areaSales(m, area, h.location, now)).filter((s) => s.parcelId !== h.parcelId);
  const a = answer({ address: h.address, zip: area, sqft: h.sqft!, yearBuilt: h.yearBuilt ?? undefined, lat: h.location?.lat ?? null, lng: h.location?.lng ?? null, facts: h.facts }, sales, box, now, network, m.value ?? {});
  return cleaned(a, h.zip);
}

/**
 * Value houses in one market. Throws when a county or the database doesn't answer (the job tries again later); a house that
 * can't be valued gets a note instead, and one whose size isn't loaded yet is left out of the answer. A value the method itself calls thin is not used: the grade is for the rest.
 */
export async function valueHouses(m: AutoMarket, houses: WaitingHouse[], box: BuyBox, network: NetworkBuyer[] = [], deadline = Infinity, f: typeof fetch = fetch, now = new Date()): Promise<Map<string, HouseValue>> {
  const out = new Map<string, HouseValue>();
  const sizes = await houseSizes(m, [...new Set(houses.map((h) => h.parcel_id))], f);
  const cache = new Map<string, Promise<Sale[]>>();
  const box5 = (n: number) => Math.round(n * 50) / 50; // houses within about a mile share one sales query
  for (const h of houses) {
    if (deadline - Date.now() < 10_000 || (out.size && workSpent())) break;
    const z = sizes.get(h.parcel_id);
    // its row was saved before sizes were kept: not "no size", just not known yet. It stays in line.
    if (!z && m.size.from === "parcels" && m.size.filling) continue;
    if (!z?.sqft) { out.set(h.parcel_id, { note: HOUSE_NOTES.noSize }); continue; }
    const area = areaOf(m, h);
    const at = z.lat != null && z.lng != null ? { lat: z.lat, lng: z.lng } : null;
    const key = at ? `${area}|${box5(at.lat)}|${box5(at.lng)}` : area;
    if (!cache.has(key)) cache.set(key, areaSales(m, area, at ? { lat: box5(at.lat), lng: box5(at.lng) } : null, now));
    // the house's own sale is not a comp for itself
    const sales = (await cache.get(key)!).filter((s) => s.parcelId !== h.parcel_id);
    try {
      const a = timed(() => answer({ address: h.address, zip: area, sqft: z.sqft!, yearBuilt: z.yearBuilt ?? undefined, lat: z.lat, lng: z.lng, facts: z.facts }, sales, box, now, network, m.value ?? {}));
      if (a.valuation.confidence !== "county-verified") { out.set(h.parcel_id, { note: HOUSE_NOTES.thin }); continue; }
      out.set(h.parcel_id, { a: cleaned(a, h.zip) });
    } catch (e) {
      if (!/No renovated county sales/.test(String(e))) throw e;
      out.set(h.parcel_id, { note: HOUSE_NOTES.noSales });
    }
  }
  return out;
}
