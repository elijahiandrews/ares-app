import { mailsToHouse, marketLeads, NO_OWNER_NAME } from "../marketLeads";
import type { LandParcel } from "../land";
import type { Sale } from "../types";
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
  /**
   * Added to `where` for the lead pages only, never for the sales pass: a county loaded from its own roll is skipped
   * here so its houses aren't leads twice, while its sales still come from this layer.
   */
  leadsWhere?: string;
  /** The layer's numeric object id column. Pages ask for ids above the last one read: big layers fail on deep offsets. */
  order: string;
  /** The server can't filter on its object id: page by position instead, sorted by `order` (any unique column). Only for layers whose deep offsets were tested. */
  byOffset?: boolean;
  /** An older server that refuses a page size ("Pagination is not supported"): leave it out and take the layer's own maximum. */
  noCount?: boolean;
  fields: {
    id: string;
    /** A layer of several counties whose parcel numbers can repeat: the county column, put in front of the parcel id. */
    idScope?: string;
    /** Site address: one column, or parts joined with a space. */
    address: string | string[];
    /** Site ZIP column; when the layer has none, the ZIP is read off the end of the address. */
    zip?: string;
    /** Owner name columns; leave out when the county doesn't publish names. Two owners are joined with "&". */
    owner?: string[];
    /** The owner columns are parts of one name (first, last): join them with a space. */
    ownerParts?: boolean;
    /** Owner's mailing address, street first, then city / state / ZIP, in order. */
    mail: string[];
    /** Mailing state column; when there is none it is read from "CITY ST 12345" at the end of the mailing address. */
    mailState?: string;
    /**
     * The one-line mailing address names a state only as "CITY, ST, 12345" and leaves city and state out for local owners
     * ("100 MAIN ST, 12345"): read the state only from ", ST, 12345", or a street suffix (ST, RD, DR) reads as a state.
     */
    mailStateCommas?: boolean;
    sqft?: string;
    yearBuilt?: string;
    value?: string;
    saleDate?: string;
    /** The sale date is text YYMMDD ("941008"); without this only full dates are read. */
    saleDateYYMMDD?: boolean;
    /** The sale date is text MMDDYYYY ("08121971"). */
    saleDateMDY?: boolean;
    salePrice?: string;
    /** The sale before the last one, when the layer carries it: a second sale row, so a resale after a rehab can be seen. */
    priorSaleDate?: string;
    priorSalePrice?: string;
    use?: string;
  };
  /**
   * Where each house is, asked for with its sales so comps can be picked by distance: "point" when the layer's
   * features are points, "centroid" when they are polygons on a server that returns centroids. Set only after the
   * live layer was seen to answer; without it sales load with a ZIP and no location.
   */
  location?: "point" | "centroid";
  /** Residential test for layers that can't be filtered in `where`: a column and a pattern (case-insensitive). */
  residential?: { field: string; match: string };
  /**
   * For layers with no site ZIP: read it from owner-occupied homes on the same street in the same town, whose mailing
   * ZIP is the house's own. Names the street, town and mailing ZIP columns (the ZIP may end a "CITY ST 12345" line). A street with no clear answer is skipped.
   */
  zipFromStreet?: {
    street: string[]; town: string; mailZip: string;
    /** The street column is the whole site address: drop its house number. */
    withNumber?: boolean;
  };
  /** `where` can't tell houses from other buildings here, so the property class stays blank. */
  mixed?: boolean;
  /** Rows with anything in this column asked to be hidden from public view: never stored. */
  optOut?: string;
  /** What the source says about use, and the day its columns were read live. */
  terms: string;
  checked: string;
}

/** Never put COUNTY, CITY or STATE in this: Scout reads those words as a government owner and skips the house. */
export { NO_OWNER_NAME };

type Attrs = Record<string, unknown>;
const text = (v: unknown) => String(v ?? "").replace(/\s+/g, " ").trim();
const num = (v: unknown) => { const n = Number(v); return Number.isFinite(n) && n > 0 ? n : null; };

