// RE-Bench, resale predictions (project doc "Yasuke Spec" §2b, step 3): what a house bought today resells for, and when.
// Every prediction is made on the day of the PURCHASE, only from sales recorded before it, never the house's own. That is
// the day the prediction ledger makes them. `arv.ts` values a flip the day before its resale, months later, which is easier.
import { provenFlips } from "../../engine/src/valuation";
import { isBusiness } from "../../engine/src/sources/detroit";
import type { Sale } from "../../engine/src/types";
import type { LocalPools, Valuer } from "./arv";

const DAY = 86_400_000;
export const addDays = (iso: string, n: number) => new Date(Date.parse(iso) + n * DAY).toISOString().slice(0, 10);
export const daysBetween = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / DAY);

export interface Bought {
  buy: Sale;
  /** The first arm's-length sale 60 days to 2 years later, if there was one. */
  resale: Sale | null;
  days: number | null;
  /** Bought by a company (null where the county gives no names). */
  company: boolean | null;
  /** The resale passes the value method's own flip rule. It looks at the resale price, so it is a label, never an input. */
  flip: boolean;
}

/** Every purchase that can be followed: known size, one house on the deed, at least $1,000. */
export function purchases(sales: Sale[]): Bought[] {
  const named = sales.some((s) => isBusiness(s.buyer ?? ""));
  const flips = provenFlips(sales);
  const deeds = new Map<string, Set<string>>();
  const houses = new Map<string, Sale[]>();
  for (const s of sales) {
    if (!s.parcelId) continue;
    const d = `${s.saleDate}|${s.price}|${s.zip}`;
    (deeds.get(d) ?? deeds.set(d, new Set()).get(d)!).add(s.parcelId);
    (houses.get(s.parcelId) ?? houses.set(s.parcelId, []).get(s.parcelId)!).push(s);
  }
  // round prices repeat by chance in a busy ZIP: three or more houses on one day at one price is one deed
  const alone = (s: Sale) => deeds.get(`${s.saleDate}|${s.price}|${s.zip}`)!.size < 3;
  const out: Bought[] = [];
  for (const list of houses.values()) {
    list.sort((a, b) => a.saleDate.localeCompare(b.saleDate));
    list.forEach((buy, i) => {
      if (!(buy.sqft && buy.sqft >= 400 && buy.sqft <= 10_000) || buy.price < 1000 || !alone(buy)) return;
      const resale = list.slice(i + 1).find((s) => { const d = daysBetween(buy.saleDate, s.saleDate); return s.armsLength && s.price >= 10_000 && s.price !== buy.price && d >= 60 && d <= 730 && alone(s); }) ?? null;
      out.push({ buy, resale, days: resale ? daysBetween(buy.saleDate, resale.saleDate) : null, company: named ? isBusiness(buy.buyer ?? "") : null, flip: !!resale && flips.has(resale) && resale.price >= 1.6 * buy.price });
    });
  }
  return out;
}

export interface Predicted extends Bought { mid: number; low: number; spread: number }

/** Value a house as of a day (default: the day it was bought). Null when the method has too little to go on. */
export function predictAt(b: Bought, pools: LocalPools, valuer: Valuer, on = b.buy.saleDate): Predicted | null {
  const t = { ...b.buy, saleDate: on };
  try {
    const v = valuer({ address: t.address, zip: t.zip, sqft: t.sqft!, lat: t.lat, lng: t.lng, yearBuilt: t.facts?.yearBuilt ?? undefined, facts: t.facts }, pools.prior(t), on, pools.index(t));
    return v.confidence === "thin" || !(v.highArv > 0) ? null : { ...b, mid: v.highArv, low: v.lowArv, spread: v.spread ?? 1 };
  } catch { return null; }
}

export const quantile = (xs: number[], p: number) => {
  const s = [...xs].sort((a, b) => a - b), i = (s.length - 1) * p, k = Math.floor(i);
  return s.length ? s[k] + (s[Math.min(k + 1, s.length - 1)] - s[k]) * (i - k) : NaN;
};

/** How past resales landed against the prediction, as log ratios: the middle, and the band that held 8 in 10. */
export interface Band { mid: number; lo: number; hi: number; n: number }
export function fitBand(past: Predicted[]): Band {
  const r = past.map((p) => Math.log(p.resale!.price / p.mid));
  // a finite sample's own 10% and 90% points run a little narrow
  const f = Math.min(0.5, 0.4 * (1 + 1 / Math.max(1, r.length)));
  return { mid: quantile(r, 0.5), lo: quantile(r, 0.5 - f), hi: quantile(r, 0.5 + f), n: r.length };
}

export interface Score { n: number; miss: number; lean: number; in10: number; in20: number; lowOver15: number; missCentred: number; inRange: number; width: number }
export function score(test: Predicted[], band: Band): Score {
  const share = (f: (p: Predicted) => boolean) => test.filter(f).length / test.length;
  const e = (p: Predicted) => p.mid / p.resale!.price - 1;
  return {
    n: test.length, miss: quantile(test.map((p) => Math.abs(e(p))), 0.5), lean: quantile(test.map(e), 0.5),
    in10: share((p) => Math.abs(e(p)) <= 0.1), in20: share((p) => Math.abs(e(p)) <= 0.2), lowOver15: share((p) => p.low > 1.15 * p.resale!.price),
    missCentred: quantile(test.map((p) => Math.abs((p.mid * Math.exp(band.mid)) / p.resale!.price - 1)), 0.5),
    inRange: share((p) => { const r = Math.log(p.resale!.price / p.mid); return r >= band.lo && r <= band.hi; }),
    width: Math.exp(band.hi) - Math.exp(band.lo),
  };
}

