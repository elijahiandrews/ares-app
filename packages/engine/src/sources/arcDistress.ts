/**
 * Distress records from public ArcGIS layers, as settings (Beacon; project doc "Distress Sources"): open code and
 * blight tickets, vacancy registries, condemnations and demolitions, land bank inventory, tax delinquency and tax sale
 * lists, foreclosure and sheriff sale lists. Property records only: no probate, divorce, bankruptcy, eviction,
 * criminal or utility records.
 *
 * Rows go to `market_distress`, one per (market, kind, record_key). Nothing here is read by Scout, by a value, a max
 * offer or a screen: a signal is used only after it has its own row in the sell backtest.
 * No names of people are saved: a column is kept only when the entry lists it, and a listed column whose name says it
 * holds a person (owner, taxpayer, defendant...) is dropped anyway. A record joins to its house by (market, parcel_id).
 * An entry goes in only after its columns and terms were read from the layer's own page.
 */
export const DISTRESS_KINDS = ["tax_delinquent", "tax_sale", "code_violation", "vacant", "condemned", "land_bank", "foreclosure"] as const;
export type DistressKind = (typeof DISTRESS_KINDS)[number];

export interface DistressRecord {
  kind: DistressKind;
  /** The source's own id (case number, bill year, list row); the parcel id when a source has one row per parcel. */
  recordKey: string;
  parcelId: string | null;
  address: string | null;
  zip: string | null;
  /** Filed, cited, listed or first delinquent, as the source states it: YYYY-MM-DD, or null. */
  eventDate: string | null;
  /** Dollars as the source states them; null when it gives none. Never estimated. */
  amount: number | null;
  /** The source's own word (open, closed, paid...), or null. Closed and paid records are kept. */
  status: string | null;
  /** The source's other columns, without names of people. */
  data: Record<string, unknown>;
}

/** Which of a source's columns hold what: shared by every kind of distress source (ArcGIS layers here, Socrata datasets in `sodaDistress.ts`). */
export interface DistressColumns {
  kind: DistressKind;
  fields: {
    /** The record's own id; several columns are joined with "|" (a case number and a line, a parcel and a bill year). */
    key: string | string[];
    parcel?: string;
    /** Site address: one column, or parts joined with a space. */
    address?: string | string[];
    zip?: string;
    date?: string;
    amount?: string;
    status?: string;
  };
  /** Words for a status column that holds a yes/no or a code instead of words ("true" -> "sold at sale"). A value not listed stays as stated. */
  statusWords?: Record<string, string>;
  /** Other columns kept in `data` (kind of property, violation code, sale date...). Never a column that holds a name. */
  keep?: string[];
  /** Rewrites the source's parcel id into the form the market's parcels use, when the two differ. */
  parcelRule?: (id: string) => string;
}

export interface ArcDistress extends DistressColumns {
  /** Loader source id, saved in `market_distress.source`: "<market>-<what>", e.g. "oh-franklin-code-cases". */
  id: string;
  /** The key the market's parcels or sales use, so records join to houses. */
  market: string;
  state: string;
  label: string;
  /** Layer URL without /query, ending in the layer number. */
  layer: string;
  /** The layer's maxRecordCount. */
  page: number;
  where?: string;
  /** The layer's numeric object id column: pages ask for ids above the last one read. */
  order: string;
  /** The server can't filter on its object id: page by position instead, sorted by `order`. */
  byOffset?: boolean;
  /** Days between passes; 7 unless set. */
  restDays?: number;
  terms: string;
  /** The day the columns and terms were read from the layer's own page. */
  checked: string;
}

/** Columbus writes Franklin County parcels as 9 digits, some with a line break or "PID" in the cell; `oh-franklin` has "010-000000". Other counties' ids, and cells that hold several parcels, stay as stated. */
export const franklinPid = (id: string): string => {
  const one = id.replace(/\s/g, "").match(/^\d{9}$/)?.[0] ?? (/^[A-Za-z]+ \d{9}$/.test(id) ? id.slice(-9) : null);
  return one ? `${one.slice(0, 3)}-${one.slice(3)}` : id;
};

