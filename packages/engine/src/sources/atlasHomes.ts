import type { Sale } from "../types";

/**
 * House sales with sizes and details for markets Atlas mapped (project doc "National Coverage"), all free and keyless.
 * Each mapper turns one county's rows into engine Sales; the fetching lives in the bench snapshot for now and moves
 * to the config-driven markets loader for production.
 *  - Philadelphia: Department of Records transfers (rtt_summary) joined to OPA properties, City Carto SQL.
 *  - Cuyahoga (Cleveland): County Fiscal Office parcel sales, 2021 on (prices; no validity flag, no buyers).
 *  - Franklin (Columbus): County Auditor validated sales (frozen at Jul 16, 2025 by the auditor's upgrade).
 *  - Allegheny (Pittsburgh): WPRDC sales (validity codes) joined to assessments by SQL; no owner names (county ordinance).
 */
export const ATLAS_SOURCES = {
  phillyCarto: "https://phl.carto.com/api/v2/sql",
  cuyahogaSales: "https://services7.arcgis.com/GXM8JipKyc0m6HBi/arcgis/rest/services/CuyahogaSalesData/FeatureServer/0/query",
  franklinSales: "https://gis.franklincountyohio.gov/hosting/rest/services/RealEstate/Sales_Information/MapServer/0/query",
  wprdcSql: "https://data.wprdc.org/api/3/action/datastore_search_sql",
  alleghenySales: "5bbe6c55-bce6-4edb-9d04-68edeb6bf7b1",
  alleghenyAssessments: "9a1c60bd-f9f7-4aba-aeb7-af8c3aaa44e5",
} as const;

const num = (v: unknown) => {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : null;
};
const iso = (v: unknown) => {
  if (v == null || v === "") return null;
  const t = typeof v === "number" ? v : Date.parse(String(v));
  return Number.isFinite(t) ? new Date(t).toISOString().slice(0, 10) : null;
};
const zip5 = (z: unknown) => String(z ?? "").replace(/\D/g, "").slice(0, 5);

// ---------- Philadelphia ----------

/** One Carto query: DEED transfers since a date, joined to the OPA property for size, details and location. */
export function phillySalesSql(sinceIso: string, limit: number, offset: number, toIso?: string): string {
  return `SELECT r.document_id, r.opa_account_num, r.street_address, r.document_date, r.recording_date, r.total_consideration, r.adjusted_total_consideration,
    r.fair_market_value, r.property_count, r.grantors, r.grantees, r.zip_code, o.zip_code AS opa_zip,
    o.total_livable_area, o.year_built, o.number_of_bedrooms, o.number_of_bathrooms, o.number_stories, o.total_area,
    o.category_code, o.interior_condition, o.building_code_description, ST_Y(o.the_geom) AS lat, ST_X(o.the_geom) AS lng
  FROM rtt_summary r JOIN opa_properties_public o ON o.parcel_number = r.opa_account_num
  WHERE r.document_type = 'DEED' AND r.recording_date >= '${sinceIso}'${toIso ? ` AND r.recording_date < '${toIso}'` : ""} AND o.category_code = '1'
  ORDER BY r.cartodb_id LIMIT ${limit} OFFSET ${offset}`;
}

/**
 * The sale date for a Philadelphia deed: the signing date when it is a real date within a year before recording
 * (deeds are signed, then recorded weeks later); otherwise the recording date. The city's document_date holds typos
 * (years 1016, 1292) and the Unix-zero placeholder 1969-12-31, which would date a 2026 sale decades back.
 */
export function phillySaleDate(documentDate: unknown, recordingDate: unknown): string | null {
  const doc = iso(documentDate), rec = iso(recordingDate);
  if (!rec) return doc && doc >= "1990-01-01" ? doc : null;
  if (!doc) return rec;
  const gap = (Date.parse(rec) - Date.parse(doc)) / 864e5;
  return gap >= -1 && gap <= 365 ? doc : rec;
}

/**
 * Philadelphia rows to Sales. Arm's length by rule (the city has no validity code): one property, a price of
 * $10,000+, and at least half the state's fair market value (nominal family transfers sit far below it).
 */
