// Buyer Engine, Phase 1 (project doc "Buyer Engine Spec").
//  - scan (cron key only): Detroit reads 24 months of sales (our copy of the city's) in every ZIP a user works in; Cook (market "cook")
//    reads the $1M+ Cook County deeds already loaded in market_deals. Either way: find active buyers, infer each
//    one's buy box, save them to public.market_buyers (shared by every account), and retire buyers the scan no longer finds.
//  - list (signed in): active buyers in one market (the account's own by default, or the one picked), ranked by fit to
//    the account's buy box, with one-tap research links. Investors and wholesalers both see this; it contacts no one.
import { BUYER_MARKETS, buildBuyerProfiles, buyerFit, buyerMarketFor, quarters, traceLinks, type BuyerMarketKey, type BuyerProfile, type FitTarget, type InferredBuyBox } from "../../../packages/engine/src/buyerEngine";
import { toSales } from "../../../packages/engine/src/sources/detroit";
import { DETROIT } from "../../../packages/engine/src/sources/detroit";
import { cookBuyerSales } from "../../../packages/engine/src/sources/cook";
import type { LandDeal } from "../../../packages/engine/src/land";
import { deskIdFrom } from "../_shared/auth";
import { countyFetch } from "../_shared/countyCache";
import { detroitZipSales } from "../_shared/detroitCopy";
import { buyersNear } from "../_shared/illinoisSales";
import { stateForZip } from "../../../packages/engine/src/coverage";
import { saleValueState, SALE_VALUE_PLACES } from "../../../packages/engine/src/lastSales";
import { fromCron } from "../_shared/cron";
import { eq, insert, NO_BUYERS, rpc, seesBuyers, select, update } from "../_shared/db";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });

/** ZIPs the nightly scan reads (City of Detroit sales feed). */
const SCANNED = /^482\d{2}$/;

const FIELDS = "parcel_id,address,sale_date,amt_sale_price,grantor,grantee,term_of_sale,property_class_description,zip_code,latitude,longitude";
const PAGE = 2000;

/**
 * Every sale in a Detroit ZIP since a date, one calendar quarter at a time. Deep offsets on a two-year, date-ordered
 * query run past a minute at the county (busy ZIPs sell 4,000+ houses a year), while a quarter is one or two pages.
 * The cache key strips dates, so each quarter carries a `q` tag (the county ignores it) to keep its own cached copy.
 */
async function citySales(zip: string, sinceIso: string, f: typeof fetch) {
  const rows: Parameters<typeof toSales>[0] = [];
  for (const qt of quarters(sinceIso)) {
    // The county caps a page at 1,000 rows even when asked for 2,000, so step by what came back.
    for (let offset = 0; offset < 10000; ) {
      const p = new URLSearchParams({
        where: `sale_date>=DATE '${qt.from}' AND sale_date<DATE '${qt.to}' AND zip_code='${zip.replace(/\D/g, "")}'`,
        outFields: FIELDS,
        returnGeometry: "false",
        orderByFields: "sale_date",
        resultRecordCount: String(PAGE),
        resultOffset: String(offset),
        f: "json",
        q: qt.tag,
      });
      const r = await f(`${DETROIT.sales}?${p}`);
      if (!r.ok) throw new Error(`county ${r.status}`);
      const body = (await r.json()) as { features?: { attributes: (typeof rows)[number] }[]; exceededTransferLimit?: boolean };
      const page = (body.features ?? []).map((x) => x.attributes);
      rows.push(...page);
      if (page.length === 0 || !body.exceededTransferLimit) break;
      offset += page.length;
    }
  }
  return rows;
}
/** From our own copy; the city only until the copy is in, or if our database fails. */
const zipSales = async (zip: string, sinceIso: string, f: typeof fetch) => toSales(await detroitZipSales(zip, sinceIso, () => citySales(zip, sinceIso, f)));

function row(p: BuyerProfile, market: BuyerMarketKey, scannedAt: string) {
  const b: InferredBuyBox = p.box;
  return {
    market,
    key: p.key,
    name: p.name,
    kind: p.kind,
    active: p.active,
    buys_total: p.buysTotal,
    buys_12m: p.buys12m,
    last_buy_at: b.lastBuy || null,
    zips: b.zips,
    price_low: b.priceLow,
    price_high: b.priceHigh,
    median_price: b.medianPrice,
    tier: b.tier,
    strategy: b.strategy,
    condition: b.condition,
    per_quarter: b.perQuarter,
    card: p.card,
    purchases: p.purchases.slice(0, 25),
    scanned_at: scannedAt,
  };
}

