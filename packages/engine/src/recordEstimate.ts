// The Estimate on a county record (Elijah, 2026-12-27: "lets get fulton county and dekalb county valued"): what the house would
// probably sell for as it stands, from the county's value corrected by nearby recorded sales (`areaEstimate.ts`). Only in
// places whose fitted model passed `ESTIMATE_BAR` (`areaModelData.ts`). It is not a fixed-up value: no max offer, verdict,
// lead or deal is made from it, and saving the house as a lead doesn't carry it.
//
// Import from "@ares/engine/src/recordEstimate", not the engine index, so only the search bundle carries the models.
import { estimateFrom } from "./areaEstimate";
import { AREA_MODELS, type FittedArea } from "./areaModelData";
import type { CountyRecord } from "./countyRecord";

/** Past this the sales behind it are too old to show a price from: refit with bench/area-model.ts. */
export const STALE_DAYS = 180;

export function withEstimate(r: CountyRecord, today = new Date(), models: Record<string, FittedArea> = AREA_MODELS): CountyRecord {
  const [kind, market] = r.ref.split("|"), m = kind === "p" ? models[market] : undefined;
  if (!m || !r.countyValue || !/^residential/i.test(r.kind ?? "") || r.countyValue < m.minValue || r.countyValue > m.maxValue) return r;
  if (today.getTime() - Date.parse(m.asOf) > STALE_DAYS * 864e5) return r;
  const e = estimateFrom(m, r.zip, r.countyValue);
  return e ? { ...r, estimate: { ...e, asOf: m.asOf, typicalMiss: m.grade.medianError } } : r;
}
