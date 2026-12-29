// Where the agents value houses on their own (Elijah, 2026-12-26: "get automatic values working for every state").
//
// The rule for a place to be here is the same everywhere, so a new state is one entry, not new code:
//   1. its free public records have dated sale prices AND house sizes, loaded into `market_sales`;
//   2. there is a free way to read one waiting house's size;
//   3. it was graded on real flips with no look-ahead (RE-Bench: a house bought, fixed and resold, valued only from the
//      sales before the resale) and did no worse than Detroit does live. The grade is written on the entry.
// Everywhere else the agents still find owners, and `noValueWhy` says what is missing. Nothing is estimated from a county's
// tax value, an asking price or a neighbouring state.
//
// Import from "@ares/engine/src/autoValues", not the engine index, so other function bundles don't change.
import { coverageFor, NON_DISCLOSURE, stateForZip } from "./coverage";
import type { ValueOptions } from "./valuation";

export interface AutoMarket {
  /** Market key in `market_sales`. */
  id: string;
  name: string;
  state: string;
  /** How a waiting house's size is read. layer: asked by parcel number from the county or state layer
   * (`arcCountyList` id; only layers that answer that quickly: Florida's doesn't). parcels: saved in `market_parcels`.
   * roll: read with the typed address (`sources/rolls.ts`). own-sale: only houses that sold in the loaded months have one. */
  size: { from: "layer"; layer: string } | { from: "cook" } | { from: "parcels"; market: string; /** Rows saved before sizes were kept wait for the next load; a size on the house's own sale is used meanwhile. */ filling?: boolean } | { from: "own-sale" } | { from: "roll" } | /** The place's own house records (`sources/cityHomes.ts`), which also find a typed address. */ { from: "records" } | /** Fulton: its own loaded sale, else the county's building file (`sources/fulton.ts`). */ { from: "fulton" };
  /** Sales are matched by ZIP (and distance when both have a location), or by town where the state's file has no ZIP. */
  area: "zip" | "town";
  /** Only sales of this kind (`facts.style`) are comps, where the file mixes houses with condos and mobile homes. */
  only?: string;
  source: string;
  /** How a typed address is found in a public parcel layer (`_shared/findHouse.ts`); the city markets have their own way
   * (`markets.ts`). zip: the layer answers "this ZIP, this house number" in about a second. place: it only answers
   * quickly about a spot on the map, so the address is placed first (Census geocoder). roll: `sources/rolls.ts`, not a layer. `where` replaces the leads filter. */
  find?: { layer: string; by: "zip" | "place" | "roll"; where?: string };
  /** Only a typed address is valued: no owner leads are loaded there, so the agents have nothing to value. */
  searchOnly?: boolean;
  value?: Partial<ValueOptions>;
  /** Last day of sales on file, where a county publishes once a year. Houses are valued as of that day, and screens say so. */
  salesThrough?: string;
  /** Not used after this day: the sales behind it are older than was tested. */
  goodUntil?: string;
  /** RE-Bench on real flips, county-verified values only: that is all the agents use. */
  grade: { flips: number; medianError: number; lowOver15: number; on: string };
}

/** Detroit's live row on the same bench: the bar for every other place. */
export const DETROIT_GRADE = { medianError: 0.181, lowOver15: 0.187 } as const;

