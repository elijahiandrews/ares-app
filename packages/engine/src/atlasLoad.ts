// Loaders for the free county sources Atlas mapped (project doc "National Coverage"): one registry, one resumable
// `markets` action (`atlas_refresh`), so each new county is an entry here instead of new function code.
// Parcels/owners go to `market_parcels` (leads, owners, owner-occupancy; county values are context, never an ARV);
// deed sales without house sizes go to `market_deals` (Buyer Engine and "last sold for", not comps); a parcel layer's own
// last-sale columns go to `market_sales` (`ARC_SALES`), where the nightly sales analysis reads them.
// Nothing here is shown to customers: every market stays off until Elijah switches it on.
import { FULTON_PAGES, fultonPageUrl, fultonSales } from "./sources/fulton";
import type { LandParcel } from "./land";
import type { Sale } from "./types";
import { nextOffset } from "./sources/georgia";
import { michiganParcels, oaklandPageUrl, ottawaPageUrl, MICHIGAN_PAGE } from "./sources/michigan";
import { countyKey, mydecHomeSales, mydecOtherHomeSales, mydecOthersPageUrl, mydecPageUrl, nextSodaOffset, ILLINOIS_PAGE, type MyDecSale } from "./sources/illinois";
import { franklinParcelPageUrl, franklinParcels, starkFeaturesToSales, starkSalesPageUrl, OHIO_PAGE } from "./sources/ohio";
import { ARC_COUNTIES, arcCountyLeads, arcCountyPageUrl, arcCountySales, arcPoint, type ArcCounty } from "./sources/arcCounties";
import { floridaHomeSales, floridaSalesPageUrl } from "./sources/florida";
import { NJ_SR1A, njHomeSales, njSalesPage, type NjPage } from "./sources/newJersey";
import { NYC_PAGE, NYC_ROLLING, NYC_YEARLY, nycHomeSales, nycPageUrl, nycWhole, type NycRow } from "./sources/newYorkCity";
import { INDIANA_SDF, indianaHomeSales, indianaPage, type IndianaPage } from "./sources/indiana";
import { SUMMIT_PAGE, summitPage, type SummitPage } from "./sources/summit";
import { FRANKLIN_FILES, franklinPage, type FranklinPage } from "./sources/franklin";
import { ALLEGHENY_PAGE, alleghenyHomeSales, alleghenyPageUrl, alleghenyRows, alleghenyWhole } from "./sources/allegheny";
import { CITY_HOMES, type CityHomes, type CityPage } from "./sources/cityHomes";
import { autoMarketById } from "./autoValues";
import { ARC_DISTRESS_LIST, arcDistressPageUrl, arcDistressRecords, type ArcDistress, type DistressRecord } from "./sources/arcDistress";
import { CKAN_DISTRESS_LIST, ckanDistressPageUrl, type CkanDistress } from "./sources/ckanDistress";
import { SODA_DISTRESS_LIST, sodaDistressPageUrl, type SodaDistress } from "./sources/sodaDistress";
import { toMarketRows } from "./markets";
import { montgomeryPageUrl, montgomeryParcels, nextCartoOffset, phillyOpaPageUrl, phillyParcels, PA_PAGE } from "./sources/pennsylvania";

import { zipFitsState } from "./coverage";

type ArcPage = { features?: { attributes: Record<string, any>; geometry?: { x?: number; y?: number } | null; centroid?: { x?: number; y?: number } | null }[]; exceededTransferLimit?: boolean };

export interface AtlasLoadSource {
  /** Market key in the shared tables, e.g. "mi-oakland" or "il-mydec-boone". */
  id: string;
  state: string;
  table: "market_parcels" | "market_deals" | "market_sales" | "market_distress";
  /** Where the rows come from, shown in the data catalog. */
  label: string;
  /** Days to rest after a complete pass. */
  restDays: number;
  /** Months of sales to read (sales sources only). */
  months?: number;
  pageUrl(offset: number, sinceIso: string): string;
  /** For a source that isn't a page of JSON at `pageUrl` (a zipped file, say): reads the page itself. */
  getPage?(offset: number, at: Date): Promise<unknown>;
  /** A page is heavy, or the source asks for time between requests: read one per run, in a run that worked on nothing
   * else, so it stays inside the function's compute limit. */
  onePagePerRun?: boolean;
  /** The same, but light enough for a few pages: this many a run, in a run of its own. */
  pagesPerRun?: number;
  /** Rows the source returned on a page (for paging) and the table rows to save. */
  read(page: unknown, asOf: string): { returned: number; exceeded?: boolean; last?: number; rows: Record<string, unknown>[] };
  /** Next offset, or null when done. Sources that page by record id get the page's last id and return it as the offset. */
  next(offset: number, returned: number, exceeded?: boolean, last?: number): number | null;
}