export function phillyToSales(rows: Record<string, any>[]): Sale[] {
  const seen = new Set<string>();
  const out: Sale[] = [];
  for (const r of rows) {
    if (seen.has(r.document_id)) continue;
    seen.add(r.document_id);
    const price = num(r.adjusted_total_consideration) ?? num(r.total_consideration);
    const date = phillySaleDate(r.document_date, r.recording_date);
    if (!price || !date) continue;
    const fmv = num(r.fair_market_value);
    const arms = Number(r.property_count ?? 1) <= 1 && price >= 10000 && (!fmv || price >= 0.5 * fmv);
    out.push({
      address: String(r.street_address || r.opa_account_num), zip: zip5(r.zip_code) || zip5(r.opa_zip), saleDate: date, price,
      sqft: num(r.total_livable_area), buyer: r.grantees ?? "", seller: r.grantors ?? "", armsLength: arms, condition: "unknown",
      lat: num(r.lat), lng: r.lng != null ? Number(r.lng) || null : null, parcelId: String(r.opa_account_num),
      facts: {
        yearBuilt: num(r.year_built), lotSqft: num(r.total_area), beds: num(r.number_of_bedrooms), baths: num(r.number_of_bathrooms),
        stories: num(r.number_stories), style: r.building_code_description?.trim() || null,
      },
    });
  }
  return out;
}

// ---------- Cuyahoga (Cleveland) ----------

export function cuyahogaPageUrl(fromIso: string, toIso: string, offset: number): string {
  const p = new URLSearchParams({
    where: `SALE_DATE >= DATE '${fromIso}' AND SALE_DATE < DATE '${toIso}'`,
    outFields: "PARCEL_ID,SALE_AMOUNT,SALE_DATE,DEED_TYPE,PAR_LOT_SZE,TOTAL_RES_LIV_AREA,MAX_RES_HEIGHTS,MIN_AGE,RES_CONDITION,RES_BEDROOMS,RES_BATHS,RES_STYLES,PCL_ADDR_FULL,PAR_CITY,TAX_LUC,TAX_LUC_DESCRIPTION",
    returnGeometry: "true", outSR: "4326", geometryPrecision: "5", maxAllowableOffset: "0.0002",
    orderByFields: "SALE_DATE", resultRecordCount: "2000", resultOffset: String(offset), f: "json",
  });
  return `${ATLAS_SOURCES.cuyahogaSales}?${p}`;
}

/** Deed types that aren't market sales (quit claim, sheriff, affidavit, land contract, exempt...). */
const NON_MARKET_DEED = /^(QC|QUIT|SH|SHER|AF|AFF|LC|EX|TR|TRUST|CT|COURT|EA|ES|PROB|DC)/i;

/**
 * Cuyahoga features to Sales (single-family, TAX_LUC 5100). Arm's length by rule (no county flag): a market deed
 * type, $10,000+, and not one of several parcels sold together (same date and price on more than one parcel).
 */
type ArcFeature = { attributes: Record<string, any>; centroid?: { x: number; y: number }; geometry?: { x?: number; y?: number; rings?: number[][][] } };

/** A point for a feature: its centroid, its point, or the average of its outer ring. */
export function featurePoint(f: ArcFeature): { lat: number | null; lng: number | null } {
  if (f.centroid) return { lat: f.centroid.y, lng: f.centroid.x };
  const g = f.geometry;
  if (g?.x != null && g?.y != null) return { lat: g.y, lng: g.x };
  const ring = g?.rings?.[0];
  if (!ring?.length) return { lat: null, lng: null };
  const pts = ring.length > 1 ? ring.slice(0, -1) : ring;
  return { lat: pts.reduce((t, p) => t + p[1], 0) / pts.length, lng: pts.reduce((t, p) => t + p[0], 0) / pts.length };
}

/** "11511 HARBORVIEW DR CLEVELAND, OH 44102" (city in PAR_CITY) -> "11511 HARBORVIEW DR". */
export function cuyahogaStreet(a: Record<string, any>): string {
  const full = String(a.PCL_ADDR_FULL ?? "").trim();
  if (!full) return String(a.PARCEL_ID ?? "");
  const city = String(a.PAR_CITY ?? "").trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const noState = full.replace(/,?\s*OH\s+\d{5}(-\d{4})?\s*$/i, "");
  return (city ? noState.replace(new RegExp(`\\s+${city}\\s*$`, "i"), "") : noState).trim();
}

