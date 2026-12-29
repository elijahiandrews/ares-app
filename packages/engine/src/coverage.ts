// What the brain can value where (project doc "National Coverage", written by Atlas). Every U.S. ZIP maps to a state;
// a handful of counties have free dated sale prices plus house sizes (tier A), the rest have leads at best (tier B)
// or nothing yet (tier C). The brain uses this to say VERIFY with the real reason instead of guessing.
import { FULTON_ZIPS } from "./sources/fulton";
import { CITY_ZIPS } from "./sources/cityZips";
import type { ValueOptions } from "./valuation";

export type Tier = "A" | "B" | "C";
export interface Market {
  id: string;
  name: string;
  state: string;
  /** ZIP prefixes (3 or 5 digits) the market covers. */
  zips: string[];
  tier: Tier;
  /** live = valued in the app today; bench = graded on RE-Bench, waiting on the markets loader; leads = no prices. */
  status: "live" | "bench" | "leads";
  prices: string;
  sizes: boolean;
  note?: string;
  /**
   * Value settings this market needs beyond VALUE_DEFAULTS, tuned on RE-Bench (older half of real flips, checked on the
   * newer half). lowCushion: how far the low value (the max offer's input) sits under the high value. Set so the costly
   * miss (low value 15%+ over the real resale) stays near or under Detroit's live rate without dropping the low value's
   * median more than about 20% under the resale.
   */
  value?: Partial<ValueOptions>;
}

/** Markets with their own free sources, most specific first (5-digit before 3-digit prefixes). */
export const MARKETS: Market[] = [
  { id: "detroit", name: "Detroit", state: "MI", zips: ["482"], tier: "A", status: "live", prices: "City of Detroit sales records", sizes: true },
  { id: "cook", name: "Chicago", state: "IL", zips: ["606"], tier: "A", status: "bench", prices: "Cook County Assessor sales", sizes: true, note: "Graded on the City of Chicago townships", value: { lowCushion: 0.15 } },
  { id: "philadelphia", name: "Philadelphia", state: "PA", zips: ["191"], tier: "A", status: "bench", prices: "Philadelphia Department of Records transfers", sizes: true, note: "No county validity code: non-market deeds dropped by rule", value: { lowCushion: 0.15 } },
  { id: "pa-allegheny", name: "Pittsburgh and Allegheny County", state: "PA", zips: ["150", "151", "152"], tier: "A", status: "bench", prices: "Allegheny County sales (WPRDC)", sizes: true, note: "No owner names (county ordinance)", value: { lowCushion: 0.2 } },
  { id: "ny-nyc", name: "New York City outside Manhattan", state: "NY", zips: ["103", "104", "111", "112", "113", "114", "116", "11004"], tier: "A", status: "bench", prices: "New York City Department of Finance sales", sizes: true, note: "Manhattan had too few houses to grade; Queens ZIPs shared with Nassau County are left out", value: { lowCushion: 0.15 } },
  { id: "cuyahoga", name: "Cleveland and Cuyahoga County", state: "OH", zips: ["440", "441"], tier: "A", status: "bench", prices: "Cuyahoga County Fiscal Office sales", sizes: true, note: "No validity flag or buyer names" },
  { id: "va-york", name: "York County", state: "VA", zips: ["23690", "23692", "23693", "23696", "23185", "23188"], tier: "A", status: "bench", prices: "York County property records", sizes: true, note: "Williamsburg ZIPs 23185 and 23188 are shared with James City County, whose houses aren't on York's records", value: { lowCushion: 0.15 } },
  { id: "ga-fulton", name: "Fulton County", state: "GA", zips: FULTON_ZIPS, tier: "A", status: "bench", prices: "Fulton County assessor's yearly sales reports", sizes: true, note: "Sales are published once a year; ZIPs shared with DeKalb are left out", value: { lowCushion: 0.15 } },
  { id: "oh-franklin", name: "Columbus and Franklin County", state: "OH", zips: CITY_ZIPS["oh-franklin"], tier: "A", status: "bench", prices: "Franklin County Auditor validated sales", sizes: true, note: "Valid sales are published by whole years" },
  { id: "cook-suburbs", name: "Chicago's suburbs (Cook County)", state: "IL", zips: CITY_ZIPS["cook-suburbs"], tier: "A", status: "bench", prices: "Cook County Assessor sales", sizes: true },
  { id: "co-denver", name: "Denver", state: "CO", zips: CITY_ZIPS["co-denver"], tier: "A", status: "bench", prices: "City and County of Denver property transfers", sizes: true },
  { id: "wi-milwaukee", name: "Milwaukee", state: "WI", zips: CITY_ZIPS["wi-milwaukee"], tier: "A", status: "bench", prices: "City of Milwaukee Assessor sales", sizes: true },
  { id: "dc-washington", name: "Washington", state: "DC", zips: CITY_ZIPS["dc-washington"], tier: "A", status: "bench", prices: "DC Office of Tax and Revenue sales", sizes: true },
];

/** States that don't make sale prices public (tier B at best on free data). */
export const NON_DISCLOSURE = new Set(["AK", "ID", "KS", "LA", "MS", "MT", "NM", "TX", "UT", "WY", "MO"]);

