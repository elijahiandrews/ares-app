// Test homes for the area estimate (bench/area-run.ts): a county value beside a real, dated sale price, read from the
// public layers already listed in `arcCountyList.ts`. No owner names or street addresses are asked for or saved.
//   npx tsx packages/rellm/bench/area-snapshot.ts [id ...]
// Big layers are sampled: runs of neighbouring pages spread evenly over the layer, so each run is dense in a few places.
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { ARC_COUNTIES, dayOf, mmddyyyy, yymmdd, type ArcCounty } from "../../engine/src/sources/arcCounties";

const OUT = "packages/rellm/bench/out/area";
const MAX_PAGES = Number(process.env.AREA_PAGES ?? 150), RUN = 10;
/** z: ZIP, i: parcel number (its leading digits mark the neighbourhood where there is no ZIP), v: county value, p: price, d: sale day,
 * a and c: neighbourhood and county FIPS, set by bench/area-files.ts where the source gives them. */
export interface AreaHome { z: string; i: string; v: number; p?: number; d?: string; y?: number; a?: string; c?: string }

type Row = Record<string, unknown>;
interface Place { id: string; state: string; layer: string; page: number; where: string; order: string; fields: Record<string, string | undefined>; read: (a: Row) => { price: number; day: string | null }; range?: [number, number, number]; byOffset?: boolean }

const n = (v: unknown) => { const x = Number(String(v ?? "").replace(/[$,]/g, "")); return Number.isFinite(x) ? x : 0; };
const fromList = (c: ArcCounty, over: Partial<Place> = {}): Place => ({
  id: c.id, state: c.state, layer: c.layer, page: c.page, where: c.where ?? "1=1", order: c.order, byOffset: c.byOffset,
  fields: { id: c.fields.id, value: c.fields.value, price: c.fields.salePrice, day: c.fields.saleDate, zip: c.fields.zip, year: c.fields.yearBuilt },
  read: (a) => ({ price: n(a[c.fields.salePrice ?? ""]), day: c.fields.saleDate ? (c.fields.saleDateYYMMDD ? yymmdd(a[c.fields.saleDate]) : c.fields.saleDateMDY ? mmddyyyy(a[c.fields.saleDate]) : dayOf(a[c.fields.saleDate])) : null }),
  ...over,
});
const of = (id: string) => ARC_COUNTIES.find((c) => c.id === id)!;

export const PLACES: Place[] = [
  // states with prices beside values, no live values today
  ...["co-statewide", "dc-washington", "ia-scott", "ma-statewide", "mn-open-parcels", "mn-hennepin", "nc-guilford", "ok-tulsa", "sc-greenville", "tn-davidson"].map((id) => fromList(of(id))),
  // states already valued from real sales: only here to grade the federal-price version where the truth is known
  ...["md-statewide", "nj-statewide", "oh-lake", "oh-clermont", "oh-stark-parcels", "va-york"].map((id) => fromList(of(id))),
  fromList(of("fl-statewide"), { fields: { id: "STATE_PAR_", value: "JV", price: "SALE_PRC1", day: "SALE_YR1", month: "SALE_MO1", zip: "PHY_ZIPCD", year: "ACT_YR_BLT" }, range: [0, 10_951_105, 5_500_000], where: "DOR_UC='001'",
    read: (a) => ({ price: n(a.SALE_PRC1), day: n(a.SALE_YR1) > 1990 && n(a.SALE_MO1) ? `${n(a.SALE_YR1)}-${String(n(a.SALE_MO1)).padStart(2, "0")}-15` : null }) }),
];

async function ask(url: string, body: Record<string, string>): Promise<any> {
  let last: unknown;
  for (let i = 0; i < 4; i++) {
    try {
      const r = await fetch(`${url}/query`, { method: "POST", body: new URLSearchParams({ f: "json", ...body }), signal: AbortSignal.timeout(90_000) });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const b = await r.json() as any;
      if (b.error) throw new Error(JSON.stringify(b.error).slice(0, 160));
      return b;
    } catch (e) { last = e; await new Promise((s) => setTimeout(s, 1500 * (i + 1))); }
  }
  throw last;
}

