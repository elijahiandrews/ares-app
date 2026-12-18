// Source for the `hestia` Edge Function: the market loop behind the Hestia app (apps/hestia).
// Engine: packages/engine/src/marketLoop.ts. Tables: migration 0056_hestia_market.sql.
// Deploy with JWT verification OFF: owners, lenders and title companies have no account. Signed-in actions check the
// caller's token with Supabase Auth, and each public part answers only while app_config.hestia_live names it.
//
// No account:
//   {"action":"state"}                      -> which parts are switched on
//   {"action":"zip", zip}                   -> ZIP-level standing bid: a buyer count and a price range, no names (part: bids)
//   {"action":"sell", ...request, turnstile}-> an owner's request, with the consent saved word for word; routed to at most
//                                              3 desks whose buy box covers the ZIP (part: sellers)
//   {"action":"stop", token}                -> the owner's stop link
//   {"action":"file", token}                -> a deal file by its private link (part: files)
//   {"action":"quote", token, ...terms}     -> a lender's or title company's terms on a deal file (part: quotes)
// Signed in:
//   {"action":"bid", zip, sqft?}            -> the standing bid on one house, for the desk
//   {"action":"box"} / {"action":"box_save", ...} / {"action":"box_pause", active}
//   {"action":"requests"}                   -> owners' requests routed to this desk
//   {"action":"file_make", deal_id, exit?}  -> build and save the deal file for a deal under contract (not viewers)
//   {"action":"files"}                      -> this desk's deal files with the terms sent back, cheapest first
//   {"action":"records", zip}               -> track records of the active buyers in a ZIP, from county deeds (part: records)
//   {"action":"me"}                         -> this desk's own closings
// Nothing here sends a message to anyone, and no number is shown to an owner.
import {
  SELLER_CONSENT, SELLER_CONSENT_VERSION, STANDING_LABEL, TRACK_RECORD_NOTE, BID_NOTE,
  buildDealFile, cleanBox, cleanQuote, cleanSellerRequest, dealFileIntact, dealFileStageOk, dealTwins, deskRecord, hestiaLive,
  routeSellerRequest, sortQuotes, standingBid, trackRecord, zipBidPublic,
  type BidBuyer, type DealFile, type HestiaPart, type StandingBid,
} from "../../../packages/engine/src/marketLoop";
import { BUYER_MARKETS, type BuyerKind, type BuyerPurchase } from "../../../packages/engine/src/buyerEngine";
import { fetchDetroitSales } from "../../../packages/engine/src/sources/detroit";
import type { Sale } from "../../../packages/engine/src/types";
import { countyFetch } from "../_shared/countyCache";
import { verifyTurnstile } from "../_shared/turnstile";
import { env, eq, insert, rpc, select, update } from "../_shared/db";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ZIP = /^\d{5}$/;
const NOT_OPEN = "This part of Hestia isn't open yet.";

async function live(): Promise<Set<HestiaPart>> {
  try {
    return hestiaLive((await select<{ value: string }>("app_config?key=eq.hestia_live&select=value"))[0]?.value);
  } catch {
    return new Set();
  }
}

/** The signed-in user, checked with Supabase Auth (this function runs without the gateway's JWT check). */
async function signedIn(req: Request): Promise<string | null> {
  const auth = req.headers.get("Authorization") ?? "";
  if (!/^Bearer\s+\S+/.test(auth)) return null;
  try {
    const r = await fetch(`${env("SUPABASE_URL")}/auth/v1/user`, { headers: { Authorization: auth, apikey: env("SUPABASE_ANON_KEY") }, signal: AbortSignal.timeout(5000) });
    if (!r.ok) return null;
    return ((await r.json()) as { id?: string }).id ?? null;
  } catch {
    return null;
  }
}

/** The desk the person works in and whether they may change it (same rules as public.my_desk / desk_can_write). */
async function deskOf(userId: string): Promise<{ deskId: string; viewer: boolean }> {
  let deskId = userId, viewer = false;
  try {
    deskId = (await rpc<string | null>("desk_owner_of", { p_user: userId })) || userId;
    if (deskId !== userId) viewer = (await rpc<string | null>("desk_role_of", { p_user: userId })) === "viewer";
  } catch (e) {
    console.error("hestia desk lookup failed", String(e));
  }
  return { deskId, viewer };
}

async function allowed(key: string, limit: number): Promise<boolean> {
  try {
    return !!(await rpc<boolean>("rate_allow", { p_key: key, p_limit: limit, p_seconds: 3600 }));
  } catch (e) {
    console.error("hestia rate_allow failed", String(e));
    return true;
  }
}