/**
 * The challenger: the same value, corrected by what was paid for the house and how far its comps agree (a straight line on
 * logs, fitted on past resales). Only for sets picked without looking at the resale: "resold for 1.6x what was paid" would
 * hand it the answer.
 */
export function fitPaid(past: Predicted[]): ((p: Predicted) => Predicted) | null {
  if (past.length < 100) return null;
  const x = (p: Predicted) => [1, Math.log(p.buy.price / p.mid), Math.log(p.spread), Math.log(p.low / p.mid)];
  const k = 4, a = Array.from({ length: k }, () => new Array<number>(k + 1).fill(0));
  for (const p of past) {
    const v = x(p), r = Math.log(p.resale!.price / p.mid), y = Math.max(-1.2, Math.min(1.2, r)); // a stray sale can't bend it
    for (let i = 0; i < k; i++) { for (let j = 0; j < k; j++) a[i][j] += v[i] * v[j]; a[i][k] += v[i] * y; }
  }
  for (let i = 1; i < k; i++) a[i][i] += 1; // a light pull toward "no correction"
  for (let i = 0; i < k; i++) for (let r = 0; r < k; r++) if (r !== i) { const f = a[r][i] / a[i][i]; for (let c = i; c <= k; c++) a[r][c] -= f * a[i][c]; }
  const w = a.map((row, i) => row[k] / row[i]);
  return (p) => { const m = Math.exp(x(p).reduce((t, v, i) => t + v * w[i], 0)); return { ...p, mid: p.mid * m, low: p.low * m }; };
}

// ---------- days to resale ----------
/**
 * Houses bought to resell, picked by what was known on the day: a company bought it, or (no names) it went for 60% or
 * less of the ZIP's middle $/sq ft in the year before. Counted over a fixed `horizon`, so a house still unsold is an answer
 * ("not within a year") and not a missing row, and every house had the same time to sell.
 */
export function daysTest(all: Bought[], last: string, horizon = 365, window = 180) {
  const testTo = addDays(last, -horizon), testFrom = addDays(testTo, -window), fitTo = addDays(testFrom, -horizon);
  const ppsf = (b: Bought) => b.buy.price / b.buy.sqft!;
  const byZip = new Map<string, Bought[]>();
  for (const b of all) if (b.buy.armsLength) (byZip.get(b.buy.zip) ?? byZip.set(b.buy.zip, []).get(b.buy.zip)!).push(b);
  const pick = (from: string, to: string) => {
    const typical = new Map([...byZip].map(([z, l]) => [z, quantile(l.filter((b) => b.buy.saleDate < to && b.buy.saleDate >= addDays(to, -365)).map(ppsf), 0.5)]));
    return all.filter((b) => b.buy.saleDate >= from && b.buy.saleDate < to && b.buy.price >= 10_000).map((b) => ({ b, rel: ppsf(b) / (typical.get(b.buy.zip) ?? NaN) }))
      .filter((x) => Number.isFinite(x.rel) && (x.b.company ?? x.rel <= 0.6));
  };
  const sold = (x: { b: Bought }) => x.b.days !== null && x.b.days <= horizon;
  const fit = pick("2000-01-01", fitTo), test = pick(testFrom, testTo);
  const fitSold = fit.filter(sold), testSold = test.filter(sold);
  if (fitSold.length < 60 || testSold.length < 30) return null;
  const d = (l: typeof fit) => l.map((x) => x.b.days!);
  const market = quantile(d(fitSold), 0.5);
  // the candidate: the ZIP's own median, pulled to the market's when the ZIP has few, plus how cheap it was bought
  const zipMed = (z: string) => { const l = d(fitSold.filter((x) => x.b.buy.zip === z)); return l.length ? (quantile(l, 0.5) * l.length + market * 20) / (l.length + 20) : market; };
  const cuts = [quantile(fitSold.map((x) => x.rel), 1 / 3), quantile(fitSold.map((x) => x.rel), 2 / 3)];
  const tier = (r: number) => (r < cuts[0] ? 0 : r < cuts[1] ? 1 : 2);
  const tierAdd = [0, 1, 2].map((t) => { const l = d(fitSold.filter((x) => tier(x.rel) === t)); return l.length >= 20 ? quantile(l, 0.5) - market : 0; });
  const zips = new Map([...new Set(testSold.map((x) => x.b.buy.zip))].map((z) => [z, zipMed(z)]));
  const miss = (f: (x: (typeof test)[number]) => number) => quantile(testSold.map((x) => Math.abs(f(x) - x.b.days!)), 0.5);
  const lo = quantile(d(fitSold), 0.1), hi = quantile(d(fitSold), 0.9);
  return {
    fit: fitSold.length, bought: test.length, sold: testSold.length, testFrom, testTo, market, actual: quantile(d(testSold), 0.5),
    missMarket: miss(() => market), missDetail: miss((x) => zips.get(x.b.buy.zip)! + tierAdd[tier(x.rel)]),
    lo, hi, inRange: testSold.filter((x) => x.b.days! >= lo && x.b.days! <= hi).length / testSold.length,
    chanceFit: fitSold.length / fit.length, chanceReal: testSold.length / test.length,
  };
}