const STATES: Record<string, string> = { ALABAMA: "AL", ALASKA: "AK", ARIZONA: "AZ", ARKANSAS: "AR", CALIFORNIA: "CA", COLORADO: "CO", CONNECTICUT: "CT", DELAWARE: "DE", "DISTRICT OF COLUMBIA": "DC", FLORIDA: "FL", GEORGIA: "GA", HAWAII: "HI", IDAHO: "ID", ILLINOIS: "IL", INDIANA: "IN", IOWA: "IA", KANSAS: "KS", KENTUCKY: "KY", LOUISIANA: "LA", MAINE: "ME", MARYLAND: "MD", MASSACHUSETTS: "MA", MICHIGAN: "MI", MINNESOTA: "MN", MISSISSIPPI: "MS", MISSOURI: "MO", MONTANA: "MT", NEBRASKA: "NE", NEVADA: "NV", "NEW HAMPSHIRE": "NH", "NEW JERSEY": "NJ", "NEW MEXICO": "NM", "NEW YORK": "NY", "NORTH CAROLINA": "NC", "NORTH DAKOTA": "ND", OHIO: "OH", OKLAHOMA: "OK", OREGON: "OR", PENNSYLVANIA: "PA", "RHODE ISLAND": "RI", "SOUTH CAROLINA": "SC", "SOUTH DAKOTA": "SD", TENNESSEE: "TN", TEXAS: "TX", UTAH: "UT", VERMONT: "VT", VIRGINIA: "VA", WASHINGTON: "WA", "WEST VIRGINIA": "WV", WISCONSIN: "WI", WYOMING: "WY" };

/** Mortgage tax services seen on county rolls (Columbus, Dec 21, 2026): where a bill is paid, never where an owner lives. */
const TAX_SERVICE = /\bPO BOX 9202\b.*\bCOPPELL\b|\b901 CORPORATE CENTER DR\b.*\bPOMONA\b|\b3001 HACKBERRY R(?:OA)?D\b.*\bIRVING\b/;

/** The state in "CITY ST 12345", "CITY, ST, 12345-6789" at the end of a mailing address. */
export function stateOfMailing(mailing: string): string | null {
  return text(mailing).toUpperCase().match(/\b([A-Z]{2})[ ,]+\d{5}(?:[- ]?\d{4})?$/)?.[1] ?? null;
}

const STATE_CODES = new Set([...Object.values(STATES), "PR", "VI", "GU"]);

/** The state in "STREET CITY, ST, 12345" or "STREET, CITY, ST, 12345": a comma on both sides of a real state code. */
export function stateAfterCity(mailing: string): string | null {
  const st = text(mailing).toUpperCase().match(/,\s*([A-Z]{2})\s*,\s*\d{5}(?:[- ]?\d{4})?$/)?.[1];
  return st && STATE_CODES.has(st) ? st : null;
}

/** A date column as YYYY-MM-DD: epoch milliseconds, "20190530", or a normal date with a four-digit year. Anything else, or a placeholder year, is null. */
export function dayOf(v: unknown, today = new Date()): string | null {
  if (v == null || v === "") return null;
  const s = text(v);
  const ymd = s.match(/^((?:19|20)\d\d)(\d\d)(\d\d)$/);
  // text with no four-digit year ("MAY-19") is not a date: Date.parse would guess one
  if (!ymd && typeof v !== "number" && !/(?:19|20)\d\d/.test(s)) return null;
  const t = ymd ? Date.parse(`${ymd[1]}-${ymd[2]}-${ymd[3]}`) : typeof v === "number" ? v : Date.parse(s);
  if (!Number.isFinite(t)) return null;
  const d = new Date(t);
  // 1900-01-01 and 1970-01-01 stand for "unknown" in many county files; a future date is a typo
  if (d.getUTCFullYear() <= 1900 || t === 0 || d > today) return null;
  return d.toISOString().slice(0, 10);
}

