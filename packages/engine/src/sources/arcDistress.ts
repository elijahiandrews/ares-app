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
  terms: string;
  /** The day the columns and terms were read from the layer's own page. */
  checked: string;
}

/** Settings for every distress layer read here. Empty until a layer's columns have been read from its own page. */
export const ARC_DISTRESS_LIST: ArcDistress[] = [];

type Attrs = Record<string, unknown>;

/** A column whose name says it holds a person's name or where their mail goes. Such a column is never saved. */
export const PERSON_COLUMN = /owner|taxpayer|tax_payer|payer|defendant|plaintiff|violator|respondent|grantee|grantor|occupant|tenant|contact|mail|(^|_)name$|name\d*$/i;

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
