// Source for the `lookup` Edge Function. Bundled into index.js by `npm run build:functions`.
// POST { address } -> the three answers (DealAnswer) from live Detroit county data.
import type { CountyRecord } from "../../../packages/engine/src/countyRecord";
import { answer, boxFromProfile, bulkResult, APPROVAL_EVENTS, DEFAULT_REPAIR_LEVEL, REPRICE_STAGES, repriceSaved, scoreBuyBox, staleRepairs, type BoxLead, type BuyBox, type BuyBoxProfile, type DealAnswer, type NetworkBuyer, type SavedDeal } from "../../../packages/engine/src/index";
import { canSuggest, countyLine, houseLine, matchScore, pickHouse, placeName, rankHouses, readAddress, streetOf, type House } from "../../../packages/engine/src/addressSearch";
import { fetchDetroitSales, type DetroitParcel } from "../../../packages/engine/src/sources/detroit";
import { deskIdFrom, userIdFrom } from "../_shared/auth";
import { countyFetch, type CountyFetch } from "../_shared/countyCache";
import { copyDetroit, detroitHouses, detroitParcel, detroitSales } from "../_shared/detroitCopy";
import { autoMarketById } from "../../../packages/engine/src/autoValues";
import { LIVE_MARKETS } from "../../../packages/engine/src/markets";
import { valueTyped } from "../_shared/autoValues";
import { findTypedHouse, withZip } from "../_shared/findHouse";
import { findAnywhere, placesLike } from "../_shared/anyHouse";
import { addressesLike, recordByRef, valuedMarket } from "../_shared/addresses";
import { withSales } from "../_shared/illinoisSales";
import { fromCron } from "../_shared/cron";
import { eq, hasAccess, rpc, select, update } from "../_shared/db";
import { findMarketParcel, liveMarkets, marketForAddress, marketIdForZip, marketSalesNear, marketSource, salesHousesAt, valueOptionsFor } from "../_shared/markets";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });

// Used when the caller isn't signed in or hasn't finished onboarding.
const DEFAULT_BOX: BuyBox = { strategy: "wholesale", buyerPercentOfArv: 0.7, minFee: 10000 };

declare const Deno: { env: { get(k: string): string | undefined } };
const env = (k: string) => (typeof Deno !== "undefined" ? Deno.env.get(k) : undefined) ?? "";

/** The signed-in user (from their own token) and their buy box. Row-level security applies. */
type Level = "light" | "medium" | "heavy";
const DEFAULT_RATES = { light: 25, medium: 40, heavy: 60 };

async function callerBox(req: Request, level: Level): Promise<{ userId: string | null; box: BuyBox; network: NetworkBuyer[] }> {
  const auth = req.headers.get("Authorization") ?? "";
  const url = env("SUPABASE_URL"), anon = env("SUPABASE_ANON_KEY");
  const fallback = { userId: null, box: { ...DEFAULT_BOX, rehabPerSqft: DEFAULT_RATES[level], rehabLevel: level }, network: [] };
  if (!auth || !url || !anon) return fallback;
  try {
    const who = await deskIdFrom(req);
    if (!who) return fallback;
    const userId = who.deskId; // a teammate prices with the desk owner's buy box and buyers
    const h = { headers: { Authorization: auth, apikey: anon }, signal: AbortSignal.timeout(5000) };
    const [r, n] = await Promise.all([
      fetch(`${url}/rest/v1/profiles?id=eq.${userId}&select=strategy,mode,buyer_percent_of_arv,min_fee,price_min,price_max,max_budget,sqft_min,sqft_max,year_built_min,rehab_light,rehab_medium,rehab_heavy`, h),
      fetch(`${url}/rest/v1/buyer_contacts?select=id,name,phone,email,zips,max_price,do_not_contact`, h),
    ]);
    const p = r.ok ? ((await r.json()) as (BuyBoxProfile & { strategy: string | null })[])[0] : undefined;
    const rows = n.ok ? ((await n.json()) as { id: string; name: string; phone: string | null; email: string | null; zips: string[] | null; max_price: number | null; do_not_contact: boolean }[]) : [];
    const network: NetworkBuyer[] = rows.map((b) => ({ id: b.id, name: b.name, phone: b.phone, email: b.email, zips: b.zips ?? [], maxPrice: b.max_price, doNotContact: b.do_not_contact }));
    if (!p?.strategy) return { userId, box: fallback.box, network };
    return { userId, network, box: boxFromProfile(p, level) };
  } catch {
    return fallback;
  }
}

/** Keep a record of the search for the user (their history, and for the agents later). */
async function saveSearch(req: Request, row: Record<string, unknown>) {
  const url = env("SUPABASE_URL"), anon = env("SUPABASE_ANON_KEY");
  try {
    await fetch(`${url}/rest/v1/searches`, {
      method: "POST",
      headers: {
        Authorization: req.headers.get("Authorization") ?? "",
        apikey: anon,
        "Content-Type": "application/json",
        Prefer: "return=minimal",
      },
      body: JSON.stringify(row),
      signal: AbortSignal.timeout(5000),
    });
  } catch {
    // history is best-effort; never fail the lookup over it
  }
}

