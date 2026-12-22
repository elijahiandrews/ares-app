import type { LandParcel } from "../land";
import { nextOffset } from "./georgia";
import { NO_OWNER_NAME } from "../marketLeads";

/**
 * Michigan beyond Detroit, free county parcel data Atlas mapped (project doc "National Coverage", Dec 10 and Dec 18,
 * 2026). Michigan assesses by city/township, and outside Detroit no one publishes sale prices as open data, so these
 * sources are parcels and owners only (Tier B: leads, owners, owner-occupancy; every price is VERIFY).
 *  - Oakland: "OC Tax Parcels (Public)" (Access Oakland Open Data terms: use "for any lawful purpose"). Owner, one-field
 *    owner mailing, class, assessed/taxable value, beds, baths, structure, living area. No sales, no year built.
 *  - Ottawa: "Ottawa County Parcels (Public)" (copyright County of Ottawa, no use terms posted; covered by Elijah's Dec 18 standing approval
 *    for free public data). Owner, split mailing, class, assessed/SEV/taxable values, Principal Residence Exemption, acreage.
 * Both are keyless ArcGIS REST with a 2,000-row page cap; paging follows what each page returns.
 */
export const MICHIGAN_SOURCES = {
  oaklandParcels: "https://gisservices.oakgov.com/arcgis/rest/services/Enterprise/EnterpriseOpenParcelDataMapService/MapServer/1/query",
  ottawaParcels: "https://gis.miottawa.org/arcgis/rest/services/HostedServices/ParcelsPublic/MapServer/0/query",
} as const;

export const MICHIGAN_PAGE = { oakland: 2000, ottawa: 2000 } as const;

/** Extra facts the Michigan parcel files carry beyond LandParcel. */
export type MichiganParcel = LandParcel & {
  /** From the Principal Residence Exemption (PRE): true when the owner claims it as their home. null when unknown. */
  ownerOccupied: boolean | null;
  livingSqft: number | null;
  beds: number | null;
  baths: number | null;
};

type ArcFeature = { attributes: Record<string, any>; centroid?: { x: number; y: number }; geometry?: { x?: number; y?: number } };

const num = (v: unknown) => {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : null;
};
const clean = (v: unknown) => String(v ?? "").replace(/\s+/g, " ").trim();
const zip5 = (v: unknown) => clean(v).replace(/\D/g, "").slice(0, 5);

/**
 * Michigan's state property class codes (STC): 4xx residential (401 improved, 402 vacant, 407 condo-style uses vary by
 * unit), 2xx commercial, 3xx industrial, 1xx agricultural, 7xx/6xx timber-cutover/developmental, exempt codes vary.
 */
export function michiganResidential(classCode: unknown, description?: unknown): boolean {
  const c = clean(classCode);
  return /^4\d\d/.test(c) || /RESIDENTIAL/i.test(clean(description));
}

/** Improved vs vacant by class: 402 is residential vacant. */
const vacantClass = (c: string) => /^(402|102|202|302|602|702)$/.test(c);

/**
 * Split a one-field mailing address ("1 TEST WAY, TESTVILLE MI 48000-1234" or "1 TEST WAY TESTVILLE, MI 48000") to
 * its state. Returns null when no 2-letter state + ZIP ends the string.
 */
export function mailingState(mailing: string): string | null {
  const m = clean(mailing).toUpperCase().match(/\b([A-Z]{2})(?:, ?| )\d{5}(?:-\d{4})?$/);
  return m ? m[1] : null;
}

function point(f: ArcFeature) {
  return f.centroid ?? (f.geometry?.x != null && f.geometry?.y != null ? { x: f.geometry.x, y: f.geometry.y } : null);
}

function pageUrl(base: string, fields: string[], offset: number, limit: number, order: string) {
  const p = new URLSearchParams({
    where: "1=1", outFields: fields.join(","), returnGeometry: "true", returnCentroid: "true", outSR: "4326",
    orderByFields: order, resultOffset: String(offset), resultRecordCount: String(limit), f: "json",
  });
  return `${base}?${p}`;
}

// ---------- Oakland ----------

const OAKLAND_FIELDS = [
  "KEYPIN", "PIN", "CLASSCODE", "NAME1", "NAME2", "SITEADDRESS", "SITECITY", "SITEZIP5", "POSTALADDRESS",
  "ASSESSEDVALUE", "TAXABLEVALUE", "NUM_BEDS", "NUM_BATHS", "STRUCTURE_DESC", "LIVING_AREA_SQFT",
];

export function oaklandPageUrl(offset: number, limit: number = MICHIGAN_PAGE.oakland): string {
  return pageUrl(MICHIGAN_SOURCES.oaklandParcels, OAKLAND_FIELDS, offset, limit, "KEYPIN");
}

