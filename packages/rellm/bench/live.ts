// `npm run bench:live -w @ares/rellm`: reads 24 months of City of Detroit sales (free, public, no key) for the bench
// ZIPs, joins floor areas, runs RE-Bench with the ARV backtest, and writes bench/out/report.md.
// Runs in GitHub Actions ("RELLM bench" workflow); the county isn't reachable from every workspace.
import { mkdirSync, writeFileSync, appendFileSync } from "node:fs";
import { DETROIT, floorAreaQueryUrl, isBusiness, toSales } from "../../engine/src/sources/detroit";
import { quarters } from "../../engine/src/buyerEngine";
import { gatesPass, markdown, runBench } from "./score";

/** The Detroit ZIPs accounts work in (busiest first). Override with BENCH_ZIPS="48224,48204". */
const ZIPS = (process.env.BENCH_ZIPS ?? "48224,48204,48238,48213,48214,48206,48202,48221").split(",").map((z) => z.trim()).filter(Boolean);
const FIELDS = "parcel_id,address,sale_date,amt_sale_price,grantor,grantee,term_of_sale,property_class_description,zip_code,latitude,longitude";

async function getJson(url: string, tries = 4): Promise<any> {
  let last: unknown;
  for (let i = 0; i < tries; i++) {
    try {
      const r = await fetch(url, { signal: AbortSignal.timeout(60000) });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const b = await r.json();
      if (b?.error) throw new Error(JSON.stringify(b.error).slice(0, 200));
      return b;
    } catch (e) {
      last = e;
      await new Promise((res) => setTimeout(res, 1500 * (i + 1)));
    }
  }
  throw last;
}

async function zipRows(zip: string, sinceIso: string) {
  const rows: any[] = [];
  for (const q of quarters(sinceIso)) {
    // the county caps a page at 1,000 rows even when asked for 2,000: step by what came back
    for (let offset = 0; offset < 20000; ) {
      const p = new URLSearchParams({
        where: `sale_date>=DATE '${q.from}' AND sale_date<DATE '${q.to}' AND zip_code='${zip}'`,
        outFields: FIELDS, returnGeometry: "false", orderByFields: "sale_date", resultRecordCount: "2000", resultOffset: String(offset), f: "json",
      });
      const b = await getJson(`${DETROIT.sales}?${p}`);
      const page = (b.features ?? []).map((f: { attributes: unknown }) => f.attributes);
      rows.push(...page);
      if (!page.length || !b.exceededTransferLimit) break;
      offset += page.length;
    }
  }
  return rows;
}

async function floorAreas(ids: string[]) {
  const out: Record<string, number> = {};
  const batches: string[][] = [];
  for (let i = 0; i < ids.length; i += 100) batches.push(ids.slice(i, i + 100));
  let next = 0;
  await Promise.all(
    Array.from({ length: 4 }, async () => {
      while (next < batches.length) {
        const b = batches[next++];
        try {
          const body = await getJson(floorAreaQueryUrl(b));
          for (const f of body.features ?? []) if (f.attributes.total_floor_area > 0) out[f.attributes.parcel_id] = f.attributes.total_floor_area;
        } catch {
          // a missed batch only drops those sales from the backtest
        }
      }
    }),
  );
  return out;
}

const since = new Date();
since.setUTCMonth(since.getUTCMonth() - Number(process.env.BENCH_MONTHS ?? 36));
const sinceIso = since.toISOString().slice(0, 10);

const rows: any[] = [];
for (const z of ZIPS) {
  const r = await zipRows(z, sinceIso);
  console.log(`${z}: ${r.length} sale rows`);
  rows.push(...r);
}
const areas = await floorAreas([...new Set(rows.map((r) => String(r.parcel_id)))]);
const sales = toSales(rows, areas);
console.log(`${sales.length} residential sales, ${Object.keys(areas).length} floor areas`);

mkdirSync(new URL("./out/", import.meta.url), { recursive: true });
writeFileSync(new URL("./out/detroit-sales.json", import.meta.url), JSON.stringify(sales));
// BENCH_SNAPSHOT=<path>: also save the sales with the parties reduced to business / person (no names), so value work
// can run on real sales offline. Addresses stay (needed to find resales); the file stays off `foundations`.
if (process.env.BENCH_SNAPSHOT) {
  const party = (n: string) => (isBusiness(n) ? "BUSINESS LLC" : "PERSON");
  writeFileSync(process.env.BENCH_SNAPSHOT, JSON.stringify(sales.map((x) => ({ ...x, buyer: party(x.buyer), seller: party(x.seller) }))));
}
const report = await runBench({ sales, source: "City of Detroit sales records" });
const md = markdown(report) + `\nZIPs: ${ZIPS.join(", ")}. Sales since ${sinceIso}; fixed-up sales graded over the last 12 months, each valued only from the 12 months before it.\n`;
writeFileSync(new URL("./out/report.md", import.meta.url), md);
writeFileSync(new URL("./out/report.json", import.meta.url), JSON.stringify(report, null, 2));
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, md);
console.log(md);
if (!gatesPass(report)) {
  console.error("RE-Bench gates failed");
  process.exit(1);
}
