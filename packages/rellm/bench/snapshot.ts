// `npx tsx bench/snapshot.ts <outDir>`: saves 36+ months of sales for each bench market, with house details and
// building permits, parties reduced to business / person (no names). Runs in GitHub Actions on the side branch
// `bench-snapshot` (the workspace can't reach the counties). Markets: Detroit (City of Detroit open data) and
// Chicago (Cook County Assessor + City of Chicago permits), plus the markets Atlas mapped (project doc "National Coverage"):
// Philadelphia, Cuyahoga (Cleveland), Franklin (Columbus), Allegheny (Pittsburgh). BENCH_MARKETS picks them.
import { mkdirSync, writeFileSync } from "node:fs";
import { DETROIT, factsQueryUrl, detroitFacts, isBusiness, permitsPageUrl, salesPageUrl, toSales } from "../../engine/src/sources/detroit";
import { CHICAGO_TOWNSHIPS, COOK_HOMES, cookToSales, pin14, type CookCharRow, type CookSaleRow, type CookUniverseRow } from "../../engine/src/sources/cookHomes";
import { ATLAS_SOURCES, alleghenyRowsToSales, alleghenySql, cuyahogaPageUrl, cuyahogaToSales, franklinPageUrl, franklinToSales, phillySalesSql, phillyToSales } from "../../engine/src/sources/atlasHomes";
import { ARC_COUNTIES, arcCountyPageUrl, arcCountySales, arcPoint } from "../../engine/src/sources/arcCounties";
import { floridaHomeSales, floridaSalesPageUrl } from "../../engine/src/sources/florida";
import type { Sale } from "../../engine/src/types";

const OUT = process.argv[2] ?? "bench-data";
const MONTHS = Number(process.env.BENCH_MONTHS ?? 40);
const MARKETS = (process.env.BENCH_MARKETS ?? "detroit,cook,philadelphia,cuyahoga,franklin,allegheny").split(",");
const DETROIT_ZIPS = (process.env.BENCH_ZIPS ?? "48224,48204,48238,48213,48214,48206,48202,48221").split(",");

const since = new Date();
since.setUTCMonth(since.getUTCMonth() - MONTHS);
const SINCE = since.toISOString().slice(0, 10);
const PERMITS_SINCE = new Date(since.getTime() - 730 * 86_400_000).toISOString().slice(0, 10);

async function getJson(url: string, tries = 5): Promise<any> {
  let last: unknown;
  for (let i = 0; i < tries; i++) {
    try {
      const r = await fetch(url, { signal: AbortSignal.timeout(90000) });
      if (!r.ok) throw new Error(`HTTP ${r.status} ${(await r.text()).slice(0, 200)}`);
      const b = await r.json();
      if (b?.error) throw new Error(JSON.stringify(b.error).slice(0, 200));
      return b;
    } catch (e) {
      last = e;
      await new Promise((res) => setTimeout(res, 2000 * (i + 1)));
    }
  }
  throw last;
}

async function pool<T, R>(items: T[], n: number, fn: (t: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i]);
    }
  }));
  return out;
}
const chunks = <T,>(xs: T[], n: number) => Array.from({ length: Math.ceil(xs.length / n) }, (_, i) => xs.slice(i * n, i * n + n));

function quarters(fromIso: string) {
  const out: { from: string; to: string }[] = [];
  const s = new Date(`${fromIso}T00:00:00Z`);
  let y = s.getUTCFullYear(), q = Math.floor(s.getUTCMonth() / 3);
  const iso = (yy: number, m: number) => `${yy + Math.floor(m / 12)}-${String((m % 12) + 1).padStart(2, "0")}-01`;
  const end = new Date().toISOString().slice(0, 10);
  while (iso(y, q * 3) <= end) {
    out.push({ from: out.length ? iso(y, q * 3) : fromIso, to: iso(y, q * 3 + 3) });
    if (++q === 4) { q = 0; y++; }
  }
  return out;
}

/** Permit dollars on a house between its previous sale (or 2 years before) and each sale. */
function attachRehab(sales: Sale[], permits: Map<string, { date: string; cost: number }[]>) {
  const byPin = new Map<string, Sale[]>();
  for (const s of sales) if (s.parcelId) byPin.set(s.parcelId, [...(byPin.get(s.parcelId) ?? []), s]);
  for (const [pin, list] of byPin) {
    list.sort((a, b) => a.saleDate.localeCompare(b.saleDate));
    const ps = permits.get(pin) ?? [];
    list.forEach((s, i) => {
      const twoYears = new Date(Date.parse(s.saleDate) - 730 * 86_400_000).toISOString().slice(0, 10);
      const from = i > 0 && list[i - 1].saleDate > twoYears ? list[i - 1].saleDate : twoYears;
      s.rehabSpend = ps.filter((p) => p.date > from && p.date <= s.saleDate).reduce((t, p) => t + p.cost, 0);
    });
  }
}