interface BuyerRow { key: string; name: string; kind: BuyerKind; active: boolean; zips: string[]; buys_total: number; buys_12m: number; purchases: BuyerPurchase[] | null; scanned_at?: string }
interface BoxRow { user_id: string; zips: string[]; price_min: number | null; price_max: number | null; as_is: boolean; active: boolean }

/** Everyone who buys in a ZIP: active buyers from county deeds, plus buyers who confirmed their own buy box. */
async function buyersIn(zip: string): Promise<{ bid: BidBuyer[]; rows: BuyerRow[]; source: string }> {
  const z = encodeURIComponent(`{${zip}}`);
  const [rows, boxes] = await Promise.all([
    select<BuyerRow>(`market_buyers?active=is.true&zips=cs.${z}&select=key,name,kind,active,zips,buys_total,buys_12m,purchases,scanned_at&limit=400`),
    select<BoxRow>(`buyer_boxes?active=is.true&as_is=is.true&zips=cs.${z}&select=user_id,zips,price_min,price_max,as_is,active&limit=400`).catch(() => [] as BoxRow[]),
  ]);
  const market = BUYER_MARKETS.find((m) => m.zip.test(zip));
  return {
    rows,
    source: market?.source ?? "county deed records",
    bid: [
      ...rows.map((r) => ({ key: r.key, active: true, zips: r.zips, purchases: r.purchases ?? [] })),
      ...boxes.map((b) => ({ key: `box:${b.user_id}`, active: false, confirmed: true, zips: b.zips, priceMin: b.price_min, priceMax: b.price_max })),
    ],
  };
}

async function zipBid(b: { zip?: unknown }, ip: string): Promise<Response> {
  const zip = String(b.zip ?? "").trim();
  if (!ZIP.test(zip)) return json({ error: "Type a 5-digit ZIP." }, 400);
  if (!(await allowed(`hestia:zip:${ip || "unknown"}`, 60))) return json({ error: "Too many lookups from this network. Please wait a bit." }, 429);
  const { bid } = await buyersIn(zip);
  return json({ ...zipBidPublic(zip, bid), note: BID_NOTE });
}

async function sell(b: Record<string, unknown>, ip: string): Promise<Response> {
  const clean = cleanSellerRequest(b);
  if ("problem" in clean) return json({ error: clean.problem }, 400);
  if (!(await allowed(`hestia:sell:${ip || "unknown"}`, 5))) return json({ error: "Too many requests from this network. Please wait a bit and try again." }, 429);
  if ((await verifyTurnstile(b.turnstile, ip, "check", env)) === "fail") return json({ error: "Confirm you're a person, then try again." }, 400);
  // desks whose buy box covers the ZIP and whose agents are switched on; the one that has waited longest goes first
  const z = encodeURIComponent(`{${clean.zip}}`);
  const desks = await select<{ id: string; markets: string[] }>(`profiles?markets=cs.${z}&onboarded_at=not.is.null&select=id,markets&limit=60`);
  const access = await Promise.all(desks.map((d) => rpc<boolean>("has_agent_access", { uid: d.id }).catch(() => false)));
  const last = desks.length
    ? await select<{ desk_id: string; routed_at: string }>(`seller_request_routes?desk_id=in.(${desks.map((d) => d.id).join(",")})&select=desk_id,routed_at&order=routed_at.desc&limit=1000`)
    : [];
  const lastBy = new Map<string, string>();
  for (const r of last) if (!lastBy.has(r.desk_id)) lastBy.set(r.desk_id, r.routed_at);
  const to = routeSellerRequest(clean.zip, desks.map((d, i) => ({ id: d.id, zips: d.markets ?? [], hasAccess: !!access[i], lastRoutedAt: lastBy.get(d.id) ?? null })));
  const [row] = await insert<{ id: string; stop_token: string }>("seller_requests", {
    name: clean.name, address: clean.address, zip: clean.zip, email: clean.email, phone: clean.phone, note: clean.note,
    consent_text: clean.consentText, consent_version: clean.consentVersion,
  });
  if (to.length) await insert("seller_request_routes", to.map((desk_id) => ({ request_id: row.id, desk_id })), { returning: false });
  return json({ ok: true, investors: to.length, stop: row.stop_token });
}

async function stop(b: { token?: unknown }): Promise<Response> {
  const token = String(b.token ?? "");
  if (!UUID.test(token)) return json({ error: "That link isn't right." }, 400);
  return json({ ok: !!(await rpc<boolean>("stop_seller_request", { p_token: token })) });
}

