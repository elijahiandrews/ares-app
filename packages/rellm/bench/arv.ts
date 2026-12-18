// RE-Bench, ARV backtest (Hestia Spec §4): hold out a real fixed-up sale, value it only from sales recorded before
// it (no look-ahead), and compare with what it really sold for.
import { valueFromSales, pricePerSqft, classifySales, provenFlips, rehabTier, VALUE_DEFAULTS, type ValueOptions } from "../../engine/src/valuation";
import { isBusiness, SALES_MONTHS } from "../../engine/src/sources/detroit";
import { fitPriceIndex, TREND_RULES, type PriceIndex } from "../../engine/src/priceIndex";
import type { Sale, Subject, Valuation } from "../../engine/src/types";

export interface ArvScore {
  targets: number;
  valued: number;
  verify: number;
  /** Median absolute % error of the high (middle) fixed-up value. */
  medianAbsErrHigh: number | null;
  /** Share of valued houses within 10% / 20% (high value). */
  within10: number | null;
  within20: number | null;
  /** Median signed % error of the low value: negative = conservative, as intended. */
  medianBiasLow: number | null;
  /** Median signed % error of the high value (positive = too high). */
  medianBiasHigh: number | null;
  /** Share of houses whose low value (the one the max offer uses) came in at or under the real resale. */
  lowSafe: number | null;
  byZip: Record<string, { targets: number; valued: number; medianAbsErrHigh: number | null }>;
  /** Houses the method called county-verified, and how accurate it was on just those. */
  /** Share whose low value came in more than 15% above the real resale (the costly miss for a max offer). */
  lowOver15: number | null;
  verified: { n: number; medianAbsErrHigh: number | null; within10: number | null; within20: number | null; lowSafe: number | null; lowOver15: number | null };
}

export type Valuer = (subject: Subject, prior: Sale[], before: string, index?: PriceIndex | null) => Valuation;

/** The current method (`valueFromSales`), told to use only sales before the target's date. */
export const currentValuer = (opts: Partial<ValueOptions> = {}): Valuer => (subject, prior, before, index) =>
  valueFromSales(subject, prior, { ...(index !== undefined ? { index } : {}), ...opts, before });

/**
 * What production would hand the valuation for a house on a given day: the last SALES_MONTHS months of sales in its
 * ZIP or within 2 miles, nothing on or after the day, not the house's own sales. Fast for big markets (grid lookup).
 */
export class LocalPools {
  private grid = new Map<string, Sale[]>();
  private byZip = new Map<string, Sale[]>();
  private indexCache = new Map<string, PriceIndex | null>();
  constructor(private sales: Sale[]) {
    for (const s of sales) {
      if (s.lat != null && s.lng != null) {
        const k = this.cell(s.lat, s.lng);
        (this.grid.get(k) ?? this.grid.set(k, []).get(k)!).push(s);
      }
      (this.byZip.get(s.zip) ?? this.byZip.set(s.zip, []).get(s.zip)!).push(s);
    }
  }
  private cell(lat: number, lng: number) { return `${Math.floor(lat * 25)}|${Math.floor(lng * 25)}`; } // ~2.8 mi cells
  prior(t: Sale): Sale[] {
    const from = new Date(Date.parse(t.saleDate) - SALES_MONTHS * 30.44 * DAY).toISOString().slice(0, 10);
    const seen = new Set<Sale>();
    const take = (l: Sale[] | undefined) => { for (const s of l ?? []) if (!seen.has(s) && s.saleDate < t.saleDate && s.saleDate >= from && houseKey(s) !== houseKey(t)) seen.add(s); };
    take(this.byZip.get(t.zip));
    if (t.lat != null && t.lng != null) {
      const ci = Math.floor(t.lat * 25), cj = Math.floor(t.lng * 25);
      for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) take(this.grid.get(`${ci + i}|${cj + j}`));
    }
    return [...seen];
  }
  /** The market's repeat-sales index as of the first of the target's month (fitted once per month). */
  index(t: Sale): PriceIndex | null {
    const month = `${t.saleDate.slice(0, 7)}-01`;
    if (!this.indexCache.has(month)) {
      const from = new Date(Date.parse(month) - SALES_MONTHS * 30.44 * DAY).toISOString().slice(0, 10);
      this.indexCache.set(month, fitPriceIndex(this.sales.filter((s) => s.saleDate >= from && s.saleDate < month), { before: month, smooth: process.env.IX_SMOOTH ? Number(process.env.IX_SMOOTH) : undefined, rules: process.env.IX_RULES === "trend" ? TREND_RULES : undefined }));
    }
    return this.indexCache.get(month)!;
  }
}

/** The method before Dec 2026, kept here only to compare: one $/sq ft for the whole ZIP. */
export const zipWideValuer: Valuer = (subject, prior, before) => {
  const usable = classifySales(prior.filter((s) => s.armsLength && s.zip === subject.zip && s.saleDate < before && pricePerSqft(s) !== null));
  const ren = usable.filter((s) => s.condition === "renovated").sort((a, b) => pricePerSqft(a)! - pricePerSqft(b)!);
  if (!ren.length) throw new Error("none");
  const p = ren.map((s) => pricePerSqft(s)!);
  const m = p.length % 2 ? p[(p.length - 1) / 2] : (p[p.length / 2 - 1] + p[p.length / 2]) / 2;
  const low = p.length >= 2 ? (p[0] + p[1]) / 2 : p[0];
  const r = (n: number) => Math.round(n / 1000) * 1000;
  return { lowArv: r(low * subject.sqft), highArv: r(m * subject.sqft), asIsMedian: null, renovatedComps: ren, asIsComps: [], confidence: ren.length >= 3 ? "county-verified" : "thin" };
};

