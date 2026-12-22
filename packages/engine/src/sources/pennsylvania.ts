import type { LandParcel } from "../land";
import { nextOffset } from "./georgia";

/**
 * Pennsylvania, free county parcel and owner data Atlas mapped (project doc "National Coverage", researched Dec 13, PR
 * Dec 21, 2026). Pennsylvania is a full-disclosure state (1% realty transfer tax on the value in every deed) and
 * assesses by county. Philadelphia deeds and Allegheny valid sales already ship in `atlasHomes.ts`; this file adds the
 * lead side:
 *  - Philadelphia: OPA "Properties and Assessment History" (`opa_properties_public` on the City's keyless Carto SQL API,
 *    nightly; City of Philadelphia License, no ban on commercial or automated use). Owner 1-2, full mailing address,
 *    category, living area, year built, beds, baths, interior/exterior condition, market value, homestead exemption,
 *    last sale (context only: the city's transfers file is the sale source).
 *  - Montgomery (Norristown, Pottstown, King of Prussia): PASDA "Montgomery County - Parcels 202512" (ArcGIS REST,
 *    2,000-row pages, copyright "Montgomery County, Pennsylvania"; the county's own services call its data "a free and
 *    open resource"). Owner 1-2, care-of, mailing lines, land use, class, living area (SFLA), year built, condition,
 *    beds, baths, appraisal, one last sale with no validity code ("last sold for" only, never a comp).
 *  - Allegheny (Pittsburgh): WPRDC "Property Assessments" (CC0, monthly). No owner names by County Ordinance 3478-07,
 *    so the lead is the tax-notice mailing address (CHANGENOTICEADDRESS1-4) and the homestead flag. WPRDC asks bots to
 *    stay off its `/api/`, so rows come from the monthly CSV dump (a GitHub job like Florida's), not a paged API: only the
 *    row mapper lives here. Never join a name in from another source.
 * Terms are covered by Elijah's Dec 18 standing approval for free public data. County values are context, never an ARV.
 */
export const PA_SOURCES = {
  phillyCarto: "https://phl.carto.com/api/v2/sql",
  montgomeryParcels: "https://services.pasda.psu.edu/server/rest/services/pasda/MontgomeryCounty/MapServer/14/query",
  alleghenyAssessmentsCsv: "https://data.wprdc.org/datastore/dump/9a1c60bd-f9f7-4aba-aeb7-af8c3aaa44e5",
} as const;

/** Page sizes: Carto has no cap posted (5,000 keeps responses small); PASDA advertises maxRecordCount 2,000 (Dec 21). */
export const PA_PAGE = { philly: 5000, montgomery: 2000 } as const;

type ArcFeature = { attributes: Record<string, any>; centroid?: { x: number; y: number } };

const num = (v: unknown) => {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : null;
};
const clean = (v: unknown) => String(v ?? "").replace(/\s+/g, " ").trim();
const zip5 = (v: unknown) => clean(v).replace(/\D/g, "").slice(0, 5);
const iso = (v: unknown) => {
  if (v == null || v === "") return null;
  const s = String(v).trim();
  // MM-DD-YYYY / MM/DD/YYYY (WPRDC, some PASDA copies)
  const m = s.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})$/);
  if (m) return `${m[3]}-${m[1].padStart(2, "0")}-${m[2].padStart(2, "0")}`;
  const t = typeof v === "number" ? v : Date.parse(s);
  if (!Number.isFinite(t)) return null;
  const d = new Date(t).toISOString().slice(0, 10);
  return d >= "1900-01-01" ? d : null;
};
/** "PITTSBURGH PA 15213" / "WAYNE, PA 19087-1234" → "PA". */
export function paCityStateZipState(v: unknown): string | null {
  const m = clean(v).toUpperCase().match(/\b([A-Z]{2}),? \d{5}(?:-?\d{4})?$/);
  return m ? m[1] : null;
}

const base = (market: string): Pick<LandParcel, "zoning" | "floodZone" | "historicDistrict" | "nez" | "relatedParcelId" | "market" | "marketState"> => ({
  zoning: null, floodZone: null, historicDistrict: null, nez: null, relatedParcelId: null, market, marketState: "PA",
});

/** Extra facts the Pennsylvania layers carry beyond LandParcel. */
export type PaParcel = LandParcel & {
  ownerOccupied: boolean | null;
  livingSqft: number | null;
  beds: number | null;
  baths: number | null;
  /** The county's condition text or code, as published. */
  condition: string | null;
};

// ---------- Philadelphia (OPA) ----------