/**
 * County parcel server down? Any earlier search of this address (by anyone) already recorded the
 * house's public facts: address, ZIP, size, year built, location. Use those. Users' numbers stay private.
 */
async function parcelFromPastSearches(address: string): Promise<DetroitParcel | null> {
  const url = env("SUPABASE_URL"), key = env("SUPABASE_SERVICE_ROLE_KEY");
  const n = countyLine(readAddress(address)).replace(/[%_*,()]/g, "");
  if (!url || !key || !/^\d+\s+\S/.test(n)) return null;
  try {
    const r = await fetch(`${url}/rest/v1/searches?address=ilike.${encodeURIComponent(n + "*")}&select=answer->subject&order=created_at.desc&limit=1`, {
      headers: { apikey: key, Authorization: `Bearer ${key}` },
      signal: AbortSignal.timeout(3000),
    });
    const row = r.ok ? ((await r.json()) as { subject: { address: string; zip: string; sqft: number; yearBuilt?: number; lat?: number | null; lng?: number | null } | null }[])[0] : null;
    const sub = row?.subject;
    if (!sub?.address || !sub.sqft) return null;
    return {
      parcelId: "",
      address: sub.address,
      zip: sub.zip,
      sqft: sub.sqft,
      yearBuilt: sub.yearBuilt ?? null,
      location: sub.lat != null && sub.lng != null ? { lat: sub.lat, lng: sub.lng } : null,
    };
  } catch {
    return null;
  }
}

const BOX_FIELDS = "strategy,mode,buyer_percent_of_arv,min_fee,price_min,price_max,max_budget,sqft_min,sqft_max,year_built_min,rehab_light,rehab_medium,rehab_heavy";

/**
 * Year built for the houses older than the buy box allows, from the shared house values (leads don't store it). Asked
 * only when "Built in or after" is set. A failed read throws: saving scores that skip the filter would let old houses in.
 */
async function olderHouses(rows: { parcel_id?: string | null }[], min: number): Promise<Map<string, number>> {
  return yearsBuilt(rows, `&year_built=lt.${min}`);
}
async function yearsBuilt(rows: { parcel_id?: string | null }[], only = "&year_built=not.is.null"): Promise<Map<string, number>> {
  const ids = [...new Set(rows.map((r) => r.parcel_id).filter((x): x is string => !!x))];
  const chunks: string[][] = [];
  for (let i = 0; i < ids.length; i += 200) chunks.push(ids.slice(i, i + 200));
  const out = new Map<string, number>();
  for (let i = 0; i < chunks.length; i += 6) {
    const got = await Promise.all(
      chunks.slice(i, i + 6).map((c) => {
        const list = `(${c.map((x) => `"${x.replace(/["\\]/g, "\\$&")}"`).join(",")})`;
        return select<{ parcel_id: string; year_built: number }>(`parcel_values?parcel_id=in.${encodeURIComponent(list)}${only}&select=parcel_id,year_built`);
      }),
    );
    for (const r of got.flat()) out.set(r.parcel_id, r.year_built);
  }
  return out;
}

/**
 * Buy box, server side (Scale Plan fix C): score the user's valued leads here instead of downloading them all.
 * Runs with the caller's own token, so row-level security limits it to their leads.
 * box_preview { box }: how many fit, typical max offer, top reasons the rest miss, leads still waiting.
 * box_rescore: re-check every valued lead against the saved buy box and save the changed ones (rescore_leads), then
 * bring saved deals' max offers in line with it too (rescore_deals), except the ones the user approved.
 */
