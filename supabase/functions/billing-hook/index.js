// packages/engine/src/plans.ts
function planFromLookupKey(key) {
  switch (key) {
    case "founder_monthly":
    case "standard_monthly":
    case "founder_annual":
    case "standard_annual":
      return "desk";
    case "home_monthly":
    case "home_annual":
      return "home";
    case "starter_monthly":
      return "starter";
    case "desk_pro_monthly":
    case "desk_pro_annual":
      return "desk_pro";
    case "custom_annual":
      return "custom";
    default:
      return null;
  }
}

// packages/engine/src/billing.ts
var isFounderKey = (k) => k === "founder_monthly" || k === "founder_annual";
var LIVE = /* @__PURE__ */ new Set(["active", "trialing", "past_due"]);
var isLiveStatus = (status) => !!status && LIVE.has(status);
var ENDED = /* @__PURE__ */ new Set(["canceled", "unpaid", "incomplete_expired"]);
var isEndedStatus = (status) => !!status && ENDED.has(status);
function seatChange(event, subscriptionStatus, paid = true) {
  if (event === "checkout.session.completed") return "take";
  if (event === "checkout.session.expired") return "release";
  const ended = event === "customer.subscription.deleted" || event === "customer.subscription.updated" && isEndedStatus(subscriptionStatus);
  if (ended) return paid ? "lapse" : "release";
  return "keep";
}
var activeMeansPaid = (status, trialEnd) => status === "active" && !trialEnd;
var day = (d) => d.toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "America/Chicago" });
function dunningEmail(p) {
  const amount = `$${(p.amountCents / 100).toFixed(2)}`;
  const fix = "Update your card: open acqdesk.app/app, then Settings \u2192 Plan & billing \u2192 MANAGE BILLING.";
  const keep = p.founder ? " Your Founder price stays yours while your subscription stays active." : "";
  const subject = p.next ? "Your Acq.Desk payment didn't go through" : "Last notice: your Acq.Desk payment didn't go through";
  const when = p.next ? `We'll try again on ${day(p.next)}.` : "We won't try again, so your subscription will end unless the card is updated.";
  const text = [
    `Your payment of ${amount} for Acq.Desk didn't go through${p.attempt > 1 ? ` (try ${p.attempt})` : ""}. ${when}`,
    `${fix}${keep}`,
    "Questions? Reply to this email.",
    "Acq.Desk \xB7 hello@acqdesk.app \xB7 This is a billing notice about your account."
  ].join("\n\n");
  return { subject, text };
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
async function remove(table, filter) {
  const r = await fetch(`${base()}/${table}?${filter}`, { method: "DELETE", headers: headers({ Prefer: "return=minimal" }), signal: AbortSignal.timeout(8e3) });
  if (!r.ok) throw new Error(`db delete ${table}: ${r.status} ${await r.text()}`);
}
async function rpc(fn, args) {
  const r = await fetch(`${base()}/rpc/${fn}`, { method: "POST", headers: headers(), body: JSON.stringify(args), signal: AbortSignal.timeout(8e3) });
  if (!r.ok) throw new Error(`db rpc ${fn}: ${r.status} ${await r.text()}`);
  const text = await r.text();
  return text ? JSON.parse(text) : null;
}
var eq = (v) => `eq.${encodeURIComponent(v)}`;

// supabase/functions/_shared/stripe.ts
var StripeError = class extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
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
var hex = (buf) => Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, "0")).join("");
function safeEqual(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}
async function verifyStripeSignature(rawBody, header, secret, toleranceSec = 300, nowSec = Math.floor(Date.now() / 1e3)) {
  if (!header || !secret) return false;
  const parts = header.split(",").map((p) => p.trim().split("="));
  const ts = parts.find(([k]) => k === "t")?.[1];
  const sigs = parts.filter(([k]) => k === "v1").map(([, v]) => v);
  if (!ts || !sigs.length) return false;
  if (Math.abs(nowSec - Number(ts)) > toleranceSec) return false;
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const expected = hex(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`${ts}.${rawBody}`)));
  return sigs.some((s) => safeEqual(s, expected));
}

