// Grade the area estimate (engine `areaEstimate.ts`) on homes from bench/area-snapshot.ts. No look-ahead in prices: a
// model sees only sales before the cut, and is graded on the 180 days after it.
//   npx tsx packages/rellm/bench/area-run.ts
// The federal half needs two free public downloads in FED_DIR (default /tmp/fed):
//   zcta_tract.txt  https://www2.census.gov/geo/docs/maps-data/data/rel2020/zcta520/tab20_zcta520_tract20_natl.txt
//   <ST>2025.csv    https://ffiec.cfpb.gov/v2/data-browser-api/view/csv?states=<ST>&years=2025&actions_taken=1&loan_purposes=1
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { areaModel, estimateFrom, gradeEstimates, quantile, usable, type AreaEstimate, type PricedHome } from "../../engine/src/areaEstimate";
import type { AreaHome } from "./area-snapshot";

const DIR = "packages/rellm/bench/out/area", FED = process.env.FED_DIR ?? "/tmp/fed";
/** No ZIP on the layer: how many leading characters of the parcel number make a neighbourhood. */
const PREFIX: Record<string, number> = { "ia-scott": 4, "sc-greenville": 4, "oh-clermont": 4, "oh-stark-parcels": 3, "nj-statewide": 4 };
const FIPS: Record<string, string> = { "dc-washington": "11001", "ia-scott": "19163", "sc-greenville": "45045", "oh-clermont": "39025", "oh-stark-parcels": "39151" };
const NEW = ["co-statewide", "dc-washington", "ia-scott", "ma-statewide", "mn-open-parcels", "mn-hennepin", "nc-guilford", "ok-tulsa", "sc-greenville", "tn-davidson"];
const KNOWN = ["md-statewide", "nj-statewide", "fl-statewide", "oh-lake", "oh-clermont", "oh-stark-parcels", "va-york", "pa-philadelphia"];

// ZIP to census tract and county (Census 2020 relationship file), by share of land
const tractZips = new Map<string, [string, number][]>(), zipCounty = new Map<string, string>();
{
  const land = new Map<string, Map<string, number>>();
  for (const line of readFileSync(`${FED}/zcta_tract.txt`, "utf8").split("\n").slice(1)) {
    const c = line.split("|");
    if (!c[1] || !c[9]) continue;
    const part = Number(c[16]), tract = c[9];
    const w = part / Math.max(1, Number(c[11]) || 1);
    if (w > 0.02) tractZips.set(tract, [...(tractZips.get(tract) ?? []), [c[1], w]]);
    const m = land.get(c[1]) ?? new Map(); m.set(tract.slice(0, 5), (m.get(tract.slice(0, 5)) ?? 0) + part); land.set(c[1], m);
  }
  for (const [z, m] of land) zipCounty.set(z, [...m].sort((a, b) => b[1] - a[1])[0][0]);
}

export const where = (id: string, h: AreaHome): { area: string; county: string } => {
  if (id === "nj-statewide") return { area: h.i.slice(0, 4), county: `34${String(Number(h.i.slice(0, 2)) * 2 - 1).padStart(3, "0")}` };
  // DC numbers its parcels by city square: a hundred squares is a neighbourhood
  if (id === "dc-washington") return { area: h.i.startsWith("PAR") ? h.i.slice(0, 5) : h.i.slice(0, 2), county: FIPS[id] };
  if (PREFIX[id]) return { area: h.i.slice(0, PREFIX[id]), county: FIPS[id] };
  return { area: h.z, county: zipCounty.get(h.z) ?? "" };
};
interface Home extends AreaHome { area: string; county: string }
const load = (id: string): Home[] => (JSON.parse(readFileSync(`${DIR}/${id}.json`, "utf8")).homes as AreaHome[]).map((h) => ({ ...h, ...where(id, h) })).filter((h) => h.area && h.county);
const shift = (d: string, n: number) => new Date(Date.parse(d) + n * 864e5).toISOString().slice(0, 10);
const pct = (x: number) => (Number.isFinite(x) ? `${(x * 100).toFixed(1)}%` : "-");
const priced = (h: Home): PricedHome => ({ area: h.area, value: h.v, price: h.p!, day: h.d! });

