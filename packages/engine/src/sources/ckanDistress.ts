/**
 * Distress records from a CKAN DataStore (the open data portal of Pittsburgh and Allegheny County), as settings (Beacon;
 * project doc "Distress Sources"). The same rules as `arcDistress.ts`, which reads each row: property records only, one
 * row per (market, kind, record_key) in `market_distress`, no names of people, amounts and dates as the source states
 * them. Nothing here is read by Scout, by a value, a max offer or a screen.
 * An entry goes in only after its columns and terms were read from the dataset's own page.
 */
import { distressColumns, type DistressColumns } from "./arcDistress";

export interface CkanDistress extends DistressColumns {
  /** Loader source id, saved in `market_distress.source`: "<market>-<what>". */
  id: string;
  market: string;
  state: string;
  label: string;
  /** The portal's SQL address, ending in "/datastore_search_sql". */
  api: string;
  /** The DataStore resource id. */
  resource: string;
  page: number;
  /** An SQL filter, when only part of the table is distress. */
  where?: string;
  restDays?: number;
  terms: string;
  /** The day the columns and terms were read from the dataset's own page. */
  checked: string;
}

export const CKAN_DISTRESS_LIST: CkanDistress[] = [
  {
    // Read Jan 1, 2027: liens filed since Jan 1, 2025, satisfied ones included; about 149,000 of the 2.17 million since
    // 1995. The publisher says the docket number alone repeats: number, tax year and kind of lien together are one
    // lien. The PIN is part of the key too, so 86 liens filed without one are left out. Water and sewer liens are never
    // asked for. The amount is the tax when the lien was filed, not what is owed today. Left out: `assignee`.
    id: "pa-allegheny-tax-liens", market: "pa-allegheny", state: "PA", kind: "tax_delinquent",
    label: "Allegheny County Department of Court Records tax liens filed since 2025 (WPRDC)",
    api: "https://data.wprdc.org/api/3/action/datastore_search_sql", resource: "65d0d259-3e58-49d3-bebb-80dc75f61245", page: 1000, restDays: 30,
    where: "filing_date>='2025-01-01' AND lien_description<>'Pgh Water & Sewer Tax Lien'",
    fields: { key: ["pin", "dtd", "tax_year", "lien_description"], parcel: "pin", date: "filing_date", amount: "amount", status: "satisfied" },
    statusWords: { true: "satisfied", false: "not satisfied" },
    keep: ["tax_year", "lien_description", "municipality", "last_docket_entry"],
    terms: "Creative Commons CC0 (the dataset's license); the portal's robots.txt welcomes scripts and applications on its API",
    checked: "2027-01-01",
  },
];

/** A page of a DataStore table: only the columns the entry names, by the table's own row number. */
export function ckanDistressPageUrl(c: CkanDistress, after: number): string {
  const cols = ["_id", ...distressColumns(c)].map((k) => `"${k}"`).join(",");
  const sql = `SELECT ${cols} FROM "${c.resource}" WHERE ${c.where ? `(${c.where}) AND ` : ""}_id>${after} ORDER BY _id LIMIT ${c.page}`;
  return `${c.api}?${new URLSearchParams({ sql })}`;
}