const now = () => new Date().toISOString();

/** A parcel lead as a `market_parcels` row. */
export function parcelRow(market: string, p: LandParcel, asOf: string): Record<string, unknown> {
  return {
    market, parcel_id: p.parcelId, value: Math.round((p as { marketValue?: number }).marketValue ?? p.assessed ?? 0), owner: p.owner || null,
    zip: p.zip || null, use_kind: p.propertyClass, year_built: (p as { yearBuilt?: number | null }).yearBuilt ?? null,
    data: p, source_as_of: asOf, updated_at: now(),
  };
}

/** A deed sale as a `market_deals` row; one row per deed (document number when the source has one). */
export function saleDealRow(market: string, s: Sale, key: string, source: string, asOf: string): Record<string, unknown> {
  return {
    market, deal_key: key, sale_date: s.saleDate, price: Math.round(s.price), buyer: s.buyer || "", zip: s.zip || null,
    data: { ...s, source }, source_as_of: asOf, updated_at: now(),
  };
}

/**
 * A distress record as a `market_distress` row (Beacon; project doc "Distress Sources"). One row per
 * (market, kind, record_key). Amounts and dates stay as the source states them; a missing one is null.
 * No names of people: a record joins to its house by (market, parcel_id).
 */
export function distressRow(market: string, source: string, r: DistressRecord, asOf: string): Record<string, unknown> {
  return {
    market, kind: r.kind, record_key: r.recordKey, parcel_id: r.parcelId, address: r.address, zip: r.zip,
    event_date: r.eventDate, amount: r.amount, status: r.status, source, data: r.data, source_as_of: asOf, updated_at: now(),
  };
}

const arcNext = (asked: number) => (offset: number, returned: number, exceeded?: boolean) => nextOffset(offset, returned, exceeded ?? false, asked);

function arcParcels(id: string, state: string, label: string, url: (o: number) => string, asked: number, map: (f: ArcPage["features"] & object) => LandParcel[]): AtlasLoadSource {
  return {
    id, state, table: "market_parcels", label, restDays: 30,
    pageUrl: (o) => url(o),
    read(page, asOf) {
      const p = page as ArcPage;
      const feats = p.features ?? [];
      return { returned: feats.length, exceeded: p.exceededTransferLimit, rows: map(feats).map((x) => parcelRow(id, x, asOf)) };
    },
    next: arcNext(asked),
  };
}

/** MyDec counties loaded for buyers and "last sold for" (Cook loads through its own sales feed). Boone first: home market. */
export const MYDEC_COUNTIES = ["Boone", "Winnebago", "Lake", "DuPage", "Will", "Kane", "McHenry", "Kendall", "Madison", "St. Clair", "Sangamon", "Peoria", "Champaign"] as const;

const slug = (s: string) => s.toLowerCase().replace(/[^a-z]+/g, "-").replace(/^-|-$/g, "");

function mydecSource(county: string): AtlasLoadSource {
  const id = `il-mydec-${slug(county)}`;
  const label = `Illinois Department of Revenue MyDec (PTAX-203), ${county} County`;
  return {
    id, state: "IL", table: "market_deals", label, restDays: 7, months: 24,
    pageUrl: (o, since) => mydecPageUrl(county, since, o),
    read(page, asOf) {
      const rows = Array.isArray(page) ? (page as Record<string, any>[]) : [];
      const sales = mydecHomeSales(rows) as MyDecSale[];
      return { returned: rows.length, rows: sales.map((s) => saleDealRow(id, s, s.documentNumber || `${s.parcelId}|${s.saleDate}|${Math.round(s.price)}`, label, asOf)) };
    },
    next: (o, n) => nextSodaOffset(o, n, ILLINOIS_PAGE.mydec),
  };
}

