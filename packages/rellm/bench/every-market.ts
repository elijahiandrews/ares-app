// `npx tsx packages/rellm/bench/every-market.ts [id ...]`: grades every place whose free files hold a resale history AND house
// sizes, all on the same test and settings, before any of them goes in engine `AUTO_MARKETS` (2026-12-28, Elijah: "do this
// for every market at once"). Real flips only (the resale is the true fixed-up price), valued from the sales before them.
// Names of buyers and sellers are never asked for. Files are kept in EM_TMP (default /tmp/every-market), never committed.
// St. Louis City publishes Access files: EM_STL points at its rows as JSON ({id,t,d,p,n,sq,yr,zip,a}).
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { COOK_HOMES, cookToSales, pin14, type CookCharRow, type CookSaleRow, type CookUniverseRow } from "../../engine/src/sources/cookHomes";
import { NYC_PAGE, NYC_ROLLING, NYC_YEARLY, nycHomeSales, nycPageUrl, nycWhole } from "../../engine/src/sources/newYorkCity";
import type { Sale } from "../../engine/src/types";
import { valueFromSales, type ValueOptions } from "../../engine/src/valuation";
import { ALLEGHENY_PAGE, alleghenyHomeSales, alleghenyPageUrl, alleghenyRows, alleghenyWhole } from "../../engine/src/sources/allegheny";
import { franklinPageUrl, franklinToSales } from "../../engine/src/sources/atlasHomes";
import { arvBacktest, currentValuer, LocalPools, type Valuer } from "./arv";

const TMP = process.env.EM_TMP ?? "/tmp/every-market", SINCE = "2023-06-01", TODAY = new Date().toISOString().slice(0, 10);
type Row = Record<string, any>;
const n = (v: unknown) => { const x = Number(String(v ?? "").replace(/[$,]/g, "")); return Number.isFinite(x) && x > 0 ? x : null; };
const key = (v: unknown) => String(v ?? "").replace(/\s+/g, "").toUpperCase();

async function json(url: string, init?: RequestInit, tries = 6): Promise<any> {
  for (let i = 0; ; i++) {
    try {
      const r = await fetch(url, { ...init, signal: AbortSignal.timeout(120_000) });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const b = await r.json();
      if (b?.error) throw new Error(JSON.stringify(b.error).slice(0, 200));
      return b;
    } catch (e) { if (i >= tries - 1) throw e; await new Promise((s) => setTimeout(s, 2000 * (i + 1))); }
  }
}
/** Every row of an ArcGIS layer, by object id, in four lanes. */
async function layer(url: string, where: string, fields: string, page = 2000, order = "OBJECTID"): Promise<Row[]> {
  const ask = (b: Record<string, string>) => json(`${url}/query`, { method: "POST", body: new URLSearchParams({ f: "json", ...b }) });
  const edge = async (t: string) => Number(Object.values((await ask({ where, outStatistics: JSON.stringify([{ statisticType: t, onStatisticField: order, outStatisticFieldName: "x" }]) })).features[0].attributes)[0]);
  const lo = await edge("min"), hi = await edge("max"), out: Row[] = [];
  await Promise.all([0, 1, 2, 3].map(async (i) => {
    let after = lo - 1 + Math.floor(((hi - lo + 1) * i) / 4); const end = lo - 1 + Math.floor(((hi - lo + 1) * (i + 1)) / 4);
    for (;;) {
      const rows: Row[] = ((await ask({ where: `(${where}) AND ${order}>${after} AND ${order}<=${end}`, outFields: `${order},${fields}`, orderByFields: order, returnGeometry: "false", resultRecordCount: String(page) })).features ?? []).map((f: any) => f.attributes);
      if (!rows.length) return;
      out.push(...rows); after = Number(rows.at(-1)![order]);
    }
  }));
  return out;
}
async function soda(base: string, q: Record<string, string>): Promise<Row[]> {
  const out: Row[] = [];
  for (let o = 0; ; o += 50_000) { const p: Row[] = await json(`${base}?${new URLSearchParams({ ...q, $limit: "50000", $offset: String(o) })}`); out.push(...p); if (p.length < 50_000) return out; }
}
function csv(text: string): Row[] {
  const rows: string[][] = []; let row: string[] = [], cell = "", q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += c; }
    else if (c === '"') q = true;
    else if (c === ",") { row.push(cell); cell = ""; }
    else if (c === "\n" || c === "\r") { if (cell || row.length) { row.push(cell); rows.push(row); } row = []; cell = ""; }
    else cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  const head = rows[0].map((h) => h.replace(/^\uFEFF/, "").trim());
  return rows.slice(1).map((r) => Object.fromEntries(head.map((h, i) => [h, r[i]])));
}
const sale = (o: { id: string; address?: string; zip: string; date: string; price: number | null; sqft: number | null; arms: boolean; built?: number | null; lat?: number | null; lng?: number | null }): Sale => ({
  parcelId: o.id, address: o.address || o.id, zip: o.zip, saleDate: o.date, price: o.price ?? 0, sqft: o.sqft, armsLength: o.arms, buyer: "PERSON", seller: "PERSON", condition: "unknown",
  lat: o.lat ?? null, lng: o.lng ?? null, facts: { yearBuilt: o.built ?? null },
});
const day = (ms: unknown) => new Date(Number(ms)).toISOString().slice(0, 10);
const mdy = (v: unknown) => { const m = String(v ?? "").match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/); return m ? `${m[3]}-${m[1].padStart(2, "0")}-${m[2].padStart(2, "0")}` : String(v ?? "").slice(0, 10); };

