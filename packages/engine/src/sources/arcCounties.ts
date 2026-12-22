import { marketLeads } from "../marketLeads";
import type { LandParcel } from "../land";
import { ARC_COUNTY_LIST } from "./arcCountyList";

/**
 * County and state parcel layers as settings, not code. Each entry names a public ArcGIS layer and which of its columns
 * hold the parcel id, address, ZIP, owner, mailing address and so on; one reader turns any of them into leads.
 *
 * Only houses that qualify as Scout leads today are kept (`marketLeads`, the same rule Scout applies when it reads the
 * table), so a statewide layer of millions of parcels costs the database only the part Scout can use.
 * County values are context, never an ARV. An entry goes in only after its columns were read from the live layer.
 */
export interface ArcCounty {
  /** Market key: two-letter state, dash, place. "oh-montgomery", "wi-statewide". */
  id: string;
  state: string;
  label: string;
  /** Layer URL without /query, ending in the layer number. */
  layer: string;
  /** The layer's maxRecordCount. */
  page: number;
  /** Server-side filter; use it for residential so other parcels are never sent. */
  where?: string;
  /** The layer's numeric object id column. Pages ask for ids above the last one read: big layers fail on deep offsets. */
  order: string;
  fields: {
    id: string;
    /** Site address: one column, or parts joined with a space. */
    address: string | string[];
    /** Site ZIP column; when the layer has none, the ZIP is read off the end of the address. */
    zip?: string;
    /** Owner name columns; leave out when the county doesn't publish names. */
    owner?: string[];
    /** Owner's mailing address, street first, then city / state / ZIP, in order. */
    mail: string[];
    /** Mailing state column; when there is none it is read from "CITY ST 12345" at the end of the mailing address. */
    mailState?: string;
    sqft?: string;
    yearBuilt?: string;
    value?: string;
    saleDate?: string;
    salePrice?: string;
    use?: string;
  };
  /** Residential test for layers that can't be filtered in `where`: a column and a pattern (case-insensitive). */
  residential?: { field: string; match: string };
  /** What the source says about use, and the day its columns were read live. */
  terms: string;
  checked: string;
}

export const NO_OWNER_NAME = "Owner name not published by the county";

type Attrs = Record<string, unknown>;
const text = (v: unknown) => String(v ?? "").replace(/\s+/g, " ").trim();
const num = (v: unknown) => { const n = Number(v); return Number.isFinite(n) && n > 0 ? n : null; };

/** The state in "CITY ST 12345", "CITY, ST, 12345-6789" at the end of a mailing address. */
export function stateOfMailing(mailing: string): string | null {
  return text(mailing).toUpperCase().match(/\b([A-Z]{2})[ ,]+\d{5}(?:-?\d{4})?$/)?.[1] ?? null;
}

/** A date column as YYYY-MM-DD: epoch milliseconds, "20190530", or a normal date. Anything else, or a placeholder year, is null. */
export function dayOf(v: unknown, today = new Date()): string | null {
  if (v == null || v === "") return null;
  const s = text(v);
  const ymd = s.match(/^((?:19|20)\d\d)(\d\d)(\d\d)$/);
  const t = ymd ? Date.parse(`${ymd[1]}-${ymd[2]}-${ymd[3]}`) : typeof v === "number" ? v : Date.parse(s);
  if (!Number.isFinite(t)) return null;
  const d = new Date(t);
  // 1900-01-01 and 1970-01-01 stand for "unknown" in many county files; a future date is a typo
  if (d.getUTCFullYear() <= 1900 || t === 0 || d > today) return null;
  return d.toISOString().slice(0, 10);
}

export function arcCountyPageUrl(c: ArcCounty, afterId: number): string {
  const f = c.fields;
  const cols = [c.order, f.id, f.address, f.zip, f.owner, f.mail, f.mailState, f.sqft, f.yearBuilt, f.value, f.saleDate, f.salePrice, f.use, c.residential?.field].flat().filter(Boolean) as string[];
  const p = new URLSearchParams({
    where: `${c.where ? `(${c.where}) AND ` : ""}${c.order} > ${afterId}`, outFields: [...new Set(cols)].join(","), returnGeometry: "false",
    orderByFields: c.order, resultRecordCount: String(c.page), f: "json",
  });
  return `${c.layer}/query?${p}`;
}

