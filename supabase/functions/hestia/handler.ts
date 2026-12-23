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
//   {"action":"quote", token, ...terms}     -> a lender's or title company's terms on a deal file (part: quotes; or a listed,
//                                              approved funder's with their inbox token while part lenders is on)
//   {"action":"buyer_join", email, ...box}  -> a cash buyer without an account saves a buy box; one confirmation email goes to
//                                              the address typed (part: buyers). buyer_confirm / buyer_box / buyer_save /
//                                              buyer_pause / buyer_remove work from the links in that email.
//   {"action":"funder_join", ...listing}    -> a lender or title company lists itself; one confirmation email (part: lenders).
//                                              funder_confirm, then funder_inbox {token}: nothing until a person at Acq.Desk
//                                              approves the listing; then the deal files desks opened in their states.
// Signed in:
//   {"action":"bid", zip, sqft?}            -> the standing bid on one house, for the desk
//   {"action":"house", deal_id}             -> the standing bid and the finished flips near one of the desk's deals
//   {"action":"file_open", id, open}        -> open a deal file to listed lenders in the house's state, or close it (not viewers)
//   {"action":"box"} / {"action":"box_save", ...} / {"action":"box_pause", active}
//   {"action":"requests"}                   -> owners' requests routed to this desk
//   {"action":"file_make", deal_id, exit?}  -> build and save the deal file for a deal under contract (not viewers)
//   {"action":"files"}                      -> this desk's deal files with the terms sent back, cheapest first
//   {"action":"records", zip}               -> track records of the active buyers in a ZIP, from county deeds (part: records)
//   {"action":"me"}                         -> this desk's own closings
// Nothing here sends a message to anyone, and no number is shown to an owner.
import {
  SELLER_CONSENT, SELLER_CONSENT_VERSION, STANDING_LABEL, TRACK_RECORD_NOTE, BID_NOTE, TWINS_NOTE, OPEN_TO_LENDERS_NOTE,
  buildDealFile, cleanBox, cleanEmail, cleanFunder, cleanQuote, cleanSellerRequest, confirmEmail, dealFileIntact, dealFileStageOk, dealTwins, deskRecord,
  funderSees, hestiaLive, mergeConfirmed, routeSellerRequest, sortQuotes, standingBid, trackRecord, zipBidPublic,
  type BidBuyer, type DealFile, type DealTwin, type HestiaPart, type StandingBid,
} from "../../../packages/engine/src/marketLoop";
import { coverageFor } from "../../../packages/engine/src/coverage";
import { LIVE_MARKETS } from "../../../packages/engine/src/markets";
import { liveMarkets, marketSalesNear } from "../_shared/markets";
import { BUYER_MARKETS, type BuyerKind, type BuyerPurchase } from "../../../packages/engine/src/buyerEngine";
import { fetchDetroitSales } from "../../../packages/engine/src/sources/detroit";
import type { Sale } from "../../../packages/engine/src/types";
import { countyFetch } from "../_shared/countyCache";
import { verifyTurnstile } from "../_shared/turnstile";
import { env, eq, insert, NO_BUYERS, remove, rpc, seesBuyers, select, update } from "../_shared/db";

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
interface BoxRow { id: string; zips: string[]; price_min: number | null; price_max: number | null; market_key: string | null; claim: string }

