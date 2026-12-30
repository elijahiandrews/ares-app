// Saves last night's home prices by ZIP (public.zip_price_pages(), migration 0083: totals only, no address or name) for
// apps/site/src/build_city_prices.py. Run by the deploy job. Usage: node tools/market-pages/city-prices.mjs <out.json> [last-published-url]
// If the database doesn't answer, the numbers already on the live site are used, so a bad night never takes pages down.
import { readFileSync, writeFileSync } from "node:fs";

const ok = (d) => Array.isArray(d) && d.length > 0 && d.every((m) => m.market && m.from && m.to && m.all && Array.isArray(m.zips));

async function fromDatabase() {
  // the public key the site already ships (apps/site/topbar.js); it can only call public functions
  const src = readFileSync(new URL("../../apps/site/topbar.js", import.meta.url), "utf8");
  const key = src.match(/var KEY = "([^"]+)"/)?.[1];
  const host = src.match(/https:\/\/([a-z0-9]+)\.supabase\.co/)?.[1];
  if (!key || !host) throw new Error("public key or project not found in topbar.js");
  const r = await fetch(`https://${host}.supabase.co/rest/v1/rpc/zip_price_pages`, {
    method: "POST", headers: { apikey: key, Authorization: `Bearer ${key}`, "Content-Type": "application/json" }, body: "{}", signal: AbortSignal.timeout(30000),
  });
  if (!r.ok) throw new Error(`zip_price_pages ${r.status}`);
  return r.json();
}

const [out, lastUrl] = process.argv.slice(2);
if (!out) throw new Error("usage: node tools/market-pages/city-prices.mjs <out.json> [last-published-url]");
let data = null;
for (const read of [fromDatabase, async () => (await fetch(lastUrl, { signal: AbortSignal.timeout(20000) })).json()]) {
  try {
    const d = await read();
    if (ok(d)) { data = d; break; }
    console.warn("no city prices in that answer");
  } catch (e) {
    console.warn(e instanceof Error ? e.message : String(e));
  }
}
const text = JSON.stringify(data ?? []);
if (/"(address|street|parcel|parcel_id|buyer|seller|owner|name)"/.test(text)) throw new Error("city prices would publish a record-level field; refusing to write");
writeFileSync(out, text);
console.log(`city prices: ${(data ?? []).length} places, ${(data ?? []).reduce((n, m) => n + m.zips.length, 0)} ZIPs`);