const PHILLY_COLUMNS = [
  "parcel_number", "location", "unit", "zip_code", "owner_1", "owner_2", "mailing_care_of", "mailing_street",
  "mailing_address_1", "mailing_address_2", "mailing_city_state", "mailing_zip", "category_code", "category_code_description",
  "building_code_description", "zoning", "total_livable_area", "total_area", "year_built", "number_of_bedrooms",
  "number_of_bathrooms", "exterior_condition", "interior_condition", "market_value", "taxable_land", "taxable_building",
  "exempt_land", "exempt_building", "homestead_exemption", "sale_date", "sale_price",
];

/** One page of OPA properties (residential category 1 unless asked), ordered by cartodb_id so offsets are stable. */
export function phillyOpaSql(limit: number, offset: number, residentialOnly = true): string {
  return `SELECT ${PHILLY_COLUMNS.join(", ")}, ST_Y(the_geom) AS lat, ST_X(the_geom) AS lng FROM opa_properties_public` +
    `${residentialOnly ? " WHERE category_code = '1'" : ""} ORDER BY cartodb_id LIMIT ${limit} OFFSET ${offset}`;
}

export function phillyOpaPageUrl(offset: number, limit: number = PA_PAGE.philly): string {
  return `${PA_SOURCES.phillyCarto}?${new URLSearchParams({ q: phillyOpaSql(limit, offset) })}`;
}

/** One OPA row to a parcel lead. Homestead exemption > 0 = owner-occupied (Philadelphia grants it only to residents). */
export function phillyParcel(r: Record<string, any>): PaParcel | null {
  const id = clean(r.parcel_number);
  const owner = [r.owner_1, r.owner_2].map(clean).filter(Boolean).join(" & ");
  if (!id || !owner) return null;
  const street = clean(r.mailing_street) || [r.mailing_address_1, r.mailing_address_2].map(clean).filter(Boolean).join(" ");
  const csz = [clean(r.mailing_city_state), zip5(r.mailing_zip)].filter(Boolean).join(" ");
  // some rows carry only a city: not an address, and it would read as an owner living elsewhere
  const mailing = street ? [street, csz].filter(Boolean).join(", ") : "";
  const cat = clean(r.category_code);
  const market = num(r.market_value);
  const exempt = (num(r.exempt_land) ?? 0) + (num(r.exempt_building) ?? 0);
  const sqft = num(r.total_livable_area);
  const lat = Number(r.lat), lng = Number(r.lng);
  const hasPt = Number.isFinite(lat) && Number.isFinite(lng) && lat !== 0 && lng !== 0;
  const homestead = Number(r.homestead_exemption);
  return {
    ...base("pa-philadelphia"),
    parcelId: id,
    address: [clean(r.location), clean(r.unit) ? `UNIT ${clean(r.unit)}` : ""].filter(Boolean).join(" "),
    zip: zip5(r.zip_code),
    owner,
    careOf: clean(r.mailing_care_of) || null,
    mailing: mailing || null,
    ownerState: paCityStateZipState(csz) ?? (clean(r.mailing_city_state).toUpperCase().match(/\b([A-Z]{2})$/)?.[1] ?? null),
    propertyClass: cat === "1" ? "RESIDENTIAL" : cat === "6" ? "VACANT" : cat ? `PA Philadelphia category ${cat}` : "UNKNOWN",
    use: clean(r.building_code_description) || clean(r.category_code_description) || null,
    zoning: clean(r.zoning) || null,
    improved: sqft != null,
    acres: (num(r.total_area) ?? 0) / 43560,
    assessed: market ?? 0,
    marketValue: market ?? undefined,
    marketValueSource: market ? "Philadelphia OPA market value (county appraisal, not an ARV)" : undefined,
    landValue: num(r.taxable_land) ?? 0,
    taxable: !(market != null && exempt >= market),
    lastSaleDate: iso(r.sale_date),
    lastSalePrice: num(r.sale_price),
    lat: hasPt ? lat : null,
    lng: hasPt ? lng : null,
    yearBuilt: num(r.year_built),
    ownerOccupied: Number.isFinite(homestead) ? homestead > 0 : null,
    livingSqft: sqft,
    beds: num(r.number_of_bedrooms),
    baths: num(r.number_of_bathrooms),
    condition: [clean(r.interior_condition) && `interior ${clean(r.interior_condition)}`, clean(r.exterior_condition) && `exterior ${clean(r.exterior_condition)}`].filter(Boolean).join(", ") || null,
  } as PaParcel;
}