/** Everyone who buys in a ZIP: active buyers from county deeds, plus buyers who confirmed their own buy box. */
async function buyersIn(zip: string): Promise<{ bid: BidBuyer[]; rows: BuyerRow[]; source: string }> {
  const z = encodeURIComponent(`{${zip}}`);
  const [rows, boxes] = await Promise.all([
    select<BuyerRow>(`market_buyers?active=is.true&zips=cs.${z}&select=key,name,kind,active,zips,buys_total,buys_12m,purchases,scanned_at&limit=400`),
    // a box counts when its buyer is signed in or proved their email
    select<BoxRow>(`buyer_boxes?active=is.true&as_is=is.true&zips=cs.${z}&or=(user_id.not.is.null,confirmed_at.not.is.null)&select=id,zips,price_min,price_max,market_key,claim&limit=400`).catch(() => [] as BoxRow[]),
  ]);
  const market = BUYER_MARKETS.find((m) => m.zip.test(zip));
  return {
    rows,
    source: market?.source ?? "county deed records",
    // a buyer whose claim to a deed profile was checked is counted once, not twice
    bid: mergeConfirmed(
      rows.map((r) => ({ key: r.key, active: true, zips: r.zips, purchases: r.purchases ?? [] })),
      boxes.map((b) => ({ key: `box:${b.id}`, active: false, confirmed: true, zips: b.zips, priceMin: b.price_min, priceMax: b.price_max, claimKey: b.market_key, claimVerified: b.claim === "verified" })),
    ),
  };
}

/**
 * County sales around a house, for deal twins: Detroit from the city's feed (through the shared cache), any other
 * market only once it's switched on for customers (app_config.markets_live) from the loaded `market_sales`.
 * A market we don't read, or a county that doesn't answer, gives none: the section then says so.
 */
async function salesAround(zip: string, at: { lat: number; lng: number } | null): Promise<Sale[]> {
  const market = coverageFor(zip).market?.id;
  try {
    if (market === "detroit") return await fetchDetroitSales(zip, new Date(), countyFetch(9000), at);
    if (market && market in LIVE_MARKETS && (await liveMarkets()).has(market)) return await marketSalesNear(market, at, zip);
  } catch (e) {
    console.error("hestia twins: sales didn't load", String(e));
  }
  return [];
}

const SITE = () => (env("SITE_URL") || "https://acqdesk.app").replace(/\/$/, "");

/** One plain email through Resend. False when it isn't set up or the send fails; the caller says so. */
async function sendMail(to: string, msg: { subject: string; text: string }): Promise<boolean> {
  const key = env("RESEND_API_KEY");
  if (!key) return false;
  try {
    const r = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({ from: "Acq.Desk <hello@acqdesk.app>", to: [to], reply_to: "hello@acqdesk.app", subject: msg.subject, text: msg.text }),
      signal: AbortSignal.timeout(8000),
    });
    return r.ok;
  } catch {
    return false;
  }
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
  return json({ file: row.file, intact: dealFileIntact(row.file) && row.file.fingerprint === row.fingerprint, madeAt: row.created_at, expiresAt: row.expires_at, quotesOpen: parts.has("quotes"), lendersOpen: parts.has("lenders") });
}

async function quote(b: Record<string, unknown>, ip: string, parts: Set<HestiaPart>): Promise<Response> {
  // a listed, approved funder writes from their inbox; anyone else needs the open quotes switch
  const funder = parts.has("lenders") && UUID.test(String(b.funder ?? "")) ? await funderByInbox(String(b.funder)) : null;
  const listed = funder && funder.confirmed_at && funder.approved_at && !funder.paused ? funder : null;
  if (!listed && !parts.has("quotes")) return json({ error: NOT_OPEN, notOpen: true }, 403);
  const clean = cleanQuote(listed ? { ...b, kind: listed.kind, company: listed.company, name: listed.name, email: listed.email } : b);
  if ("problem" in clean) return json({ error: clean.problem }, 400);
  if (!(await allowed(`hestia:quote:${ip || "unknown"}`, 10))) return json({ error: "Too many requests from this network. Please wait a bit and try again." }, 429);
  if (!listed && (await verifyTurnstile(b.turnstile, ip, "check", env)) === "fail") return json({ error: "Confirm you're a person, then try again." }, 400);
  const row = await fileByToken(String(b.token ?? ""));
  if (!row) return json({ error: "This deal file isn't available. The link may have expired or been taken back." }, 404);
  const had = await select<{ id: string }>(`deal_file_quotes?file_id=${eq(row.id)}&select=id&limit=25`);
  if (had.length >= 25) return json({ error: "This deal file already has all the terms it can take." }, 409);
  await insert("deal_file_quotes", { file_id: row.id, funder_id: listed?.id ?? null, ...clean }, { returning: false });
  return json({ ok: true });
}

