// packages/engine/src/plans.ts
var planHasTrial = (plan) => plan !== "custom";
var checkoutPlanProblem = (plan, mode) => {
  const home = mode === "homebuyer";
  if (plan === "custom" || plan === "starter") return "That plan isn't offered.";
  if (plan === "home" && !home) return "The Starter plan is for accounts in Homebuyer mode. Switch your version in the top bar first.";
  if (plan !== "home" && home) return "The Homebuyer version comes with the Starter plan. Switch to Investor or Wholesaler in the top bar for Pro or Ultra.";
  return null;
};

// packages/engine/src/billing.ts
var PRICES = {
  // Dec 24 (Elijah): Starter $50 with a 3-month minimum, Pro $150, Founder $100 for the first 100, Ultra $450.
  founder_monthly: 1e4,
  standard_monthly: 15e3,
  home_monthly: 5e3,
  starter_monthly: 4900,
  desk_pro_monthly: 45e3,
  // Dec 28 (Elijah): yearly is the same rate as monthly, twelve months paid at once. No discount, so never call it a saving.
  founder_annual: 12e4,
  standard_annual: 18e4,
  home_annual: 6e4,
  desk_pro_annual: 54e4,
  custom_annual: 6e5
};
var CHECKOUT_KEYS = ["founder_monthly", "standard_monthly", "desk_pro_monthly", "home_monthly", "founder_annual", "standard_annual", "desk_pro_annual", "home_annual"];
var trialDaysFor = (hadSubscription, days = 7) => hadSubscription ? null : days;
var SEAT_HOLD_MINUTES = 30;
var lookupKey = (tier, interval = "monthly") => `${tier}_${interval}`;
var isFounderKey = (k) => k === "founder_monthly" || k === "founder_annual";
var intervalOf = (k) => k?.endsWith("_annual") ? "annual" : "monthly";
var planKey = (plan, tier, interval) => plan === "desk" ? lookupKey(tier, interval) : `${plan}_${interval}`;
var t = (iso) => iso ? Date.parse(iso) : NaN;
function checkoutGate(gate2, now, onWaitlist2) {
  const n = now.getTime();
  const pub = t(gate2.publicOpenAt);
  const wl = t(gate2.waitlistOpenAt);
  if (!Number.isNaN(pub) && n >= pub) return { open: true, phase: "public" };
  if (!Number.isNaN(wl) && n >= wl) {
    return onWaitlist2 ? { open: true, phase: "waitlist" } : { open: false, reason: "waitlist_only", opensAt: gate2.publicOpenAt ?? null };
  }
  const next = !Number.isNaN(wl) ? gate2.waitlistOpenAt : gate2.publicOpenAt ?? null;
  return { open: false, reason: "not_open", opensAt: next };
}
function earnedHeadStart(joinedAt, gate2) {
  const j = t(joinedAt);
  const wl = t(gate2.waitlistOpenAt);
  if (Number.isNaN(j)) return false;
  return Number.isNaN(wl) ? true : j < wl;
}
var LIVE = /* @__PURE__ */ new Set(["active", "trialing", "past_due"]);
var isLiveStatus = (status2) => !!status2 && LIVE.has(status2);
var HOME_MIN_MONTHS = 3;
function addMonths(from, months) {
  const y = from.getUTCFullYear(), m = from.getUTCMonth() + months;
  const last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  return new Date(Date.UTC(y, m, Math.min(from.getUTCDate(), last), from.getUTCHours(), from.getUTCMinutes(), from.getUTCSeconds()));
}
var homeMinimumEnd = (start) => addMonths(start, HOME_MIN_MONTHS);
var inHomeMinimum = (start, now) => now.getTime() < homeMinimumEnd(start).getTime();
var isUpgradePlan = (p) => p === "desk" || p === "desk_pro";
function upgradeProblem(p, now) {
  if (p.lookupKey !== "home_monthly" && p.lookupKey !== "home_annual" || !isLiveStatus(p.status)) return "There's no Starter plan to move up from.";
  if (p.status === "past_due") return "Update your card in Manage billing first. Your last payment didn't go through.";
  if (p.pausedUntil && Date.parse(p.pausedUntil) > now.getTime()) return "Your plan is paused. Resume it first.";
  return null;
}
function upgradeEstimate(p) {
  if (p.trialing) return 0;
  const whole = p.periodEnd.getTime() - p.periodStart.getTime();
  const left = Math.min(whole, Math.max(0, p.periodEnd.getTime() - p.now.getTime()));
  return whole > 0 ? Math.max(0, Math.round((p.toCents - p.fromCents) * left / whole)) : 0;
}
var UPGRADE_QUOTE_MINUTES = 30;
var quoteFresh = (quotedAt, now) => {
  const s = Math.floor(now.getTime() / 1e3);
  return Number.isInteger(quotedAt) && quotedAt <= s + 5 && s - quotedAt <= UPGRADE_QUOTE_MINUTES * 60;
};
var PAUSE_MAX_MONTHS = 3;
function pauseEnd(now, months) {
  if (!Number.isInteger(months) || months < 1 || months > PAUSE_MAX_MONTHS) return null;
  const y = now.getUTCFullYear(), m = now.getUTCMonth() + months, d = now.getUTCDate();
  const last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  return new Date(Date.UTC(y, m, Math.min(d, last), now.getUTCHours(), now.getUTCMinutes()));
}
function pauseProblem(status2, pausedUntil, now, interval = "monthly") {
  if (pausedUntil && Date.parse(pausedUntil) > now.getTime()) return "Your plan is already paused.";
  if (status2 === "trialing") return "Your free trial can't be paused. Cancel before day 8 if you don't want to continue.";
  if (status2 === "past_due") return "Update your card first; a plan with a failed payment can't be paused.";
  if (status2 !== "active") return "There's no active plan to pause.";
  if (interval === "annual") return "Yearly plans can't be paused: the year is already paid for.";
  return null;
}

