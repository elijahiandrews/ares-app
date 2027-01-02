/**
 * Distress records from public Socrata datasets, as settings (Beacon; project doc "Distress Sources"). The same rules
 * as `arcDistress.ts`, which reads each row: property records only, one row per (market, kind, record_key) in
 * `market_distress`, no names of people, amounts and dates as the source states them. Nothing here is read by Scout,
 * by a value, a max offer or a screen.
 * An entry goes in only after its columns and terms were read from the dataset's own page.
 */
import { distressColumns, type DistressColumns } from "./arcDistress";

export interface SodaDistress extends DistressColumns {
  /** Loader source id, saved in `market_distress.source`: "<market>-<what>". */
  id: string;
  /** The key the market's parcels or sales use, so records join to houses. */
  market: string;
  state: string;
  label: string;
  /** The dataset's resource address, ending in ".json". */
  resource: string;
  /** Rows asked for on a page. */
  page: number;
  /** A SoQL filter, when only part of the dataset is distress. */
  where?: string;
  /** Days between passes; 7 unless set. A file that no longer changes is read again rarely. */
  restDays?: number;
  terms: string;
  /** The day the columns and terms were read from the dataset's own page. */
  checked: string;
}

/** Cook County PINs are 14 digits in `market_parcels`; Chicago writes them with dashes. Anything else stays as the source states it. */
export const cookPin = (id: string): string => {
  const digits = id.replace(/\D/g, "");
  return digits.length === 14 ? digits : id;
};

/** `ny-statewide` ids are the town code (Buffalo is 140200) and 20 digits of section, block and lot; Buffalo writes the first 16. The few longer ones stay as stated. */
export const buffaloSbl = (id: string): string => (/^\d{16}$/.test(id) ? `140200${id}0000` : id);