const PLACES: Record<string, () => Promise<Sale[]>> = {
  /** The same Assessor files as Chicago, for the 30 townships outside the city. */
  "cook-suburbs": async () => {
    const rows = (await soda(COOK_HOMES.sales, {
      $select: "pin,sale_date,sale_price,class,township_code,is_multisale,sale_filter_same_sale_within_365,sale_filter_less_than_10k,sale_filter_deed_type",
      $where: `sale_date >= '${SINCE}T00:00:00' AND township_code < '70' AND starts_with(class, '2')`, $order: "sale_date",
    })) as CookSaleRow[];
    const pins = [...new Set(rows.map((r) => pin14(r.pin)))], chars = new Map<string, CookCharRow>(), places = new Map<string, CookUniverseRow>();
    const jobs = Array.from({ length: Math.ceil(pins.length / 250) }, (_, i) => pins.slice(i * 250, i * 250 + 250));
    await Promise.all([0, 1, 2, 3, 4, 5].map(async () => {
      for (let b = jobs.shift(); b; b = jobs.shift()) {
        const list = b.map((p) => `'${p}'`).join(",");
        const [c, u] = await Promise.all([
          json(`${COOK_HOMES.chars}?${new URLSearchParams({ $select: "pin,year,card,char_yrblt,char_bldg_sf,char_land_sf,char_beds,char_fbath,char_hbath,char_cnst_qlty,char_type_resd", $where: `pin in (${list}) AND year >= 2023`, $limit: "5000" })}`),
          json(`${COOK_HOMES.universe}?${new URLSearchParams({ $select: "pin,lat,lon,zip_code", $where: `pin in (${list})`, $limit: "5000" })}`),
        ]);
        for (const r of c as CookCharRow[]) { const k = pin14(r.pin), prev = chars.get(k); if (!prev || Number(r.year) > Number(prev.year) || (Number(r.year) === Number(prev.year) && Number(r.card) < Number(prev.card))) chars.set(k, r); }
        for (const r of u as CookUniverseRow[]) places.set(pin14(r.pin), r);
      }
    }));
    return cookToSales(rows, chars, places);
  },
  /** City of Milwaukee: arm's-length sales by year with the finished size; ZIP from the Master Property File (both CC BY). */
  "wi-milwaukee": async () => {
    const pkg = async (id: string) => (await json(`https://data.milwaukee.gov/api/3/action/package_show?id=${id}`)).result.resources as Row[];
    const text = async (u: string) => (await fetch(u)).text();
    const roll = new Map(csv(await text((await pkg("mprop")).find((r) => r.format === "CSV")!.url)).map((a) => [String(a.TAXKEY).padStart(10, "0"), String(a.GEO_ZIP_CODE ?? "").slice(0, 5)]));
    const files = (await pkg("property-sales-data")).filter((r) => /^202[2-9]$/.test(r.name.trim()));
    return (await Promise.all(files.map(async (r) => csv(await text(r.url))))).flat().filter((s) => s.PropType === "Residential" && Number(s.Units) === 1)
      .map((s) => sale({ id: String(s.taxkey).padStart(10, "0"), address: s.Address, zip: roll.get(String(s.taxkey).padStart(10, "0")) ?? "", date: mdy(s.Sale_date), price: n(s.Sale_price), sqft: n(s.FinishedSqft), arms: true, built: n(s.Year_Built) }));
  },
  /** Washington, DC: every recorded sale with the tax office's qualified mark, and sizes from its appraisal file (CC BY 4.0). */
  "dc-washington": async () => {
    const L = "https://maps2.dcgis.dc.gov/dcgis/rest/services/DCGIS_DATA/Property_and_Land_WebMercator/FeatureServer";
    const [s, h, o] = await Promise.all([
      layer(`${L}/57`, `SALE_DATE>=DATE '${SINCE}' AND SALE_PRICE>=10000`, "SSL,SALE_DATE,SALE_PRICE,QUALIFIED"),
      layer(`${L}/25`, "GBA>0", "SSL,GBA,AYB,BLDG_NUM,NUM_UNITS"),
      layer("https://maps2.dcgis.dc.gov/dcgis/rest/services/DCGIS_DATA/Property_and_Land/MapServer/40", "USECODE IN ('011','012','013')", "SSL,PREMISEADD"),
    ]);
    const size = new Map(h.filter((x) => Number(x.BLDG_NUM) === 1).map((x) => [key(x.SSL), x])), at = new Map(o.map((x) => [key(x.SSL), String(x.PREMISEADD ?? "")]));
    return s.filter((x) => size.has(key(x.SSL)) && at.has(key(x.SSL))).map((x) => { const k = key(x.SSL), a = at.get(k)!; return sale({ id: k, address: a, zip: a.match(/(\d{5})\s*$/)?.[1] ?? "", date: day(x.SALE_DATE), price: n(x.SALE_PRICE), sqft: n(size.get(k)!.GBA), arms: x.QUALIFIED === "Q", built: n(size.get(k)!.AYB) }); });
  },
  /** Denver, as the loader reads it: the parcel file, with each house's newest sale. */
  "co-denver": async () => (await layer("https://services1.arcgis.com/zdB7qR0BtYrg0Xpl/arcgis/rest/services/ODC_PROP_PARCELS_A/FeatureServer/245",
    "SALE_YEAR>=2023 AND SALE_PRICE>=10000 AND RES_ABOVE_GRADE_AREA>0 AND TOT_UNITS=1 AND (D_CLASS_CN LIKE 'SFR%' OR D_CLASS_CN='RESIDENTIAL-ROWHOUSE')",
    "SCHEDNUM,SITUS_ADDRESS_LINE1,SITUS_ZIP,RES_ABOVE_GRADE_AREA,RES_ORIG_YEAR_BUILT,SALE_YEAR,SALE_MONTHDAY,SALE_PRICE,ASAL_INSTR,RECEPTION_NUM"))
    .map((x) => { const md = String(x.SALE_MONTHDAY).padStart(4, "0"); return sale({ id: x.SCHEDNUM, address: x.SITUS_ADDRESS_LINE1, zip: String(x.SITUS_ZIP ?? "").slice(0, 5), date: `${x.SALE_YEAR}-${md.slice(0, 2)}-${md.slice(2)}`, price: n(x.SALE_PRICE), sqft: n(x.RES_ABOVE_GRADE_AREA), arms: /^(WD|SW|GW|BS)\b/.test(String(x.ASAL_INSTR)), built: n(x.RES_ORIG_YEAR_BUILT) }); }),
  /** Not a market of its own: Denver's flips, from its transfers since 2010 and the Assessor's house file; warranty deeds are the market ones (the file has no code). */
  "co-denver-history": async () => {
    const D = "https://services1.arcgis.com/zdB7qR0BtYrg0Xpl/arcgis/rest/services";
    const [s, h, p] = await Promise.all([
      layer(`${D}/ODC_real_property_sales_and_transfers/FeatureServer/51`, "SALE_YEAR>=2023 AND SALE_PRICE>=10000", "PARID,RECEPTION_NUM,INSTRUMENT,SALE_YEAR,SALE_MONTHDAY,SALE_PRICE"),
      layer(`${D}/ODC_real_property_residential_characteristics/FeatureServer/50`, "AREA_ABG>0 AND UNITS=1 AND (D_CLASS_CN LIKE 'SFR%' OR D_CLASS_CN='RESIDENTIAL-ROWHOUSE')", "PARID,CD,SITE_NBR,SITE_DIR,SITE_NAME,SITE_MODE,AREA_ABG,CCYRBLT,PROP_CLASS,NBHD_1"),
      layer(`${D}/ODC_PROP_PARCELS_A/FeatureServer/245`, "1=1", "SCHEDNUM,SITUS_ZIP").catch((e) => { console.error("denver ZIPs", String(e)); return [] as Row[]; }),
    ]);
    const pad = (v: unknown) => String(v ?? "").trim().padStart(13, "0"), zip = new Map(p.map((x) => [pad(x.SCHEDNUM), String(x.SITUS_ZIP ?? "").slice(0, 5)]));
    const size = new Map(h.filter((x) => Number(x.CD) === 1).map((x) => [pad(x.PARID), x])), lots = new Map<string, number>();
    for (const x of s) lots.set(`${x.RECEPTION_NUM}`, (lots.get(`${x.RECEPTION_NUM}`) ?? 0) + 1);
    return s.filter((x) => size.has(pad(x.PARID))).map((x) => { const k = pad(x.PARID), a = size.get(k)!, md = String(x.SALE_MONTHDAY).padStart(4, "0"); return sale({ id: k, address: [a.SITE_NBR, a.SITE_DIR, a.SITE_NAME, a.SITE_MODE].filter(Boolean).join(" "), zip: zip.get(k) || `N${a.NBHD_1}`, date: `${x.SALE_YEAR}-${md.slice(0, 2)}-${md.slice(2)}`, price: n(x.SALE_PRICE), sqft: n(a.AREA_ABG), arms: /^(WD|SW|BS|SP)$/.test(String(x.INSTRUMENT).trim()) && lots.get(`${x.RECEPTION_NUM}`) === 1, built: n(a.CCYRBLT) }); });
  },
  /** New York City one to three family houses: the city's yearly and rolling files, as the loader reads them. */
  "ny-nyc": async () => {
    const out = new Map<string, Sale>();
    for (const r of [NYC_YEARLY, NYC_ROLLING]) for (let o = 0; ; ) {
      const rows: Row[] = await json(nycPageUrl(r, SINCE, o)), whole = nycWhole(rows);
      for (const s of nycHomeSales(whole, SINCE)) if (s.sqft) out.set(s.deedKey, { ...s, buyer: "PERSON", seller: "PERSON" });
      if (rows.length < NYC_PAGE) break;
      o += whole.length;
    }
    return [...out.values()];
  },
  /** Columbus (Franklin County, OH): the Auditor's validated one-house sales, published by whole years, over its parcel roll. */
  "oh-franklin": async () => {
    const [s, h] = await Promise.all([
      layer("https://services1.arcgis.com/7r2Wl09a1Apy459r/arcgis/rest/services/ValidSalePoints_CYHV/FeatureServer/0", "SALE_PRICE>=10000", "PARCELID,SALE_DATE,SALE_PRICE"),
      layer("https://gis.franklincountyohio.gov/hosting/rest/services/ParcelFeatures/Parcel_Features/MapServer/0", "CLASSCD LIKE '51%' AND RESFLRAREA_AG>0", "PARCELID,SITEADDRESS,ZIPCD,CLASSCD,RESFLRAREA_AG,RESYRBLT", 1000),
    ]);
    const roll = new Map(h.map((x) => [String(x.PARCELID), x]));
    return s.filter((x) => /^51[01]/.test(roll.get(String(x.PARCELID))?.CLASSCD ?? "")).map((x) => { const a = roll.get(String(x.PARCELID))!; return sale({ id: String(x.PARCELID), address: a.SITEADDRESS, zip: String(a.ZIPCD ?? "").slice(0, 5), date: day(x.SALE_DATE), price: n(x.SALE_PRICE), sqft: n(a.RESFLRAREA_AG), arms: true, built: n(a.RESYRBLT) }); });
  },
  /** Pittsburgh (Allegheny County, PA), as the loader reads it: by ZIP, one sale a deed. */
  "pa-allegheny": async () => {
    const out: Sale[] = [];
    for (let o = 0; ; ) {
      const all = alleghenyRows(await json(alleghenyPageUrl(SINCE, o))), whole = alleghenyWhole(all);
      out.push(...alleghenyHomeSales(whole, SINCE));
      if (all.length < ALLEGHENY_PAGE) return out.map((s) => ({ ...s, buyer: "PERSON", seller: "PERSON" }));
      o += whole.length;
      await new Promise((r) => setTimeout(r, 10_000)); // the portal asks for ten seconds between requests
    }
  },
  /** Not a market of its own: Columbus's flips, from the Auditor's older sales feed (it stopped on July 16, 2025). */
  "oh-franklin-history": async () => {
    const out: Sale[] = [];
    for (const q of ["2023-06-01", "2023-09-01", "2023-12-01", "2024-03-01", "2024-06-01", "2024-09-01", "2024-12-01", "2025-03-01", "2025-06-01"]) {
      const to = new Date(Date.parse(q) + 92 * 864e5).toISOString().slice(0, 10);
      for (let o = 0; ; o += 2000) { const b = await json(franklinPageUrl(q, to, o)); out.push(...franklinToSales(b.features ?? [])); if ((b.features ?? []).length < 2000) break; }
    }
    return [...new Map(out.map((s) => [`${s.parcelId}|${s.saleDate}|${s.price}`, { ...s, buyer: "PERSON", seller: "PERSON" }])).values()];
  },
  /** St. Louis City, the one Missouri place that publishes prices. Valid, investor, rapid resale and "rehab before" codes. */
  "mo-st-louis-city": async () => (JSON.parse(readFileSync(process.env.EM_STL ?? `${TMP}/stl.json`, "utf8")) as Row[])
    .map((x) => sale({ id: x.id, address: x.a, zip: x.zip, date: x.d, price: n(x.p), sqft: n(x.sq), arms: [10, 11, 12, 13, 51].includes(x.t) && (x.n ?? 1) <= 1, built: n(x.yr) })),
};

