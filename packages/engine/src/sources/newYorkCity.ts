/**
 * New York City home sales: two Department of Finance datasets on NYC Open Data (Socrata, free, keyless; read Dec 27, 2026).
 *  - Yearly, https://data.cityofnewyork.us/d/w2pb-icbu: 2016 to the last full year, replaced once a year.
 *  - Rolling, https://data.cityofnewyork.us/d/usep-8jbt: the last twelve months, replaced around the 15th of each month.
 * Terms: the city's FAQ (https://opendata.cityofnewyork.us/faq/) says "There are no restrictions on the use of Open Data";
 * the data comes with no warranty. robots.txt asks for a second between requests.
 *
 * What the files don't have: a valid-sale code, a buyer, a seller and a deed number. A co-op "sale" is a sale of shares.
 * Both files write a sale's borough, block, lot, address, date and price the same way, so a month in both lands on one row.
 */
import type { Sale } from "../types";

export const NYC_YEARLY = "https://data.cityofnewyork.us/resource/w2pb-icbu.json";
export const NYC_ROLLING = "https://data.cityofnewyork.us/resource/usep-8jbt.json";
/** Rows asked for on a page. A borough's busiest day is far smaller (see `nycWhole`). */
export const NYC_PAGE = 10_000;
/** Below this a recorded price is nominal ($0 and $10 family transfers), as for New Jersey and Florida. */
export const NYC_MIN_PRICE = 10_000;

/** Building class categories that are homes: one to three family houses, condo apartments and co-op apartments. */
const HOMES = ["01", "02", "03", "04", "09", "10", "12", "13", "15", "17"];
/** Houses: the only ones whose `gross_square_feet` is the home's own size. Condo and co-op rows have none. */
const HOUSES = ["01", "02", "03"];

const COLUMNS = [
  "borough", "block", "lot", "address", "zip_code", "building_class_category", "gross_square_feet", "year_built", "sale_price", "sale_date",
];

export type NycRow = Record<string, unknown>;
export type NycSale = Sale & { deedKey: string };

/**
 * One page. Every property type is asked for, not only homes: a parking space or an empty lot at the same price shows
 * that a home's price covered more than the home. Rows of one deed come one after another in this order.
 */
export function nycPageUrl(resource: string, sinceIso: string, offset: number): string {
  const select = resource === NYC_YEARLY ? [...COLUMNS, "latitude", "longitude"] : COLUMNS;
  const p = new URLSearchParams({
    $select: select.join(","),
    $where: `sale_date >= '${sinceIso}T00:00:00' AND sale_price >= ${NYC_MIN_PRICE}`,
    $order: "borough,sale_date,sale_price,block,lot,address,:id",
    $limit: String(NYC_PAGE), $offset: String(offset),
  });
  return `${resource}?${p}`;
}

const text = (v: unknown) => String(v ?? "").replace(/ +/g, " ").trim();
/** Numbers come as text, some with commas ("2,325"). Anything else is null. */
const num = (v: unknown): number | null => {
  const t = text(v).replace(/,/g, "");
  return /^-?\d+(\.\d+)?$/.test(t) ? Number(t) : null;
};

/** Same borough and day: the widest a deed, or a correction made the same day, can reach. Rows come in this order. */
const slot = (r: NycRow) => `${text(r.borough)}|${text(r.sale_date).slice(0, 10)}`;

/**
 * The rows of a page to read now. A full page can end in the middle of a deed, so its last borough and day are left for
 * the next page, which starts there.
 */
export function nycWhole(rows: NycRow[]): NycRow[] {
  if (rows.length < NYC_PAGE) return rows;
  const last = slot(rows[rows.length - 1]);
  let n = rows.length;
  while (n > 0 && slot(rows[n - 1]) === last) n--;
  return n > 0 ? rows.slice(0, n) : rows;
}

