/**
 * Cook County, IL (Chicago and suburbs): free Assessor open data on Socrata, no key needed.
 * - Assessed values (uzyt-m557): market ≈ assessed ÷ level of assessment (10% for most classes, 25% for commercial
 *   and industrial class 5), so $2M+ parcels can be found from the county's own numbers.
 * - Parcel addresses (3723-97qp): property address, owner name and the tax bill's mailing address.
 * - Parcel universe (nj4t-kc8j): class, ZIP, and the parcel's coordinates.
 * - Parcel sales (wvhk-k5uv): recorded sales since 1999 with price, deed type, BUYER and SELLER names.
 * The result is the same LandParcel / LandDeal shape the Detroit desk uses, so ranking, developers,
 * relationships and the max offer work unchanged.
 */
import type { LandDeal, LandParcel } from "../land";
import type { Sale } from "../types";
import { normalizeBuyer } from "../buyers";

const HOST = "https://datacatalog.cookcountyil.gov/resource";
export const COOK = {
  values: `${HOST}/uzyt-m557.json`,
  addresses: `${HOST}/3723-97qp.json`,
  universe: `${HOST}/nj4t-kc8j.json`,
  sales: `${HOST}/wvhk-k5uv.json`,
} as const;

/** Level of assessment by class: 25% for class 5 (commercial/industrial), 10% for the rest; exempt has none. */
export function cookLevel(cls: string | null | undefined): number | null {
  const c = (cls ?? "").trim().toUpperCase();
  if (!c || c === "EX" || c.startsWith("4")) return null; // exempt and not-for-profit (class 4) aren't for sale to developers
  if (c.startsWith("5")) return 0.25;
  return 0.1;
}

/** Plain-words property kind from the class code (Cook County classification). */
export function cookClassDescription(cls: string | null | undefined): string {
  const c = (cls ?? "").trim();
  if (c.startsWith("1")) return c === "100" ? "VACANT LAND" : "VACANT-MINOR IMPROVEMENT";
  if (c === "299" || c === "399") return "CONDOMINIUM";
  if (c.startsWith("2")) return "RESIDENTIAL-IMPROVED";
  if (c.startsWith("3")) return "MULTIFAMILY";
  if (/^5(5|8|9)/.test(c)) return "INDUSTRIAL-IMPROVED";
  if (c.startsWith("5")) return "COMMERCIAL-IMPROVED";
  if (/^[678]/.test(c)) return "INCENTIVE COMMERCIAL/INDUSTRIAL";
  return `CLASS ${c}`;
}

const enc = (s: string) => encodeURIComponent(s);
const pinList = (pins: string[]) => pins.map((p) => `'${p.replace(/\D/g, "")}'`).join(",");

/** Parcels whose assessed value implies a market value of at least `minValue`, newest tax year. */
export function cookHighValueUrl(minValue: number, year: number, offset = 0, limit = 5000): string {
  const res = Math.floor(minValue * 0.1), com = Math.floor(minValue * 0.25);
  const where = `year='${year}' AND ((class like '5%' AND mailed_tot>=${com}) OR (class not like '5%' AND class not like '4%' AND class!='EX' AND mailed_tot>=${res}))`;
  return `${COOK.values}?$select=pin,year,class,mailed_tot,mailed_land,mailed_bldg&$where=${enc(where)}&$order=pin&$limit=${limit}&$offset=${offset}`;
}

export const cookAddressesUrl = (pins: string[], year: number) =>
  `${COOK.addresses}?$where=${enc(`year='${year}' AND pin in(${pinList(pins)})`)}&$limit=${pins.length * 2}`;

export const cookUniverseUrl = (pins: string[], year: number) =>
  `${COOK.universe}?$select=pin,class,lon,lat,zip_code,township_name&$where=${enc(`year='${year}' AND pin in(${pinList(pins)})`)}&$limit=${pins.length * 2}`;