async function buyBox(req: Request, action: "box_preview" | "box_rescore", draft: Partial<BuyBoxProfile> | undefined): Promise<Response> {
  const auth = req.headers.get("Authorization") ?? "";
  const url = env("SUPABASE_URL"), anon = env("SUPABASE_ANON_KEY");
  const who = await deskIdFrom(req);
  if (!who || !url || !anon) return json({ error: "Sign in again to use your buy box." }, 401);
  if (action === "box_rescore" && who.deskId !== who.userId) return json({ error: "Only the account owner changes the buy box." }, 403);
  const userId = who.deskId;
  const h = { Authorization: auth, apikey: anon };
  const get = async <T>(path: string, extra: Record<string, string> = {}) => {
    const r = await fetch(`${url}/rest/v1/${path}`, { headers: { ...h, ...extra }, signal: AbortSignal.timeout(15000) });
    if (!r.ok) throw new Error(`${path.split("?")[0]} ${r.status}`);
    return r;
  };
  const saved = ((await (await get(`profiles?id=eq.${userId}&select=${BOX_FIELDS}`)).json()) as BuyBoxProfile[])[0];
  if (!saved) return json({ error: "Finish setting up your account first." }, 400);
  const profile = { ...saved, ...(action === "box_preview" ? draft ?? {} : {}) } as BuyBoxProfile;

  const rows: (BoxLead & { parcel_id?: string | null })[] = [];
  for (let from = 0; from < 100000; from += 1000) {
    const r = await get(`leads?select=id,parcel_id,arv_low,rehab,sqft,comps,max_offer,fits_box,price_note&priced_at=not.is.null&arv_low=not.is.null&status=neq.dismissed&order=id`, { Range: `${from}-${from + 999}` });
    const page = (await r.json()) as (BoxLead & { parcel_id?: string | null })[];
    rows.push(...page);
    if (page.length < 1000) break;
  }
  const minYear = Math.trunc(Number(profile.year_built_min)) || 0;
  if (minYear > 0 && rows.length) {
    const older = await olderHouses(rows, minYear);
    for (const r of rows) r.year_built = (r.parcel_id && older.get(r.parcel_id)) || null;
  }
  // a new repair price reaches the leads too; how much depends on the house's age, so it's looked up for those only
  const stale = staleRepairs(rows, profile);
  if (stale.length) {
    const years = await yearsBuilt(stale).catch(() => new Map<string, number>());
    for (const r of stale) r.year_built = r.year_built ?? (r.parcel_id ? years.get(r.parcel_id) ?? null : null);
  }
  const score = scoreBuyBox(rows, profile);

  if (action === "box_preview") {
    const c = await get(`leads?select=id&priced_at=is.null&status=neq.dismissed`, { Prefer: "count=exact", Range: "0-0" });
    const waiting = Number(c.headers.get("content-range")?.split("/")[1] ?? 0) || 0;
    return json({ total: score.total, fit: score.fit, typical: score.typical, misses: score.misses, waiting });
  }
  let saved_ = 0;
  for (let i = 0; i < score.changed.length; i += 1000) {
    const r = await fetch(`${url}/rest/v1/rpc/rescore_leads`, {
      method: "POST",
      headers: { ...h, "Content-Type": "application/json" },
      body: JSON.stringify({ rows: score.changed.slice(i, i + 1000) }),
      signal: AbortSignal.timeout(20000),
    });
    if (!r.ok) return json({ error: "Saved your buy box, but couldn't re-check your leads. Your agents will pick it up on their next run.", fit: score.fit }, 500);
    saved_ += Number(await r.json()) || 0;
  }
  // Deals too: a new MAO %, fee or mode used to leave their old max offers behind.
  let deals_ = 0;
  try {
    const all = async <T>(path: string) => {
      const out: T[] = [];
      for (let from = 0; from < 100000; from += 1000) {
        const page = (await (await get(path, { Range: `${from}-${from + 999}` })).json()) as T[];
        out.push(...page);
        if (page.length < 1000) break;
      }
      return out;
    };
    const deals = await all<SavedDeal & { year?: string | null }>(`deals?user_id=eq.${userId}&stage=in.(${REPRICE_STAGES.join(",")})&arv_low=not.is.null&select=id,arv_low,rehab,max_offer,sqft,year_built,rehab_level,repair_bid,year:answer->subject->>yearBuilt&order=id`);
    for (const d of deals) d.year_built = d.year_built ?? (Number(d.year) || null);
    const events = await all<{ deal_id: string; kind: string; body: string; created_at: string }>(`deal_events?user_id=eq.${userId}&deal_id=not.is.null&${encodeURI(APPROVAL_EVENTS)}&order=id`);
    const changed = repriceSaved(deals, events, profile);
    for (let i = 0; i < changed.length; i += 1000) {
      const r = await fetch(`${url}/rest/v1/rpc/rescore_deals`, {
        method: "POST",
        headers: { ...h, "Content-Type": "application/json" },
        body: JSON.stringify({ rows: changed.slice(i, i + 1000) }),
        signal: AbortSignal.timeout(20000),
      });
      if (!r.ok) throw new Error(`rescore_deals ${r.status}`);
      deals_ += Number(await r.json()) || 0;
    }
  } catch (e) {
    // the buy box and the leads are saved; the agents' weekly re-check brings these deals in line
    console.error("deals re-check failed", e instanceof Error ? e.message : String(e));
  }
  return json({ total: score.total, fit: score.fit, changed: saved_, deals: deals_ });
}

/** The app waits 35 s for a search: what's left of that for the nationwide finder. */
const timeLeft = (started: number) => Math.min(24_000, Math.max(6_000, 32_000 - (Date.now() - started)));

/** A county record on its way to the screen, with what recorded sales say it would sell for where that's open. */
const showRecord = async (rec: CountyRecord, started: number): Promise<Response> => {
  const left = 33_000 - (Date.now() - started);
  return json({ record: left > 1500 ? await withSales(rec, Math.min(8000, left)) : rec });
};

