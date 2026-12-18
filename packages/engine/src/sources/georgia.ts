import type { Sale } from "../types";
import type { LandParcel } from "../land";

/**
 * Georgia, free county data Atlas mapped (project doc "National Coverage", Dec 17, 2026). Georgia is a full-disclosure
 * state (every deed files a PT-61 with the price), but the state's PT-61 index sits behind GSCCCA subscriptions, so
 * prices come county by county. Both sources here are keyless ArcGIS REST services.
 *  - DeKalb: County GIS "Parcels_IASWorld" (owner, mailing, use/class, sq ft, year built, condition, values). No sales.
 *  - Augusta-Richmond: Augusta GIS "QueryLayers" table 4 "sales" (PIN, date, price, grantee/grantor, sale class,
 *    reason, deed page). No sizes and no address on the sale rows (join by PIN), so these feed the Buyer Engine and
 *    "last sold for" lines, not comps, until a parcel join with sizes exists.
 * Neither service posts use terms; DeKalb's copyright is "DeKalb County GIS Department", Augusta's site disclaimer is a
 * liability release only. Loading is Build's step after Elijah's terms call (lane 3).
 */
export const GEORGIA_SOURCES = {
  dekalbParcels: "https://dcgis.dekalbcountyga.gov/hosted/rest/services/PropertyAppraisal/Parcels_IASWorld/FeatureServer/0/query",
  augustaSales: "https://gismap.augustaga.gov/arcgis/rest/services/QueryLayers/MapServer/4/query",
} as const;

/** Page caps the services advertise (maxRecordCount). Paging still follows what each page returns. */
export const GEORGIA_PAGE = { dekalb: 1000, augusta: 1000 } as const;

const num = (v: unknown) => {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : null;
};
const clean = (v: unknown) => String(v ?? "").replace(/\s+/g, " ").trim();
const iso = (v: unknown) => {
  if (v == null || v === "") return null;
  const t = typeof v === "number" ? v : Date.parse(String(v));
  return Number.isFinite(t) ? new Date(t).toISOString().slice(0, 10) : null;
};
const usd = (v: number) => `$${Math.round(v).toLocaleString("en-US")}`;

/**
 * Next offset after a page: stop on an empty page; otherwise move on by the rows actually returned (a server can
 * return fewer than it advertises without being done). Returns null when finished.
 */
export function nextOffset(offset: number, returned: number, exceeded?: boolean, asked?: number): number | null {
  if (returned <= 0) return null;
  if (exceeded === false && asked != null && returned < asked) return null;
  return offset + returned;
}

// ---------- DeKalb ----------

const DEKALB_FIELDS = [
  "PARCELID", "SITEADDRESS", "ZIP", "CITY", "CLASSCD", "CLASSDSCRP", "USECD", "USEDSCRP", "OWNERNME1", "OWNERNME2",
  "PSTLADDRESS", "PSTLCITY", "PSTLSTATE", "PSTLZIP5", "RESFLRAREA", "RESYRBLT", "CONDITION", "LNDVALUE", "CNTASSDVAL",
  "TOTAPR1", "ACREAGE", "ZONING",
];

export function dekalbPageUrl(offset: number, limit: number = GEORGIA_PAGE.dekalb): string {
  const p = new URLSearchParams({
    // DeKalb keeps the digest class code (R3 = residential) in CLASSDSCRP; CLASSCD is empty. Filter server-side and
    // send generalized shapes: full polygons for 1,000+ parcels ran the function out of memory.
    where: "CLASSDSCRP LIKE 'R%'", outFields: DEKALB_FIELDS.join(","), returnGeometry: "true", outSR: "4326",
    maxAllowableOffset: "0.0002", geometryPrecision: "5",
    orderByFields: "OBJECTID", resultOffset: String(offset), resultRecordCount: String(limit), f: "json",
  });
  return `${GEORGIA_SOURCES.dekalbParcels}?${p}`;
}

/** Residential by the Georgia digest class (R1-R9), wherever the county put it (CLASSDSCRP in practice), or a description. */
export function dekalbResidential(a: Record<string, any>): boolean {
  const code = clean(a.CLASSCD) || clean(a.CLASSDSCRP);
  return /^R\d?$/i.test(code) || /RESID/i.test(clean(a.CLASSDSCRP));
}

type ArcFeature = { attributes: Record<string, any>; centroid?: { x: number; y: number }; geometry?: { x?: number; y?: number; rings?: number[][][] } };