/** Sales of `minPrice`+ since a date. */
export function cookSalesUrl(sinceIso: string, minPrice = 1_000_000, offset = 0, limit = 5000): string {
  const where = `sale_price>=${minPrice} AND sale_date>='${sinceIso}'`;
  return `${COOK.sales}?$select=pin,sale_date,sale_price,doc_no,deed_type,class,buyer_name,seller_name,is_multisale,num_parcels_sale,sale_filter_deed_type&$where=${enc(where)}&$order=doc_no&$limit=${limit}&$offset=${offset}`;
}

export interface CookValueRow { pin: string; year: string; class: string; mailed_tot: string; mailed_land?: string; mailed_bldg?: string }
export interface CookAddressRow {
  pin: string; prop_address_full?: string; prop_address_city_name?: string; prop_address_zipcode_1?: string;
  owner_address_name?: string; mail_address_name?: string; mail_address_full?: string; mail_address_city_name?: string;
  mail_address_state?: string; mail_address_zipcode_1?: string;
}
export interface CookUniverseRow { pin: string; class?: string; lon?: string; lat?: string; zip_code?: string; township_name?: string }
export interface CookSaleRow {
  pin: string; sale_date: string; sale_price: string; doc_no?: string; deed_type?: string; class?: string;
  buyer_name?: string; seller_name?: string; is_multisale?: boolean | string; num_parcels_sale?: string; sale_filter_deed_type?: boolean | string;
}

const n = (v: string | undefined) => (v == null || v === "" ? 0 : Number(v) || 0);
const clean = (s?: string) => (s ?? "").replace(/\s+/g, " ").trim();
const usd = (v: number) => `$${Math.round(v).toLocaleString("en-US")}`;

/** One Cook parcel in the desk's shape, or null when it's exempt or not-for-profit. */
export function cookParcel(v: CookValueRow, a?: CookAddressRow, u?: CookUniverseRow): LandParcel | null {
  const level = cookLevel(v.class);
  const assessed = n(v.mailed_tot);
  if (!level || assessed <= 0) return null;
  const market = assessed / level;
  const mailing = [a?.mail_address_full, a?.mail_address_city_name, a?.mail_address_state, a?.mail_address_zipcode_1].map(clean).filter(Boolean).join(", ");
  const lat = u?.lat ? Number(u.lat) : null, lng = u?.lon ? Number(u.lon) : null;
  const careOf = clean(a?.mail_address_name);
  const owner = clean(a?.owner_address_name) || careOf;
  return {
    parcelId: v.pin,
    address: clean(a?.prop_address_full),
    zip: clean(a?.prop_address_zipcode_1) || clean(u?.zip_code),
    owner,
    careOf: careOf && careOf !== owner ? careOf : null,
    mailing: mailing || null,
    ownerState: clean(a?.mail_address_state).toUpperCase() || null,
    propertyClass: cookClassDescription(v.class),
    use: `Cook class ${v.class}`,
    zoning: null,
    improved: !String(v.class).startsWith("1"),
    acres: 0,
    assessed,
    landValue: n(v.mailed_land) / level,
    taxable: true,
    lastSaleDate: null,
    lastSalePrice: null,
    floodZone: null,
    historicDistrict: null,
    nez: null,
    relatedParcelId: null,
    lat: Number.isFinite(lat) ? lat : null,
    lng: Number.isFinite(lng) ? lng : null,
    marketValue: market,
    marketValueSource: `Cook County assessed ${usd(assessed)} ÷ ${level * 100}% level (class ${v.class}), ${v.year}`,
    market: "cook",
    marketState: "IL",
  };
}

const truthy = (v: unknown) => v === true || v === "true";

/**
 * Collapse sale rows into deals: one deed (doc_no) is one deal, whatever number of parcels it carried;
 * the price is the deed's price, never summed. Rows the Assessor flags as a non-market deed type are left out.
 */
