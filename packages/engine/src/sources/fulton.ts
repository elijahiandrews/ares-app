// Fulton County (Atlanta), GA home sales and house sizes (2026-12-28, Elijah: "continue with fulton").
//
// Sales: the Board of Assessors' yearly Sales Ratio Report, a PDF a person saves from fultonassessor.org (the site refuses
// automated downloads; don't work around it). `packages/rellm/bench/fulton-sales.ts` turns the reports into the pages under
// `data/ga-fulton-sales/`: address, parcel, day, price, size, year built. The reports name no one.
// Sizes: the county's building file, one house at a time. Its area is the ground floor, so a two-story house is scaled by
// what 2023's sold houses showed; it still tends to run small (finished basements are left out), which prices low, not high.
//
// Kept apart from the engine index so only the bundles that use it change.
import type { Sale } from "../types";

export const FULTON_PAGES = 4;
export const fultonPageUrl = (n: number) => `https://raw.githubusercontent.com/elijahiandrews/ares-app/foundations/data/ga-fulton-sales/${n}.json`;
export const FULTON_BUILDINGS = "https://services1.arcgis.com/AQDHTHDrZzfsFsB5/arcgis/rest/services/Structure_Footprints/FeatureServer/0/query";

/** The ZIPs that are mainly Fulton's. 30306, 30307, 30316, 30317, 30319, 30324 and 30338
 * are shared with DeKalb, whose houses have no graded value: a Fulton house there keeps the area Estimate. */
export const FULTON_ZIPS = ["30004", "30005", "30009", "30022", "30075", "30076", "30097", "30213", "30268", "30291", "30296", "30305", "30308", "30309", "30310", "30311", "30312", "30314", "30315", "30318", "30327", "30328", "30331", "30337", "30342", "30344", "30349", "30350", "30354"];

/** The county writes "17 0074  LL0428" with two spaces, "14 001500100598" with one and "09F070000335727" with none. */
export function fultonParcelId(raw: string): string {
  const s = raw.replace(/\s+/g, "").toUpperCase();
  const m = s.match(/^(\d\d)(F?)(.+)$/);
  if (!m) return raw.trim();
  const ll = m[3].match(/^(\d{4})(LL\d+)$/);
  return `${m[1]}${m[2] || " "}${ll ? `${ll[1]}  ${ll[2]}` : m[3]}`;
}

/** [parcel, address, zip, day, price, square feet, year built, lat, lng] */
export type FultonRow = [string, string, string, string, number, number, number | null, number, number];
export const fultonSales = (page: unknown): Sale[] => (Array.isArray(page) ? (page as FultonRow[]) : []).map(([parcelId, address, zip, saleDate, price, sqft, yearBuilt, lat, lng]) => ({
  parcelId, address, zip, saleDate, price, sqft, lat, lng, buyer: "", seller: "", armsLength: true, condition: "unknown", facts: { yearBuilt, style: "SINGLE FAMILY" },
}));

/** Living area for each square foot of the building file's area, by stories: medians of 2023's sold houses. */
export const FULTON_PER_AREA: Record<number, number> = { 1: 1, 2: 2.38 };
export interface FultonBuilding { ParcelID?: string | null; AreaSqFt?: number | null; Stories?: number | null; YearBuilt?: string | number | null }
/** One house's size from the buildings on its lot; null when there isn't exactly one, or its stories were never tested. */
export function fultonSize(rows: FultonBuilding[]): { sqft: number; yearBuilt: number | null } | null {
  const real = rows.filter((r) => Number(r.AreaSqFt) > 0);
  const k = real.length === 1 ? FULTON_PER_AREA[Number(real[0].Stories)] : undefined;
  if (!k) return null;
  const sqft = Math.round(Number(real[0].AreaSqFt) * k), year = Number(real[0].YearBuilt);
  return sqft >= 400 && sqft <= 10_000 ? { sqft, yearBuilt: year > 1700 ? year : null } : null;
}