/** Counties the statewide pass leaves out: Cook has its own sales feed, the rest load one by one above. */
const MYDEC_HELD: readonly string[] = ["Cook", ...MYDEC_COUNTIES];
const mydecOtherLabel = "Illinois Department of Revenue MyDec (PTAX-203), all other counties";

/**
 * Every other Illinois county in one pass, under one market, so no county name has to be guessed. A county moved into
 * MYDEC_COUNTIES later must have its rows here deleted first, or its sales count twice.
 */
const mydecOthers: AtlasLoadSource = {
  id: "il-mydec-other", state: "IL", table: "market_deals", label: mydecOtherLabel, restDays: 7, months: 24,
  pageUrl: (o, since) => mydecOthersPageUrl(MYDEC_HELD, since, o),
  read(page, asOf) {
    const rows = Array.isArray(page) ? (page as Record<string, any>[]) : [];
    return {
      returned: rows.length,
      // the county is part of the key: recorders number their own documents
      rows: mydecOtherHomeSales(rows, MYDEC_HELD).map((s) => saleDealRow(
        "il-mydec-other", { ...s, zip: s.zip && zipFitsState(s.zip, "IL") ? s.zip : "" } as Sale,
        `${countyKey(s.county)}|${s.documentNumber}`, mydecOtherLabel, asOf)),
    };
  },
  next: (o, n) => nextSodaOffset(o, n, ILLINOIS_PAGE.mydec),
};

const starkLabel = "Stark County Auditor sales (Canton, OH)";
const stark: AtlasLoadSource = {
  id: "oh-stark", state: "OH", table: "market_deals", label: starkLabel, restDays: 7, months: 24,
  pageUrl: (o, since) => starkSalesPageUrl(since, o),
  read(page, asOf) {
    const p = page as ArcPage;
    const feats = p.features ?? [];
    const sales = starkFeaturesToSales(feats as never);
    return { returned: feats.length, exceeded: p.exceededTransferLimit, rows: sales.map((s) => saleDealRow("oh-stark", s, `${s.parcelId}|${s.saleDate}|${Math.round(s.price)}`, starkLabel, asOf)) };
  },
  next: arcNext(OHIO_PAGE.stark),
};

const phillyOpa: AtlasLoadSource = {
  id: "pa-philadelphia", state: "PA", table: "market_parcels", label: "Philadelphia OPA properties (owners, mailing, homestead)", restDays: 30,
  pageUrl: (o) => phillyOpaPageUrl(o),
  read(page, asOf) {
    const rows = ((page as { rows?: Record<string, any>[] })?.rows) ?? [];
    return { returned: rows.length, rows: phillyParcels(rows).map((x) => parcelRow("pa-philadelphia", x, asOf)) };
  },
  next: (o, n) => nextCartoOffset(o, n, PA_PAGE.philly),
};

/** A layer described by settings (`sources/arcCounties.ts`): only the houses that qualify as Scout leads are saved. */
const arcCountySource = (c: ArcCounty): AtlasLoadSource => ({
  id: c.id, state: c.state, table: "market_parcels", label: c.label, restDays: 30,
  pageUrl: (o) => arcCountyPageUrl(c, o),
  read(page, asOf) {
    const p = page as ArcPage;
    const feats = p.features ?? [];
    const last = feats.reduce((m, f) => Math.max(m, Number(f.attributes[c.order]) || 0), 0);
    return { returned: feats.length, exceeded: p.exceededTransferLimit, last, rows: arcCountyLeads(c, feats.map((f) => f.attributes)).map((x) => parcelRow(c.id, x, asOf)) };
  },
  // an empty page ends it; an id that doesn't move forward would loop forever, so it ends it too
  next: (o, returned, _exceeded, last) => (c.byOffset ? (returned > 0 ? o + returned : null) : returned > 0 && last != null && last > o ? last : null),
});