/** OPA rows to parcels: residential only unless asked, each parcel number once. */
export function phillyParcels(rows: Record<string, any>[], residentialOnly = true): PaParcel[] {
  return dedupe(rows.map(phillyParcel), residentialOnly);
}

/** Carto paging: rows returned; a short page ends it. */
export function nextCartoOffset(offset: number, returned: number, asked: number): number | null {
  return returned <= 0 || returned < asked ? null : offset + returned;
}

// ---------- Montgomery (PASDA) ----------

export function montgomeryPageUrl(offset: number, limit: number = PA_PAGE.montgomery): string {
  const p = new URLSearchParams({
    where: "1=1", outFields: "*", returnGeometry: "false", returnCentroid: "true", outSR: "4326",
    orderByFields: "OBJECTID", resultOffset: String(offset), resultRecordCount: String(limit), f: "json",
  });
  return `${PA_SOURCES.montgomeryParcels}?${p}`;
}

/** Montgomery's CLASS: R residential, C commercial, F farm, I industrial, E exempt (as on the assessment roll). */
const MONT_RES_USE = /^1\d\d|RES|DWELL|SINGLE|TWIN|ROW|CONDO|APART/i;

/** One Montgomery parcel feature to a lead. SALE_DATE / CONSIDERAT is one last sale, no validity code. */
export function montgomeryParcel(f: ArcFeature): PaParcel | null {
  const a = f.attributes;
  const id = clean(a.PARCEL) || clean(a.TAXPIN);
  const owner = [a.OWN1, a.OWN2].map(clean).filter(Boolean).join(" & ");
  if (!id || !owner) return null;
  const lines = [a.ADDR1, a.ADDR2, a.ADDR3].map(clean).filter(Boolean);
  const zip = clean(a.ZIP1_ZIP2).replace(/[^\d-]/g, "");
  const last = lines[lines.length - 1] ?? "";
  // the last line usually ends in the ZIP already ("CITY ST 19401"); repeating it hid the owner's state
  const hasZip = /\b\d{5}(-?\d{4})?$/.test(last);
  const mailing = [...lines, hasZip ? "" : zip].filter(Boolean).join(", ");
  const ownerState = paCityStateZipState(hasZip ? last : `${last} ${zip.slice(0, 5)}`) ?? (last.toUpperCase().match(/\b([A-Z]{2})$/)?.[1] ?? null);
  const cls = clean(a.CLASS).toUpperCase();
  const use = clean(a.LAND_USE);
  const sqft = num(a.SFLA);
  const site = clean(a.LOCATION1) || [a.LOC_NO, a.LOC_DIR, a.LOC_STR, a.LOC_SUF].map(clean).filter(Boolean).join(" ");
  const appr = num(a.TOTAL_APPR);
  const residential = cls === "R" || (!cls && MONT_RES_USE.test(use));
  const pt = f.centroid;
  const baths = (num(a.BATHS) ?? 0) + 0.5 * (num(a.HALF_BATHS) ?? 0);
  return {
    ...base("pa-montgomery"),
    parcelId: id,
    address: site,
    zip: zip5(a.LOC_ZIP1_Z),
    owner,
    careOf: clean(a.CAREOF) || null,
    mailing: mailing || null,
    ownerState,
    propertyClass: residential ? "RESIDENTIAL" : cls === "E" ? "EXEMPT" : cls ? `PA Montgomery class ${cls}` : "UNKNOWN",
    use: use ? `Montgomery land use ${use}` : null,
    improved: sqft != null || num(a.YEAR_BUILT) != null,
    acres: num(a.LAND_ACRES) ?? 0,
    assessed: num(a.TOTAL_ASSE) ?? num(a.ASSESSMENT) ?? 0,
    marketValue: appr ?? undefined,
    marketValueSource: appr ? "Montgomery County total appraisal (county value, not an ARV)" : undefined,
    landValue: 0,
    taxable: cls !== "E",
    lastSaleDate: iso(a.SALE_DATE),
    lastSalePrice: num(a.CONSIDERAT),
    lat: pt?.y ?? null,
    lng: pt?.x ?? null,
    yearBuilt: num(a.YEAR_BUILT),
    ownerOccupied: null,
    livingSqft: sqft,
    beds: num(a.BEDROOMS),
    baths: baths || null,
    condition: clean(a.CONDITION) || null,
  } as PaParcel;
}

export function montgomeryParcels(features: ArcFeature[], residentialOnly = true): PaParcel[] {
  return dedupe(features.map(montgomeryParcel), residentialOnly);
}

