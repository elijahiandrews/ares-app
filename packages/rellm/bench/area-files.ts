// Test homes for places whose sales come in a separate free file from their county values (2026-12-27, "do the free states
// file"). Same output as bench/area-snapshot.ts; graded by bench/area-run.ts.
//   npx tsx packages/rellm/bench/area-files.ts [id ...]
// Only parcel number, value, price, sale day, ZIP or neighbourhood are kept. Several of these files carry buyer and seller
// names, addresses and phone numbers: those columns are never read (Indiana's contact file is not even unzipped).
// Needs curl and unzip. Downloads go to AREA_TMP (default /tmp/area-files).
import { execFileSync } from "node:child_process";
import { createReadStream, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createInterface } from "node:readline";
import type { AreaHome } from "./area-snapshot";

const OUT = "packages/rellm/bench/out/area", TMP = process.env.AREA_TMP ?? "/tmp/area-files", SINCE = "2023-07-01";
type Row = Record<string, unknown>;
const n = (v: unknown) => { const x = Number(String(v ?? "").replace(/[$,]/g, "")); return Number.isFinite(x) ? x : 0; };
const key = (v: unknown) => String(v ?? "").replace(/[^A-Za-z0-9]/g, "").toUpperCase();
const zip5 = (v: unknown) => String(v ?? "").trim().match(/^\d{5}/)?.[0] ?? "";
const ymd = (v: unknown) => { const t = Number(v); return Number.isFinite(t) && t > 0 ? new Date(t).toISOString().slice(0, 10) : ""; };
const mdy = (v: unknown) => { const m = String(v ?? "").match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/); return m ? `${m[3]}-${m[1].padStart(2, "0")}-${m[2].padStart(2, "0")}` : ""; };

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
const file = (name: string, url: string) => { mkdirSync(TMP, { recursive: true }); const p = `${TMP}/${name}`; if (!existsSync(p)) execFileSync("curl", ["-sSfL", "-m", "280", "-A", "AcqDesk data check", "-o", p, url]); return p; };

async function post(url: string, body: Record<string, string>): Promise<any> {
  let last: unknown;
  for (let i = 0; i < 4; i++) {
    try {
      const r = await fetch(url, { method: "POST", body: new URLSearchParams(body), signal: AbortSignal.timeout(90_000) });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const b = await r.json() as any;
      if (b.error) throw new Error(JSON.stringify(b.error).slice(0, 160));
      return b;
    } catch (e) { last = e; await new Promise((s) => setTimeout(s, 1500 * (i + 1))); }
  }
  throw last;
}
/** Every row of an ArcGIS layer, by object id. */
async function layer(url: string, where: string, fields: string, page: number, order = "OBJECTID"): Promise<Row[]> {
  const stat = async (t: string) => n(Object.values((await post(`${url}/query`, { f: "json", where, outStatistics: JSON.stringify([{ statisticType: t, onStatisticField: order, outStatisticFieldName: "x" }]) })).features[0].attributes)[0]);
  const lo = await stat("min"), hi = await stat("max"), out: Row[] = [], LANES = 4;
  await Promise.all(Array.from({ length: LANES }, async (_, i) => {
    let after = lo - 1 + Math.floor(((hi - lo + 1) * i) / LANES); const end = lo - 1 + Math.floor(((hi - lo + 1) * (i + 1)) / LANES);
    for (;;) {
      const b = await post(`${url}/query`, { f: "json", where: `(${where}) AND ${order}>${after} AND ${order}<=${end}`, outFields: `${order},${fields}`, orderByFields: order, returnGeometry: "false", resultRecordCount: String(page) });
      const rows: Row[] = (b.features ?? []).map((f: any) => f.attributes);
      if (!rows.length) return;
      out.push(...rows); after = n(rows[rows.length - 1][order]);
    }
  }));
  return out;
}
/** A spread of pages over a big layer: enough for a county's median value. */
async function sample(url: string, where: string, fields: string, page: number, order = "OBJECTID", runs = 40): Promise<Row[]> {
  const stat = async (t: string) => n(Object.values((await post(`${url}/query`, { f: "json", where: "1=1", outStatistics: JSON.stringify([{ statisticType: t, onStatisticField: order, outStatisticFieldName: "x" }]) })).features[0].attributes)[0]);
  const lo = await stat("min"), hi = await stat("max"), out: Row[] = [];
  for (let i = 0; i < runs; i += 4) await Promise.all([0, 1, 2, 3].map(async (k) => {
    const from = lo - 1 + Math.floor(((hi - lo) * (i + k)) / runs);
    out.push(...((await post(`${url}/query`, { f: "json", where: `(${where}) AND ${order}>${from}`, outFields: fields, orderByFields: order, returnGeometry: "false", resultRecordCount: String(page) })).features ?? []).map((f: any) => f.attributes));
  }));
  return out;
}
const save = (id: string, state: string, homes: AreaHome[], note: Row = {}) => {
  const ok = homes.filter((h) => h.v > 0), sold = ok.filter((h) => h.p);
  mkdirSync(OUT, { recursive: true });
  writeFileSync(`${OUT}/${id}.json`, JSON.stringify({ id, state, total: homes.length, read: homes.length, noValue: homes.length - ok.length, failed: 0, homes: ok }));
  console.log(id, { homes: ok.length, sold: sold.length, newest: sold.map((h) => h.d!).sort().at(-1), areas: new Set(ok.map((h) => h.a ?? h.z)).size, ...note });
};
/** Lay a list of sales over a roll by parcel number: the newest good sale of each house. */
function lay(roll: Map<string, AreaHome>, sales: { i: string; p: number; d: string }[]) {
  let hit = 0;
  for (const s of sales) {
    if (!(s.p > 0) || s.d < SINCE) continue;
    const h = roll.get(s.i); if (!h) continue;
    hit++; if (!h.d || s.d > h.d) { h.p = s.p; h.d = s.d; }
  }
  return { sales: sales.length, matched: hit };
}

