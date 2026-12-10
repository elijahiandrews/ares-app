// Loads the Florida job's filtered files into market_parcels / market_deals with the engine's own mapping.
// Run in CI after florida_dor.py:  node load_florida.mjs <dir> <as-of-date>   (bundled with esbuild)
// Needs SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in the environment (GitHub repo secrets). Without them it only reports counts.
// Slice loaded: buildings from 2023 on worth $750k+, vacant/agricultural land worth $2M+, and $2M+ sales with a named buyer.
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { floridaDeals, floridaParcel, type FlParcelRow, type FlSaleRow } from "../../packages/engine/src/sources/florida";

function parseCsv(text: string): Record<string, string>[] {
  const rows: string[][] = []; let row: string[] = [], field = "", q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"') { if (text[i + 1] === '"') { field += '"'; i++; } else q = false; } else field += c; }
    else if (c === '"') q = true;
    else if (c === ",") { row.push(field); field = ""; }
    else if (c === "\n") { row.push(field.replace(/\r$/, "")); rows.push(row); row = []; field = ""; }
    else field += c;
  }
  if (field || row.length) { row.push(field); rows.push(row); }
  const [h, ...body] = rows;
  return body.filter((r) => r.length === h.length).map((r) => Object.fromEntries(h.map((k, j) => [k, r[j]])));
}

const [dir = "out", asOf = new Date().toISOString().slice(0, 10)] = process.argv.slice(2);
const runStart = new Date().toISOString();
// Accept the project URL in any of the forms Supabase shows ("https://x.supabase.co", ".../", ".../rest/v1/").
const url = (process.env.SUPABASE_URL ?? "").trim().replace(/\/+$/, "").replace(/\/rest\/v1$/, ""), key = (process.env.SUPABASE_SERVICE_ROLE_KEY ?? "").trim();
const P = parseCsv(gunzipSync(readFileSync(`${dir}/fl_parcels.csv.gz`)).toString("utf8")) as unknown as FlParcelRow[];
const S = parseCsv(gunzipSync(readFileSync(`${dir}/fl_sales.csv.gz`)).toString("utf8")) as unknown as FlSaleRow[];
const deals = floridaDeals(S, new Map(P.map((r) => [`${r.county_no}-${r.parcel_id.trim()}`, r]))).filter((d) => d.price >= 2_000_000);
const parcels = P.map(floridaParcel).filter((p): p is NonNullable<typeof p> => p !== null).filter((p) => {
  const v = p.marketValue ?? 0;
  return ((p.yearBuilt ?? 0) >= 2023 && v >= 750_000) || (!p.improved && v >= 2_000_000);
});
const pRows = parcels.map((p) => ({ market: p.market, parcel_id: p.parcelId, value: Math.round(p.marketValue ?? 0), owner: p.owner, zip: p.zip, use_kind: p.propertyClass, year_built: p.yearBuilt ?? null, data: p, source_as_of: asOf, updated_at: runStart }));
const dMap = new Map(deals.map((d) => [`florida:${d.parcels[0].split("-")[0]}|${d.buyer}|${d.date}|${d.price}|${d.parcels[0]}`, d]));
const dRows = [...dMap].map(([k, d]) => ({ market: k.split("|")[0], deal_key: k.slice(k.indexOf("|") + 1), sale_date: d.date, price: d.price, buyer: d.buyer, zip: d.zip ?? null, data: d, source_as_of: asOf, updated_at: runStart }));
console.log(JSON.stringify({ rollRows: P.length, saleRows: S.length, parcelsToLoad: pRows.length, dealsToLoad: dRows.length }));

async function upsert(table: string, rows: unknown[], conflict: string) {
  for (let i = 0; i < rows.length; i += 1000) {
    for (let t = 0; ; t++) {
      const r = await fetch(`${url}/rest/v1/${table}?on_conflict=${conflict}`, {
        method: "POST", body: JSON.stringify(rows.slice(i, i + 1000)),
        headers: { apikey: key, Authorization: `Bearer ${key}`, "Content-Type": "application/json", Prefer: "resolution=merge-duplicates,return=minimal" },
      });
      if (r.ok) break;
      if (t >= 3) throw new Error(`${table} ${i}: ${r.status} ${await r.text()}`);
      await new Promise((res) => setTimeout(res, 2000 * (t + 1)));
    }
    if (i % 20000 === 0) console.log(`${table}: ${i + Math.min(1000, rows.length - i)}/${rows.length}`);
  }
}
if (!url || !key) {
  console.log("SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY not set: counts only, nothing loaded.");
} else {
  await upsert("market_parcels", pRows, "market,parcel_id");
  await upsert("market_deals", dRows, "market,deal_key");
  // Florida rows this run didn't write are stale (sold since, re-filtered, renamed buyer): remove them
  for (const table of ["market_parcels", "market_deals"]) {
    const r = await fetch(`${url}/rest/v1/${table}?market=like.florida*&updated_at=lt.${encodeURIComponent(runStart)}`, {
      method: "DELETE", headers: { apikey: key, Authorization: `Bearer ${key}`, Prefer: "return=minimal" },
    });
    // The load itself is done by now, so a failed clean-up is reported, not fatal; the error is kept in out/ so it can be read
    if (!r.ok) {
      const msg = `clean ${table}: ${r.status} ${await r.text()}`;
      console.warn(msg);
      const fs = await import("node:fs");
      fs.mkdirSync("out", { recursive: true });
      fs.appendFileSync("out/load_errors.txt", `${new Date().toISOString()} ${msg}\n`);
    }
  }
  console.log("loaded");
}