async function scan(final = false) {
  const profiles = await select<{ markets: string[] }>("profiles?select=markets");
  const zips = [...new Set(profiles.flatMap((p) => p.markets ?? []).filter((z) => SCANNED.test(z)))].sort();
  const since = new Date();
  since.setFullYear(since.getFullYear() - 2); // two years, so resales (flips) show
  const sinceIso = since.toISOString().slice(0, 10);

  // ZIPs run side by side, each with its own fetcher: one slow ZIP must not mark the county down for the rest.
  // Every page is saved to county_cache as it arrives, so the follow-up run 10 minutes later starts where this one stopped.
  const results = await Promise.allSettled(zips.map((zip) => withDeadline(zipSales(zip, sinceIso, countyFetch(45_000)), 125_000)));
  const sales: ReturnType<typeof toSales> = [];
  const failed: string[] = [];
  results.forEach((r, i) => {
    if (r.status === "fulfilled") sales.push(...r.value);
    else {
      failed.push(zips[i]);
      console.error("buyer scan zip failed", zips[i], r.reason instanceof Error ? r.reason.message : String(r.reason));
    }
  });
  // A partial scan would shrink buyers' ZIPs and purchase lists, so the first run saves only when every ZIP answered;
  // the follow-up run (final) saves what it has.
  if (failed.length && !final) return { zips: zips.length, sales: sales.length, saved: false, failedZips: failed };

  // Buyers are profiled across all ZIPs at once, so one LLC buying in several ZIPs is one buyer.
  return { zips: zips.length, ...(await save("detroit", sales, failed.length === 0)), failedZips: failed };
}

/** Cook County: the $1M+ deeds the `markets` function loaded into market_deals (no county call here). */
async function scanCook() {
  const since = new Date();
  since.setFullYear(since.getFullYear() - 2);
  const sinceIso = since.toISOString().slice(0, 10);
  const deals: LandDeal[] = [];
  for (let offset = 0; ; offset += 1000) {
    const page = await select<{ data: LandDeal; zip: string | null }>(
      `market_deals?market=eq.cook&sale_date=gte.${sinceIso}&select=data,zip&order=deal_key&limit=1000&offset=${offset}`,
    );
    deals.push(...page.map((r) => ({ ...r.data, zip: r.zip ?? r.data.zip ?? "" })));
    if (page.length < 1000) break;
  }
  return { deals: deals.length, ...(await save("cook", cookBuyerSales(deals), true)) };
}

/** Save a market's buyers; after a complete scan, buyers it no longer finds stop showing as active. */
async function save(market: BuyerMarketKey, sales: ReturnType<typeof toSales>, complete: boolean) {
  const scannedAt = new Date().toISOString();
  const keep = buildBuyerProfiles(sales).filter((p) => p.active || p.buysTotal >= 2);
  for (let i = 0; i < keep.length; i += 200) {
    await insert("market_buyers", keep.slice(i, i + 200).map((p) => row(p, market, scannedAt)), { upsert: "market,key", returning: false });
  }
  if (complete) await update("market_buyers", `market=eq.${market}&active=is.true&scanned_at=lt.${encodeURIComponent(scannedAt)}`, { active: false });
  return { sales: sales.length, saved: true, buyers: keep.length, active: keep.filter((p) => p.active).length };
}

function withDeadline<T>(p: Promise<T>, ms: number): Promise<T> {
  return Promise.race([p, new Promise<T>((_, no) => setTimeout(() => no(new Error(`over ${ms / 1000}s`)), ms))]);
}

interface BuyerRow {
  key: string;
  name: string;
  kind: string;
  buys_12m: number;
  buys_total: number;
  last_buy_at: string | null;
  zips: string[];
  price_low: number;
  price_high: number;
  median_price: number;
  tier: string;
  strategy: string;
  condition: string;
  per_quarter: number;
  card: string;
  purchases: unknown[];
  scanned_at: string;
}