// Indiana, sales disclosure forms (Department of Local Government Finance, through STATS Indiana), weekly
interface Form { i: string; price: number; day: string; fips: string; zip: string; value: number; cls: string }
let forms: Form[] | null = null;
async function indiana(): Promise<Form[]> {
  if (forms) return forms;
  const lines = async function* (path: string) {
    const b = readFileSync(path).subarray(0, 2), wide = b[0] === 0xff && b[1] === 0xfe;
    let head: string[] | null = null;
    for await (const l of createInterface({ input: createReadStream(path, wide ? "utf16le" : "utf8"), crlfDelay: Infinity })) {
      const c = l.replace(/^\uFEFF/, "").replace(/^"|"$/g, "").split('"\t"');
      if (!head) { head = c; continue; }
      if (c.length === head.length) { const h = head; yield (k: string) => c[h.indexOf(k)]; }
    }
  };
  const out: Form[] = [];
  for (const y of ["2023", "2024", "2025", "2026"]) {
    const z = file(`in-${y}.zip`, `https://www.stats.indiana.edu/sdfdata/SDF_${y}.zip`), dir = `${TMP}/in-${y}`;
    execFileSync("unzip", ["-qo", z, "SALEDISC.txt", "SALEPARCEL.txt", "-d", dir]);
    const good = new Map<string, { price: number; day: string; fips: string }>();
    // the county assessor has checked the sale and calls it valid for setting values; prices are in cents
    for await (const g of lines(`${dir}/SALEDISC.txt`)) if (g("P2_16_Valid_Trending") === "Y" && g("C10_Residential_Property") === "Y") good.set(g("SDF_ID"), { price: n(g("E1_Sales_Price")) / 100, day: g("C7_Conveyance_Date"), fips: `18${String(n(g("County_ID")) * 2 - 1).padStart(3, "0")}` });
    const parcels = new Map<string, (Form | null)>();
    for await (const g of lines(`${dir}/SALEPARCEL.txt`)) {
      const id = g("SDF_ID"), s = good.get(id); if (!s) continue;
      // a second parcel on the form: one price for several, not this house's
      parcels.set(id, parcels.has(id) ? null : { i: key(g("P2_1_Parcel_Num_Verified") || g("A1_Parcel_Number")), ...s, zip: zip5(g("A5_ZipCode")), value: n(g("P2_5_Total_AV")), cls: g("P2_6_Prop_Class_Code") });
    }
    for (const p of parcels.values()) if (p && p.day <= new Date().toISOString().slice(0, 10)) out.push(p);
  }
  return (forms = out);
}