const lines: string[] = [];
const say = (s: string) => { console.log(s); lines.push(s); };

/** The test window: the last 180 days that hold a real share of sales (a few stray late rows don't move it). */
const windowOf = (sold: Home[]) => { const end = sold.map((h) => h.d!).sort()[Math.floor(sold.length * 0.998)]; return { cut: shift(end, -180), end }; };
const testsOf = (sold: Home[], cut: string) => { const late = sold.filter((h) => h.d! > cut && h.p! >= 20_000), ok = new Set(usable(late.map(priced)).map((h) => `${h.area}|${h.value}|${h.price}|${h.day}`)); return { late, ok: late.filter((h) => ok.has(`${h.area}|${h.v}|${h.p}|${h.d}`)) }; };

function fromSales(id: string) {
  const sold = load(id).filter((h) => h.p), { cut, end } = windowOf(sold), { late, ok } = testsOf(sold, cut);
  const rows: { est: AreaEstimate; price: number; value: number }[] = [], loose: typeof rows = [];
  let countyPass = 0, countyFail = 0, noModel = 0;
  for (const county of new Set(ok.map((h) => h.county))) {
    const m = areaModel(sold.filter((h) => h.county === county && h.d! <= cut).map(priced), cut);
    if (!m) { noModel++; continue; }
    const mine: typeof rows = [];
    for (const h of ok.filter((x) => x.county === county)) { const est = estimateFrom(m, h.area, h.v); if (est) mine.push({ est, price: h.p!, value: h.v }); }
    for (const h of late.filter((x) => x.county === county)) { const est = estimateFrom(m, h.area, h.v); if (est) loose.push({ est, price: h.p!, value: h.v }); }
    const v = gradeEstimates(mine, 50).verdict;
    if (v === "pass") countyPass++; else if (v === "fail") countyFail++; else noModel++;
    rows.push(...mine);
  }
  const g = gradeEstimates(rows), t = quantile(rows.map((r) => r.value), 1 / 3), cheap = gradeEstimates(rows.filter((r) => r.value <= t));
  const all = gradeEstimates(loose);
  const raw = quantile(rows.map((r) => Math.abs(r.value / r.price - 1)), 0.5);
  say(`| ${id} | ${cut} to ${end} | ${g.tests} | ${pct(1 - ok.length / late.length)} | ${pct(g.medianError)} | ${pct(g.lowOver15)} | ${pct(g.midOver15)} | ${pct(g.inRange)} | ${pct(cheap.medianError)} / ${pct(cheap.lowOver15)} | ${pct(all.medianError)} / ${pct(all.lowOver15)} | ${pct(raw)} | ${pct(g.copied)} | ${countyPass} / ${countyFail} / ${noModel} | ${g.verdict} |`);
  return g;
}

say("### From the place's own sales\n");
say("| Place | Tested on | Homes | Dropped as not market | Median miss | Low figure 15%+ high | Middle 15%+ high | Price in range | Cheapest third: miss / low 15%+ | Nothing dropped: miss / low 15%+ | County value alone | Value = price | Counties: pass / fail / can't say | Verdict |");
say("| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |");
for (const id of [...NEW, ...KNOWN]) if (existsSync(`${DIR}/${id}.json`)) fromSales(id);