/** A point for a parcel: its centroid, its point, or the average of its outer ring. */
function pointOf(f: ArcFeature): { x: number; y: number } | null {
  if (f.centroid) return f.centroid;
  const g = f.geometry;
  if (g?.x != null && g?.y != null) return { x: g.x, y: g.y };
  const ring = g?.rings?.[0];
  if (!ring?.length) return null;
  const pts = ring.length > 1 ? ring.slice(0, -1) : ring;
  return { x: pts.reduce((t, p) => t + p[0], 0) / pts.length, y: pts.reduce((t, p) => t + p[1], 0) / pts.length };
}

/**
 * One DeKalb feature to a parcel lead. Condo units repeat the same footprint (the county's own note), so callers
 * de-duplicate on parcelId. Value: the county's appraisal (TOTAPR1), labeled as such; never an ARV.
 */
export function dekalbParcel(f: ArcFeature): LandParcel | null {
  const a = f.attributes;
  const id = clean(a.PARCELID);
  const owner = [clean(a.OWNERNME1), clean(a.OWNERNME2)].filter(Boolean).join(" & ");
  if (!id || !owner) return null;
  const st = clean(a.PSTLSTATE).toUpperCase();
  const mailing = [clean(a.PSTLADDRESS), clean(a.PSTLCITY), st, clean(a.PSTLZIP5)].filter(Boolean).join(", ");
  const appr = num(a.TOTAPR1);
  const pt = pointOf(f);
  const res = dekalbResidential(a);
  return {
    parcelId: id,
    address: clean(a.SITEADDRESS),
    zip: clean(a.ZIP).replace(/\D/g, "").slice(0, 5),
    owner,
    careOf: null,
    mailing: mailing || null,
    ownerState: st.length === 2 ? st : null,
    propertyClass: res ? "RESIDENTIAL" : (clean(a.CLASSCD) || clean(a.CLASSDSCRP)).toUpperCase() || "UNKNOWN",
    use: clean(a.USEDSCRP) || (clean(a.CLASSDSCRP) ? `DeKalb class ${clean(a.CLASSDSCRP)}` : null),
    zoning: clean(a.ZONING) || null,
    improved: num(a.RESFLRAREA) != null || (appr != null && num(a.LNDVALUE) != null && appr > (num(a.LNDVALUE) ?? 0)),
    acres: num(a.ACREAGE) ?? 0,
    assessed: num(a.CNTASSDVAL) ?? 0,
    landValue: num(a.LNDVALUE) ?? 0,
    taxable: (num(a.CNTASSDVAL) ?? 0) > 0,
    lastSaleDate: null,
    lastSalePrice: null,
    floodZone: null,
    historicDistrict: null,
    nez: null,
    relatedParcelId: null,
    lat: pt ? pt.y : null,
    lng: pt ? pt.x : null,
    ...(appr ? { marketValue: appr, marketValueSource: `DeKalb County appraisal ${usd(appr)} (current tax digest)` } : {}),
    market: "ga-dekalb",
    marketState: "GA",
    yearBuilt: num(a.RESYRBLT),
  };
}

/** Parcels from DeKalb pages, condo footprints de-duplicated, residential only unless asked. */
export function dekalbParcels(features: ArcFeature[], residentialOnly = true): LandParcel[] {
  const out = new Map<string, LandParcel>();
  for (const f of features) {
    if (residentialOnly && !dekalbResidential(f.attributes)) continue;
    const p = dekalbParcel(f);
    if (p && !out.has(p.parcelId)) out.set(p.parcelId, p);
  }
  return [...out.values()];
}

// ---------- Augusta-Richmond ----------

export function augustaSalesUrl(sinceIso: string | null, offset: number, limit: number = GEORGIA_PAGE.augusta): string {
  const p = new URLSearchParams({
    where: sinceIso ? `SALEDATE >= DATE '${sinceIso}'` : "1=1",
    outFields: "PIN,SALEDATE,SALEPRICE,GRANTEE,GRANTOR,SALECLASS,REASON,DEEDPAGE,MKTVAL",
    orderByFields: "SALEDATE", resultOffset: String(offset), resultRecordCount: String(limit), f: "json",
  });
  return `${GEORGIA_SOURCES.augustaSales}?${p}`;
}