const PLACES: Record<string, () => Promise<void>> = {
  "in-statewide": async () => {
    // the county value written on the form itself when it was filed
    const f = (await indiana()).filter((x) => /^5[1-3]\d$/.test(x.cls) && x.day >= SINCE && x.zip);
    save("in-statewide", "IN", f.map((x) => ({ z: x.zip, c: x.fips, i: x.i, v: x.value, p: x.price, d: x.day })), { counties: new Set(f.map((x) => x.fips)).size });
  },
  "in-marion": async () => {
    const roll = new Map((await layer("https://gis.indy.gov/server/rest/services/MapIndy/MapIndyProperty/MapServer/10", "PROPERTY_SUB_CLASS BETWEEN 510 AND 531", "STATEPARCELNUMBER,ZIPCODE,ASSESSORYEAR_TOTALAV", 1000)).map((a) => [key(a.STATEPARCELNUMBER), { z: zip5(a.ZIPCODE), c: "18097", i: key(a.STATEPARCELNUMBER), v: n(a.ASSESSORYEAR_TOTALAV) } as AreaHome]));
    const m = lay(roll, (await indiana()).filter((x) => x.fips === "18097").map((x) => ({ i: x.i, p: x.price, d: x.day })));
    save("in-marion", "IN", [...roll.values()], m);
  },
  // Pima County Assessor, affidavits of sale, rebuilt nightly ("created for public use"); the file gives the month
  "az-pima": async () => {
    const roll = new Map((await layer("https://gis.tucsonaz.gov/arcgis/rest/services/IT/ZoomTucson/MapServer/32", "PARCEL_USE LIKE '01%'", "PARCEL,SITE_ZIP,FCV", 2000)).map((a) => [key(a.PARCEL), { z: zip5(a.SITE_ZIP), c: "04019", i: key(a.PARCEL), v: n(a.FCV) } as AreaHome]));
    const sales = ["2023", "2024", "2025", "2026"].flatMap((y) => { const z = file(`pima-${y}.zip`, `https://www.asr.pima.gov/Downloads/Data/sales/${y}//SALE${y}.ZIP`); return csv(execFileSync("unzip", ["-p", z, "*.csv"], { maxBuffer: 1 << 28 }).toString("latin1")); });
    const good = sales.filter((s) => /^(Good Sale|Buyer\/Seller has an Out)/.test(String(s.ValidationDescription)) && s.PartialInterest === "No" && s.BuyerSellerRelated === "No");
    save("az-pima", "AZ", [...roll.values()], lay(roll, good.map((s) => ({ i: key(s.Parcel), p: n(s.SalePrice), d: `${String(s.SaleDate).slice(0, 4)}-${String(s.SaleDate).slice(4, 6)}-15` }))));
  },
  // Vermont property transfer returns (VCGI Open Geodata, weekly), joined on SPAN
  "vt-statewide": async () => {
    const co = (span: string) => VT_COUNTY[span.slice(0, 3)] ?? "";
    const pt = await layer("https://services1.arcgis.com/BkFxaEFNwHqX3tAw/arcgis/rest/services/FS_VCGI_OPENDATA_Cadastral_PTTR_point_WM_v1_view/FeatureServer/0", `closeDate>=DATE '${SINCE}' AND ValPdOrTrn>0`, "span,countyCode,closeDate,RlPrVlPdTr,prTxEx,prTxExDesc,intUDPdesc,famMemDesc,blCn1,bUsePrDesc", 2000);
    const good = pt.filter((s) => /^(No exemption|Please use this)/.test(String(s.prTxExDesc)) && s.intUDPdesc === "Fee Simple" && !s.famMemDesc && s.blCn1 === "02");
    for (const s of pt) { const k = key(s.span).slice(0, 3); if (k.length === 3 && s.countyCode) VT_COUNTY[k] ??= `50${String(n(s.countyCode) * 2 - 1).padStart(3, "0")}`; }
    const roll = new Map((await layer("https://services1.arcgis.com/BkFxaEFNwHqX3tAw/ArcGIS/rest/services/FS_VCGI_OPENDATA_Cadastral_VTPARCELS_poly_standardized_parcels_SP_v1/FeatureServer/0", "CAT IN ('R1','R2')", "SPAN,REAL_FLV", 2000)).map((a) => { const i = key(a.SPAN); return [i, { z: "", a: i.slice(0, 3), c: co(i), i, v: n(a.REAL_FLV) } as AreaHome]; }));
    save("vt-statewide", "VT", [...roll.values()].filter((h) => h.c), lay(roll, good.map((s) => ({ i: key(s.span), p: n(s.RlPrVlPdTr), d: ymd(s.closeDate) }))));
  },
  // Lancaster County Assessor, qualified sales of the last 12 months, with the county value beside each
  "ne-lancaster": async () => {
    const roll = new Map((await layer("https://gis.lincoln.ne.gov/public/rest/services/Assessor/ParcelInformation/MapServer/0", "RESYRBLT>0 AND CLASSCD='R1'", "PARCELID,NGHBRHDCD,CNTASSDVAL", 2000, "OBJECTID")).map((a) => [key(a.PARCELID), { z: "", a: String(a.NGHBRHDCD ?? "").slice(0, 4), c: "31109", i: key(a.PARCELID), v: n(a.CNTASSDVAL) } as AreaHome]));
    const s = await layer("https://gis.lincoln.ne.gov/public/rest/services/Assessor/PropertySales/MapServer/1", "PropType='Res' AND SaleValidityCode='01'", "PID,SalePrice,SaleDate", 2000);
    save("ne-lancaster", "NE", [...roll.values()], lay(roll, s.map((x) => ({ i: key(x.PID), p: n(x.SalePrice), d: ymd(x.SaleDate) }))));
  },
  // Portland: the regional tax lots carry market value and the last sale (sale prices for Multnomah County only)
  "or-multnomah": async () => {
    const a = await layer("https://www.portlandmaps.com/arcgis/rest/services/Public/Taxlots/MapServer/0", "COUNTY='M' AND PRPCD_DESC='RESIDENTIAL IMPROVED'", "RNO,SITEZIP,TOTALVAL3,SALEDATE,SALEPRICE", 4000);
    save("or-multnomah", "OR", a.map((x) => { const d = mdy(x.SALEDATE), h: AreaHome = { z: zip5(x.SITEZIP), c: "41051", i: key(x.RNO), v: n(x.TOTALVAL3) }; if (n(x.SALEPRICE) > 0 && d >= SINCE && d <= new Date().toISOString().slice(0, 10)) { h.p = n(x.SALEPRICE); h.d = d; } return h; }));
  },
  // Augusta-Richmond County, GA: the sales table carries the county's market value for the parcel
  "ga-augusta": async () => {
    const G = "https://gismap.augustaga.gov/arcgis/rest/services/QueryLayers/MapServer/4/query", homes: AreaHome[] = [];
    for (let o = 0; ; o += 1000) {
      const b = await post(G, { f: "json", where: `REASON='FAIR MARKET VALUE' AND SALEDATE>=DATE '${SINCE}'`, outFields: "PIN,SALEDATE,SALEPRICE,MKTVAL", orderByFields: "SALEKEY", resultOffset: String(o), resultRecordCount: "1000" });
      for (const f of b.features) { const a = f.attributes, i = key(a.PIN), d = ymd(a.SALEDATE); if (d <= new Date().toISOString().slice(0, 10)) homes.push({ z: "", a: i.slice(0, 3), c: "13245", i, v: n(a.MKTVAL), p: n(a.SALEPRICE), d }); }
      if (b.features.length < 1000) break;
    }
    save("ga-augusta", "GA", homes);
  },
  // DeKalb County, GA: the county's own sales table (Tyler iasWorld), kept current, over the parcel roll. Sale code 0 is the
  // county's usual good sale; one parcel to the deed; limited or general warranty deeds. Owner names are never read.
  "ga-dekalb": async () => {
    const roll = new Map((await layer("https://dcgis.dekalbcountyga.gov/hosted/rest/services/PropertyAppraisal/Parcels_IASWorld/FeatureServer/0", "CLASSDSCRP='R3' AND TOTAPR1>0", "PARCELID,ZIP,NGHBRHDCD,TOTAPR1,LNDVALUE", 2000)).filter((a) => n(a.TOTAPR1) > n(a.LNDVALUE)).map((a) => [key(a.PARCELID), { z: zip5(a.ZIP), ...(process.env.DEKALB_AREA === "nbhd" ? { a: String(a.NGHBRHDCD ?? "") } : {}), c: "13089", i: key(a.PARCELID), v: n(a.TOTAPR1) } as AreaHome]));
    const s = await layer("https://services2.arcgis.com/IxVN2oUE9EYLSnPE/arcgis/rest/services/TYLER_SALES/FeatureServer/3", `SALEDT>=DATE '${SINCE}' AND PRICE>0 AND SALEVAL='0' AND INSTRTYP IN ('LW','WD')`, "PARID,PRICE,SALEDT,NOPAR", 2000, "ESRI_OID");
    save("ga-dekalb", "GA", [...roll.values()], lay(roll, s.filter((x) => n(x.NOPAR) <= 1).map((x) => ({ i: key(x.PARID), p: n(x.PRICE), d: ymd(x.SALEDT) })).filter((x) => x.d <= new Date().toISOString().slice(0, 10))));
  },
  // City of Milwaukee, arm's-length sales by year and the Master Property File (both CC BY)
  "wi-milwaukee": async () => {
    const pkg = async (id: string) => (await (await fetch(`https://data.milwaukee.gov/api/3/action/package_show?id=${id}`)).json() as any).result.resources as any[];
    const roll = new Map(csv(readFileSync(file("mprop.csv", (await pkg("mprop")).find((r) => r.format === "CSV").url), "utf8")).filter((a) => n(a.BLDG_AREA) > 0 && n(a.NR_UNITS) === 1).map((a) => [key(a.TAXKEY), { z: zip5(a.GEO_ZIP_CODE), c: "55079", i: key(a.TAXKEY), v: n(a.C_A_TOTAL) } as AreaHome]));
    const sales = (await pkg("property-sales-data")).filter((r) => /^202[3-9]/.test(r.name.trim())).flatMap((r) => csv(readFileSync(file(`mke-${r.name.trim().slice(0, 4)}.csv`, r.url), "utf8"))).filter((s) => s.PropType === "Residential" && n(s.Units) === 1);
    save("wi-milwaukee", "WI", [...roll.values()], lay(roll, sales.map((s) => ({ i: key(s.taxkey), p: n(s.Sale_price), d: mdy(s.Sale_date) || String(s.Sale_date).slice(0, 10) }))));
  },
  // St. Louis City publishes house sale prices although Missouri doesn't: the one real test in a hidden-price state
  "mo-st-louis-city": async () => {
    const a = await layer("https://maps8.stlouis-mo.gov/arcgis/rest/services/ASSESSOR/Assessor_Public_Parcels/MapServer/11", "AsrLandUse1=1110", "ParcelId,ZIP,AprResLand,AprResImprove,ResSalePrice,ResSaleDate", 2000);
    save("mo-st-louis-city", "MO", a.map((x) => { const d = ymd(x.ResSaleDate), h: AreaHome = { z: zip5(x.ZIP), c: "29510", i: key(x.ParcelId), v: n(x.AprResImprove) > 0 ? n(x.AprResLand) + n(x.AprResImprove) : 0 }; if (n(x.ResSalePrice) > 0 && d >= SINCE) { h.p = n(x.ResSalePrice); h.d = d; } return h; }));
  },
  // New York City, class 1 houses: Department of Finance sales and assessment roll
  "ny-nyc": async () => {
    const soda = async (id: string, q: Record<string, string>) => { const out: Row[] = []; for (let o = 0; ; o += 50_000) { const r = await fetch(`https://data.cityofnewyork.us/resource/${id}.json?${new URLSearchParams({ ...q, $limit: "50000", $offset: String(o) })}`, { signal: AbortSignal.timeout(180_000) }); if (!r.ok) throw new Error(`HTTP ${r.status} ${(await r.text()).slice(0, 200)}`); const b = await r.json() as Row[]; out.push(...b); if (b.length < 50_000) return out; } };
    const FIPS = ["", "36061", "36005", "36047", "36081", "36085"];
    const roll = new Map((await soda("8y4t-faws", { $select: "parid,zip_code,curmkttot,boro", $where: "year='2027' AND curtaxclass='1' AND (starts_with(bldg_class,'A') OR starts_with(bldg_class,'B'))", $order: "parid" })).map((a) => [key(a.parid), { z: zip5(a.zip_code), c: FIPS[n(a.boro)], i: key(a.parid), v: n(a.curmkttot) } as AreaHome]));
    const sel = { $order: ":id", $where: `sale_date>='${SINCE}' AND building_class_category in ('01 ONE FAMILY DWELLINGS','02 TWO FAMILY DWELLINGS')`, $select: "borough,block,lot,sale_price,sale_date" };
    const sales = [...await soda("w2pb-icbu", sel), ...await soda("usep-8jbt", sel)];
    save("ny-nyc", "NY", [...roll.values()], lay(roll, sales.map((s) => ({ i: `${s.borough}${String(s.block).padStart(5, "0")}${String(s.lot).padStart(4, "0")}`, p: n(s.sale_price), d: String(s.sale_date).slice(0, 10) }))));
  },
};
/** Hidden-price states: county values only, a sample, to see where the federal version could answer at all. */
const HIDDEN: [string, string, string, string, string, string, number, string?][] = [
  ["tx-harris", "TX", "https://www.gis.hctx.net/arcgis/rest/services/HCAD/Parcels/MapServer/0", "state_class='A1'", "total_market_val", "site_zip", 1000, "48201"],
  ["tx-bexar", "TX", "https://maps.bexar.org/arcgis/rest/services/Parcels/MapServer/0", "PropUse='001'", "TotVal", "", 1000, "48029"],
  ["tx-tarrant", "TX", "https://testmapit.fortworthtexas.gov/ags/rest/services/Basemaps/CAD_PARCELS_VIEW/MapServer/0", "STATE_USE_CODE='A' AND COUNTY='220'", "MARKET_VALUE", "Situs_ZipCode", 2000, "48439"],
  ["mo-jackson", "MO", "https://jcgis.jacksongov.org/arcgis/rest/services/ParcelViewer/ParcelsAscendRelate/MapServer/2", "landuse_cd='1110'", "Market_Value_Total", "situs_zip", 2000, "29095"],
  ["mo-st-louis-county", "MO", "https://maps.stlouisco.com/hosting/rest/services/Maps/AGS_Parcels/MapServer/0", "LUC='110' AND RESQFT>0", "TOTAPVAL", "PROP_ZIP", 2000, "29189"],
  ["nm-bernalillo", "NM", "https://abqgis01.cabq.gov/arcgis/rest/services/agis/BaseMapLayers/MapServer/5", "PROPCLASS='R' AND IMPTVALUE>0", "TOTVALUE", "SITUSZIP", 2000, "35001"],
  ["mt-statewide", "MT", "https://gis.dnrc.mt.gov/arcgis/rest/services/DNRALL/Cadastral/MapServer/0", "PropType='Improved Property' AND TotalBuildingValue>0", "TotalValue", "CityStateZip", 2000],
  ["wy-statewide", "WY", "https://gis2.statelands.wyo.gov/arcgis/rest/services/oslisde/Parcels2025/MapServer/0", "actualvalu>50000", "actualvalu", "locationad", 2000],
];
for (const [id, state, url, where, value, zip, page, fips] of HIDDEN) PLACES[id] = async () => {
  const a = await sample(url, where, [value, zip].filter(Boolean).join(","), page);
  save(id, state, a.map((x) => ({ z: String(x[zip] ?? "").match(/(\d{5})(-?\d{4})?\s*$/)?.[1] ?? "", ...(fips ? { c: fips } : {}), i: "", v: n(x[value]) })));
};
const VT_COUNTY: Record<string, string> = {};

const want = process.argv.slice(2);
for (const [id, run] of Object.entries(PLACES)) if (!want.length || want.includes(id)) await run().catch((e) => console.error(id, "FAILED", String(e?.stack ?? e).slice(0, 400)));
