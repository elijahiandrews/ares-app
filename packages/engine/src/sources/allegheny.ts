/**
 * Allegheny County, PA (Pittsburgh) home sales: the county's sale records joined to its assessment roll, both on the
 * Western Pennsylvania Regional Data Center (CKAN, free, keyless; read Dec 28, 2026).
 *  - Sales, https://data.wprdc.org/dataset/real-estate-sales: every recorded transfer, one row per parcel on a deed.
 *  - Assessments, https://data.wprdc.org/dataset/property-assessments: one row per parcel, for its use, size and age.
 * Terms: both are CC0, and robots.txt says apps and scripts may use the API. It asks crawlers for ten seconds between requests.
 *
 * No buyer or seller: a county ordinance (3478-07) keeps names out of the files. Never add them from another source.
 */
import type { Sale } from "../types";

export const ALLEGHENY_SQL = "https://data.wprdc.org/api/3/action/datastore_search_sql";
const SALES = '"5bbe6c55-bce6-4edb-9d04-68edeb6bf7b1"';
const ROLL = '"9a1c60bd-f9f7-4aba-aeb7-af8c3aaa44e5"';
/** Rows asked for on a page. The most parcels seen on one deed is 83. */
export const ALLEGHENY_PAGE = 10_000;
/**
 * Sales the whole file held at the least. It had 511,495 on Dec 28, 2026 and only grows; while the portal writes it again
 * it is empty, then partly full for many minutes, and a page read then would end the pass early.
 */
export const ALLEGHENY_FULL = 505_000;
/** Below this a recorded price is nominal ($0 and $1 family transfers), as for New Jersey, New York City and Florida. */
export const ALLEGHENY_MIN_PRICE = 10_000;

/** Uses on the assessment roll that are homes. "MOBILE HOME (IN PARK)" is the home without its land. */
const HOMES = ["SINGLE FAMILY", "TOWNHOUSE", "ROWHOUSE", "CONDOMINIUM", "TWO FAMILY", "THREE FAMILY", "FOUR FAMILY", "MOBILE HOME", "MOBILE HOME (IN PARK)"];
/** Papers that aren't a new sale: corrective deed, confirmatory deed, memorandum of lease. Left out even when the deed they correct isn't in the file. */
const NOT_A_SALE = ["CO", "CF", "ML"];
/** The one code the county describes as "VALID SALE". */
const VALID = "0";

export type AlleghenyRow = Record<string, unknown>;
export type AlleghenySale = Sale & { deedKey: string };

/**
 * One page: every transfer since a day, rows of one deed one after another. Nominal rows come too, because a parcel
 * written up at $1 still shows that the deed covered more than the house.
 *
 * `again` marks a parcel's sale the file already has under another deed: the same day, or the same price within a year.
 * The county codes most of these 99 ("CORRECTIVE DEED / DUPLICATE SALE"), so those give way first, then the later deed.
 */
export function alleghenyPageUrl(sinceIso: string, offset: number): string {
  const rank = (t: string) => `(CASE WHEN ${t}."SALECODE" = '99' THEN 1 ELSE 0 END, ${t}."SALEDATE", ${t}."DEEDBOOK", ${t}."DEEDPAGE")`;
  const sql = `SELECT s."PARID", s."FULL_ADDRESS", s."PROPERTYZIP", s."SALEDATE", s."PRICE", s."DEEDBOOK", s."DEEDPAGE", s."SALECODE", s."INSTRTYP",
 a."USEDESC", a."FINISHEDLIVINGAREA", a."YEARBLT", a."LOTAREA", a."BEDROOMS", a."FULLBATHS", a."HALFBATHS", a."STORIES", a."STYLEDESC",
 EXISTS (SELECT 1 FROM ${SALES} o WHERE o."PARID" = s."PARID" AND o."PRICE" >= ${ALLEGHENY_MIN_PRICE} AND o."INSTRTYP" NOT IN (${NOT_A_SALE.map((x) => `'${x}'`).join(", ")})
  AND (o."DEEDBOOK", o."DEEDPAGE") <> (s."DEEDBOOK", s."DEEDPAGE")
  AND (o."SALEDATE" = s."SALEDATE" OR (o."PRICE" = s."PRICE" AND o."SALEDATE" BETWEEN s."SALEDATE" - 365 AND s."SALEDATE" + 365))
  AND ${rank("o")} < ${rank("s")}) AS again,
 (SELECT count(*) FROM ${SALES}) AS in_file
 FROM ${SALES} s LEFT JOIN ${ROLL} a ON a."PARID" = s."PARID"
 WHERE s."SALEDATE" >= '${sinceIso}'
 ORDER BY s."DEEDBOOK", s."DEEDPAGE", s."SALEDATE", s."PARID", s."PRICE", s."_id" LIMIT ${ALLEGHENY_PAGE} OFFSET ${offset}`;
  return `${ALLEGHENY_SQL}?${new URLSearchParams({ sql: sql.replace(/\n */g, " ") })}`;
}

