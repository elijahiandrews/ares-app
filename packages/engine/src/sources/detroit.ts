import type { HouseFacts, Sale } from "../types";
import { countyLine, pickHouse, readAddress, type House } from "../addressSearch";

/**
 * City of Detroit open data (Office of the Assessor), ArcGIS feature services.
 * Free, refreshed by the city, no key needed. These are the sources the
 * old Detroit desk prototype was validated on in ZIP 48202 (Nov 2026).
 */
export const DETROIT = {
  sales:
    "https://services2.arcgis.com/qvkbeam7Wirps6zC/ArcGIS/rest/services/assessor_property_sales_view/FeatureServer/0/query",
  parcels:
    "https://services2.arcgis.com/qvkbeam7Wirps6zC/ArcGIS/rest/services/parcel_file_current/FeatureServer/0/query",
  /** BSEED building permits, 2019 on. */
  permits:
    "https://services2.arcgis.com/qvkbeam7Wirps6zC/ArcGIS/rest/services/bseed_building_permits/FeatureServer/0/query",
} as const;

/** term_of_sale codes that mean a true market sale between strangers. */
const ARMS_LENGTH = /^(03|19)-/;
const BUSINESS = /\b(LLC|L L C|INC|CORP|CO|COMPANY|LTD|LP|TRUST|HOLDINGS|PROPERTIES|GROUP|INVESTMENTS?|CAPITAL|REALTY|VENTURES)\b/i;

export const isBusiness = (name: string) => BUSINESS.test(name);

/**
 * Renovated = an investor sold to a person (a flip reaching an end buyer).
 * As-is     = a business bought it (an investor purchase).
 */
export function classify(buyer: string, seller: string): Sale["condition"] {
  if (isBusiness(buyer)) return "as-is";
  if (isBusiness(seller)) return "renovated";
  return "unknown";
}

export function salesQueryUrl(zip: string, sinceIso: string): string {
  const where = `sale_date>=DATE '${sinceIso}' AND zip_code='${zip.replace(/\D/g, "")}'`;
  const p = new URLSearchParams({
    where,
    outFields:
      "parcel_id,address,sale_date,amt_sale_price,grantor,grantee,term_of_sale,property_class_description,zip_code,latitude,longitude",
    returnGeometry: "false",
    resultRecordCount: "2000",
    f: "json",
  });
  return `${DETROIT.sales}?${p}`;
}

/** Sales within `miles` of a point since a date (any ZIP). */
export function nearbySalesQueryUrl(lat: number, lng: number, sinceIso: string, miles = 1): string {
  const p = new URLSearchParams({
    where: `sale_date>=DATE '${sinceIso}'`,
    geometry: `${lng},${lat}`,
    geometryType: "esriGeometryPoint",
    inSR: "4326",
    spatialRel: "esriSpatialRelIntersects",
    distance: String(Math.round(miles * 1609.34)),
    units: "esriSRUnit_Meter",
    outFields:
      "parcel_id,address,sale_date,amt_sale_price,grantor,grantee,term_of_sale,property_class_description,zip_code,latitude,longitude",
    returnGeometry: "false",
    resultRecordCount: "2000",
    f: "json",
  });
  return `${DETROIT.sales}?${p}`;
}

export function floorAreaQueryUrl(parcelIds: string[]): string {
  const list = parcelIds.map((id) => `'${id.replace(/'/g, "")}'`).join(",");
  const p = new URLSearchParams({
    where: `parcel_id IN (${list})`,
    outFields: "parcel_id,total_floor_area,year_built",
    returnGeometry: "false",
    f: "json",
  });
  return `${DETROIT.parcels}?${p}`;
}

export interface ArcgisSale {
  parcel_id: string;
  address: string;
  sale_date: number | string;
  amt_sale_price: number;
  grantor: string;
  grantee: string;
  term_of_sale: string;
  property_class_description?: string;
  zip_code: string;
  latitude?: number | null;
  longitude?: number | null;
}

