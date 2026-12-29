// Source for the `markets` Edge Function. Bundled into index.js by `npm run build:functions`.
// Scheduler only (x-cron-key or service role). Keeps the shared market tables (0032) filled from free county data:
//   POST {"action":"cook_refresh"}  continues the Cook County refresh where it left off, for up to ~110 s per call;
//                                    once every page is saved it rests for 7 days.
//   POST {"action":"ga_refresh"}    Georgia: DeKalb residential parcels (market_parcels "ga-dekalb"), then the last
//                                    SALES_MONTHS of Augusta-Richmond sales (market_deals "ga-augusta"); rests 30 days.
//   POST {"action":"atlas_refresh"} the county sources in engine ATLAS_LOADS (Michigan, Illinois, Ohio parcels/owners into
//                                    market_parcels; MyDec and Stark deed sales into market_deals), page by page for up to
//                                    ~110 s, resuming where the last call stopped; each source rests after a full pass.
//                                    {"source":"<id>"} works on one source only.
//   POST {"action":"status"}        row counts and refresh progress.
// Florida statewide rows are loaded from the CI job's files (tools/ingest/florida_dor.py), not here.
import { fetchCookDealsPage, fetchCookParcelsPage } from "../../../packages/engine/src/sources/cook";
import type { LandDeal, LandParcel } from "../../../packages/engine/src/land";
import { fromCron } from "../_shared/cron";
import { insert, select } from "../_shared/db";
import { LIVE_MARKETS, toMarketRows } from "../../../packages/engine/src/markets";
import { SALES_MONTHS } from "../../../packages/engine/src/sources/detroit";
import { fetchAugustaSalesPage, fetchDekalbPage } from "../../../packages/engine/src/sources/georgia";
import type { Sale } from "../../../packages/engine/src/types";
import { ATLAS_LOADS, LOAD_KEY, loadKeyOf, advance, dueSources, failed, sinceFor, type AtlasState } from "../../../packages/engine/src/atlasLoad";

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

const MIN_VALUE = 2_000_000;
const REFRESH_DAYS = 7;
const BUDGET_MS = 110_000;

interface Progress { phase: "parcels" | "deals" | "rest"; offset: number; year: number; started: string; finished?: string; saved: number }

async function getProgress(): Promise<Progress | null> {
  const r = await select<{ value: string }>("app_config?key=eq.cook_refresh&select=value");
  try { return r[0] ? (JSON.parse(r[0].value) as Progress) : null; } catch { return null; }
}
const setProgress = (p: Progress) => insert("app_config", [{ key: "cook_refresh", value: JSON.stringify(p) }], { upsert: "key", returning: false });

const parcelRow = (p: LandParcel, asOf: string) => ({
  market: "cook", parcel_id: p.parcelId, value: Math.round(p.marketValue ?? 0), owner: p.owner || null, zip: p.zip || null,
  use_kind: p.propertyClass, year_built: p.yearBuilt ?? null, data: p, source_as_of: asOf, updated_at: new Date().toISOString(),
});
const dealRow = (d: LandDeal, key: string, asOf: string) => ({
  market: "cook", deal_key: key, sale_date: d.date, price: d.price, buyer: d.buyer, zip: d.zip ?? null, data: d, source_as_of: asOf,
  updated_at: new Date().toISOString(),
});

async function saveBatches<T>(table: string, rows: T[], key: string) {
  for (let i = 0; i < rows.length; i += 500) await insert(table, rows.slice(i, i + 500), { upsert: key, returning: false });
}