// ---------- signed in ----------

async function houseBid(userId: string, b: { zip?: unknown; sqft?: unknown }): Promise<Response> {
  const zip = String(b.zip ?? "").trim();
  if (!ZIP.test(zip)) return json({ error: "Type a 5-digit ZIP." }, 400);
  const sqft = Number(b.sqft) > 0 ? Math.round(Number(b.sqft)) : null;
  if (!(await seesBuyers((await deskOf(userId)).deskId))) return json({ error: NO_BUYERS }, 402);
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
  tax_status?: "current" | "delinquent" | "forfeited" | "unknown" | null; tax_owed?: number | null; tax_source?: string | null; tax_checked_at?: string | null;
}

/** The finished flips nearest one of the desk's deals. */
async function twinsFor(deal: DealRow): Promise<DealTwin[]> {
  const zip = deal.zip ?? "";
  if (!ZIP.test(zip) || !deal.sqft) return [];
  const at = deal.lat != null && deal.lng != null ? { lat: deal.lat, lng: deal.lng } : null;
  return dealTwins({ address: deal.address, zip, sqft: deal.sqft, lat: deal.lat, lng: deal.lng }, await salesAround(zip, at));
}

/** The market's read on one deal, for the Acq.Desk deal screen: the standing bid and the finished flips nearby. */
async function house(userId: string, b: { deal_id?: unknown }): Promise<Response> {
  const { deskId } = await deskOf(userId);
  const dealId = String(b.deal_id ?? "");
  if (!UUID.test(dealId)) return json({ error: "Pick a deal." }, 400);
  const [deal] = await select<DealRow>(`deals?id=${eq(dealId)}&user_id=${eq(deskId)}&select=id,user_id,address,zip,stage,sqft,lat,lng`);
  if (!deal) return json({ error: "That deal isn't on your desk." }, 404);
  if (!(await seesBuyers(deskId))) return json({ error: NO_BUYERS }, 402);
  const zip = deal.zip ?? "";
  if (!ZIP.test(zip)) return json({ bid: null, twins: [], note: BID_NOTE, twinsNote: TWINS_NOTE });
  const [buyers, twins] = await Promise.all([buyersIn(zip), twinsFor(deal)]);
  return json({ bid: standingBid({ zip, sqft: deal.sqft }, buyers.bid, new Date(), buyers.source), twins, note: BID_NOTE, twinsNote: TWINS_NOTE });
}

async function fileOpen(userId: string, b: { id?: unknown; open?: unknown }): Promise<Response> {
  const { deskId, viewer } = await deskOf(userId);
  if (viewer) return json({ error: "You have view-only access to this desk. Ask the owner to make you Acquisitions." }, 403);
  const id = String(b.id ?? "");
  if (!UUID.test(id)) return json({ error: "Pick a deal file." }, 400);
  const [row] = await select<{ id: string; market_state: string | null }>(`deal_files?id=${eq(id)}&user_id=${eq(deskId)}&revoked_at=is.null&select=id,market_state`);
  if (!row) return json({ error: "That deal file isn't on your desk." }, 404);
  if (b.open === true && !row.market_state) return json({ error: "This house's state isn't known, so it can't be matched to lenders." }, 409);
  await update("deal_files", `id=${eq(id)}`, { market_open_at: b.open === true ? new Date().toISOString() : null });
  return json({ ok: true, open: b.open === true });
}

// ---------- buyers and lenders without an account ----------

interface EmailBox { id: string; email: string | null; company: string | null; zips: string[]; price_min: number | null; price_max: number | null; as_is: boolean; funds: string; active: boolean; confirmed_at: string | null; confirm_token: string; manage_token: string; claim: string }
const BOX_COLS = "id,email,company,zips,price_min,price_max,as_is,funds,active,confirmed_at,confirm_token,manage_token,claim";
const boxView = (r: EmailBox) => ({ company: r.company, zips: r.zips, price_min: r.price_min, price_max: r.price_max, as_is: r.as_is, funds: r.funds, active: r.active, email: r.email, confirmed: !!r.confirmed_at, claim: r.claim });