const isoDate = (v: number | string) => new Date(v).toISOString().slice(0, 10);

/** Turn ArcGIS rows plus a parcel -> floor area map into engine Sales (residential only). */
export function toSales(
  rows: ArcgisSale[],
  floorArea: Record<string, number> = {},
): Sale[] {
  const seen = new Set<string>();
  return rows
    .filter((r) => /RESIDENTIAL/i.test(r.property_class_description ?? "RESIDENTIAL"))
    .filter((r) => !/CONDO/i.test(r.property_class_description ?? ""))
    .filter((r) => !/\bUNIT\b|#/i.test(r.address ?? "")) // condo units are not house comps
    .filter((r) => {
      // the county can record one sale several times (per grantee name, or a re-recorded deed)
      const key = `${r.address}|${r.amt_sale_price}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .map((r) => ({
      address: r.address,
      zip: String(r.zip_code),
      saleDate: isoDate(r.sale_date),
      price: Number(r.amt_sale_price) || 0,
      sqft: floorArea[r.parcel_id] ?? null,
      buyer: r.grantee ?? "",
      seller: r.grantor ?? "",
      armsLength: ARMS_LENGTH.test(r.term_of_sale ?? ""),
      condition: classify(r.grantee ?? "", r.grantor ?? ""),
      lat: typeof r.latitude === "number" ? r.latitude : null,
      lng: typeof r.longitude === "number" ? r.longitude : null,
      parcelId: r.parcel_id,
    }));
}

/** Detroit house details (parcel file) for a batch of parcels: year built, lot, style. */
export function factsQueryUrl(parcelIds: string[]): string {
  const list = parcelIds.map((id) => `'${id.replace(/'/g, "")}'`).join(",");
  const p = new URLSearchParams({
    where: `parcel_id IN (${list})`,
    outFields: "parcel_id,year_built,total_square_footage,total_acreage,frontage,depth,building_style,total_floor_area",
    returnGeometry: "false",
    f: "json",
  });
  return `${DETROIT.parcels}?${p}`;
}

/** Detroit building permits (BSEED) in a ZIP issued on or after a date, one page. */
export function permitsPageUrl(zip: string, sinceIso: string, offset = 0): string {
  const p = new URLSearchParams({
    where: `zip_code='${zip.replace(/\D/g, "")}' AND issued_date>=DATE '${sinceIso}'`,
    outFields: "parcel_id,issued_date,amt_estimated_contractor_cost,amt_permit_cost,permit_type,num_stories",
    returnGeometry: "false",
    orderByFields: "issued_date",
    resultRecordCount: "2000",
    resultOffset: String(offset),
    f: "json",
  });
  return `${DETROIT.permits}?${p}`;
}

/** One Detroit parcel-file row to house facts. */
export function detroitFacts(a: { year_built?: number | null; total_square_footage?: number | null; total_acreage?: number | null; frontage?: number | null; depth?: number | null; building_style?: string | null }): HouseFacts {
  const lot = a.total_square_footage && a.total_square_footage > 0 ? a.total_square_footage
    : a.total_acreage && a.total_acreage > 0 ? a.total_acreage * 43560
    : a.frontage && a.depth ? a.frontage * a.depth : null;
  return {
    yearBuilt: a.year_built && a.year_built > 1800 ? a.year_built : null,
    lotSqft: lot ? Math.round(lot) : null,
    style: a.building_style?.trim() || null,
  };
}

/**
 * "303 Marston St, Detroit, MI 48202" -> "303 MARSTON".
 * Detroit's parcel file stores addresses as house number + street name, mostly without suffixes.
 */
export function normalizeAddress(input: string): string {
  const first = input.split(",")[0] ?? "";
  return first
    .toUpperCase()
    .replace(/[.#]/g, " ")
    .replace(/\b(STREET|ST|AVENUE|AVE|ROAD|RD|BOULEVARD|BLVD|DRIVE|DR|COURT|CT|PLACE|PL|LANE|LN|PARKWAY|PKWY|TERRACE|TER)\b\s*$/, "")
    .replace(/\s+/g, " ")
    .trim();
}

export function parcelQueryUrl(normalized: string, exact = true): string {
  const safe = normalized.replace(/'/g, "''");
  const p = new URLSearchParams({
    where: exact ? `address='${safe}'` : `address LIKE '${safe}%'`,
    outFields: "parcel_id,address,zip_code,total_floor_area,year_built,taxpayer_1",
    returnGeometry: "true",
    outSR: "4326",
    resultRecordCount: "5",
    f: "json",
  });
  return `${DETROIT.parcels}?${p}`;
}

export interface DetroitParcel {
  parcelId: string;
  address: string;
  zip: string;
  sqft: number | null;
  yearBuilt: number | null;
  /** Center of the lot, for the map. */
  location: { lat: number; lng: number } | null;
}

/** Average of the lot outline's corners (good enough to drop a pin on a city lot). */
export function centerOf(geometry?: { rings?: number[][][]; x?: number; y?: number }): { lat: number; lng: number } | null {
  if (geometry?.x != null && geometry?.y != null) return { lat: geometry.y, lng: geometry.x };
  const pts = geometry?.rings?.[0];
  if (!pts?.length) return null;
  const lng = pts.reduce((a, p) => a + p[0], 0) / pts.length;
  const lat = pts.reduce((a, p) => a + p[1], 0) / pts.length;
  return Number.isFinite(lat) && Number.isFinite(lng) ? { lat, lng } : null;
}

/** The parcel with this exact parcel ID (fast: no address search). */
export function parcelByIdQueryUrl(parcelId: string): string {
  const p = new URLSearchParams({
    where: `parcel_id='${parcelId.replace(/'/g, "")}'`,
    outFields: "parcel_id,address,zip_code,total_floor_area,year_built,taxpayer_1",
    returnGeometry: "true",
    outSR: "4326",
    resultRecordCount: "1",
    f: "json",
  });
  return `${DETROIT.parcels}?${p}`;
}

type ParcelBody = {
  features?: {
    attributes: { parcel_id: string; address: string; zip_code: string; total_floor_area: number; year_built: number };
    geometry?: { rings?: number[][][]; x?: number; y?: number };
  }[];
};

function toParcel(body: ParcelBody): DetroitParcel | null {
  const feature = body.features?.[0];
  const hit = feature?.attributes;
  if (!hit) return null;
  return {
    parcelId: hit.parcel_id,
    address: hit.address,
    zip: String(hit.zip_code ?? ""),
    sqft: hit.total_floor_area > 0 ? hit.total_floor_area : null,
    yearBuilt: hit.year_built > 0 ? hit.year_built : null,
    location: centerOf(feature?.geometry),
  };
}

/** Find a parcel by its county parcel ID. Returns null when Detroit has no match. */
export async function findDetroitParcelById(parcelId: string, fetchImpl: typeof fetch = fetch): Promise<DetroitParcel | null> {
  if (!parcelId.trim()) return null;
  return toParcel(await getJson<ParcelBody>(parcelByIdQueryUrl(parcelId), fetchImpl));
}

/** Every Detroit parcel with this house number (one small, cacheable answer; it serves typo and "did you mean" checks). */
export function houseNumberQueryUrl(number: string): string {
  const p = new URLSearchParams({
    where: `address LIKE '${number.replace(/[^0-9A-Z]/gi, "")} %'`,
    outFields: "parcel_id,address,zip_code",
    returnGeometry: "false",
    resultRecordCount: "1000",
    f: "json",
  });
  return `${DETROIT.parcels}?${p}`;
}

export async function detroitHousesAt(number: string, fetchImpl: typeof fetch = fetch): Promise<House[]> {
  const b = await getJson<ParcelBody>(houseNumberQueryUrl(number), fetchImpl);
  return (b.features ?? [])
    .filter((f) => f.attributes?.address)
    .map((f) => ({ address: f.attributes.address.trim(), zip: String(f.attributes.zip_code ?? "").slice(0, 5), market: "detroit", parcelId: f.attributes.parcel_id }));
}

/**
 * Find the parcel for a typed address. Returns null when no Detroit record says what was typed, or when several do:
 * the caller offers choices (rankHouses) instead of pricing a house the person didn't ask for.
 */
export async function findDetroitParcel(
  input: string,
  fetchImpl: typeof fetch = fetch,
): Promise<DetroitParcel | null> {
  const typed = readAddress(input);
  const norm = countyLine(typed);
  if (!typed.number || !/^\d+[A-Z]?\s+\S/.test(norm)) return null;
  if (!typed.unit) {
    const hit = toParcel(await getJson<ParcelBody>(parcelQueryUrl(norm), fetchImpl));
    if (hit && (!typed.zip || !hit.zip || hit.zip.slice(0, 5) === typed.zip)) return hit;
  }
  const house = pickHouse(typed, await detroitHousesAt(typed.number, fetchImpl));
  return house?.parcelId ? findDetroitParcelById(house.parcelId, fetchImpl) : null;
}

/** GET a county URL as JSON, retrying once: the ArcGIS service sometimes errors under load. */
async function getJson<T>(url: string, fetchImpl: typeof fetch, tries = 2): Promise<T> {
  let last: unknown;
  for (let i = 0; i < tries; i++) {
    try {
      const res = await fetchImpl(url, { signal: AbortSignal.timeout(15000) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const body = (await res.json()) as T & { error?: unknown };
      if (body && (body as { error?: unknown }).error) throw new Error("service error");
      return body;
    } catch (e) {
      last = e;
      if (i < tries - 1) await new Promise((r) => setTimeout(r, 800));
    }
  }
  throw new Error(`Detroit county service failed: ${last instanceof Error ? last.message : String(last)}`);
}

/**
 * Fetch the last 12 months of sales in a Detroit ZIP, plus every sale within 1 mile of the house
 * (which can cross ZIP lines), with floor areas joined in.
 */
/** Months of sales a valuation reads. 24, not 12: proven flips need their purchase in view (Hestia Spec §8). */
export const SALES_MONTHS = 24;

/** Sales in a ZIP between two dates, one page at `offset` (the county caps pages at 1,000 rows even when asked for 2,000). */
export function salesPageUrl(zip: string, fromIso: string, toIso: string, offset = 0): string {
  const p = new URLSearchParams({
    where: `sale_date>=DATE '${fromIso}' AND sale_date<DATE '${toIso}' AND zip_code='${zip.replace(/\D/g, "")}'`,
    outFields:
      "parcel_id,address,sale_date,amt_sale_price,grantor,grantee,term_of_sale,property_class_description,zip_code,latitude,longitude",
    returnGeometry: "false",
    orderByFields: "sale_date",
    resultRecordCount: "2000",
    resultOffset: String(offset),
    f: "json",
    q: fromIso.slice(0, 7), // the city ignores it; `county_cache` drops dates from its keys, so without it every quarter shares one saved answer
  });
  return `${DETROIT.sales}?${p}`;
}

/** Sales within `miles` of a point between two dates, one page at `offset` (pages cap at 1,000 rows like the ZIP query). */
export function nearbySalesPageUrl(lat: number, lng: number, fromIso: string, toIso: string, offset = 0, miles = 1): string {
  const u = new URL(nearbySalesQueryUrl(lat, lng, fromIso, miles));
  u.searchParams.set("where", `sale_date>=DATE '${fromIso}' AND sale_date<DATE '${toIso}'`);
  u.searchParams.set("orderByFields", "sale_date,parcel_id");
  u.searchParams.set("resultOffset", String(offset));
  u.searchParams.set("q", fromIso.slice(0, 7)); // as in salesPageUrl
  return u.toString();
}

/** Calendar quarters from `sinceIso` to today (the first one starts at `sinceIso`). */
function salesQuarters(sinceIso: string, today: Date) {
  const out: { from: string; to: string }[] = [];
  const s = new Date(`${sinceIso}T00:00:00Z`);
  let y = s.getUTCFullYear(), q = Math.floor(s.getUTCMonth() / 3);
  const iso = (yy: number, m: number) => `${yy + Math.floor(m / 12)}-${String((m % 12) + 1).padStart(2, "0")}-01`;
  const end = today.toISOString().slice(0, 10);
  while (iso(y, q * 3) <= end) {
    out.push({ from: out.length ? iso(y, q * 3) : sinceIso, to: iso(y, q * 3 + 3) });
    if (++q === 4) { q = 0; y++; }
  }
  return out;
}

/**
 * The ZIP's arm's-length and other recorded sales for the last `SALES_MONTHS` months, plus sales within a mile of the
 * house across ZIP lines, with floor areas. Read one calendar quarter at a time, side by side, following pages by
 * what each page returned, so busy ZIPs aren't cut off at 1,000 sales. Past quarters' URLs don't change, so the
 * county cache answers them after the first read.
 */
export async function fetchDetroitSales(
  zip: string,
  today = new Date(),
  fetchImpl: typeof fetch = fetch,
  near?: { lat: number; lng: number } | null,
  months = SALES_MONTHS,
): Promise<Sale[]> {
  const since = new Date(today);
  since.setUTCMonth(since.getUTCMonth() - months);
  const sinceIso = isoDate(since.getTime());
  type Rows = { features?: { attributes: ArcgisSale }[]; exceededTransferLimit?: boolean };

  // follow pages by what each one returns: the county caps pages at 1,000 rows even when asked for 2,000
  const pages = async (url: (offset: number) => string) => {
    const rows: ArcgisSale[] = [];
    for (let page = 0; page < 20; page++) {
      const b = await getJson<Rows>(url(rows.length), fetchImpl);
      if (!b.features) throw new Error("Detroit sales service returned no rows");
      rows.push(...b.features.map((f) => f.attributes));
      if (!b.exceededTransferLimit || b.features.length === 0) break;
    }
    return rows;
  };
  const quarters = salesQuarters(sinceIso, today);
  const [zipRows, nearRows] = await Promise.all([
    Promise.all(quarters.map((q) => pages((o) => salesPageUrl(zip, q.from, q.to, o)))).then((r) => r.flat()),
    // sales within a mile across ZIP lines, also a quarter at a time; a slow or failed quarter only drops those
    near ? Promise.all(quarters.map((q) => pages((o) => nearbySalesPageUrl(near.lat, near.lng, q.from, q.to, o)).catch(() => [] as ArcgisSale[]))).then((r) => r.flat()) : Promise.resolve([] as ArcgisSale[]),
  ]);
  const rows = [...zipRows, ...nearRows];

  const ids = [...new Set(rows.map((r) => r.parcel_id))];
  const floorArea: Record<string, number> = {};
  const facts = new Map<string, HouseFacts>();
  const batches: string[][] = [];
  for (let i = 0; i < ids.length; i += 100) batches.push(ids.slice(i, i + 100));
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(4, batches.length) }, async () => {
      while (next < batches.length) {
        const batch = batches[next++];
        // sizes plus house details (year built, lot, style) in the same request
        const r = await fetchImpl(factsQueryUrl(batch), { signal: AbortSignal.timeout(15000) }).catch(() => null);
        if (!r || !r.ok) continue; // missing sizes only drop those sales from valuation
        const b = (await r.json().catch(() => ({}))) as { features?: { attributes: { parcel_id: string; total_floor_area: number } & Parameters<typeof detroitFacts>[0] }[] };
        for (const f of b.features ?? []) {
          if (f.attributes.total_floor_area > 0) floorArea[f.attributes.parcel_id] = f.attributes.total_floor_area;
          facts.set(f.attributes.parcel_id, detroitFacts(f.attributes));
        }
      }
    }),
  );
  return toSales(rows, floorArea).map((s) => (s.parcelId && facts.has(s.parcelId) ? { ...s, facts: facts.get(s.parcelId) } : s));
}

/** One recorded sale, as `grade_predictions` (migration 0076) takes it: parcel, date, price, arm's length. */
export interface GradeSale { p: string; d: string; pr: number; a: boolean }

/** One page of the whole city's sales between two dates, only the columns grading needs. */
export function gradeSalesPageUrl(fromIso: string, toIso: string, offset = 0): string {
  const p = new URLSearchParams({
    where: `sale_date>=DATE '${fromIso}' AND sale_date<DATE '${toIso}' AND amt_sale_price>=1000`,
    outFields: "parcel_id,address,sale_date,amt_sale_price,term_of_sale",
    returnGeometry: "false", orderByFields: "sale_date,parcel_id", resultRecordCount: "2000", resultOffset: String(offset), f: "json",
  });
  return `${DETROIT.sales}?${p}`;
}

/** The whole city's sales for the last `SALES_MONTHS` months, to grade saved predictions. A page that fails stops the run: a missing sale would grade a house on a later one. */
export async function fetchDetroitGradeSales(today = new Date(), fetchImpl: typeof fetch = fetch): Promise<GradeSale[]> {
  const since = new Date(today);
  since.setUTCMonth(since.getUTCMonth() - SALES_MONTHS);
  const quarters = salesQuarters(isoDate(since.getTime()), today);
  const rows: ArcgisSale[] = [];
  let next = 0;
  await Promise.all(Array.from({ length: 3 }, async () => {
    while (next < quarters.length) {
      const q = quarters[next++];
      for (let got = 0, page = 0; ; page++) {
        if (page >= 40) throw new Error("Detroit sales: too many pages in a quarter");
        const b = await getJson<{ features?: { attributes: ArcgisSale }[]; exceededTransferLimit?: boolean }>(gradeSalesPageUrl(q.from, q.to, got), fetchImpl);
        if (!b.features) throw new Error("Detroit sales service returned no rows");
        for (const f of b.features) rows.push(f.attributes);
        got += b.features.length;
        if (!b.exceededTransferLimit || b.features.length === 0) break;
      }
    }
  }));
  // `toSales` keeps the first of a sale recorded twice: make that the earliest one
  rows.sort((x, y) => (isoDate(x.sale_date) < isoDate(y.sale_date) ? -1 : 1));
  return toSales(rows, {}).filter((s) => s.parcelId).map((s) => ({ p: s.parcelId!, d: s.saleDate, pr: s.price, a: s.armsLength }));
}

// ---- Our own copy of the city's files (migration 0080). The city never indexed `address`, so a search by address can hang
// for a minute while everything below still answers: pages by record number, and sales by date.

const PARCEL_COPY_FIELDS = "ObjectId,parcel_id,address,zip_code,total_floor_area,year_built,total_square_footage,total_acreage,frontage,depth,building_style";
export const COPY_PAGE = 1000; // the most the city gives in one answer

/** Parcels with record numbers in (after, after + 1,000]. */
export function parcelCopyUrl(after: number): string {
  const p = new URLSearchParams({
    where: `ObjectId BETWEEN ${after + 1} AND ${after + COPY_PAGE}`,
    outFields: PARCEL_COPY_FIELDS, returnGeometry: "false", returnCentroid: "true", outSR: "4326", resultRecordCount: String(COPY_PAGE), f: "json",
  });
  return `${DETROIT.parcels}?${p}`;
}
/** How many parcels the city has, and its highest record number. */
export function parcelTotalsUrl(): string {
  const stat = (statisticType: string, outStatisticFieldName: string) => ({ statisticType, onStatisticField: "ObjectId", outStatisticFieldName });
  return `${DETROIT.parcels}?${new URLSearchParams({ where: "1=1", outStatistics: JSON.stringify([stat("max", "top"), stat("count", "total")]), f: "json" })}`;
}
export interface ParcelCopyRow { parcel_id: string; address: string; zip: string | null; sqft: number | null; year_built: number | null; lot_sqft: number | null; style: string | null; lat: number | null; lng: number | null }
export function parcelCopyRow(f: { attributes: Parameters<typeof detroitFacts>[0] & { parcel_id: string; address: string | null; zip_code: string | null; total_floor_area: number | null }; centroid?: { x: number; y: number } | null }): ParcelCopyRow {
  const a = f.attributes, facts = detroitFacts(a);
  return {
    parcel_id: a.parcel_id, address: (a.address ?? "").trim(), zip: a.zip_code ? String(a.zip_code) : null,
    sqft: a.total_floor_area && a.total_floor_area > 0 ? Math.round(a.total_floor_area) : null, year_built: a.year_built && a.year_built > 0 ? a.year_built : null,
    lot_sqft: facts.lotSqft ?? null, style: facts.style ?? null, lat: f.centroid?.y ?? null, lng: f.centroid?.x ?? null,
  };
}

/** First day of the months a copy of the sales holds: one more than a valuation reads, up to this month. */
export function salesCopyMonths(today: Date, months = SALES_MONTHS + 1): string[] {
  return Array.from({ length: months + 1 }, (_, i) => new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() - months + i, 1)).toISOString().slice(0, 10));
}
const monthAfter = (first: string) => { const d = new Date(`${first}T00:00:00Z`); d.setUTCMonth(d.getUTCMonth() + 1); return d.toISOString().slice(0, 10); };
export function salesCopyUrl(month: string, offset: number): string {
  const p = new URLSearchParams({
    where: `sale_date>=DATE '${month}' AND sale_date<DATE '${monthAfter(month)}'`,
    outFields: "sale_id,parcel_id,address,sale_date,amt_sale_price,grantor,grantee,term_of_sale,property_class_description,zip_code,latitude,longitude",
    returnGeometry: "false", orderByFields: "sale_date,sale_id", resultRecordCount: String(COPY_PAGE), resultOffset: String(offset), f: "json",
  });
  return `${DETROIT.sales}?${p}`;
}
/** How many sales the city has in the months being copied. */
export function salesTotalUrl(from: string, last: string): string {
  return `${DETROIT.sales}?${new URLSearchParams({ where: `sale_date>=DATE '${from}' AND sale_date<DATE '${monthAfter(last)}'`, returnCountOnly: "true", f: "json" })}`;
}
export const saleCopyRow = (a: ArcgisSale & { sale_id: number }) => ({
  sale_id: a.sale_id, parcel_id: a.parcel_id, address: a.address, sale_date: isoDate(a.sale_date), price: a.amt_sale_price, seller: a.grantor, buyer: a.grantee,
  terms: a.term_of_sale, class: a.property_class_description ?? null, zip: a.zip_code ? String(a.zip_code) : null, lat: a.latitude ?? null, lng: a.longitude ?? null,
});

export type CopiedSale = ArcgisSale & { sqft: number | null; year_built: number | null; lot_sqft: number | null; style: string | null; on_file: boolean };
/** Sales from the copy, through the same rules as the city's own answer. */
export function copiedSales(rows: CopiedSale[]): Sale[] {
  const by = new Map(rows.filter((r) => r.on_file).map((r) => [r.parcel_id, r]));
  const area: Record<string, number> = {};
  for (const [id, r] of by) if (r.sqft) area[id] = r.sqft;
  return toSales(rows.map((r) => ({ ...r, property_class_description: r.property_class_description ?? undefined })), area).map((s) => {
    const r = s.parcelId ? by.get(s.parcelId) : undefined;
    return r ? { ...s, facts: { yearBuilt: r.year_built && r.year_built > 1800 ? r.year_built : null, lotSqft: r.lot_sqft, style: r.style } } : s;
  });
}
