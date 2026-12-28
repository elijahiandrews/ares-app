// `npm run bench:resale -w @ares/rellm -- cook=<file> ...` (files from bench/snapshot.ts, or auto-values.ts with BENCH_SAVE=1).
// Purchases in the newest 12 months are predicted on the day they were bought and graded by their resale. The range is
// fitted only on resales that had already happened when those 12 months began.
import { readFileSync, writeFileSync } from "node:fs";
import { AUTO_MARKETS } from "../../engine/src/autoValues";
import { MARKETS } from "../../engine/src/coverage";
import type { Sale } from "../../engine/src/types";
import { arvBacktest, currentValuer, LocalPools } from "./arv";
import { addDays, daysTest, fitBand, fitPaid, predictAt, purchases, score, type Predicted } from "./resale";

const pct = (x: number | null) => (x == null || Number.isNaN(x) ? "n/a" : `${(100 * x).toFixed(1)}%`);
/** The live table holds only each house's newest sale here, and carries no valid-sale code (`auto-values.ts`). */
const NEWEST_ONLY = new Set(["md-statewide", "ct-statewide", "va-york"]);
const BY_ZIP = new Set(["md-statewide", "ct-statewide", "va-york", "nj-statewide", "fl-statewide"]);

const SETS: [string, (p: Predicted) => boolean][] = [
  ["Fixed-up resales (picked by the resale price)", (p) => p.flip],
  ["Bought by a company, any resale", (p) => p.company === true],
  ["Bought at 62.5% or less of our value, any resale", (p) => p.buy.price <= 0.625 * p.mid],
];
const price: string[] = [], challenger: string[] = [], days: string[] = [], raw: Record<string, unknown> = {};
for (const arg of process.argv.slice(2)) {
  const [name, file] = arg.split("=");
  const today = new Date().toISOString().slice(0, 10);
  let sales = (JSON.parse(readFileSync(file, "utf8")) as Sale[]).filter((s) => s.saleDate > "2020" && s.saleDate <= today);
  if (BY_ZIP.has(name)) sales = sales.map((s) => ({ ...s, lat: null, lng: null }));
  sales.sort((a, b) => a.saleDate.localeCompare(b.saleDate));
  const value = AUTO_MARKETS.find((m) => m.id === name)?.value ?? MARKETS.find((m) => m.id === name)?.value ?? {};
  const valuer = currentValuer(value);
  let pools = new LocalPools(sales);
  if (NEWEST_ONLY.has(name)) {
    const newest = new Map<string, Sale>();
    for (const s of sales) newest.set(s.parcelId!, s);
    pools = new LocalPools([...newest.values()].map((s) => ({ ...s, armsLength: true })));
  }
  const first = sales[0].saleDate;
  // the newest day the file is full to: the 99.5th percentile, so one stray late sale doesn't move the split
  const last = sales[Math.floor(sales.length * 0.995)].saleDate, start = addDays(last, -365);
  const all = purchases(sales);
  const done = all.filter((b) => b.resale && b.buy.saleDate >= addDays(first, 365));
  const seen = done.map((b) => predictAt(b, pools, valuer)).filter((p): p is Predicted => !!p);
  const old = arvBacktest(sales, { valuer, pools });
  const out: Record<string, unknown> = { last, dayBefore: old.verified };
  for (const [label, is] of SETS) {
    const past = seen.filter((p) => is(p) && p.resale!.saleDate < start), test = seen.filter((p) => is(p) && p.buy.saleDate >= start);
    if (past.length < 30 || test.length < 30) { price.push(`| ${name} | ${label} | ${test.length} | too few to grade (${past.length} earlier) | | | | | | |`); continue; }
    const band = fitBand(past), s = score(test, band);
    out[label] = { band, ...s };
    const paid = label.startsWith("Fixed-up") ? null : fitPaid(past);
    if (paid) {
      const b2 = fitBand(past.map(paid)), s2 = score(test.map(paid), b2);
      (out[label] as Record<string, unknown>).paid = { band: b2, ...s2 };
      challenger.push(`| ${name} | ${label} | ${s2.n} | ${pct(s.miss)} | ${pct(s.missCentred)} | **${pct(s2.missCentred)}** | ${pct(s.inRange)} | ${pct(s2.inRange)} | ${s.width.toFixed(2)} | ${s2.width.toFixed(2)} |`);
    }
    price.push(`| ${name} | ${label} | ${s.n} | ${pct(s.miss)} | ${pct(s.lean)} | ${pct(s.missCentred)} | ${pct(s.in20)} | ${pct(s.lowOver15)} | ${pct(s.inRange)} | ${Math.exp(band.lo).toFixed(2)}x to ${Math.exp(band.hi).toFixed(2)}x |`);
  }
  const d = daysTest(all, last);
  out.days = d;
  days.push(d ? `| ${name} | ${d.fit} | ${d.bought} | ${d.sold} | ${Math.round(d.market)} | ${Math.round(d.actual)} | ${Math.round(d.missMarket)} | ${Math.round(d.missDetail)} | ${Math.round(d.lo)} to ${Math.round(d.hi)}: ${pct(d.inRange)} | ${pct(d.chanceFit)} | ${pct(d.chanceReal)} |` : `| ${name} | too few |`);
  raw[name] = out;
  console.error(name, sales.length, "sales to", last, "| flips the day before resale:", old.verified.n, pct(old.verified.medianAbsErrHigh));
}
const report = ["### Resale price, predicted the day the house was bought", "", "| Market | Houses | Graded | Median miss | Lean (+ = too high) | Miss after centring | Within 20% | Low value 15%+ over | Inside the 80% range | Range, times our value |", "| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |", ...price, "",
  "### Challenger: the same value corrected by the price paid", "", "| Market | Houses | Graded | Miss, today | Miss, centred | Miss, price paid | In range, today | In range, price paid | Range width, today | Range width, price paid |", "| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |", ...challenger, "",
  "### Days to resale (sold within a year)", "", "| Market | Learned from | Bought | Resold in a year | Predicted days (market median) | Real median | Miss, market median | Miss, ZIP and price | 80% range and how many landed in it | Chance predicted | Chance real |", "| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |", ...days].join("\n");
console.log(report);
const dir = process.env.BENCH_OUT ?? "bench/out";
writeFileSync(`${dir}/resale-report.md`, `${report}\n`);
writeFileSync(`${dir}/resale-report.json`, JSON.stringify(raw, null, 1));
