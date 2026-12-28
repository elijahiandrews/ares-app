// The area estimate: what a house is probably worth where we hold no graded sales with house sizes (Elijah, 2026-12-27:
// "i need a solve that covers all 36 states in the database"; "Build and test").
//
// It is NOT a county-verified value and never feeds one: no max offer, verdict, lead or deal is made from it. A searched
// house shows it only where `recordEstimate.ts` has a fitted model. It starts from the county's own value for the house and corrects it by what nearby homes sold for
// against their county values. No house size is needed. A place may use it only once it passes `ESTIMATE_BAR` on real
// sales it hasn't seen (bench/area-run.ts).
//
// Import from "@ares/engine/src/areaEstimate", not the engine index, so function bundles don't change.

export interface PricedHome {
  /** ZIP, or the leading digits of the parcel number where the county publishes no ZIP. */
  area: string;
  /** The county's value for the house. */
  value: number;
  price: number;
  /** YYYY-MM-DD */
  day: string;
}

/** The pass mark, set before the first results were seen: Detroit's live row on the flip bench (`DETROIT_GRADE`). */
export const ESTIMATE_BAR = { medianError: 0.181, lowOver15: 0.187, minTests: 200 } as const;

/** Above this share of tested homes whose county value IS the sale price (within 0.5%), the county copied sales into its
 * values and the test is looking at the answer: unproven, whatever the score. By chance it is 2% to 3%. */
export const COPIED_SALES = 0.05;

/** Fewer sales than this in a county: no estimate. */
export const MIN_COUNTY_SALES = 150;
/** Fewer sales than this in the ZIP or neighbourhood: no estimate, a county-wide ratio hides too much. */
export const MIN_AREA_SALES = 8;
const STEPS = 10, SHRINK = 8, DAY = 864e5;

export interface AreaModel {
  asOf: string;
  sales: number;
  /** County-wide log(price) at the middle of each value band: cheap homes are often valued too high against dear ones. */
  curve: { x: number; y: number }[];
  /** How far each area runs above or below the county curve, pulled toward zero when it has few sales. */
  areas: Record<string, { shift: number; sales: number }>;
  /** Where real prices landed against the middle figure on sales held back while fitting, by third of value. */
  spread: { upTo: number; low: number; high: number }[];
}

export interface AreaEstimate { low: number; mid: number; high: number; areaSales: number }

export const quantile = (xs: number[], q: number): number => {
  if (!xs.length) return NaN;
  const s = [...xs].sort((a, b) => a - b), i = (s.length - 1) * q, f = Math.floor(i);
  return s[f] + (s[Math.min(f + 1, s.length - 1)] - s[f]) * (i - f);
};

/** Sales that can teach the ratio: a price near nothing, or 3x off what is usual there, is a family deed, a split or several lots. */
export function usable(homes: PricedHome[]): PricedHome[] {
  const ok = homes.filter((h) => h.value > 1000 && h.price >= 20_000);
  const mid = quantile(ok.map((h) => h.price / h.value), 0.5);
  return ok.filter((h) => { const r = h.price / h.value / mid; return r > 1 / 3 && r < 3; });
}

function curveAt(curve: AreaModel["curve"], x: number): number {
  if (x <= curve[0].x) return curve[0].y + (x - curve[0].x);
  const last = curve[curve.length - 1];
  if (x >= last.x) return last.y + (x - last.x);
  const i = curve.findIndex((c) => c.x >= x), a = curve[i - 1], b = curve[i];
  return a.y + ((b.y - a.y) * (x - a.x)) / (b.x - a.x || 1);
}

function fit(homes: PricedHome[], asOf: string): Omit<AreaModel, "spread"> {
  const pts = homes.map((h) => ({ x: Math.log(h.value), y: Math.log(h.price), area: h.area, day: h.day })).sort((a, b) => a.x - b.x);
  const curve: AreaModel["curve"] = [];
  for (let i = 0; i < STEPS; i++) {
    const part = pts.slice(Math.floor((pts.length * i) / STEPS), Math.floor((pts.length * (i + 1)) / STEPS));
    const x = quantile(part.map((p) => p.x), 0.5);
    if (curve.length && x <= curve[curve.length - 1].x) continue; // many homes on one value
    curve.push({ x, y: x + quantile(part.map((p) => p.y - p.x), 0.5) });
  }
  const by = new Map<string, number[]>();
  for (const p of pts) { const r = p.y - curveAt(curve, p.x); by.set(p.area, [...(by.get(p.area) ?? []), r]); }
  const areas: AreaModel["areas"] = {};
  for (const [k, r] of by) areas[k] = { shift: (quantile(r, 0.5) * r.length) / (r.length + SHRINK), sales: r.length };
  // prices move: nudge the whole curve by how the last 120 days ran against it
  const since = new Date(Date.parse(asOf) - 120 * DAY).toISOString().slice(0, 10);
  const recent = pts.filter((p) => p.day >= since).map((p) => p.y - curveAt(curve, p.x) - areas[p.area].shift);
  const drift = recent.length ? (quantile(recent, 0.5) * recent.length) / (recent.length + 50) : 0;
  return { asOf, sales: homes.length, curve: curve.map((c) => ({ x: c.x, y: c.y + drift })), areas };
}

const midOf = (m: Pick<AreaModel, "curve" | "areas">, area: string, value: number) => Math.exp(curveAt(m.curve, Math.log(value)) + (m.areas[area]?.shift ?? 0));