/** One Oakland feature to a parcel lead. Assessed value in Michigan is 50% of true cash value: context, never an ARV. */
export function oaklandParcel(f: ArcFeature): MichiganParcel | null {
  const a = f.attributes;
  const id = clean(a.PIN) || clean(a.KEYPIN);
  const mailing = clean(a.POSTALADDRESS);
  // The county now leaves NAME1/NAME2 empty (seen live Dec 21, 2026); the mailing address is still there
  const owner = [clean(a.NAME1), clean(a.NAME2)].filter(Boolean).join(" & ") || NO_OWNER_NAME;
  if (!id || !mailing) return null;
  const cls = clean(a.CLASSCODE);
  const assessed = num(a.ASSESSEDVALUE) ?? 0;
  const sqft = num(a.LIVING_AREA_SQFT);
  const pt = point(f);
  return {
    parcelId: id,
    address: clean(a.SITEADDRESS),
    zip: zip5(a.SITEZIP5),
    owner,
    careOf: null,
    mailing: mailing || null,
    ownerState: mailing ? mailingState(mailing) : null,
    propertyClass: michiganResidential(cls) ? "RESIDENTIAL" : cls ? `MI class ${cls}` : "UNKNOWN",
    use: clean(a.STRUCTURE_DESC) || (cls ? `Michigan class ${cls}` : null),
    zoning: null,
    improved: sqft != null || (cls !== "" && !vacantClass(cls)),
    acres: 0,
    assessed,
    landValue: 0,
    taxable: (num(a.TAXABLEVALUE) ?? 0) > 0,
    lastSaleDate: null,
    lastSalePrice: null,
    floodZone: null,
    historicDistrict: null,
    nez: null,
    relatedParcelId: null,
    lat: pt ? pt.y : null,
    lng: pt ? pt.x : null,
    market: "mi-oakland",
    marketState: "MI",
    yearBuilt: null,
    ownerOccupied: null,
    livingSqft: sqft,
    beds: num(a.NUM_BEDS),
    baths: num(a.NUM_BATHS),
  };
}

// ---------- Ottawa ----------

const OTTAWA_FIELDS = [
  "FinalPIN", "ParentPIN", "IsCondo", "OwnerName", "PropertyAddress", "PropertyCity", "PropertyZip", "MailingAddress",
  "MailingCity", "MailingState", "MailingZip", "PropertyClass", "PropertyClassDescription", "AssessedValue", "SEVValue",
  "TaxableValue", "PrincipalResidenceExemption", "Acreage",
];

export function ottawaPageUrl(offset: number, limit: number = MICHIGAN_PAGE.ottawa): string {
  return pageUrl(MICHIGAN_SOURCES.ottawaParcels, OTTAWA_FIELDS, offset, limit, "OBJECTID");
}

/** One Ottawa feature to a parcel lead. PRE is a percent (0-100): > 0 means the owner claims it as their home. */
export function ottawaParcel(f: ArcFeature): MichiganParcel | null {
  const a = f.attributes;
  const id = clean(a.FinalPIN) || clean(a.ParentPIN);
  const owner = clean(a.OwnerName);
  if (!id || !owner) return null;
  const st = clean(a.MailingState).toUpperCase();
  const mailing = [clean(a.MailingAddress), clean(a.MailingCity), st, zip5(a.MailingZip)].filter(Boolean).join(", ");
  const cls = clean(a.PropertyClass);
  const pre = a.PrincipalResidenceExemption;
  const preN = pre == null || pre === "" ? null : Number(pre);
  const pt = point(f);
  return {
    parcelId: id,
    address: clean(a.PropertyAddress),
    zip: zip5(a.PropertyZip),
    owner,
    careOf: null,
    mailing: mailing || null,
    ownerState: st.length === 2 ? st : null,
    propertyClass: michiganResidential(cls, a.PropertyClassDescription) ? "RESIDENTIAL" : clean(a.PropertyClassDescription).toUpperCase() || (cls ? `MI class ${cls}` : "UNKNOWN"),
    use: clean(a.PropertyClassDescription) || null,
    zoning: null,
    improved: cls !== "" && !vacantClass(cls),
    acres: num(a.Acreage) ?? 0,
    assessed: num(a.AssessedValue) ?? 0,
    landValue: 0,
    taxable: (num(a.TaxableValue) ?? 0) > 0,
    lastSaleDate: null,
    lastSalePrice: null,
    floodZone: null,
    historicDistrict: null,
    nez: null,
    relatedParcelId: clean(a.ParentPIN) && clean(a.ParentPIN) !== id ? clean(a.ParentPIN) : null,
    lat: pt ? pt.y : null,
    lng: pt ? pt.x : null,
    market: "mi-ottawa",
    marketState: "MI",
    yearBuilt: null,
    ownerOccupied: preN == null || !Number.isFinite(preN) ? null : preN > 0,
    livingSqft: null,
    beds: null,
    baths: null,
  };
}

/** Parcels from pages of either county: residential only unless asked, each parcel id once. */
export function michiganParcels(
  county: "oakland" | "ottawa", features: ArcFeature[], residentialOnly = true,
): MichiganParcel[] {
  const map = county === "oakland" ? oaklandParcel : ottawaParcel;
  const out = new Map<string, MichiganParcel>();
  for (const f of features) {
    const p = map(f);
    if (!p) continue;
    if (residentialOnly && p.propertyClass !== "RESIDENTIAL") continue;
    if (!out.has(p.parcelId)) out.set(p.parcelId, p);
  }
  return [...out.values()];
}

/**
 * Read every page of a county: follows rows returned (the services cap at 2,000 even when asked for more) and stops
 * on an empty or short final page. `fetchJson` is injected so loaders choose timeouts and retries.
 */
export async function readAllMichigan(
  county: "oakland" | "ottawa", fetchJson: (url: string) => Promise<{ features?: ArcFeature[]; exceededTransferLimit?: boolean }>,
  maxPages = 1000,
): Promise<ArcFeature[]> {
  const url = county === "oakland" ? oaklandPageUrl : ottawaPageUrl;
  const asked = MICHIGAN_PAGE[county];
  const all: ArcFeature[] = [];
  let offset: number | null = 0;
  for (let i = 0; offset != null && i < maxPages; i++) {
    const page = await fetchJson(url(offset, asked));
    const feats = page.features ?? [];
    all.push(...feats);
    offset = nextOffset(offset, feats.length, page.exceededTransferLimit ?? false, asked);
  }
  return all;
}