interface FileRow { id: string; deal_id: string; token: string; file: DealFile; fingerprint: string; created_at: string; expires_at: string; revoked_at: string | null }

async function fileByToken(token: string): Promise<FileRow | null> {
  if (!UUID.test(token)) return null;
  const [row] = await select<FileRow>(`deal_files?token=${eq(token)}&select=id,deal_id,token,file,fingerprint,created_at,expires_at,revoked_at`);
  if (!row || row.revoked_at || Date.parse(row.expires_at) < Date.now()) return null;
  return row;
}

async function fileView(b: { token?: unknown }, ip: string, parts: Set<HestiaPart>): Promise<Response> {
  if (!(await allowed(`hestia:file:${ip || "unknown"}`, 120))) return json({ error: "Too many requests from this network. Please wait a bit." }, 429);
  const row = await fileByToken(String(b.token ?? ""));
  if (!row) return json({ error: "This deal file isn't available. The link may have expired or been taken back." }, 404);
  return json({ file: row.file, intact: dealFileIntact(row.file) && row.file.fingerprint === row.fingerprint, madeAt: row.created_at, expiresAt: row.expires_at, quotesOpen: parts.has("quotes") });
}

async function quote(b: Record<string, unknown>, ip: string): Promise<Response> {
  const clean = cleanQuote(b);
  if ("problem" in clean) return json({ error: clean.problem }, 400);
  if (!(await allowed(`hestia:quote:${ip || "unknown"}`, 10))) return json({ error: "Too many requests from this network. Please wait a bit and try again." }, 429);
  if ((await verifyTurnstile(b.turnstile, ip, "check", env)) === "fail") return json({ error: "Confirm you're a person, then try again." }, 400);
  const row = await fileByToken(String(b.token ?? ""));
  if (!row) return json({ error: "This deal file isn't available. The link may have expired or been taken back." }, 404);
  const had = await select<{ id: string }>(`deal_file_quotes?file_id=${eq(row.id)}&select=id&limit=25`);
  if (had.length >= 25) return json({ error: "This deal file already has all the terms it can take." }, 409);
  await insert("deal_file_quotes", { file_id: row.id, ...clean }, { returning: false });
  return json({ ok: true });
}

// ---------- signed in ----------

async function houseBid(b: { zip?: unknown; sqft?: unknown }): Promise<Response> {
  const zip = String(b.zip ?? "").trim();
  if (!ZIP.test(zip)) return json({ error: "Type a 5-digit ZIP." }, 400);
  const sqft = Number(b.sqft) > 0 ? Math.round(Number(b.sqft)) : null;
  const { bid, source } = await buyersIn(zip);
  return json({ bid: standingBid({ zip, sqft }, bid, new Date(), source), note: BID_NOTE });
}

async function records(b: { zip?: unknown }): Promise<Response> {
  const zip = String(b.zip ?? "").trim();
  if (!ZIP.test(zip)) return json({ error: "Type a 5-digit ZIP." }, 400);
  const { rows, source } = await buyersIn(zip);
  const out = rows
    .map((r) => {
      const t = trackRecord({ name: r.name, kind: r.kind, purchases: r.purchases ?? [], buysTotal: r.buys_total, buys12m: r.buys_12m }, new Date(), source);
      return t ? { ...t, standingLabel: STANDING_LABEL[t.standing] } : null;
    })
    .filter((t): t is NonNullable<typeof t> => !!t)
    .sort((a, c) => c.buys12m - a.buys12m || c.buys - a.buys)
    .slice(0, 40);
  return json({ zip, records: out, note: TRACK_RECORD_NOTE });
}

interface DealRow {
  id: string; user_id: string; address: string; zip: string | null; stage: string; sqft: number | null; year_built: number | null; lat: number | null; lng: number | null;
  arv_low: number | null; arv_high: number | null; rehab: number | null; rehab_level: "light" | "medium" | "heavy" | null; contract_price: number | null;
  photo_paths: string[] | null; answer: { valuation?: { renovatedComps?: Sale[]; confidence?: "county-verified" | "thin" } } | null;
  tax_status?: "current" | "behind" | "forfeited" | "unknown" | null; tax_owed?: number | null; tax_source?: string | null; tax_checked_at?: string | null;
}

