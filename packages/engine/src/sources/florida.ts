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
import type { Sale } from "../types";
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
    ownerState: st.length === 2 ? st : null,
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

/**
 * Florida home sales at every price, from the state's own parcel layer (FGIO "Florida Statewide Parcels", which carries
 * the Department of Revenue tax roll, NAL). Each parcel has up to two sales from the roll's last two calendar years, with
 * the appraiser's qualification code, a multi-parcel code and a vacant / improved code. Columns read from the layer's own
 * page Dec 23, 2026; codes from the Department's 2025 NAL user's guide and its qualification code manual (Oct 2025).
 * - Codes 01 and 02 are the arm's-length sales the state uses in its ratio studies. Every other code is kept as a
 *   recorded sale but marked not arm's length.
 * - One deed over several parcels repeats its whole price on each parcel, so it is saved once, under the deed.
 * - The roll gives a sale's month, not its day: the date is the first of the month.
 * - $2M and up is left out: `florida:*` in market_deals already holds those sales and the nightly analysis reads both.
 */
export const FL_SALES_LAYER = "https://services9.arcgis.com/Gh9awoU677aKree0/arcgis/rest/services/Florida_Statewide_Cadastral/FeatureServer/0";
export const FL_SALES_PAGE = 2000;
const FL_SALE_MIN = 10_000;
const FL_SALE_MAX = 2_000_000;
/** DOR land use codes that are homes. */
const FL_HOME: Record<string, string> = { "001": "SINGLE FAMILY", "002": "MOBILE HOME", "004": "CONDOMINIUM", "005": "COOPERATIVE", "008": "2 TO 9 UNITS" };
const FL_SALE_COLS = (n: 1 | 2) => [`M_PAR_SAL${n}`, `QUAL_CD${n}`, `VI_CD${n}`, `SALE_PRC${n}`, `SALE_YR${n}`, `SALE_MO${n}`, `OR_BOOK${n}`, `OR_PAGE${n}`, `CLERK_NO${n}`, `S_CHNG_CD${n}`];

/** One page of homes with a priced sale since a date, by object id: big layers fail on deep offsets. */
export function floridaSalesPageUrl(afterId: number, sinceIso: string): string {
  const year = Number(sinceIso.slice(0, 4));
  const sale = (n: 1 | 2) => `(SALE_PRC${n}>=${FL_SALE_MIN} AND SALE_PRC${n}<${FL_SALE_MAX} AND SALE_YR${n}>=${year})`;
  const p = new URLSearchParams({
    where: `DOR_UC IN (${Object.keys(FL_HOME).map((c) => `'${c}'`).join(",")}) AND (${sale(1)} OR ${sale(2)}) AND OBJECTID > ${afterId}`,
    outFields: ["OBJECTID", "CO_NO", "STATE_PAR_", "DOR_UC", "PHY_ADDR1", "PHY_ZIPCD", "ACT_YR_BLT", "TOT_LVG_AR", ...FL_SALE_COLS(1), ...FL_SALE_COLS(2)].join(","),
    // each parcel's centroid in degrees, so comps can be picked by distance
    returnGeometry: "false", returnCentroid: "true", outSR: "4326", orderByFields: "OBJECTID", resultRecordCount: String(FL_SALES_PAGE), f: "json",
  });
  return `${FL_SALES_LAYER}/query?${p}`;
}

/** A recorded sale; `deedKey` is set when the deed covers several parcels, and is the same on each of them. */
export type FloridaSale = Sale & { deedKey?: string };

/**
 * The home sales on a page since a date. No party is named: the layer has only today's owner. `points` are the rows'
 * locations in the same order; a deed over several parcels keeps the first parcel's.
 */
export function floridaHomeSales(rows: Record<string, unknown>[], sinceIso: string, today = new Date(), points: ({ lat: number; lng: number } | null)[] = []): FloridaSale[] {
  const text = (v: unknown) => String(v ?? "").replace(/\s+/g, " ").trim();
  const num = (v: unknown) => { const n = Number(v); return Number.isFinite(n) && n > 0 ? n : null; };
  const until = today.toISOString().slice(0, 10);
  const seen = new Set<string>();
  const out: FloridaSale[] = [];
  for (const [i, a] of rows.entries()) {
    const at = points[i] ?? null;
    const style = FL_HOME[text(a.DOR_UC)];
    const parcelId = text(a.STATE_PAR_);
    const address = text(a.PHY_ADDR1);
    if (!style || !parcelId || !address) continue;
    const zip = /^\d{5}$/.test(text(a.PHY_ZIPCD)) ? text(a.PHY_ZIPCD) : "";
    for (const n of [1, 2] as const) {
      const price = num(a[`SALE_PRC${n}`]);
      const year = num(a[`SALE_YR${n}`]);
      const month = num(a[`SALE_MO${n}`]);
      if (!price || price < FL_SALE_MIN || price >= FL_SALE_MAX || !year || !month || !Number.isInteger(year) || !Number.isInteger(month) || month > 12) continue;
      const saleDate = `${year}-${String(month).padStart(2, "0")}-01`;
      if (saleDate < sinceIso || saleDate > until) continue;
      if (text(a[`VI_CD${n}`]).toUpperCase() === "V") continue; // the price bought bare land, not the house there now
      const qual = text(a[`QUAL_CD${n}`]).padStart(2, "0");
      const bundled = /^[CD]$/i.test(text(a[`M_PAR_SAL${n}`])) || qual === "05";
      const record = text(a[`CLERK_NO${n}`]) || [text(a[`OR_BOOK${n}`]), text(a[`OR_PAGE${n}`])].filter(Boolean).join("-");
      const deedKey = bundled ? `deed:${text(a.CO_NO)}:${record}` : undefined;
      const key = `${deedKey ?? parcelId}|${saleDate}|${Math.round(price)}`;
      if (seen.has(key)) continue;
      seen.add(key);
      // 7 is a remodel; any other change code (split, combine, new construction...) means today's size isn't what sold
      const change = text(a[`S_CHNG_CD${n}`]);
      const resized = change !== "" && change !== "0" && change !== "7";
      out.push({
        address, zip, saleDate, price, sqft: bundled || resized ? null : num(a.TOT_LVG_AR), buyer: "", seller: "",
        armsLength: !bundled && (qual === "01" || qual === "02"), condition: "unknown", parcelId,
        facts: { yearBuilt: num(a.ACT_YR_BLT), style }, lat: at?.lat ?? null, lng: at?.lng ?? null, ...(deedKey ? { deedKey } : {}),
      });
    }
  }
  return out;
}