// packages/engine/src/access.ts
function signedInUserId(claims) {
  if (!claims) return null;
  if (claims.role !== "authenticated") return null;
  const sub = (claims.sub ?? "").trim();
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(sub)) return null;
  return sub;
}

// supabase/functions/_shared/db.ts
var env = (k) => (typeof Deno !== "undefined" ? Deno.env.get(k) : void 0) ?? "";
var base = () => `${env("SUPABASE_URL")}/rest/v1`;
var headers = (extra = {}) => {
  const key = env("SUPABASE_SERVICE_ROLE_KEY");
  return { apikey: key, Authorization: `Bearer ${key}`, "Content-Type": "application/json", ...extra };
};
async function select(path) {
  const r = await fetch(`${base()}/${path}`, { headers: headers(), signal: AbortSignal.timeout(8e3) });
  if (!r.ok) throw new Error(`db select ${path.split("?")[0]}: ${r.status} ${await r.text()}`);
  return await r.json();
}
async function insert(table, rows, opts = {}) {
  const prefer = [opts.returning === false ? "return=minimal" : "return=representation"];
  if (opts.upsert) prefer.push("resolution=merge-duplicates");
  const q = opts.upsert ? `?on_conflict=${opts.upsert}` : "";
  const r = await fetch(`${base()}/${table}${q}`, { method: "POST", headers: headers({ Prefer: prefer.join(",") }), body: JSON.stringify(rows), signal: AbortSignal.timeout(8e3) });
  if (!r.ok) throw new Error(`db insert ${table}: ${r.status} ${await r.text()}`);
  return opts.returning === false ? [] : await r.json();
}
async function update(table, filter, patch) {
  const r = await fetch(`${base()}/${table}?${filter}`, { method: "PATCH", headers: headers({ Prefer: "return=minimal" }), body: JSON.stringify(patch), signal: AbortSignal.timeout(8e3) });
  if (!r.ok) throw new Error(`db update ${table}: ${r.status} ${await r.text()}`);
}
async function rpc(fn, args) {
  const r = await fetch(`${base()}/rpc/${fn}`, { method: "POST", headers: headers(), body: JSON.stringify(args), signal: AbortSignal.timeout(8e3) });
  if (!r.ok) throw new Error(`db rpc ${fn}: ${r.status} ${await r.text()}`);
  const text = await r.text();
  return text ? JSON.parse(text) : null;
}
var hasAccess = (userId) => rpc("has_agent_access", { uid: userId });
var eq = (v) => `eq.${encodeURIComponent(v)}`;

