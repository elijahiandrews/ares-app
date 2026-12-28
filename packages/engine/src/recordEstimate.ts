// The Estimate on a county record (Elijah, 2026-12-27: "lets get fulton county and dekalb county valued"): what the house would
// probably sell for as it stands, from the county's value corrected by nearby recorded sales (`areaEstimate.ts`). Only in
// places whose fitted model passed `ESTIMATE_BAR` (`areaModelData.ts`). It is not a fixed-up value: no max offer, verdict,
// lead or deal is made from it, and saving the house as a lead doesn't carry it.
//
// Import from "@ares/engine/src/recordEstimate", not the engine index, so only the search bundle carries the models.
import { estimateFrom } from "./areaEstimate";
import { AREA_MODELS, type FittedArea } from "./areaModelData";
import type { CountyRecord } from "./countyRecord";

/** Past this the sales behind it are too old to show a price from: refit with bench/area-model.ts. A place tested further out has its own `goodFor`. */
export const STALE_DAYS = 180;

/** Fulton's leads and its finished tax digest are the same parcels under two names. */
const SAME: Record<string, string> = { "ga-fulton-digest": "ga-fulton" };
export const modelIdOf = (ref: string): string | null => { const [kind, market] = ref.split("|"); return kind === "p" && market ? SAME[market] ?? market : null; };

/** `base` is the house's county value from the model's `valueYear`, where the model has one: the county's newer value
 * can't stand in for it, because a revaluation moves every value at once (Fulton: down 5% in 2025, up 6% in 2026). */
export function withEstimate(r: CountyRecord, today = new Date(), models: Record<string, FittedArea> = AREA_MODELS, base: number | null = null): CountyRecord {
  const id = modelIdOf(r.ref), m = id ? models[id] : undefined, value = m?.valueYear ? base : r.countyValue;
  if (!m || !value || !/^residential/i.test(r.kind ?? "") || value < m.minValue || value > m.maxValue) return r;
  // a value that moved by half or more since then is a house rebuilt, split or torn down
  if (m.valueYear && r.countyValue && (r.countyValue / value > 1.5 || r.countyValue / value < 2 / 3)) return r;
  if (today.getTime() - Date.parse(m.asOf) > (m.goodFor ?? STALE_DAYS) * 864e5) return r;
  const e = estimateFrom(m, r.zip, value);
  return e ? { ...r, estimate: { ...e, asOf: m.asOf, typicalMiss: m.grade.medianError, ...(m.valueYear ? { valueYear: m.valueYear } : {}) } } : r;
}
