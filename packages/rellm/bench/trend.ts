// `npx tsx bench/trend.ts <bench-data dir>`: checks ZIP and market price trends against an outside index
// (S&P CoreLogic Case-Shiller, seasonally adjusted, from FRED; values in bench/caseShiller.ts). Compares the
// old method (median $/sq ft, last 6 months vs the 6 before) with the repeat-sales trend (engine `salesTrend`:
// the same houses sold twice). Command request 20261209-public-price-trend.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { salesTrend } from "../../engine/src/priceIndex";
import type { Sale } from "../../engine/src/types";
import { CASE_SHILLER } from "./caseShiller";

const DIR = process.argv[2] ?? "bench-data";
const MARKETS: { file: string; cs: keyof typeof CASE_SHILLER; label: string }[] = [
  { file: "detroit", cs: "detroit", label: "Detroit (city sales vs Detroit metro index)" },
  { file: "cook", cs: "chicago", label: "Chicago (Cook houses vs Chicago metro index)" },
  { file: "cuyahoga", cs: "cleveland", label: "Cleveland (Cuyahoga vs Cleveland metro index)" },
];

const monthEnd = (ym: string) => {
  const [y, m] = ym.split("-").map(Number);
  return new Date(Date.UTC(y, m, 0, 12));
};
const addMonths = (ym: string, k: number) => {
  const [y, m] = ym.split("-").map(Number);
  const d = new Date(Date.UTC(y, m - 1 + k, 1));
  return d.toISOString().slice(0, 7);
};
/** Outside index change over the same window the methods measure: mean of the last 6 months vs mean of the 6 before. */
function outside(series: Record<string, number>, asOf: string): number | null {
  const avg = (from: number, to: number) => {
    const v: number[] = [];
    for (let k = from; k <= to; k++) {
      const x = series[addMonths(asOf, -k)];
      if (x === undefined) return null;
      v.push(x);
    }
    return v.reduce((a, b) => a + b, 0) / v.length;
  };
  const r = avg(0, 5), p = avg(6, 11);
  return r === null || p === null ? null : (r / p - 1) * 100;
}

/** The old method (zipTrend until Dec 18): median $/sq ft of the last 6 months against the 6 before, 20+ sales a side. */
function medianTrend(sales: Sale[], asOf: Date): number | null {
  const now = asOf.getTime(), half = now - 182 * 86_400_000, start = now - 365 * 86_400_000;
  const recent: number[] = [], prior: number[] = [];
  for (const s of sales) {
    const t = Date.parse(s.saleDate);
    if (!s.armsLength || !s.sqft || !(s.price > 0) || t > now || t < start) continue;
    (t >= half ? recent : prior).push(s.price / s.sqft);
  }
  if (recent.length < 20 || prior.length < 20) return null;
  const med = (x: number[]) => { const a = [...x].sort((p, q) => p - q), m = a.length >> 1; return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2; };
  return (med(recent) / med(prior) - 1) * 100;
}

const fmt = (x: number | null) => (x === null ? "  n/a" : `${x >= 0 ? "+" : ""}${x.toFixed(1)}%`.padStart(6));

for (const m of MARKETS) {
  const sales: Sale[] = JSON.parse(readFileSync(join(DIR, `${m.file}.json`), "utf8"));
  const cs = CASE_SHILLER[m.cs];
  const months = Object.keys(cs).filter((k) => k >= "2025-02" && k <= "2026-08").sort();
  console.log(`\n## ${m.label}: ${sales.length} sales`);
  console.log("as of    | outside | median $/sqft | repeat sales (pairs) | same, 24 months of sales");
  const errMed: number[] = [], errRs: number[] = [], errRs24: number[] = [];
  for (const ym of months) {
    const asOf = monthEnd(ym);
    const o = outside(cs, ym);
    const med = medianTrend(sales, asOf);
    const rs = salesTrend(sales.filter((s) => s.saleDate <= asOf.toISOString().slice(0, 10)), asOf);
    // the nightly market snapshot reads 24 months of sales, so check the trend on that window too
    const from24 = new Date(asOf.getTime() - 730 * 86_400_000).toISOString().slice(0, 10);
    const rs24 = salesTrend(sales.filter((s) => s.saleDate >= from24), asOf);
    if (o !== null && rs24) errRs24.push(Math.abs(rs24.changePct6 - o));
    if (o !== null && med !== null) errMed.push(Math.abs(med - o));
    if (o !== null && rs) errRs.push(Math.abs(rs.changePct6 - o));
    console.log(`${ym}  | ${fmt(o)}  | ${fmt(med)}        | ${rs ? fmt(rs.changePct6) : "  n/a"} (${rs?.pairs ?? 0}) | ${rs24 ? fmt(rs24.changePct6) : "  n/a"}`);
  }
  const mean = (a: number[]) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : NaN);
  console.log(`mean gap to the outside index: median ${mean(errMed).toFixed(1)} pts, repeat sales ${mean(errRs).toFixed(1)} pts, on 24 months ${mean(errRs24).toFixed(1)} pts (${errRs24.length} months shown)`);

  // ZIP level, latest month: how far each method's ZIP trends spread (outside index can't grade single ZIPs)
  const asOf = monthEnd(months[months.length - 1]);
  const zips = [...new Set(sales.map((s) => s.zip))];
  const medZ: number[] = [], rsZ: number[] = [];
  let shown = 0;
  for (const z of zips) {
    const t = medianTrend(sales.filter((s) => s.zip === z), asOf);
    if (t !== null) medZ.push(t);
    const r = salesTrend(sales.filter((s) => s.zip === z && s.saleDate <= asOf.toISOString().slice(0, 10)), asOf);
    if (r) { rsZ.push(r.changePct6); shown++; }
  }
  const range = (a: number[]) => (a.length ? `${Math.min(...a).toFixed(0)}% to ${Math.max(...a).toFixed(0)}%` : "none");
  console.log(`ZIPs with a trend: median method ${medZ.length} (${range(medZ)}), repeat sales ${shown} (${range(rsZ)})`);
}