export async function handle(req: Request): Promise<Response> {
  const started = Date.now();
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "Use POST with { address }." }, 405);

  let address = "", ref = "";
  let level: Level = DEFAULT_REPAIR_LEVEL;
  let warmZips: string[] = [];
  try {
    const b = (await req.json()) as { address?: unknown; rehabLevel?: unknown; warmZips?: unknown; action?: unknown; box?: Partial<BuyBoxProfile> };
    if (b.action === "bulk_work") {
      if (!(await fromCron(req))) return json({ error: "Not allowed." }, 403);
      return await bulkWork();
    }
    if (b.action === "detroit_copy") {
      if (!(await fromCron(req))) return json({ error: "Not allowed." }, 403);
      return json(await copyDetroit());
    }
    if (b.action === "box_preview" || b.action === "box_rescore") {
      try {
        return await buyBox(req, b.action, b.box);
      } catch (e) {
        console.error("buy box failed", e instanceof Error ? e.message : String(e));
        return json({ error: "Couldn't check your leads just now. Try again in a minute." }, 500);
      }
    }
    if (b.action === "deal_sales") return await dealSales(req, String((b as { id?: unknown }).id ?? ""));
    if (b.action === "suggest") return await suggest(req, String((b as { q?: unknown }).q ?? ""));
    address = String(b.address ?? "");
    ref = String((b as { ref?: unknown }).ref ?? "").slice(0, 300);
    if (b.rehabLevel === "light" || b.rehabLevel === "heavy") level = b.rehabLevel;
    if (Array.isArray(b.warmZips)) warmZips = b.warmZips.map(String).filter((z) => /^482\d{2}$/.test(z)).slice(0, 5);
  } catch {
    return json({ error: "Send JSON like { \"address\": \"303 Marston\" }." }, 400);
  }
  // Scheduled job: refresh saved county sales for these ZIPs so users never wait on the county.
  if (warmZips.length) {
    if (!(await fromCron(req))) return json({ error: "Not allowed." }, 403);
    const warmed: string[] = [];
    for (const z of warmZips) {
      try {
        await fetchDetroitSales(z, new Date(), countyFetch(60000));
        warmed.push(z);
      } catch {
        // try again next run
      }
    }
    return json({ warmed });
  }

  if (!address.trim()) return json({ error: "Type an address first." }, 400);

  // The gateway's verify_jwt accepts the public anon key. Only a real account may spend a county lookup.
  const userId = userIdFrom(req);
  if (!userId) return json({ error: "Sign in to analyze an address." }, 401);
  const next = await route(req, userId, address.slice(0, 200), ref, started);
  if (next instanceof Response) return next;
  address = next.address;
  try {
    const desk = (await deskIdFrom(req))?.deskId ?? userId; // analyses count against the desk's plan
    const gate = await rpc<{ allow?: boolean; reason?: string | null }>("take_analysis", { p_user: desk });
    if (gate && gate.allow === false) {
      return json({ error: gate.reason || "You've used today's analyses on this plan.", code: "plan_cap" }, 429);
    }
  } catch (e) {
    const msg = String(e);
    if (!/take_analysis|PGRST202|404/.test(msg)) console.error("plan analysis gate failed", msg);
    let allowed = true;
    try {
      allowed = await rpc<boolean>("use_quota", { uid: userId, what: "analyses" });
    } catch (err) {
      const m = String(err);
      if (!/analyses|23514|usage_daily_kind/.test(m)) console.error("analysis quota failed", m);
    }
    if (!allowed) return json({ error: "You've used today's analyses. They reset overnight.", code: "analysis_cap" }, 429);
  }

  const county = countyFetch(9000);
  const out = await analyze(address, county, () => callerBox(req, level));
  if (!out.ok) {
    // picked from the county's own list, but it can't be valued: show the record and say why
    const rec = ref && !out.body.countyDown ? await recordByRef(ref).catch(() => null) : null;
    const why = out.body.code === "choose" || out.body.code === "not_found" ? "This house can't be valued from the county's sales files." : out.body.error;
    if (rec) return showRecord({ ...rec, why }, started);
    // a real house that can't be priced still gets its facts, wherever it is (Detroit's default needs a city or ZIP to go on)
    const t = readAddress(address);
    if (!out.body.countyDown && (t.zip || t.state || t.market || t.elsewhere) && (await allow(userId, "record", 200))) {
      const any = await findAnywhere(t.market && !t.zip && !t.state ? `${t.line}, ${placeName(t.market)}` : address, why, timeLeft(started)).catch(() => null);
      if (any?.record) return showRecord(any.record, started);
    }
    return json(out.body, out.status);
  }
  if (userId) {
    await saveSearch(req, {
      user_id: userId,
      address: out.result.subject.address,
      zip: out.result.subject.zip,
      low_arv: out.result.valuation.lowArv,
      high_arv: out.result.valuation.highArv,
      max_offer: out.result.offer.maxOffer,
      answer: out.result,
    });
  }
  return json(out.payload);
}