/** "941008" as 1994-10-08. */
export function yymmdd(v: unknown, today = new Date()): string | null {
  const m = text(v).padStart(6, "0").match(/^(\d\d)(\d\d)(\d\d)$/);
  if (!m || m[2] === "00" || m[3] === "00") return null;
  return dayOf(`${Number(m[1]) > today.getUTCFullYear() % 100 ? 19 : 20}${m[1]}${m[2]}${m[3]}`, today);
}

/** "08121971" as 1971-08-12; "00000000" and anything else that isn't a real day is null. */
export function mmddyyyy(v: unknown, today = new Date()): string | null {
  const m = text(v).match(/^(\d\d)(\d\d)((?:19|20)\d\d)$/);
  if (!m || Number(m[1]) < 1 || Number(m[1]) > 12 || Number(m[2]) < 1 || Number(m[2]) > 31) return null;
  const iso = dayOf(`${m[3]}${m[1]}${m[2]}`, today);
  // Date.parse rolls 02-31 over into March: keep only a day that reads back the same
  return iso && iso.slice(5) === `${m[1]}-${m[2]}` ? iso : null;
}

/** A sale date column the way the settings say it is written. */
const saleDayOf = (f: ArcCounty["fields"], v: unknown, today = new Date()) => (f.saleDateYYMMDD ? yymmdd(v, today) : f.saleDateMDY ? mmddyyyy(v, today) : dayOf(v, today));

/** A page of a layer. `forSales` also asks for the prior sale and each house's location, where the settings have them. */
export function arcCountyPageUrl(c: ArcCounty, afterId: number, forSales = false): string {
  const f = c.fields;
  const filter = [c.where, forSales ? undefined : c.leadsWhere].filter(Boolean).map((w) => `(${w})`).join(" AND ");
  const where: Record<string, string> = forSales && c.location ? (c.location === "point" ? { returnGeometry: "true", outSR: "4326" } : { returnGeometry: "false", returnCentroid: "true", outSR: "4326" }) : { returnGeometry: "false" };
  const cols = [c.order, f.id, f.idScope, f.address, f.zip, f.owner, f.mail, f.mailState, f.sqft, f.yearBuilt, f.value, f.saleDate, f.salePrice, ...(forSales ? [f.priorSaleDate, f.priorSalePrice] : []), f.use, c.residential?.field, c.optOut, c.zipFromStreet?.street, c.zipFromStreet?.town, c.zipFromStreet?.mailZip].flat().filter(Boolean) as string[];
  const p = new URLSearchParams({
    where: c.byOffset ? (c.leadsWhere && !forSales ? filter : c.where || "1=1") : `${filter ? `${filter} AND ` : ""}${c.order} > ${afterId}`, ...(c.byOffset ? { resultOffset: String(afterId) } : {}), outFields: [...new Set(cols)].join(","), ...where,
    orderByFields: c.order, ...(c.noCount ? {} : { resultRecordCount: String(c.page) }), f: "json",
  });
  return `${c.layer}/query?${p}`;
}