export function cookDeals(rows: CookSaleRow[], coords: Map<string, { lat: number; lng: number }> = new Map(), minPrice = 1_000_000): LandDeal[] {
  const deals = new Map<string, LandDeal>();
  for (const r of rows) {
    const price = n(r.sale_price);
    if (price < minPrice || truthy(r.sale_filter_deed_type)) continue;
    const buyer = normalizeBuyer(clean(r.buyer_name));
    if (!buyer) continue;
    const date = r.sale_date.slice(0, 10);
    const key = r.doc_no ? `doc:${r.doc_no}` : `${buyer}|${date}|${price}`;
    const c = coords.get(r.pin);
    const d = deals.get(key) ?? {
      date, price, buyer, seller: normalizeBuyer(clean(r.seller_name)), parcels: [], addresses: [],
      propertyClass: cookClassDescription(r.class), multiParcel: truthy(r.is_multisale) || n(r.num_parcels_sale) > 1,
      lat: c?.lat ?? null, lng: c?.lng ?? null,
    };
    if (!d.parcels.includes(r.pin)) d.parcels.push(r.pin);
    if (d.lat == null && c) { d.lat = c.lat; d.lng = c.lng; }
    deals.set(key, d);
  }
  return [...deals.values()].sort((a, b) => b.date.localeCompare(a.date));
}

async function getJson<T>(url: string, fetchImpl: typeof fetch): Promise<T> {
  let last: unknown;
  for (let i = 0; i < 3; i++) {
    try {
      const r = await fetchImpl(url, { signal: AbortSignal.timeout(30000) });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return (await r.json()) as T;
    } catch (e) {
      last = e;
      await new Promise((res) => setTimeout(res, 1000 * (i + 1)));
    }
  }
  throw new Error(`Cook County open data failed: ${last instanceof Error ? last.message : String(last)}`);
}

async function paged<T>(make: (offset: number) => string, fetchImpl: typeof fetch, limit = 5000, maxPages = 40): Promise<T[]> {
  const out: T[] = [];
  for (let p = 0; p < maxPages; p++) {
    const rows = await getJson<T[]>(make(p * limit), fetchImpl);
    out.push(...rows);
    if (rows.length < limit) break;
  }
  return out;
}

/** Owners/addresses and coordinates for a set of PINs (200 per request, 4 at a time). */
export async function cookLookups(pins: string[], year: number, fetchImpl: typeof fetch = fetch) {
  const addr = new Map<string, CookAddressRow>(), uni = new Map<string, CookUniverseRow>();
  const chunks: string[][] = [];
  for (let i = 0; i < pins.length; i += 200) chunks.push(pins.slice(i, i + 200));
  for (let i = 0; i < chunks.length; i += 4) {
    await Promise.all(chunks.slice(i, i + 4).map(async (chunk) => {
      const [a, u] = await Promise.all([
        getJson<CookAddressRow[]>(cookAddressesUrl(chunk, year), fetchImpl).catch(() => []),
        getJson<CookUniverseRow[]>(cookUniverseUrl(chunk, year), fetchImpl).catch(() => []),
      ]);
      for (const r of a) addr.set(r.pin, r);
      for (const r of u) uni.set(r.pin, r);
    }));
  }
  const coords = new Map<string, { lat: number; lng: number }>();
  for (const [pin, u] of uni) if (u.lat && u.lon) coords.set(pin, { lat: Number(u.lat), lng: Number(u.lon) });
  return { addr, uni, coords };
}

/** One page of $minValue+ parcels, with owners and coordinates. `done` when the county has no more rows. */
export async function fetchCookParcelsPage(minValue: number, year: number, offset: number, limit = 2000, fetchImpl: typeof fetch = fetch) {
  const values = await getJson<CookValueRow[]>(cookHighValueUrl(minValue, year, offset, limit), fetchImpl);
  const { addr, uni } = await cookLookups(values.map((v) => v.pin), year, fetchImpl);
  const parcels = values.map((v) => cookParcel(v, addr.get(v.pin), uni.get(v.pin))).filter((p): p is LandParcel => p !== null);
  return { parcels, rows: values.length, done: values.length < limit };
}

/** One page of $1M+ deals since a date (coordinates and addresses joined). */
export async function fetchCookDealsPage(sinceIso: string, year: number, offset: number, limit = 4000, fetchImpl: typeof fetch = fetch) {
  const sales = await getJson<CookSaleRow[]>(cookSalesUrl(sinceIso, 1_000_000, offset, limit), fetchImpl);
  const { addr, coords } = await cookLookups([...new Set(sales.map((s) => s.pin))], year, fetchImpl);
  const deals = cookDeals(sales, coords).map((d) => ({ ...d, addresses: d.parcels.map((p) => addr.get(p)?.prop_address_full ?? "").filter(Boolean), zip: addr.get(d.parcels[0])?.prop_address_zipcode_1 }));
  return { deals, rows: sales.length, done: sales.length < limit };
}