async function cookRefresh(now = new Date()) {
  const t0 = Date.now();
  let p = await getProgress();
  if (!p || (p.phase === "rest" && p.finished && now.getTime() - Date.parse(p.finished) > REFRESH_DAYS * 864e5)) {
    p = { phase: "parcels", offset: 0, year: now.getUTCFullYear(), started: now.toISOString(), saved: 0 };
  }
  if (p.phase === "rest") return { resting: true, finished: p.finished, saved: p.saved };
  const asOf = now.toISOString().slice(0, 10);
  const since = new Date(now); since.setUTCFullYear(since.getUTCFullYear() - 3);
  let pages = 0;
  while (Date.now() - t0 < BUDGET_MS && p.phase !== "rest") {
    if (p.phase === "parcels") {
      const page = await fetchCookParcelsPage(MIN_VALUE, p.year, p.offset, 2000);
      if (p.offset === 0 && page.rows === 0 && p.year === now.getUTCFullYear()) { p.year -= 1; continue; } // new tax year not posted yet
      await saveBatches("market_parcels", page.parcels.map((x) => parcelRow(x, asOf)), "market,parcel_id");
      p.saved += page.parcels.length; p.offset += 2000;
      if (page.done) { p.phase = "deals"; p.offset = 0; }
    } else {
      const page = await fetchCookDealsPage(since.toISOString().slice(0, 10), p.year, p.offset, 4000);
      // one row per deed: the same buyer can close two deeds the same day at the same price (e.g. two condos)
      const rows = new Map(page.deals.map((d) => [`${d.buyer}|${d.date}|${d.price}|${d.parcels[0]}`, d] as const));
      await saveBatches("market_deals", [...rows].map(([k, d]) => dealRow(d, k, asOf)), "market,deal_key");
      p.saved += page.deals.length; p.offset += 4000;
      if (page.done) { p.phase = "rest"; p.finished = new Date().toISOString(); }
    }
    pages++;
    await setProgress(p);
  }
  return { phase: p.phase, offset: p.offset, pages, saved: p.saved, seconds: Math.round((Date.now() - t0) / 1000) };
}

// ---------- Georgia: DeKalb parcels (market_parcels "ga-dekalb") and Augusta-Richmond sales (market_deals "ga-augusta") ----------
interface GaProgress { phase: "dekalb" | "augusta" | "rest"; offset: number; noDateFilter?: boolean; started: string; finished?: string; parcels: number; sales: number }
const GA_REST_DAYS = 30;

async function gaProgress(): Promise<GaProgress | null> {
  const r = await select<{ value: string }>("app_config?key=eq.ga_refresh&select=value");
  try { return r[0] ? (JSON.parse(r[0].value) as GaProgress) : null; } catch { return null; }
}
const setGaProgress = (p: GaProgress) => insert("app_config", [{ key: "ga_refresh", value: JSON.stringify(p) }], { upsert: "key", returning: false });

const gaParcelRow = (p: LandParcel, asOf: string) => ({
  market: "ga-dekalb", parcel_id: p.parcelId, value: Math.round(p.marketValue ?? 0), owner: p.owner || null, zip: p.zip || null,
  use_kind: p.propertyClass, year_built: p.yearBuilt ?? null, data: p, source_as_of: asOf, updated_at: new Date().toISOString(),
});
/** Augusta sales as deed rows: buyers-by-deed and "last sold for"; armsLength false rows are kept but flagged in data. */
const gaSaleRow = (s: Sale, asOf: string) => ({
  market: "ga-augusta", deal_key: `${s.parcelId}|${s.saleDate}|${s.price}`, sale_date: s.saleDate, price: s.price, buyer: s.buyer || "",
  zip: null, data: { ...s, source: "Augusta-Richmond County sales (Augusta GIS)" }, source_as_of: asOf, updated_at: new Date().toISOString(),
});

