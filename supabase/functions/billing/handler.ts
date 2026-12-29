// Billing: what plan you're on, start a Stripe Checkout, or open the Stripe billing portal.
// Signed-in users only (the gateway verifies the JWT). Rules live in packages/engine/src/billing.ts;
// the plan is in the project doc "Payments Rollout".
//   {"action":"status"}                          -> gate, seats left, prices, your billing state
//   {"action":"checkout","interval":"monthly"|"annual"} -> { url } of a Stripe Checkout page (Founder while seats last)
//   {"action":"portal"}                          -> { url } of the Stripe billing portal
//   {"action":"pause","months":1-3}               -> pause instead of cancel (monthly plans): billing and agents stop, price and seat kept
//   {"action":"resume"}                           -> end a pause now
//   {"action":"cancel_home"}                      -> Homebuyer in its 3-month minimum: end the plan when the minimum is met
//   {"action":"keep_home"}                        -> undo that
//   {"action":"upgrade","plan":"desk"|"desk_pro"} -> Homebuyer moving up: what it costs today and each month. Changes nothing.
//   {"action":"upgrade",...,"quote":{at,key}}     -> do it at that quote: the same subscription changes price, never a second one
//   {"action":"health"} + x-cron-key header      -> which secrets are set, key mode, prices and portals found (no values)
import { UPGRADE_QUOTE_MINUTES, isFounderKey, isUpgradePlan, intervalOf, planKey, quoteFresh, upgradeEstimate, upgradeProblem, HOME_MIN_MONTHS, CHECKOUT_KEYS, PRICES, SEAT_HOLD_MINUTES, homeMinimumEnd, inHomeMinimum, checkoutGate, pauseEnd, pauseProblem, earnedHeadStart, isLiveStatus, trialDaysFor, type Gate, type Interval, type Tier } from "../../../packages/engine/src/billing";
import { checkoutPlanProblem, planHasTrial } from "../../../packages/engine/src/plans";
import { userIdFrom } from "../_shared/auth";
import { env, eq, hasAccess, insert, rpc, select, update } from "../_shared/db";
import { StripeError, pricesByLookupKey, stripe } from "../_shared/stripe";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });
const site = () => env("SITE_URL") || "https://acqdesk.app";

type Account = { user_id: string; stripe_customer_id: string | null; status: string | null; is_founder: boolean };

async function gate(): Promise<Gate & { enforceAt?: string }> {
  const rows = await select<{ key: string; value: string }>(`app_config?key=in.(billing_waitlist_open_at,billing_public_open_at,billing_enforce_at)&select=key,value`);
  const v = (k: string) => rows.find((r) => r.key === k)?.value ?? null;
  return { waitlistOpenAt: v("billing_waitlist_open_at"), publicOpenAt: v("billing_public_open_at"), enforceAt: v("billing_enforce_at") ?? undefined };
}