/** Distress pages read in one loader run. One run read 100 pages of a tax sale on Dec 26 and was cut off for using too much processor time. */
const DISTRESS_PAGES = 20;

/** A distress layer described by settings (`sources/arcDistress.ts`): every record is saved, open or closed. */
export const arcDistressSource = (c: ArcDistress): AtlasLoadSource => ({
  id: c.id, state: c.state, table: "market_distress", label: c.label, restDays: c.restDays ?? 7, pagesPerRun: DISTRESS_PAGES,
  pageUrl: (o) => arcDistressPageUrl(c, o),
  read(page, asOf) {
    const p = page as ArcPage;
    const feats = p.features ?? [];
    const last = feats.reduce((m, f) => Math.max(m, Number(f.attributes[c.order]) || 0), 0);
    return { returned: feats.length, exceeded: p.exceededTransferLimit, last, rows: arcDistressRecords(c, feats.map((f) => f.attributes)).map((r) => distressRow(c.market, c.id, r, asOf)) };
  },
  next: (o, returned, _exceeded, last) => (c.byOffset ? (returned > 0 ? o + returned : null) : returned > 0 && last != null && last > o ? last : null),
});

/** A Socrata distress dataset described by settings (`sources/sodaDistress.ts`): every record is saved, whatever its status. */
export const sodaDistressSource = (c: SodaDistress): AtlasLoadSource => ({
  id: c.id, state: c.state, table: "market_distress", label: c.label, restDays: c.restDays ?? 7, pagesPerRun: DISTRESS_PAGES,
  pageUrl: (o) => sodaDistressPageUrl(c, o),
  read(page, asOf) {
    const rows = Array.isArray(page) ? (page as Record<string, unknown>[]) : [];
    return { returned: rows.length, rows: arcDistressRecords(c, rows).map((r) => distressRow(c.market, c.id, r, asOf)) };
  },
  // a short or empty page ends it
  next: (o, returned) => (returned >= c.page ? o + returned : null),
});

/** A CKAN DataStore distress table described by settings (`sources/ckanDistress.ts`): every record is saved, whatever its status. */
export const ckanDistressSource = (c: CkanDistress): AtlasLoadSource => ({
  id: c.id, state: c.state, table: "market_distress", label: c.label, restDays: c.restDays ?? 7, pagesPerRun: DISTRESS_PAGES,
  pageUrl: (o) => ckanDistressPageUrl(c, o),
  read(page, asOf) {
    const rows = (page as { result?: { records?: Record<string, unknown>[] } }).result?.records;
    if (!rows) throw new Error("no records in the answer");
    const last = rows.reduce((m, r) => Math.max(m, Number(r._id) || 0), 0);
    return { returned: rows.length, last, rows: arcDistressRecords(c, rows).map((r) => distressRow(c.market, c.id, r, asOf)) };
  },
  next: (o, returned, _exceeded, last) => (returned > 0 && last != null && last > o ? last : null),
});

/** The key columns of each table, beside `market` (comma-separated when there are two). */
export const LOAD_KEY = { market_parcels: "parcel_id", market_deals: "deal_key", market_sales: "sale_key", market_distress: "kind,record_key" } as const;

/** A row's key within its market: the table's key columns joined with "|", so a page never saves one row twice. */
export const loadKeyOf = (table: keyof typeof LOAD_KEY, row: Record<string, unknown>): string => LOAD_KEY[table].split(",").map((k) => String(row[k])).join("|");

/**
 * The same layers read a second time for their sales: every house with a recorded sale price in the last 24 months goes
 * to `market_sales`, not only the houses that are leads. Only layers whose filter keeps every house, whoever owns it:
 * Minnesota's leaves out owner-occupied homes, so its ZIP prices would be off. Cleveland is left out because its sales
 * already load through `markets.ts`, and St. Charles, MO because its server refuses us. New Jersey is left out because
 * the state's own sales files (`njSales`) carry far more of them, with sizes and a usable / non-usable code. St. Joseph,
 * IN is left out for the same reason: its sales are in the state's disclosure forms (`indianaSales`).
 */
