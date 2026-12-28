// Writes the fitted area models to engine `areaModelData.ts` (bench/area-model.ts and bench/area-fulton.ts).
import { writeFileSync } from "node:fs";
import { quantile, type AreaModel, type Grade, type PricedHome } from "../../engine/src/areaEstimate";

const r4 = (n: number) => Math.round(n * 1e4) / 1e4;
/** One place's entry: the model, the county values it covers, and how it did on sales it hadn't seen. */
export function fitted(m: AreaModel, homes: PricedHome[], g: Grade, from: string, to: string, more: Record<string, number> = {}) {
  const v = homes.filter((h) => h.day > new Date(Date.parse(m.asOf) - 365 * 864e5).toISOString().slice(0, 10)).map((h) => h.value);
  return {
    asOf: m.asOf, sales: m.sales, ...more, minValue: Math.round(quantile(v, 0.02)), maxValue: Math.round(quantile(v, 0.98)),
    grade: { tests: g.tests, medianError: r4(g.medianError), lowOver15: r4(g.lowOver15), inRange: r4(g.inRange), from, to },
    curve: m.curve.map((c) => ({ x: r4(c.x), y: r4(c.y) })),
    areas: Object.fromEntries(Object.entries(m.areas).sort().map(([k, a]) => [k, { shift: r4(a.shift), sales: a.sales }])),
    spread: m.spread.map((s) => ({ upTo: Number.isFinite(s.upTo) ? s.upTo : Number.MAX_SAFE_INTEGER, low: r4(s.low), high: r4(s.high) })),
  };
}
export function writeModels(all: Record<string, unknown>) {
  writeFileSync("packages/engine/src/areaModelData.ts", `// Written by packages/rellm/bench/area-model.ts and area-fulton.ts. Don't edit by hand: run them again.
import type { AreaModel } from "./areaEstimate";

export interface FittedArea extends AreaModel {
  /** County values the sales covered (2nd to 98th percentile): outside them there is no estimate. */
  minValue: number;
  maxValue: number;
  /** Set where the model only fits the county's values of one year: the estimate needs the house's value from that year. */
  valueYear?: number;
  /** Days after the last sale it may still be shown, where that was tested; \`STALE_DAYS\` otherwise. */
  goodFor?: number;
  /** How it did on sales it hadn't seen. */
  grade: { tests: number; medianError: number; lowOver15: number; inRange: number; from: string; to: string };
}

export const AREA_MODELS: Record<string, FittedArea> = {
${Object.entries(all).map(([k, v]) => `  ${JSON.stringify(k)}: ${JSON.stringify(v)},`).join("\n")}
};
`);
}