// ---------- Allegheny (WPRDC assessments, monthly CSV) ----------

/**
 * One Allegheny assessment row to a lead with no owner name (ordinance): `owner` is the fixed label below so the
 * desk shows "look up on the county portal". HOMESTEADFLAG "HOM" = owner-occupied. The last sale counts only as
 * "last sold for", and only with the county's valid codes 0 / U.
 */
export const ALLEGHENY_NO_NAME = "Owner name not published (Allegheny County Ordinance 3478-07)";

export function alleghenyParcel(r: Record<string, any>): PaParcel | null {
  const id = clean(r.PARID);
  const notice = [r.CHANGENOTICEADDRESS1, r.CHANGENOTICEADDRESS2, r.CHANGENOTICEADDRESS3, r.CHANGENOTICEADDRESS4].map(clean).filter(Boolean);
  if (!id) return null;
  const site = [clean(r.PROPERTYHOUSENUM), clean(r.PROPERTYFRACTION), clean(r.PROPERTYADDRESS)].filter(Boolean).join(" ");
  const cls = clean(r.CLASS).toUpperCase();
  const cdesc = clean(r.CLASSDESC).toUpperCase();
  const residential = cls === "R" || cdesc === "RESIDENTIAL";
  const fmv = num(r.FAIRMARKETTOTAL);
  const code = clean(r.SALECODE).toUpperCase();
  const valid = code === "0" || code === "U";
  const lastLine = notice[notice.length - 1] ?? "";
  const baths = (num(r.FULLBATHS) ?? 0) + 0.5 * (num(r.HALFBATHS) ?? 0);
  const sqft = num(r.FINISHEDLIVINGAREA);
  return {
    ...base("pa-allegheny"),
    parcelId: id,
    address: site,
    zip: zip5(r.PROPERTYZIP),
    owner: ALLEGHENY_NO_NAME,
    careOf: null,
    mailing: notice.join(", ") || null,
    ownerState: paCityStateZipState(lastLine),
    propertyClass: residential ? "RESIDENTIAL" : cls ? `PA Allegheny class ${cls}` : "UNKNOWN",
    use: clean(r.USEDESC) || null,
    improved: sqft != null,
    acres: (num(r.LOTAREA) ?? 0) / 43560,
    assessed: fmv ?? 0,
    marketValue: fmv ?? undefined,
    marketValueSource: fmv ? "Allegheny County fair market total (county value, not an ARV)" : undefined,
    landValue: num(r.FAIRMARKETLAND) ?? 0,
    taxable: !/EXEMPT/i.test(clean(r.TAXDESC)),
    lastSaleDate: valid ? iso(r.SALEDATE) : null,
    lastSalePrice: valid ? num(r.SALEPRICE) : null,
    lat: null,
    lng: null,
    yearBuilt: num(r.YEARBLT),
    ownerOccupied: clean(r.HOMESTEADFLAG) ? clean(r.HOMESTEADFLAG).toUpperCase() === "HOM" : false,
    livingSqft: sqft,
    beds: num(r.BEDROOMS),
    baths: baths || null,
    condition: clean(r.CONDITIONDESC) || null,
  } as PaParcel;
}

/** Allegheny CSV rows to parcels: residential only unless asked, each PARID once. */
export function alleghenyParcels(rows: Record<string, any>[], residentialOnly = true): PaParcel[] {
  return dedupe(rows.map(alleghenyParcel), residentialOnly);
}

// ---------- shared ----------

function dedupe(ps: (PaParcel | null)[], residentialOnly: boolean): PaParcel[] {
  const out = new Map<string, PaParcel>();
  for (const p of ps) {
    if (!p) continue;
    if (residentialOnly && p.propertyClass !== "RESIDENTIAL") continue;
    if (!out.has(p.parcelId)) out.set(p.parcelId, p);
  }
  return [...out.values()];
}

/** Read every ArcGIS page by rows returned (PASDA can cap below what was asked). */
export async function readAllPasda(
  pageUrl: (offset: number) => string, asked: number,
  fetchJson: (url: string) => Promise<{ features?: ArcFeature[]; exceededTransferLimit?: boolean }>, maxPages = 1000,
): Promise<ArcFeature[]> {
  const all: ArcFeature[] = [];
  let offset: number | null = 0;
  for (let i = 0; offset != null && i < maxPages; i++) {
    const page = await fetchJson(pageUrl(offset));
    const feats = page.features ?? [];
    all.push(...feats);
    offset = nextOffset(offset, feats.length, page.exceededTransferLimit ?? false, asked);
  }
  return all;
}