export const AUTO_MARKETS: AutoMarket[] = [
  // graded on the sales the live table holds, matched by ZIP, on 2026-12-26 (`bench/auto-values.ts`)
  { id: "fl-statewide", name: "Florida", state: "FL", size: { from: "parcels", market: "fl-statewide", filling: true }, area: "zip", find: { layer: "fl-statewide", by: "place", where: "DOR_UC='001'" }, only: "SINGLE FAMILY", source: "Florida Department of Revenue tax roll sales", value: { lowCushion: 0.15 },
    grade: { flips: 1379, medianError: 0.091, lowOver15: 0.066, on: "five counties: Hillsborough, Duval, Orange, Pinellas, Polk" } },
  { id: "md-statewide", name: "Maryland", state: "MD", size: { from: "layer", layer: "md-statewide" }, area: "zip", find: { layer: "md-statewide", by: "zip" }, source: "Maryland SDAT property sales", value: { lowCushion: 0.15 },
    grade: { flips: 3637, medianError: 0.124, lowOver15: 0.15, on: "the whole state" } },
  { id: "nj-statewide", name: "New Jersey", state: "NJ", size: { from: "own-sale" }, area: "town", find: { layer: "nj-statewide", by: "place" }, source: "New Jersey Division of Taxation SR1A sales", value: { lowCushion: 0.15 },
    grade: { flips: 1103, medianError: 0.126, lowOver15: 0.13, on: "the whole state" } },
  { id: "ct-statewide", name: "Connecticut", state: "CT", size: { from: "layer", layer: "ct-statewide" }, area: "zip", find: { layer: "ct-statewide", by: "zip" }, source: "Connecticut assessors' sales (state CAMA file)", value: { lowCushion: 0.15 },
    grade: { flips: 402, medianError: 0.133, lowOver15: 0.132, on: "resales through September 2025" } },
  // graded 2026-12-27 on York's own three sales a house (`bench/auto-values.ts` va), arm's length by the county's code
  { id: "va-york", name: "York County, VA", state: "VA", size: { from: "layer", layer: "va-york" }, area: "zip", find: { layer: "va-york", by: "zip" }, source: "York County, Virginia property records", value: { lowCushion: 0.15 },
    grade: { flips: 212, medianError: 0.107, lowOver15: 0.081, on: "the whole county, resales since mid-2024" } },
  // graded 2026-12-28 on the sales the loader keeps, matched by ZIP (`bench/auto-values.ts` ny, pa)
  { id: "ny-nyc", name: "New York City outside Manhattan", state: "NY", size: { from: "roll" }, area: "zip", find: { layer: "ny-nyc", by: "roll" }, searchOnly: true, source: "New York City Department of Finance sales", value: { lowCushion: 0.15 },
    grade: { flips: 851, medianError: 0.114, lowOver15: 0.066, on: "one to three family houses in the Bronx, Brooklyn, Queens and Staten Island" } },
  { id: "pa-allegheny", name: "Pittsburgh and Allegheny County", state: "PA", size: { from: "roll" }, area: "zip", find: { layer: "pa-allegheny", by: "roll" }, searchOnly: true, source: "Allegheny County sales (WPRDC)", value: { lowCushion: 0.2 },
    grade: { flips: 236, medianError: 0.133, lowOver15: 0.119, on: "single-family houses, townhouses and rowhouses in the county" } },
  // graded by the "Hestia bench" workflow, last posted 2026-12-23; `value` matches `coverage.ts`
  { id: "cook", name: "Chicago", state: "IL", size: { from: "cook" }, area: "zip", source: "Cook County Assessor sales", value: { lowCushion: 0.15 },
    grade: { flips: 1117, medianError: 0.111, lowOver15: 0.094, on: "City of Chicago" } },
  { id: "philadelphia", name: "Philadelphia", state: "PA", size: { from: "parcels", market: "pa-philadelphia" }, area: "zip", source: "Philadelphia Department of Records transfers", value: { lowCushion: 0.15 },
    grade: { flips: 1686, medianError: 0.128, lowOver15: 0.144, on: "the city" } },
  { id: "cuyahoga", name: "Cleveland and Cuyahoga County", state: "OH", size: { from: "layer", layer: "oh-cleveland" }, area: "zip", source: "Cuyahoga County Fiscal Office sales",
    grade: { flips: 712, medianError: 0.116, lowOver15: 0.076, on: "Cuyahoga County" } },
  // graded 2026-12-28 the way it runs (`bench/fulton-sales.ts`): only sales up to the December before each resale, sizes from
  // the building file, in the ZIPs listed. With sales a year older still (12 to 24 months old): 17.3% and 3.4% on 59.
  { id: "ga-fulton", name: "Fulton County, GA", state: "GA", size: { from: "fulton" }, area: "zip", find: { layer: "ga-fulton-digest", by: "place", where: "LUCode='101'" }, only: "SINGLE FAMILY", source: "Fulton County Board of Assessors sales ratio reports", value: { lowCushion: 0.15 }, salesThrough: "2025-12-31", goodUntil: "2027-07-04",
    grade: { flips: 127, medianError: 0.157, lowOver15: 0.055, on: "29 ZIPs, resales in 2024 and 2025" } },
  // graded together 2026-12-28, the way they run: matched by ZIP, nothing on or after the resale (`bench/every-market.ts`)
  { id: "cook-suburbs", name: "Chicago's suburbs (Cook County)", state: "IL", size: { from: "records" }, area: "zip", source: "Cook County Assessor sales", value: { lowCushion: 0.15 },
    grade: { flips: 1118, medianError: 0.131, lowOver15: 0.087, on: "the 30 townships outside Chicago" } },
  { id: "co-denver", name: "Denver", state: "CO", size: { from: "records" }, area: "zip", source: "City and County of Denver property transfers", value: { lowCushion: 0.15 },
    grade: { flips: 245, medianError: 0.126, lowOver15: 0.037, on: "houses and rowhouses in the city" } },
  { id: "oh-franklin", name: "Columbus and Franklin County", state: "OH", size: { from: "records" }, area: "zip", source: "Franklin County Auditor valid sales", value: { lowCushion: 0.15 }, salesThrough: "2025-12-31", goodUntil: "2027-07-04",
    grade: { flips: 852, medianError: 0.111, lowOver15: 0.095, on: "resales to July 2025, sales up to the December before (13.7% and 10.1% with sales a year older)" } },
  { id: "wi-milwaukee", name: "Milwaukee", state: "WI", size: { from: "records" }, area: "zip", source: "City of Milwaukee Assessor arm's-length sales", value: { lowCushion: 0.15 },
    grade: { flips: 200, medianError: 0.124, lowOver15: 0.07, on: "the city, two years of resales" } },
  { id: "dc-washington", name: "Washington, DC", state: "DC", size: { from: "records" }, area: "zip", source: "DC Office of Tax and Revenue sales", value: { lowCushion: 0.15 },
    grade: { flips: 197, medianError: 0.114, lowOver15: 0.02, on: "the District" } },
];