/** DC writes square and lot with padding between them ("0651    0058"); `dc-washington` has one space. */
export const dcSsl = (id: string): string => id.replace(/\s+/g, " ");

/** Milwaukee ids in our tables are the county code 079 and the 10-digit taxkey. */
export const milwaukeeTaxkey = (id: string): string => (/^\d{10}$/.test(id) ? `079${id}` : id);

/**
 * Settings for every distress layer read here. An entry goes in only after its columns were read from its own page.
 * All six below were read Jan 1, 2027. Lists of open cases drop a case once it is closed, so a saved row whose
 * `source_as_of` is older than the last pass is a case that left the list.
 */
export const ARC_DISTRESS_LIST: ArcDistress[] = [
  {
    // 90,457 open notices of violation (of 2,051,754 violations since 2007, over our size limit without a filter).
    // Vending confiscations are left out: they aren't about a property. Some notices are about licenses or testing:
    // `violationcodetitle` says which. About 2% have no OPA account. Left out: `opa_owner`.
    id: "philadelphia-li-violations", market: "philadelphia", state: "PA", kind: "code_violation",
    label: "City of Philadelphia Licenses and Inspections, open violations",
    layer: "https://services.arcgis.com/fLeGjb7u4uXqeF9q/arcgis/rest/services/VIOLATIONS/FeatureServer/0", page: 1000, order: "objectid", restDays: 14,
    where: "simplifiedviolationstatus='Open' AND casetype='NOTICE OF VIOLATION'",
    fields: { key: "violationnumber", parcel: "opa_account_num", address: ["address", "unit_type", "unit_num"], zip: "zip", date: "violationdate", status: "violationstatus" },
    keep: ["casenumber", "casestatus", "violationcode", "violationcodetitle"],
    terms: "The layer's own terms: provided as is, no warranty, the user holds the City harmless; no limit on automated or commercial use stated",
    checked: "2027-01-01",
  },
  {
    // Cases since 2019, open and closed: housing code, vacant structure and emergency orders. "Heat Off" and "Water
    // Off" cases are never asked for (utility records). One case can cover several parcels: one record for each.
    // The last inspection date can be a future appointment.
    id: "oh-franklin-columbus-code", market: "oh-franklin", state: "OH", kind: "code_violation",
    label: "City of Columbus Building and Zoning Services, code enforcement cases",
    layer: "https://maps2.columbus.gov/arcgis/rest/services/Schemas/BuildingZoning/MapServer/23", page: 1000, order: "OBJECTID", restDays: 14,
    where: "B1_PER_TYPE IN ('Housing Code Inspection','Vacant Structure Inspection','Emergency Order') AND B1_PER_CATEGORY NOT IN ('Heat Off','Water Off')",
    fields: { key: ["B1_ALT_ID", "B1_PARCEL_NBR"], parcel: "B1_PARCEL_NBR", address: "SITE_ADDRESS", date: "B1_FILE_DD", status: "B1_APPL_STATUS" },
    keep: ["B1_PER_TYPE", "B1_PER_SUB_TYPE", "B1_PER_CATEGORY", "INSP_LAST_RESULT"],
    parcelRule: franklinPid,
    terms: "Creative Commons CC0, public domain (the layer's license)",
    checked: "2027-01-01",
  },
  {
    // 9,213 structures a city-wide walk found vacant in late 2022: a dated survey, not a current list. Each has a grade
    // from A to F. Left out: the owner, mailing and deed columns, the vendor's parcel columns, census columns, notes.
    id: "cuyahoga-cleveland-survey-2022", market: "cuyahoga", state: "OH", kind: "vacant",
    label: "City of Cleveland Citywide Property Survey 2022, vacant structures",
    layer: "https://services3.arcgis.com/dty2kHktVXHrqO8i/arcgis/rest/services/Citywide_Property_Survey_2022/FeatureServer/0", page: 1000, order: "OBJECTID", restDays: 180,
    where: "survey_property_cat='Vacant Structure'",
    fields: { key: "survey_parcel", parcel: "survey_parcel", address: "survey_address", zip: "szip", date: "survey_created", status: "survey_property_cat" },
    keep: ["survey_grade", "survey_property_use", "survey_OpenToTrespassing"],
    terms: "Public Domain (the layer's license)",
    checked: "2027-01-01",
  },
  {
    // The District's list of vacant and blighted property, cut from its tax roll. The amount is the "Total balance due
    // for property". No date says when a building was listed (EXTRACTDAT is the day the row was written), so the date
    // is null. CLASSTYPE is the tax class as stated. Left out: every owner, mailing and mortgage column.
    id: "dc-washington-vacant-blighted", market: "dc-washington", state: "DC", kind: "vacant",
    label: "DC Office of the Chief Financial Officer, vacant and blighted buildings",
    layer: "https://maps2.dcgis.dc.gov/dcgis/rest/services/DCGIS_DATA/Property_and_Land_WebMercator/MapServer/80", page: 1000, order: "OBJECTID",
    fields: { key: "SSL", parcel: "SSL", address: "PREMISEADD", amount: "TOTBALAMT" },
    keep: ["CLASSTYPE", "PROPTYPE", "USECODE", "PY1YEAR", "PY1BAL"],
    parcelRule: dcSsl,
    terms: "Creative Commons Attribution 4.0 (the item's license): credit DC wherever these rows are shown",
    checked: "2027-01-01",
  },
  {
    // Open vacant building notices, dated 2004 on. One per block and lot. Left out: `OWNER_ABBR`, the neighborhood and
    // the housing market typology.
    id: "md-baltimore-city-vacant-notices", market: "md-baltimore-city", state: "MD", kind: "vacant",
    label: "Baltimore City Housing and Community Development, open vacant building notices",
    layer: "https://baltegis.baltimorecity.gov/mapping/rest/services/Housing/DHCD_Open_Baltimore_Datasets/FeatureServer/1", page: 1000, order: "OBJECTID",
    fields: { key: "NoticeNum", parcel: "BLOCKLOT", address: "Address", date: "DateNotice" },
    keep: ["NT"],
    terms: "Baltimore City Code Art. 1 § 9-8: open data is on an open license, commercial use included; the item states no license of its own",
    checked: "2027-01-01",
  },
  {
    // Sheriff's sales from Dec 2025 to Jan 2027, 412 rows. The county says the layer retires in December 2026 and is
    // static, so it is read once and hardly again. The price is blank on 77 rows. Left out: plaintiff, defendant,
    // attorney, purchaser, comment and the court's case number.
    id: "wi-milwaukee-sheriff-sales", market: "wi-milwaukee", state: "WI", kind: "foreclosure",
    label: "Milwaukee County Sheriff's Office foreclosure sales (Milwaukee County Land Information Office)",
    layer: "https://services2.arcgis.com/s1wgJQKbKJihhhaT/arcgis/rest/services/Foreclosed_Parcels/FeatureServer/25", page: 1000, order: "OBJECTID", restDays: 365,
    fields: { key: ["SSID", "MCLIO_TAXKEY"], parcel: "MCLIO_TAXKEY", address: "ADDRESS_MCLIO", zip: "Zip_Code", date: "Sale_Date", amount: "Sale_Price" },
    keep: ["Year_", "Sale_No", "QUARTER"],
    parcelRule: milwaukeeTaxkey,
    terms: "Milwaukee County Land Information Office terms on the item: for reference only, no warranty, no liability; no limit on automated or commercial use stated",
    checked: "2027-01-01",
  },
];

