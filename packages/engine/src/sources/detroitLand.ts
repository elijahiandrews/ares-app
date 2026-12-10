/**
 * Developer land: county queries for high-value Detroit parcels and $1M+ deeds.
 * Same free City of Detroit services as sources/detroit.ts; citywide, not per ZIP
 * (there are only ~900 parcels assessed at $1M+, so one pass covers the city).
 */
import { DETROIT, centerOf } from "./detroit";
import { groupDeals, toLandParcel, type LandDeal, type LandParcel } from "../land";

export const LAND_PARCEL_FIELDS =
  "parcel_id,address,zip_code,taxpayer_1,taxpayer_2,taxpayer_address,taxpayer_city,taxpayer_state,taxpayer_zip_code," +
  "property_class_description,use_code_description,zoning_district,is_improved,tax_status_description," +
  "amt_assessed_value,amt_land_value,total_acreage,sale_date,amt_sale_price,nez_district,local_historic_district,fema_flood_zone,related_parcel_id";

const SALE_FIELDS =
  "parcel_id,address,sale_date,amt_sale_price,grantor,grantee,term_of_sale,property_class_description,zip_code,latitude,longitude";

const isoDay = (d: Date) => d.toISOString().slice(0, 10);
const q = (url: string, params: Record<string, string>) => `${url}?${new URLSearchParams({ f: "json", ...params })}`;

/**
 * Parcels that could be part of a $minValue site: anything assessed at a share of it
 * (an owner's neighboring parcels add up), skipping houses and condos.
 * `shareOfMin` 0.25 = parcels worth a quarter of the target or more.
 */
export function landParcelsQueryUrl(minValue = 2_000_000, shareOfMin = 0.25): string {
  const minAssessed = Math.floor((minValue * shareOfMin) / 2); // assessed = 50% of market in Michigan
  return q(DETROIT.parcels, {
    where: `(amt_assessed_value>=${minAssessed} OR amt_land_value>=${minAssessed * 2}) AND tax_status_description='TAXABLE' AND amt_assessed_value>0 AND property_class_description NOT IN ('RESIDENTIAL-IMPROVED','RESIDENTIAL CONDOMINIUMS')`,
    outFields: LAND_PARCEL_FIELDS,
    returnGeometry: "true",
    outSR: "4326",
    resultRecordCount: "1000",
  });
}

/** Every parcel one owner holds (for assemblage), by the exact tax-roll name. */
export function ownerParcelsQueryUrl(owner: string): string {
  return q(DETROIT.parcels, {
    where: `taxpayer_1='${owner.replace(/'/g, "''")}'`,
    outFields: LAND_PARCEL_FIELDS,
    returnGeometry: "true",
    outSR: "4326",
    resultRecordCount: "1000",
  });
}

/** Recorded sales of $minPrice+ since a date, citywide. */
export function bigSalesQueryUrl(sinceIso: string, minPrice = 1_000_000): string {
  return q(DETROIT.sales, {
    where: `amt_sale_price>=${minPrice} AND sale_date>=DATE '${sinceIso}'`,
    outFields: SALE_FIELDS,
    returnGeometry: "false",
    resultRecordCount: "1000", // the sales service returns at most 1,000 per page
  });
}

type Feature = { attributes: Record<string, unknown>; geometry?: { rings?: number[][][]; x?: number; y?: number } };
type Page = { features?: Feature[]; exceededTransferLimit?: boolean; error?: unknown };

async function getPage(url: string, fetchImpl: typeof fetch): Promise<Page> {
  let last: unknown;
  for (let i = 0; i < 2; i++) {
    try {
      const r = await fetchImpl(url, { signal: AbortSignal.timeout(20000) });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const b = (await r.json()) as Page;
      if (b.error) throw new Error("service error");
      return b;
    } catch (e) {
      last = e;
      if (i === 0) await new Promise((res) => setTimeout(res, 800));
    }
  }
  throw new Error(`Detroit county service failed: ${last instanceof Error ? last.message : String(last)}`);
}

/** Page through a county query (the service returns at most one page per call). */
export async function getAll(url: string, fetchImpl: typeof fetch = fetch, orderBy = "parcel_id", maxPages = 50): Promise<Feature[]> {
  const out: Feature[] = [];
  for (let page = 0; page < maxPages; page++) {
    const b = await getPage(`${url}&orderByFields=${orderBy}&resultOffset=${out.length}`, fetchImpl);
    const rows = b.features ?? [];
    out.push(...rows);
    if (!b.exceededTransferLimit || !rows.length) break;
  }
  return out;
}

export const featuresToParcels = (features: Feature[]): LandParcel[] =>
  features.map((f) => toLandParcel(f.attributes, centerOf(f.geometry)));

/** Candidate parcels citywide plus every $1M+ deal in the last `years` years. */
export async function fetchDetroitLand(
  minValue = 2_000_000,
  today = new Date(),
  fetchImpl: typeof fetch = fetch,
  years = 3,
): Promise<{ parcels: LandParcel[]; deals: LandDeal[] }> {
  const since = new Date(today);
  since.setFullYear(since.getFullYear() - years);
  const [parcelRows, saleRows] = await Promise.all([
    getAll(landParcelsQueryUrl(minValue), fetchImpl),
    getAll(bigSalesQueryUrl(isoDay(since)), fetchImpl, "sale_id"), // a parcel can sell more than once: page by sale
  ]);
  return {
    parcels: featuresToParcels(parcelRows),
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    deals: groupDeals(saleRows.map((f) => f.attributes as any)),
  };
}