const MARKET_CITY: Record<string, string> = { cook: "Chicago", philadelphia: "Philadelphia", cuyahoga: "Cleveland and Cuyahoga County" };
/** "Detroit, Chicago and Philadelphia": where a typed address can be valued today. */
async function openPlaces(): Promise<string> {
  const names = ["Detroit", ...[...(await liveMarkets())].map((id) => MARKET_CITY[id] ?? autoMarketById(id)?.name).filter(Boolean)];
  return names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}` : names[0];
}

/** The ZIPs a desk works, so a common address shows theirs first. Kept 5 minutes. */
const deskZips = new Map<string, { at: number; zips: string[] }>();
async function zipsOf(req: Request): Promise<string[]> {
  const userId = userIdFrom(req);
  if (!userId) return [];
  const kept = deskZips.get(userId);
  if (kept && Date.now() - kept.at < 300_000) return kept.zips;
  const desk = (await deskIdFrom(req).catch(() => null))?.deskId ?? userId;
  const [p] = await select<{ markets: string[] | null }>(`profiles?id=${eq(desk)}&select=markets`).catch(() => []);
  const zips = (p?.markets ?? []).filter((z) => /^\d{5}$/.test(z));
  if (deskZips.size > 2000) deskZips.clear();
  deskZips.set(userId, { at: Date.now(), zips });
  return zips;
}

/**
 * Houses on record that could be what was typed, closest first: Detroit's parcel file (every house, one saved answer per
 * house number), the switched-on markets' loaded sales, and every property and recorded sale loaded from any county
 * (migration 0062). A source that doesn't answer is left out.
 */
async function housesLike(text: string, max = 8, near: string[] = [], timeoutMs = 4000): Promise<House[]> {
  const t = readAddress(text);
  if (!canSuggest(t)) return [];
  const other = marketForAddress(text);
  const only = t.zip ? (other ? marketIdForZip(t.zip) ?? "none" : "detroit") : t.market ?? (t.elsewhere || (t.state && t.state !== "MI") ? "none" : null);
  // a whole state's sales are searched only inside the ZIP that was typed
  const live = [...(await liveMarkets())].filter((id) => id === only || (id in LIVE_MARKETS && (!only || (only === "none" && !t.zip))));
  const [detroit, sold, all] = await Promise.all([
    t.number && (!only || only === "detroit") ? detroitHouses(t.number, countyFetch(timeoutMs)).catch(() => []) : [],
    t.number && live.length ? salesHousesAt(live, t.number, only && !(only in LIVE_MARKETS) ? t.zip : null).catch(() => []) : [],
    addressesLike(t, near),
  ]);
  const inState = t.state ? sold.filter((h) => placeName(h.market).endsWith(t.state!)) : sold;
  return rankHouses(t, [...detroit, ...inState, ...all], max, near);
}
const choices = (hs: House[]) => hs.map((h) => ({
  address: streetOf(h.address), zip: h.zip, place: placeName(valuedMarket(h.market) ?? h.market) || [h.city, h.state].filter(Boolean).join(", "), line: houseLine({ address: streetOf(h.address), zip: h.zip }), ref: h.ref ?? null,
}));

const allow = (userId: string, what: string, limit: number) => rpc<boolean>("rate_allow", { p_key: `${what}:${userId}`, p_limit: limit, p_seconds: 3600 }).catch(() => true);

/** POST { action: "suggest", q }: address choices while someone types. Never counts as an analysis. */
async function suggest(req: Request, q: string): Promise<Response> {
  const userId = userIdFrom(req);
  if (!userId) return json({ error: "Sign in to search." }, 401);
  if (!(await allow(userId, "suggest", 900))) return json({ houses: [] });
  const text = q.slice(0, 120), t = readAddress(text);
  const houses = await housesLike(text, 8, await zipsOf(req));
  const known = choices(houses);
  if (houses.some((h) => matchScore(t, h) === 100)) return json({ houses: known });
  // nothing on file says it: offer the address itself, anywhere in the country
  const places = await placesLike(text);
  const on = new Set(known.map((h) => h.line.toUpperCase()));
  const more = places.map((p) => ({ address: p.address, zip: p.zip, place: [p.city, p.state].filter(Boolean).join(", "), line: houseLine({ address: p.address, zip: p.zip }), ref: null })).filter((p) => !on.has(p.line.toUpperCase()));
  return json({ houses: [...more, ...known].slice(0, 8) });
}

/**
 * What to do with a picked record (`ref`) or typed address before spending an analysis: a house in a place that's valued
 * goes on to `analyze`; anywhere else gets its county record, or choices. Records are limited per person so the
 * county files can't be copied out one house at a time. A house no loaded file has is found live, anywhere in the
 * United States (`_shared/anyHouse.ts`).
 */
async function route(req: Request, userId: string, address: string, ref: string, started: number): Promise<{ address: string } | Response> {
  const live = await liveMarkets();
  const valued = (id: string | null | undefined) => id === "detroit" || (!!id && live.has(id));
  const record = async (r: string) => {
    if (!(await allow(userId, "record", 200))) return json({ error: "That's a lot of county records in an hour. Try again a little later.", code: "slow_down" }, 429);
    const rec = await recordByRef(r);
    return rec ? showRecord(rec, started) : json({ error: "That county record isn't on file any more. Search the address again.", code: "not_found" }, 404);
  };
  if (ref) {
    const [kind, source] = ref.split("|");
    const typed = readAddress(address);
    const id = typed.zip ? (marketForAddress(address) ? marketIdForZip(typed.zip) : "detroit") : valuedMarket(source ?? "");
    // a parcel in a valued place is analyzed; without a ZIP its city says where to look
    if (valued(id) && kind === "p" && typed.number) return { address: typed.zip ? address : `${address}, ${placeName(id!)}` };
    return record(ref);
  }
  address = await withZip(address);
  const t = readAddress(address);
  const byZip = marketForAddress(address);
  const id = t.zip ? (byZip ? marketIdForZip(t.zip) : "detroit") : t.market ?? (t.elsewhere || (t.state && t.state !== "MI") ? null : "detroit");
  // no city, state or ZIP: Detroit's own house if its parcel file has one, else the rest of the country, before an analysis is spent
  const placeless = !!t.number && !t.zip && !t.state && !t.market;
  if (valued(id) && placeless) {
    const here = await detroitHouses(t.number!, countyFetch(4000)).catch(() => null);
    if (!here || here.some((h) => matchScore(t, h) === 100)) return { address };
  } else if (valued(id)) return { address };
  const near = await zipsOf(req);
  const found = await housesLike(address, 8, near);
  const hit = pickHouse(t, found);
  if (hit?.ref) return record(hit.ref);
  if (!t.number) return found.length ? json({ error: "Which house did you mean?", code: "choose", choices: choices(found) }, 404) : json({ error: "Start with the house number, like 12 Oak St, Tampa, FL.", code: "not_found" }, 404);
  if (!(await allow(userId, "record", 200))) return json({ error: "That's a lot of address searches in an hour. Try again a little later.", code: "slow_down" }, 429);
  const any = await findAnywhere(address, null, timeLeft(started));
  if (any.record) return showRecord(any.record, started);
  const close = (placeless ? [...choices(any.choices), ...(any.choices.length ? [] : choices(found))] : [...choices(found), ...choices(any.choices)]).filter((c, i, all) => all.findIndex((x) => x.line.toUpperCase() === c.line.toUpperCase()) === i).slice(0, 8);
  if (any.unsure) console.warn("address search: a public service did not answer");
  if (any.many) return close.length ? json({ error: "That address is in a lot of towns. Add the city, state or ZIP, or pick one of these.", code: "choose", choices: close }, 404) : json({ error: "That address is in a lot of towns. Add the city, state or ZIP.", code: "need_place" }, 404);
  if (close.length) return json({ error: close.length === 1 ? "Is this the house?" : "Which house did you mean?", code: "choose", choices: close }, 404);
  if (any.unsure) return json({ error: "The public address records aren't answering right now. Try again in a minute.", code: "try_again" }, 503);
  if (!t.zip && !t.state) return json({ error: "Add the city and state or the ZIP so we can find this house, like 12 Oak St, Tampa, FL.", code: "need_place" }, 404);
  return json({ error: "No public record we can read has that address. Check the house number, the street and the ZIP. A brand new house may not be listed yet.", code: "not_found" }, 404);
}

type Choice = ReturnType<typeof choices>[number];
type Analysis =
  | { ok: true; result: DealAnswer; payload: Record<string, unknown> }
  | { ok: false; status: number; body: { error: string; code?: string; countyDown?: boolean; choices?: Choice[] } };

/**
 * Value one address the way a single search does: find the parcel (Detroit, or a switched-on market), read the dated
 * county sales near it, and answer with the buy box `boxFor` returns. Shared by the search and by bulk analyze.
 */
async function analyze(address: string, county: CountyFetch, boxFor: () => Promise<{ box: BuyBox; network: NetworkBuyer[] }>): Promise<Analysis> {
  const fail = (status: number, error: string, extra: { code?: string; countyDown?: boolean; choices?: Choice[] } = {}): Analysis => ({ ok: false, status, body: { error, ...extra } });
  const missing = async (error: string): Promise<Analysis> => {
    const near = choices(await housesLike(address).catch(() => []));
    return near.length ? fail(404, near.length === 1 ? "Is this the house?" : "Which house did you mean?", { code: "choose", choices: near }) : fail(404, error, { code: "not_found" });
  };
  address = await withZip(address);
  // An address with a ZIP (or a city) outside Detroit goes to its own market, if that market is switched on.
  const typed = readAddress(address);
  const byZip = marketForAddress(address);
  const id = byZip ? marketIdForZip(byZip.zip) : typed.zip ? "detroit" : typed.market ?? (typed.elsewhere || (typed.state && typed.state !== "MI") ? null : "detroit");
  if (id !== "detroit") {
    if (!id || !(await liveMarkets()).has(id)) {
      const where = byZip?.coverage.market?.name ?? byZip?.coverage.state ?? (id && MARKET_CITY[id]) ?? typed.state ?? "That area";
      return fail(404, `${where} isn't open on AcqDesk yet. AcqDesk values houses in ${await openPlaces()} today, with more markets coming.`, { code: "market_closed" });
    }
    const auto = id in LIVE_MARKETS ? null : autoMarketById(id);
    try {
      const parcel = auto ? await findTypedHouse(auto, address, byZip!.zip) : await findMarketParcel(id, address, typed.zip);
      if (!parcel) return missing("We couldn't find a house at that address in the county's records (AcqDesk values single-family houses). Check the house number, street and ZIP.");
      if (!parcel.sqft) return fail(422, auto?.size.from === "own-sale" ? `${auto.name} only publishes a house's size when it sells, and ${parcel.address} hasn't sold in the last two years, so it can't be priced yet.` : `The county has no size on file for ${parcel.address}, so it can't be priced yet.`, { code: "no_size" });
      if (auto) {
        const { box, network } = await boxFor();
        const result = await valueTyped(auto, parcel, box, network);
        return { ok: true, result, payload: { ...result, source: marketSource(id), market: id, parcelId: parcel.parcelId, location: parcel.location, countyAsOf: null, ...(auto.salesThrough ? { salesThrough: auto.salesThrough } : {}) } };
      }
      const [{ box, network }, sales] = await Promise.all([boxFor(), marketSalesNear(id, parcel.location, parcel.zip)]);
      const result = answer(
        { address: parcel.address, zip: parcel.zip, sqft: parcel.sqft, yearBuilt: parcel.yearBuilt ?? undefined, lat: parcel.location?.lat ?? null, lng: parcel.location?.lng ?? null, facts: parcel.facts },
        sales, box, new Date(), network, valueOptionsFor(id),
      );
      return { ok: true, result, payload: { ...result, source: marketSource(id), market: id, parcelId: parcel.parcelId, location: parcel.location, countyAsOf: null } };
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      if (/No renovated county sales/.test(msg)) return fail(422, "Not enough renovated sales near this house yet to price it.", { code: "no_sales" });
      console.error("lookup market failed", id, msg);
      return fail(502, "The county's records aren't answering right now. Try again in a minute.", { countyDown: true });
    }
  }
  try {
    let parcel: DetroitParcel | null;
    try {
      parcel = await detroitParcel(address, county);
    } catch (e) {
      parcel = await parcelFromPastSearches(address);
      if (!parcel) throw e;
    }
    if (!parcel) return missing(`No house at that address in Detroit's records. Check the house number and street, and add the ZIP for a house outside Detroit. AcqDesk values houses in ${await openPlaces()} today.`);
    if (!parcel.sqft) return fail(422, `The county has no size on file for ${parcel.address}, so it can't be priced yet.`, { code: "no_size" });
    const [{ box, network }, { sales, asOf }] = await Promise.all([boxFor(), detroitSales(parcel.zip, new Date(), county, parcel.location)]);
    const result = answer(
      { address: parcel.address, zip: parcel.zip, sqft: parcel.sqft, yearBuilt: parcel.yearBuilt ?? undefined, lat: parcel.location?.lat ?? null, lng: parcel.location?.lng ?? null },
      sales, box, new Date(), network,
    );
    return {
      ok: true,
      result,
      payload: {
        ...result,
        source: "City of Detroit Office of the Assessor, property sales, last 12 months",
        parcelId: parcel.parcelId,
        location: parcel.location,
        // set when the county didn't answer and saved county data was used instead
        countyAsOf: asOf ?? county.staleSince(),
      },
    };
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    if (/No renovated county sales/.test(msg)) return fail(422, "Not enough renovated sales in this ZIP in the last year to price it.", { code: "no_sales" });
    console.error("lookup failed", msg);
    return fail(502, "Detroit's county records aren't answering right now.", { countyDown: true });
  }
}