// supabase/functions/_shared/auth.ts
function userIdFrom(req) {
  const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
  const part = token.split(".")[1];
  if (!part) return null;
  try {
    const json2 = atob(part.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(part.length / 4) * 4, "="));
    return signedInUserId(JSON.parse(json2));
  } catch {
    return null;
  }
}

// supabase/functions/_shared/stripe.ts
var StripeError = class extends Error {
  constructor(status2, message) {
    super(message);
    this.status = status2;
  }
};
function formEncode(obj, prefix = "") {
  const parts = [];
  for (const [k, v] of Object.entries(obj)) {
    if (v === void 0 || v === null) continue;
    const key = prefix ? `${prefix}[${k}]` : k;
    if (Array.isArray(v)) {
      v.forEach((item, i) => {
        if (item !== null && typeof item === "object") parts.push(formEncode(item, `${key}[${i}]`));
        else parts.push(`${encodeURIComponent(`${key}[${i}]`)}=${encodeURIComponent(String(item))}`);
      });
    } else if (typeof v === "object") {
      parts.push(formEncode(v, key));
    } else {
      parts.push(`${encodeURIComponent(key)}=${encodeURIComponent(String(v))}`);
    }
  }
  return parts.filter(Boolean).join("&");
}
async function stripe(method, path, body, idempotencyKey) {
  const key = env("STRIPE_SECRET_KEY");
  if (!key) throw new StripeError(503, "Billing isn't set up yet.");
  const qs = method === "GET" && body ? `?${formEncode(body)}` : "";
  const headers2 = { Authorization: `Bearer ${key}`, "Content-Type": "application/x-www-form-urlencoded" };
  if (idempotencyKey) headers2["Idempotency-Key"] = idempotencyKey;
  const r = await fetch(`https://api.stripe.com/v1/${path}${qs}`, {
    method,
    headers: headers2,
    body: method === "POST" && body ? formEncode(body) : void 0,
    signal: AbortSignal.timeout(15e3)
  });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new StripeError(r.status, data.error?.message ?? `Stripe ${r.status}`);
  return data;
}
var priceCache = null;
async function pricesByLookupKey(keys) {
  if (priceCache && Date.now() - priceCache.at < 5 * 6e4 && keys.every((k) => priceCache.byKey[k])) return priceCache.byKey;
  const res = await stripe("GET", "prices", { lookup_keys: keys, active: "true", limit: 20 });
  const byKey = { ...priceCache?.byKey ?? {} };
  for (const p of res.data) if (p.lookup_key) byKey[p.lookup_key] = p;
  priceCache = { at: Date.now(), byKey };
  return byKey;
}

