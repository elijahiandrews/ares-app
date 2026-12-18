// Market numbers shared by My rentals (signed in) and the public market and homeowner pages (Scale Plan 10M, Dec 9).
// Pure math on county sales and the Buyer Engine's buyer profiles. Every figure carries the sales it came from,
// and the public side only ever gets ZIP-level aggregates: no address, owner, buyer name or per-house number.
import type { Sale, Subject } from "./types";
import { classifySales, isBusiness, pricePerSqft, valueFromSales } from "./valuation";
import { salesTrend, type SalesTrend } from "./priceIndex";

const median = (xs: number[]): number | null => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
const pct = (xs: number[], p: number): number | null => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.max(0, Math.ceil(p * s.length) - 1))];
};
const round = (n: number, step = 1000) => Math.round(n / step) * step;
const DAY = 86400000;
const isoDay = (d: Date) => d.toISOString().slice(0, 10);

export interface ZipTrend {
  /** Percent, one decimal: last 6 months' price level against the 6 months before, from the same houses sold twice. */
  changePct: number;
  /** "zip" when the ZIP has enough repeat sales of its own; "market" when the trend is the whole market's. */
  scope: "zip" | "market";
  /** Repeat-sale pairs behind the index, and those whose later sale is in the last 12 months. */
  pairs: number;
  recentPairs: number;
  /** The window the numbers cover (ISO dates). */
  from: string;
  to: string;
}

/**
 * 6-month price trend, mix-adjusted (Command request 20261209-public-price-trend). Until Dec 18 this was the median
 * $/sq ft of the last 6 months against the 6 before, which swung with which houses sold (+49% to +60% in Detroit
 * ZIPs while outside indexes were flat; 2-6 points off Case-Shiller on average, sign flips every season). Now it is
 * the repeat-sales index (engine `salesTrend`): each house compared only with itself, rehabs and gut jobs left out.
 * On RE-Bench sales it lands 0.7 (Detroit), 0.9 (Chicago) and 2.4 (Cleveland) points from Case-Shiller on average.
 *
 * Uses the ZIP's own repeat sales when TREND_MIN_PAIRS of them end in the last 12 months; otherwise, when the caller
 * passes the whole market's sales, the market's trend, marked scope "market". Null when neither has enough.
 */
export function zipTrend(sales: Sale[], zip: string, today = new Date(), marketSales?: Sale[]): ZipTrend | null {
  return toZipTrend(salesTrend(sales.filter((s) => s.zip === zip), today), "zip") ?? (marketSales ? marketTrend(marketSales, today) : null);
}

/** The whole market's trend (every ZIP's sales together). */
export function marketTrend(sales: Sale[], today = new Date()): ZipTrend | null {
  return toZipTrend(salesTrend(sales, today), "market");
}

const toZipTrend = (t: SalesTrend | null, scope: ZipTrend["scope"]): ZipTrend | null =>
  t && { changePct: t.changePct6, scope, pairs: t.pairs, recentPairs: t.recentPairs, from: t.from, to: t.to };

export function trendLine(t: ZipTrend | null, market = "this market"): string {
  if (!t) return "Not enough houses sold twice in the last 12 months to show a price trend yet.";
  const c = Math.round(t.changePct);
  const dir = c === 0 ? "flat" : c > 0 ? `up about ${c}%` : `down about ${Math.abs(c)}%`;
  const where = t.scope === "zip" ? "in this ZIP" : `across ${market} (this ZIP has too few repeat sales for its own)`;
  return `Prices ${where}: ${dir} over the last 6 months against the 6 before, from ${t.pairs.toLocaleString("en-US")} houses that sold twice (rehabs left out).`;
}

/** The shape of a Buyer Engine profile this module needs (public.market_buyers rows). */
export interface BuyerLite {
  active: boolean;
  zips: string[];
  tier: "entry" | "mid" | "upper" | "luxury" | null;
  purchases?: { zip: string; saleDate: string; price: number; parcels?: number; resoldAt?: string | null }[];
}

export interface BuyersNear {
  active: number;
  byTier: Record<"entry" | "mid" | "upper" | "luxury", number>;
}

/** Active cash buyers whose buy box covers this ZIP, counted by price tier. Counts only: names stay in the app. */
export function buyersNear(zip: string, buyers: BuyerLite[]): BuyersNear {
  const byTier = { entry: 0, mid: 0, upper: 0, luxury: 0 };
  let active = 0;
  for (const b of buyers) {
    if (!b.active || !b.zips.includes(zip)) continue;
    active++;
    if (b.tier) byTier[b.tier]++;
  }
  return { active, byTier };
}

export interface CompLine {
  saleDate: string;
  price: number;
  sqft: number | null;
  address: string;
}

export interface RentalValue {
  lowArv: number;
  highArv: number;
  asIsMedian: number | null;
  /** Renovated sales the value comes from, newest first (shown to the signed-in owner only). */
  comps: CompLine[];
  compsCount: number;
  confidence: "county-verified" | "thin";
}

/**
 * What a rental would sell for fixed up, from the same county sales and the same math as an analysis
 * (engine valueFromSales). Returns a plain note instead of numbers when the ZIP can't price it.
 */
