import type { Sale } from "../types";

/**
 * City of Detroit open data (Office of the Assessor), ArcGIS feature services.
 * Free, refreshed by the city, no key needed. These are the sources the
 * A.R.E.S. prototype was validated on in ZIP 48202 (Nov 2026).
 */
export const DETROIT = {
  sales:
    "https://services2.arcgis.com/qvkbeam7Wirps6zC/ArcGIS/rest/services/assessor_property_sales_view/FeatureServer/0/query",
  parcels:
    "https://services2.arcgis.com/qvkbeam7Wirps6zC/ArcGIS/rest/services/parcel_file_current/FeatureServer/0/query",
} as const;

/** term_of_sale codes that mean a true market sale between strangers. */
const ARMS_LENGTH = /^(03|19)-/;
const BUSINESS = /\b(LLC|L L C|INC|CORP|CO|COMPANY|LTD|LP|TRUST|HOLDINGS|PROPERTIES|GROUP|INVESTMENTS?|CAPITAL|REALTY|VENTURES)\b/i;

export const isBusiness = (name: string) => BUSINESS.test(name);

/**
 * Renovated = an investor sold to a person (a flip reaching an end buyer).
 * As-is     = a business bought it (an investor purchase).
 */
export function classify(buyer: string, seller: string): Sale["condition"] {
  if (isBusiness(buyer)) return "as-is";
  if (isBusiness(seller)) return "renovated";
  return "unknown";
}

export function salesQueryUrl(zip: string, sinceIso: string): string {
  const where = `sale_date>=DATE '${sinceIso}' AND zip_code='${zip.replace(/\D/g, "")}'`;
  const p = new URLSearchParams({
    where,
    outFields:
      "parcel_id,address,sale_date,amt_sale_price,grantor,grantee,term_of_sale,property_class_description,zip_code",
    returnGeometry: "false",
    resultRecordCount: "2000",
    f: "json",
  });
  return `${DETROIT.sales}?${p}`;
}

export function floorAreaQueryUrl(parcelIds: string[]): string {
  const list = parcelIds.map((id) => `'${id.replace(/'/g, "")}'`).join(",");
  const p = new URLSearchParams({
    where: `parcel_id IN (${list})`,
    outFields: "parcel_id,total_floor_area,year_built",
    returnGeometry: "false",
    f: "json",
  });
  return `${DETROIT.parcels}?${p}`;
}

interface ArcgisSale {
  parcel_id: string;
  address: string;
  sale_date: number | string;
  amt_sale_price: number;
  grantor: string;
  grantee: string;
  term_of_sale: string;
  property_class_description?: string;
  zip_code: string;
}

const isoDate = (v: number | string) => new Date(v).toISOString().slice(0, 10);

/** Turn ArcGIS rows plus a parcel -> floor area map into engine Sales (residential only). */
export function toSales(
  rows: ArcgisSale[],
  floorArea: Record<string, number> = {},
): Sale[] {
  return rows
    .filter((r) => /RESIDENTIAL/i.test(r.property_class_description ?? "RESIDENTIAL"))
    .map((r) => ({
      address: r.address,
      zip: String(r.zip_code),
      saleDate: isoDate(r.sale_date),
      price: Number(r.amt_sale_price) || 0,
      sqft: floorArea[r.parcel_id] ?? null,
      buyer: r.grantee ?? "",
      seller: r.grantor ?? "",
      armsLength: ARMS_LENGTH.test(r.term_of_sale ?? ""),
      condition: classify(r.grantee ?? "", r.grantor ?? ""),
    }));
}

/** Fetch the last 12 months of sales in a Detroit ZIP, with floor areas joined in. */
export async function fetchDetroitSales(
  zip: string,
  today = new Date(),
  fetchImpl: typeof fetch = fetch,
): Promise<Sale[]> {
  const since = new Date(today);
  since.setFullYear(since.getFullYear() - 1);
  const res = await fetchImpl(salesQueryUrl(zip, isoDate(since.getTime())));
  if (!res.ok) throw new Error(`Detroit sales request failed: ${res.status}`);
  const body = (await res.json()) as { features?: { attributes: ArcgisSale }[]; error?: unknown };
  if (body.error || !body.features) throw new Error("Detroit sales service returned an error");
  const rows = body.features.map((f) => f.attributes);

  const ids = [...new Set(rows.map((r) => r.parcel_id))];
  const floorArea: Record<string, number> = {};
  for (let i = 0; i < ids.length; i += 100) {
    const r = await fetchImpl(floorAreaQueryUrl(ids.slice(i, i + 100)));
    if (!r.ok) continue; // missing sizes only drop those sales from valuation
    const b = (await r.json()) as { features?: { attributes: { parcel_id: string; total_floor_area: number } }[] };
    for (const f of b.features ?? []) {
      if (f.attributes.total_floor_area > 0) floorArea[f.attributes.parcel_id] = f.attributes.total_floor_area;
    }
  }
  return toSales(rows, floorArea);
}