export const ARC_SALES = [
  "md-statewide", "ma-statewide", "ct-statewide", "sc-greenville", "ok-tulsa", "nv-washoe", "nv-clark",
  "oh-clermont", "va-york", "tn-davidson", "co-statewide",
] as const;

const arcSalesSource = (c: ArcCounty): AtlasLoadSource => ({
  ...arcCountySource(c),
  id: `${c.id}-sales`, table: "market_sales", label: `${c.label}: recorded sales`, months: 24,
  pageUrl: (o) => arcCountyPageUrl(c, o, true),
  read(page, asOf) {
    const p = page as ArcPage;
    const feats = p.features ?? [];
    const last = feats.reduce((m, f) => Math.max(m, Number(f.attributes[c.order]) || 0), 0);
    const at = new Date(`${asOf}T12:00:00Z`);
    const sales = arcCountySales(c, feats.map((f) => f.attributes), sinceFor(24, at), at, feats.map(arcPoint));
    return { returned: feats.length, exceeded: p.exceededTransferLimit, last, rows: toMarketRows(c.id, sales).map((r) => ({ ...r, loaded_at: now() })) };
  },
});

/** Florida home sales under $2M (`sources/florida.ts`); $2M and up stays in `florida:*`. */
const floridaSales: AtlasLoadSource = {
  id: "fl-statewide-sales", state: "FL", table: "market_sales", label: "Florida Department of Revenue tax roll, statewide parcel layer: home sales under $2M", restDays: 30, months: 24,
  pageUrl: (o, since) => floridaSalesPageUrl(o, since),
  read(page, asOf) {
    const p = page as ArcPage;
    const feats = p.features ?? [];
    const last = feats.reduce((m, f) => Math.max(m, Number(f.attributes.OBJECTID) || 0), 0);
    const at = new Date(`${asOf}T12:00:00Z`);
    const sales = floridaHomeSales(feats.map((f) => f.attributes), sinceFor(24, at), at, feats.map(arcPoint));
    // a deed over several parcels is keyed by the deed, so its parcels on later pages land on the same row
    const rows = sales.flatMap((s) => toMarketRows("fl-statewide", [s]).map((r) => ({ ...r, ...(s.deedKey ? { sale_key: `${s.deedKey}|${s.saleDate}|${Math.round(s.price)}` } : {}), loaded_at: now() })));
    return { returned: feats.length, exceeded: p.exceededTransferLimit, last, rows };
  },
  next: (o, returned, _exceeded, last) => (returned > 0 && last != null && last > o ? last : null),
};

/**
 * New Jersey home sales from the state's SR1A files (`sources/newJersey.ts`). Same market and parcel ids as the parcel
 * layer, so a sale both have is one row. The files have no ZIP and no location: those columns aren't sent, so a row that
 * already has them keeps them, and a new one gets the table's own blanks.
 */
const njSales: AtlasLoadSource = {
  id: "nj-sr1a-sales", state: "NJ", table: "market_sales", label: "New Jersey Division of Taxation SR1A sales files: home sales", restDays: 30, months: 24, onePagePerRun: true,
  pageUrl: () => NJ_SR1A,
  getPage: (o, at) => njSalesPage(o, at),
  read(page, asOf) {
    const p = page as NjPage;
    const at = new Date(`${asOf}T12:00:00Z`);
    const rows = toMarketRows("nj-statewide", njHomeSales(p.lines, sinceFor(24, at), at)).map(({ zip: _z, lat: _a, lng: _g, ...r }) => ({ ...r, loaded_at: now() }));
    return { returned: p.returned, last: p.next ?? undefined, rows };
  },
  next: (o, _returned, _exceeded, last) => (last != null && last > o ? last : null),
};

/**
 * New York City home sales (`sources/newYorkCity.ts`): the yearly file, then the rolling twelve months, under one market.
 * A sale is keyed by its deed, so a month in both files, or a deed over several lots, is one row. The rolling file has no
 * location: those columns aren't sent, so a row the yearly file placed keeps its place. One page a run: a whole pass in
 * one run took 1.9 s of CPU (the limit is 2 s), and the city asks for a second between requests.
 */
