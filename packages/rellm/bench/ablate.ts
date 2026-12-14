// `npx tsx bench/ablate.ts <market.json> [plan]`: each new piece on and off, on real flips (and the time split).
import { readFileSync } from "node:fs";
import type { Sale } from "../../engine/src/types";
import { arvBacktest, currentValuer, LocalPools, targetsOf, zipWideValuer } from "./arv";
const sales = (JSON.parse(readFileSync(process.argv[2], "utf8")) as Sale[]).sort((a, b) => a.saleDate.localeCompare(b.saleDate));
const pools = new LocalPools(sales);
const p = (x: number | null) => (x == null ? "  n/a" : `${(x * 100).toFixed(1)}%`.padStart(6));
const configs: [string, any][] = [
  ["old ZIP-wide", null],
  ["v2 (no facts, permits, time)", { factsWeight: 0, permits: false, timeAdjust: false }],
  ["+ time", { factsWeight: 0, permits: false, timeAdjust: true }],
  ["+ facts", { factsWeight: 1, permits: false, timeAdjust: false }],
  ["+ permits", { factsWeight: 0, permits: true, timeAdjust: false }],
  ["all three", {}],
];
const tgt = targetsOf(sales, "flips");
console.log(`${process.argv[2]}: ${sales.length} sales, ${tgt.length} flips graded`);
for (const plan of process.argv[3] === "plan" ? [false, true] : [false]) for (const [name, o] of configs) {
  const r = arvBacktest(sales, { pools, plan, valuer: o ? currentValuer(o) : zipWideValuer });
  console.log(`${(name + (plan ? " +plan" : "")).padEnd(34)} err${p(r.medianAbsErrHigh)} w10${p(r.within10)} w20${p(r.within20)} bias${p(r.medianBiasHigh)} over15${p(r.lowOver15)} | verified ${String(r.verified.n).padStart(4)} err${p(r.verified.medianAbsErrHigh)} w20${p(r.verified.within20)}`);
}
