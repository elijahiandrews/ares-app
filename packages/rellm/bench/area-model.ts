// Fit the area estimate the app shows, from the homes bench/area-files.ts saved, and write it to engine `areaModelData.ts`.
// Only a place whose latest grade passes `ESTIMATE_BAR` is written. Run every month or so, then rebuild the bundles:
//   npx tsx packages/rellm/bench/area-files.ts ga-dekalb && npx tsx packages/rellm/bench/area-model.ts ga-dekalb
import { readFileSync, writeFileSync } from "node:fs";
import { areaModel, estimateFrom, gradeEstimates, quantile, usable, type PricedHome } from "../../engine/src/areaEstimate";
import { AREA_MODELS } from "../../engine/src/areaModelData";
import type { AreaHome } from "./area-snapshot";

const FILE = "packages/engine/src/areaModelData.ts";
const shift = (d: string, n: number) => new Date(Date.parse(d) + n * 864e5).toISOString().slice(0, 10);
const all: Record<string, unknown> = { ...AREA_MODELS };
for (const id of process.argv.slice(2)) {
  const homes = JSON.parse(readFileSync(`packages/rellm/bench/out/area/${id}.json`, "utf8")).homes as AreaHome[];
  const sold: PricedHome[] = homes.filter((h) => h.p && (h.a || h.z)).map((h) => ({ area: h.a || h.z, value: h.v, price: h.p!, day: h.d! }));
  const days = sold.map((h) => h.day).sort(), end = days[Math.floor(days.length * 0.998)], cut = shift(end, -180);
  const before = areaModel(sold.filter((h) => h.day <= cut), cut);
  const tests = before ? usable(sold.filter((h) => h.day > cut && h.price >= 20_000)).flatMap((h) => { const est = estimateFrom(before, h.area, h.value); return est ? [{ est, price: h.price, value: h.value }] : []; }) : [];
  const g = gradeEstimates(tests), m = areaModel(sold, days.at(-1)!);
  if (!m || g.verdict !== "pass") { console.log(id, "not written:", g.verdict, g); delete all[id]; continue; }
  const v = sold.filter((h) => h.day > shift(m.asOf, -365)).map((h) => h.value), r4 = (n: number) => Math.round(n * 1e4) / 1e4;
  const out = {
    asOf: m.asOf, sales: m.sales, minValue: Math.round(quantile(v, 0.02)), maxValue: Math.round(quantile(v, 0.98)),
    grade: { tests: g.tests, medianError: r4(g.medianError), lowOver15: r4(g.lowOver15), inRange: r4(g.inRange), from: cut, to: end },
    curve: m.curve.map((c) => ({ x: r4(c.x), y: r4(c.y) })),
    areas: Object.fromEntries(Object.entries(m.areas).sort().map(([k, a]) => [k, { shift: r4(a.shift), sales: a.sales }])),
    spread: m.spread.map((s) => ({ upTo: Number.isFinite(s.upTo) ? s.upTo : Number.MAX_SAFE_INTEGER, low: r4(s.low), high: r4(s.high) })),
  };
  all[id] = out;
  console.log(id, "written", out.grade, { sales: m.sales, areas: Object.keys(m.areas).length, min: out.minValue, max: out.maxValue });
}
writeFileSync(FILE, `// Written by packages/rellm/bench/area-model.ts. Don't edit by hand: run it again.
import type { AreaModel } from "./areaEstimate";

export interface FittedArea extends AreaModel {
  /** County values the sales covered (2nd to 98th percentile): outside them there is no estimate. */
  minValue: number;
  maxValue: number;
  /** How it did on sales it hadn't seen. */
  grade: { tests: number; medianError: number; lowOver15: number; inRange: number; from: string; to: string };
}

export const AREA_MODELS: Record<string, FittedArea> = {
${Object.entries(all).map(([k, v]) => `  ${JSON.stringify(k)}: ${JSON.stringify(v)},`).join("\n")}
};
`);