const nycSales = (id: string, resource: string, label: string): AtlasLoadSource => ({
  id, state: "NY", table: "market_sales", label, restDays: 30, months: 24, onePagePerRun: true,
  pageUrl: (o, since) => nycPageUrl(resource, since, o),
  read(page, asOf) {
    const all = Array.isArray(page) ? (page as NycRow[]) : [];
    const whole = nycWhole(all);
    const at = new Date(`${asOf}T12:00:00Z`);
    const rows = nycHomeSales(whole, sinceFor(24, at), at).flatMap((s) => toMarketRows("ny-nyc", [s]).map(({ lat, lng, ...r }) => ({
      ...r, sale_key: s.deedKey, ...(resource === NYC_YEARLY ? { lat, lng } : {}), loaded_at: now(),
    })));
    return { returned: whole.length, exceeded: all.length >= NYC_PAGE, rows };
  },
  next: (o, returned, exceeded) => (exceeded && returned > 0 ? o + returned : null),
});

/** Fulton County, GA: the assessor's yearly reports, saved by a person and kept in this repo (`sources/fulton.ts`). */
const fultonSalesSource: AtlasLoadSource = {
  id: "ga-fulton-sales", state: "GA", table: "market_sales", label: "Fulton County Board of Assessors sales ratio reports: house sales", restDays: 30,
  pageUrl: (n) => fultonPageUrl(n),
  read(page) { const s = fultonSales(page); return { returned: s.length, rows: toMarketRows("ga-fulton", s).map((r) => ({ ...r, loaded_at: now() })) }; },
  next: (n) => (n + 1 < FULTON_PAGES ? n + 1 : null),
};
/**
 * Allegheny County, PA home sales (`sources/allegheny.ts`), keyed by deed. No buyer, seller or location in the files. One
 * page a run: the portal asks for ten seconds between requests.
 */
const alleghenySales: AtlasLoadSource = {
  id: "pa-allegheny-sales", state: "PA", table: "market_sales", label: "Allegheny County (Pittsburgh) property sale transactions, WPRDC: home sales", restDays: 30, months: 24, onePagePerRun: true,
  pageUrl: (o, since) => alleghenyPageUrl(since, o),
  read(page, asOf) {
    const all = alleghenyRows(page);
    const whole = alleghenyWhole(all);
    const at = new Date(`${asOf}T12:00:00Z`);
    const rows = alleghenyHomeSales(whole, sinceFor(24, at), at).flatMap((s) => toMarketRows("pa-allegheny", [s]).map((r) => ({ ...r, sale_key: s.deedKey, loaded_at: now() })));
    return { returned: whole.length, exceeded: all.length >= ALLEGHENY_PAGE, rows };
  },
  next: (o, returned, exceeded) => (exceeded && returned > 0 ? o + returned : null),
};

/**
 * Indiana home sales from the state's sales disclosure forms (`sources/indiana.ts`), keyed by the sale's first form. No
 * buyer, seller, size or location is read. One page a run: each one unpacks two large files.
 */
const indianaSales: AtlasLoadSource = {
  id: "in-sdf-sales", state: "IN", table: "market_sales", label: "Indiana sales disclosure forms, STATS Indiana and the Department of Local Government Finance: home sales", restDays: 30, months: 24, onePagePerRun: true,
  pageUrl: () => INDIANA_SDF,
  getPage: (o, at) => indianaPage(o, at),
  read(page, asOf) {
    const p = page as IndianaPage;
    const at = new Date(`${asOf}T12:00:00Z`);
    const rows = indianaHomeSales(p, sinceFor(24, at), at).flatMap((s) => toMarketRows("in-statewide", [s]).map((r) => ({ ...r, sale_key: s.saleKey, loaded_at: now() })));
    return { returned: p.returned, last: p.next ?? undefined, rows };
  },
  next: (o, _returned, _exceeded, last) => (last != null && last > o ? last : null),
};

/**
 * Summit County, OH (Akron) home sales (`sources/summit.ts`), keyed by the transfer's year and number. A page is a
 * calendar year, in a run of its own: each one unpacks both files. No size or location is read. Names are only ever saved as business or person.
 */