/** Ohio land use 510 / Cuyahoga 5100: one-family dwelling. */
const oneFamily = (a: Record<string, any>) => [510, 5100].includes(Number(a.TAX_LUC)) || /ONE.?FAMILY|SINGLE.?FAMILY|1.?FAMILY/i.test(String(a.TAX_LUC_DESCRIPTION ?? ""));

export function cuyahogaToSales(features: ArcFeature[]): Sale[] {
  features = features.filter((f) => oneFamily(f.attributes));
  const bundle = new Map<string, number>();
  for (const f of features) {
    const k = `${iso(f.attributes.SALE_DATE)}|${f.attributes.SALE_AMOUNT}`;
    bundle.set(k, (bundle.get(k) ?? 0) + 1);
  }
  const out: Sale[] = [];
  for (const f of features) {
    const a = f.attributes;
    const date = iso(a.SALE_DATE), price = num(a.SALE_AMOUNT);
    if (!date || !price) continue;
    const arms = price >= 10000 && !NON_MARKET_DEED.test(String(a.DEED_TYPE ?? "")) && (bundle.get(`${date}|${a.SALE_AMOUNT}`) ?? 1) === 1;
    const age = num(a.MIN_AGE);
    const at = featurePoint(f);
    out.push({
      // no ZIP field: the ZIP in the address when there is one, else the city (the area comps fall back to)
      address: cuyahogaStreet(a), zip: String(a.PCL_ADDR_FULL ?? "").match(/\b(4[34]\d{3})\b/)?.[1] ?? String(a.PAR_CITY ?? "").trim().toUpperCase(), saleDate: date, price, sqft: num(a.TOTAL_RES_LIV_AREA), buyer: "", seller: "",
      armsLength: arms, condition: "unknown", lat: at.lat, lng: at.lng, parcelId: String(a.PARCEL_ID),
      facts: {
        yearBuilt: age ? Number(date.slice(0, 4)) - age : null, lotSqft: num(a.PAR_LOT_SZE), beds: num(a.RES_BEDROOMS),
        baths: num(a.RES_BATHS), stories: num(a.MAX_RES_HEIGHTS), style: a.RES_STYLES?.trim() || null,
      },
    });
  }
  return out;
}

// ---------- Franklin (Columbus) ----------

export function franklinPageUrl(fromIso: string, toIso: string, offset: number): string {
  const p = new URLSearchParams({
    where: `SALEDATE >= DATE '${fromIso}' AND SALEDATE < DATE '${toIso}' AND CLASSCD = '510'`,
    outFields: "PARCELID,ZIPCD,SALEDATE,SalePrice,ValidSale,ParcelCount,GranteeName1,GrantorName1,RESFLRAREA,RESYRBLT,BEDRMS,BATHS,HBATHS,ACRES,RESSTRTYP,HEIGHT",
    returnGeometry: "true", outSR: "4326",
    orderByFields: "SALEDATE", resultRecordCount: "2000", resultOffset: String(offset), f: "json",
  });
  return `${ATLAS_SOURCES.franklinSales}?${p}`;
}

/** Franklin single-family (class 510) sales; arm's length = the auditor's valid sale on one parcel. */
export function franklinToSales(features: { attributes: Record<string, any>; geometry?: { x: number; y: number } }[]): Sale[] {
  const out: Sale[] = [];
  for (const f of features) {
    const a = f.attributes;
    const date = iso(a.SALEDATE), price = num(a.SalePrice);
    if (!date || !price) continue;
    out.push({
      address: String(a.PARCELID), zip: zip5(a.ZIPCD), saleDate: date, price, sqft: num(a.RESFLRAREA),
      buyer: a.GranteeName1 ?? "", seller: a.GrantorName1 ?? "",
      armsLength: a.ValidSale === "Y" && Number(a.ParcelCount ?? 1) <= 1 && price >= 10000, condition: "unknown",
      lat: f.geometry?.y ?? null, lng: f.geometry?.x ?? null, parcelId: String(a.PARCELID),
      facts: {
        yearBuilt: num(a.RESYRBLT), lotSqft: a.ACRES ? Math.round(Number(a.ACRES) * 43560) || null : null, beds: num(a.BEDRMS),
        baths: (num(a.BATHS) ?? 0) + 0.5 * (num(a.HBATHS) ?? 0) || null, style: a.RESSTRTYP?.trim() || null,
      },
    });
  }
  return out;
}

