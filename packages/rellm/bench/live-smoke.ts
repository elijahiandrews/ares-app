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
  const q = "SELECT location, zip_code FROM opa_properties_public WHERE category_code = '1' AND zip_code LIKE '19146%' AND total_livable_area > 0 LIMIT 1";
  const r = (await (await fetch(`https://phl.carto.com/api/v2/sql?q=${encodeURIComponent(q)}`)).json()).rows?.[0];
  if (r) tests.philadelphia = `${r.location.replace(/^(\d+)\s+/, "$1 ")}, Philadelphia, PA ${String(r.zip_code).slice(0, 5)}`;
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