// ---------- federal prices ----------
// HMDA public loan file: only the property value, tract, dwelling type and lien are read. The file also carries race, sex,
// age and income; those columns are never read, kept or used.
const STATE: Record<string, string> = Object.fromEntries([...NEW, ...KNOWN].map((id) => [id, id.slice(0, 2).toUpperCase()]));
const fedCache = new Map<string, { zip: Map<string, number>; county: Map<string, number> }>();
function federal(st: string) {
  const had = fedCache.get(st); if (had) return had;
  const zips = new Map<string, number[]>(), counties = new Map<string, number[]>();
  const rows = readFileSync(`${FED}/${st}2025.csv`, "utf8").split("\n"), head = rows[0].split(",");
  const at = (k: string) => head.indexOf(k), T = at("census_tract"), P = at("property_value"), D = at("derived_dwelling_category"), L = at("lien_status");
  for (const line of rows.slice(1)) {
    const c = line.split(",");
    if (c[D] !== "Single Family (1-4 Units):Site-Built" || c[L] !== "1") continue;
    const p = Number(c[P]), tract = c[T];
    if (!(p >= 20_000) || !tract) continue;
    const k = tract.slice(0, 5); (counties.get(k) ?? counties.set(k, []).get(k)!).push(p);
    for (const [z, w] of tractZips.get(tract) ?? []) if (w >= 0.25) (zips.get(z) ?? zips.set(z, []).get(z)!).push(p);
  }
  const med = (m: Map<string, number[]>, min: number) => new Map([...m].filter(([, v]) => v.length >= min).map(([k, v]) => [k, quantile(v, 0.5)]));
  const out = { zip: med(zips, 25), county: med(counties, 100) };
  fedCache.set(st, out); return out;
}

interface FedRow { id: string; ratio: number; value: number; price: number }
function fromFederal(id: string): FedRow[] {
  const homes = load(id), sold = homes.filter((h) => h.p), { cut } = windowOf(sold), { ok } = testsOf(sold, cut), fed = federal(STATE[id]);
  const vals = (key: "area" | "county") => { const m = new Map<string, number[]>(); for (const h of homes) (m.get(h[key]) ?? m.set(h[key], []).get(h[key])!).push(h.v); return new Map([...m].filter(([, v]) => v.length >= 100).map(([k, v]) => [k, quantile(v, 0.5)])); };
  const va = vals("area"), vc = vals("county"), out: FedRow[] = [];
  for (const h of ok) {
    const z = fed.zip.get(h.area), c = fed.county.get(h.county);
    const ratio = z && va.get(h.area) ? z / va.get(h.area)! : c && vc.get(h.county) ? c / vc.get(h.county)! : null;
    if (ratio) out.push({ id, ratio, value: h.v, price: h.p! });
  }
  return out;
}
const all = [...NEW, ...KNOWN].filter((id) => existsSync(`${DIR}/${id}.json`)).map((id) => ({ id, rows: fromFederal(id) })).filter((x) => x.rows.length);
say("\n### From federal prices only (as a state that publishes none would have to)\n");
say("The correction and the range for each place come only from the other places.\n");
say("| Place | Homes | Median miss | Low figure 15%+ high | Middle 15%+ high | Price in range | Verdict |");
say("| --- | --- | --- | --- | --- | --- | --- |");
for (const { id, rows } of all) {
  // every other place counts the same, however many homes it has
  const others = all.filter((x) => x.id !== id).map((x) => x.rows.map((r) => r.price / (r.value * r.ratio)));
  const fix = quantile(others.map((o) => quantile(o, 0.5)), 0.5);
  const low = quantile(others.map((o) => quantile(o, 0.2)), 0.25), high = quantile(others.map((o) => quantile(o, 0.8)), 0.75);
  const g = gradeEstimates(rows.map((r) => ({ price: r.price, value: r.value, est: { mid: r.value * r.ratio * fix, low: r.value * r.ratio * low, high: r.value * r.ratio * high, areaSales: 0 } })));
  say(`| ${id} | ${g.tests} | ${pct(g.medianError)} | ${pct(g.lowOver15)} | ${pct(g.midOver15)} | ${pct(g.inRange)} | ${g.verdict} |`);
}
writeFileSync(`${DIR}/results.md`, lines.join("\n"));