async function buyerJoin(b: Record<string, unknown>, ip: string): Promise<Response> {
  const email = cleanEmail(b.email);
  if (!email) return json({ error: "Add your email so we can send you one link to confirm it's you." }, 400);
  const clean = cleanBox(b);
  if ("problem" in clean) return json({ error: clean.problem }, 400);
  if (!(await allowed(`hestia:buyer:${ip || "unknown"}`, 5))) return json({ error: "Too many requests from this network. Please wait a bit and try again." }, 429);
  if ((await verifyTurnstile(b.turnstile, ip, "check", env)) === "fail") return json({ error: "Confirm you're a person, then try again." }, 400);
  const company = String(b.company ?? "").trim().slice(0, 100) || null;
  const [had] = await select<EmailBox>(`buyer_boxes?email=${eq(email)}&select=${BOX_COLS}`);
  let row = had;
  if (!had) {
    [row] = await insert<EmailBox>("buyer_boxes", { email, company, zips: clean.zips, price_min: clean.priceMin, price_max: clean.priceMax, as_is: clean.asIs, funds: clean.funds });
  } else if (!had.confirmed_at) {
    // still unproven: the newest answers replace the old ones
    await update("buyer_boxes", `id=${eq(had.id)}`, { company, zips: clean.zips, price_min: clean.priceMin, price_max: clean.priceMax, as_is: clean.asIs, funds: clean.funds, updated_at: new Date().toISOString() });
  }
  // an address that's already confirmed isn't changed from the open form: its owner gets their own link again instead
  const link = row.confirmed_at ? `${SITE()}/hestia/buy.html?m=${row.manage_token}` : `${SITE()}/hestia/buy.html?c=${row.confirm_token}`;
  const emailed = await sendMail(email, confirmEmail("buyer", link));
  // the same answer either way, so the form can't be used to learn whether an address is already here
  return json({ ok: true, emailed });
}

async function buyerConfirm(b: { token?: unknown }): Promise<Response> {
  const token = String(b.token ?? "");
  if (!UUID.test(token)) return json({ error: "That link isn't right." }, 400);
  const [row] = await select<EmailBox>(`buyer_boxes?confirm_token=${eq(token)}&select=${BOX_COLS}`);
  if (!row) return json({ error: "That link has expired. Fill in the form again and we'll send a new one." }, 404);
  if (!row.confirmed_at) await update("buyer_boxes", `id=${eq(row.id)}`, { confirmed_at: new Date().toISOString(), active: true });
  return json({ ok: true, manage: row.manage_token, box: boxView({ ...row, confirmed_at: row.confirmed_at ?? new Date().toISOString(), active: true }) });
}

async function buyerByManage(token: unknown): Promise<EmailBox | null> {
  const t = String(token ?? "");
  if (!UUID.test(t)) return null;
  return (await select<EmailBox>(`buyer_boxes?manage_token=${eq(t)}&confirmed_at=not.is.null&select=${BOX_COLS}`))[0] ?? null;
}

async function buyerManage(action: string, b: Record<string, unknown>): Promise<Response> {
  const row = await buyerByManage(b.manage);
  if (!row) return json({ error: "That link isn't right. Use the link from your confirmation email." }, 404);
  if (action === "buyer_remove") {
    await remove("buyer_boxes", `id=${eq(row.id)}`);
    return json({ ok: true, removed: true });
  }
  if (action === "buyer_pause") await update("buyer_boxes", `id=${eq(row.id)}`, { active: b.active === true, updated_at: new Date().toISOString() });
  if (action === "buyer_save") {
    const clean = cleanBox(b);
    if ("problem" in clean) return json({ error: clean.problem }, 400);
    const company = String(b.company ?? "").trim().slice(0, 100) || null;
    await update("buyer_boxes", `id=${eq(row.id)}`, { company, zips: clean.zips, price_min: clean.priceMin, price_max: clean.priceMax, as_is: clean.asIs, funds: clean.funds, active: true, updated_at: new Date().toISOString() });
  }
  const fresh = await buyerByManage(b.manage);
  return json({ ok: true, box: fresh ? boxView(fresh) : null });
}

