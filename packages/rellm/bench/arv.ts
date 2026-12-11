// RE-Bench, ARV backtest (RELLM Spec §4): hold out a real fixed-up sale, value it from the sales recorded in the
// 12 months before it (nothing after: no look-ahead), and compare with what it really sold for.
import { valueFromSales, pricePerSqft } from "../../engine/src/valuation";
import { isBusiness } from "../../engine/src/sources/detroit";
import type { Sale } from "../../engine/src/types";

export interface ArvScore {
  targets: number;
  valued: number;
  verify: number;
  /** Median absolute % error of the high (median-based) fixed-up value. */
  medianAbsErrHigh: number | null;
  /** Share of valued houses within 10% / 20% (high value). */
  within10: number | null;
  within20: number | null;
  /** Median signed % error of the low value: negative = conservative, as intended. */
  medianBiasLow: number | null;
  byZip: Record<string, { targets: number; valued: number; medianAbsErrHigh: number | null }>;
}

const DAY = 86_400_000;
const median = (xs: number[]) => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
const r3 = (x: number | null) => (x == null ? null : Math.round(x * 1000) / 1000);

/**
 * Which sales are graded: arm's-length, a known size, at least $20,000, sold by a business to a person (a flip
 * reaching its end buyer, picked by who's on the deed, not by price, so the test isn't tilted), recorded in the
 * last `windowDays` of the data so each one has a full year of sales before it.
 */
export function targetsOf(sales: Sale[], windowDays = 365): Sale[] {
  const last = sales.reduce((d, s) => (s.saleDate > d ? s.saleDate : d), "");
  if (!last) return [];
  const from = new Date(Date.parse(last) - windowDays * DAY).toISOString().slice(0, 10);
  return sales.filter(
    (s) => s.armsLength && s.sqft && s.sqft > 0 && s.price >= 20000 && s.saleDate >= from && isBusiness(s.seller) && !isBusiness(s.buyer),
  );
}

export function arvBacktest(sales: Sale[], opts: { windowDays?: number; lookbackDays?: number } = {}): ArvScore {
  const lookback = opts.lookbackDays ?? 365;
  const byZipSales = new Map<string, Sale[]>();
  for (const s of sales) {
    if (!s.armsLength || pricePerSqft(s) === null) continue;
    const list = byZipSales.get(s.zip) ?? [];
    list.push(s);
    byZipSales.set(s.zip, list);
  }
  for (const l of byZipSales.values()) l.sort((a, b) => a.saleDate.localeCompare(b.saleDate));

  const targets = targetsOf(sales, opts.windowDays);
  const errHigh: number[] = [], biasLow: number[] = [];
  const zip: Record<string, { targets: number; valued: number; errs: number[] }> = {};
  let verify = 0;

  for (const t of targets) {
    const z = (zip[t.zip] ??= { targets: 0, valued: 0, errs: [] });
    z.targets++;
    const from = new Date(Date.parse(t.saleDate) - lookback * DAY).toISOString().slice(0, 10);
    // strictly before the sale date: a same-day sale could be the target itself or its twin deed
    const prior = (byZipSales.get(t.zip) ?? []).filter((s) => s.saleDate < t.saleDate && s.saleDate >= from);
    try {
      const v = valueFromSales({ address: t.address, zip: t.zip, sqft: t.sqft! }, prior);
      if (v.confidence === "thin") verify++;
      const eh = (v.highArv - t.price) / t.price;
      errHigh.push(Math.abs(eh));
      biasLow.push((v.lowArv - t.price) / t.price);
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
    byZip: Object.fromEntries(Object.entries(zip).map(([k, v]) => [k, { targets: v.targets, valued: v.valued, medianAbsErrHigh: r3(median(v.errs)) }])),
  };
}