async function userEmail(userId: string): Promise<string | null> {
  const key = env("SUPABASE_SERVICE_ROLE_KEY");
  const r = await fetch(`${env("SUPABASE_URL")}/auth/v1/admin/users/${userId}`, { headers: { apikey: key, Authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(8000) });
  if (!r.ok) return null;
  const u = (await r.json()) as { email?: string };
  return u.email ?? null;
}

async function account(userId: string): Promise<Account | null> {
  return (await select<Account>(`billing_accounts?user_id=${eq(userId)}&select=user_id,stripe_customer_id,status,is_founder`))[0] ?? null;
}

const ATTR_KEYS = ["utm_source", "utm_medium", "utm_campaign", "utm_term", "utm_content", "gclid", "fbclid", "twclid"];

async function attributionFor(userId: string): Promise<Record<string, string>> {
  const rows = await select<{ attribution: Record<string, unknown> | null }>(`profiles?id=${eq(userId)}&select=attribution`).catch(() => []);
  const raw = rows[0]?.attribution ?? {};
  const out: Record<string, string> = {};
  for (const k of ATTR_KEYS) {
    const v = raw[k];
    if (typeof v === "string" && v.trim()) out[k] = v.trim().slice(0, 480);
  }
  return out;
}

async function customerFor(userId: string, email: string | null): Promise<string> {
  const a = await account(userId);
  if (a?.stripe_customer_id) return a.stripe_customer_id;
  const c = await stripe<{ id: string }>("POST", "customers", { email: email ?? undefined, metadata: { user_id: userId } }, `customer-${userId}`);
  await insert("billing_accounts", { user_id: userId, stripe_customer_id: c.id, updated_at: new Date().toISOString() }, { upsert: "user_id", returning: false });
  return c.id;
}

/** Has this account ever let a Founder seat lapse? Then the Founder price is gone for good. */
async function lapsedFounder(userId: string): Promise<boolean> {
  return (await select<{ seat_no: number }>(`founder_seats?user_id=${eq(userId)}&status=eq.lapsed&select=seat_no&limit=1`)).length > 0;
}

async function onWaitlist(email: string | null, g: Gate): Promise<boolean> {
  if (!email) return false;
  const joined = await rpc<string | null>("waitlist_joined_at", { p_email: email });
  return earnedHeadStart(joined, g);
}

type HomeTerm = { id: string; minimumEndsAt: string; inMinimum: boolean; endsAt: string | null };
/** The live monthly Homebuyer subscription's minimum (a yearly one has none), counted from the first charge (the trial's end, or the start when there was no trial). Null during the trial, when canceling is free, and when there isn't one. */
async function homeTerm(userId: string): Promise<HomeTerm | null> {
  const row = (await select<{ stripe_subscription_id: string }>(`subscriptions?user_id=${eq(userId)}&status=in.(active,past_due)&price_lookup_key=eq.home_monthly&select=stripe_subscription_id&order=updated_at.desc&limit=1`))[0];
  if (!row) return null;
  const s = await stripe<{ start_date: number; trial_end: number | null; cancel_at: number | null }>("GET", `subscriptions/${row.stripe_subscription_id}`);
  const start = new Date((s.trial_end ?? s.start_date) * 1000);
  return { id: row.stripe_subscription_id, minimumEndsAt: homeMinimumEnd(start).toISOString(), inMinimum: inHomeMinimum(start, new Date()), endsAt: s.cancel_at ? new Date(s.cancel_at * 1000).toISOString() : null };
}

/** Cancel inside the minimum: the plan ends when the minimum is met, with no proration and no charge after it. */
async function cancelHome(userId: string) {
  const t = await homeTerm(userId);
  if (!t) return json({ error: "There's no Starter plan to cancel." }, 400);
  if (!t.inMinimum) return json({ error: `Your ${HOME_MIN_MONTHS}-month minimum is done. Cancel in Manage billing.` }, 400);
  await stripe("POST", `subscriptions/${t.id}`, { cancel_at: Math.floor(Date.parse(t.minimumEndsAt) / 1000), proration_behavior: "none" });
  return json({ ok: true, endsAt: t.minimumEndsAt });
}

async function keepHome(userId: string) {
  const t = await homeTerm(userId);
  if (!t?.endsAt) return json({ error: "Your plan isn't set to end." }, 400);
  await stripe("POST", `subscriptions/${t.id}`, { cancel_at: "", proration_behavior: "none" });
  return json({ ok: true });
}

async function status(userId: string) {
  const [g, a, email, left, comp, agentsOn, home, sub] = await Promise.all([
    gate(),
    account(userId),
    userEmail(userId),
    rpc<number>("founder_seats_left", {}),
    select<{ comped: boolean }>(`profiles?id=${eq(userId)}&select=comped`),
    // the same check the agents make, so the app never says they're on when they aren't; null when it can't be read
    hasAccess(userId).catch(() => null),
    homeTerm(userId).catch(() => null),
    currentSub(userId).catch(() => null),
  ]);
  const wl = await onWaitlist(email, g);
  return {
    gate: checkoutGate(g, new Date(), wl),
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
    pausedUntil: a?.status === "paused" ? ((await select<{ paused_until: string | null }>(`subscriptions?user_id=${eq(userId)}&paused_until=not.is.null&select=paused_until&order=updated_at.desc&limit=1`).catch(() => []))[0]?.paused_until ?? null) : null,
    plan: (await select<{ plan: string }>(`profiles?id=${eq(userId)}&select=plan`).catch(() => []))[0]?.plan ?? null,
  };
}

async function checkout(userId: string, interval: Interval, plan: string | undefined) {
  // Desk (Founder or standard), Desk Pro and Homebuyer, monthly or yearly, each with a 7-day free trial (card at
  // checkout, one trial per account). Custom is off the page; the $49 Starter waits.
  // Homebuyer ($50, Elijah Dec 22) is sold only to accounts in homebuyer mode, and they are sold nothing else.
  const mode = (await select<{ mode: string | null }>(`profiles?id=${eq(userId)}&select=mode`).catch(() => []))[0]?.mode ?? null;
  const wrong = checkoutPlanProblem(plan, mode);
  if (wrong) return json({ error: wrong }, 400);
  const home = plan === "home";
  const [g, a, email] = await Promise.all([gate(), account(userId), userEmail(userId)]);
  if (isLiveStatus(a?.status)) return json({ error: "You're already subscribed. Manage your plan in Billing.", subscribed: true }, 409);
  // a paused subscription picks up again on its own, so a second one would bill twice
  if (a?.status === "paused") return json({ error: "Your plan is paused. Resume it instead of starting another.", subscribed: true }, 409);
  const wl = await onWaitlist(email, g);
  const open = checkoutGate(g, new Date(), wl);
  if (!open.open) {
    const error =
      open.reason === "waitlist_only"
        ? "Founder early access is open to the waitlist right now. Everyone else can subscribe Jan 2. Joined the waitlist with another email? Sign up with that email."
        : "Subscriptions open January 1, 2027. Join the waitlist to get a 24-hour head start.";
    return json({ error, gate: open }, 403);
  }

  // Desk Pro is its own price (no Founder seat). Desk keeps the Founder seat when one is free, otherwise the standard price.
  const pro = plan === "desk_pro";
  const seat = pro || home || (await lapsedFounder(userId)) ? null : await rpc<number | null>("hold_founder_seat", { p_user: userId, p_minutes: SEAT_HOLD_MINUTES + 5 });
  const tier: Tier = seat ? "founder" : "standard";
  const key = planKey(home ? "home" : pro ? "desk_pro" : "desk", tier, interval);
  const hadSubscription = (await select<{ stripe_subscription_id: string }>(`subscriptions?user_id=${eq(userId)}&select=stripe_subscription_id&limit=1`)).length > 0;
  const trialDays = planHasTrial(plan) ? trialDaysFor(hadSubscription) : null;
  const prices = await pricesByLookupKey([key]);
  const price = prices[key];
  const releaseHold = () => (seat ? update("founder_seats", `seat_no=eq.${seat}&user_id=${eq(userId)}&status=eq.held`, { status: "open", user_id: null, held_until: null, checkout_session_id: null }) : Promise.resolve());
  if (!price) {
    await releaseHold();
    return json({ error: "Billing isn't set up yet." }, 503);
  }
  try {
    const customer = await customerFor(userId, email);
    const attr = await attributionFor(userId);
    const meta = { user_id: userId, tier, seat_no: seat ? String(seat) : "", ...attr };
    if (Object.keys(attr).length) await stripe("POST", `customers/${customer}`, { metadata: meta }).catch(() => null);
    const session = await stripe<{ id: string; url: string }>("POST", "checkout/sessions", {
      mode: "subscription",
      customer,
      client_reference_id: userId,
      line_items: [{ price: price.id, quantity: 1 }],
      success_url: `${site()}/app?billing=success`,
      cancel_url: `${site()}/app?billing=cancel`,
      expires_at: Math.floor(Date.now() / 1000) + (SEAT_HOLD_MINUTES + 1) * 60,
      metadata: meta,
      // the 7-day free trial: Stripe takes the card now and charges on day 8 unless they cancel
      subscription_data: trialDays ? { metadata: meta, trial_period_days: trialDays } : { metadata: meta },
      payment_method_collection: "always",
      // Managed Payments: Stripe is the merchant of record and handles sales tax. The product needs a
      // digital tax code (txcd_10103001, SaaS for business use). Set STRIPE_MANAGED_PAYMENTS=off to opt out.
      managed_payments: { enabled: env("STRIPE_MANAGED_PAYMENTS") === "off" ? "false" : "true" },
      allow_promotion_codes: "false",
    });
    if (seat) await rpc("attach_founder_session", { p_seat: seat, p_user: userId, p_session: session.id });
    return json({ url: session.url, tier, interval, seat, plan: home ? "home" : pro ? "desk_pro" : "desk", trialDays });
  } catch (e) {
    await releaseHold().catch(() => null);
    throw e;
  }
}

async function portal(userId: string) {
  const a = await account(userId);
  if (!a?.stripe_customer_id) return json({ error: "You don't have a subscription yet." }, 400);
  // Founder and Standard members get separate portal setups, so nobody can switch tiers in the portal.
  // Never fall back to Stripe's default portal setup: it could offer the other tier's prices.
  const configuration = a.is_founder ? env("STRIPE_PORTAL_FOUNDER") : env("STRIPE_PORTAL_STANDARD");
  if (!configuration) return json({ error: "Billing isn't set up yet." }, 503);
  // Inside Homebuyer's 3-month minimum the portal opens on the card only: its cancel button would end the plan a month at a time.
  // Canceling then is `cancel_home`, a button on the same screen.
  const home = await homeTerm(userId);
  const flow = home?.inMinimum ? { flow_data: { type: "payment_method_update" } } : {};
  const s = await stripe<{ url: string }>("POST", "billing_portal/sessions", { customer: a.stripe_customer_id, return_url: `${site()}/app`, configuration, ...flow });
  return json({ url: s.url });
}

type SubRow = { stripe_subscription_id: string; status: string; paused_until: string | null; price_lookup_key: string | null };
async function currentSub(userId: string): Promise<SubRow | null> {
  return (await select<SubRow>(`subscriptions?user_id=${eq(userId)}&status=in.(active,trialing,past_due)&select=stripe_subscription_id,status,paused_until,price_lookup_key&order=updated_at.desc&limit=1`))[0] ?? null;
}

/** Pause instead of cancel (approved Dec 5): Stripe stops collecting until the date; the subscription, price and seat stay. */
async function pause(userId: string, months: number) {
  const sub = await currentSub(userId);
  const now = new Date();
  const why = pauseProblem(sub?.status, sub?.paused_until, now, intervalOf(sub?.price_lookup_key));
  if (why || !sub) return json({ error: why ?? "There's no active plan to pause." }, 400);
  const home = await homeTerm(userId);
  if (home?.inMinimum) return json({ error: `Starter can be paused after its ${HOME_MIN_MONTHS}-month minimum.` }, 400);
  const until = pauseEnd(now, months);
  if (!until) return json({ error: "Pick 1, 2 or 3 months." }, 400);
  await stripe("POST", `subscriptions/${sub.stripe_subscription_id}`, { pause_collection: { behavior: "void", resumes_at: Math.floor(until.getTime() / 1000) } });
  // the webhook records it too; this makes the agents stop now rather than on the webhook's arrival
  await update("subscriptions", `stripe_subscription_id=${eq(sub.stripe_subscription_id)}`, { paused_until: until.toISOString(), updated_at: now.toISOString() });
  await rpc("refresh_billing_status", { p_user: userId });
  return json({ ok: true, pausedUntil: until.toISOString() });
}

async function resume(userId: string) {
  const sub = await currentSub(userId);
  if (!sub?.paused_until) return json({ error: "Your plan isn't paused." }, 400);
  await stripe("POST", `subscriptions/${sub.stripe_subscription_id}`, { pause_collection: "" });
  await update("subscriptions", `stripe_subscription_id=${eq(sub.stripe_subscription_id)}`, { paused_until: null, updated_at: new Date().toISOString() });
  await rpc("refresh_billing_status", { p_user: userId });
  return json({ ok: true });
}

type LiveSub = {
  id: string;
  status: string;
  trial_end: number | null;
  cancel_at: number | null;
  cancel_at_period_end: boolean;
  current_period_start?: number;
  current_period_end?: number;
  metadata: Record<string, string>;
  items: { data: { id: string; price: { lookup_key: string | null; unit_amount: number | null }; current_period_start?: number; current_period_end?: number }[] };
};
type UpgradeQuote = { at?: unknown; key?: unknown };

/**
 * A Homebuyer moves up to Pro or Ultra (Elijah, Dec 23). Two steps: without a quote it only says what it
 * costs; with that quote it changes the price on the subscription they already have. There is never a second
 * subscription, so nobody is billed twice. A yearly plan stays yearly. Stripe charges the difference for the rest of the month (or year) now, and if the
 * card is declined nothing changes (`error_if_incomplete`). A free trial keeps its days. Founder works as at checkout.
 */
async function upgrade(userId: string, plan: unknown, quote: UpgradeQuote | undefined) {
  if (!isUpgradePlan(plan)) return json({ error: "Pick Pro or Ultra." }, 400);
  const row = (await select<{ stripe_subscription_id: string; status: string; price_lookup_key: string | null; paused_until: string | null }>(
    `subscriptions?user_id=${eq(userId)}&status=in.(active,trialing,past_due)&select=stripe_subscription_id,status,price_lookup_key,paused_until&order=updated_at.desc&limit=1`,
  ))[0];
  const now = new Date();
  const early = upgradeProblem({ lookupKey: row?.price_lookup_key, status: row?.status, pausedUntil: row?.paused_until }, now);
  if (early || !row) return json({ error: early }, 400);
  // Stripe is the truth: our copy can be a moment behind
  const sub = await stripe<LiveSub>("GET", `subscriptions/${row.stripe_subscription_id}`);
  const item = sub.items.data[0];
  const why = upgradeProblem({ lookupKey: item?.price.lookup_key, status: sub.status }, now);
  if (why) return json({ error: why }, 400);

  const trialing = sub.status === "trialing";
  const confirm = quote !== undefined;
  if (confirm && (!quoteFresh(Number(quote.at), now) || typeof quote.key !== "string")) return json({ error: `That price was shown over ${UPGRADE_QUOTE_MINUTES} minutes ago. Check it again.`, stale: true }, 409);

  // the same Founder rule as checkout: the first 100 Pro subscribers, never someone who let a seat lapse
  const seat = plan === "desk_pro" || (await lapsedFounder(userId)) ? null : await rpc<number | null>("hold_founder_seat", { p_user: userId, p_minutes: SEAT_HOLD_MINUTES + 5 });
  const interval = intervalOf(item.price.lookup_key);
  const key = planKey(plan, seat ? "founder" : "standard", interval);
  const hold = `upgrade_${sub.id}`;
  if (seat) await rpc("attach_founder_session", { p_seat: seat, p_user: userId, p_session: hold });
  const release = () => (seat ? rpc("release_founder_seat", { p_session: hold }).catch(() => null) : Promise.resolve(null));
  const price = (await pricesByLookupKey([key]))[key];
  if (!price) {
    await release();
    return json({ error: "Billing isn't set up yet." }, 503);
  }
  const items = [{ id: item.id, price: price.id }];

  if (!confirm) {
    const at = Math.floor(now.getTime() / 1000);
    let dueNow = 0, exact = true;
    if (!trialing) {
      try {
        const inv = await stripe<{ amount_due: number }>("POST", "invoices/create_preview", { subscription: sub.id, subscription_details: { items, proration_behavior: "always_invoice", proration_date: at } });
        dueNow = inv.amount_due;
      } catch (e) {
        // the restricted key may not be allowed to preview: say what we can work out, before tax, and call it that
        console.error("billing: upgrade preview failed", e instanceof Error ? e.message : String(e));
        exact = false;
        const start = item.current_period_start ?? sub.current_period_start ?? at, end = item.current_period_end ?? sub.current_period_end ?? at;
        dueNow = upgradeEstimate({ fromCents: item.price.unit_amount ?? PRICES[planKey("home", "standard", interval)], toCents: price.unit_amount, periodStart: new Date(start * 1000), periodEnd: new Date(end * 1000), now, trialing });
      }
    }
    const next = trialing ? sub.trial_end : item.current_period_end ?? sub.current_period_end;
    return json({ quote: { at, key }, plan, founder: isFounderKey(key), interval, monthly: price.unit_amount, dueNow, exact, trialing, nextChargeAt: next ? new Date(next * 1000).toISOString() : null });
  }

  if (quote.key !== key) {
    // a Founder seat came or went since the price was shown
    await release();
    return json({ error: "The price changed since you looked. Check it again.", stale: true }, 409);
  }
  const moved = (s: LiveSub) => s.items.data[0]?.price.lookup_key === key;
  let done: LiveSub;
  try {
    done = await stripe<LiveSub>(
      "POST",
      `subscriptions/${sub.id}`,
      {
        items,
        proration_behavior: "always_invoice",
        payment_behavior: "error_if_incomplete",
        ...(trialing ? {} : { proration_date: Number(quote.at) }),
        // a plan they had set to end keeps going: they just chose to stay and move up
        ...(sub.cancel_at_period_end ? { cancel_at_period_end: "false" } : sub.cancel_at ? { cancel_at: "" } : {}),
        metadata: { tier: seat ? "founder" : "standard", seat_no: seat ? String(seat) : "", upgraded_from: "home" },
      },
      `upgrade-${sub.id}-${key}-${Number(quote.at)}`,
    );
  } catch (e) {
    // no answer isn't a no: look before telling them it failed
    const after = await stripe<LiveSub>("GET", `subscriptions/${sub.id}`).catch(() => null);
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
  // The webhook does all of this too; doing it now means the new version opens right away. Money has moved, so never fail here.
  try {
    if (seat) await rpc("take_founder_seat", { p_session: hold, p_subscription: sub.id });
    await update("subscriptions", `stripe_subscription_id=${eq(sub.id)}`, { status: done.status, price_lookup_key: key, is_founder: !!seat, founder_seat_no: seat, cancel_at_period_end: false, updated_at: new Date().toISOString() });
    await rpc("refresh_billing_status", { p_user: userId });
    await update("profiles", `id=${eq(userId)}`, { plan });
  } catch (e) {
    console.error("billing: upgraded at Stripe, saving here is left to the webhook", sub.id, e instanceof Error ? e.message : String(e));
  }
  return json({ ok: true, plan, founder: !!seat });
}

/** True when the request carries the server-only cron key (app_config.cron_token), as pg_cron jobs do. */
async function cronOk(req: Request): Promise<boolean> {
  const k = req.headers.get("x-cron-key") ?? "";
  if (k.length < 16) return false;
  const row = (await select<{ value: string }>(`app_config?key=eq.cron_token&select=value`))[0];
  return !!row && row.value === k;
}

/** What kind of Stripe key this is, without ever returning the key itself. */
function keyKind(k: string): string {
  if (!k) return "missing";
  const m = /^(sk|rk)_(test|live)_/.exec(k);
  return m ? `${m[1] === "rk" ? "restricted" : "secret"} ${m[2]}` : "not a Stripe key";
}

type Check = { ok: boolean; detail: string };
async function attempt(fn: () => Promise<string>): Promise<Check> {
  try {
    return { ok: true, detail: await fn() };
  } catch (e) {
    return { ok: false, detail: e instanceof StripeError ? `Stripe ${e.status}: ${e.message}` : String(e instanceof Error ? e.message : e) };
  }
}

/**
 * Billing health, for the server only (x-cron-key). Says which secrets are set and whether Stripe accepts
 * the key, finds the checkout prices, monthly and yearly (and the custom annual price) and both portal setups. Never returns a secret's value.
 */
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
    STRIPE_MANAGED_PAYMENTS: env("STRIPE_MANAGED_PAYMENTS") === "off" ? "off" : "on",
  };
  if (!key) return { ready: false, secrets, stripe: null };
  const required: string[] = [...CHECKOUT_KEYS];
  const keys = [...required, "starter_monthly", "custom_annual"];
  const prices = await attempt(async () => {
    const res = await stripe<{ data: { lookup_key: string | null; unit_amount: number; livemode: boolean }[] }>("GET", "prices", { lookup_keys: keys, active: "true", limit: 20 });
    const found = keys.map((k) => {
      const p = res.data.find((x) => x.lookup_key === k);
      return p ? `${k} $${p.unit_amount / 100}${p.livemode ? " (live)" : " (test)"}` : `${k} MISSING`;
    });
    // Later prices are reported when missing. Ready means every price Checkout can sell is there.
    if (found.some((f) => required.some((k) => f === `${k} MISSING`))) throw new Error(found.join(", "));
    return found.join(", ");
  });
  const portal = (id: string) =>
    attempt(async () => {
      if (!id) throw new Error("secret missing");
      const c = await stripe<{ active: boolean; livemode: boolean; name: string | null }>("GET", `billing_portal/configurations/${id}`);
      if (!c.active) throw new Error(`${c.name ?? id} is turned off in Stripe`);
      return `${c.name ?? id}${c.livemode ? " (live)" : " (test)"}`;
    });
  const [portalFounder, portalStandard] = await Promise.all([portal(pf), portal(ps)]);
  const ready = prices.ok && portalFounder.ok && portalStandard.ok && secrets.STRIPE_WEBHOOK_SECRET === "set";
  return { ready, secrets, stripe: { prices, portalFounder, portalStandard } };
}

export async function handle(req: Request): Promise<Response> {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  let b: { action?: string; interval?: string; plan?: string; months?: number; quote?: UpgradeQuote } = {};
  try {
    b = await req.json();
  } catch {
    return json({ error: "Send JSON." }, 400);
  }
  if (b.action === "health") {
    if (!(await cronOk(req))) return json({ error: "Not allowed." }, 403);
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
    if (b.action === "upgrade") return await upgrade(userId, b.plan, b.quote && typeof b.quote === "object" ? b.quote : undefined);
    return json({ error: "Unknown action." }, 400);
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    console.error("billing failed", b.action, msg);
    if (e instanceof StripeError && e.status === 503) return json({ error: msg }, 503);
    return json({ error: "Billing hit a snag. Try again in a minute." }, 500);
  }
}