interface FunderRow { id: string; kind: "lender" | "title"; company: string; name: string; email: string; states: string[]; loan_min: number | null; loan_max: number | null; confirm_token: string; inbox_token: string; confirmed_at: string | null; approved_at: string | null; paused: boolean }
const FUNDER_COLS = "id,kind,company,name,email,states,loan_min,loan_max,confirm_token,inbox_token,confirmed_at,approved_at,paused";

async function funderByInbox(token: string): Promise<FunderRow | null> {
  return (await select<FunderRow>(`funders?inbox_token=${eq(token)}&select=${FUNDER_COLS}`))[0] ?? null;
}

async function funderJoin(b: Record<string, unknown>, ip: string): Promise<Response> {
  const clean = cleanFunder(b);
  if ("problem" in clean) return json({ error: clean.problem }, 400);
  if (!(await allowed(`hestia:funder:${ip || "unknown"}`, 5))) return json({ error: "Too many requests from this network. Please wait a bit and try again." }, 429);
  if ((await verifyTurnstile(b.turnstile, ip, "check", env)) === "fail") return json({ error: "Confirm you're a person, then try again." }, 400);
  const [had] = await select<FunderRow>(`funders?email=${eq(clean.email)}&select=${FUNDER_COLS}`);
  let row = had;
  const fields = { kind: clean.kind, company: clean.company, name: clean.name, states: clean.states, loan_min: clean.loanMin, loan_max: clean.loanMax, note: clean.note };
  if (!had) [row] = await insert<FunderRow>("funders", { email: clean.email, ...fields });
  else if (!had.confirmed_at) await update("funders", `id=${eq(had.id)}`, fields);
  const link = row.confirmed_at ? `${SITE()}/hestia/lenders.html?i=${row.inbox_token}` : `${SITE()}/hestia/lenders.html?c=${row.confirm_token}`;
  const emailed = await sendMail(clean.email, confirmEmail("lender", link));
  return json({ ok: true, emailed });
}

async function funderConfirm(b: { token?: unknown }): Promise<Response> {
  const token = String(b.token ?? "");
  if (!UUID.test(token)) return json({ error: "That link isn't right." }, 400);
  const [row] = await select<FunderRow>(`funders?confirm_token=${eq(token)}&select=${FUNDER_COLS}`);
  if (!row) return json({ error: "That link has expired. Fill in the form again and we'll send a new one." }, 404);
  if (!row.confirmed_at) await update("funders", `id=${eq(row.id)}`, { confirmed_at: new Date().toISOString() });
  return json({ ok: true, inbox: row.inbox_token });
}

