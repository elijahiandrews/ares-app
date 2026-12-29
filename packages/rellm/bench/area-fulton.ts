// Fulton County, GA: fit and grade the area estimate from the assessor's yearly Sales Ratio Reports (2026-12-27).
// The reports are PDFs on fultonassessor.org, which refuses automated downloads: a person saves them (Additional Resources,
// "Residential Sales Ratio"), then:
//   npx tsx packages/rellm/bench/area-fulton.ts <2024.pdf> <2025.pdf> <2026.pdf>     (each holds the year before's sales)
// Then `npm run build:functions`. Needs pdftotext. The reports carry no owner names; addresses in them are never kept.
//
// Each sale is set against the county's value of its OWN year, fixed before most of that year's sales. The next year's
// values can't be used: the county had seen the prices (38% of 2023's sales became the 2024 value to the dollar). For the
// same reason the app must start from the value of the fitted year, not the newest one.
import { areaModel, estimateFrom, gradeEstimates, usable, type PricedHome } from "../../engine/src/areaEstimate";
import { AREA_MODELS } from "../../engine/src/areaModelData";
import { fitted, writeModels } from "./area-write";
import { GIS, post, zipAt } from "./fulton-gis";
import { readReport } from "./fulton-report";

const HOMES = ["101", "106", "107"];
/** Shown until the next report is due; the grade below is on sales 13 to 24 months after the last one it learned from. */
const GOOD_FOR = 550;
const key = (s: unknown) => String(s ?? "").replace(/\s+/g, "");

const report = (pdf: string) => readReport(pdf).filter((s) => s.market && HOMES.includes(s.luc));

async function values(year: string) {
  const url = `${GIS}/Tax_Parcels_${year}/FeatureServer/0`, where = "LUCode IN ('101','106','107') AND TotAppr>0 AND ImprAppr>0";
  const ids = ((await post(url, { where, returnIdsOnly: "true" })).objectIds as number[]).sort((a, b) => a - b), out = new Map<string, { v: number; x: number; y: number }>();
  const parts: [number, number][] = []; for (let i = 0; i < ids.length; i += 2000) parts.push([ids[i], ids[Math.min(i + 1999, ids.length - 1)]]);
  await Promise.all([1, 2, 3, 4].map(async () => { for (let p; (p = parts.shift()); ) for (const f of (await post(url, { where: `${where} AND OBJECTID>=${p[0]} AND OBJECTID<=${p[1]}`, outFields: "ParcelID,TotAppr", returnGeometry: "false", returnCentroid: "true", outSR: "4326" })).features) out.set(key(f.attributes.ParcelID), { v: f.attributes.TotAppr, x: f.centroid?.x ?? 0, y: f.centroid?.y ?? 0 }); }));
  if (out.size < ids.length * 0.99) throw new Error(`${year}: ${out.size} of ${ids.length} values`);
  return out;
}

const sales = process.argv.slice(2).flatMap(report), years = [...new Set(sales.map((s) => s.day.slice(0, 4)))].sort();
if (years.length < 3) throw new Error("needs three yearly reports: one to learn from, one a year on, one two years on");
/** Every sale of one year against the values of another. */
const byYear = Object.fromEntries(await Promise.all(years.map(async (y) => [y, await values(y)] as const)));
const homes = (year: string, valueYear: string): PricedHome[] => sales.filter((s) => s.day.startsWith(year)).flatMap((s) => { const h = byYear[valueYear].get(s.id), area = h ? zipAt(h.x, h.y) : ""; return h && area ? [{ area, value: h.v, price: s.price, day: s.day }] : []; });
const grade = (fit: string, on: string) => {
  const m = areaModel(homes(fit, fit), `${fit}-12-31`)!;
  const g = gradeEstimates(usable(homes(on, fit)).flatMap((h) => { const est = estimateFrom(m, h.area, h.value); return est ? [{ est, price: h.price, value: h.value }] : []; }));
  console.log(`fit ${fit}, tested on ${on}:`, g); return g;
};
const [a, b, c] = years.slice(-3), soon = [grade(a, b), grade(b, c)], late = grade(a, c);
const last = homes(c, c), m = areaModel(last, `${c}-12-31`);
const all: Record<string, unknown> = { ...AREA_MODELS };
if (m && [...soon, late].every((g) => g.verdict === "pass")) all["ga-fulton"] = fitted(m, last, late, `${c}-01-01`, `${c}-12-31`, { valueYear: Number(c), goodFor: GOOD_FOR });
else { delete all["ga-fulton"]; console.log("ga-fulton not written"); }
writeModels(all);