// supabase/functions/billing-hook/handler.ts
var ok = (body = { ok: true }, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
async function userFor(sub) {
  if (sub.metadata?.user_id) return sub.metadata.user_id;
  const [a] = await select(`billing_accounts?stripe_customer_id=${eq(sub.customer)}&select=user_id`);
  return a?.user_id ?? null;
}
async function syncSubscription(sub, eventType) {
  const userId = await userFor(sub);
  if (!userId) {
    console.error("billing-hook: no account for subscription", sub.id);
    return;
  }
  const item = sub.items?.data?.[0];
  const key = item?.price?.lookup_key ?? null;
  const founder = !!key && isFounderKey(key);
  const seat = Number(sub.metadata?.seat_no) || null;
  if (founder && seat && sub.metadata?.upgraded_from) await rpc("take_founder_seat", { p_session: `upgrade_${sub.id}`, p_subscription: sub.id });
  if (founder && !seat) console.error("billing-hook: Founder price without a seat", sub.id);
  const periodEnd = item?.current_period_end ?? sub.current_period_end;
  await insert(
    "subscriptions",
    {
      stripe_subscription_id: sub.id,
      user_id: userId,
      status: sub.status,
      price_lookup_key: key,
      is_founder: founder,
      founder_seat_no: seat,
      current_period_end: periodEnd ? new Date(periodEnd * 1e3).toISOString() : null,
      cancel_at_period_end: !!sub.cancel_at_period_end,
      // pause instead of cancel (0054): Stripe's pause_collection, cleared when it resumes
      paused_until: sub.pause_collection?.resumes_at ? new Date(sub.pause_collection.resumes_at * 1e3).toISOString() : null,
      updated_at: (/* @__PURE__ */ new Date()).toISOString(),
      // active without a trial means a real invoice was paid; after a trial, invoice.paid says so. Never set back to false here
      ...activeMeansPaid(sub.status, sub.trial_end) ? { paid: true } : {}
    },
    { upsert: "stripe_subscription_id", returning: false }
  );
  const [row] = await select(`subscriptions?stripe_subscription_id=${eq(sub.id)}&select=paid`).catch(() => []);
  const change = seatChange(eventType, sub.status, row?.paid ?? false);
  if (change === "lapse") await rpc("lapse_founder_seat", { p_subscription: sub.id });
  if (change === "release") await rpc("reopen_founder_seat", { p_subscription: sub.id });
  await rpc("refresh_billing_status", { p_user: userId });
  const plan = planFromLookupKey(key);
  if (plan && isLiveStatus(sub.status)) {
    await update("profiles", `id=${eq(userId)}`, { plan }).catch((e) => console.error("billing-hook: plan not saved", String(e).slice(0, 200)));
  }
}
async function dunning(inv) {
  if (!inv.customer_email || !(inv.amount_due > 0)) return;
  const [a] = await select(`billing_accounts?stripe_customer_id=${eq(inv.customer)}&select=user_id,is_founder`);
  try {
    await insert("dunning_notices", { invoice_id: inv.id, attempt: inv.attempt_count || 1, user_id: a?.user_id ?? null }, { returning: false });
  } catch {
    return;
  }
  const key = env("RESEND_API_KEY");
  if (!key) return console.error("billing-hook: RESEND_API_KEY not set; dunning notice not sent", inv.id);
  const msg = dunningEmail({ amountCents: inv.amount_due, attempt: inv.attempt_count || 1, next: inv.next_payment_attempt ? new Date(inv.next_payment_attempt * 1e3) : null, founder: !!a?.is_founder });
  const r = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json", "Idempotency-Key": `dunning-${inv.id}-${inv.attempt_count || 1}` },
    body: JSON.stringify({ from: "Acq.Desk <hello@acqdesk.app>", to: [inv.customer_email], reply_to: "hello@acqdesk.app", subject: msg.subject, text: msg.text }),
    signal: AbortSignal.timeout(8e3)
  });
  if (!r.ok) {
    await remove("dunning_notices", `invoice_id=${eq(inv.id)}&attempt=eq.${inv.attempt_count || 1}`).catch(() => null);
    throw new Error(`Resend ${r.status}`);
  }
  await update("dunning_notices", `invoice_id=${eq(inv.id)}&attempt=eq.${inv.attempt_count || 1}`, { sent: true });
}
async function apply(ev) {
  const obj = ev.data.object;
  switch (ev.type) {
    case "checkout.session.completed": {
      const s = obj;
      if (!s.subscription) return;
      if (s.metadata?.seat_no) {
        const seat = await rpc("take_founder_seat", { p_session: s.id, p_subscription: s.subscription });
        if (!seat) console.error("billing-hook: paid Founder checkout had no held seat", s.id);
      }
      const sub = await stripe("GET", `subscriptions/${s.subscription}`);
      await syncSubscription(sub, ev.type);
      return;
    }
    case "checkout.session.expired": {
      await rpc("release_founder_seat", { p_session: obj.id });
      return;
    }
    case "customer.subscription.created":
    case "customer.subscription.updated":
    case "customer.subscription.deleted":
      await syncSubscription(obj, ev.type);
      return;
    case "invoice.paid": {
      const inv = obj;
      const subId = inv.subscription ?? inv.parent?.subscription_details?.subscription ?? null;
      if (subId && (inv.amount_paid ?? 0) > 0) await rpc("mark_subscription_paid", { p_subscription: subId });
      return;
    }
    case "invoice.payment_failed":
      await dunning(obj);
      return;
    default:
      return;
  }
}
async function handle(req) {
  if (req.method !== "POST") return ok({ error: "POST only." }, 405);
  const raw = await req.text();
  const good = await verifyStripeSignature(raw, req.headers.get("stripe-signature"), env("STRIPE_WEBHOOK_SECRET"));
  if (!good) return ok({ error: "Bad signature." }, 400);
  let ev;
  try {
    ev = JSON.parse(raw);
  } catch {
    return ok({ error: "Bad JSON." }, 400);
  }
  try {
    await insert("stripe_events", { id: ev.id, type: ev.type }, { returning: false });
  } catch (e) {
    if (String(e).includes("409") || String(e).includes("23505")) return ok({ duplicate: true });
    throw e;
  }
  try {
    await apply(ev);
    return ok();
  } catch (e) {
    console.error("billing-hook failed", ev.type, ev.id, e instanceof Error ? e.message : String(e));
    await remove("stripe_events", `id=${eq(ev.id)}`).catch(() => null);
    return ok({ error: "Try again." }, 500);
  }
}

// supabase/functions/billing-hook/entry.ts
globalThis.Deno.serve(handle);
