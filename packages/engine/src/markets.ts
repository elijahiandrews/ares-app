// Live markets beyond Detroit (project doc "Hestia Spec" §9): each market loads its county house sales into the shared
// `market_sales` table (the `markets` function, daily) and finds a typed-in house in its own parcel records, so
// `lookup` and the brain value it from the same comps RE-Bench graded. Free, keyless public sources only.
// Which markets customers can use is a switch (app_config `markets_live`), since going live is Elijah's OK per market.
import type { Sale } from "./types";
import { cookToSales, COOK_HOMES, CHICAGO_TOWNSHIPS, pin14, type CookCharRow, type CookSaleRow, type CookUniverseRow } from "./sources/cookHomes";
import { ATLAS_SOURCES, cuyahogaPageUrl, cuyahogaToSales, phillySalesSql, phillyToSales } from "./sources/atlasHomes";
import { normalizeAddress } from "./sources/detroit";
import { countyLine, pickHouse, readAddress } from "./addressSearch";
import { isBusiness } from "./valuation";

type Fetch = typeof fetch;

/** A house typed into the app, found in the market's parcel records. */
export interface MarketParcel {
  parcelId: string;
  address: string;
  zip: string;
  sqft: number | null;
  yearBuilt: number | null;
  location: { lat: number; lng: number } | null;
  facts?: Sale["facts"];
}

export interface LiveMarket {
  id: string;
  /** Line shown under every number (\"Every number links back to the dated county sales behind it\"). */
  source: string;
  /** House sales recorded in [fromIso, toIso). */
  load(fromIso: string, toIso: string, f?: Fetch): Promise<Sale[]>;
  /** Find a typed-in house; null when the market finds houses from its own loaded sales instead. */
  findParcel: ((address: string, zip: string | null, f?: Fetch) => Promise<MarketParcel | null>) | null;
}

async function getJson(url: string, f: Fetch, timeoutMs = 20000, tries = 2): Promise<any> {
  let last: unknown;
  for (let i = 0; i < tries; i++) {
    try {
      const r = await f(url, { signal: AbortSignal.timeout(timeoutMs) });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const b = await r.json();
      if (b && b.error) throw new Error("service error");
      return b;
    } catch (e) {
      last = e;
      if (i < tries - 1) await new Promise((res) => setTimeout(res, 800));
    }
  }
  throw new Error(`county service failed: ${last instanceof Error ? last.message : String(last)}`);
}

