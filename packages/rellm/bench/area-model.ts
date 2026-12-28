// Fit the area estimate the app shows, from the homes bench/area-files.ts saved, and write it to engine `areaModelData.ts`.
// Only a place whose latest grade passes `ESTIMATE_BAR` is written. Run every month or so, then rebuild the bundles:
//   npx tsx packages/rellm/bench/area-files.ts ga-dekalb && npx tsx packages/rellm/bench/area-model.ts ga-dekalb
import { readFileSync } from "node:fs";
import { areaModel, estimateFrom, gradeEstimates, usable, type PricedHome } from "../../engine/src/areaEstimate";
import { AREA_MODELS } from "../../engine/src/areaModelData";
import type { AreaHome } from "./area-snapshot";
import { fitted, writeModels } from "./area-write";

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
  const out = fitted(m, sold, g, cut, end);
  all[id] = out;
  console.log(id, "written", out.grade, { sales: m.sales, areas: Object.keys(m.areas).length, min: out.minValue, max: out.maxValue });
}
writeModels(all);
