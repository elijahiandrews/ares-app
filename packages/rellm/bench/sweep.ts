// `npx tsx bench/sweep.ts <sales.json>`: tries value settings on the older half of the real flips (tune) and reports
// the newer half (check), so the defaults aren't fit to the very sales they're graded on.
import { readFileSync } from "node:fs";
import type { Sale } from "../../engine/src/types";
import { VALUE_DEFAULTS, type ValueOptions } from "../../engine/src/valuation";
import { arvBacktest, currentValuer, targetsOf } from "./arv";
const sales = JSON.parse(readFileSync(process.argv[2], "utf8")) as Sale[];
const t = targetsOf([...sales].sort((a, b) => a.saleDate.localeCompare(b.saleDate)), "flips").map((x) => x.saleDate).sort();
const split = t[Math.floor(t.length / 2)];
const p = (x: number | null) => (x == null ? "  n/a" : `${(x * 100).toFixed(1)}%`.padStart(6));
const grid: Partial<ValueOptions>[] = JSON.parse(process.argv[3] ?? "[{}]");
for (const g of grid) {
  const valuer = currentValuer(g);
  const a = arvBacktest(sales, { valuer, filter: (x) => x.saleDate < split });
  const b = arvBacktest(sales, { valuer, filter: (x) => x.saleDate >= split });
  console.log(`${JSON.stringify(g).padEnd(70)} tune err${p(a.medianAbsErrHigh)} w10${p(a.within10)} bias${p(a.medianBiasHigh)} safe${p(a.lowSafe)} | check err${p(b.medianAbsErrHigh)} w10${p(b.within10)} safe${p(b.lowSafe)} over15${p(b.lowOver15)} | verified ${a.verified.n}+${b.verified.n} err${p(b.verified.medianAbsErrHigh)} w10${p(b.verified.within10)} w20${p(b.verified.within20)} safe${p(b.verified.lowSafe)}`);
}
console.error(`split ${split}; defaults ${JSON.stringify(VALUE_DEFAULTS)}`);