const num = (v: unknown) => {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : null;
};
const chunks = <T,>(xs: T[], n: number) => Array.from({ length: Math.ceil(xs.length / n) }, (_, i) => xs.slice(i * n, i * n + n));
const sqlText = (s: string) => s.replace(/'/g, "''");

/** "123 N Main St, Philadelphia, PA 19103" -> { street: "123 N MAIN", zip: "19103" } */
export function splitAddress(input: string): { street: string; zip: string | null } {
  const t = readAddress(input);
  return { street: countyLine(t, true), zip: t.zip };
}

// ---------- Philadelphia ----------
const philly: LiveMarket = {
  id: "philadelphia",
  source: "Philadelphia Department of Records deed transfers, with OPA property records",
  async load(fromIso, toIso, f = fetch) {
    const rows: any[] = [];
    for (let off = 0; off < 200000; off += 10000) {
      const b = await getJson(`${ATLAS_SOURCES.phillyCarto}?q=${encodeURIComponent(phillySalesSql(fromIso, 10000, off, toIso))}`, f, 60000);
      rows.push(...(b.rows ?? []));
      if ((b.rows ?? []).length < 10000) break;
    }
    return phillyToSales(rows);
  },
  async findParcel(address, zip, f = fetch) {
    const { street } = splitAddress(address);
    if (!/^\d+\s+\S/.test(street)) return null;
    const cols = "parcel_number, location, zip_code, total_livable_area, year_built, total_area, number_of_bedrooms, number_of_bathrooms, number_stories, ST_Y(the_geom) AS lat, ST_X(the_geom) AS lng";
    const zipSql = zip ? ` AND left(zip_code, 5) = '${zip}'` : "";
    const q = `SELECT ${cols} FROM opa_properties_public WHERE (location = '${sqlText(street)}' OR location LIKE '${sqlText(street)} %')${zipSql} AND category_code = '1' LIMIT 50`;
    const rows: any[] = (await getJson(`${ATLAS_SOURCES.phillyCarto}?q=${encodeURIComponent(q)}`, f)).rows ?? [];
    const houses = rows.map((r) => ({ address: String(r.location).trim(), zip: String(r.zip_code ?? "").slice(0, 5), market: "philadelphia" }));
    const picked = pickHouse(readAddress(address), houses);
    const r = picked && rows[houses.findIndex((h) => h.address === picked.address && h.zip === picked.zip)];
    if (r) return {
      parcelId: String(r.parcel_number), address: String(r.location).trim(), zip: String(r.zip_code ?? "").slice(0, 5),
      sqft: num(r.total_livable_area), yearBuilt: num(r.year_built),
      location: r.lat != null && r.lng != null ? { lat: Number(r.lat), lng: Number(r.lng) } : null,
      facts: { yearBuilt: num(r.year_built), lotSqft: num(r.total_area), beds: num(r.number_of_bedrooms), baths: num(r.number_of_bathrooms), stories: num(r.number_stories) },
    };
    return null;
  },
};

// ---------- Chicago (Cook County Assessor) ----------
/** `strict`: a file that doesn't answer is an error, not a house without a size (the loader tries the page again). */
export async function cookPlaces(pins: string[], f: Fetch, strict = false) {
  const miss = (e: unknown): never[] => { if (strict) throw e; return []; };
  const chars = new Map<string, CookCharRow>();
  const places = new Map<string, CookUniverseRow>();
  const streets = new Map<string, string>();
  // by row number (parcel and tax year) the address file answers in 3 s; by parcel and "year from" it took 18 to 24
  const years = [new Date().getUTCFullYear() - 2, new Date().getUTCFullYear() - 1];
  const one = async (b: string[]) => {
    const list = b.map((p) => `'${p}'`).join(",");
    const q = (base: string, p: Record<string, string>) => `${base}?${new URLSearchParams({ ...p, $limit: "5000" })}`;
    const [c, u, a] = await Promise.all([
      getJson(q(COOK_HOMES.chars, { $select: "pin,year,card,char_yrblt,char_bldg_sf,char_land_sf,char_beds,char_fbath,char_hbath,char_cnst_qlty,char_type_resd", $where: `pin in (${list}) AND year >= 2023` }), f).catch(miss),
      getJson(q(COOK_HOMES.universe, { $select: "pin,lat,lon,zip_code", $where: `pin in (${list})` }), f).catch(miss),
      getJson(q(COOK_HOMES.addresses, { $select: "pin,year,prop_address_full", $where: strict ? `row_id in (${b.flatMap((p) => years.map((y) => `'${p}${y}'`)).join(",")})` : `pin in (${list}) AND year >= 2023` }), f).catch(miss),
    ]);
    for (const r of c as CookCharRow[]) {
      const k = pin14(r.pin), prev = chars.get(k);
      if (!prev || Number(r.year) > Number(prev.year) || (Number(r.year) === Number(prev.year) && Number(r.card) < Number(prev.card))) chars.set(k, r);
    }
    for (const r of u as CookUniverseRow[]) places.set(pin14(r.pin), r);
    for (const r of a as { pin: string; prop_address_full?: string }[]) if (r.prop_address_full) streets.set(pin14(r.pin), r.prop_address_full.trim());
  };
  // the loader (`strict`) reads three batches at a time
  for (const some of chunks(chunks(pins, 200), strict ? 3 : 1)) await Promise.all(some.map(one));
  return { chars, places, streets };
}

/** Size, year and location of Cook County houses by PIN, for the agents' values. */
export async function cookHouses(pins: string[], f: Fetch = fetch) {
  const { chars, places } = await cookPlaces(pins.map(pin14), f);
  return new Map(pins.map((pin) => {
    const c = chars.get(pin14(pin)), u = places.get(pin14(pin));
    const sale = cookToSales([{ pin: pin14(pin), sale_date: "1900-01-01", sale_price: 1, class: "202" } as unknown as CookSaleRow], chars, places)[0];
    return [pin, {
      sqft: c ? num(c.char_bldg_sf) : null, yearBuilt: c ? num(c.char_yrblt) : null,
      lat: u?.lat != null ? Number(u.lat) : null, lng: u?.lon != null ? Number(u.lon) : null, facts: sale?.facts,
    }] as const;
  }));
}

const cook: LiveMarket = {
  id: "cook",
  source: "Cook County Assessor sales and house characteristics",
  async load(fromIso, toIso, f = fetch) {
    const twp = CHICAGO_TOWNSHIPS.map((t) => `'${t}'`).join(",");
    const rows: CookSaleRow[] = [];
    for (let off = 0; off < 500000; off += 50000) {
      const p = new URLSearchParams({
        $select: "pin,sale_date,sale_price,class,township_code,seller_name,buyer_name,deed_type,is_multisale,sale_filter_same_sale_within_365,sale_filter_less_than_10k,sale_filter_deed_type",
        $where: `sale_date >= '${fromIso}T00:00:00' AND sale_date < '${toIso}T00:00:00' AND township_code in (${twp}) AND starts_with(class, '2')`,
        $order: "sale_date", $limit: "50000", $offset: String(off),
      });
      const page = await getJson(`${COOK_HOMES.sales}?${p}`, f, 60000);
      rows.push(...page);
      if (page.length < 50000) break;
    }
    const { chars, places, streets } = await cookPlaces([...new Set(rows.map((r) => pin14(r.pin)))], f);
    return cookToSales(rows, chars, places).map((s) => ({ ...s, address: streets.get(s.parcelId!) ?? s.address }));
  },
  async findParcel(address, zip, f = fetch) {
    const { street } = splitAddress(address);
    if (!/^\d+\s+\S/.test(street)) return null;
    const p = new URLSearchParams({
      $select: "pin,prop_address_full,prop_address_zipcode_1,year",
      $where: `(upper(prop_address_full) = '${sqlText(street)}' OR starts_with(upper(prop_address_full), '${sqlText(street)} '))${zip ? ` AND prop_address_zipcode_1 = '${zip}'` : ""}`,
      $order: "year DESC", $limit: "200",
    });
    const rows: any[] = (await getJson(`${COOK_HOMES.addresses}?${p}`, f)) ?? [];
    const houses = rows.map((r) => ({ address: String(r.prop_address_full).trim(), zip: String(r.prop_address_zipcode_1 ?? "").slice(0, 5), market: "cook" }));
    const picked = pickHouse(readAddress(address), houses);
    const hit = picked && rows[houses.findIndex((h) => h.address === picked.address && h.zip === picked.zip)];
    if (!hit) return null;
    const pin = pin14(hit.pin);
    const { chars, places } = await cookPlaces([pin], f);
    const c = chars.get(pin), u = places.get(pin);
    const sale = cookToSales([{ pin, sale_date: "1900-01-01", sale_price: 1, class: "202" } as unknown as CookSaleRow], chars, places)[0];
    return {
      parcelId: pin, address: String(hit.prop_address_full).trim(), zip: String(u?.zip_code ?? hit.prop_address_zipcode_1 ?? "").slice(0, 5),
      sqft: c ? num(c.char_bldg_sf) : null, yearBuilt: c ? num(c.char_yrblt) : null,
      location: u?.lat != null && u?.lon != null ? { lat: Number(u.lat), lng: Number(u.lon) } : null,
      facts: sale?.facts,
    };
  },
};

// ---------- Cleveland (Cuyahoga County Fiscal Office) ----------
const cuyahoga: LiveMarket = {
  id: "cuyahoga",
  source: "Cuyahoga County Fiscal Office sales",
  async load(fromIso, toIso, f = fetch) {
    const feats: any[] = [];
    for (let off = 0; off < 200000; off += 2000) {
      const b = await getJson(cuyahogaPageUrl(fromIso, toIso, off), f, 60000);
      feats.push(...(b.features ?? []));
      if (!b.exceededTransferLimit && (b.features ?? []).length < 2000) break;
    }
    return cuyahogaToSales(feats);
  },
  // The county's parcel service now needs a token, so a house is found from its own sale since 2021 (market_sales).
  findParcel: null,
};

export const LIVE_MARKETS: Record<string, LiveMarket> = { philadelphia: philly, cook, cuyahoga };

/** The newest sale of a typed-in address among a market's loaded sales, as a parcel (for markets without a parcel feed). */
export function parcelFromSales(sales: Sale[], address: string): MarketParcel | null {
  const h = pickHouse(readAddress(address), sales.map((s) => ({ address: s.address, zip: s.zip, market: "" })));
  const s = h && sales.filter((x) => x.address === h.address && x.zip === h.zip).sort((a, b) => b.saleDate.localeCompare(a.saleDate))[0];
  if (!s) return null;
  return { parcelId: s.parcelId ?? "", address: s.address, zip: s.zip, sqft: s.sqft, yearBuilt: s.facts?.yearBuilt ?? null, location: s.lat != null && s.lng != null ? { lat: s.lat, lng: s.lng } : null, facts: s.facts };
}

/** Row for the shared `market_sales` table: public sale records, parties reduced to business / person. */
export interface MarketSaleRow {
  market: string; sale_key: string; parcel_id: string | null; address: string; street: string; zip: string; sale_date: string; price: number;
  sqft: number | null; lat: number | null; lng: number | null; arms_length: boolean; buyer_business: boolean; seller_business: boolean; facts: Sale["facts"] | null;
}

export function toMarketRows(market: string, sales: Sale[]): MarketSaleRow[] {
  const seen = new Set<string>();
  const out: MarketSaleRow[] = [];
  for (const s of sales) {
    const sale_key = `${s.parcelId ?? s.address}|${s.saleDate}|${Math.round(s.price)}`;
    if (seen.has(sale_key)) continue;
    seen.add(sale_key);
    out.push({
      market, sale_key, parcel_id: s.parcelId ?? null, address: s.address, street: normalizeAddress(s.address), zip: s.zip, sale_date: s.saleDate, price: Math.round(s.price),
      sqft: s.sqft, lat: s.lat ?? null, lng: s.lng ?? null, arms_length: s.armsLength, buyer_business: isBusiness(s.buyer ?? ""), seller_business: isBusiness(s.seller ?? ""), facts: s.facts ?? null,
    });
  }
  return out;
}

/** Back to engine Sales (the valuation only needs whether each party is a business). */
export function fromMarketRows(rows: MarketSaleRow[]): Sale[] {
  return rows.map((r) => ({
    address: r.address, zip: r.zip, saleDate: String(r.sale_date).slice(0, 10), price: Number(r.price), sqft: r.sqft == null ? null : Number(r.sqft),
    buyer: r.buyer_business ? "BUSINESS LLC" : "PERSON", seller: r.seller_business ? "BUSINESS LLC" : "PERSON", armsLength: r.arms_length, condition: "unknown",
    lat: r.lat == null ? null : Number(r.lat), lng: r.lng == null ? null : Number(r.lng), parcelId: r.parcel_id ?? undefined, facts: r.facts ?? undefined,
  }));
}

/** Bounding box about `miles` around a point, for a cheap indexed comps query. */
export function boxAround(lat: number, lng: number, miles: number) {
  const dLat = miles / 69;
  const dLng = miles / (69 * Math.cos((lat * Math.PI) / 180));
  return { minLat: lat - dLat, maxLat: lat + dLat, minLng: lng - dLng, maxLng: lng + dLng };
}
