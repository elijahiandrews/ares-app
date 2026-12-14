import type { HouseFacts, Sale } from "../types";

/**
 * Cook County, Illinois (Chicago and suburbs): Cook County Assessor open data (Socrata), free, no key needed.
 * Sales back to 1999, house characteristics (year built, building and land sq ft, beds, baths, construction quality,
 * condition), parcel centroids; City of Chicago building permits with reported cost. Join key: the 14-digit PIN.
 */
export const COOK_HOMES = {
  sales: "https://datacatalog.cookcountyil.gov/resource/wvhk-k5uv.json",
  chars: "https://datacatalog.cookcountyil.gov/resource/x54s-btds.json",
  universe: "https://datacatalog.cookcountyil.gov/resource/pabr-t5kh.json",
  /** Parcel addresses (situs), by PIN and year. */
  addresses: "https://datacatalog.cookcountyil.gov/resource/3723-97qp.json",
  chicagoPermits: "https://data.cityofchicago.org/resource/ydr8-5enu.json",
} as const;

/** City of Chicago townships (the Assessor's "City" triad). */
export const CHICAGO_TOWNSHIPS = ["70", "71", "72", "73", "74", "75", "76", "77"];

/** Single-family and townhouse classes (2-6 flats and condos are left out of house comps). */
const HOUSE_CLASS = /^2(0[2-9]|10|34|78|95)$/;

export const pin14 = (pin: string | number | null | undefined) => String(pin ?? "").replace(/\D/g, "").padStart(14, "0");

export interface CookSaleRow {
  pin: string; sale_date: string; sale_price: string | number; class: string; township_code?: string;
  seller_name?: string; buyer_name?: string; deed_type?: string; is_multisale?: boolean | string;
  sale_filter_same_sale_within_365?: boolean | string; sale_filter_less_than_10k?: boolean | string; sale_filter_deed_type?: boolean | string;
}
export interface CookCharRow {
  pin: string; year?: string | number; card?: string | number; char_yrblt?: string | number; char_bldg_sf?: string | number; char_land_sf?: string | number;
  char_beds?: string | number; char_fbath?: string | number; char_hbath?: string | number; char_cnst_qlty?: string; char_type_resd?: string;
}
export interface CookUniverseRow { pin: string; lat?: string | number; lon?: string | number; zip_code?: string }

const truthy = (v: unknown) => v === true || v === "true" || v === "1" || v === 1;
const num = (v: unknown) => {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : null;
};

/** Cook construction quality: 1 deluxe, 2 average, 3 poor in the Assessor's coding; turned into 1 low .. 3 high. */
function quality(q?: string): number | null {
  const n = Number(q);
  if (n === 1) return 3;
  if (n === 2) return 2;
  if (n === 3) return 1;
  return null;
}

export function cookFacts(c: CookCharRow): HouseFacts {
  const full = num(c.char_fbath) ?? 0, half = num(c.char_hbath) ?? 0;
  const t = String(c.char_type_resd ?? "");
  return {
    yearBuilt: num(c.char_yrblt),
    lotSqft: num(c.char_land_sf),
    beds: num(c.char_beds),
    baths: full || half ? full + 0.5 * half : null,
    stories: /^1/.test(t) ? 1 : /^2/.test(t) ? 2 : /^3/.test(t) ? 3 : null,
    quality: quality(c.char_cnst_qlty),
    style: t || null,
  };
}

/**
 * Cook rows to engine Sales: house classes only, one row per PIN and date, arm's length when none of the Assessor's
 * filters flag it and it isn't a multi-parcel deed. Size and details come from the characteristics (first card).
 */
export function cookToSales(rows: CookSaleRow[], chars: Map<string, CookCharRow>, places: Map<string, CookUniverseRow>): Sale[] {
  const seen = new Set<string>();
  const out: Sale[] = [];
  for (const r of rows) {
    if (!HOUSE_CLASS.test(String(r.class))) continue;
    const pin = pin14(r.pin);
    const date = String(r.sale_date).slice(0, 10);
    const key = `${pin}|${date}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const c = chars.get(pin);
    const at = places.get(pin);
    const arms = !truthy(r.is_multisale) && !truthy(r.sale_filter_same_sale_within_365) && !truthy(r.sale_filter_less_than_10k) && !truthy(r.sale_filter_deed_type);
    out.push({
      address: pin, // houses are matched by PIN in Cook; no street address in the sales file
      zip: String(at?.zip_code ?? "").slice(0, 5),
      saleDate: date,
      price: Number(r.sale_price) || 0,
      sqft: c ? num(c.char_bldg_sf) : null,
      buyer: r.buyer_name ?? "",
      seller: r.seller_name ?? "",
      armsLength: arms,
      condition: "unknown",
      lat: num(at?.lat),
      lng: at?.lon != null ? Number(at.lon) || null : null,
      parcelId: pin,
      facts: c ? cookFacts(c) : undefined,
    });
  }
  return out;
}
