// Source for the `markets` Edge Function. Bundled into index.js by `npm run build:functions`.
// Scheduler only (x-cron-key or service role). Keeps the shared market tables (0032) filled from free county data:
//   POST {"action":"cook_refresh"}  continues the Cook County refresh where it left off, for up to ~110 s per call;
//                                    once every page is saved it rests for 7 days.
//   POST {"action":"status"}        row counts and refresh progress.
// Florida statewide rows are loaded from the CI job's files (tools/ingest/florida_dor.py), not here.
import { fetchCookDealsPage, fetchCookParcelsPage } from "../../../packages/engine/src/sources/cook";
import type { LandDeal, LandParcel } from "../../../packages/engine/src/land";
import { fromCron } from "../_shared/cron";
import { insert, select } from "../_shared/db";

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

export async function handle(req: Request): Promise<Response> {
  if (req.method !== "POST") return json({ error: "POST only" }, 405);
  if (!(await fromCron(req))) return json({ error: "Not allowed" }, 403);
  const body = (await req.json().catch(() => ({}))) as { action?: string };
  try {
    if (body.action === "cook_refresh") return json(await cookRefresh());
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
