import type { Sale } from "../types";
import type { LandParcel } from "../land";
import { nextOffset } from "./georgia";

/**
 * Illinois beyond Cook, free public data Atlas mapped (project doc "National Coverage", Dec 11 and Dec 19, 2026).
 * Illinois is a full-disclosure state: every non-exempt transfer files a PTAX-203 with the price, and the Department of
 * Revenue publishes them all as open data (MyDec, on the state's Socrata portal since June 2025, weekly, 2013 on).
 *  - MyDec statewide sales ("PTAX-203, 203-A, and 203-B", data.illinois.gov it54-y4c6): price, use, sale conditions
 *    (Line 10), parcel count, buyer/seller. Every county. No house size or year built, so these feed the Buyer Engine,
 *    "last sold for" and $-only comps until a parcel source with sizes is joined by PIN.
 *  - Lake County parcels/owners (OpenData_ParcelPolygons, keyless ArcGIS, 2,000/page; license: personal or business use,
 *    free of charge). PIN, site address, taxpayer name and mailing. No class, size or sales (prices come from MyDec).
 *  - Winnebago / Rockford parcels/owners (City of Rockford Parcel_Ownership, keyless ArcGIS, 2,000/page; no license
 *    text, covered by Elijah's Dec 18 standing approval for free public data). Rows flagged OptOut are dropped.
 * Cook County residential sales are already loaded through `markets.ts` (Assessor sales), so they're not repeated here.
 *
 * The ArcGIS services don't document every column label, so the Lake and Winnebago mappers read each value from a
 * short list of candidate names (case-insensitive); Build checks the live field list once on load.
 */
export const ILLINOIS_SOURCES = {
  mydec: "https://data.illinois.gov/resource/it54-y4c6.json",
  lakeParcels: "https://services3.arcgis.com/HESxeTbDliKKvec2/arcgis/rest/services/OpenData_ParcelPolygons/FeatureServer/1/query",
  winnebagoParcels: "https://rockgis.rockfordil.gov/arcgissvr/rest/services/Parcel_Ownership/FeatureServer/0/query",
} as const;

/** Rows asked per page. Socrata takes far more without a token, but smaller pages share the anonymous pool kindly. */
export const ILLINOIS_PAGE = { mydec: 1000, lake: 2000, winnebago: 2000 } as const;

const clean = (v: unknown) => String(v ?? "").replace(/\s+/g, " ").trim();
const num = (v: unknown) => {
  const n = Number(String(v ?? "").replace(/[$,]/g, ""));
  return Number.isFinite(n) && n > 0 ? n : null;
};
const zip5 = (v: unknown) => {
  const d = clean(v).replace(/\D/g, "");
  return d.length >= 5 ? d.slice(0, 5) : "";
};
const iso = (v: unknown) => {
  const s = clean(v);
  if (!s) return null;
  const t = Date.parse(s);
  return Number.isFinite(t) ? new Date(t).toISOString().slice(0, 10) : null;
};
/** Socrata checkboxes come back as true/false, "true"/"false", "Y"/"N" or "1"/"0" depending on the export. */
export const flag = (v: unknown) => v === true || /^(true|t|y|yes|1|x)$/i.test(clean(v));

/** Read a value by any of several column names, ignoring case. */
function pick(a: Record<string, any>, names: string[]): unknown {
  const lower = new Map(Object.keys(a).map((k) => [k.toLowerCase(), k]));
  for (const n of names) {
    const k = lower.get(n.toLowerCase());
    if (k != null && clean(a[k]) !== "") return a[k];
  }
  return undefined;
}

// ---------- MyDec statewide sales ----------

/** PTAX-203 Line 10 sale conditions (a–r). Any one true means the price isn't a market price. */
export const MYDEC_CONDITIONS = [
  "line_10a", "line_10b", "line_10c", "line_10d", "line_10e", "line_10f", "line_10g", "line_10h", "line_10i",
  "line_10j", "line_10k", "line_10l", "line_10m", "line_10n", "line_10o", "line_10p", "line_10q", "line_10r",
] as const;
/** Line 10 conditions that are distress history (in lieu of foreclosure, court-ordered, short sale, bank REO, auction). */
const DISTRESS_LINES = ["line_10d", "line_10e", "line_10g", "line_10h", "line_10i"];