type Attrs = Record<string, unknown>;

/** A column whose name says it holds a person's name or where their mail goes. Such a column is never saved. `street_name` is part of an address. */
export const PERSON_COLUMN = /owner|taxpayer|tax_payer|payer|defendant|plaintiff|violator|respondent|grantee|grantor|occupant|tenant|contact|mail|(?<!street_)name\d*$/i;

const text = (v: unknown) => (v == null ? "" : String(v).replace(/\s+/g, " ").trim());

/** A date as the source states it, YYYY-MM-DD: epoch milliseconds or text. Blank, unreadable and placeholder years (1900 and before, 1970) are null. */
export function distressDate(v: unknown): string | null {
  if (v == null || v === "") return null;
  let iso: string | null = null;
  if (typeof v === "number") {
    if (!Number.isFinite(v)) return null;
    iso = new Date(v).toISOString().slice(0, 10);
  } else {
    const s = text(v);
    const ymd = s.match(/^(\d{4})-(\d{2})-(\d{2})/) ?? null;
    const mdy = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/) ?? null;
    if (ymd) iso = `${ymd[1]}-${ymd[2]}-${ymd[3]}`;
    else if (mdy) iso = `${mdy[3]}-${mdy[1].padStart(2, "0")}-${mdy[2].padStart(2, "0")}`;
    else if (/^\d{11,14}$/.test(s)) iso = new Date(Number(s)).toISOString().slice(0, 10);
    if (iso && Number.isNaN(Date.parse(`${iso}T00:00:00Z`))) return null;
  }
  if (!iso) return null;
  const year = Number(iso.slice(0, 4));
  return year <= 1900 || year === 1970 || year > 2100 ? null : iso;
}