/** State notes from Atlas's research, for places without their own market. */
const STATE_NOTES: Record<string, { tier: Tier; note: string }> = {
  MI: { tier: "B", note: "Michigan publishes no sale prices outside Detroit (they sit in each city's assessing system); free owner lists in Oakland and Ottawa so far" },
  IL: { tier: "B", note: "Illinois publishes every sale price statewide (MyDec), but without house sizes; owners free in Cook and Lake" },
  OH: { tier: "B", note: "Ohio sale prices are free in Franklin, Cuyahoga, Stark, Hamilton and Summit; other counties not yet" },
  PA: { tier: "B", note: "Pennsylvania suburbs publish owners and one last sale, no sale history" },
  GA: { tier: "B", note: "Georgia sale prices sit in the state's paid PT-61 index; free owner lists in DeKalb and free sale records in Augusta-Richmond only so far" },
  MO: { tier: "B", note: "Missouri keeps sale prices private except St. Louis City and County, Jackson and St. Charles" },
};

/** USPS 3-digit ZIP prefix ranges to states. */
const ZIP3: [number, number, string][] = [
  [5, 5, "NY"], [6, 9, "PR"], [10, 27, "MA"], [28, 29, "RI"], [30, 38, "NH"], [39, 49, "ME"], [50, 59, "VT"], [60, 69, "CT"],
  [70, 89, "NJ"], [100, 149, "NY"], [150, 196, "PA"], [197, 199, "DE"], [200, 200, "DC"], [201, 201, "VA"], [202, 205, "DC"], [206, 219, "MD"], [220, 246, "VA"],
  [247, 268, "WV"], [270, 289, "NC"], [290, 299, "SC"], [300, 319, "GA"], [320, 349, "FL"], [350, 369, "AL"], [370, 385, "TN"],
  [386, 397, "MS"], [398, 399, "GA"], [400, 427, "KY"], [430, 459, "OH"], [460, 479, "IN"], [480, 499, "MI"], [500, 528, "IA"],
  [530, 549, "WI"], [550, 567, "MN"], [569, 569, "DC"], [570, 577, "SD"], [580, 588, "ND"], [590, 599, "MT"], [600, 629, "IL"],
  [630, 658, "MO"], [660, 679, "KS"], [680, 693, "NE"], [700, 714, "LA"], [716, 729, "AR"], [730, 749, "OK"], [750, 799, "TX"],
  [800, 816, "CO"], [820, 831, "WY"], [832, 838, "ID"], [840, 847, "UT"], [850, 865, "AZ"], [870, 884, "NM"], [885, 885, "TX"],
  [889, 898, "NV"], [900, 961, "CA"], [967, 968, "HI"], [970, 979, "OR"], [980, 994, "WA"], [995, 999, "AK"],
];

export function stateForZip(zip: string): string | null {
  const p = Number(String(zip).replace(/\D/g, "").slice(0, 3));
  if (!Number.isFinite(p)) return null;
  return ZIP3.find(([a, b]) => p >= a && p <= b)?.[2] ?? null;
}

/** Towns on a state line whose mail runs through the next state: real addresses, seen in the county files (Dec 22, 2026). */
const BORDER_ZIPS: Record<string, string[]> = {
  WY: ["83414", "57717", "57783", "59311"], NY: ["06390", "06831", "07458", "18840"], VT: ["12816"], WV: ["22611", "20135"],
  IL: ["53511"], NC: ["29710", "29707", "29708", "29715", "29716", "29323"],
};

/**
 * Can a house in this state have this ZIP? False for typos and for county rows that carry the owner's ZIP as the
 * house's. A missing ZIP isn't wrong, only unknown.
 */
export function zipFitsState(zip: string | null | undefined, state: string): boolean {
  if (!zip) return true;
  return stateForZip(zip) === state || (BORDER_ZIPS[state] ?? []).includes(zip.slice(0, 5));
}

export interface Coverage {
  zip: string;
  state: string | null;
  market: Market | null;
  tier: Tier;
  /** Can the brain value a house here today? */
  valuesHouses: boolean;
  /** One plain line on what's available, for VERIFY messages. */
  why: string;
}

export function coverageFor(zip: string): Coverage {
  const z = String(zip).replace(/\D/g, "").slice(0, 5);
  const state = stateForZip(z);
  const market = MARKETS.filter((m) => m.zips.some((p) => z.startsWith(p))).sort((a, b) => Math.max(...b.zips.map((p) => (z.startsWith(p) ? p.length : 0))) - Math.max(...a.zips.map((p) => (z.startsWith(p) ? p.length : 0))))[0] ?? null;
  if (market) {
    const live = market.status === "live";
    return {
      zip: z, state, market, tier: market.tier, valuesHouses: live,
      why: live ? `${market.name}: values from ${market.prices}.`
        : `${market.name}: ${market.prices} are mapped and graded, and go live with the markets loader. Until then, VERIFY.`,
    };
  }
  if (state && NON_DISCLOSURE.has(state)) {
    return { zip: z, state, market: null, tier: "B", valuesHouses: false, why: `${state} doesn't make sale prices public, so there are no free county sales to value from. VERIFY with your own comps.` };
  }
  const n = state ? STATE_NOTES[state] : undefined;
  if (n) return { zip: z, state, market: null, tier: n.tier, valuesHouses: false, why: `${n.note}. VERIFY.` };
  return { zip: z, state, market: null, tier: "C", valuesHouses: false, why: `${state ?? "This area"} isn't mapped yet (Atlas adds a state a night). VERIFY.` };
}

/** A market by id. */
export const marketById = (id: string): Market | null => MARKETS.find((m) => m.id === id) ?? null;

/** Value settings for a market (VALUE_DEFAULTS where the market sets none). */
export const valueOptionsFor = (marketId: string | null | undefined): Partial<ValueOptions> => (marketId ? marketById(marketId)?.value ?? {} : {});