async function list(deskId: string, body: { tier?: string; zips?: string[]; market?: string }) {
  const me = (await select<{ markets: string[]; price_min: number | null; price_max: number | null; mode: string; home_state: string | null }>(
    `profiles?id=${eq(deskId)}&select=markets,price_min,price_max,mode,home_state`,
  ))[0];
  if (!me) return { buyers: [], note: "Finish setting up your markets first." };
  const myZips = (body.zips?.length ? body.zips : me.markets ?? []).filter((z) => /^\d{5}$/.test(z));
  const markets = BUYER_MARKETS.map((m) => ({ key: m.key, label: m.label }));

  // The market shown: the one picked, else the one the account's ZIPs are in, else the one that fits its price range
  // (Cook's list is all $1M+ buyers, so an account buying at $1M+ outside our markets starts there).
  const picked = BUYER_MARKETS.find((x) => x.key === body.market);
  const mine = BUYER_MARKETS.find((x) => x.key === buyerMarketFor(myZips));
  const byPrice = [...BUYER_MARKETS].reverse().find((x) => (me.price_min ?? 0) >= x.minPrice) ?? BUYER_MARKETS[0];
  const m = picked ?? mine ?? byPrice;
  // ZIP matching only when the account works in this market; otherwise show the whole market, ranked by price fit.
  const zips = myZips.filter((z) => m.zip.test(z));
  const tier = body.tier && ["entry", "mid", "upper", "luxury"].includes(body.tier) ? `&tier=eq.${body.tier}` : "";
  const inZips = zips.length ? `&zips=ov.{${zips.join(",")}}` : "";
  const rows = await select<BuyerRow>(
    `market_buyers?market=eq.${m.key}&active=is.true${inZips}${tier}&select=key,name,kind,buys_12m,buys_total,last_buy_at,zips,price_low,price_high,median_price,tier,strategy,condition,per_quarter,card,purchases,scanned_at&order=last_buy_at.desc&limit=300`,
  );
  const base = { market: m.key, markets, mode: me.mode, source: m.source };
  if (!rows.length) {
    return {
      ...base,
      buyers: [],
      note: body.tier ? "No active buyers here at this price yet. Try All, or check back after tonight's refresh." : `No active buyers found in ${m.label} yet. The list refreshes every night.`,
    };
  }
  const target: FitTarget = { zips, priceMin: me.price_min, priceMax: me.price_max };
  const ranked = rows
    .map((r) => {
      const fit = buyerFit(
        { zips: r.zips, priceLow: r.price_low, priceHigh: r.price_high, medianPrice: r.median_price, tier: r.tier as InferredBuyBox["tier"], asIsShare: 0, condition: r.condition as InferredBuyBox["condition"], strategy: r.strategy as InferredBuyBox["strategy"], perQuarter: Number(r.per_quarter), lastBuy: r.last_buy_at ?? "", buys12m: r.buys_12m },
        target,
      );
      return {
        key: r.key,
        name: r.name,
        kind: r.kind,
        tier: r.tier,
        card: r.card,
        fit: fit.score,
        why: fit.why,
        buys12m: r.buys_12m,
        purchases: (r.purchases ?? []).slice(0, 5),
        research: traceLinks(r.name, m.state),
        asOf: r.scanned_at,
      };
    })
    .sort((a, b) => b.fit - a.fit || b.buys12m - a.buys12m)
    .slice(0, 50);
  return {
    ...base,
    buyers: ranked,
    note: zips.length
      ? undefined
      : `Buyer lists cover Detroit and Chicago (Cook County) for now, from free county sales records${myZips.length ? `, and ${myZips.join(", ")} ${myZips.length === 1 ? "is" : "are"} outside them` : ""}. Showing every active buyer in ${m.label}, ranked by your price range.`,
  };
}

export async function handle(req: Request): Promise<Response> {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "Send a POST." }, 405);
  let b: { zip?: string; price?: number; action?: string; tier?: string; zips?: string[]; final?: boolean; market?: string } = {};
  try {
    b = await req.json();
  } catch {
    return json({ error: "Send JSON." }, 400);
  }
  try {
    if (b.action === "scan") {
      if (!(await fromCron(req))) return json({ error: "Not allowed." }, 403);
      return json(b.market === "cook" ? await scanCook() : await scan(b.final === true));
    }
    if (b.action === "list") {
      const who = await deskIdFrom(req);
      if (!who) return json({ error: "Sign in again to see buyers." }, 401);
      if (!(await seesBuyers(who.deskId))) return json({ buyers: [], note: NO_BUYERS, needsPlan: true });
      return json(await list(who.deskId, b));
    }
    // near: companies that keep buying around one house, from the state's own sales file, read live. It contacts no one.
    if (b.action === "near") {
      const who = await deskIdFrom(req);
      if (!who) return json({ error: "Sign in again to see buyers." }, 401);
      if (!(await seesBuyers(who.deskId))) return json({ buyers: [], note: NO_BUYERS, needsPlan: true });
      const zip = String(b.zip ?? ""), place = /^\d{5}$/.test(zip) ? saleValueState(stateForZip(zip)) : null;
      if (!place) return json({ buyers: [], note: "Buyers near a house are open in Illinois for now." });
      if (!(await rpc<boolean>("rate_allow", { p_key: `near:${who.userId}`, p_limit: 120, p_seconds: 3600 }).catch(() => true))) return json({ error: "That's a lot of buyer searches in an hour. Try again a little later." }, 429);
      const price = Number(b.price) > 0 ? Number(b.price) : null;
      const near = await buyersNear(zip, price);
      return json({ ...near, source: SALE_VALUE_PLACES[place].source, ...(near.buyers.length ? {} : { note: "No company has bought two or more homes around here in the last 12 months." }) });
    }
    return json({ error: "Unknown action." }, 400);
  } catch (e) {
    console.error("buyers failed", e instanceof Error ? e.message : String(e));
    return json({ error: "Buyers didn't load. Try again in a moment." }, 500);
  }
}
