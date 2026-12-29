// `npx tsx bench/auto-values.ts <outDir> [md|ct|nj|fl|va|ny|pa ...]`: the grades written in engine `autoValues.ts`.
// The statewide layers list one or two sales a house, so most can't show a flip on their own. These read the states' fuller
// sale lists to find real flips, then value each one from what the live table holds: every house's newest sale (Maryland,
// Connecticut), matched by ZIP, nothing on or after the resale. New Jersey and Florida are graded on the sales they load.
import { mkdirSync, writeFileSync } from "node:fs";
import { inflateRawSync } from "node:zlib";
import { AUTO_MARKETS } from "../../engine/src/autoValues";
import { ARC_COUNTIES, arcCountyPageUrl, arcCountySales, arcPoint } from "../../engine/src/sources/arcCounties";
import { FL_SALES_LAYER, floridaHomeSales, floridaSalesPageUrl } from "../../engine/src/sources/florida";
import { NJ_LINE, NJ_SR1A, njFiles, njHomeSales, zipEntry } from "../../engine/src/sources/newJersey";
import { ALLEGHENY_PAGE, alleghenyHomeSales, alleghenyPageUrl, alleghenyRows, alleghenyWhole } from "../../engine/src/sources/allegheny";
import { NYC_PAGE, NYC_ROLLING, NYC_YEARLY, nycHomeSales, nycPageUrl, nycWhole } from "../../engine/src/sources/newYorkCity";
import type { Sale } from "../../engine/src/types";
import { arvBacktest, currentValuer, LocalPools } from "./arv";

const [OUT = "bench/out", ...pick] = process.argv.slice(2);
const SINCE = "2023-08-01";
const NOW = new Date();

async function getJson(url: string, tries = 6): Promise<any> {
  for (let i = 0; ; i++) {
    try {
      const r = await fetch(url, { signal: AbortSignal.timeout(120_000) });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const b = await r.json();
      if (b?.error) throw new Error(JSON.stringify(b.error).slice(0, 200));
      return b;
    } catch (e) {
      if (i >= tries - 1) throw e;
      await new Promise((res) => setTimeout(res, 3000 * (i + 1)));
    }
  }
}

/** Maryland SDAT bulk file: up to three past sales a house, each with the state's own arm's-length code (1 = one improved house). */
async function maryland(): Promise<Sale[]> {
  const seg = (n: number, mdp: [string, string, string], f: [number, number, number]) => ({
    how: `sales_segment_${n}_how_conveyed_ind${mdp[0]}_sdat_field_${f[0]}`, date: `sales_segment_${n}_transfer_date_yyyy_mm_dd${mdp[1]}_sdat_field_${f[1]}`, price: `sales_segment_${n}_consideration${mdp[2]}_sdat_field_${f[2]}`,
  });
  const segs = [seg(1, ["_mdp_field_convey1", "_mdp_field_tradate", "_mdp_field_considr1"], [87, 89, 90]), seg(2, ["", "", ""], [107, 109, 110]), seg(3, ["", "", ""], [127, 129, 130])];
  const c = {
    id: "account_id_mdp_field_acctid", address: "mdp_street_address_mdp_field_address", zip: "premise_address_zip_code_mdp_field_premzip_sdat_field_26", use: "land_use_code_mdp_field_lu_desclu_sdat_field_50",
    built: "c_a_m_a_system_data_year_built_yyyy_mdp_field_yearblt_sdat_field_235", sqft: "c_a_m_a_system_data_structure_area_sq_ft_mdp_field_sqftstrc_sdat_field_241",
  };
  const out: Sale[] = [];
  for (let last = ""; ; ) {
    const rows: any[] = await getJson(`https://opendata.maryland.gov/resource/ed4q-f8tm.json?${new URLSearchParams({ $select: [...Object.values(c), ...segs.flatMap((s) => Object.values(s))].join(","), $where: `${c.id}>'${last}' AND ${segs[0].date}>='2023.08.01'`, $order: c.id, $limit: "20000" })}`);
    for (const r of rows) {
      if (!/\((R|TH|U|RC)\)|Town/.test(r[c.use] ?? "")) continue;
      for (const s of segs) {
        const saleDate = String(r[s.date] ?? "").replaceAll(".", "-"), price = Number(r[s.price]);
        if (!(price >= 10_000) || saleDate < SINCE) continue;
        out.push({ parcelId: r[c.id], address: r[c.address] ?? r[c.id], zip: r[c.zip] ?? "", saleDate, price, sqft: Number(r[c.sqft]) || null, buyer: "PERSON", seller: "PERSON", armsLength: /\(1\)$/.test(r[s.how] ?? ""), condition: "unknown", lat: null, lng: null, facts: { yearBuilt: Number(r[c.built]) || null } });
      }
    }
    if (rows.length < 20_000) return out;
    last = rows.at(-1)[c.id];
  }
}