const summitSales: AtlasLoadSource = {
  id: "oh-summit-sales", state: "OH", table: "market_sales", label: "Summit County Fiscal Office (Akron, OH) sales and parcel files: home sales", restDays: 30, months: 24, onePagePerRun: true,
  pageUrl: () => SUMMIT_PAGE,
  getPage: (o, at) => summitPage(o, sinceFor(24, at), at),
  read(page) {
    const { sales, next } = page as SummitPage;
    return { returned: sales.length, last: next ?? undefined, rows: sales.flatMap((s) => toMarketRows("oh-summit", [s]).map((r) => ({ ...r, sale_key: s.saleKey, loaded_at: now() }))) };
  },
  next: (o, _returned, _exceeded, last) => (last != null && last > o ? last : null),
};

/**
 * Franklin County, OH (Columbus) home sales (`sources/franklin.ts`), keyed by the deed's year and number. A market of its
 * own: `oh-franklin` is the one houses are valued from, and the sales it holds are left out here. Its name doesn't start
 * with the state because the homepage counts every market that does as another county (`site_stats_compute`), and this one
 * is already counted. A page is one of the three sales files, in a run of its own. No name, size or location is saved.
 */
const franklinSales: AtlasLoadSource = {
  id: "franklin-oh-sales", state: "OH", table: "market_sales", label: "Franklin County Auditor (Columbus, OH) monthly appraisal files: home sales the valued list doesn't hold", restDays: 30, months: 24, onePagePerRun: true,
  pageUrl: () => FRANKLIN_FILES,
  getPage: (o, at) => franklinPage(o, sinceFor(24, at), at),
  read(page) {
    const { sales, next } = page as FranklinPage;
    return { returned: sales.length, last: next ?? undefined, rows: sales.flatMap((s) => toMarketRows("franklin-oh", [s]).map((r) => ({ ...r, sale_key: s.saleKey, loaded_at: now() }))) };
  },
  next: (o, _returned, _exceeded, last) => (last != null && last > o ? last : null),
};

/** Places read by `sources/cityHomes.ts`: a page of sales, joined to each house's size. A page takes several requests but little work. */
const citySales = (c: CityHomes, months = 24): AtlasLoadSource => ({
  id: `${c.id}-sales`, state: c.state, table: "market_sales", label: `${autoMarketById(c.id)?.source ?? c.id}: house sales with sizes`, restDays: 30, months, pagesPerRun: 6,
  pageUrl: () => c.id,
  getPage: (o, at) => c.page(o, sinceFor(months, at)),
  read(page) {
    const p = page as CityPage;
    const rows = p.sales.flatMap((s) => toMarketRows(c.id, [s]).map((r) => ({ ...r, ...(s.deedKey ? { sale_key: s.deedKey } : {}), loaded_at: now() })));
    return { returned: p.returned, last: p.next ?? undefined, rows };
  },
  next: (o, _returned, _exceeded, last) => (last != null && last > o ? last : null),
});