/** Settings for every Socrata distress dataset read here. */
export const SODA_DISTRESS_LIST: SodaDistress[] = [
  {
    // Read Dec 25, 2026 from the dataset's own page: 20,786 rows, one per PIN (id and pin both unique), updated daily.
    // Land the City of Chicago owns, leases, has sold or no longer owns, with its status: sold and "Not City Owned"
    // rows are kept with that status. No column holds a person's name. ZIP is "0" on some rows (saved as null).
    id: "cook-chicago-city-land", market: "cook", state: "IL", kind: "land_bank",
    label: "City of Chicago City-Owned Land Inventory (Chicago Data Portal aksk-kvfp)",
    resource: "https://data.cityofchicago.org/resource/aksk-kvfp.json", page: 1000,
    fields: { key: "id", parcel: "pin", address: "address", zip: "zip_code", date: "date_of_acquisition", status: "property_status" },
    keep: ["managing_organization", "date_of_disposition", "sales_status", "sale_offering_status", "sale_offering_reason", "times_listed", "last_listed", "sq_ft", "land_value", "valuation_date", "zoning_classification", "grouped_parcels", "last_update"],
    parcelRule: cookPin,
    terms: "City of Chicago Data Terms of Use (chicago.gov/city/en/narr/foia/data_disclaimer.html): provided as is; no limit on automated or commercial use; an application that shows the data must carry the City's disclaimer; the user indemnifies the City",
    checked: "2026-12-25",
  },
  {
    // Read Dec 26, 2026 from the dataset's own page: 200,915 rows, the Cook County Treasurer's Annual Tax Sale for tax
    // years 2011 to 2014 (about 50,000 PINs a year), last changed Dec 6, 2016, so this is history, not a current list.
    // One row per PIN and tax year; 6 pairs are written two or three times with the same figures (kept once).
    // 64,534 rows sold at the sale, 136,381 not sold (those carry the amount forfeited). Every row has a PIN, with dashes.
    // The amount is the taxes and penalty offered at the sale. The file gives no sale date, address or ZIP: those stay
    // null, and the tax year is kept as stated in `data`. `classification` is the Assessor's property class (100 vacant
    // land, 2xx homes, 5xx commercial): land and commercial rows are kept. Left out: `buyer_name` (the tax buyer) and
    // `township_name` (a place, but its column name reads as a name).
    id: "cook-annual-tax-sale", market: "cook", state: "IL", kind: "tax_sale",
    label: "Cook County Treasurer Annual Tax Sale, tax years 2011 to 2014 (Cook County Open Data 55ju-2fs9)",
    resource: "https://datacatalog.cookcountyil.gov/resource/55ju-2fs9.json", page: 2000, restDays: 180,
    fields: { key: ["pin", "tax_sale_year"], parcel: "pin", amount: "total_tax_and_penalty_amount_offered", status: "sold_at_sale" },
    statusWords: { true: "sold at sale", false: "not sold at sale" },
    keep: ["tax_sale_year", "classification", "tax_amount_offered", "penalty_amount_offered", "cost", "total_amount_paid", "total_amount_forfeited", "winning_bid_percent"],
    parcelRule: cookPin,
    terms: "Cook County Terms of Use (cookcountyil.gov/terms-use): provided as is, no warranty; use must follow applicable laws and not violate third parties' rights; nothing forbids automated or commercial use of the data; the dataset states no license",
    checked: "2026-12-26",
  },
  {
    // Read Jan 1, 2027: 51,950 foreclosure filings (lis pendens) recorded Jan 2013 to Mar 27, 2015, when the file
    // stopped: history for a backtest, not a current list. The dataset also holds mortgages and quit claim deeds, which
    // are not asked for. One record per PIN and document. Corrected and amended filings are kept, named in the status.
    // No column holds a name. The amount is the recorded consideration, blank on almost every filing.
    id: "cook-foreclosure-filings-2013-2015", market: "cook", state: "IL", kind: "foreclosure",
    label: "Cook County Recorder of Deeds foreclosure filings, 2013 to March 2015 (Cook County Open Data 4f2q-h3b7)",
    resource: "https://datacatalog.cookcountyil.gov/resource/4f2q-h3b7.json", page: 1000, restDays: 180,
    where: "document_type like '%FORECLOS%'",
    fields: { key: ["pin", "document_number"], parcel: "pin", address: "street", zip: "zip_code", date: "recorded_date", amount: "consideration_amount", status: "document_type" },
    keep: ["execution_date", "city"],
    parcelRule: cookPin,
    terms: "Public Domain (the dataset's license)",
    checked: "2027-01-01",
  },
  {
    // Read Jan 1, 2027: 9,129 orders since 2012, updated daily, one per vacate order number. An order without a rescind
    // date has not been lifted (4,619). A few dates are in the future as the source states them.
    id: "ny-nyc-hpd-vacate-orders", market: "ny-nyc", state: "NY", kind: "condemned",
    label: "New York City Housing Preservation and Development, orders to repair or vacate (NYC Open Data tb8q-a3ar)",
    resource: "https://data.cityofnewyork.us/resource/tb8q-a3ar.json", page: 1000,
    fields: { key: "vacate_order_number", parcel: "bbl", address: ["house_number", "street_name"], zip: "postoce", date: "vacate_effective_date" },
    keep: ["primary_vacate_reason", "vacate_type", "actual_rescind_date", "number_of_vacated_units"],
    terms: "NYC Open Data (opendata.cityofnewyork.us): its FAQ says there are no restrictions on the use of Open Data; provided for information, no warranty",
    checked: "2027-01-01",
  },
  {
    // Read Jan 1, 2027: 88,882 violations written since 2022 and still active, one per `uniquekey`, updated daily.
    // Older active ones (31,000, back to 2016) are left out because nobody can tell which are still true.
    // `propclass` is the state's property class (210, 220 and 230 are one to three family houses); commercial rows are
    // kept. Left out: the inspector, the comments and the census, neighborhood and police columns.
    id: "ny-statewide-buffalo-violations", market: "ny-statewide", state: "NY", kind: "code_violation",
    label: "City of Buffalo Permit and Inspection Services, active code violations (Open Data Buffalo ivrf-k9vm)",
    resource: "https://data.buffalony.gov/resource/ivrf-k9vm.json", page: 1000, restDays: 14,
    where: "status='ACTIVE' and date>='2022-01-01'",
    fields: { key: "uniquekey", parcel: "sbl", address: "address", zip: "zip", date: "date", status: "status" },
    keep: ["case_number", "case_type", "code", "code_section", "description", "propclass"],
    parcelRule: buffaloSbl,
    terms: "Public Domain, U.S. government work (the dataset's license); no warranty",
    checked: "2027-01-01",
  },
];

/** A page of a Socrata dataset: only the columns the entry names, in the dataset's own row order so pages never overlap. */
export function sodaDistressPageUrl(c: SodaDistress, offset: number): string {
  const p = new URLSearchParams({ $select: distressColumns(c).join(","), $order: ":id", $limit: String(c.page), $offset: String(offset) });
  if (c.where) p.set("$where", c.where);
  return `${c.resource}?${p}`;
}
