// Grade the area estimate (engine `areaEstimate.ts`) on homes from bench/area-snapshot.ts and bench/area-files.ts. No look-ahead in prices: a
// model sees only sales before the cut, and is graded on the 180 days after it.
//   npx tsx packages/rellm/bench/area-run.ts
// The federal half needs two free public downloads in FED_DIR (default /tmp/fed):
//   zcta_tract.txt  https://www2.census.gov/geo/docs/maps-data/data/rel2020/zcta520/tab20_zcta520_tract20_natl.txt
//   <ST>2025.csv    https://ffiec.cfpb.gov/v2/data-browser-api/view/csv?states=<ST>&years=2025&actions_taken=1&loan_purposes=1
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { areaModel, estimateFrom, FEDERAL, federalRatio, gradeEstimates, quantile, usable, type AreaEstimate, type PricedHome } from "../../engine/src/areaEstimate";
import type { AreaHome } from "./area-snapshot";

const DIR = "packages/rellm/bench/out/area", FED = process.env.FED_DIR ?? "/tmp/fed";
/** No ZIP on the layer: how many leading characters of the parcel number make a neighbourhood. */
const PREFIX: Record<string, number> = { "ia-scott": 4, "sc-greenville": 4, "oh-clermont": 4, "oh-stark-parcels": 3, "nj-statewide": 4 };
const FIPS: Record<string, string> = { "dc-washington": "11001", "ia-scott": "19163", "sc-greenville": "45045", "oh-clermont": "39025", "oh-stark-parcels": "39151" };
const NEW = ["co-statewide", "dc-washington", "ia-scott", "ma-statewide", "mn-open-parcels", "mn-hennepin", "nc-guilford", "ok-tulsa", "sc-greenville", "tn-davidson"];
/** Sales in a separate free file (bench/area-files.ts). in-statewide holds sold homes only, so it has no federal test. */
const FILES = ["in-statewide", "in-marion", "az-pima", "vt-statewide", "ne-lancaster", "or-multnomah", "ga-augusta", "ga-dekalb", "wi-milwaukee", "ny-nyc", "mo-st-louis-city"];
/** States that publish no prices (St. Louis City does: it is in FILES). wy-statewide: the state's server hasn't answered. */
const HIDDEN = ["tx-harris", "tx-bexar", "tx-tarrant", "mo-jackson", "mo-st-louis-county", "nm-bernalillo", "mt-statewide", "wy-statewide"];
const KNOWN = ["md-statewide", "nj-statewide", "fl-statewide", "oh-lake", "oh-clermont", "oh-stark-parcels", "va-york", "pa-philadelphia"];

// ZIP to county (Census 2020 relationship file), by share of land
const zipCounty = new Map<string, string>();
{
  const land = new Map<string, Map<string, number>>();
  for (const line of readFileSync(`${FED}/zcta_tract.txt`, "utf8").split("\n").slice(1)) {
    const c = line.split("|");
    if (!c[1] || !c[9]) continue;
    const part = Number(c[16]), tract = c[9];
    const m = land.get(c[1]) ?? new Map(); m.set(tract.slice(0, 5), (m.get(tract.slice(0, 5)) ?? 0) + part); land.set(c[1], m);
  }
  for (const [z, m] of land) zipCounty.set(z, [...m].sort((a, b) => b[1] - a[1])[0][0]);
}

export const where = (id: string, h: AreaHome): { area: string; county: string } => {
  if (h.c) return { area: h.a || h.z || h.c, county: h.c };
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
  say(`| ${id} | ${cut} to ${end} | ${g.tests} | ${pct(1 - ok.length / late.length)} | ${pct(g.tests / ok.length)} | ${pct(g.medianError)} | ${pct(g.lowOver15)} | ${pct(g.midOver15)} | ${pct(g.inRange)} | ${pct(cheap.medianError)} / ${pct(cheap.lowOver15)} | ${pct(all.medianError)} / ${pct(all.lowOver15)} | ${pct(raw)} | ${pct(g.copied)} | ${countyPass} / ${countyFail} / ${noModel} | ${g.verdict} |`);
  return g;
}

say("### From the place's own sales\n");
say("| Place | Tested on | Homes | Dropped as not market | Got an estimate | Median miss | Low figure 15%+ high | Middle 15%+ high | Price in range | Cheapest third: miss / low 15%+ | Nothing dropped: miss / low 15%+ | County value alone | Value = price | Counties: pass / fail / can't say | Verdict |");
say("| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |");
for (const id of [...NEW, ...FILES, ...KNOWN]) if (existsSync(`${DIR}/${id}.json`)) fromSales(id);

// ---------- federal prices ----------
// HMDA public loan file: only the property value, tract, dwelling type and lien are read. The file also carries race, sex,
// age and income; those columns are never read, kept or used.
const fedCache = new Map<string, { county: Map<string, { median: number; loans: number }> }>();
function federal(st: string) {
  const had = fedCache.get(st); if (had) return had;
  const counties = new Map<string, number[]>();
  const rows = readFileSync(`${FED}/${st}2025.csv`, "utf8").split("\n"), head = rows[0].split(",");
  const at = (k: string) => head.indexOf(k), T = at("census_tract"), P = at("property_value"), D = at("derived_dwelling_category"), L = at("lien_status");
  for (const line of rows.slice(1)) {
    const c = line.split(",");
    if (c[D] !== "Single Family (1-4 Units):Site-Built" || c[L] !== "1") continue;
    const p = Number(c[P]), tract = c[T];
    if (!(p >= 20_000) || !tract) continue;
    const k = tract.slice(0, 5); (counties.get(k) ?? counties.set(k, []).get(k)!).push(p);
  }
  const out = { county: new Map([...counties].map(([c, v]) => [c, { median: quantile(v, 0.5), loans: v.length }])) };
  fedCache.set(st, out); return out;
}