/** Reasons/comments that mark a transfer as not a market sale (Georgia assessors' usual wording). */
const NON_MARKET = /FAMIL|RELAT|GIFT|LOVE|AFFECTION|ESTATE|EXECUT|PROBATE|DIVORCE|FORECL|SHERIFF|TAX\s*SALE|BANK|LENDER|REO|QUIT|QC|GOV|HUD|VA\b|EXEMPT|PARTIAL|INTEREST|MULTI|ASSEMB|CORRECT|LEASE|TRADE|EXCHANGE|CHURCH|LAND\s*BANK|UNQUAL|NOT\s*QUAL|INVALID/i;

/**
 * Augusta sale rows to engine Sales. Arm's length by rule: a price of $10,000+, no non-market reason, and not one of
 * several parcels sold together (same date, price and grantee on more than one PIN). Duplicate rows (same PIN, date
 * and price) count once. No sizes or addresses here: address is the PIN until a parcel join fills it.
 */
export function augustaToSales(rows: Record<string, any>[]): Sale[] {
  const seen = new Set<string>();
  const uniq: Record<string, any>[] = [];
  for (const r of rows) {
    const k = `${clean(r.PIN)}|${iso(r.SALEDATE)}|${num(r.SALEPRICE) ?? 0}`;
    if (seen.has(k)) continue;
    seen.add(k);
    uniq.push(r);
  }
  const bundle = new Map<string, number>();
  for (const r of uniq) {
    const k = `${iso(r.SALEDATE)}|${num(r.SALEPRICE) ?? 0}|${clean(r.GRANTEE).toUpperCase()}`;
    bundle.set(k, (bundle.get(k) ?? 0) + 1);
  }
  const out: Sale[] = [];
  for (const r of uniq) {
    const date = iso(r.SALEDATE), price = num(r.SALEPRICE);
    if (!date || !price) continue;
    const why = `${clean(r.REASON)} ${clean(r.SALECLASS)}`;
    const bundled = (bundle.get(`${date}|${price}|${clean(r.GRANTEE).toUpperCase()}`) ?? 1) > 1;
    out.push({
      address: clean(r.PIN), zip: "", saleDate: date, price, sqft: null,
      buyer: clean(r.GRANTEE), seller: clean(r.GRANTOR),
      armsLength: price >= 10000 && !NON_MARKET.test(why) && !bundled,
      condition: "unknown", parcelId: clean(r.PIN),
    });
  }
  return out;
}

// ---------- fetching (used by the `markets` function's ga_refresh) ----------

async function getArc(url: string, fetchImpl: typeof fetch): Promise<{ features?: ArcFeature[]; exceededTransferLimit?: boolean; error?: { message?: string } }> {
  let last: unknown;
  for (let i = 0; i < 3; i++) {
    try {
      const r = await fetchImpl(url, { signal: AbortSignal.timeout(45_000) });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const j = await r.json();
      if (j?.error) throw new Error(j.error.message ?? "ArcGIS error");
      return j;
    } catch (e) {
      last = e;
      await new Promise((res) => setTimeout(res, 1500 * (i + 1)));
    }
  }
  throw new Error(`Georgia county service failed: ${last instanceof Error ? last.message : String(last)}`);
}

/** One DeKalb page: residential parcels, rows the server returned, and the next offset (null when done). */
export async function fetchDekalbPage(offset: number, fetchImpl: typeof fetch = fetch) {
  const j = await getArc(dekalbPageUrl(offset), fetchImpl);
  const feats = j.features ?? [];
  return { parcels: dekalbParcels(feats), rows: feats.length, next: nextOffset(offset, feats.length, j.exceededTransferLimit ?? false, GEORGIA_PAGE.dekalb) };
}

/**
 * One Augusta-Richmond sales page since a date. If the table won't take a date filter (SALEDATE stored as text),
 * pages the whole table (dateFilter false) and keeps sales on or after the date here.
 */
export async function fetchAugustaSalesPage(sinceIso: string, offset: number, dateFilter = true, fetchImpl: typeof fetch = fetch) {
  const j = await getArc(augustaSalesUrl(dateFilter ? sinceIso : null, offset), fetchImpl);
  const rows = (j.features ?? []).map((f) => f.attributes);
  const sales = augustaToSales(rows).filter((s) => s.saleDate >= sinceIso);
  return { sales, rows: rows.length, next: nextOffset(offset, rows.length, j.exceededTransferLimit ?? false, GEORGIA_PAGE.augusta) };
}