/** Escape a value for a SoQL string literal. */
const soql = (s: string) => s.replace(/'/g, "''");

/**
 * One MyDec page for a county since a date: deed-recorded declarations only, ordered by `:id` so offsets are stable.
 * County names are as IDOR writes them (e.g. "Lake", "Winnebago", "St. Clair").
 */
export function mydecPageUrl(county: string, sinceIso: string, offset: number, limit: number = ILLINOIS_PAGE.mydec): string {
  const p = new URLSearchParams({
    $where: `upper(line_1_county) = '${soql(county.toUpperCase())}' AND date_recorded >= '${soql(sinceIso)}T00:00:00' AND status = 'Deed Recorded'`,
    $order: ":id",
    $limit: String(limit),
    $offset: String(offset),
  });
  return `${ILLINOIS_SOURCES.mydec}?${p}`;
}

/** A county name reduced to its letters, so "DuPage", "Du Page" and "DU PAGE COUNTY", or "St. Clair" and "Saint Clair", compare equal. */
export const countyKey = (s: unknown) => clean(s).toLowerCase().replace(/ county$/, "").replace(/^saint\b/, "st").replace(/[^a-z]+/g, "");

/**
 * One MyDec page for every county except the ones named (Cook and the counties that load on their own), since a date.
 * Same dataset, columns and order as `mydecPageUrl`. A row with no county isn't returned: SoQL's NOT IN is null for it.
 */
export function mydecOthersPageUrl(exceptCounties: readonly string[], sinceIso: string, offset: number, limit: number = ILLINOIS_PAGE.mydec): string {
  const p = new URLSearchParams({
    $where: `upper(line_1_county) not in (${exceptCounties.map((c) => `'${soql(c.toUpperCase())}'`).join(", ")}) AND date_recorded >= '${soql(sinceIso)}T00:00:00' AND status = 'Deed Recorded'`,
    $order: ":id",
    $limit: String(limit),
    $offset: String(offset),
  });
  return `${ILLINOIS_SOURCES.mydec}?${p}`;
}

/** Which Line 10 conditions a declaration has. Column names vary by export (line_10a or line_10a_<words>). */
export function mydecConditions(r: Record<string, any>): string[] {
  const keys = Object.keys(r);
  return MYDEC_CONDITIONS.filter((c) =>
    keys.some((k) => (k.toLowerCase() === c || k.toLowerCase().startsWith(`${c}_`)) && flag(r[k])));
}

const lineKey = (r: Record<string, any>, prefix: string) => {
  const k = Object.keys(r).find((x) => x.toLowerCase() === prefix || x.toLowerCase().startsWith(`${prefix}_`));
  return k == null ? undefined : r[k];
};

export type MyDecSale = Sale & {
  county: string;
  documentNumber: string;
  /** Parcels on the declaration (Line 2). More than 1 = one bundled sale, kept out of per-house comps. */
  parcels: number;
  /** Line 8 use code: B = residence, C = mobile home, D = 2–6 unit apartment, A = land… */
  use: string;
  /** Line 6: the buyer will live there. false + an organization buyer is the investor-buyer signal. */
  buyerHome: boolean | null;
  /** Line 9: major remodeling or new construction since Jan 1 of the prior year (a fixed-up sale). */
  remodeled: boolean;
  /** Line 10 conditions that make it non-market (empty for a market sale). */
  conditions: string[];
  /** In lieu of foreclosure, court-ordered, short sale, bank REO or auction: distress history, not a comp. */
  distress: boolean;
};

/** Residential uses on Line 8: B (1–4 family residence), C (mobile home residence), D (2–6 unit apartment). */
export const MYDEC_HOME_USES: ReadonlySet<string> = /* @__PURE__ */ new Set(["B", "C", "D"]);

/**
 * MyDec rows to sales. Keeps deed-recorded declarations with a Line 8 use; price is Line 13 (net of personal
 * property), falling back to Line 11; ZIP trimmed to 5 digits; corrected declarations (same document number) counted
 * once, keeping the latest declaration id. armsLength = no Line 10 condition, one parcel, price >= $10,000.
 */
export function mydecToSales(rows: Record<string, any>[]): MyDecSale[] {
  const byDoc = new Map<string, Record<string, any>>();
  for (const r of rows) {
    if (clean(r.status) && !/deed recorded/i.test(clean(r.status))) continue;
    const doc = clean(r.document_number) || clean(r.declaration_id);
    if (!doc) continue;
    const prev = byDoc.get(doc);
    if (!prev || Number(clean(r.declaration_id)) > Number(clean(prev.declaration_id))) byDoc.set(doc, r);
  }
  const out: MyDecSale[] = [];
  for (const r of byDoc.values()) {
    const use = clean(lineKey(r, "line_8_current_use")).toUpperCase().slice(0, 1);
    if (!use) continue; // no use on the form: mostly exempt filings
    const date = iso(r.date_recorded) ?? iso(lineKey(r, "line_4_instrument_date"));
    const price = num(lineKey(r, "line_13_net_consideration")) ?? num(lineKey(r, "line_11_full_consideration"));
    if (!date || !price) continue;
    const parcels = num(lineKey(r, "line_2_total_parcels")) ?? 1;
    const conditions = mydecConditions(r);
    const res = lineKey(r, "line_6_principal_residence");
    out.push({
      address: clean(pick(r, ["line_1_street", "line_1_street_address", "address"])),
      zip: zip5(pick(r, ["line_1_zip_code", "line_1_zip", "zip"])),
      saleDate: date,
      price,
      sqft: null,
      buyer: clean(pick(r, ["step_4_buyer_name", "buyer_name", "buyer_organization", "grantee_name"])),
      seller: clean(pick(r, ["step_4_seller_name", "seller_name", "seller_organization", "grantor_name"])),
      armsLength: conditions.length === 0 && parcels <= 1 && price >= 10_000,
      condition: flag(lineKey(r, "line_9_major_remodeling")) || flag(lineKey(r, "line_9_new_construction")) ? "renovated" : "unknown",
      parcelId: clean(pick(r, ["line_1_primary_pin", "primary_pin", "pin"])).replace(/\D/g, "") || undefined,
      county: clean(pick(r, ["line_1_county", "county"])),
      documentNumber: clean(r.document_number),
      parcels,
      use,
      buyerHome: res == null || clean(res) === "" ? null : flag(res),
      remodeled: flag(lineKey(r, "line_9_major_remodeling")) || flag(lineKey(r, "line_9_new_construction")),
      conditions,
      distress: conditions.some((c) => DISTRESS_LINES.includes(c)),
    });
  }
  return out;
}

/** Homes only (Line 8 B/C/D), for comps and the Buyer Engine. */
export const mydecHomeSales = (rows: Record<string, any>[]) => mydecToSales(rows).filter((s) => MYDEC_HOME_USES.has(s.use));

/**
 * Home sales from a page that mixes counties. Document numbers are each county recorder's own, so the same number in two
 * counties is two sales: rows are read county by county. Rows of an excluded county (matched by `countyKey`) and
 * rows with no county are left out, so no sale already held from its own source is counted again.
 * Only columns confirmed by name are used: a row needs its own recorded date and document number, and the parcel number
 * is left blank until its column name has been read from the dataset (every row reloads weekly, so it can be added then).
 */
export function mydecOtherHomeSales(rows: Record<string, any>[], exceptCounties: readonly string[]): MyDecSale[] {
  const skip = new Set(exceptCounties.map(countyKey));
  const byCounty = new Map<string, Record<string, any>[]>();
  for (const r of rows) {
    const k = countyKey(r.line_1_county);
    if (!k || skip.has(k) || !iso(r.date_recorded) || !clean(r.document_number)) continue;
    const list = byCounty.get(k);
    if (list) list.push(r); else byCounty.set(k, [r]);
  }
  return [...byCounty.values()].flatMap(mydecHomeSales).map((s) => ({ ...s, parcelId: undefined }));
}

/**
 * Next Socrata offset: stop on an empty or short page, otherwise move by the rows returned.
 */
export function nextSodaOffset(offset: number, returned: number, asked: number): number | null {
  if (returned <= 0 || returned < asked) return null;
  return offset + returned;
}

/** Read every MyDec page for a county since a date. `fetchJson` is injected so loaders pick timeouts and retries. */
export async function readAllMyDec(
  county: string, sinceIso: string, fetchJson: (url: string) => Promise<Record<string, any>[]>, maxPages = 500,
): Promise<Record<string, any>[]> {
  const all: Record<string, any>[] = [];
  let offset: number | null = 0;
  for (let i = 0; offset != null && i < maxPages; i++) {
    const rows = await fetchJson(mydecPageUrl(county, sinceIso, offset));
    all.push(...rows);
    offset = nextSodaOffset(offset, rows.length, ILLINOIS_PAGE.mydec);
  }
  return all;
}

// ---------- Lake and Winnebago parcels/owners ----------

export type IllinoisParcel = LandParcel & {
  /** Owner chose to hide their record (Winnebago OptOut). Such rows are never returned. */
  optOut?: boolean;
};

type ArcFeature = { attributes: Record<string, any>; centroid?: { x: number; y: number }; geometry?: { x?: number; y?: number } };

const point = (f: ArcFeature) => f.centroid ?? (f.geometry?.x != null && f.geometry?.y != null ? { x: f.geometry.x, y: f.geometry.y } : null);

/** "CITY ST 60000" or "CITY, ST 60000-1234" at the end of an address: state and ZIP. */
export function cityStateZip(s: string): { state: string | null; zip: string } {
  const m = clean(s).toUpperCase().match(/\b([A-Z]{2}),? (\d{5})(?:-?\d{4})?$/);
  return m ? { state: m[1], zip: m[2] } : { state: null, zip: "" };
}

function arcUrl(base: string, offset: number, limit: number): string {
  const p = new URLSearchParams({
    where: "1=1", outFields: "*", returnGeometry: "true", returnCentroid: "true", outSR: "4326",
    orderByFields: "OBJECTID", resultOffset: String(offset), resultRecordCount: String(limit), f: "json",
  });
  return `${base}?${p}`;
}
export const lakePageUrl = (offset: number, limit: number = ILLINOIS_PAGE.lake) => arcUrl(ILLINOIS_SOURCES.lakeParcels, offset, limit);
export const winnebagoPageUrl = (offset: number, limit: number = ILLINOIS_PAGE.winnebago) => arcUrl(ILLINOIS_SOURCES.winnebagoParcels, offset, limit);

function baseParcel(id: string, market: string): IllinoisParcel {
  return {
    parcelId: id, address: "", zip: "", owner: "", careOf: null, mailing: null, ownerState: null,
    propertyClass: "UNKNOWN", use: null, zoning: null, improved: true, acres: 0, assessed: 0, landValue: 0,
    taxable: true, lastSaleDate: null, lastSalePrice: null, floodZone: null, historicDistrict: null, nez: null,
    relatedParcelId: null, lat: null, lng: null, market, marketState: "IL", yearBuilt: null,
  };
}

/** Join numbered address parts (situs_ad_1..5, taxpayer_1..7) that aren't empty. */
function parts(a: Record<string, any>, prefix: string, n: number): string[] {
  const out: string[] = [];
  for (let i = 1; i <= n; i++) {
    const v = clean(pick(a, [`${prefix}${i}`, `${prefix}_${i}`]));
    if (v) out.push(v);
  }
  return out;
}

/**
 * One Lake County parcel. The layer has no class code, so every parcel comes back as UNKNOWN class (filter by MyDec
 * use or by owner later); taxpayer name/mailing is the tax-bill address the county keeps.
 */
export function lakeParcel(f: ArcFeature): IllinoisParcel | null {
  const a = f.attributes;
  const id = clean(pick(a, ["pin", "PARCEL_NUM", "pin10", "parcel_id"])).replace(/\D/g, "");
  const owner = clean(pick(a, ["taxpayer_n", "taxpayer_name", "owner_name"]));
  if (!id || !owner) return null;
  const situs = [clean(pick(a, ["situs_addr", "situs_address"])), ...parts(a, "situs_ad_", 5)].filter(Boolean);
  const mail = [clean(pick(a, ["taxpayer_a", "taxpayer_address"])), ...parts(a, "taxpayer_", 7)].filter(Boolean);
  const mailing = [...new Set(mail)].join(", ");
  const situsZip = situs.map(zip5).find((z) => z) ?? "";
  const pt = point(f);
  return {
    ...baseParcel(id, "il-lake"),
    address: situs[0] ?? "",
    zip: situsZip,
    owner,
    mailing: mailing || null,
    ownerState: mailing ? cityStateZip(mailing).state : null,
    lat: pt ? pt.y : null,
    lng: pt ? pt.x : null,
  };
}

/** One Winnebago/Rockford parcel. OptOut rows (people who asked to be hidden) return null and are never stored. */
export function winnebagoParcel(f: ArcFeature): IllinoisParcel | null {
  const a = f.attributes;
  if (flag(pick(a, ["OptOut", "opt_out"]))) return null;
  const id = clean(pick(a, ["PIN", "PARCEL", "PARCELID"])).replace(/\D/g, "");
  const owner = clean(pick(a, ["OwnerName", "Owner_Name", "OWNER", "TaxpayerName", "Taxpayer_Name"]));
  if (!id || !owner) return null;
  const site = clean(pick(a, ["SiteAddress", "Site_Address", "SITEADDR"])) ||
    [pick(a, ["SiteHouseNum", "HouseNum", "ADDNUM"]), pick(a, ["SiteStreet", "Street", "STREETNAME"])].map(clean).filter(Boolean).join(" ");
  const ownerStreet = clean(pick(a, ["OwnerAddress", "Owner_Address", "OwnerAddr", "TaxpayerAddress"]));
  const ownerCity = clean(pick(a, ["OwnerCity", "Owner_City", "TaxpayerCity"]));
  const ownerSt = clean(pick(a, ["OwnerState", "Owner_State", "TaxpayerState"])).toUpperCase();
  const ownerZip = zip5(pick(a, ["OwnerZip", "Owner_Zip", "TaxpayerZip"]));
  const mailing = [ownerStreet, ownerCity, ownerSt, ownerZip].filter(Boolean).join(", ");
  const pt = point(f);
  return {
    ...baseParcel(id, "il-winnebago"),
    address: site,
    zip: zip5(pick(a, ["SiteZip", "Site_Zip", "ZIP", "ZIPCODE"])),
    owner,
    mailing: mailing || null,
    ownerState: ownerSt.length === 2 ? ownerSt : mailing ? cityStateZip(mailing).state : null,
    lat: pt ? pt.y : null,
    lng: pt ? pt.x : null,
  };
}

/** Parcels from pages of either county, each parcel id once, OptOut rows dropped. */
export function illinoisParcels(county: "lake" | "winnebago", features: ArcFeature[]): IllinoisParcel[] {
  const map = county === "lake" ? lakeParcel : winnebagoParcel;
  const out = new Map<string, IllinoisParcel>();
  for (const f of features) {
    const p = map(f);
    if (p && !out.has(p.parcelId)) out.set(p.parcelId, p);
  }
  return [...out.values()];
}

/** Read every page of a county's parcel layer, following rows returned (both cap at 2,000). */
export async function readAllIllinoisParcels(
  county: "lake" | "winnebago", fetchJson: (url: string) => Promise<{ features?: ArcFeature[]; exceededTransferLimit?: boolean }>,
  maxPages = 1000,
): Promise<ArcFeature[]> {
  const url = county === "lake" ? lakePageUrl : winnebagoPageUrl;
  const asked = ILLINOIS_PAGE[county];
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