const DAY = 86_400_000;
const median = (xs: number[]) => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
const r3 = (x: number | null) => (x == null ? null : Math.round(x * 1000) / 1000);
const houseKey = (s: Sale) => `${s.address.toUpperCase().replace(/\s+/g, " ").trim()}|${s.zip}`;

export type TargetSet = "flips" | "business-to-person";

/**
 * Which sales are graded, in the last `windowDays` of the data (so each has a year of sales before it):
 * - "flips" (the main set): a house that sold, then resold 60 days to 2 years later for 1.6x or more, gaining at
 *   least $30,000 and $20/sq ft (a real rehab, not a shell resold). The resale is a true fixed-up price.
 * - "business-to-person": sold by a business to a person (picked by the deed, not the price). Noisier: some weren't
 *   renovated.
 * Both need arm's length, a known size and at least $20,000.
 */
export function targetsOf(sales: Sale[], set: TargetSet = "flips", windowDays = 365): Sale[] {
  const last = sales.reduce((d, s) => (s.saleDate > d ? s.saleDate : d), "");
  if (!last) return [];
  const from = new Date(Date.parse(last) - windowDays * DAY).toISOString().slice(0, 10);
  const ok = (s: Sale) => s.armsLength && !!s.sqft && s.sqft > 0 && s.price >= 20000 && s.saleDate >= from;
  if (set === "business-to-person") return sales.filter((s) => ok(s) && isBusiness(s.seller) && !isBusiness(s.buyer));
  // the same test the method uses for comps (`provenFlips`): resold for 1.6x+ within 60 days to 2 years, gaining
  // enough to have paid for a real rehab
  const flips = provenFlips(sales, VALUE_DEFAULTS.flipRatio, VALUE_DEFAULTS.flipMinGain, VALUE_DEFAULTS.flipMinGainPerSqft);
  return sales.filter((s) => ok(s) && flips.has(s));
}

export function arvBacktest(
  sales: Sale[],
  opts: { set?: TargetSet; windowDays?: number; valuer?: Valuer; filter?: (t: Sale) => boolean; plan?: boolean; pools?: LocalPools } = {},
): ArvScore {
  const valuer = opts.valuer ?? currentValuer();
  const sorted = [...sales].sort((a, b) => a.saleDate.localeCompare(b.saleDate));
  const pools = opts.pools ?? new LocalPools(sorted);
  const targets = targetsOf(sorted, opts.set ?? "flips", opts.windowDays).filter(opts.filter ?? (() => true));
  const errHigh: number[] = [], biasLow: number[] = [], biasHigh: number[] = [];
  let safe = 0, verify = 0, over15 = 0;
  const ver: { e: number; safe: boolean; over: boolean }[] = [];
  const zip: Record<string, { targets: number; valued: number; errs: number[] }> = {};

  for (const t of targets) {
    const z = (zip[t.zip] ??= { targets: 0, valued: 0, errs: [] });
    z.targets++;
    // what production would have seen that day (LocalPools): no look-ahead, not the house's own earlier sale
    const prior = pools.prior(t);
    try {
      // the house's own county details; with `plan`, the rehab its permits show stands in for the user's planned rehab
      const tier = opts.plan ? rehabTier(t) : null;
      const v = valuer({ address: t.address, zip: t.zip, sqft: t.sqft!, lat: t.lat, lng: t.lng, yearBuilt: t.facts?.yearBuilt ?? undefined, facts: t.facts, rehab: tier ?? undefined }, prior, t.saleDate, pools.index(t));
      if (v.confidence === "thin") verify++;
      const eh = (v.highArv - t.price) / t.price;
      errHigh.push(Math.abs(eh));
      biasHigh.push(eh);
      biasLow.push((v.lowArv - t.price) / t.price);
      if (v.lowArv <= t.price) safe++;
      if (v.lowArv > t.price * 1.15) over15++;
      if (v.confidence !== "thin") ver.push({ e: Math.abs(eh), safe: v.lowArv <= t.price, over: v.lowArv > t.price * 1.15 });
      z.valued++;
      z.errs.push(Math.abs(eh));
    } catch {
      verify++;
    }
  }
  const valued = errHigh.length;
  return {
    targets: targets.length,
    valued,
    verify,
    medianAbsErrHigh: r3(median(errHigh)),
    within10: valued ? r3(errHigh.filter((e) => e <= 0.1).length / valued) : null,
    within20: valued ? r3(errHigh.filter((e) => e <= 0.2).length / valued) : null,
    medianBiasLow: r3(median(biasLow)),
    medianBiasHigh: r3(median(biasHigh)),
    lowSafe: valued ? r3(safe / valued) : null,
    lowOver15: valued ? r3(over15 / valued) : null,
    verified: {
      n: ver.length,
      medianAbsErrHigh: r3(median(ver.map((x) => x.e))),
      within10: ver.length ? r3(ver.filter((x) => x.e <= 0.1).length / ver.length) : null,
      within20: ver.length ? r3(ver.filter((x) => x.e <= 0.2).length / ver.length) : null,
      lowSafe: ver.length ? r3(ver.filter((x) => x.safe).length / ver.length) : null,
      lowOver15: ver.length ? r3(ver.filter((x) => x.over).length / ver.length) : null,
    },
    byZip: Object.fromEntries(Object.entries(zip).map(([k, v]) => [k, { targets: v.targets, valued: v.valued, medianAbsErrHigh: r3(median(v.errs)) }])),
  };
}