const anonymize = (sales: Sale[]) => sales.map((x) => ({ ...x, buyer: isBusiness(x.buyer) ? "BUSINESS LLC" : "PERSON", seller: isBusiness(x.seller) ? "BUSINESS LLC" : "PERSON" }));

function stats(name: string, sales: Sale[]) {
  const n = sales.length;
  const pct = (k: number) => `${((100 * k) / Math.max(1, n)).toFixed(0)}%`;
  console.log(`${name}: ${n} sales; size ${pct(sales.filter((s) => s.sqft).length)}, location ${pct(sales.filter((s) => s.lat != null).length)}, year built ${pct(sales.filter((s) => s.facts?.yearBuilt).length)}, lot ${pct(sales.filter((s) => s.facts?.lotSqft).length)}, beds ${pct(sales.filter((s) => s.facts?.beds).length)}, any permit $ ${pct(sales.filter((s) => (s.rehabSpend ?? 0) > 0).length)}`);
}

// ---------- Detroit ----------
async function detroit(): Promise<Sale[]> {
  const rows: any[] = [];
  for (const zip of DETROIT_ZIPS) {
    const qs = await pool(quarters(SINCE), 3, async (q) => {
      const got: any[] = [];
      for (let page = 0; page < 20; page++) {
        const b = await getJson(salesPageUrl(zip, q.from, q.to, got.length));
        got.push(...(b.features ?? []).map((f: any) => f.attributes));
        if (!b.exceededTransferLimit || !(b.features ?? []).length) break;
      }
      return got;
    });
    rows.push(...qs.flat());
    console.log(`detroit ${zip}: ${qs.flat().length} sale rows`);
  }
  const ids = [...new Set(rows.map((r) => String(r.parcel_id)))];
  const area: Record<string, number> = {};
  const facts = new Map<string, any>();
  await pool(chunks(ids, 100), 4, async (b) => {
    const body = await getJson(factsQueryUrl(b)).catch(() => ({ features: [] }));
    for (const f of body.features ?? []) {
      const a = f.attributes;
      if (a.total_floor_area > 0) area[a.parcel_id] = a.total_floor_area;
      facts.set(a.parcel_id, a);
    }
  });
  const sales = toSales(rows, area);
  for (const s of sales) {
    const a = s.parcelId ? facts.get(s.parcelId) : null;
    if (a) s.facts = detroitFacts(a);
  }
  // permits: contractor estimate, else the permit fee's department estimate
  const permits = new Map<string, { date: string; cost: number }[]>();
  let permitRows = 0;
  for (const zip of DETROIT_ZIPS) {
    for (let offset = 0; offset < 100000; ) {
      const b = await getJson(permitsPageUrl(zip, PERMITS_SINCE, offset)).catch(() => ({ features: [] }));
      const page = (b.features ?? []).map((f: any) => f.attributes);
      for (const p of page) {
        const cost = Number(p.amt_estimated_contractor_cost) || 0;
        if (!p.parcel_id || !(cost > 0) || /DEMOL|WRECK|DISMANTLE/i.test(p.permit_type ?? "")) continue;
        // the service sends dates as epoch ms or ISO text; skip anything else
        const raw = p.issued_date;
        const t = typeof raw === "number" ? raw : Date.parse(String(raw));
        if (!Number.isFinite(t)) continue;
        const date = new Date(t).toISOString().slice(0, 10);
        permits.set(p.parcel_id, [...(permits.get(p.parcel_id) ?? []), { date, cost }]);
      }
      permitRows += page.length;
      if (!page.length || !b.exceededTransferLimit) break;
      offset += page.length;
    }
  }
  console.log(`detroit permits: ${permitRows} rows, ${permits.size} parcels with a priced permit`);
  attachRehab(sales, permits);
  return sales;
}

// ---------- Chicago (Cook County) ----------
async function socrata(base: string, params: Record<string, string>, pageSize = 50000): Promise<any[]> {
  const out: any[] = [];
  for (let offset = 0; offset < 2_000_000; offset += pageSize) {
    const p = new URLSearchParams({ ...params, $limit: String(pageSize), $offset: String(offset) });
    const page = await getJson(`${base}?${p}`);
    out.push(...page);
    if (page.length < pageSize) break;
  }
  return out;
}

