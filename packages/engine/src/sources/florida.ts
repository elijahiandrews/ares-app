/**
 * Florida, all 67 counties: the Department of Revenue's free statewide tax roll (NAL) and sale file (SDF),
 * filtered in CI by tools/ingest/florida_dor.py. Rows here are that job's output (fl_parcels / fl_sales).
 * - Value is the county's "just value" (Florida's assessed market value, which by law nets out ~15% costs of sale,
 *   so it runs below asking prices).
 * - The sale file names no buyer, but a parcel's latest sale on the roll matches its current owner, so that
 *   owner is the buyer of that sale. Older sales of the same parcel get no buyer.
 * - There are no coordinates in these files; nearness is judged by ZIP code.
 */
import type { LandDeal, LandParcel } from "../land";
import { normalizeBuyer } from "../buyers";

/** Florida DOR county numbers (alphabetical, from 11) for the counties named in the files. */
export const FL_COUNTIES: Record<string, string> = {
  "11": "Alachua", "12": "Baker", "13": "Bay", "14": "Bradford", "15": "Brevard", "16": "Broward", "17": "Calhoun",
  "18": "Charlotte", "19": "Citrus", "20": "Clay", "21": "Collier", "22": "Columbia", "23": "Miami-Dade", "24": "DeSoto",
  "25": "Dixie", "26": "Duval", "27": "Escambia", "28": "Flagler", "29": "Franklin", "30": "Gadsden", "31": "Gilchrist",
  "32": "Glades", "33": "Gulf", "34": "Hamilton", "35": "Hardee", "36": "Hendry", "37": "Hernando", "38": "Highlands",
  "39": "Hillsborough", "40": "Holmes", "41": "Indian River", "42": "Jackson", "43": "Jefferson", "44": "Lafayette",
  "45": "Lake", "46": "Lee", "47": "Leon", "48": "Levy", "49": "Liberty", "50": "Madison", "51": "Manatee", "52": "Marion",
  "53": "Martin", "54": "Monroe", "55": "Nassau", "56": "Okaloosa", "57": "Okeechobee", "58": "Orange", "59": "Osceola",
  "60": "Palm Beach", "61": "Pasco", "62": "Pinellas", "63": "Polk", "64": "Putnam", "65": "St. Johns", "66": "St. Lucie",
  "67": "Santa Rosa", "68": "Sarasota", "69": "Seminole", "70": "Sumter", "71": "Suwannee", "72": "Taylor", "73": "Union",
  "74": "Volusia", "75": "Wakulla", "76": "Walton", "77": "Washington",
};

/** DOR use code -> plain kind. Government, institutional, utility and right-of-way codes return null (not for sale). */
export function flUse(code: string | null | undefined): { kind: string; vacant: boolean } | null {
  const c = Number((code ?? "").trim());
  if (!Number.isFinite(c)) return { kind: "UNKNOWN", vacant: false };
  if (c === 0) return { kind: "RESIDENTIAL-VACANT", vacant: true };
  if (c === 4 || c === 5) return { kind: "CONDOMINIUM", vacant: false };
  if (c === 3 || c === 8) return { kind: "MULTIFAMILY", vacant: false };
  if (c >= 1 && c <= 9) return { kind: "RESIDENTIAL-IMPROVED", vacant: false };
  if (c === 10) return { kind: "COMMERCIAL-VACANT", vacant: true };
  if (c >= 11 && c <= 39) return { kind: "COMMERCIAL-IMPROVED", vacant: false };
  if (c === 40) return { kind: "INDUSTRIAL-VACANT", vacant: true };
  if (c >= 41 && c <= 49) return { kind: "INDUSTRIAL-IMPROVED", vacant: false };
  if (c >= 50 && c <= 69) return { kind: "AGRICULTURAL", vacant: true };
  if (c === 70) return { kind: "INSTITUTIONAL-VACANT", vacant: true };
  if (c === 99) return { kind: "ACREAGE-NOT-AGRICULTURAL", vacant: true };
  return null; // 71-98: churches, schools, hospitals, government, utilities, rights-of-way, water
}

/** A row of fl_parcels.csv (strings as written by the job). */
export interface FlParcelRow {
  county_no: string; parcel_id: string; address: string; city: string; zip: string; use_code: string;
  just_value: string; land_value: string; year_built: string; eff_year_built?: string; living_sqft: string; land_sqft: string;
  owner: string; owner_addr1: string; owner_addr2?: string; owner_city: string; owner_state: string; owner_zip: string;
  last_sale_price: string; last_sale_year: string; last_sale_month: string; last_sale_qual?: string; roll_year: string;
}
/** A row of fl_sales.csv. */
export interface FlSaleRow {
  county_no: string; parcel_id: string; sale_price: string; sale_year: string; sale_month: string; qual_code: string;
  multi_parcel?: string; or_book?: string; or_page?: string; clerk_no?: string;
}