async function fileMake(userId: string, b: { deal_id?: unknown; exit?: unknown }): Promise<Response> {
  const { deskId, viewer } = await deskOf(userId);
  if (viewer) return json({ error: "You have view-only access to this desk. Ask the owner to make you Acquisitions." }, 403);
  const dealId = String(b.deal_id ?? "");
  if (!UUID.test(dealId)) return json({ error: "Pick a deal." }, 400);
  const [deal] = await select<DealRow>(`deals?id=${eq(dealId)}&user_id=${eq(deskId)}&select=*`);
  if (!deal) return json({ error: "That deal isn't on your desk." }, 404);
  if (!dealFileStageOk(deal.stage)) return json({ error: "A deal file can be made once the deal is under contract." }, 409);
  const zip = deal.zip ?? "";
  const [[profile], events, buyers] = await Promise.all([
    select<{ mode: string | null; title_company?: string | null; lender?: string | null }>(`profiles?id=${eq(deskId)}&select=*`),
    select<{ body: string | null }>(`deal_events?deal_id=${eq(dealId)}&body=like.Checked%20in%20person*&select=body&limit=1`).catch(() => []),
    ZIP.test(zip) ? buyersIn(zip) : Promise.resolve(null),
  ]);
  const mode = profile?.mode === "wholesaler" ? "wholesaler" : "investor";
  const source = BUYER_MARKETS.find((m) => m.zip.test(zip))?.source ?? "county sales records";
  // deal twins need the county's sales; only Detroit is read live today, and a slow county just leaves the section out
  let twins: ReturnType<typeof dealTwins> = [];
  if (/^482\d{2}$/.test(zip) && deal.sqft) {
    try {
      const sales = await fetchDetroitSales(zip, new Date(), countyFetch(9000), deal.lat != null && deal.lng != null ? { lat: deal.lat, lng: deal.lng } : null);
      twins = dealTwins({ address: deal.address, zip, sqft: deal.sqft, lat: deal.lat, lng: deal.lng }, sales);
    } catch (e) {
      console.error("hestia twins: county didn't answer", String(e));
    }
  }
  const comps = deal.answer?.valuation?.renovatedComps ?? [];
  const bid: StandingBid | null = buyers ? standingBid({ zip, sqft: deal.sqft }, buyers.bid, new Date(), buyers.source) : null;
  const file = buildDealFile({
    mode,
    address: deal.address,
    zip,
    sqft: deal.sqft,
    yearBuilt: deal.year_built,
    value: deal.arv_low && deal.arv_high
      ? {
          low: deal.arv_low,
          high: deal.arv_high,
          confidence: deal.answer?.valuation?.confidence ?? (comps.length >= 3 ? "county-verified" : "thin"),
          comps: comps.map((c) => ({ address: c.address, saleDate: c.saleDate, price: c.price, sqft: c.sqft, miles: c.miles ?? null })),
          source,
        }
      : null,
    twins,
    bid,
    repairs: deal.rehab != null ? { amount: deal.rehab, level: deal.rehab_level ?? "heavy", seen: (deal.photo_paths?.length ?? 0) > 0 || events.length > 0 } : null,
    contractPrice: deal.contract_price,
    exit: b.exit === "double_close" ? "double_close" : b.exit === "assignment" ? "assignment" : null,
    taxes: deal.tax_status ? { status: deal.tax_status, owed: deal.tax_owed ?? null, source: deal.tax_source ?? null, checkedAt: deal.tax_checked_at?.slice(0, 10) ?? null } : null,
    titleCompany: profile?.title_company ?? null,
    lender: profile?.lender ?? null,
  });
  const [row] = await insert<{ id: string; token: string }>("deal_files", { user_id: deskId, deal_id: dealId, file, fingerprint: file.fingerprint, created_by: userId });
  return json({ id: row.id, token: row.token, file });
}

async function files(userId: string): Promise<Response> {
  const { deskId } = await deskOf(userId);
  const rows = await select<FileRow & { deal_id: string }>(`deal_files?user_id=${eq(deskId)}&revoked_at=is.null&select=id,deal_id,token,file,fingerprint,created_at,expires_at,revoked_at&order=created_at.desc&limit=50`);
  const quotes = rows.length
    ? await select<{ file_id: string; kind: "lender" | "title"; company: string; name: string; email: string; amount: number | null; rate: number | null; points: number | null; months: number | null; fee: number | null; note: string | null; created_at: string }>(
        `deal_file_quotes?file_id=in.(${rows.map((r) => r.id).join(",")})&select=*&order=created_at.desc&limit=500`,
      )
    : [];
  return json({
    files: rows.map((r) => ({
      id: r.id, dealId: r.deal_id, token: r.token, madeAt: r.created_at, expiresAt: r.expires_at,
      address: r.file.sections.find((s) => s.key === "house")?.lines[0]?.text ?? "", ready: r.file.ready, total: r.file.total, missing: r.file.missing,
      quotes: sortQuotes(quotes.filter((q) => q.file_id === r.id)),
    })),
  });
}