/** A listed funder's private page: nothing until a person approved the listing, then the files opened in their states. */
async function funderInbox(b: { token?: unknown }, ip: string): Promise<Response> {
  const token = String(b.token ?? "");
  if (!UUID.test(token)) return json({ error: "That link isn't right." }, 400);
  if (!(await allowed(`hestia:inbox:${ip || "unknown"}`, 120))) return json({ error: "Too many requests from this network. Please wait a bit." }, 429);
  const f = await funderByInbox(token);
  if (!f || !f.confirmed_at) return json({ error: "That link isn't right. Use the link from your confirmation email." }, 404);
  const me = { kind: f.kind, company: f.company, name: f.name, states: f.states };
  if (!f.approved_at) return json({ status: "waiting", me, files: [] });
  if (f.paused) return json({ status: "paused", me, files: [] });
  const rows = await select<{ token: string; file: DealFile; created_at: string; expires_at: string; market_state: string | null; contract_price: number | null; market_open_at: string | null }>(
    `deal_files?market_open_at=not.is.null&revoked_at=is.null&expires_at=gt.${new Date().toISOString()}&market_state=in.(${f.states.join(",")})&select=token,file,created_at,expires_at,market_state,contract_price,market_open_at&order=market_open_at.desc&limit=100`,
  );
  const sees = rows.filter((r) => funderSees({ kind: f.kind, states: f.states, confirmed: true, approved: true, paused: f.paused, loanMin: f.loan_min, loanMax: f.loan_max }, { open: true, state: r.market_state, contractPrice: r.contract_price }));
  return json({
    status: "open",
    me,
    files: sees.map((r) => ({ token: r.token, state: r.market_state, openedAt: r.market_open_at, house: r.file.sections.find((s) => s.key === "house")?.lines[0]?.text ?? "", ready: r.file.ready, total: r.file.total, contractPrice: r.contract_price })),
  });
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
  const twins = await twinsFor(deal);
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
    taxes: deal.tax_status ? { status: deal.tax_status === "delinquent" ? "behind" : deal.tax_status, owed: deal.tax_owed ?? null, source: deal.tax_source ?? null, checkedAt: deal.tax_checked_at?.slice(0, 10) ?? null } : null,
    titleCompany: profile?.title_company ?? null,
    lender: profile?.lender ?? null,
  });
  const [row] = await insert<{ id: string; token: string }>("deal_files", {
    user_id: deskId, deal_id: dealId, file, fingerprint: file.fingerprint, created_by: userId, market_state: coverageFor(zip).state, contract_price: deal.contract_price,
  });
  return json({ id: row.id, token: row.token, file });
}

async function files(userId: string): Promise<Response> {
  const { deskId } = await deskOf(userId);
  const rows = await select<FileRow & { deal_id: string; market_open_at: string | null; market_state: string | null }>(`deal_files?user_id=${eq(deskId)}&revoked_at=is.null&select=id,deal_id,token,file,fingerprint,created_at,expires_at,revoked_at,market_open_at,market_state&order=created_at.desc&limit=50`);
  const quotes = rows.length
    ? await select<{ file_id: string; funder_id: string | null; kind: "lender" | "title"; company: string; name: string; email: string; amount: number | null; rate: number | null; points: number | null; months: number | null; fee: number | null; note: string | null; created_at: string }>(
        `deal_file_quotes?file_id=in.(${rows.map((r) => r.id).join(",")})&select=*&order=created_at.desc&limit=500`,
      )
    : [];
  return json({
    openNote: OPEN_TO_LENDERS_NOTE,
    files: rows.map((r) => ({
      id: r.id, dealId: r.deal_id, token: r.token, madeAt: r.created_at, expiresAt: r.expires_at, open: !!r.market_open_at, state: r.market_state,
      address: r.file.sections.find((s) => s.key === "house")?.lines[0]?.text ?? "", ready: r.file.ready, total: r.file.total, missing: r.file.missing,
      // `listed` marks terms from a funder Acq.Desk has checked
      quotes: sortQuotes(quotes.filter((q) => q.file_id === r.id)).map(({ funder_id, ...q }) => ({ ...q, listed: !!funder_id })),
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
    if (action === "quote") return await quote(b, ip, parts);
    if (action === "buyer_join") return gate("buyers") ?? (await buyerJoin(b, ip));
    // the links in a confirmation email keep working whatever is switched on: a buyer can always confirm, change or leave
    if (action === "buyer_confirm") return await buyerConfirm(b);
    if (action === "buyer_box" || action === "buyer_save" || action === "buyer_pause" || action === "buyer_remove") return await buyerManage(action, b);
    if (action === "funder_join") return gate("lenders") ?? (await funderJoin(b, ip));
    if (action === "funder_confirm") return await funderConfirm(b);
    if (action === "funder_inbox") return gate("lenders") ?? (await funderInbox(b, ip));

    const userId = await signedIn(req);
    if (!userId) return json({ error: "Sign in to Acq.Desk first." }, 401);
    if (action === "bid") return await houseBid(userId, b);
    if (action === "house") return await house(userId, b);
    if (action === "file_open") return b.open === true ? (gate("lenders") ?? (await fileOpen(userId, b))) : await fileOpen(userId, b);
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