/** Dollars as the source states them: a number, or text such as "$1,234.50". Blank or unreadable is null, never 0. */
export function distressAmount(v: unknown): number | null {
  if (v == null || v === "") return null;
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  const s = text(v).replace(/[$,\s]/g, "");
  return /^-?\d+(\.\d+)?$/.test(s) ? Number(s) : null;
}

/** A page of a distress layer: only the columns the entry names. */
export function arcDistressPageUrl(c: ArcDistress, after: number): string {
  const f = c.fields;
  const cols = [c.order, f.key, f.parcel, f.address, f.zip, f.date, f.amount, f.status, ...(c.keep ?? [])].flat().filter((k): k is string => !!k && (!PERSON_COLUMN.test(k) || k === c.order));
  const p = new URLSearchParams({
    where: c.byOffset ? c.where || "1=1" : `${c.where ? `(${c.where}) AND ` : ""}${c.order} > ${after}`, ...(c.byOffset ? { resultOffset: String(after) } : {}),
    outFields: [...new Set(cols)].join(","), returnGeometry: "false", orderByFields: c.order, resultRecordCount: String(c.page), f: "json",
  });
  return `${c.layer}/query?${p}`;
}

/** The columns a source is asked for: the ones its entry names, never one whose name says it holds a person. */
export function distressColumns(c: DistressColumns): string[] {
  const f = c.fields;
  return [...new Set([f.key, f.parcel, f.address, f.zip, f.date, f.amount, f.status, ...(c.keep ?? [])].flat().filter((k): k is string => !!k && !PERSON_COLUMN.test(k)))];
}

/** One row of a distress source, or null when it has no id of its own. */
export function arcDistressRecord(c: DistressColumns, a: Attrs): DistressRecord | null {
  const f = c.fields;
  const get = (k?: string) => (k ? text(a[k]) : "");
  const keyParts = [f.key].flat().map(get);
  if (keyParts.some((k) => !k)) return null;
  const parcel = get(f.parcel);
  const zip = get(f.zip).match(/^\d{5}/)?.[0] ?? null;
  const data: Record<string, unknown> = {};
  for (const k of c.keep ?? []) {
    if (PERSON_COLUMN.test(k)) continue;
    const v = a[k];
    if (v != null && text(v) !== "") data[k] = typeof v === "string" ? text(v) : v;
  }
  return {
    kind: c.kind, recordKey: keyParts.join("|"),
    parcelId: parcel ? (c.parcelRule ? c.parcelRule(parcel) : parcel) : null,
    address: [f.address ?? []].flat().map(get).filter(Boolean).join(" ") || null,
    zip: zip === "00000" ? null : zip,
    eventDate: distressDate(f.date ? a[f.date] : null), amount: distressAmount(f.amount ? a[f.amount] : null),
    status: (c.statusWords?.[get(f.status)] ?? get(f.status)) || null, data,
  };
}

/** The records on a page. A case repeated on the page is kept once (the last row), so one case is one record. */
export function arcDistressRecords(c: DistressColumns, rows: Attrs[]): DistressRecord[] {
  const seen = new Map<string, DistressRecord>();
  for (const a of rows) {
    const r = arcDistressRecord(c, a);
    if (r) seen.set(r.recordKey, r);
  }
  return [...seen.values()];
}