// ---------- Allegheny (Pittsburgh) ----------

/** Minimal CSV parser (quoted fields, commas and newlines inside quotes). */
export function parseCsv(text: string): Record<string, string>[] {
  const rows: string[][] = [];
  let row: string[] = [], cell = "", q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; }
      else cell += c;
    } else if (c === '"') q = true;
    else if (c === ",") { row.push(cell); cell = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(cell); rows.push(row); row = []; cell = "";
    } else cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  const head = rows.shift() ?? [];
  return rows.filter((r) => r.length > 1).map((r) => Object.fromEntries(head.map((h, i) => [h.trim(), r[i] ?? ""])));
}

/** One page of Allegheny house sales joined to their assessment (WPRDC SQL; no names are selected). */
export function alleghenySql(limit: number, offset: number, withPoint = true): string {
  const pt = withPoint ? `, ST_Y(ST_Centroid(a."_geom")) AS lat, ST_X(ST_Centroid(a."_geom")) AS lng` : "";
  return `SELECT s."PARID", s."SALEDATE", s."PRICE", s."SALECODE", a."PROPERTYZIP", a."USEDESC", a."FINISHEDLIVINGAREA", a."YEARBLT",
    a."LOTAREA", a."BEDROOMS", a."FULLBATHS", a."HALFBATHS", a."STORIES", a."STYLEDESC"${pt}
  FROM "${ATLAS_SOURCES.alleghenySales}" s JOIN "${ATLAS_SOURCES.alleghenyAssessments}" a ON a."PARID" = s."PARID"
  WHERE a."USEDESC" = 'SINGLE FAMILY' ORDER BY s."_id" LIMIT ${limit} OFFSET ${offset}`;
}

/** Joined Allegheny rows to Sales (see alleghenyToSales). */
export function alleghenyRowsToSales(rows: Record<string, any>[], sinceIso: string): Sale[] {
  const assess = new Map<string, Record<string, string>>();
  for (const r of rows) assess.set(r.PARID, r);
  const sales = alleghenyToSales(rows, assess, sinceIso);
  const pts = new Map(rows.filter((r) => r.lat != null).map((r) => [r.PARID, { lat: Number(r.lat), lng: Number(r.lng) }]));
  for (const s of sales) {
    const p = pts.get(s.parcelId!);
    if (p && Number.isFinite(p.lat)) { s.lat = p.lat; s.lng = p.lng; }
  }
  return sales;
}

/**
 * Allegheny sales + assessments to Sales: single-family houses only; arm's length = the county's valid-sale codes
 * "0" and "U". Coordinates come from the assessment parcel when the SQL join can read them, else comps fall back to the ZIP; no names anywhere (county ordinance).
 */
export function alleghenyToSales(sales: Record<string, any>[], assess: Map<string, Record<string, any>>, sinceIso: string): Sale[] {
  const out: Sale[] = [];
  const seen = new Set<string>();
  for (const s of sales) {
    const a = assess.get(String(s.PARID));
    if (!a || !/SINGLE FAMILY/i.test(String(a.USEDESC ?? ""))) continue;
    const date = iso(s.SALEDATE), price = num(s.PRICE);
    if (!date || !price || date < sinceIso) continue;
    const key = `${s.PARID}|${date}|${price}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({
      address: String(s.PARID), zip: zip5(a.PROPERTYZIP ?? s.PROPERTYZIP), saleDate: date, price, sqft: num(a.FINISHEDLIVINGAREA),
      buyer: "", seller: "", armsLength: ["0", "U"].includes(String(s.SALECODE ?? "").trim().toUpperCase()) && price >= 10000, condition: "unknown",
      lat: null, lng: null, parcelId: String(s.PARID),
      facts: {
        yearBuilt: num(a.YEARBLT), lotSqft: num(a.LOTAREA), beds: num(a.BEDROOMS),
        baths: (num(a.FULLBATHS) ?? 0) + 0.5 * (num(a.HALFBATHS) ?? 0) || null, stories: num(a.STORIES), style: a.STYLEDESC?.trim() || null,
      },
    });
  }
  return out;
}