/** Published by whole years: a house is valued from sales up to the December before, as the app would have had them. */
const YEARLY = new Set(["oh-franklin"]);
const yearlyValuer = (opts: Partial<ValueOptions>): Valuer => (subject, prior, before) => { const jan = `${Number(before.slice(0, 4)) - Number(process.env.EM_LAG ?? 0)}-01-01`; return valueFromSales(subject, prior.filter((s) => s.saleDate < jan), { ...opts, before: jan }); };

mkdirSync(TMP, { recursive: true });
const pct = (x: number | null) => (x == null ? "n/a" : `${(100 * x).toFixed(1)}%`);
/** Places whose file keeps one sale a house: the flips come from another list, the comps from the file the app would load. */
const HISTORY: Record<string, string> = { "oh-franklin": "oh-franklin-history", "co-denver": "co-denver-history" };
const want = process.argv.slice(2);
const kept = async (id: string): Promise<Sale[]> => {
  const f = `${TMP}/${id}.json`;
  if (!existsSync(f)) writeFileSync(f, JSON.stringify(await PLACES[id]()));
  return (JSON.parse(readFileSync(f, "utf8")) as Sale[]).filter((s) => s.saleDate <= TODAY && s.saleDate >= SINCE && s.price >= 10_000 && s.zip);
};
console.log("| Place | Sales with a size | Newest | Window | Flips | Trusted values | Typical miss | Low 15%+ over | High runs | Pass (90+, 18.1%, 18.7%) |\n| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |");
for (const id of want.length ? want : Object.keys(PLACES).filter((x) => !Object.values(HISTORY).includes(x))) {
  const sales = await kept(id).catch((e) => { console.error(id, "FAILED", String(e?.stack ?? e).slice(0, 400)); return [] as Sale[]; });
  const flips = HISTORY[id] ? await kept(HISTORY[id]) : null;
  const live = process.env.EM_ZIP_ONLY ? sales.map((s) => ({ ...s, lat: null, lng: null })) : sales; // matched by ZIP alone
  for (const windowDays of [365, 730]) for (const lowCushion of [Number(process.env.EM_CUSHION ?? 0.15)]) {
    const r = arvBacktest(flips ?? live, { pools: flips ? new LocalPools(live) : undefined, valuer: (YEARLY.has(id) ? yearlyValuer : currentValuer)({ lowCushion }), windowDays }), v = r.verified;
    const pass = v.n >= 90 && v.medianAbsErrHigh! <= 0.181 && v.lowOver15! <= 0.187;
    console.log(`| ${id} | ${live.filter((s) => s.armsLength && s.sqft).length} | ${live.map((s) => s.saleDate).sort().at(-1)} | ${windowDays} | ${r.targets} | ${v.n} | ${pct(v.medianAbsErrHigh)} | ${pct(v.lowOver15)} | ${pct(r.medianBiasHigh)} | ${pass ? "yes" : "no"} |`);
  }
}
