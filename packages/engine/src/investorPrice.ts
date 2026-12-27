import type { InvestorPrice, Sale, Subject } from "./types";
import { NOT_INVESTORS, milesFrom } from "./buyers";
import { VALUE_DEFAULTS, isBusiness, pricePerSqft } from "./valuation";

/**
 * What investors pay near a house: the closest recent purchases by companies, each sized to this house the way the
 * value method does it (bigger houses sell for less per sq ft), and the middle one of those.
 * The same sum over every buyer's purchases runs far too high for a house an investor would buy, because most of
 * those sales are finished homes bought to live in (RE-Bench `bench:investor`; project doc "Hestia Research" 3b).
 * It is market evidence beside the max offer: it never changes the value, the max offer or the verdict, and it says
 * what companies paid, not what this owner will take.
 */
export const INVESTOR_PRICE = {
  /** Company purchases that price the house; fewer than `min` and there is no number. */
  k: 8,
  min: 5,
  maxMiles: 1,
  monthsBack: 12,
  /** Below this a recorded price is a token amount or a shell. */
  floor: 10000,
};

const roundTo = (n: number, step = 1000) => Math.round(n / step) * step;

/** The company purchases that price a house, closest first. A deed for several houses at one price is left out. */
export function investorPurchases(subject: Subject, sales: Sale[], before?: string): (Sale & { miles: number })[] {
  const perDeed = new Map<string, Set<string>>();
  const deed = (s: Sale) => `${s.saleDate}|${s.price}`;
  const house = (s: Sale) => s.parcelId ?? `${s.address}|${s.zip}`;
  for (const s of sales) (perDeed.get(deed(s)) ?? perDeed.set(deed(s), new Set()).get(deed(s))!).add(house(s));
  const newest = before ?? sales.reduce((d, s) => (s.saleDate > d ? s.saleDate : d), "");
  if (!newest) return [];
  const back = new Date(`${newest.slice(0, 10)}T00:00:00Z`);
  back.setUTCMonth(back.getUTCMonth() - INVESTOR_PRICE.monthsBack);
  const from = back.toISOString().slice(0, 10);
  const seen = new Set<string>();
  return sales
    .filter((s) => s.armsLength && s.price >= INVESTOR_PRICE.floor && pricePerSqft(s) !== null && s.saleDate >= from && (!before || s.saleDate < before))
    .filter((s) => isBusiness(s.buyer) && !NOT_INVESTORS.test(s.buyer) && perDeed.get(deed(s))!.size === 1)
    .filter((s) => { const k = `${house(s)}|${deed(s)}`; return !seen.has(k) && !!seen.add(k); })
    .map((s) => ({ ...s, miles: milesFrom(subject, s) }))
    .filter((s): s is Sale & { miles: number } => s.miles !== null && s.miles <= INVESTOR_PRICE.maxMiles)
    .sort((a, b) => a.miles - b.miles || b.saleDate.localeCompare(a.saleDate))
    .slice(0, INVESTOR_PRICE.k);
}

/** Null when the county doesn't say who bought, or fewer than five companies bought within a mile in a year. */
export function investorPrice(subject: Subject, sales: Sale[], before?: string): InvestorPrice | null {
  if (!(subject.sqft > 0)) return null;
  const comps = investorPurchases(subject, sales, before);
  if (comps.length < INVESTOR_PRICE.min) return null;
  const sized = comps.map((s) => pricePerSqft(s)! * Math.pow(s.sqft! / subject.sqft, VALUE_DEFAULTS.sizeElasticity) * subject.sqft).sort((a, b) => a - b);
  const m = Math.floor(sized.length / 2);
  const middle = sized.length % 2 ? sized[m] : (sized[m - 1] + sized[m]) / 2;
  // the saved answer keeps what a screen shows, not the county's whole record
  return { price: roundTo(middle), low: roundTo(sized[0]), high: roundTo(sized[sized.length - 1]), comps: comps.map(({ facts: _facts, ...s }) => s) };
}