/** Cook County $minValue+ parcels with owners and coordinates, plus $1M+ deals in the last `years` years. */
export async function fetchCookLand(
  minValue = 2_000_000,
  today = new Date(),
  fetchImpl: typeof fetch = fetch,
  years = 3,
  taxYear = today.getUTCFullYear(),
): Promise<{ parcels: LandParcel[]; deals: LandDeal[] }> {
  let values = await paged<CookValueRow>((o) => cookHighValueUrl(minValue, taxYear, o), fetchImpl);
  if (!values.length) values = await paged<CookValueRow>((o) => cookHighValueUrl(minValue, taxYear - 1, o), fetchImpl);
  const year = Number(values[0]?.year ?? taxYear);
  const since = new Date(today);
  since.setUTCFullYear(since.getUTCFullYear() - years);
  const sales = await paged<CookSaleRow>((o) => cookSalesUrl(since.toISOString().slice(0, 10), 1_000_000, o), fetchImpl);

  const addr = new Map<string, CookAddressRow>(), uni = new Map<string, CookUniverseRow>();
  const pins = [...new Set([...values.map((v) => v.pin), ...sales.map((s) => s.pin)])];
  for (let i = 0; i < pins.length; i += 200) {
    const chunk = pins.slice(i, i + 200);
    const [a, u] = await Promise.all([
      getJson<CookAddressRow[]>(cookAddressesUrl(chunk, year), fetchImpl).catch(() => []),
      getJson<CookUniverseRow[]>(cookUniverseUrl(chunk, year), fetchImpl).catch(() => []),
    ]);
    for (const r of a) addr.set(r.pin, r);
    for (const r of u) uni.set(r.pin, r);
  }
  const coords = new Map<string, { lat: number; lng: number }>();
  for (const [pin, u] of uni) if (u.lat && u.lon) coords.set(pin, { lat: Number(u.lat), lng: Number(u.lon) });

  const parcels = values.map((v) => cookParcel(v, addr.get(v.pin), uni.get(v.pin))).filter((p): p is LandParcel => p !== null);
  const deals = cookDeals(sales, coords).map((d) => ({ ...d, addresses: d.parcels.map((p) => addr.get(p)?.prop_address_full ?? "").filter(Boolean) }));
  return { parcels, deals };
}

const COOK_HOME_CLASSES = /^(RESIDENTIAL|CONDOMINIUM|MULTIFAMILY)/i;

/**
 * Cook deeds ($1M+, already collapsed one per deed by `cookDeals`) as sales the Buyer Engine can profile.
 * The Assessor's deed-type filter already dropped non-market deeds, so every row counts as arm's length.
 * Condition isn't knowable from a Cook deed, so it stays "unknown". A deed carrying 3+ properties is a
 * portfolio: it becomes one row per property at the deed's price, which `buildBuyerProfiles` counts as one buy
 * and keeps out of the price range. One or two parcels (a condo and its parking space) stay one sale.
 */
export function cookBuyerSales(deals: LandDeal[]): Sale[] {
  const out: Sale[] = [];
  for (const d of deals) {
    // Homes only: houses, condos and apartment buildings. Industrial, commercial, land and exempt deeds are left out.
    if (!COOK_HOME_CLASSES.test(d.propertyClass)) continue;
    const places = d.addresses.length ? d.addresses : d.parcels;
    const base = {
      zip: d.zip ?? "",
      saleDate: d.date,
      price: d.price,
      sqft: null,
      buyer: d.buyer,
      seller: d.seller,
      armsLength: true,
      condition: "unknown" as const,
      lat: d.lat,
      lng: d.lng,
    };
    if (d.parcels.length >= 3) for (const p of places) out.push({ ...base, address: p });
    else out.push({ ...base, address: places[0] ?? "" });
  }
  return out;
}