/** One row of a configured layer, or null when it has no id, address, ZIP or isn't a house. */
export function arcCountyParcel(c: ArcCounty, a: Attrs, streetZips?: Map<string, string>): LandParcel | null {
  const f = c.fields;
  const get = (k?: string) => (k ? text(a[k]) : "");
  if (c.residential && !new RegExp(c.residential.match, "i").test(get(c.residential.field))) return null;
  if (get(c.optOut)) return null;
  const id = get(f.id) && [get(f.idScope), get(f.id)].filter(Boolean).join("|");
  // "01132 W LEDGESTONE ST": a zero-padded house number is not how the house is addressed
  const address = [f.address].flat().map(get).filter(Boolean).join(" ").replace(/^0+(?=[1-9]\d*\s)/, "");
  const zip = (f.zip ? get(f.zip) : address).match(f.zip ? /^\d{5}/ : /\b\d{5}(?=(?:-\d{4})?$)/)?.[0] ?? streetZips?.get(streetKey(c, a)) ?? "";
  if (!id || !address || !zip || zip === "00000") return null;
  const names = [...new Set((f.owner ?? []).map(get).filter(Boolean))].join(f.ownerParts ? " " : " & ");
  if (f.owner && !names) return null;
  const mailing = f.mail.map(get).filter(Boolean).join(", ");
  const st = get(f.mailState).toUpperCase();
  const sqft = num(a[f.sqft ?? ""]);
  return {
    parcelId: id, address, zip, owner: names || NO_OWNER_NAME, careOf: null, mailing: mailing || null,
    ownerState: /^[A-Z]{2}$/.test(st) ? st : STATES[st] ?? (f.mailStateCommas ? stateAfterCity(mailing) : stateOfMailing(mailing)),
    // a layer with no land-use column can't say the parcel is a house, so its class stays blank
    propertyClass: !c.mixed && (c.where || c.residential) ? "RESIDENTIAL" : "", use: get(f.use) || null, zoning: null, improved: sqft != null || !!num(a[f.yearBuilt ?? ""]), acres: 0,
    assessed: num(a[f.value ?? ""]) ?? 0, landValue: 0, taxable: true,
    lastSaleDate: f.saleDate ? saleDayOf(f, a[f.saleDate]) : null, lastSalePrice: num(a[f.salePrice ?? ""]),
    floodZone: null, historicDistrict: null, nez: null, relatedParcelId: null, lat: null, lng: null,
    market: c.id, marketState: c.state, yearBuilt: num(a[f.yearBuilt ?? ""]), ...(f.sqft ? { livingSqft: sqft ?? 0 } : {}),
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

/** Street and town, or "" when either is missing. */
const streetKey = (c: ArcCounty, a: Attrs) => {
  const z = c.zipFromStreet;
  if (!z) return "";
  let street = z.street.map((k) => text(a[k]).toUpperCase()).filter(Boolean).join(" ");
  if (z.withNumber) street = street.replace(/^\d+[A-Z]?(?:-\d+)?\s+/, "");
  const town = text(a[z.town]).toUpperCase();
  return street && town ? `${street}|${town}` : "";
};

/** Street and town to ZIP, from the owner-occupied homes on a page. At least 9 in 10 of a street's homes must agree. */
export function streetZipsOf(c: ArcCounty, rows: Attrs[]): Map<string, string> {
  const out = new Map<string, string>();
  if (!c.zipFromStreet) return out;
  const seen = new Map<string, Map<string, number>>();
  for (const a of rows) {
    const zip = text(a[c.zipFromStreet.mailZip]).match(/^\d{5}|\b\d{5}(?=(?:[- ]?\d{4})?$)/)?.[0];
    const mail = text(a[c.fields.mail[0]]);
    const site = [c.fields.address].flat().map((k) => text(a[k])).filter(Boolean).join(" ");
    if (!zip || !/^\d/.test(mail) || !/^\d/.test(site) || !mailsToHouse(mail, site)) continue;
    const k = streetKey(c, a);
    if (!k) continue;
    const m = seen.get(k) ?? new Map<string, number>();
    m.set(zip, (m.get(zip) ?? 0) + 1);
    seen.set(k, m);
  }
  for (const [k, m] of seen) {
    const [zip, n] = [...m].sort((x, y) => y[1] - x[1])[0];
    if (n / [...m.values()].reduce((x, y) => x + y, 0) >= 0.9) out.set(k, zip);
  }
  return out;
}

/** The Scout leads on one page: each parcel once, only the ones that qualify today. */
export function arcCountyLeads(c: ArcCounty, rows: Attrs[], today = new Date()): LandParcel[] {
  const all = new Map<string, LandParcel>();
  const zips = streetZipsOf(c, rows);
  for (const a of rows) {
    const p = arcCountyParcel(c, a, zips);
    if (p && !all.has(p.parcelId)) all.set(p.parcelId, p);
  }
  const service = serviceAddresses([...all.values()]);
  const keep = marketLeads([...all.values()].filter((p) => !service.has(p.mailing ?? "") && !TAX_SERVICE.test((p.mailing ?? "").toUpperCase())).map((p) => ({ ...p, marketState: p.marketState ?? null, lastSaleDate: p.lastSaleDate })), today);
  return keep.map((l) => all.get(l.parcel_id)!);
}

export type ArcPoint = { lat: number; lng: number };

/**
 * A feature's location in degrees: its point, or the centroid the server worked out for its polygon. Anything that
 * isn't inside the United States (a 0,0 placeholder, projected feet or metres) is no location.
 */
export function arcPoint(feature: { geometry?: { x?: unknown; y?: unknown } | null; centroid?: { x?: unknown; y?: unknown } | null } | null | undefined): ArcPoint | null {
  const g = feature?.centroid ?? feature?.geometry;
  const lng = typeof g?.x === "number" ? g.x : NaN, lat = typeof g?.y === "number" ? g.y : NaN;
  return lat >= 17 && lat <= 72 && lng >= -180 && lng <= -64 ? { lat, lng } : null;
}

/** A price column that may be text: "250000", "$250,000.00". */
const money = (v: unknown) => num(typeof v === "string" ? v.replace(/[$,\s]/g, "") : v);

/** Below this a recorded price is a gift, a family transfer or a fee, not a sale. */
const MIN_SALE_PRICE = 10_000;

/**
 * The recorded house sales on one page since a date: each house's last sale, and the one before it where the layer has
 * it, when the layer gives a date and a price. These layers carry no "valid sale" code and the current owner isn't proof
 * of the buyer, so no party is named. The same price on the same day in the same ZIP for 2+ houses on a page reads as one
 * bundled deed: marked not arm's length. `points` are the rows' locations, in the same order (`arcPoint`).
 */
export function arcCountySales(c: ArcCounty, rows: Attrs[], sinceIso: string, today = new Date(), points: (ArcPoint | null)[] = []): Sale[] {
  if (!c.fields.saleDate || !c.fields.salePrice) return [];
  const zips = streetZipsOf(c, rows);
  const seen = new Set<string>();
  const out: Sale[] = [];
  const until = today.toISOString().slice(0, 10);
  const f = c.fields;
  rows.forEach((a, i) => {
    const p = arcCountyParcel(c, a, zips);
    if (!p || seen.has(p.parcelId)) return;
    const at = points[i] ?? null;
    const prior = f.priorSaleDate && f.priorSalePrice ? { date: saleDayOf(f, a[f.priorSaleDate], today), price: money(a[f.priorSalePrice]) } : null;
    const last = { date: p.lastSaleDate, price: p.lastSalePrice };
    let any = false;
    for (const s of [last, prior]) {
      // the prior sale must be a different, earlier sale; a repeat of the last one adds nothing
      if (!s || !s.date || !s.price || s.date < sinceIso || s.date > until || s.price < MIN_SALE_PRICE) continue;
      if (s === prior && (!last.date || s.date >= last.date)) continue;
      any = true;
      out.push({
        address: p.address, zip: p.zip, saleDate: s.date, price: s.price, sqft: num(a[f.sqft ?? ""]), buyer: "", seller: "",
        armsLength: true, condition: "unknown", parcelId: p.parcelId, facts: { yearBuilt: p.yearBuilt ?? null }, lat: at?.lat ?? null, lng: at?.lng ?? null,
      });
    }
    if (any) seen.add(p.parcelId);
  });
  const deed = (s: Sale) => `${s.saleDate}|${Math.round(s.price)}|${s.zip}`;
  const n = new Map<string, number>();
  for (const s of out) n.set(deed(s), (n.get(deed(s)) ?? 0) + 1);
  return out.map((s) => (n.get(deed(s))! > 1 ? { ...s, armsLength: false } : s));
}

export const ARC_COUNTIES: ArcCounty[] = ARC_COUNTY_LIST;
