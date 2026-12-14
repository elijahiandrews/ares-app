import type { Sale } from "./types";

/**
 * Repeat-sales price index (the method behind the Case-Shiller indexes): the same house sold twice tells how
 * prices moved between the two dates, whatever the house is like. Fit monthly levels to every pair by least
 * squares, with a smoothness penalty so thin months borrow from their neighbors.
 *
 * Pairs that would mislead are left out: either sale not arm's length, under 6 months apart, a rehab in between
 * (permits, or a jump of more than 1.6x a year), or a drop below half.
 */
export interface PriceIndex {
  /** First month, "YYYY-MM". */
  start: string;
  /** Log price level per month from `start` (month 0 = 0). */
  levels: number[];
  pairs: number;
}

const monthIndex = (iso: string, start: string) => {
  const [y, m] = iso.split("-").map(Number);
  const [y0, m0] = start.split("-").map(Number);
  return (y - y0) * 12 + (m - m0);
};

const houseKey = (s: Sale) => s.parcelId ?? `${s.address.toUpperCase().replace(/\s+/g, " ").trim()}|${s.zip}`;

export function repeatSalesPairs(sales: Sale[]): { a: Sale; b: Sale }[] {
  const byHouse = new Map<string, Sale[]>();
  for (const s of sales) {
    if (!s.armsLength || !(s.price > 0)) continue;
    const k = houseKey(s);
    const l = byHouse.get(k);
    if (l) l.push(s);
    else byHouse.set(k, [s]);
  }
  const pairs: { a: Sale; b: Sale }[] = [];
  for (const list of byHouse.values()) {
    if (list.length < 2) continue;
    list.sort((x, y) => x.saleDate.localeCompare(y.saleDate));
    for (let i = 1; i < list.length; i++) {
      const a = list[i - 1], b = list[i];
      const years = (Date.parse(b.saleDate) - Date.parse(a.saleDate)) / (365.25 * 86_400_000);
      if (years < 0.5) continue;
      const ratio = b.price / a.price;
      if ((b.rehabSpend ?? 0) > 0) continue; // permits in between: the house changed
      if (ratio > Math.pow(1.6, Math.max(1, years)) || ratio < 0.5) continue;
      pairs.push({ a, b });
    }
  }
  return pairs;
}

/** Solve A x = b for a small symmetric positive-definite A (Cholesky). */
function solve(A: number[][], b: number[]): number[] {
  const n = b.length;
  const L = A.map(() => new Array(n).fill(0));
  for (let i = 0; i < n; i++) {
    for (let j = 0; j <= i; j++) {
      let s = A[i][j];
      for (let k = 0; k < j; k++) s -= L[i][k] * L[j][k];
      L[i][j] = i === j ? Math.sqrt(Math.max(s, 1e-12)) : s / L[j][j];
    }
  }
  const y = new Array(n).fill(0);
  for (let i = 0; i < n; i++) {
    let s = b[i];
    for (let k = 0; k < i; k++) s -= L[i][k] * y[k];
    y[i] = s / L[i][i];
  }
  const x = new Array(n).fill(0);
  for (let i = n - 1; i >= 0; i--) {
    let s = y[i];
    for (let k = i + 1; k < n; k++) s -= L[k][i] * x[k];
    x[i] = s / L[i][i];
  }
  return x;
}

/**
 * Fit the index over the months the sales cover (up to `before`, exclusive). Returns null with fewer than
 * `minPairs` usable pairs: then no time adjustment is made, rather than a noisy one.
 */
export function fitPriceIndex(sales: Sale[], opts: { before?: string; minPairs?: number; smooth?: number } = {}): PriceIndex | null {
  const usable = opts.before ? sales.filter((s) => s.saleDate < opts.before!) : sales;
  const pairs = repeatSalesPairs(usable);
  if (pairs.length < (opts.minPairs ?? 30)) return null;
  const first = pairs.reduce((d, p) => (p.a.saleDate < d ? p.a.saleDate : d), pairs[0].a.saleDate).slice(0, 7);
  const last = (opts.before ?? pairs.reduce((d, p) => (p.b.saleDate > d ? p.b.saleDate : d), "")).slice(0, 7);
  const n = Math.max(1, monthIndex(last, first) + 1);
  // unknowns: levels for months 1..n-1 (month 0 fixed at 0)
  const m = n - 1;
  if (m < 1) return { start: first, levels: [0], pairs: pairs.length };
  const A = Array.from({ length: m }, () => new Array(m).fill(0));
  const rhs = new Array(m).fill(0);
  for (const { a, b } of pairs) {
    const i = monthIndex(a.saleDate, first) - 1, j = monthIndex(b.saleDate, first) - 1;
    if (j > m - 1) continue;
    const y = Math.log(b.price / a.price);
    // row: +1 at j, -1 at i (month 0 has no column)
    if (j >= 0) { A[j][j] += 1; rhs[j] += y; }
    if (i >= 0) { A[i][i] += 1; rhs[i] -= y; }
    if (i >= 0 && j >= 0) { A[i][j] -= 1; A[j][i] -= 1; }
  }
  // smoothness: penalize month-to-month change (also ties month 1 to month 0)
  // few pairs -> much smoother (Detroit's 261 pairs in 3 years jumped 14% in a month at light smoothing)
  const lam = opts.smooth ?? Math.min(1000, Math.max(4, 40000 / pairs.length));
  for (let k = 0; k < m; k++) {
    A[k][k] += lam * (k === m - 1 ? 1 : 2);
    if (k + 1 < m) { A[k][k + 1] -= lam; A[k + 1][k] -= lam; }
  }
  const x = solve(A, rhs);
  return { start: first, levels: [0, ...x], pairs: pairs.length };
}

/** Price factor to move a sale from `fromIso` to `toIso` (1 when either date is outside the index). */
export function indexFactor(ix: PriceIndex | null, fromIso: string, toIso: string): number {
  if (!ix) return 1;
  const clamp = (k: number) => Math.max(0, Math.min(ix.levels.length - 1, k));
  const a = ix.levels[clamp(monthIndex(fromIso, ix.start))];
  const b = ix.levels[clamp(monthIndex(toIso, ix.start))];
  const f = Math.exp(b - a);
  return Math.min(1.5, Math.max(0.67, f));
}