async function cook(): Promise<Sale[]> {
  const twp = CHICAGO_TOWNSHIPS.map((t) => `'${t}'`).join(",");
  const rows = (await socrata(COOK_HOMES.sales, {
    $select: "pin,sale_date,sale_price,class,township_code,seller_name,buyer_name,deed_type,is_multisale,sale_filter_same_sale_within_365,sale_filter_less_than_10k,sale_filter_deed_type",
    $where: `sale_date >= '${SINCE}T00:00:00' AND township_code in (${twp}) AND starts_with(class, '2')`,
    $order: "sale_date",
  })) as CookSaleRow[];
  console.log(`cook: ${rows.length} sale rows`);
  const pins = [...new Set(rows.map((r) => pin14(r.pin)))];
  const chars = new Map<string, CookCharRow>();
  const places = new Map<string, CookUniverseRow>();
  await pool(chunks(pins, 250), 4, async (b) => {
    const list = b.map((p) => `'${p}'`).join(",");
    const [c, u] = await Promise.all([
      getJson(`${COOK_HOMES.chars}?${new URLSearchParams({ $select: "pin,year,card,char_yrblt,char_bldg_sf,char_land_sf,char_beds,char_fbath,char_hbath,char_cnst_qlty,char_type_resd", $where: `pin in (${list}) AND year >= 2023`, $limit: "5000" })}`).catch(() => []),
      getJson(`${COOK_HOMES.universe}?${new URLSearchParams({ $select: "pin,lat,lon,zip_code", $where: `pin in (${list})`, $limit: "5000" })}`).catch(() => []),
    ]);
    for (const r of c as CookCharRow[]) {
      const k = pin14(r.pin), prev = chars.get(k);
      // newest year, first card
      if (!prev || Number(r.year) > Number(prev.year) || (Number(r.year) === Number(prev.year) && Number(r.card) < Number(prev.card))) chars.set(k, r);
    }
    for (const r of u as CookUniverseRow[]) places.set(pin14(r.pin), r);
  });
  const sales = cookToSales(rows, chars, places);

  // City of Chicago permits: matched by PIN when the permit lists one, else to the sold house within 25 m
  const prs = await socrata(COOK_HOMES.chicagoPermits, {
    $select: "pin_list,reported_cost,issue_date,permit_type,latitude,longitude",
    $where: `issue_date >= '${PERMITS_SINCE}T00:00:00' AND reported_cost > 0 AND permit_type not like '%WRECKING%' AND permit_type not like '%SIGNS%' AND permit_type not like '%SCAFFOLDING%'`,
  });
  const cell = (lat: number, lng: number) => `${Math.round(lat * 2000)}|${Math.round(lng * 2000)}`; // ~50 m cells
  const grid = new Map<string, { pin: string; lat: number; lng: number }[]>();
  for (const s of sales) if (s.lat != null && s.lng != null) {
    const k = cell(s.lat, s.lng);
    if (!grid.get(k)?.some((x) => x.pin === s.parcelId)) grid.set(k, [...(grid.get(k) ?? []), { pin: s.parcelId!, lat: s.lat, lng: s.lng }]);
  }
  const known = new Set(sales.map((s) => s.parcelId));
  const permits = new Map<string, { date: string; cost: number }[]>();
  let byPin = 0, bySpot = 0;
  for (const p of prs) {
    const cost = Number(p.reported_cost) || 0;
    const date = String(p.issue_date).slice(0, 10);
    let pins = (String(p.pin_list ?? "").match(/\d{2}-?\d{2}-?\d{3}-?\d{3}-?\d{4}/g) ?? []).map(pin14).filter((x) => known.has(x));
    if (pins.length) byPin++;
    else if (p.latitude && p.longitude) {
      const lat = Number(p.latitude), lng = Number(p.longitude);
      let best: { pin: string; d: number } | null = null;
      for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) {
        for (const c of grid.get(`${Math.round(lat * 2000) + i}|${Math.round(lng * 2000) + j}`) ?? []) {
          const d = Math.hypot((c.lat - lat) * 111_000, (c.lng - lng) * 82_000);
          if (d <= 25 && (!best || d < best.d)) best = { pin: c.pin, d };
        }
      }
      if (best) { pins = [best.pin]; bySpot++; }
    }
    for (const pin of pins) permits.set(pin, [...(permits.get(pin) ?? []), { date, cost: cost / pins.length }]);
  }
  console.log(`chicago permits: ${prs.length} rows; matched by PIN ${byPin}, by location ${bySpot}`);
  attachRehab(sales, permits);
  return sales;
}

// ---------- Markets Atlas mapped ----------
/** Every page of an ArcGIS layer for each quarter (2,000 rows a page). */
async function arcgisQuarters(pageUrl: (from: string, to: string, offset: number) => string): Promise<any[]> {
  const parts = await pool(quarters(SINCE), 3, async (q) => {
    const rows: any[] = [];
    for (let off = 0; ; off += 2000) {
      const b = await getJson(pageUrl(q.from, q.to, off));
      rows.push(...(b.features ?? []));
      if (!b.exceededTransferLimit && (b.features ?? []).length < 2000) break;
    }
    return rows;
  });
  return parts.flat();
}

