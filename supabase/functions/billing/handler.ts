// Billing: what plan you're on, start a Stripe Checkout, or open the Stripe billing portal.
// Signed-in users only (the gateway verifies the JWT). Rules live in packages/engine/src/billing.ts;
// the plan is in the project doc "Payments Rollout".
//   {"action":"status"}                          -> gate, seats left, prices, your billing state
//   {"action":"checkout","interval":"monthly"}   -> { url } of a Stripe Checkout page (Founder while seats last)
//   {"action":"portal"}                          -> { url } of the Stripe billing portal
import { PRICES, SEAT_HOLD_MINUTES, checkoutGate, earnedHeadStart, isLiveStatus, lookupKey, type Gate, type Interval, type Tier } from "../../../packages/engine/src/billing";
import { userIdFrom } from "../_shared/auth";
import { env, eq, insert, rpc, select, update } from "../_shared/db";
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

async function status(userId: string) {
  const [g, a, email, left, comp] = await Promise.all([
    gate(),
    account(userId),
    userEmail(userId),
    rpc<number>("founder_seats_left", {}),
    select<{ comped: boolean }>(`profiles?id=${eq(userId)}&select=comped`),
  ]);
  const wl = await onWaitlist(email, g);
  return {
    gate: checkoutGate(g, new Date(), wl),
    waitlistHeadStart: wl,
    founderSeatsLeft: left,
    prices: PRICES,
    subscribed: isLiveStatus(a?.status),
    status: a?.status ?? null,
    founder: a?.is_founder ?? false,
    comped: comp[0]?.comped ?? false,
  };
}

async function checkout(userId: string, interval: Interval) {
  const [g, a, email] = await Promise.all([gate(), account(userId), userEmail(userId)]);
  if (isLiveStatus(a?.status)) return json({ error: "You're already subscribed. Manage your plan in Billing.", subscribed: true }, 409);
  const wl = await onWaitlist(email, g);
  const open = checkoutGate(g, new Date(), wl);
  if (!open.open) {
    const error =
      open.reason === "waitlist_only"
        ? "Founder early access is open to the waitlist right now. Everyone else can subscribe Jan 2. Joined the waitlist with another email? Sign up with that email."
        : "Subscriptions open January 1, 2027. Join the waitlist to get a 24-hour head start.";
    return json({ error, gate: open }, 403);
  }

  // Founder while seats last (and only if this account never let a Founder seat lapse).
  const seat = (await lapsedFounder(userId)) ? null : await rpc<number | null>("hold_founder_seat", { p_user: userId, p_minutes: SEAT_HOLD_MINUTES + 5 });
  const tier: Tier = seat ? "founder" : "standard";
  const key = lookupKey(tier, interval);
  const prices = await pricesByLookupKey([key]);
  const price = prices[key];
  const releaseHold = () => (seat ? update("founder_seats", `seat_no=eq.${seat}&user_id=${eq(userId)}&status=eq.held`, { status: "open", user_id: null, held_until: null, checkout_session_id: null }) : Promise.resolve());
  if (!price) {
    await releaseHold();
    return json({ error: "Billing isn't set up yet." }, 503);
  }
  try {
    const customer = await customerFor(userId, email);
    const meta = { user_id: userId, tier, seat_no: seat ? String(seat) : "" };
    const session = await stripe<{ id: string; url: string }>("POST", "checkout/sessions", {
      mode: "subscription",
      customer,
      client_reference_id: userId,
      line_items: [{ price: price.id, quantity: 1 }],
      success_url: `${site()}/app?billing=success`,
      cancel_url: `${site()}/app?billing=cancel`,
      expires_at: Math.floor(Date.now() / 1000) + (SEAT_HOLD_MINUTES + 1) * 60,
      metadata: meta,
      subscription_data: { metadata: meta },
      // Managed Payments: Stripe is the merchant of record and handles sales tax. The product needs a
      // digital tax code (txcd_10103001, SaaS for business use). Set STRIPE_MANAGED_PAYMENTS=off to opt out.
      managed_payments: { enabled: env("STRIPE_MANAGED_PAYMENTS") === "off" ? "false" : "true" },
      allow_promotion_codes: "false",
    });
    if (seat) await rpc("attach_founder_session", { p_seat: seat, p_user: userId, p_session: session.id });
    return json({ url: session.url, tier, interval, seat });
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
  const s = await stripe<{ url: string }>("POST", "billing_portal/sessions", { customer: a.stripe_customer_id, return_url: `${site()}/app`, configuration });
  return json({ url: s.url });
}

export async function handle(req: Request): Promise<Response> {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  const userId = userIdFrom(req);
  if (!userId) return json({ error: "Sign in again to manage billing." }, 401);
  let b: { action?: string; interval?: string } = {};
  try {
    b = await req.json();
  } catch {
    return json({ error: "Send JSON." }, 400);
  }
  try {
    if (b.action === "status") return json(await status(userId));
    if (b.action === "checkout") return await checkout(userId, b.interval === "annual" ? "annual" : "monthly");
    if (b.action === "portal") return await portal(userId);
    return json({ error: "Unknown action." }, 400);
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    console.error("billing failed", b.action, msg);
    if (e instanceof StripeError && e.status === 503) return json({ error: msg }, 503);
    return json({ error: "Billing hit a snag. Try again in a minute." }, 500);
  }
}