const LOADS: AtlasLoadSource[] = [
  // Guilford County, NC is out: its rows have no house numbers in the state file (Dec 22, 2026)
  // Oakland publishes no owner names; Scout reads where the owner's mail goes instead (`several_homes` in marketLeads.ts)
  arcParcels("mi-oakland", "MI", "OC Tax Parcels (Public)", (o) => oaklandPageUrl(o), MICHIGAN_PAGE.oakland, (f) => michiganParcels("oakland", f as never)),
  arcParcels("mi-ottawa", "MI", "Ottawa County Parcels (Public)", (o) => ottawaPageUrl(o), MICHIGAN_PAGE.ottawa, (f) => michiganParcels("ottawa", f as never)),
  arcParcels("oh-franklin", "OH", "Franklin County Auditor tax parcels (Columbus)", (o) => franklinParcelPageUrl(o), OHIO_PAGE.franklin, (f) => franklinParcels(f as never)),
  phillyOpa,
  arcParcels("pa-montgomery", "PA", "Montgomery County (PA) parcels via PASDA", (o) => montgomeryPageUrl(o), PA_PAGE.montgomery, (f) => montgomeryParcels(f as never)),
  ...MYDEC_COUNTIES.map(mydecSource),
  mydecOthers,
  stark,
  ...ARC_COUNTIES.map(arcCountySource),
  floridaSales, // the biggest sale source goes first
  ...ARC_SALES.map((id) => arcSalesSource(ARC_COUNTIES.find((c) => c.id === id)!)),
  // distress records last: they wait behind parcels and sales, and nothing reads them yet
  ...ARC_DISTRESS_LIST.map(arcDistressSource),
  ...SODA_DISTRESS_LIST.map(sodaDistressSource),
  ...CKAN_DISTRESS_LIST.map(ckanDistressSource),
  njSales, // the only source that unpacks a file: last, one page a run
  // also one page a run each; yearly first, so the newer file has the last word
  nycSales("ny-nyc-yearly-sales", NYC_YEARLY, "NYC Department of Finance annualized sales (NYC Open Data w2pb-icbu): home sales"),
  nycSales("ny-nyc-rolling-sales", NYC_ROLLING, "NYC Department of Finance rolling sales, last twelve months (NYC Open Data usep-8jbt): home sales"),
  alleghenySales,
  indianaSales,
  summitSales,
  franklinSales,
  fultonSalesSource,
  // Columbus is valued as of the end of 2025, from the two years before it
  ...CITY_HOMES.map((c) => citySales(c, c.id === "oh-franklin" ? 38 : 24)),
];

/** Every source the `atlas_refresh` action loads, in order. A home whose ZIP belongs to another state is never saved. */
export const ATLAS_LOADS: AtlasLoadSource[] = LOADS.map((s) => s.table === "market_deals" ? s : {
  ...s,
  read(page, asOf) {
    const r = s.read(page, asOf);
    return { ...r, rows: r.rows.filter((x) => zipFitsState(x.zip as string | null, s.state)) };
  },
});

export interface AtlasProgress { offset: number; rows: number; pages: number; started: string; finished?: string; error?: string; errors?: number }
export type AtlasState = Record<string, AtlasProgress>;

/** First day of the month `months` back, as YYYY-MM-DD. */
export function sinceFor(months: number, at = new Date()): string {
  return new Date(Date.UTC(at.getUTCFullYear(), at.getUTCMonth() - months, 1)).toISOString().slice(0, 10);
}

/**
 * Which sources to work on now, in registry order: a source is resting for `restDays` after a complete pass; a source
 * that failed 3 times in a row waits 6 hours before trying again, so one dead county never blocks the rest.
 */
export function dueSources(state: AtlasState, at = new Date(), sources = ATLAS_LOADS): AtlasLoadSource[] {
  return sources.filter((s) => {
    const p = state[s.id];
    if (!p) return true;
    if (p.finished) return at.getTime() - Date.parse(p.finished) > s.restDays * 864e5;
    if ((p.errors ?? 0) >= 3 && p.error) return at.getTime() - Date.parse(p.started) > 6 * 3600e3;
    return true;
  });
}

/** Progress after one page: advance, or finish (and start fresh next time it's due). */
export function advance(p: AtlasProgress | undefined, s: AtlasLoadSource, returned: number, saved: number, exceeded: boolean | undefined, at = new Date(), last?: number): AtlasProgress {
  const cur: AtlasProgress = p && !p.finished ? { ...p } : { offset: 0, rows: 0, pages: 0, started: at.toISOString() };
  delete cur.error; cur.errors = 0;
  cur.rows += saved; cur.pages += 1;
  const nxt = s.next(cur.offset, returned, exceeded, last);
  if (nxt == null) cur.finished = at.toISOString(); else cur.offset = nxt;
  return cur;
}

/** Progress after a failed page: keep the offset, count the failure. */
export function failed(p: AtlasProgress | undefined, err: unknown, at = new Date()): AtlasProgress {
  const cur: AtlasProgress = p && !p.finished ? { ...p } : { offset: 0, rows: 0, pages: 0, started: at.toISOString() };
  cur.error = String(err instanceof Error ? err.message : err).slice(0, 200);
  cur.errors = (cur.errors ?? 0) + 1;
  if (cur.errors >= 3) cur.started = at.toISOString();
  return cur;
}