const text = (v: unknown) => String(v ?? "").replace(/ +/g, " ").trim();
const num = (v: unknown): number | null => {
  const n = v == null || v === "" ? NaN : Number(v);
  return Number.isFinite(n) && n > 0 ? n : null;
};
const day = (v: unknown): string | null => {
  const iso = text(v).slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(iso) && Number.isFinite(Date.parse(`${iso}T00:00:00Z`)) ? iso : null;
};
/** Deed book and page. A row without both (blank or all zeros, mostly mobile homes) stands alone, under its parcel, day and price. */
const deed = (r: AlleghenyRow) => {
  const [b, p] = [text(r.DEEDBOOK), text(r.DEEDPAGE)];
  return /[^0]/.test(b) && /[^0]/.test(p) ? `deed:${b}-${p}` : `${text(r.PARID)}|${day(r.SALEDATE)}|${num(r.PRICE)}`;
};

/** The rows on an answer. The file is wiped and written again most days, so an answer with no rows, or from a file only partly written, is a failure, never the end. */
export function alleghenyRows(page: unknown): AlleghenyRow[] {
  const rows = (page as { result?: { records?: AlleghenyRow[] } } | null)?.result?.records;
  if (!Array.isArray(rows) || !rows.length) throw new Error("no rows in the answer");
  if (!(Number(rows[0].in_file) >= ALLEGHENY_FULL)) throw new Error(`the sales file is being written again (${rows[0].in_file} rows)`);
  return rows;
}

/** The rows of a page to read now: a full page can end in the middle of a deed, so its last deed waits for the next page. */
export function alleghenyWhole(rows: AlleghenyRow[]): AlleghenyRow[] {
  if (rows.length < ALLEGHENY_PAGE) return rows;
  const last = deed(rows[rows.length - 1]);
  let n = rows.length;
  while (n > 0 && deed(rows[n - 1]) === last) n--;
  return n > 0 ? rows.slice(0, n) : rows;
}

/** The sales on one deed number: usually one. Rows that share neither a day nor a price are different sales (a mistyped number). */
function salesOn(rows: AlleghenyRow[]): AlleghenyRow[][] {
  const out: AlleghenyRow[][] = [];
  for (const r of rows) {
    const same = out.filter((g) => g.some((x) => day(x.SALEDATE) === day(r.SALEDATE) || num(x.PRICE) === num(r.PRICE)));
    for (const g of same) out.splice(out.indexOf(g), 1);
    out.push([...same.flat(), r]);
  }
  return out;
}

/**
 * Home sales on a page, one per deed. The county repeats a deed's full price on every parcel in it, so a deed over
 * several parcels is one sale, shown by its first home, and never a market price for one house. Only the county's
 * valid-sale code is arm's length: sheriff sales, family transfers, bank and government sales are kept but not priced from.
 */
export function alleghenyHomeSales(rows: AlleghenyRow[], sinceIso: string, today = new Date()): AlleghenySale[] {
  const until = today.toISOString().slice(0, 10);
  const deeds = new Map<string, AlleghenyRow[]>();
  for (const r of rows) deeds.set(deed(r), [...(deeds.get(deed(r)) ?? []), r]);
  const out: AlleghenySale[] = [];
  for (const [key, all] of deeds) {
    for (const lots of salesOn(all)) {
      const homes = lots.filter((x) => {
        const [p, d] = [num(x.PRICE), day(x.SALEDATE)];
        return HOMES.includes(text(x.USEDESC)) && !NOT_A_SALE.includes(text(x.INSTRTYP)) && x.again !== true && text(x.PARID)
          && p != null && p >= ALLEGHENY_MIN_PRICE && d != null && d >= sinceIso && d <= until;
      });
      if (!homes.length) continue;
      // the newest day, then the highest price: the older rows of a deed leave the 24 months first, so its key never changes
      const r = homes.reduce((a, b) => {
        const [x, y] = [day(a.SALEDATE)!, day(b.SALEDATE)!];
        return y > x || (y === x && num(b.PRICE)! > num(a.PRICE)!) ? b : a;
      });
      const saleDate = day(r.SALEDATE)!;
      const zip = text(r.PROPERTYZIP);
      const built = num(r.YEARBLT);
      const size = num(r.FINISHEDLIVINGAREA);
      const one = lots.length === 1;
      // the roll describes the house standing today: built after the sale, it isn't what was sold
      const newer = built != null && built > Number(saleDate.slice(0, 4));
      out.push({
        deedKey: key.startsWith("deed:") ? `${key}|${saleDate}|${num(r.PRICE)}` : key,
        // "1 TEST ST, UNIT 5, PITTSBURGH, PA 15200": the last two parts are the city and the state with its ZIP
        address: text(r.FULL_ADDRESS).split(",").slice(0, -2).map((x) => x.trim()).join(", ") || text(r.PARID),
        zip: /^\d{5}$/.test(zip) ? zip : "", saleDate, price: num(r.PRICE)!, buyer: "", seller: "", condition: "unknown", parcelId: text(r.PARID),
        armsLength: one && !newer && text(r.SALECODE) === VALID,
        sqft: one && !newer && size != null && size >= 300 && size <= 15_000 ? size : null,
        facts: {
          yearBuilt: built, lotSqft: num(r.LOTAREA), beds: num(r.BEDROOMS), baths: (num(r.FULLBATHS) ?? 0) + 0.5 * (num(r.HALFBATHS) ?? 0) || null,
          stories: num(r.STORIES), style: text(r.STYLEDESC) || null,
        },
      });
    }
  }
  return out;
}
