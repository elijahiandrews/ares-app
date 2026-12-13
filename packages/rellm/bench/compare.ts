// `npx tsx bench/compare.ts <sales.json>`: old ZIP-wide method vs the current one on real sales, both target sets.
import { readFileSync } from "node:fs";
import type { Sale } from "../../engine/src/types";
import { arvBacktest, currentValuer, zipWideValuer, type TargetSet } from "./arv";
const sales = JSON.parse(readFileSync(process.argv[2], "utf8")) as Sale[];
const p = (x: number | null) => (x == null ? "n/a" : `${(x * 100).toFixed(1)}%`);
for (const set of ["flips", "business-to-person"] as TargetSet[]) {
  for (const [name, valuer] of [["ZIP-wide (old)", zipWideValuer], ["nearest comps (new)", currentValuer()]] as const) {
    const r = arvBacktest(sales, { set, valuer });
    console.log(`${set.padEnd(19)} ${name.padEnd(20)} n=${r.targets} valued=${r.valued} err=${p(r.medianAbsErrHigh)} w10=${p(r.within10)} w20=${p(r.within20)} lowSafe=${p(r.lowSafe)} lowBias=${p(r.medianBiasLow)} verify=${r.verify}`);
  }
}