/**
 * POST { action: "deal_sales", id }: the county sales behind a deal the agents just added. They add a deal with its value
 * first and its sales on a later run, so a new desk's first deal said "from 0 renovated county sales" (AI test user, Dec
 * 30, 2026). The deal screen asks when it opens one of those. It never moves a number: a value that no longer agrees is
 * left for the agents' own re-check, which logs the change. Not an analysis: the agents already valued this house.
 */
async function dealSales(req: Request, id: string): Promise<Response> {
  const who = await deskIdFrom(req);
  if (!who) return json({ error: "Sign in to open a deal." }, 401);
  if (!/^[0-9a-f-]{36}$/i.test(id)) return json({ error: "Which deal?" }, 400);
  if (!(await hasAccess(who.deskId)) || !(await allow(who.userId, "deal_sales", 300))) return json({ attached: false });
  const [d] = await select<{ address: string; zip: string | null; arv_low: number | null; rehab_level: Level | null; year_built: number | null }>(`deals?id=${eq(id)}&user_id=${eq(who.deskId)}&answer=is.null&arv_low=not.is.null&select=address,zip,arv_low,rehab_level,year_built`);
  if (!d) return json({ attached: false });
  const level = d.rehab_level ?? DEFAULT_REPAIR_LEVEL;
  const out = await analyze(d.zip ? `${d.address}, ${d.zip}` : d.address, countyFetch(9000), () => deskBox(who.deskId, level));
  if (!out.ok) return json({ attached: false });
  const same = Math.abs(out.result.valuation.lowArv - d.arv_low!) / d.arv_low! < 0.03;
  await update("deals", `id=${eq(id)}&answer=is.null`, same ? { answer: out.payload, ...(d.year_built == null && out.result.subject.yearBuilt ? { year_built: out.result.subject.yearBuilt } : {}) } : { priced_at: null });
  return json({ attached: same });
}

