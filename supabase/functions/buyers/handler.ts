// Buyer Engine, Phase 1 (project doc "Buyer Engine Spec").
//  - scan (cron key only): read 24 months of county sales in every ZIP a user works in, find active
//    cash buyers, infer each one's buy box, and save them to public.market_buyers (shared by every account).
//  - list (signed in): active buyers in the user's markets, ranked by fit to their own buy box, with
//    one-tap research links. Investors and wholesalers both see this; it contacts no one.
import { buildBuyerProfiles, buyerFit, quarters, traceLinks, type BuyerProfile, type FitTarget, type InferredBuyBox } from "../../../packages/engine/src/buyerEngine";
import { toSales } from "../../../packages/engine/src/sources/detroit";
import { DETROIT } from "../../../packages/engine/src/sources/detroit";
import { deskIdFrom } from "../_shared/auth";
import { countyFetch } from "../_shared/countyCache";
import { fromCron } from "../_shared/cron";
import { eq, insert, select } from "../_shared/db";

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
async function zipSales(zip: string, sinceIso: string, f: typeof fetch) {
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
  return toSales(rows);
}

function row(p: BuyerProfile) {
  const b: InferredBuyBox = p.box;
  return {
    market: "detroit",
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
    scanned_at: new Date().toISOString(),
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
  const found = buildBuyerProfiles(sales);
  const keep = found.filter((p) => p.active || p.buysTotal >= 2);
  for (let i = 0; i < keep.length; i += 200) {
    await insert("market_buyers", keep.slice(i, i + 200).map(row), { upsert: "market,key", returning: false });
  }
  return { zips: zips.length, sales: sales.length, saved: true, buyers: keep.length, active: keep.filter((p) => p.active).length, failedZips: failed };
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

async function list(deskId: string, body: { tier?: string; zips?: string[] }) {
  const me = (await select<{ markets: string[]; price_min: number | null; price_max: number | null; mode: string; home_state: string | null }>(
    `profiles?id=${eq(deskId)}&select=markets,price_min,price_max,mode,home_state`,
  ))[0];
  if (!me) return { buyers: [], note: "Finish setting up your markets first." };
  const zips = (body.zips?.length ? body.zips : me.markets ?? []).filter((z) => /^\d{5}$/.test(z));
  if (!zips.length) return { buyers: [], note: "Add ZIP codes to your markets to find buyers there." };

  const tier = body.tier && ["entry", "mid", "upper", "luxury"].includes(body.tier) ? `&tier=eq.${body.tier}` : "";
  const rows = await select<BuyerRow>(
    `market_buyers?market=eq.detroit&active=is.true&zips=ov.{${zips.join(",")}}${tier}&select=key,name,kind,buys_12m,buys_total,last_buy_at,zips,price_low,price_high,median_price,tier,strategy,condition,per_quarter,card,purchases,scanned_at&order=last_buy_at.desc&limit=300`,
  );
  if (!rows.length) {
    // The scan reads the City of Detroit's sales feed (ZIPs 482xx). Say so plainly instead of showing an empty list.
    const covered = zips.filter((z) => SCANNED.test(z));
    const outside = zips.filter((z) => !SCANNED.test(z));
    if (!covered.length) {
      return {
        buyers: [],
        note: `Buyer lists cover City of Detroit ZIPs (482xx) for now, from the city's free sales records. ${outside.join(", ")} ${outside.length === 1 ? "is" : "are"} outside the city, so there's nothing to show there yet. Suburban counties come next.`,
      };
    }
    if (body.tier) return { buyers: [], note: "No active buyers in your ZIPs at this price yet. Try All, or check back after tonight's refresh." };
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
        research: traceLinks(r.name, me.home_state ?? "MI"),
        asOf: r.scanned_at,
      };
    })
    .sort((a, b) => b.fit - a.fit || b.buys12m - a.buys12m)
    .slice(0, 50);
  return { buyers: ranked, mode: me.mode, source: "County deed records, last 24 months" };
}

export async function handle(req: Request): Promise<Response> {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "Send a POST." }, 405);
  let b: { action?: string; tier?: string; zips?: string[]; final?: boolean } = {};
  try {
    b = await req.json();
  } catch {
    return json({ error: "Send JSON." }, 400);
  }
  try {
    if (b.action === "scan") {
      if (!(await fromCron(req))) return json({ error: "Not allowed." }, 403);
      return json(await scan(b.final === true));
    }
    if (b.action === "list") {
      const who = await deskIdFrom(req);
      if (!who) return json({ error: "Sign in again to see buyers." }, 401);
      return json(await list(who.deskId, b));
    }
    return json({ error: "Unknown action." }, 400);
  } catch (e) {
    console.error("buyers failed", e instanceof Error ? e.message : String(e));
    return json({ error: "Buyers didn't load. Try again in a moment." }, 500);
  }
}