// supabase/functions/billing/handler.ts
var CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS"
};
var json = (body, status2 = 200) => new Response(JSON.stringify(body), { status: status2, headers: { ...CORS, "Content-Type": "application/json" } });
var site = () => env("SITE_URL") || "https://acqdesk.app";
async function gate() {
  const rows = await select(`app_config?key=in.(billing_waitlist_open_at,billing_public_open_at,billing_enforce_at)&select=key,value`);
  const v = (k) => rows.find((r) => r.key === k)?.value ?? null;
  return { waitlistOpenAt: v("billing_waitlist_open_at"), publicOpenAt: v("billing_public_open_at"), enforceAt: v("billing_enforce_at") ?? void 0 };
}
async function userEmail(userId) {
  const key = env("SUPABASE_SERVICE_ROLE_KEY");
  const r = await fetch(`${env("SUPABASE_URL")}/auth/v1/admin/users/${userId}`, { headers: { apikey: key, Authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(8e3) });
  if (!r.ok) return null;
  const u = await r.json();
  return u.email ?? null;
}
async function account(userId) {
  return (await select(`billing_accounts?user_id=${eq(userId)}&select=user_id,stripe_customer_id,status,is_founder`))[0] ?? null;
}
var ATTR_KEYS = ["utm_source", "utm_medium", "utm_campaign", "utm_term", "utm_content", "gclid", "fbclid", "twclid"];
async function attributionFor(userId) {
  const rows = await select(`profiles?id=${eq(userId)}&select=attribution`).catch(() => []);
  const raw = rows[0]?.attribution ?? {};
  const out = {};
  for (const k of ATTR_KEYS) {
    const v = raw[k];
    if (typeof v === "string" && v.trim()) out[k] = v.trim().slice(0, 480);
  }
  return out;
}
async function customerFor(userId, email) {
  const a = await account(userId);
  if (a?.stripe_customer_id) return a.stripe_customer_id;
  const c = await stripe("POST", "customers", { email: email ?? void 0, metadata: { user_id: userId } }, `customer-${userId}`);
  await insert("billing_accounts", { user_id: userId, stripe_customer_id: c.id, updated_at: (/* @__PURE__ */ new Date()).toISOString() }, { upsert: "user_id", returning: false });
  return c.id;
}
async function lapsedFounder(userId) {
  return (await select(`founder_seats?user_id=${eq(userId)}&status=eq.lapsed&select=seat_no&limit=1`)).length > 0;
}
async function onWaitlist(email, g) {
  if (!email) return false;
  const joined = await rpc("waitlist_joined_at", { p_email: email });
  return earnedHeadStart(joined, g);
}
async function homeTerm(userId) {
  const row = (await select(`subscriptions?user_id=${eq(userId)}&status=in.(active,past_due)&price_lookup_key=eq.home_monthly&select=stripe_subscription_id&order=updated_at.desc&limit=1`))[0];
  if (!row) return null;
  const s = await stripe("GET", `subscriptions/${row.stripe_subscription_id}`);
  const start = new Date((s.trial_end ?? s.start_date) * 1e3);
  return { id: row.stripe_subscription_id, minimumEndsAt: homeMinimumEnd(start).toISOString(), inMinimum: inHomeMinimum(start, /* @__PURE__ */ new Date()), endsAt: s.cancel_at ? new Date(s.cancel_at * 1e3).toISOString() : null };
}
async function cancelHome(userId) {
  const t2 = await homeTerm(userId);
  if (!t2) return json({ error: "There's no Starter plan to cancel." }, 400);
  if (!t2.inMinimum) return json({ error: `Your ${HOME_MIN_MONTHS}-month minimum is done. Cancel in Manage billing.` }, 400);
  await stripe("POST", `subscriptions/${t2.id}`, { cancel_at: Math.floor(Date.parse(t2.minimumEndsAt) / 1e3), proration_behavior: "none" });
  return json({ ok: true, endsAt: t2.minimumEndsAt });
}
async function keepHome(userId) {
  const t2 = await homeTerm(userId);
  if (!t2?.endsAt) return json({ error: "Your plan isn't set to end." }, 400);
  await stripe("POST", `subscriptions/${t2.id}`, { cancel_at: "", proration_behavior: "none" });
  return json({ ok: true });
}
async function status(userId) {
  const [g, a, email, left, comp, agentsOn, home, sub] = await Promise.all([
    gate(),
    account(userId),
    userEmail(userId),
    rpc("founder_seats_left", {}),
    select(`profiles?id=${eq(userId)}&select=comped`),
    // the same check the agents make, so the app never says they're on when they aren't; null when it can't be read
    hasAccess(userId).catch(() => null),
    homeTerm(userId).catch(() => null),
    currentSub(userId).catch(() => null)
  ]);
  const wl = await onWaitlist(email, g);
  return {
    gate: checkoutGate(g, /* @__PURE__ */ new Date(), wl),
    waitlistHeadStart: wl,
    founderSeatsLeft: left,
    prices: PRICES,
    // how the running plan is billed; null with no plan
    interval: sub ? intervalOf(sub.price_lookup_key) : null,
    subscribed: isLiveStatus(a?.status),
    status: a?.status ?? null,
    founder: a?.is_founder ?? false,
    comped: comp[0]?.comped ?? false,
    agentsOn,
    enforceAt: g.enforceAt ?? null,
    home: home && { minimumEndsAt: home.minimumEndsAt, inMinimum: home.inMinimum, endsAt: home.endsAt },
    pausedUntil: a?.status === "paused" ? (await select(`subscriptions?user_id=${eq(userId)}&paused_until=not.is.null&select=paused_until&order=updated_at.desc&limit=1`).catch(() => []))[0]?.paused_until ?? null : null,
    plan: (await select(`profiles?id=${eq(userId)}&select=plan`).catch(() => []))[0]?.plan ?? null
  };
}
async function checkout(userId, interval, plan) {
  const mode = (await select(`profiles?id=${eq(userId)}&select=mode`).catch(() => []))[0]?.mode ?? null;
  const wrong = checkoutPlanProblem(plan, mode);
  if (wrong) return json({ error: wrong }, 400);
  const home = plan === "home";
  const [g, a, email] = await Promise.all([gate(), account(userId), userEmail(userId)]);
  if (isLiveStatus(a?.status)) return json({ error: "You're already subscribed. Manage your plan in Billing.", subscribed: true }, 409);
  if (a?.status === "paused") return json({ error: "Your plan is paused. Resume it instead of starting another.", subscribed: true }, 409);
  const wl = await onWaitlist(email, g);
  const open = checkoutGate(g, /* @__PURE__ */ new Date(), wl);
  if (!open.open) {
    const error = open.reason === "waitlist_only" ? "Founder early access is open to the waitlist right now. Everyone else can subscribe Jan 2. Joined the waitlist with another email? Sign up with that email." : "Subscriptions open January 1, 2027. Join the waitlist to get a 24-hour head start.";
    return json({ error, gate: open }, 403);
  }
  const pro = plan === "desk_pro";
  const seat = pro || home || await lapsedFounder(userId) ? null : await rpc("hold_founder_seat", { p_user: userId, p_minutes: SEAT_HOLD_MINUTES + 5 });
  const tier = seat ? "founder" : "standard";
  const key = planKey(home ? "home" : pro ? "desk_pro" : "desk", tier, interval);
  const hadSubscription = (await select(`subscriptions?user_id=${eq(userId)}&select=stripe_subscription_id&limit=1`)).length > 0;
  const trialDays = planHasTrial(plan) ? trialDaysFor(hadSubscription) : null;
  const prices = await pricesByLookupKey([key]);
  const price = prices[key];
  const releaseHold = () => seat ? update("founder_seats", `seat_no=eq.${seat}&user_id=${eq(userId)}&status=eq.held`, { status: "open", user_id: null, held_until: null, checkout_session_id: null }) : Promise.resolve();
  if (!price) {
    await releaseHold();
    return json({ error: "Billing isn't set up yet." }, 503);
  }
  try {
    const customer = await customerFor(userId, email);
    const attr = await attributionFor(userId);
    const meta = { user_id: userId, tier, seat_no: seat ? String(seat) : "", ...attr };
    if (Object.keys(attr).length) await stripe("POST", `customers/${customer}`, { metadata: meta }).catch(() => null);
    const session = await stripe("POST", "checkout/sessions", {
      mode: "subscription",
      customer,
      client_reference_id: userId,
      line_items: [{ price: price.id, quantity: 1 }],
      success_url: `${site()}/app?billing=success`,
      cancel_url: `${site()}/app?billing=cancel`,
      expires_at: Math.floor(Date.now() / 1e3) + (SEAT_HOLD_MINUTES + 1) * 60,
      metadata: meta,
      // the 7-day free trial: Stripe takes the card now and charges on day 8 unless they cancel
      subscription_data: trialDays ? { metadata: meta, trial_period_days: trialDays } : { metadata: meta },
      payment_method_collection: "always",
      // Managed Payments: Stripe is the merchant of record and handles sales tax. The product needs a
      // digital tax code (txcd_10103001, SaaS for business use). Set STRIPE_MANAGED_PAYMENTS=off to opt out.
      managed_payments: { enabled: env("STRIPE_MANAGED_PAYMENTS") === "off" ? "false" : "true" },
      allow_promotion_codes: "false"
    });
    if (seat) await rpc("attach_founder_session", { p_seat: seat, p_user: userId, p_session: session.id });
    return json({ url: session.url, tier, interval, seat, plan: home ? "home" : pro ? "desk_pro" : "desk", trialDays });
  } catch (e) {
    await releaseHold().catch(() => null);
    throw e;
  }
}
async function portal(userId) {
  const a = await account(userId);
  if (!a?.stripe_customer_id) return json({ error: "You don't have a subscription yet." }, 400);
  const configuration = a.is_founder ? env("STRIPE_PORTAL_FOUNDER") : env("STRIPE_PORTAL_STANDARD");
  if (!configuration) return json({ error: "Billing isn't set up yet." }, 503);
  const home = await homeTerm(userId);
  const flow = home?.inMinimum ? { flow_data: { type: "payment_method_update" } } : {};
  const s = await stripe("POST", "billing_portal/sessions", { customer: a.stripe_customer_id, return_url: `${site()}/app`, configuration, ...flow });
  return json({ url: s.url });
}
async function currentSub(userId) {
  return (await select(`subscriptions?user_id=${eq(userId)}&status=in.(active,trialing,past_due)&select=stripe_subscription_id,status,paused_until,price_lookup_key&order=updated_at.desc&limit=1`))[0] ?? null;
}
async function pause(userId, months) {
  const sub = await currentSub(userId);
  const now = /* @__PURE__ */ new Date();
  const why = pauseProblem(sub?.status, sub?.paused_until, now, intervalOf(sub?.price_lookup_key));
  if (why || !sub) return json({ error: why ?? "There's no active plan to pause." }, 400);
  const home = await homeTerm(userId);
  if (home?.inMinimum) return json({ error: `Starter can be paused after its ${HOME_MIN_MONTHS}-month minimum.` }, 400);
  const until = pauseEnd(now, months);
  if (!until) return json({ error: "Pick 1, 2 or 3 months." }, 400);
  await stripe("POST", `subscriptions/${sub.stripe_subscription_id}`, { pause_collection: { behavior: "void", resumes_at: Math.floor(until.getTime() / 1e3) } });
  await update("subscriptions", `stripe_subscription_id=${eq(sub.stripe_subscription_id)}`, { paused_until: until.toISOString(), updated_at: now.toISOString() });
  await rpc("refresh_billing_status", { p_user: userId });
  return json({ ok: true, pausedUntil: until.toISOString() });
}
async function resume(userId) {
  const sub = await currentSub(userId);
  if (!sub?.paused_until) return json({ error: "Your plan isn't paused." }, 400);
  await stripe("POST", `subscriptions/${sub.stripe_subscription_id}`, { pause_collection: "" });
  await update("subscriptions", `stripe_subscription_id=${eq(sub.stripe_subscription_id)}`, { paused_until: null, updated_at: (/* @__PURE__ */ new Date()).toISOString() });
  await rpc("refresh_billing_status", { p_user: userId });
  return json({ ok: true });
}
async function upgrade(userId, plan, quote) {
  if (!isUpgradePlan(plan)) return json({ error: "Pick Pro or Ultra." }, 400);
  const row = (await select(
    `subscriptions?user_id=${eq(userId)}&status=in.(active,trialing,past_due)&select=stripe_subscription_id,status,price_lookup_key,paused_until&order=updated_at.desc&limit=1`
  ))[0];
  const now = /* @__PURE__ */ new Date();
  const early = upgradeProblem({ lookupKey: row?.price_lookup_key, status: row?.status, pausedUntil: row?.paused_until }, now);
  if (early || !row) return json({ error: early }, 400);
  const sub = await stripe("GET", `subscriptions/${row.stripe_subscription_id}`);
  const item = sub.items.data[0];
  const why = upgradeProblem({ lookupKey: item?.price.lookup_key, status: sub.status }, now);
  if (why) return json({ error: why }, 400);
  const trialing = sub.status === "trialing";
  const confirm = quote !== void 0;
  if (confirm && (!quoteFresh(Number(quote.at), now) || typeof quote.key !== "string")) return json({ error: `That price was shown over ${UPGRADE_QUOTE_MINUTES} minutes ago. Check it again.`, stale: true }, 409);
  const seat = plan === "desk_pro" || await lapsedFounder(userId) ? null : await rpc("hold_founder_seat", { p_user: userId, p_minutes: SEAT_HOLD_MINUTES + 5 });
  const interval = intervalOf(item.price.lookup_key);
  const key = planKey(plan, seat ? "founder" : "standard", interval);
  const hold = `upgrade_${sub.id}`;
  if (seat) await rpc("attach_founder_session", { p_seat: seat, p_user: userId, p_session: hold });
  const release = () => seat ? rpc("release_founder_seat", { p_session: hold }).catch(() => null) : Promise.resolve(null);
  const price = (await pricesByLookupKey([key]))[key];
  if (!price) {
    await release();
    return json({ error: "Billing isn't set up yet." }, 503);
  }
  const items = [{ id: item.id, price: price.id }];
  if (!confirm) {
    const at = Math.floor(now.getTime() / 1e3);
    let dueNow = 0, exact = true;
    if (!trialing) {
      try {
        const inv = await stripe("POST", "invoices/create_preview", { subscription: sub.id, subscription_details: { items, proration_behavior: "always_invoice", proration_date: at } });
        dueNow = inv.amount_due;
      } catch (e) {
        console.error("billing: upgrade preview failed", e instanceof Error ? e.message : String(e));
        exact = false;
        const start = item.current_period_start ?? sub.current_period_start ?? at, end = item.current_period_end ?? sub.current_period_end ?? at;
        dueNow = upgradeEstimate({ fromCents: item.price.unit_amount ?? PRICES[planKey("home", "standard", interval)], toCents: price.unit_amount, periodStart: new Date(start * 1e3), periodEnd: new Date(end * 1e3), now, trialing });
      }
    }
    const next = trialing ? sub.trial_end : item.current_period_end ?? sub.current_period_end;
    return json({ quote: { at, key }, plan, founder: isFounderKey(key), interval, monthly: price.unit_amount, dueNow, exact, trialing, nextChargeAt: next ? new Date(next * 1e3).toISOString() : null });
  }
  if (quote.key !== key) {
    await release();
    return json({ error: "The price changed since you looked. Check it again.", stale: true }, 409);
  }
  const moved = (s) => s.items.data[0]?.price.lookup_key === key;
  let done;
  try {
    done = await stripe(
      "POST",
      `subscriptions/${sub.id}`,
      {
        items,
        proration_behavior: "always_invoice",
        payment_behavior: "error_if_incomplete",
        ...trialing ? {} : { proration_date: Number(quote.at) },
        // a plan they had set to end keeps going: they just chose to stay and move up
        ...sub.cancel_at_period_end ? { cancel_at_period_end: "false" } : sub.cancel_at ? { cancel_at: "" } : {},
        metadata: { tier: seat ? "founder" : "standard", seat_no: seat ? String(seat) : "", upgraded_from: "home" }
      },
      `upgrade-${sub.id}-${key}-${Number(quote.at)}`
    );
  } catch (e) {
    const after = await stripe("GET", `subscriptions/${sub.id}`).catch(() => null);
    if (!after) {
      console.error("billing: upgrade outcome unknown", sub.id);
      return json({ error: "Stripe didn't answer. Check this page in a minute before trying again; your plan shows here if it went through." }, 503);
    }
    if (!moved(after)) {
      await release();
      if (e instanceof StripeError && e.status === 402) return json({ error: "Your card was declined, so nothing changed. Update it in Manage billing and try again." }, 402);
      throw e;
    }
    done = after;
  }
  try {
    if (seat) await rpc("take_founder_seat", { p_session: hold, p_subscription: sub.id });
    await update("subscriptions", `stripe_subscription_id=${eq(sub.id)}`, { status: done.status, price_lookup_key: key, is_founder: !!seat, founder_seat_no: seat, cancel_at_period_end: false, updated_at: (/* @__PURE__ */ new Date()).toISOString() });
    await rpc("refresh_billing_status", { p_user: userId });
    await update("profiles", `id=${eq(userId)}`, { plan });
  } catch (e) {
    console.error("billing: upgraded at Stripe, saving here is left to the webhook", sub.id, e instanceof Error ? e.message : String(e));
  }
  return json({ ok: true, plan, founder: !!seat });
}
async function cronOk(req) {
  const k = req.headers.get("x-cron-key") ?? "";
  if (k.length < 16) return false;
  const row = (await select(`app_config?key=eq.cron_token&select=value`))[0];
  return !!row && row.value === k;
}
function keyKind(k) {
  if (!k) return "missing";
  const m = /^(sk|rk)_(test|live)_/.exec(k);
  return m ? `${m[1] === "rk" ? "restricted" : "secret"} ${m[2]}` : "not a Stripe key";
}
async function attempt(fn) {
  try {
    return { ok: true, detail: await fn() };
  } catch (e) {
    return { ok: false, detail: e instanceof StripeError ? `Stripe ${e.status}: ${e.message}` : String(e instanceof Error ? e.message : e) };
  }
}
async function health() {
  const key = env("STRIPE_SECRET_KEY");
  const hook = env("STRIPE_WEBHOOK_SECRET");
  const pf = env("STRIPE_PORTAL_FOUNDER");
  const ps = env("STRIPE_PORTAL_STANDARD");
  const secrets = {
    STRIPE_SECRET_KEY: keyKind(key),
    STRIPE_WEBHOOK_SECRET: !hook ? "missing" : hook.startsWith("whsec_") ? "set" : "set, but doesn't start with whsec_",
    STRIPE_PORTAL_FOUNDER: !pf ? "missing" : pf.startsWith("bpc_") ? `set (${pf})` : "set, but not a bpc_ id",
    STRIPE_PORTAL_STANDARD: !ps ? "missing" : ps.startsWith("bpc_") ? `set (${ps})` : "set, but not a bpc_ id",
    STRIPE_MANAGED_PAYMENTS: env("STRIPE_MANAGED_PAYMENTS") === "off" ? "off" : "on"
  };
  if (!key) return { ready: false, secrets, stripe: null };
  const required = [...CHECKOUT_KEYS];
  const keys = [...required, "starter_monthly", "custom_annual"];
  const prices = await attempt(async () => {
    const res = await stripe("GET", "prices", { lookup_keys: keys, active: "true", limit: 20 });
    const found = keys.map((k) => {
      const p = res.data.find((x) => x.lookup_key === k);
      return p ? `${k} $${p.unit_amount / 100}${p.livemode ? " (live)" : " (test)"}` : `${k} MISSING`;
    });
    if (found.some((f) => required.some((k) => f === `${k} MISSING`))) throw new Error(found.join(", "));
    return found.join(", ");
  });
  const portal2 = (id) => attempt(async () => {
    if (!id) throw new Error("secret missing");
    const c = await stripe("GET", `billing_portal/configurations/${id}`);
    if (!c.active) throw new Error(`${c.name ?? id} is turned off in Stripe`);
    return `${c.name ?? id}${c.livemode ? " (live)" : " (test)"}`;
  });
  const [portalFounder, portalStandard] = await Promise.all([portal2(pf), portal2(ps)]);
  const ready = prices.ok && portalFounder.ok && portalStandard.ok && secrets.STRIPE_WEBHOOK_SECRET === "set";
  return { ready, secrets, stripe: { prices, portalFounder, portalStandard } };
}
async function handle(req) {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  let b = {};
  try {
    b = await req.json();
  } catch {
    return json({ error: "Send JSON." }, 400);
  }
  if (b.action === "health") {
    if (!await cronOk(req)) return json({ error: "Not allowed." }, 403);
    return json(await health());
  }
  const userId = userIdFrom(req);
  if (!userId) return json({ error: "Sign in again to manage billing." }, 401);
  try {
    if (b.action === "status") return json(await status(userId));
    if (b.action === "checkout") return await checkout(userId, b.interval === "annual" ? "annual" : "monthly", b.plan);
    if (b.action === "portal") return await portal(userId);
    if (b.action === "pause") return await pause(userId, Number(b.months));
    if (b.action === "resume") return await resume(userId);
    if (b.action === "cancel_home") return await cancelHome(userId);
    if (b.action === "keep_home") return await keepHome(userId);
    if (b.action === "upgrade") return await upgrade(userId, b.plan, b.quote && typeof b.quote === "object" ? b.quote : void 0);
    return json({ error: "Unknown action." }, 400);
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    console.error("billing failed", b.action, msg);
    if (e instanceof StripeError && e.status === 503) return json({ error: msg }, 503);
    return json({ error: "Billing hit a snag. Try again in a minute." }, 500);
  }
}

// supabase/functions/billing/entry.ts
globalThis.Deno.serve(handle);
