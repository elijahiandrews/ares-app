// Finds a typed address in a state's or county's own parcel layer, for the graded markets with no address search of their
// own (engine `autoValues.ts` `find`). Statewide layers time out when searched by address, but answer in seconds about one
// spot, so the address is placed first with the U.S. Census geocoder (free, no key). A house comes back only when its
// record says what was typed (`pickHouse`). Checked live 2026-12-27 on 30 houses a state: FL 30, MD 30, NJ 28, CT 27 found.
import { pickHouse, readAddress, type TypedAddress } from "../../../packages/engine/src/addressSearch";
import type { AutoMarket } from "../../../packages/engine/src/autoValues";
import { fromMarketRows, parcelFromSales, type MarketParcel, type MarketSaleRow } from "../../../packages/engine/src/markets";
import { ARC_COUNTIES, arcPoint, type ArcCounty } from "../../../packages/engine/src/sources/arcCounties";
import { ROLLS } from "../../../packages/engine/src/sources/rolls";
import { LOOKUP_LAYERS } from "../../../packages/engine/src/sources/lookupLayers";
import { cityHomes, cookHouse } from "../../../packages/engine/src/sources/cityHomes";
import { houseSizes } from "./autoValues";
import { select } from "./db";
import { salesHousesAt } from "./markets";

const GEOCODER = "https://geocoding.geo.census.gov/geocoder/locations/onelineaddress";
/** The geocoder places a house along its street, not on its lot, so look this many metres around. */
const AROUND = 400; // the limits below add up to under the 35 s the app waits
const num = (v: unknown) => { const n = Number(v); return Number.isFinite(n) && n > 0 ? n : null; };

export interface Placed { lat: number; lng: number; zip: string }

/** Where an address is, with its ZIP. Null when the geocoder doesn't know it or knows it in more than one ZIP. */
export async function placeAddress(address: string, zip: string | null, f: typeof fetch = fetch): Promise<Placed | null> {
  const r = await f(`${GEOCODER}?${new URLSearchParams({ address, benchmark: "Public_AR_Current", format: "json" })}`, { signal: AbortSignal.timeout(6_000) });
  if (!r.ok) throw new Error(`geocoder HTTP ${r.status}`);
  const b = (await r.json()) as { result?: { addressMatches?: { coordinates?: { x?: number; y?: number }; addressComponents?: { zip?: string } }[] } };
  const all = (b.result?.addressMatches ?? []).map((m) => ({ lat: Number(m.coordinates?.y), lng: Number(m.coordinates?.x), zip: String(m.addressComponents?.zip ?? "") }))
    .filter((p) => Number.isFinite(p.lat) && Number.isFinite(p.lng) && /^\d{5}$/.test(p.zip) && (!zip || p.zip === zip));
  return all.length && new Set(all.map((p) => p.zip)).size === 1 ? all[0] : null;
}

/** An address typed with a state but no ZIP ("12 Oak St, Tampa, FL"), with the ZIP added when there is one answer. */
export async function withZip(address: string, f: typeof fetch = fetch): Promise<string> {
  const t = readAddress(address);
  if (t.zip || !t.number || !t.state || t.market) return address;
  const p = await placeAddress(address, null, f).catch(() => null);
  return p ? `${address.trim().replace(/,+$/, "")} ${p.zip}` : address;
}

/** The layer's houses with this number, in a ZIP or around a spot. */
async function layerHouses(c: ArcCounty, houses: string | undefined, number: string, zip: string, at: Placed | null, f: typeof fetch): Promise<MarketParcel[]> {
  const col = String(c.fields.address);
  // Connecticut files some houses number last: "WEST ST 011"
  const numbered = c.state === "CT" ? `(${col} LIKE '${number} %' OR ${col} LIKE '% 0%${number}')` : `${col} LIKE '${number} %'`;
  const where = [`(${houses ?? c.where ?? "1=1"})`, numbered, ...(at ? [] : [`${c.fields.zip} LIKE '${zip}%'`])].join(" AND ");
  const p = new URLSearchParams({
    where, outFields: [...new Set([c.fields.id, col, c.fields.zip, c.fields.sqft, c.fields.yearBuilt].filter(Boolean) as string[])].join(","), f: "json",
    // the statewide layers refuse a search around a spot unless degrees are asked for back
    outSR: "4326", ...(c.location === "point" ? { returnGeometry: "true" } : { returnGeometry: "false", returnCentroid: "true" }),
    ...(at ? { geometry: `${at.lng},${at.lat}`, geometryType: "esriGeometryPoint", inSR: "4326", spatialRel: "esriSpatialRelIntersects", distance: String(AROUND), units: "esriSRUnit_Meter" } : {}),
  });
  const r = await f(`${c.layer}/query?${p}`, { signal: AbortSignal.timeout(at ? 18_000 : 7_000) });
  if (!r.ok) throw new Error(`county service failed: HTTP ${r.status}`);
  const b = (await r.json()) as { error?: unknown; features?: { attributes: Record<string, unknown>; geometry?: { x?: number; y?: number }; centroid?: { x?: number; y?: number } }[] };
  if (b.error) throw new Error("county service failed: service error");
  return (b.features ?? []).map((x) => {
    const a = x.attributes, year = num(a[c.fields.yearBuilt ?? ""]);
    return {
      parcelId: String(a[c.fields.id] ?? "").trim(), address: String(a[col] ?? "").replace(/\s+/g, " ").trim(),
      // New Jersey's layer has no house ZIP: the geocoder already matched the one typed
      zip: c.fields.zip ? String(a[c.fields.zip] ?? "").slice(0, 5) : zip,
      sqft: c.fields.sqft ? num(a[c.fields.sqft]) : null, yearBuilt: year, location: arcPoint(x), facts: { yearBuilt: year },
    };
  }).filter((h) => h.parcelId && h.address);
}

