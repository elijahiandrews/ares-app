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
  terms: string;
  /** The day the columns and terms were read from the dataset's own page. */
  checked: string;
}

/** Cook County PINs are 14 digits in `market_parcels`; Chicago writes them with dashes. Anything else stays as the source states it. */
export const cookPin = (id: string): string => {
  const digits = id.replace(/\D/g, "");
  return digits.length === 14 ? digits : id;
};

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
];

/** A page of a Socrata dataset: only the columns the entry names, in the dataset's own row order so pages never overlap. */
export function sodaDistressPageUrl(c: SodaDistress, offset: number): string {
  const p = new URLSearchParams({ $select: distressColumns(c).join(","), $order: ":id", $limit: String(c.page), $offset: String(offset) });
  if (c.where) p.set("$where", c.where);
  return `${c.resource}?${p}`;
}