export async function gaRefresh(now = new Date()) {
  const t0 = Date.now();
  let p = await gaProgress();
  if (!p || (p.phase === "rest" && p.finished && now.getTime() - Date.parse(p.finished) > GA_REST_DAYS * 864e5)) {
    p = { phase: "dekalb", offset: 0, started: now.toISOString(), parcels: 0, sales: 0 };
  }
  if (p.phase === "rest") return { resting: true, finished: p.finished, parcels: p.parcels, sales: p.sales };
  const asOf = now.toISOString().slice(0, 10);
  const since = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - SALES_MONTHS, 1)).toISOString().slice(0, 10);
  let pages = 0;
  while (Date.now() - t0 < BUDGET_MS && p.phase !== "rest") {
    if (p.phase === "dekalb") {
      const page = await fetchDekalbPage(p.offset);
      await saveBatches("market_parcels", page.parcels.map((x) => gaParcelRow(x, asOf)), "market,parcel_id");
      p.parcels += page.parcels.length;
      if (page.next == null) { p.phase = "augusta"; p.offset = 0; } else p.offset = page.next;
    } else {
      let page;
      try { page = await fetchAugustaSalesPage(since, p.offset, !p.noDateFilter); }
      catch (e) {
        if (p.noDateFilter || p.offset > 0) throw e;
        p.noDateFilter = true; // the table refused the date filter: page it whole and filter here
        page = await fetchAugustaSalesPage(since, 0, false);
      }
      const rows = new Map(page.sales.map((s) => [`${s.parcelId}|${s.saleDate}|${s.price}`, s] as const));
      await saveBatches("market_deals", [...rows.values()].map((s) => gaSaleRow(s, asOf)), "market,deal_key");
      p.sales += rows.size;
      if (page.next == null) { p.phase = "rest"; p.finished = new Date().toISOString(); } else p.offset = page.next;
    }
    pages++;
    await setGaProgress(p);
  }
  return { phase: p.phase, offset: p.offset, pages, parcels: p.parcels, sales: p.sales, seconds: Math.round((Date.now() - t0) / 1000) };
}

// ---------- house sales for live markets (market_sales) ----------
type LoadRow = { market: string; quarter_start: string; complete: boolean; loaded_at: string };
const iso = (d: Date) => d.toISOString().slice(0, 10);

/** Calendar quarters covering the last SALES_MONTHS months, oldest first. */
export function saleQuarters(now = new Date(), months = SALES_MONTHS): { from: string; to: string }[] {
  const s = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - months, 1));
  let y = s.getUTCFullYear(), q = Math.floor(s.getUTCMonth() / 3);
  const out: { from: string; to: string }[] = [];
  while (Date.UTC(y, q * 3, 1) <= now.getTime()) {
    out.push({ from: iso(new Date(Date.UTC(y, q * 3, 1))), to: iso(new Date(Date.UTC(y, q * 3 + 3, 1))) });
    if (++q === 4) { q = 0; y++; }
  }
  return out;
}

/**
 * Which quarter a market loads next: the oldest one never loaded completely, else the newest (it keeps growing).
 * A quarter counts as complete only when it was loaded 60+ days after it ended (deeds are recorded weeks late).
 */
export function nextQuarter(qs: { from: string; to: string }[], loads: LoadRow[], now = new Date()): { from: string; to: string } | null {
  const done = new Set(loads.filter((l) => l.complete).map((l) => l.quarter_start));
  const open = qs.find((q) => !done.has(q.from) && Date.parse(q.to) + 60 * 864e5 < now.getTime());
  if (open) return open;
  const last = qs[qs.length - 1];
  const prev = loads.find((l) => l.quarter_start === last?.from);
  if (last && (!prev || now.getTime() - Date.parse(prev.loaded_at) > 20 * 3600e3)) return last;
  const recent = qs.filter((q) => Date.parse(q.to) + 60 * 864e5 >= now.getTime() && q !== last);
  return recent.find((q) => { const l = loads.find((x) => x.quarter_start === q.from); return !l || now.getTime() - Date.parse(l.loaded_at) > 20 * 3600e3; }) ?? null;
}

async function loadSales(only?: string, now = new Date()) {
  const t0 = Date.now();
  const qs = saleQuarters(now);
  const out: Record<string, unknown> = {};
  for (const [id, m] of Object.entries(LIVE_MARKETS)) {
    if (only && id !== only) continue;
    if (Date.now() - t0 > BUDGET_MS) { out[id] = "out of time"; continue; }
    const loads = await select<LoadRow>(`market_sales_loads?market=eq.${id}&select=market,quarter_start,complete,loaded_at`);
    const q = nextQuarter(qs, loads, now);
    if (!q) { out[id] = "up to date"; continue; }
    try {
      const rows = toMarketRows(id, await m.load(q.from, q.to));
      await saveBatches("market_sales", rows.map((r) => ({ ...r, loaded_at: now.toISOString() })), "market,sale_key");
      const complete = Date.parse(q.to) + 60 * 864e5 < now.getTime();
      await insert("market_sales_loads", { market: id, quarter_start: q.from, rows: rows.length, complete, loaded_at: now.toISOString() }, { upsert: "market,quarter_start", returning: false });
      out[id] = { quarter: q.from, rows: rows.length, complete };
    } catch (e) {
      out[id] = { quarter: q.from, error: String(e instanceof Error ? e.message : e).slice(0, 200) };
    }
  }
  return { ...out, seconds: Math.round((Date.now() - t0) / 1000) };
}