async function requests(userId: string): Promise<Response> {
  const { deskId } = await deskOf(userId);
  const routes = await select<{ request_id: string; routed_at: string }>(`seller_request_routes?desk_id=${eq(deskId)}&select=request_id,routed_at&order=routed_at.desc&limit=200`);
  if (!routes.length) return json({ requests: [] });
  const reqs = await select<{ id: string; name: string; address: string; zip: string; email: string | null; phone: string | null; note: string | null; consent_at: string; stopped_at: string | null }>(
    `seller_requests?id=in.(${routes.map((r) => r.request_id).join(",")})&select=id,name,address,zip,email,phone,note,consent_at,stopped_at`,
  );
  const by = new Map(reqs.map((r) => [r.id, r]));
  return json({
    consent: SELLER_CONSENT,
    requests: routes.flatMap((t) => {
      const r = by.get(t.request_id);
      if (!r) return [];
      // once the owner stops, the desk sees only that it was stopped
      return [r.stopped_at ? { id: r.id, routedAt: t.routed_at, zip: r.zip, stopped: true } : { id: r.id, routedAt: t.routed_at, zip: r.zip, address: r.address, name: r.name, email: r.email, phone: r.phone, note: r.note, consentAt: r.consent_at, stopped: false }];
    }),
  });
}

async function box(userId: string): Promise<Response> {
  const [row] = await select<Record<string, unknown>>(`buyer_boxes?user_id=${eq(userId)}&select=company,zips,price_min,price_max,as_is,funds,market,market_key,claim,active,updated_at`);
  return json({ box: row ?? null });
}

async function boxSave(userId: string, b: Record<string, unknown>): Promise<Response> {
  const clean = cleanBox(b);
  if ("problem" in clean) return json({ error: clean.problem }, 400);
  const company = String(b.company ?? "").trim().slice(0, 100) || null;
  await insert("buyer_boxes", { user_id: userId, company, zips: clean.zips, price_min: clean.priceMin, price_max: clean.priceMax, as_is: clean.asIs, funds: clean.funds, active: true, updated_at: new Date().toISOString() }, { upsert: "user_id", returning: false });
  return box(userId);
}

async function me(userId: string): Promise<Response> {
  const { deskId } = await deskOf(userId);
  const closed = await select<{ closed_at: string | null }>(`deals?user_id=${eq(deskId)}&stage=eq.closed&select=closed_at&limit=1000`);
  return json({ record: deskRecord(closed.map((d) => ({ closedAt: d.closed_at }))) });
}

export async function handle(req: Request): Promise<Response> {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "POST only." }, 405);
  let b: Record<string, unknown>;
  try {
    b = await req.json();
  } catch {
    return json({ error: "Send JSON." }, 400);
  }
  const ip = (req.headers.get("cf-connecting-ip") || req.headers.get("x-forwarded-for") || "").split(",")[0].trim();
  const action = String(b.action ?? "");
  try {
    const parts = await live();
    if (action === "state") return json({ live: [...parts], consent: SELLER_CONSENT, consentVersion: SELLER_CONSENT_VERSION });
    if (action === "stop") return await stop(b); // an owner can always stop, whatever is switched on
    const gate = (p: HestiaPart) => (parts.has(p) ? null : json({ error: NOT_OPEN, notOpen: true }, 403));
    if (action === "zip") return gate("bids") ?? (await zipBid(b, ip));
    if (action === "sell") return gate("sellers") ?? (await sell(b, ip));
    if (action === "file") return gate("files") ?? (await fileView(b, ip, parts));
    if (action === "quote") return gate("quotes") ?? (await quote(b, ip));

    const userId = await signedIn(req);
    if (!userId) return json({ error: "Sign in to Acq.Desk first." }, 401);
    if (action === "bid") return await houseBid(b);
    if (action === "records") return gate("records") ?? (await records(b));
    if (action === "box") return await box(userId);
    if (action === "box_save") return await boxSave(userId, b);
    if (action === "box_pause") {
      await update("buyer_boxes", `user_id=${eq(userId)}`, { active: b.active === true, updated_at: new Date().toISOString() });
      return await box(userId);
    }
    if (action === "requests") return await requests(userId);
    if (action === "file_make") return await fileMake(userId, b);
    if (action === "files") return await files(userId);
    if (action === "me") return await me(userId);
    return json({ error: "Unknown action." }, 400);
  } catch (e) {
    console.error("hestia failed", action, e instanceof Error ? e.message : String(e));
    return json({ error: "That didn't finish. Please try again in a minute." }, 500);
  }
}