interface BulkItem { id: string; run_id: string; user_id: string; address: string; zip: string | null; attempts: number }

/** A desk's buy box and buyer list, read with the service role (the bulk worker has no user token). */
async function deskBox(deskId: string, level: Level): Promise<{ box: BuyBox; network: NetworkBuyer[] }> {
  const [p] = await select<BuyBoxProfile & { strategy: string | null }>(`profiles?id=${eq(deskId)}&select=${BOX_FIELDS}`);
  const rows = await select<{ id: string; name: string; phone: string | null; email: string | null; zips: string[] | null; max_price: number | null; do_not_contact: boolean }>(
    `buyer_contacts?user_id=${eq(deskId)}&select=id,name,phone,email,zips,max_price,do_not_contact`,
  );
  const network: NetworkBuyer[] = rows.map((b) => ({ id: b.id, name: b.name, phone: b.phone, email: b.email, zips: b.zips ?? [], maxPrice: b.max_price, doNotContact: b.do_not_contact }));
  if (!p?.strategy) return { box: { ...DEFAULT_BOX, rehabPerSqft: DEFAULT_RATES[level], rehabLevel: level }, network };
  return { box: boxFromProfile(p, level), network };
}

/**
 * Bulk analyze worker (cron `bulk-work`, every minute; migration 0047). Claims up to 30 rows and values them 3 at a
 * time with the desk's own buy box, until ~110 s have passed. County answers are shared through county_cache, so a
 * list in one ZIP reads its sales once. A county outage puts the row back in line (3 tries); a house the county
 * doesn't have, or one with too few sales, is saved as failed with the reason the user would see on a single search.
 */