const US_STATES: Record<string, string> = {
  ALABAMA: "AL", ALASKA: "AK", ARIZONA: "AZ", ARKANSAS: "AR", CALIFORNIA: "CA", COLORADO: "CO", CONNECTICUT: "CT", DELAWARE: "DE",
  "DISTRICT OF COLUMBIA": "DC", FLORIDA: "FL", GEORGIA: "GA", HAWAII: "HI", IDAHO: "ID", ILLINOIS: "IL", INDIANA: "IN", IOWA: "IA",
  KANSAS: "KS", KENTUCKY: "KY", LOUISIANA: "LA", MAINE: "ME", MARYLAND: "MD", MASSACHUSETTS: "MA", MICHIGAN: "MI", MINNESOTA: "MN",
  MISSISSIPPI: "MS", MISSOURI: "MO", MONTANA: "MT", NEBRASKA: "NE", NEVADA: "NV", "NEW HAMPSHIRE": "NH", "NEW JERSEY": "NJ",
  "NEW MEXICO": "NM", "NEW YORK": "NY", "NORTH CAROLINA": "NC", "NORTH DAKOTA": "ND", OHIO: "OH", OKLAHOMA: "OK", OREGON: "OR",
  PENNSYLVANIA: "PA", "RHODE ISLAND": "RI", "SOUTH CAROLINA": "SC", "SOUTH DAKOTA": "SD", TENNESSEE: "TN", TEXAS: "TX", UTAH: "UT",
  VERMONT: "VT", VIRGINIA: "VA", WASHINGTON: "WA", "WEST VIRGINIA": "WV", WISCONSIN: "WI", WYOMING: "WY", "PUERTO RICO": "PR",
};

/**
 * The owner's mailing state as a 2-letter code. Full state names are converted; anything else filled in
 * (a province, a country) is a foreign address, returned as "XX" so it counts as out of state. Blank stays unknown.
 */
export function flOwnerState(raw: string | undefined): string | null {
  const s = (raw ?? "").replace(/\s+/g, " ").trim().toUpperCase();
  if (!s) return null;
  if (/^[A-Z]{2}$/.test(s)) return s;
  return US_STATES[s] ?? "XX";
}

const n = (v: string | undefined) => (v == null || v === "" ? 0 : Number(v) || 0);
const clean = (s?: string) => (s ?? "").replace(/\s+/g, " ").trim();
const usd = (v: number) => `$${Math.round(v).toLocaleString("en-US")}`;
const pad = (m: number) => String(m).padStart(2, "0");

export function floridaParcel(r: FlParcelRow): LandParcel | null {
  const use = flUse(r.use_code);
  const jv = n(r.just_value);
  if (!use || jv <= 0 || !clean(r.owner)) return null;
  const county = FL_COUNTIES[r.county_no] ?? `county ${r.county_no}`;
  const st = clean(r.owner_state).toUpperCase();
  const mailing = [r.owner_addr1, r.owner_addr2, r.owner_city, st, r.owner_zip].map(clean).filter(Boolean).join(", ");
  const saleYear = n(r.last_sale_year), saleMonth = n(r.last_sale_month);
  return {
    parcelId: `${r.county_no}-${clean(r.parcel_id)}`,
    address: [clean(r.address), clean(r.city)].filter(Boolean).join(", "),
    zip: clean(r.zip).slice(0, 5),
    owner: clean(r.owner),
    careOf: null,
    mailing: mailing || null,
    ownerState: flOwnerState(r.owner_state),
    propertyClass: use.kind,
    use: `Florida use code ${clean(r.use_code)}`,
    zoning: null,
    improved: !use.vacant,
    acres: Math.round((n(r.land_sqft) / 43_560) * 1000) / 1000,
    assessed: jv,
    landValue: n(r.land_value),
    taxable: true,
    lastSaleDate: saleYear ? `${saleYear}-${pad(saleMonth || 1)}-01` : null,
    lastSalePrice: n(r.last_sale_price) > 100 ? n(r.last_sale_price) : null,
    floodZone: null,
    historicDistrict: null,
    nez: null,
    relatedParcelId: null,
    lat: null,
    lng: null,
    marketValue: jv,
    marketValueSource: `${county} County just value ${usd(jv)} (Florida ${clean(r.roll_year) || "tax"} roll)`,
    market: `florida:${r.county_no}`,
    marketState: "FL",
    yearBuilt: n(r.year_built) || null,
  };
}

/**
 * Deals from the sale file. The buyer is the parcel's owner on the roll when that owner's latest sale is this sale
 * (same year and month and price); otherwise the buyer isn't known and the sale is left out of developer ranking.
 * Sales the appraiser coded as not qualified (anything but "01") still count as purchases: developers often buy
 * assemblages that are coded unqualified because they span parcels.
 */
export function floridaDeals(sales: FlSaleRow[], parcels: Map<string, FlParcelRow>, minPrice = 1_000_000): LandDeal[] {
  const deals = new Map<string, LandDeal>();
  for (const s of sales) {
    const price = n(s.sale_price);
    if (price < minPrice) continue;
    const key = `${s.county_no}-${clean(s.parcel_id)}`;
    const p = parcels.get(key);
    if (!p || n(p.last_sale_year) !== n(s.sale_year) || n(p.last_sale_month) !== n(s.sale_month) || Math.abs(n(p.last_sale_price) - price) > 1) continue;
    const buyer = normalizeBuyer(clean(p.owner));
    if (!buyer) continue;
    const date = `${n(s.sale_year)}-${pad(n(s.sale_month) || 1)}-01`;
    const dk = s.clerk_no ? `${s.county_no}:${s.clerk_no}` : `${buyer}|${date}|${price}`;
    const d = deals.get(dk) ?? {
      date, price, buyer, seller: "", parcels: [], addresses: [], propertyClass: flUse(p.use_code)?.kind ?? "UNKNOWN",
      multiParcel: (s.multi_parcel ?? "").trim() !== "" && (s.multi_parcel ?? "").trim() !== "0", lat: null, lng: null,
      zip: clean(p.zip).slice(0, 5),
    };
    if (!d.parcels.includes(key)) {
      d.parcels.push(key);
      if (p.address) d.addresses.push(clean(p.address));
    }
    deals.set(dk, d);
  }
  return [...deals.values()].sort((a, b) => b.date.localeCompare(a.date));
}