/** Connecticut: sizes from the state CAMA layer, sale history from the Office of Policy and Management's list of every sale. */
async function connecticut(): Promise<Sale[]> {
  const c = ARC_COUNTIES.find((x) => x.id === "ct-statewide")!;
  const layer: Sale[] = [];
  for (let after = 0; ; ) {
    const feats: any[] = (await getJson(arcCountyPageUrl(c, after, true))).features ?? [];
    layer.push(...arcCountySales(c, feats.map((f) => f.attributes), SINCE, NOW, feats.map(arcPoint)));
    const last = feats.reduce((m, f) => Math.max(m, Number(f.attributes[c.order]) || 0), 0);
    if (!(last > after)) break;
    after = last;
  }
  const opm: any[] = [];
  for (let off = 0; ; off += 50_000) {
    const page = await getJson(`https://data.ct.gov/resource/5mzw-sjtu.json?${new URLSearchParams({ $where: "daterecorded>='2022-10-01' AND propertytype in('Residential','Condo','Single Family')", $order: ":id", $limit: "50000", $offset: String(off) })}`);
    opm.push(...page);
    if (page.length < 50_000) break;
  }
  const norm = (s: string) => s.toUpperCase().replace(/[^A-Z0-9 ]/g, " ").replace(/\b(STREET|ST|ROAD|RD|AVENUE|AVE|DRIVE|DR|LANE|LN|COURT|CT|PLACE|PL|CIRCLE|CIR|TERRACE|TER|BOULEVARD|BLVD|EXTENSION|EXT)\b/g, "").replace(/\s+/g, " ").trim();
  const add = (m: Map<string, any[]>, k: string, v: any) => (m.get(k) ?? m.set(k, []).get(k)!).push(v);
  const bySale = new Map<string, any[]>(), byHouse = new Map<string, any[]>();
  for (const o of opm) { add(bySale, `${norm(o.address ?? "")}|${Math.round(Number(o.saleamount))}`, o); add(byHouse, `${o.town}|${norm(o.address ?? "")}`, o); }
  const out: Sale[] = [], done = new Set<string>();
  for (const s of layer) {
    // the same address, price and week in exactly one town is the same house
    const towns = new Set((bySale.get(`${norm(s.address)}|${s.price}`) ?? []).filter((o) => Math.abs(Date.parse(o.daterecorded) - Date.parse(s.saleDate)) < 20 * 864e5).map((o) => o.town));
    const k = towns.size === 1 ? `${[...towns][0]}|${norm(s.address)}` : null;
    if (!k) { out.push(s); continue; }
    if (done.has(k)) continue;
    done.add(k);
    for (const o of byHouse.get(k)!) if (Number(o.saleamount) >= 10_000) out.push({ ...s, saleDate: o.daterecorded.slice(0, 10), price: Number(o.saleamount), armsLength: !o.nonusecode });
  }
  return out.filter((s) => s.saleDate < "2025-10-01"); // where the sale list ends
}

