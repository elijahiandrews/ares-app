// Puts the area estimate on a county record. Most places start from the value already on the record; Fulton's model fits
// the county's values of one year, so that year's value is asked for first (one house, one short request, no names).
import { AREA_MODELS } from "../../../packages/engine/src/areaModelData";
import type { CountyRecord } from "../../../packages/engine/src/countyRecord";
import { modelIdOf, withEstimate } from "../../../packages/engine/src/recordEstimate";

/** Finished tax digests (Fulton County Board of Assessors, public ArcGIS layers): the model's year, and the newest one. */
const FULTON = "https://services1.arcgis.com/AQDHTHDrZzfsFsB5/arcgis/rest/services";
const DIGESTS: Record<string, { year: number; base: string; newest: string }> = {
  "ga-fulton": { year: 2025, base: `${FULTON}/Tax_Parcels_2025/FeatureServer/0/query`, newest: `${FULTON}/Tax_Parcels_2026/FeatureServer/1/query` },
};

/** The county's value for one house in one digest; null when it isn't one house with a building there. */
async function valueIn(url: string, parcel: string, f: typeof fetch): Promise<number | null> {
  // the county writes "17 0074  LL0428" with two spaces; a record that came through the address search has one
  const ids = [...new Set([parcel, parcel.replace(/\s+/g, " "), parcel.replace(/\s+LL/, "  LL")])].map((x) => `'${x}'`).join(",");
  const q = new URLSearchParams({ where: `ParcelID IN (${ids}) AND ImprAppr>0 AND LUCode IN ('101','106','107')`, outFields: "TotAppr", returnGeometry: "false", resultRecordCount: "2", f: "json" });
  const res = await f(`${url}?${q}`, { signal: AbortSignal.timeout(3_500) });
  const rows = res.ok ? ((await res.json()) as { features?: { attributes: { TotAppr?: number } }[] }).features ?? [] : [];
  return rows.length === 1 ? Number(rows[0].attributes.TotAppr) || null : null;
}

export async function estimated(r: CountyRecord, f: typeof fetch = fetch): Promise<CountyRecord> {
  const id = modelIdOf(r.ref), year = id ? AREA_MODELS[id]?.valueYear : undefined;
  if (!year) return withEstimate(r);
  const d = DIGESTS[id!], parcel = r.parcelId ?? "";
  if (d?.year !== year || !/^[\w -]+$/.test(parcel)) return r;
  try {
    // a saved lead has no county value on it: read the newest too, so a house rebuilt since is caught (`withEstimate`)
    const [base, newest] = await Promise.all([valueIn(d.base, parcel, f), r.countyValue ?? valueIn(d.newest, parcel, f)]);
    return base && newest ? withEstimate({ ...r, countyValue: newest }, new Date(), AREA_MODELS, base) : r;
  } catch {
    return r; // the record stands on its own without it
  }
}