const open = (m: AutoMarket | undefined, at: Date): AutoMarket | null => (m && (!m.goodUntil || at.toISOString().slice(0, 10) <= m.goodUntil) ? m : null);
export const autoMarketById = (id: string | null | undefined, at = new Date()): AutoMarket | null => open(AUTO_MARKETS.find((m) => m.id === id), at);

export const isDetroit = (zip: string) => coverageFor(zip).market?.id === "detroit";

/** The graded market whose waiting houses the agents value in a ZIP, or null (Detroit has its own path and isn't listed). */
export function autoMarketFor(zip: string | null | undefined, at = new Date()): AutoMarket | null {
  if (!zip || !/^\d{5}$/.test(zip)) return null;
  const c = coverageFor(zip);
  const m = autoMarketById(c.market ? c.market.id : `${c.state?.toLowerCase()}-statewide`, at);
  return m?.searchOnly ? null : m;
}

/** A graded place where only typed addresses are valued. */
export const searchOnlyFor = (zip: string | null | undefined): AutoMarket | null => AUTO_MARKETS.find((m) => m.searchOnly && zip && m.id === coverageFor(zip).market?.id) ?? null;

/** Do the agents value houses here on their own? */
export const valuesOnTheirOwn = (zip: string): boolean => isDetroit(zip) || autoMarketFor(zip) != null;

/** Starts every "can't value here" note, so those leads can be found again when their state is added. */
export const NOT_HERE = "Not valued automatically here yet";
/** Why the agents don't value a house here, in one plain line with the real reason. */
export function noValueWhy(zip: string | null | undefined): string {
  const state = zip ? stateForZip(zip) : null;
  if (!state) return `${NOT_HERE}: the record has no usable ZIP.`;
  if (searchOnlyFor(zip)) return `${NOT_HERE}: search the address to value this house.`;
  if (NON_DISCLOSURE.has(state)) return `${NOT_HERE}: ${state} doesn't make sale prices public. Use your own comps.`;
  return `${NOT_HERE}: ${state}'s free records don't yet have sale prices with house sizes that passed our accuracy test. Use your own comps.`;
}

/** Notes about the house (true for every account), saved with the shared value. */
export const HOUSE_NOTES = {
  noSize: "The county has no size on file",
  noSales: "Not enough renovated sales in this ZIP to price it",
  thin: "Too few close, similar sales to value it automatically",
} as const;
