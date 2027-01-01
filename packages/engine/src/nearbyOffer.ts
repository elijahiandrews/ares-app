/**
 * Max offer from what investors are paying nearby (Elijah, Jan 1, 2027: "max offer should be worked out by what investors
 * are paying for similar conditioned properties within the last month in a close radius ... you can guess based on the
 * price of the houses around it").
 *
 * - Last month within half a mile first. Most houses don't have enough sales there, so it widens one step at a time and
 *   says which step it used.
 * - Condition isn't in the deeds. It is guessed from price: a purchase at the fixed-up level for the area (`classifySales`)
 *   is left out, so what stays is houses bought needing work.
 * - Where the records don't say who bought, the low end of every nearby sale stands in (graded in
 *   `packages/rellm/bench/investor-window.ts` by hiding the names in four cities that have them).
 *
 * NOT USED BY ANY SCREEN OR AGENT YET. What others paid is not the same as what leaves room to make money, so whether the
 * result is held under the house's own numbers (`ceiling`) has to be decided before it replaces `maxOffer`.
 * Import from "@ares/engine/src/nearbyOffer", not the engine index, so function bundles don't change.
 */
import { NOT_INVESTORS, milesFrom } from "./buyers";
import { roundDown } from "./offer";
import type { Sale, Subject } from "./types";
import { VALUE_DEFAULTS, classifySales, isBusiness, pricePerSqft } from "./valuation";

export const NEARBY = {
  /** [months back, miles], tried in order until there are enough purchases. */
  steps: [[1, 0.5], [3, 0.5], [6, 0.5], [6, 1], [12, 1]] as [number, number][],
  k: 8, min: 5,
  /** Without buyer names: the closest `anyK` sales, at least `anyMin` of them, read at this low percentile. */
  anyK: 25, anyMin: 10, lowSlice: 0.2,
  floor: 10000,
};

export interface NearbyPrice {
  price: number;
  months: number;
  miles: number;
  /** "companies" = recorded company purchases; "low-end" = names aren't published, so it's a guess from prices alone. */
  basis: "companies" | "low-end";
  comps: (Sale & { miles: number })[];
}

const at = (xs: number[], p: number) => {
  const s = [...xs].sort((a, b) => a - b), i = p * (s.length - 1), l = Math.floor(i);
  return s[l] + (s[Math.min(l + 1, s.length - 1)] - s[l]) * (i - l);
};
const back = (day: string, months: number) => new Date(Date.parse(day) - months * 30.44 * 86_400_000).toISOString().slice(0, 10);
const house = (s: Sale) => s.parcelId ?? `${s.address}|${s.zip}`;

/** What investors pay for a house like this one, or null when too little sold nearby to say. `today` is the last day of sales to use. */
export function nearbyPrice(subject: Subject, sales: Sale[], today: string): NearbyPrice | null {
  if (!(subject.sqft > 0)) return null;
  const oldest = back(today, 12);
  const deeds = new Map<string, Set<string>>();
  for (const s of sales) { const k = `${s.saleDate}|${s.price}`; (deeds.get(k) ?? deeds.set(k, new Set()).get(k)!).add(house(s)); }
  const seen = new Set<string>();
  const area = classifySales(
    sales.filter((s) => s.saleDate >= oldest && s.saleDate <= today).map((s) => ({ ...s, miles: milesFrom(subject, s) }))
      .filter((s): s is Sale & { miles: number } => s.miles !== null && s.miles <= VALUE_DEFAULTS.tierMiles),
  ) as (Sale & { miles: number })[];
  const usable = area
    .filter((s) => s.miles <= 1 && s.armsLength && s.price >= NEARBY.floor && pricePerSqft(s) !== null && deeds.get(`${s.saleDate}|${s.price}`)!.size === 1)
    .filter((s) => { const k = `${house(s)}|${s.saleDate}|${s.price}`; return !seen.has(k) && !!seen.add(k); })
    .sort((a, b) => a.miles - b.miles || b.saleDate.localeCompare(a.saleDate));
  const sized = (s: Sale) => pricePerSqft(s)! * Math.pow(s.sqft! / subject.sqft, VALUE_DEFAULTS.sizeElasticity) * subject.sqft;
  const find = (pool: typeof usable, k: number, min: number, p: number, basis: NearbyPrice["basis"]): NearbyPrice | null => {
    for (const [months, miles] of NEARBY.steps) {
      const comps = pool.filter((s) => s.miles <= miles && s.saleDate >= back(today, months)).slice(0, k);
      if (comps.length >= min) return { price: Math.round(at(comps.map(sized), p) / 1000) * 1000, months, miles, basis, comps };
    }
    return null;
  };
  const investors = usable.filter((s) => isBusiness(s.buyer) && !NOT_INVESTORS.test(s.buyer) && s.condition !== "renovated");
  return find(investors, NEARBY.k, NEARBY.min, 0.5, "companies") ?? find(usable, NEARBY.anyK, NEARBY.anyMin, NEARBY.lowSlice, "low-end");
}

/** The max offer from that price: less a wholesaler's fee, and never over `ceiling` when one is given. */
export function nearbyMaxOffer(price: number, fee = 0, ceiling?: number | null): { maxOffer: number; held: boolean } {
  const held = ceiling != null && ceiling < price;
  return { maxOffer: Math.max(0, roundDown((held ? ceiling : price) - Math.max(0, fee))), held };
}