async function philadelphia(): Promise<Sale[]> {
  const parts = await pool(quarters(SINCE), 3, async (q) => {
    const rows: any[] = [];
    for (let off = 0; ; off += 10000) {
      const sql = phillySalesSql(q.from, 10000, off, q.to);
      const b = await getJson(`${ATLAS_SOURCES.phillyCarto}?q=${encodeURIComponent(sql)}`);
      rows.push(...(b.rows ?? []));
      if ((b.rows ?? []).length < 10000) break;
    }
    return rows;
  });
  console.log(`philadelphia: ${parts.flat().length} deed rows`);
  return phillyToSales(parts.flat());
}

async function cuyahoga(): Promise<Sale[]> {
  const f = await arcgisQuarters(cuyahogaPageUrl);
  console.log(`cuyahoga: ${f.length} sale rows`);
  return cuyahogaToSales(f);
}

async function franklin(): Promise<Sale[]> {
  const f = await arcgisQuarters(franklinPageUrl);
  console.log(`franklin: ${f.length} sale rows (the auditor's feed ends Jul 16, 2025)`);
  return franklinToSales(f);
}

async function allegheny(): Promise<Sale[]> {
  const rows: any[] = [];
  let withPoint = true;
  for (let off = 0; ; off += 30000) {
    let b: any;
    try {
      b = await getJson(`${ATLAS_SOURCES.wprdcSql}?sql=${encodeURIComponent(alleghenySql(30000, off, withPoint))}`, withPoint && off === 0 ? 2 : 5);
    } catch (e) {
      if (!withPoint) throw e;
      console.log(`allegheny: parcel points unavailable (${String(e).slice(0, 120)}); comps by ZIP`);
      withPoint = false;
      off -= 30000;
      continue;
    }
    const page = b.result?.records ?? [];
    rows.push(...page);
    if (page.length < 30000) break;
  }
  console.log(`allegheny: ${rows.length} single-family sale rows (all years)`);
  return alleghenyRowsToSales(rows, SINCE);
}

// ---------- Statewide parcel layers (the sales `atlas_refresh` loads into market_sales) ----------
/** Every page of a layer, by object id, the way the loader reads it. */
async function byObjectId(name: string, order: string, pageUrl: (after: number) => string, each: (feats: any[]) => void) {
  let after = 0, pages = 0;
  for (; pages < 5000; pages++) {
    const feats: any[] = (await getJson(pageUrl(after))).features ?? [];
    if (!feats.length) break;
    each(feats);
    const last = feats.reduce((m, f) => Math.max(m, Number(f.attributes[order]) || 0), 0);
    if (!(last > after)) break;
    after = last;
    if (pages % 50 === 49) console.log(`${name}: ${pages + 1} pages read`);
  }
  console.log(`${name}: ${pages} pages`);
}

/** A layer from the settings list (`arcCountyList.ts`): last sale, prior sale and location where the settings have them. */
async function arcState(id: string): Promise<Sale[]> {
  const c = ARC_COUNTIES.find((x) => x.id === id);
  if (!c) throw new Error(`no layer named ${id}`);
  const out: Sale[] = [];
  const today = new Date();
  await byObjectId(id, c.order, (after) => arcCountyPageUrl(c, after, true), (feats) => {
    out.push(...arcCountySales(c, feats.map((f) => f.attributes), SINCE, today, feats.map(arcPoint)));
  });
  return out;
}

/** Florida's tax roll: up to two sales a parcel, qualification codes, and the parcel's centroid. */
async function floridaState(): Promise<Sale[]> {
  const out: Sale[] = [];
  const today = new Date();
  await byObjectId("fl-statewide", "OBJECTID", (after) => floridaSalesPageUrl(after, SINCE), (feats) => {
    out.push(...floridaHomeSales(feats.map((f) => f.attributes), SINCE, today, feats.map(arcPoint)));
  });
  return out;
}

const FETCHERS: Record<string, () => Promise<Sale[]>> = {
  detroit, cook: () => cook(), philadelphia, cuyahoga, franklin, allegheny,
  "fl-statewide": floridaState,
  ...Object.fromEntries(["md-statewide", "ct-statewide", "ma-statewide"].map((id) => [id, () => arcState(id)])),
};

mkdirSync(OUT, { recursive: true });
// BENCH_PARALLEL=1 reads the markets side by side (the statewide layers are separate servers and take many pages)
const one = async (m: string) => {
  try {
    const sales = FETCHERS[m] ? await FETCHERS[m]() : [];
    stats(m, sales);
    writeFileSync(`${OUT}/${m}.json`, JSON.stringify(anonymize(sales)));
  } catch (e) {
    console.error(`${m} failed:`, e);
    process.exitCode = 1;
  }
};
if (process.env.BENCH_PARALLEL) await Promise.all(MARKETS.map(one));
else for (const m of MARKETS) await one(m);
console.log(`detroit sales source ${DETROIT.sales}`);