/** The one record that says what was typed; between two records of the same house, the one with a size. */
function pickParcel(typed: TypedAddress, houses: MarketParcel[]): MarketParcel | null {
  const h = pickHouse(typed, houses.map((x) => ({ address: x.address, zip: x.zip, market: "" })));
  const same = h ? houses.filter((x) => x.address === h.address && x.zip === h.zip) : [];
  return same.find((x) => x.sqft) ?? same[0] ?? null;
}

/** The house among the sales already loaded, as it was when it last sold. */
async function soldHouse(m: AutoMarket, typed: TypedAddress, number: string, zip: string): Promise<MarketParcel | null> {
  const sold = pickHouse(typed, await salesHousesAt([m.id], number, zip));
  if (!sold) return null;
  const rows = await select<MarketSaleRow>(`market_sales?market=eq.${m.id}&address=eq.${encodeURIComponent(sold.address)}&zip=eq.${zip}&select=address,zip,sale_date,price,sqft,lat,lng,arms_length,buyer_business,seller_business,parcel_id,facts&order=sale_date.desc&limit=20`);
  const own = rows.filter((r) => !m.only || r.facts?.style === m.only);
  return own.length ? parcelFromSales(fromMarketRows(own), sold.address) : null;
}

/**
 * A typed house in one graded market, or null when its records don't have it. Throws when the state's service didn't
 * answer and the house isn't among the sales already loaded, so "try again" is never shown as "no such house".
 */
export async function findTypedHouse(m: AutoMarket, address: string, zip: string, f: typeof fetch = fetch): Promise<MarketParcel | null> {
  const typed = readAddress(address);
  const number = typed.number?.match(/^\d+/)?.[0];
  if (m.size.from === "records") {
    if (!number || !/^\d{5}$/.test(zip)) return null;
    if (m.id === "cook-suburbs") return cookHouse(address, zip, f);
    try {
      return pickParcel(typed, await cityHomes(m.id)!.houses({ number, zip }, f));
    } catch (e) {
      // the city isn't answering: a house among the sales already loaded keeps the size saved with it
      const own = await soldHouse(m, typed, number, zip);
      if (own?.sqft) return own;
      throw e;
    }
  }
  if (m.find?.by === "roll") {
    // the whole number as typed ("111-19"); only the roll says what kind of house it is, so its sales are never asked instead
    const roll = ROLLS[m.find.layer];
    if (!roll || !typed.number || !/^\d{5}$/.test(zip)) return null;
    const look = async (t: TypedAddress) => {
      const r = await f(roll.url(t.number!, zip), { signal: AbortSignal.timeout(12_000) });
      if (!r.ok) throw new Error(`county service failed: HTTP ${r.status}`);
      return pickParcel(t, roll.read(await r.json()));
    };
    const hit = await look(typed);
    if (hit || m.id !== "ny-nyc" || !/^\d{4,5}$/.test(typed.number)) return hit;
    // Queens writes "111-19 169 ST"; people type "11119 169th St"
    const dashed = typed.number.replace(/(\d\d)$/, "-$1");
    return look({ ...typed, number: dashed, line: typed.line.replace(typed.number, dashed) });
  }
  const c = [...ARC_COUNTIES, ...LOOKUP_LAYERS].find((x) => x.id === m.find?.layer);
  if (!number || !c || !/^\d{5}$/.test(zip)) return null;
  let hit: MarketParcel | null = null, failed: unknown = null;
  if (m.find!.by === "zip") {
    try { hit = pickParcel(typed, await layerHouses(c, m.find!.where, number, zip, null, f)); } catch (e) { failed = e; }
  }
  if (!hit) {
    try {
      const at = await placeAddress(`${typed.line}, ${m.state} ${zip}`, zip, f);
      if (at) { hit = pickParcel(typed, await layerHouses(c, m.find!.where, number, zip, at, f)); failed = null; }
    } catch (e) { failed = e; }
  }
  if (!hit && m.area === "zip") {
    const own = await soldHouse(m, typed, number, zip);
    if (own) return own;
  }
  if (!hit && failed) throw failed;
  // New Jersey: the size is on the house's own recent sale. Fulton: there, or in the county's building file
  if (hit && !hit.sqft && (m.size.from === "own-sale" || m.size.from === "fulton")) {
    const z = (await houseSizes(m, [hit.parcelId], f)).get(hit.parcelId);
    if (z) hit = { ...hit, sqft: z.sqft, yearBuilt: hit.yearBuilt ?? z.yearBuilt, facts: z.facts ?? hit.facts };
  }
  return hit;
}
