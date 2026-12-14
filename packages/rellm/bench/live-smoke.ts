// `npx tsx bench/live-smoke.ts`: one address lookup and one recent quarter of sales per live market, against the real
// county sources (run in GitHub Actions; the workspace can't reach the counties). Prints counts only, no names.
import { LIVE_MARKETS } from "../../engine/src/markets";
const tests: Record<string, string> = { philadelphia: "1200 S 20th St, Philadelphia, PA 19146", cook: "2650 S Spaulding Ave, Chicago, IL 60623", cuyahoga: "" };
const q = new Date(); q.setUTCMonth(q.getUTCMonth() - 4);
const from = `${q.getUTCFullYear()}-${String(Math.floor(q.getUTCMonth() / 3) * 3 + 1).padStart(2, "0")}-01`;
const toD = new Date(`${from}T00:00:00Z`); toD.setUTCMonth(toD.getUTCMonth() + 3);
const to = toD.toISOString().slice(0, 10);
let bad = 0;
{
  const q = "SELECT location, zip_code, category_code, category_code_description FROM opa_properties_public WHERE location LIKE '1200 S 20TH %' LIMIT 3";
  const r = await fetch(`https://phl.carto.com/api/v2/sql?q=${encodeURIComponent(q)}`);
  console.log(`philly debug ${r.status}: ${(await r.text()).slice(0, 400)}`);
  const q2 = "SELECT location, ST_Y(the_geom) AS lat FROM opa_properties_public WHERE location LIKE '1200 S 20TH %' LIMIT 1";
  const r2 = await fetch(`https://phl.carto.com/api/v2/sql?q=${encodeURIComponent(q2)}`);
  console.log(`philly debug2 ${r2.status}: ${(await r2.text()).slice(0, 300)}`);
}
for (const [id, m] of Object.entries(LIVE_MARKETS)) {
  try {
    if (m.findParcel && tests[id]) {
      const p = await m.findParcel(tests[id], tests[id].match(/\d{5}$/)?.[0] ?? null);
      console.log(`${id} findParcel: ${p ? `found, sqft ${p.sqft}, year ${p.yearBuilt}, point ${p.location ? "yes" : "no"}, zip ${p.zip}` : "NOT FOUND"}`);
      if (!p?.sqft || !p.location) bad++;
    }
    const t = Date.now();
    const sales = await m.load(from, to);
    const pct = (k: number) => `${Math.round((100 * k) / Math.max(1, sales.length))}%`;
    console.log(`${id} load ${from}..${to}: ${sales.length} sales in ${Math.round((Date.now() - t) / 1000)} s; size ${pct(sales.filter((s) => s.sqft).length)}, point ${pct(sales.filter((s) => s.lat != null).length)}, street ${pct(sales.filter((s) => /^\d+\s+\S/.test(s.address)).length)}, arm's length ${pct(sales.filter((s) => s.armsLength).length)}`);
    if (!sales.length) bad++;
  } catch (e) {
    console.log(`${id} FAILED: ${String(e).slice(0, 300)}`);
    bad++;
  }
}
process.exitCode = bad ? 1 : 0;