/** One county's model from its sales up to `asOf`, or null when there are too few. */
export function areaModel(sold: PricedHome[], asOf: string): AreaModel | null {
  const from = new Date(Date.parse(asOf) - 365 * DAY).toISOString().slice(0, 10);
  const homes = usable(sold.filter((h) => h.day <= asOf && h.day > from)).sort((a, b) => (a.day < b.day ? -1 : 1));
  if (homes.length < MIN_COUNTY_SALES) return null;
  // the range comes from sales the fit didn't see: fit on the older three quarters, read the misses on the newest quarter
  const cut = Math.floor(homes.length * 0.75), early = fit(homes.slice(0, cut), homes[cut - 1].day);
  const held = homes.slice(cut).map((h) => ({ value: h.value, miss: h.price / midOf(early, h.area, h.value) }));
  const cuts = [quantile(held.map((h) => h.value), 1 / 3), quantile(held.map((h) => h.value), 2 / 3), Infinity];
  const spread = cuts.map((upTo, i) => {
    const m = held.filter((h) => h.value <= upTo && (i === 0 || h.value > cuts[i - 1])).map((h) => h.miss);
    const all = m.length >= 15 ? m : held.map((h) => h.miss);
    return { upTo, low: Math.min(1, quantile(all, 0.2)), high: Math.max(1, quantile(all, 0.8)) };
  });
  return { ...fit(homes, asOf), spread };
}

/** The estimate for one house, or null when the area has too few sales to say. */
export function estimateFrom(m: AreaModel, area: string, value: number): AreaEstimate | null {
  const a = m.areas[area];
  if (!(value > 1000) || !a || a.sales < MIN_AREA_SALES) return null;
  const mid = midOf(m, area, value), s = m.spread.find((x) => value <= x.upTo) ?? m.spread[m.spread.length - 1];
  const r = (n: number) => Math.round(n / 1000) * 1000;
  return { low: r(mid * s.low), mid: r(mid), high: r(mid * s.high), areaSales: a.sales };
}

export interface Grade { tests: number; medianError: number; lowOver15: number; midOver15: number; inRange: number; copied: number; verdict: "pass" | "fail" | "unproven" }
/** Grade estimates against what the houses really sold for. */
export function gradeEstimates(rows: { est: AreaEstimate; price: number; value: number }[], minTests: number = ESTIMATE_BAR.minTests): Grade {
  const share = (f: (r: (typeof rows)[number]) => boolean) => (rows.length ? rows.filter(f).length / rows.length : NaN);
  const medianError = quantile(rows.map((r) => Math.abs(r.est.mid / r.price - 1)), 0.5);
  const lowOver15 = share((r) => r.est.low / r.price > 1.15), copied = share((r) => Math.abs(r.value / r.price - 1) < 0.005);
  return {
    tests: rows.length, medianError, lowOver15, midOver15: share((r) => r.est.mid / r.price > 1.15), inRange: share((r) => r.price >= r.est.low && r.price <= r.est.high), copied,
    verdict: rows.length < minTests || copied > COPIED_SALES ? "unproven" : medianError <= ESTIMATE_BAR.medianError && lowOver15 <= ESTIMATE_BAR.lowOver15 ? "pass" : "fail",
  };
}

// ---------- states that hide sale prices (Elijah, 2026-12-27: "keep the hidden prices") ----------
// Texas, Missouri, Montana, New Mexico and Wyoming publish no sale prices, so there is nothing nearby to correct a county
// value with. What is public everywhere is the value of homes bought with a mortgage (HMDA). This version nudges the
// county value half way toward it, one correction per county. It can't be tested where it would be used, so its result is
// marked `basis: "federal"` and must never be shown or counted as if it had passed a test in that state.

/** The five states this version is for. */
export const HIDDEN_PRICE_STATES = ["TX", "MO", "MT", "NM", "WY"] as const;

/** Set by bench/area-run.ts on places whose real prices are known. `low` and `high` are where the middle of real prices fell. */
export const FEDERAL = { mid: 1.04, low: 0.86, high: 1.24, minRatio: 0.8, maxRatio: 1.5, minLoans: 100, minHomes: 100 } as const;

export interface FederalCounty {
  /** Median value of single-family homes bought there with a first mortgage (HMDA), and how many. */
  loanMedian: number;
  loans: number;
  /** Median county value of the houses there, and how many it was read from. */
  valueMedian: number;
  homes: number;
}
export interface FederalEstimate { low: number; mid: number; high: number; basis: "federal" }

/** Mortgage homes against county values. Null when there are too few of either, or when the two are so far apart that the
 * county's values are out of date or most homes there sell for cash (St. Louis City, 2.0): the federal price is then the
 * price of a different kind of house. */
export function federalRatio(c: FederalCounty): number | null {
  if (!(c.loans >= FEDERAL.minLoans) || !(c.homes >= FEDERAL.minHomes) || !(c.valueMedian > 0)) return null;
  const r = c.loanMedian / c.valueMedian;
  return r >= FEDERAL.minRatio && r <= FEDERAL.maxRatio ? r : null;
}

export function federalEstimate(c: FederalCounty, value: number): FederalEstimate | null {
  const ratio = federalRatio(c);
  if (ratio === null || !(value > 1000)) return null;
  const at = (k: number) => Math.round((value * Math.sqrt(ratio) * k) / 1000) * 1000;
  return { low: at(FEDERAL.low), mid: at(FEDERAL.mid), high: at(FEDERAL.high), basis: "federal" };
}