async function bulkWork(): Promise<Response> {
  const started = Date.now();
  let done = 0, failed = 0, retried = 0;
  const levels = new Map<string, Level>();
  const boxes = new Map<string, Promise<{ box: BuyBox; network: NetworkBuyer[] }>>();
  const county = countyFetch(15000);
  while (Date.now() - started < 110_000) {
    const batch = await rpc<BulkItem[]>("bulk_claim", { p_n: 30 });
    if (!batch?.length) break;
    const queue = [...batch];
    const worker = async () => {
      for (let item = queue.shift(); item; item = queue.shift()) {
        if (Date.now() - started > 130_000) {
          await rpc("bulk_save", { p_id: item.id, p_status: "retry", p_error: "Out of time; trying again" });
          retried++;
          continue;
        }
        try {
          if (!levels.has(item.run_id)) {
            const [run] = await select<{ rehab_level: Level }>(`bulk_runs?id=${eq(item.run_id)}&select=rehab_level`);
            levels.set(item.run_id, run?.rehab_level ?? "medium");
          }
          const level = levels.get(item.run_id)!;
          const key = `${item.user_id}|${level}`;
          if (!boxes.has(key)) boxes.set(key, deskBox(item.user_id, level));
          const out = await analyze(item.zip ? `${item.address}, ${item.zip}` : item.address, county, () => boxes.get(key)!);
          if (out.ok) {
            await rpc("bulk_save", { p_id: item.id, p_status: "done", p_result: bulkResult(out.result), p_answer: out.payload });
            done++;
          } else if (out.body.countyDown) {
            await rpc("bulk_save", { p_id: item.id, p_status: "retry", p_error: out.body.error });
            retried++;
          } else {
            await rpc("bulk_save", { p_id: item.id, p_status: "failed", p_error: out.body.error });
            failed++;
          }
        } catch (e) {
          console.error("bulk row failed", e instanceof Error ? e.message : String(e));
          await rpc("bulk_save", { p_id: item.id, p_status: "retry", p_error: "Something went wrong; trying again" }).catch(() => {});
          retried++;
        }
      }
    };
    await Promise.all([worker(), worker(), worker()]);
  }
  return json({ done, failed, retried, ms: Date.now() - started });
}