/** One row of a configured layer, or null when it has no id, address, ZIP or isn't a house. */
export function arcCountyParcel(c: ArcCounty, a: Attrs): LandParcel | null {
  const f = c.fields;
  const get = (k?: string) => (k ? text(a[k]) : "");
  if (c.residential && !new RegExp(c.residential.match, "i").test(get(c.residential.field))) return null;
  const id = get(f.id);
  const address = [f.address].flat().map(get).filter(Boolean).join(" ");
  const zip = (f.zip ? get(f.zip) : address).match(f.zip ? /^\d{5}/ : /\b\d{5}(?=(?:-\d{4})?$)/)?.[0] ?? "";
  if (!id || !address || !zip || zip === "00000") return null;
  const names = [...new Set((f.owner ?? []).map(get).filter(Boolean))].join(" & ");
  if (f.owner && !names) return null;
  const mailing = f.mail.map(get).filter(Boolean).join(", ");
  const st = get(f.mailState).toUpperCase();
  const sqft = num(a[f.sqft ?? ""]);
  return {
    parcelId: id, address, zip, owner: names || NO_OWNER_NAME, careOf: null, mailing: mailing || null,
    ownerState: /^[A-Z]{2}$/.test(st) ? st : stateOfMailing(mailing),
    propertyClass: "RESIDENTIAL", use: get(f.use) || null, zoning: null, improved: sqft != null || !!num(a[f.yearBuilt ?? ""]), acres: 0,
    assessed: num(a[f.value ?? ""]) ?? 0, landValue: 0, taxable: true,
    lastSaleDate: f.saleDate ? dayOf(a[f.saleDate]) : null, lastSalePrice: num(a[f.salePrice ?? ""]),
    floodZone: null, historicDistrict: null, nez: null, relatedParcelId: null, lat: null, lng: null,
    market: c.id, marketState: c.state, yearBuilt: num(a[f.yearBuilt ?? ""]),
  };
}

/** Different owners sharing one mailing address on a page before it reads as a bill-paying company, not a landlord. */
const SHARED_ADDRESS_OWNERS = 20;

/**
 * Mailing addresses that belong to a mortgage or tax service, not to owners: one address, many unrelated owners. Some
 * counties print where the tax bill goes, and those homes would all look out of state. Where a county publishes no
 * names, the same address on 20+ houses of one page counts.
 */
export function serviceAddresses(parcels: { owner: string; mailing: string | null; parcelId: string }[]): Set<string> {
  const who = new Map<string, Set<string>>();
  for (const p of parcels) {
    if (!p.mailing) continue;
    const s = who.get(p.mailing) ?? new Set();
    s.add(p.owner === NO_OWNER_NAME ? p.parcelId : p.owner);
    who.set(p.mailing, s);
  }
  return new Set([...who].filter(([, s]) => s.size >= SHARED_ADDRESS_OWNERS).map(([m]) => m));
}

/** The Scout leads on one page: each parcel once, only the ones that qualify today. */
export function arcCountyLeads(c: ArcCounty, rows: Attrs[], today = new Date()): LandParcel[] {
  const all = new Map<string, LandParcel>();
  for (const a of rows) {
    const p = arcCountyParcel(c, a);
    if (p && !all.has(p.parcelId)) all.set(p.parcelId, p);
  }
  const service = serviceAddresses([...all.values()]);
  const keep = marketLeads([...all.values()].filter((p) => !service.has(p.mailing ?? "")).map((p) => ({ ...p, marketState: p.marketState ?? null, lastSaleDate: p.lastSaleDate })), today);
  return keep.map((l) => all.get(l.parcel_id)!);
}

export const ARC_COUNTIES: ArcCounty[] = ARC_COUNTY_LIST;
