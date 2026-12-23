// `npx tsx bench/sell-snapshot.ts <outDir>`: downloads what the sell backtest needs for Chicago (Cook County
// Assessor open data) and writes `<outDir>/sell-cook.json`: counts per kind of record, no PIN, address or name.
// Runs in GitHub Actions (the workspace can't reach the county). About 4 million rows, so it reads pages side by side.
import { mkdirSync, writeFileSync } from "node:fs";
import { CHICAGO_TOWNSHIPS, COOK_HOMES } from "../../engine/src/sources/cookHomes";
import { CookSellBuilder } from "./sell-cook";
import type { SellSnapshot } from "./sell";

const OUT = process.argv[2] ?? "bench/out";
/** The newest year whose sales are complete, and the year before it as a second look. */
const TEST_YEAR = Number(process.env.SELL_TEST_YEAR ?? new Date().getUTCFullYear() - 1);
const LABEL_YEARS = [TEST_YEAR - 1, TEST_YEAR];
/** Each label year is graded from the record one year before (the main rows) and two years before (a stricter check). */
const PAIRS = LABEL_YEARS.flatMap((labelYear) => [{ snapshotYear: labelYear - 1, labelYear }, { snapshotYear: labelYear - 2, labelYear }]);
const ADDRESS_YEARS = [...new Set(PAIRS.map((p) => p.snapshotYear))].sort();
const PAGE = Number(process.env.SELL_PAGE ?? 25000);

async function getJson(url: string, tries = 6): Promise<any[]> {
  let last: unknown;
  for (let i = 0; i < tries; i++) {
    try {
      const r = await fetch(url, { signal: AbortSignal.timeout(240_000) });
      if (!r.ok) throw new Error(`HTTP ${r.status} ${(await r.text()).slice(0, 200)}`);
      const b = await r.json();
      if (!Array.isArray(b)) throw new Error(JSON.stringify(b).slice(0, 200));
      return b;
    } catch (e) {
      last = e;
      await new Promise((res) => setTimeout(res, 3000 * (i + 1)));
    }
  }
  throw last;
}

/** Every row of a Socrata query, a page at a time in the file's own row order, handed to `each` as it arrives. */
async function pages(name: string, base: string, params: Record<string, string>, each: (rows: any[]) => void): Promise<number> {
  let seen = 0;
  for (let offset = 0; offset < 6_000_000; offset += PAGE) {
    const p = new URLSearchParams({ ...params, $order: ":id", $limit: String(PAGE), $offset: String(offset) });
    const page = await getJson(`${base}?${p}`);
    each(page);
    seen += page.length;
    if (page.length < PAGE) break;
  }
  console.log(`${name}: ${seen} rows`);
  return seen;
}

const twp = CHICAGO_TOWNSHIPS.map((t) => `'${t}'`).join(",");
const b = new CookSellBuilder(LABEL_YEARS);

// 1. Which PINs are homes in the city: the current Parcel Universe (it holds the current tax year only).
await pages("universe", COOK_HOMES.universe, { $select: "pin,class", $where: `township_code in (${twp}) AND starts_with(class, '2')` }, (rows) => b.addUniverse(rows));
if (b.stats.universe < 300_000 || b.stats.universe > 1_300_000) {
  throw new Error(`sell snapshot: ${b.stats.universe} residential PINs in Chicago's townships; expected 300,000 to 1,300,000, so the township or class filter isn't doing what it should`);
}

// 2. Sales and each year's tax-bill records, side by side.
await Promise.all([
  pages("sales", COOK_HOMES.sales, {
    $select: "pin,sale_date,sale_price,buyer_name,seller_name,sale_filter_less_than_10k,sale_filter_deed_type",
    $where: `township_code in (${twp}) AND starts_with(class, '2')`,
  }, (rows) => b.addSales(rows)),
  ...ADDRESS_YEARS.map((year) =>
    pages(`addresses ${year}`, COOK_HOMES.addresses, {
      $select: "pin,mail_address_name,mail_address_full,mail_address_city_name,mail_address_state,prop_address_full",
      $where: `year = '${year}' AND prop_address_city_name = 'CHICAGO'`,
    }, (rows) => b.addAddresses(year, rows))),
]);
console.log(JSON.stringify(b.stats));
for (const y of ADDRESS_YEARS) {
  if ((b.stats.addresses[y] ?? 0) < b.stats.universe * 0.8) throw new Error(`sell snapshot: only ${b.stats.addresses[y] ?? 0} of ${b.stats.universe} homes have a ${y} tax-bill record`);
}

const snapshot: SellSnapshot = {
  market: "Chicago (Cook County)",
  source: "Cook County Assessor open data: Parcel Sales, Parcel Addresses, Parcel Universe",
  fetchedAt: new Date().toISOString(),
  salesSince: 2000,
  folds: b.folds(PAIRS),
  notes: [
    `Homes are the ${b.stats.universe.toLocaleString("en-US")} residential (class 2xx) PINs in the City of Chicago's eight townships in the Assessor's current Parcel Universe; ${b.stats.sales.toLocaleString("en-US")} recorded sales since 2000 were read for them.`,
    "A house counts as sold when the label year has a recorded sale of $10,000 or more that the Assessor doesn't flag as a non-sale deed type.",
    "\"Mailed to another address\" compares the house number and the next two words of the mailing and property addresses; a house whose mailing address is blank is treated as mailed to the house.",
    "The county says mailing names and addresses are only intermittently updated, so a year's tax-bill record can be older than its year.",
  ],
};
mkdirSync(OUT, { recursive: true });
writeFileSync(`${OUT}/sell-cook.json`, JSON.stringify(snapshot));
for (const f of snapshot.folds) {
  const n = f.cells.reduce((a, c) => a + c.n, 0), sold = f.cells.reduce((a, c) => a + c.sold, 0);
  console.log(`fold ${f.snapshotYear} -> ${f.labelYear}: ${n} homes, ${sold} sold, ${f.cells.length} kinds of record, leak check ${JSON.stringify(f.leak)}`);
}