/**
 * Which rows are one deed. The city repeats a deed's full price on every lot or apartment in it and gives no deed number.
 * Measured on all 106,052 priced rows from Dec 2024 to Nov 2026, against pairs a week apart (which can't be one deed):
 *  - same block, day and price: 85,666 pairs on one day, 56 a week apart;
 *  - same borough and day at a price that isn't in whole thousands, different blocks: 7,745 pairs, 51 a week apart;
 *  - the same at $10 million or more in whole thousands: 153 pairs, 12 a week apart.
 * A smaller round price on different blocks is mostly chance (two $650,000 houses), so those stay separate sales.
 * Two co-op apartments in one block sold at one price on one day are counted once, even if they were two sales.
 */
function deedOf(r: NycRow, price: number): string {
  const wide = price % 1000 !== 0 || price >= 10_000_000;
  return `deed:${text(r.borough)}${wide ? "" : `-${text(r.block)}`}|${text(r.sale_date).slice(0, 10)}|${price}`;
}

/** Borough, block and lot as the city's ten-digit parcel number. For a co-op it is the building's. */
function bbl(r: NycRow): string | null {
  const [b, k, l] = [text(r.borough), text(r.block), text(r.lot)];
  return /^[1-5]$/.test(b) && /^\d{1,5}$/.test(k) && /^\d{1,4}$/.test(l) ? b + k.padStart(5, "0") + l.padStart(4, "0") : null;
}

/** A real day, or null. */
function day(v: unknown): string | null {
  const iso = text(v).slice(0, 10);
  const t = /^\d{4}-\d{2}-\d{2}$/.test(iso) ? Date.parse(`${iso}T00:00:00Z`) : NaN;
  return Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === iso ? iso : null;
}

/**
 * Home sales on a page, one per deed. A deed over several properties (two houses, or an apartment and its parking space)
 * is one sale, shown by its first home, and never a market price for one house. So is a home written up twice on one day
 * at two prices: a correction, but the file doesn't say of which, so the higher price is kept. A correction under another
 * date can't be told from a resale and stays a second sale.
 */
export function nycHomeSales(rows: NycRow[], sinceIso: string, today = new Date()): NycSale[] {
  const until = today.toISOString().slice(0, 10);
  const deeds = new Map<string, NycRow[]>();
  for (const r of rows) {
    const price = num(r.sale_price);
    const date = day(r.sale_date);
    if (price == null || price < NYC_MIN_PRICE || !date || date < sinceIso || date > until) continue;
    const key = deedOf(r, price);
    deeds.set(key, [...(deeds.get(key) ?? []), r]);
  }
  const out = new Map<string, NycSale>();
  for (const [deedKey, lots] of deeds) {
    const r = lots.find((x) => HOMES.includes(text(x.building_class_category).slice(0, 2)) && text(x.address) && bbl(x));
    if (!r) continue;
    const kind = text(r.building_class_category);
    const one = lots.length === 1;
    const size = num(r.gross_square_feet);
    const built = num(r.year_built);
    const zip = text(r.zip_code);
    const [lat, lng] = [num(r.latitude), num(r.longitude)];
    const home = `${bbl(r)}|${text(r.address)}|${day(r.sale_date)}`;
    const twin = out.get(home);
    if (twin) twin.armsLength = false;
    if (twin && twin.price >= num(r.sale_price)!) continue;
    out.set(home, {
      deedKey, address: text(r.address), zip: /^\d{5}$/.test(zip) ? zip : "", saleDate: day(r.sale_date)!, price: num(r.sale_price)!,
      buyer: "", seller: "", condition: "unknown", parcelId: bbl(r)!, armsLength: one && !twin,
      sqft: one && HOUSES.includes(kind.slice(0, 2)) && size != null && size >= 300 && size <= 15_000 ? size : null,
      facts: { yearBuilt: built != null && built >= 1650 && built <= today.getUTCFullYear() ? built : null, style: kind.slice(2).trim() || null },
      lat: lat && lng ? lat : null, lng: lat && lng ? lng : null,
    });
  }
  return [...out.values()];
}