async function snap(p: Place) {
  const outFields = [...new Set([p.order, ...Object.values(p.fields).filter(Boolean)])].join(",");
  const stat = (t: string) => ask(p.layer, { where: p.where, outStatistics: JSON.stringify([{ statisticType: t, onStatisticField: p.order, outStatisticFieldName: "x" }]) }).then((b) => n(Object.values(b.features[0].attributes)[0]));
  // Florida's layer refuses counts and statistics: its object id range is the one the live loader reached
  const [lo, hi, total] = p.range ?? [await stat("min"), await stat("max"), n((await ask(p.layer, { where: p.where, returnCountOnly: "true" })).count)];
  const need = Math.ceil(total / p.page), pages = Math.min(need, MAX_PAGES), runs = need <= MAX_PAGES ? 1 : Math.floor(MAX_PAGES / RUN);
  const homes: AreaHome[] = [];
  let read = 0, noValue = 0, failed = 0;
  const starts = Array.from({ length: runs }, (_, i) => lo - 1 + Math.floor(((hi - lo) * i) / runs));
  const one = async (start: number) => {
    let after = start;
    for (let k = 0; k < (runs === 1 ? pages + 5 : RUN); k++) {
      let b: any;
      try { b = await ask(p.layer, { where: `(${p.where}) AND ${p.order}>${after}`, outFields, orderByFields: p.order, returnGeometry: "false", resultRecordCount: String(p.page) }); } catch (e) { failed++; console.error(p.id, String(e).slice(0, 160)); break; }
      const rows: Row[] = (b.features ?? []).map((f: any) => f.attributes);
      if (!rows.length) break;
      for (const a of rows) {
        read++;
        const v = n(a[p.fields.value!]);
        if (v <= 0) { noValue++; continue; }
        const s = p.read(a), z = String(a[p.fields.zip ?? ""] ?? "").trim().match(/^\d{5}/)?.[0] ?? "";
        const h: AreaHome = { z, i: String(a[p.fields.id!] ?? "").replace(/[^A-Za-z0-9]/g, ""), v };
        const y = n(a[p.fields.year ?? ""]); if (y > 1700) h.y = y;
        if (s.price > 0 && s.day && s.day >= "2023-07-01") { h.p = s.price; h.d = s.day; }
        homes.push(h);
      }
      after = Math.max(...rows.map((a) => n(a[p.order])));
    }
  };
  for (let i = 0; i < starts.length; i += 3) await Promise.all(starts.slice(i, i + 3).map(one));
  mkdirSync(OUT, { recursive: true });
  writeFileSync(`${OUT}/${p.id}.json`, JSON.stringify({ id: p.id, state: p.state, total, read, noValue, failed, homes }));
  const sold = homes.filter((h) => h.p);
  console.log(p.id, { total, read, noValue, failed, sold: sold.length, newest: sold.map((h) => h.d!).sort().at(-1), zips: new Set(homes.map((h) => h.z)).size });
}

async function philadelphia() {
  const homes: AreaHome[] = [];
  let after = 0, read = 0;
  for (;;) {
    const q = `select cartodb_id, parcel_number, zip_code, market_value, sale_price, sale_date, year_built from opa_properties_public where category_code_description ilike 'SINGLE FAMILY%' and cartodb_id > ${after} order by cartodb_id limit 20000`;
    const b = await (await fetch("https://phl.carto.com/api/v2/sql", { method: "POST", body: new URLSearchParams({ q }), signal: AbortSignal.timeout(90_000) })).json() as any;
    if (!b.rows) throw new Error(JSON.stringify(b).slice(0, 200));
    if (!b.rows.length) break;
    for (const a of b.rows) {
      read++;
      after = a.cartodb_id;
      if (!(n(a.market_value) > 0)) continue;
      const d = dayOf(a.sale_date), h: AreaHome = { z: String(a.zip_code ?? "").slice(0, 5), i: String(a.parcel_number), v: n(a.market_value) };
      if (n(a.sale_price) > 0 && d && d >= "2023-07-01") { h.p = n(a.sale_price); h.d = d; }
      homes.push(h);
    }
  }
  mkdirSync(OUT, { recursive: true });
  writeFileSync(`${OUT}/pa-philadelphia.json`, JSON.stringify({ id: "pa-philadelphia", state: "PA", total: read, read, noValue: 0, failed: 0, homes }));
  console.log("pa-philadelphia", { read, sold: homes.filter((h) => h.p).length });
}

const want = process.argv.slice(2);
for (const p of PLACES) if ((!want.length || want.includes(p.id)) && !(existsSync(`${OUT}/${p.id}.json`) && !want.length)) await snap(p).catch((e) => console.error(p.id, "FAILED", String(e).slice(0, 200)));
if (!want.length || want.includes("pa-philadelphia")) await philadelphia().catch((e) => console.error("pa-philadelphia FAILED", String(e).slice(0, 200)));