export function rentalValue(subject: Subject, sales: Sale[]): RentalValue | { note: string } {
  if (!subject.sqft) return { note: "The county has no size on file for this house, so it can't be valued yet." };
  try {
    const v = valueFromSales(subject, sales);
    const comps = [...v.renovatedComps]
      .sort((a, b) => b.saleDate.localeCompare(a.saleDate))
      .slice(0, 5)
      .map((s) => ({ saleDate: s.saleDate, price: s.price, sqft: s.sqft, address: s.address }));
    return { lowArv: v.lowArv, highArv: v.highArv, asIsMedian: v.asIsMedian, comps, compsCount: v.renovatedComps.length, confidence: v.confidence };
  } catch {
    return { note: "Not enough renovated sales in this ZIP in the last year to value it." };
  }
}

/** Free plan keeps up to 20 rentals (Elijah, Dec 9: "build it, 20 rentals"). Paid plans: no cap (default on the clock, Dec 9). */
export const RENTALS_FREE = 20;
export function rentalsCap(plan: string | null | undefined): number | null {
  return !plan || plan === "explore" ? RENTALS_FREE : null;
}

/** Fewest investor purchases before a public page shows prices for a ZIP; below it the page shows counts only. */
export const PUBLIC_MIN_SALES = 8;

export interface ZipPublicStats {
  zip: string;
  /** Arm's-length sales of houses bought by investors (business buyers, as-is tier), last 12 months. */
  investorBuys: number;
  investorMedian: number | null;
  investorLow: number | null;
  investorHigh: number | null;
  /** Fixed-up (renovated tier) sales, last 12 months. */
  renovatedSales: number;
  renovatedMedian: number | null;
  allSales: number;
  trend: ZipTrend | null;
  buyers: BuyersNear;
  /** Median days from an investor's purchase to its resale, from buyers' purchase histories (null under 3 resales). */
  medianDaysToResale: number | null;
  resales: number;
  from: string;
  to: string;
  source: string;
}

/**
 * ZIP-level numbers for the public market and homeowner pages. Aggregates only: medians, ranges and counts.
 * Prices are rounded to $1,000 and withheld (null) when fewer than PUBLIC_MIN_SALES investor purchases back them,
 * so no single sale can be read back out of a page.
 */
export function zipPublicStats(zip: string, sales: Sale[], buyers: BuyerLite[], today = new Date(), source = "county sales records"): ZipPublicStats {
  const now = today.getTime();
  const start = now - 365 * DAY;
  const inZip = classifySales(
    sales.filter((s) => {
      const t = Date.parse(s.saleDate);
      return s.zip === zip && s.armsLength && s.price > 0 && !Number.isNaN(t) && t <= now && t >= start;
    }),
  );
  const investor = inZip.filter((s) => s.condition === "as-is" && isBusiness(s.buyer)).map((s) => s.price);
  const renovated = inZip.filter((s) => s.condition === "renovated").map((s) => s.price);
  const enough = investor.length >= PUBLIC_MIN_SALES;
  const holds: number[] = [];
  for (const b of buyers) {
    for (const p of b.purchases ?? []) {
      if (p.zip !== zip || !p.resoldAt || (p.parcels ?? 1) > 1) continue;
      const d = (Date.parse(p.resoldAt) - Date.parse(p.saleDate)) / DAY;
      if (d > 0 && d < 3 * 365) holds.push(d);
    }
  }
  return {
    zip,
    investorBuys: investor.length,
    investorMedian: enough ? round(median(investor)!) : null,
    investorLow: enough ? round(pct(investor, 0.1)!) : null,
    investorHigh: enough ? round(pct(investor, 0.9)!) : null,
    renovatedSales: renovated.length,
    renovatedMedian: renovated.length >= PUBLIC_MIN_SALES ? round(median(renovated)!) : null,
    allSales: inZip.length,
    trend: zipTrend(sales, zip, today),
    buyers: buyersNear(zip, buyers),
    medianDaysToResale: holds.length >= 3 ? Math.round(median(holds)!) : null,
    resales: holds.length,
    from: isoDay(new Date(start)),
    to: isoDay(today),
    source,
  };
}

/** Max offer the way the public calculator and the app both do it (MAO gate formula, no profit target). */
export function calculatorMaxOffer(input: { arv: number; maoPct: number; repairs: number; assignmentFee?: number }): number {
  const { arv, maoPct, repairs } = input;
  const fee = input.assignmentFee ?? 0;
  if (!(arv > 0) || !(maoPct > 0)) return 0;
  return Math.max(0, round(arv * (maoPct > 1 ? maoPct / 100 : maoPct) - repairs - fee, 100));
}

/** Rehab estimate by condition, as the rehab estimator page shows it ($/sq ft defaults match the app's Buy box). */
export const REHAB_RATES = { light: 25, medium: 40, heavy: 60 } as const;
export function calculatorRehab(sqft: number, level: keyof typeof REHAB_RATES, rate?: number): number {
  if (!(sqft > 0)) return 0;
  return round(sqft * (rate && rate > 0 ? rate : REHAB_RATES[level]), 100);
}

/** A Buyer Engine profile (engine buildBuyerProfiles) as the counts above need it. */
export function toBuyerLite(p: { active: boolean; box: { zips: string[]; tier: BuyerLite["tier"] }; purchases: BuyerLite["purchases"] }): BuyerLite {
  return { active: p.active, zips: p.box.zips, tier: p.box.tier, purchases: p.purchases };
}