/** New Jersey SR1A, every file whole. The town (first four digits of the parcel id) stands in for the ZIP. */
async function newJersey(): Promise<Sale[]> {
  const out = new Map<string, Sale>();
  for (const names of [["Sales2024"], ...njFiles(NOW).map((f) => f.names)]) for (const n of names) {
    const r = await fetch(`${NJ_SR1A}${n}.zip`);
    if (!r.ok) continue;
    const z = new Uint8Array(await r.arrayBuffer()), e = zipEntry(z);
    const text = inflateRawSync(z.subarray(e.start, e.end)).toString("latin1");
    const lines = Array.from({ length: Math.floor(text.length / (NJ_LINE + 2)) }, (_, i) => text.slice(i * (NJ_LINE + 2), i * (NJ_LINE + 2) + NJ_LINE));
    for (const s of njHomeSales(lines, SINCE, NOW)) out.set(`${s.parcelId}|${s.saleDate}|${s.price}`, { ...s, zip: s.parcelId!.slice(0, 4) });
    break;
  }
  return [...out.values()];
}

/** Five large Florida counties, read by object id window: the statewide layer times out on whole-state filters. */
async function florida(): Promise<Sale[]> {
  const marks = Array.from({ length: 55 }, (_, i) => i * 200_000 + 1000);
  const b = await getJson(`${FL_SALES_LAYER}/query?${new URLSearchParams({ where: `OBJECTID IN (${marks.join(",")})`, outFields: "OBJECTID,CO_NO", returnGeometry: "false", f: "json" })}`);
  const spans = b.features.filter((f: any) => [39, 26, 58, 62, 63].includes(f.attributes.CO_NO)).map((f: any) => f.attributes.OBJECTID - 1000);
  const jobs = spans.flatMap((s: number) => Array.from({ length: 20 }, (_, i) => s + i * 10_000));
  const out: Sale[] = [];
  await Promise.all(Array.from({ length: 8 }, async () => {
    while (jobs.length) {
      const from = jobs.shift()!;
      for (let after = from; ; ) {
        const u = new URL(floridaSalesPageUrl(after, SINCE));
        u.searchParams.set("where", `${u.searchParams.get("where")} AND OBJECTID <= ${from + 10_000}`);
        const feats: any[] = (await getJson(u.toString())).features ?? [];
        out.push(...floridaHomeSales(feats.map((f) => f.attributes), SINCE, NOW));
        if (feats.length < 2000) break;
        after = Math.max(...feats.map((f) => f.attributes.OBJECTID));
      }
    }
  }));
  return out;
}