// ---------- Atlas's county sources (engine ATLAS_LOADS) ----------
async function atlasState(): Promise<AtlasState> {
  const r = await select<{ value: string }>("app_config?key=eq.atlas_refresh&select=value");
  try { return r[0] ? (JSON.parse(r[0].value) as AtlasState) : {}; } catch { return {}; }
}
const setAtlasState = (s: AtlasState) => insert("app_config", [{ key: "atlas_refresh", value: JSON.stringify(s) }], { upsert: "key", returning: false });

async function getPage(url: string): Promise<unknown> {
  const r = await fetch(url, { signal: AbortSignal.timeout(45_000), headers: { Accept: "application/json" } });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  const b = await r.json();
  if (b && !Array.isArray(b) && (b as { error?: unknown }).error) throw new Error(`service error ${JSON.stringify((b as { error: unknown }).error).slice(0, 120)}`);
  return b;
}

export async function atlasRefresh(only?: string, at = new Date()) {
  const t0 = Date.now();
  const state = await atlasState();
  const asOf = at.toISOString().slice(0, 10);
  const worked: Record<string, unknown> = {};
  for (const s of dueSources(state, at, only ? ATLAS_LOADS.filter((x) => x.id === only) : ATLAS_LOADS)) {
    if ((s.onePagePerRun || s.pagesPerRun) && Object.keys(worked).length) continue; // heavy: it waits for a run of its own
    // a joined page can take half a minute, so those start no new one after a minute
    for (let pages = 1; Date.now() - t0 < (s.pagesPerRun ? 60_000 : BUDGET_MS); pages++) {
      const p = state[s.id];
      const offset = p && !p.finished ? p.offset : 0;
      try {
        const page = s.read(s.getPage ? await s.getPage(offset, at) : await getPage(s.pageUrl(offset, sinceFor(s.months ?? 24, at))), asOf);
        const key = LOAD_KEY[s.table];
        const seen = new Map(page.rows.map((r) => [loadKeyOf(s.table, r), r] as const));
        await saveBatches(s.table, [...seen.values()], `market,${key}`);
        state[s.id] = advance(p, s, page.returned, seen.size, page.exceeded, new Date(), page.last);
      } catch (e) {
        state[s.id] = failed(p, e, new Date());
      }
      await setAtlasState(state);
      worked[s.id] = state[s.id];
      if (state[s.id].finished || state[s.id].error || s.onePagePerRun || (s.pagesPerRun && pages >= s.pagesPerRun)) break;
    }
    if (Date.now() - t0 >= BUDGET_MS) break;
  }
  return { worked, seconds: Math.round((Date.now() - t0) / 1000) };
}

export async function handle(req: Request): Promise<Response> {
  if (req.method !== "POST") return json({ error: "POST only" }, 405);
  if (!(await fromCron(req))) return json({ error: "Not allowed" }, 403);
  const body = (await req.json().catch(() => ({}))) as { action?: string };
  try {
    if (body.action === "cook_refresh") return json(await cookRefresh());
    if (body.action === "ga_refresh") return json(await gaRefresh());
    if (body.action === "atlas_refresh") return json(await atlasRefresh((body as { source?: string }).source));
    if (body.action === "load_sales") return json(await loadSales((body as { market?: string }).market));
    if (body.action === "status") {
      const [progress, parcels, deals] = await Promise.all([
        getProgress(),
        select<{ count: number }>("market_parcels?select=count&market=eq.cook"),
        select<{ count: number }>("market_deals?select=count&market=eq.cook"),
      ]);
      return json({ cook: { progress, parcels: parcels[0]?.count ?? 0, deals: deals[0]?.count ?? 0 } });
    }
    return json({ error: "Unknown action" }, 400);
  } catch (e) {
    console.error("markets failed", e instanceof Error ? e.message : String(e));
    return json({ error: e instanceof Error ? e.message : String(e) }, 502);
  }
}