interface FedRow { ratio: number; value: number; price: number; county: string }
/** The federal version's ratio for each county of a place (engine `federalRatio`: null where it refuses to answer). */
function countyRatios(id: string, homes: Home[]) {
  const by = new Map<string, number[]>(), fed = federal(id.slice(0, 2).toUpperCase());
  for (const h of homes) (by.get(h.county) ?? by.set(h.county, []).get(h.county)!).push(h.v);
  return new Map([...by].map(([county, v]) => { const f = fed.county.get(county), valueMedian = quantile(v, 0.5); return [county, { homes: v.length, loans: f?.loans ?? 0, raw: f ? f.median / valueMedian : NaN, ratio: federalRatio({ loanMedian: f?.median ?? 0, loans: f?.loans ?? 0, valueMedian, homes: v.length }) }]; }));
}
function fromFederal(id: string): { rows: FedRow[]; asked: number } {
  const homes = load(id), sold = homes.filter((h) => h.p), { cut } = windowOf(sold), { ok } = testsOf(sold, cut), ratios = countyRatios(id, homes);
  return { asked: ok.length, rows: ok.flatMap((h) => { const ratio = ratios.get(h.county)?.ratio; return ratio ? [{ ratio, value: h.v, price: h.p!, county: h.county }] : []; }) };
}
const SOLD_ONLY = ["in-statewide", "ga-augusta"];
const COPIED = ["ok-tulsa", "sc-greenville"]; // county values copied from sales: they can't teach the correction either
const all = [...NEW, ...FILES, ...KNOWN].filter((id) => !SOLD_ONLY.includes(id) && existsSync(`${DIR}/${id}.json`)).map((id) => ({ id, ...fromFederal(id) }));
const teach = (skip?: string) => all.filter((x) => x.rows.length >= 200 && !COPIED.includes(x.id) && x.id.slice(0, 2) !== skip).map((x) => x.rows.map((r) => r.price / (r.value * Math.sqrt(r.ratio))));
const fitOn = (o: number[][]) => ({ mid: quantile(o.map((x) => quantile(x, 0.5)), 0.5), low: quantile(o.map((x) => quantile(x, 0.2)), 0.25), high: quantile(o.map((x) => quantile(x, 0.8)), 0.75) });
say("\n### From federal prices only (as a state that publishes none would have to)\n");
say("The correction and the range for each place come only from places in other states.\n");
say("| Place | Homes | Got an estimate | Median miss | Low figure 15%+ high | Middle 15%+ high | Price in range | Cheapest third: miss / low 15%+ | Verdict |");
say("| --- | --- | --- | --- | --- | --- | --- | --- | --- |");
for (const { id, rows, asked } of all) {
  if (!rows.length) { say(`| ${id} | 0 | 0.0% | - | - | - | - | - | no estimate |`); continue; }
  const k = fitOn(teach(id.slice(0, 2)));
  const est = (r: FedRow) => { const b = r.value * Math.sqrt(r.ratio); return { price: r.price, value: r.value, est: { mid: b * k.mid, low: b * k.low, high: b * k.high, areaSales: 0 } }; };
  const t = quantile(rows.map((r) => r.value), 1 / 3), g = gradeEstimates(rows.map(est)), c = gradeEstimates(rows.filter((r) => r.value <= t).map(est));
  say(`| ${id} | ${g.tests} | ${pct(rows.length / asked)} | ${pct(g.medianError)} | ${pct(g.lowOver15)} | ${pct(g.midOver15)} | ${pct(g.inRange)} | ${pct(c.medianError)} / ${pct(c.lowOver15)} | ${g.verdict} |`);
}
const k = fitOn(teach());
say(`\nFrom every place together: middle ${k.mid.toFixed(3)}, low ${k.low.toFixed(3)}, high ${k.high.toFixed(3)} (engine \`FEDERAL\`: ${FEDERAL.mid}, ${FEDERAL.low}, ${FEDERAL.high}).`);
say("\n### Hidden-price states: would it answer?\n");
say("No price to test against. Ratio is mortgage homes over county values; the engine answers between 0.8 and 1.5.\n");
say("| Place | County | Houses read | Mortgages | Ratio | Answers |");
say("| --- | --- | --- | --- | --- | --- |");
for (const id of HIDDEN) if (existsSync(`${DIR}/${id}.json`)) for (const [county, r] of [...countyRatios(id, load(id))].sort((a, b) => b[1].loans - a[1].loans)) if (r.loans >= FEDERAL.minLoans && r.homes >= FEDERAL.minHomes) say(`| ${id} | ${county} | ${r.homes} | ${r.loans} | ${r.raw.toFixed(2)} | ${r.ratio ? "yes" : "no"} |`);
writeFileSync(`${DIR}/results.md`, lines.join("\n"));