/** York County, VA: three sales a house, each with the county's own validity code (Q, or 13 for a new home). */
async function york(): Promise<Sale[]> {
  const c = ARC_COUNTIES.find((x) => x.id === "va-york")!;
  const segs = [["transferDate", "consideration", "validityCode"], ["PRV1DATE", "PRV1CONS", "PRV1validityCode"], ["PRV2DATE", "PRV2CONS", "PRV2validityCode"]];
  const out: Sale[] = [];
  for (let after = 0; ; ) {
    const feats: any[] = (await getJson(`${c.layer}/query?${new URLSearchParams({ where: `(${c.where}) AND OBJECTID>${after}`, outFields: ["OBJECTID", "GPIN", "ADDRESS", "propertyZipCode", "livingArea", "yearBuilt", ...segs.flat()].join(","), orderByFields: "OBJECTID", returnGeometry: "false", resultRecordCount: "1000", f: "json" })}`)).features ?? [];
    if (!feats.length) return out;
    for (const { attributes: a } of feats) {
      after = Math.max(after, a.OBJECTID);
      for (const [d, p, v] of segs) {
        const t = typeof a[d] === "number" ? a[d] : Date.parse(a[d]), price = Number(a[p]);
        if (!Number.isFinite(t) || !(price >= 10_000)) continue;
        const saleDate = new Date(t).toISOString().slice(0, 10);
        if (saleDate < "2022-06-01") continue;
        out.push({ parcelId: a.GPIN, address: a.ADDRESS ?? a.GPIN, zip: String(a.propertyZipCode ?? "").slice(0, 5), saleDate, price, sqft: Number(a.livingArea) || null, buyer: "PERSON", seller: "PERSON", armsLength: /^(Q|13)$/.test(a[v] ?? ""), condition: "unknown", lat: null, lng: null, facts: { yearBuilt: Number(a.yearBuilt) || null } });
      }
    }
  }
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** New York City: the loader's own reader over the yearly and rolling files. Manhattan is left out: 5 flips to grade. */
async function newYork(): Promise<Sale[]> {
  const out = new Map<string, Sale>();
  for (const file of [NYC_YEARLY, NYC_ROLLING]) for (let o = 0; ; ) {
    const all: any[] = await getJson(nycPageUrl(file, SINCE, o)), whole = nycWhole(all);
    for (const s of nycHomeSales(whole, SINCE, NOW)) out.set(s.deedKey, s);
    if (all.length < NYC_PAGE) break;
    o += whole.length;
    await wait(1000);
  }
  return [...out.values()].filter((s) => !s.parcelId!.startsWith("1"));
}

/** Pittsburgh: the loader's own reader. Condos and small multi-family homes stay as comps, as they do live, and aren't graded. */
async function pittsburgh(): Promise<Sale[]> {
  const out = new Map<string, Sale>();
  for (let o = 0; ; ) {
    const all = alleghenyRows(await getJson(alleghenyPageUrl(SINCE, o))), whole = alleghenyWhole(all);
    for (const s of alleghenyHomeSales(whole, SINCE, NOW)) out.set(s.deedKey, s);
    if (all.length < ALLEGHENY_PAGE) return [...out.values()];
    o += whole.length;
    await wait(10_500); // the portal asks for ten seconds between requests
  }
}

const RUNS: Record<string, { market: string; read: () => Promise<Sale[]>; newestOnly: boolean; windowDays?: number; filter?: (t: Sale) => boolean }> = {
  ny: { market: "ny-nyc", read: newYork, newestOnly: false },
  pa: { market: "pa-allegheny", read: pittsburgh, newestOnly: false, filter: (t) => !/CONDO|MULTI/.test(t.facts?.style ?? "") },
  md: { market: "md-statewide", read: maryland, newestOnly: true }, ct: { market: "ct-statewide", read: connecticut, newestOnly: true },
  va: { market: "va-york", read: york, newestOnly: true, windowDays: 900 }, // a small county: two and a half years of resales
  nj: { market: "nj-statewide", read: newJersey, newestOnly: false }, fl: { market: "fl-statewide", read: florida, newestOnly: false },
};
mkdirSync(OUT, { recursive: true });
const pct = (x: number | null) => (x == null ? "n/a" : `${(100 * x).toFixed(1)}%`);
const lines = ["| Market | Flips | Trusted values | Median error | Low value 15%+ over the resale | Written grade |", "| --- | --- | --- | --- | --- | --- |"];
for (const k of pick.length ? pick : Object.keys(RUNS)) {
  const run = RUNS[k], m = AUTO_MARKETS.find((x) => x.id === run.market)!;
  const sales = (await run.read()).filter((s) => !m.only || s.facts?.style === m.only).map((s) => ({ ...s, lat: null, lng: null })); // live sales are matched by ZIP
  // BENCH_SAVE=1 keeps the sales for `resale.ts` (parties are already business / person; the file is never committed)
  if (process.env.BENCH_SAVE) { writeFileSync(`${OUT}/${run.market}.json`, `[${sales.map((s) => JSON.stringify(s)).join(",\n")}]`); continue; }
  let pools: LocalPools | undefined;
  if (run.newestOnly) {
    const newest = new Map<string, Sale>();
    for (const s of sales) if (!(newest.get(s.parcelId!)?.saleDate! >= s.saleDate)) newest.set(s.parcelId!, s);
    pools = new LocalPools([...newest.values()].map((s) => ({ ...s, armsLength: true }))); // the layer carries no validity code
  }
  const r = arvBacktest(sales, { valuer: currentValuer(m.value), pools, windowDays: run.windowDays, filter: run.filter });
  lines.push(`| ${m.name} | ${r.targets} | ${r.verified.n} | ${pct(r.verified.medianAbsErrHigh)} | ${pct(r.verified.lowOver15)} | ${pct(m.grade.medianError)} / ${pct(m.grade.lowOver15)} |`);
}
console.log(lines.join("\n"));
writeFileSync(`${OUT}/auto-values.md`, `${lines.join("\n")}\n`);
