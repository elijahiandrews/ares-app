// Stripe webhook. Deploy with JWT verification OFF: Stripe can't send a Supabase token, so every request
// is checked against the Stripe-Signature header (secret STRIPE_WEBHOOK_SECRET) instead.
// Keeps `subscriptions`, `billing_accounts` and the Founder seats in step with Stripe.
// Each event is applied once (event ids in `stripe_events`); if handling fails, the id is removed and
// Stripe's retry gets another go.
import { activeMeansPaid, dunningEmail, isFounderKey, isLiveStatus, seatChange } from "../../../packages/engine/src/billing";
import { planFromLookupKey } from "../../../packages/engine/src/plans";
import { env, eq, insert, remove, rpc, select, update } from "../_shared/db";
import { stripe, verifyStripeSignature } from "../_shared/stripe";

type Sub = {
  id: string;
  customer: string;
  status: string;
  cancel_at_period_end: boolean;
  trial_end?: number | null;
  current_period_end?: number;
  pause_collection?: { behavior: string; resumes_at: number | null } | null;
  metadata: Record<string, string>;
  items: { data: { price: { lookup_key: string | null }; current_period_end?: number }[] };
};
type Session = { id: string; subscription: string | null; client_reference_id: string | null; metadata: Record<string, string> };
type Event = { id: string; type: string; data: { object: Record<string, unknown> } };

const ok = (body: unknown = { ok: true }, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

async function userFor(sub: Sub): Promise<string | null> {
  if (sub.metadata?.user_id) return sub.metadata.user_id;
  const [a] = await select<{ user_id: string }>(`billing_accounts?stripe_customer_id=${eq(sub.customer)}&select=user_id`);
  return a?.user_id ?? null;
}

/** Copy one Stripe subscription into our tables and recompute the account's billing state. */
async function syncSubscription(sub: Sub, eventType: string) {
  const userId = await userFor(sub);
  if (!userId) {
    console.error("billing-hook: no account for subscription", sub.id);
    return;
  }
  const item = sub.items?.data?.[0];
  const key = item?.price?.lookup_key ?? null;
  const founder = !!key && isFounderKey(key);
  const seat = Number(sub.metadata?.seat_no) || null;
  // a Homebuyer who moved up to a Founder seat: the `billing` function takes the seat; this makes sure of it (a no-op once taken)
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
      current_period_end: periodEnd ? new Date(periodEnd * 1000).toISOString() : null,
      cancel_at_period_end: !!sub.cancel_at_period_end,
      // pause instead of cancel (0054): Stripe's pause_collection, cleared when it resumes
      paused_until: sub.pause_collection?.resumes_at ? new Date(sub.pause_collection.resumes_at * 1000).toISOString() : null,
      updated_at: new Date().toISOString(),
      // active without a trial means a real invoice was paid; after a trial, invoice.paid says so. Never set back to false here
      ...(activeMeansPaid(sub.status, sub.trial_end) ? { paid: true } : {}),
    },
    { upsert: "stripe_subscription_id", returning: false },
  );
  // A trial that ends before anything was paid gives its Founder seat back; after a payment the seat lapses for good.
  const [row] = await select<{ paid: boolean }>(`subscriptions?stripe_subscription_id=${eq(sub.id)}&select=paid`).catch(() => []);
  const change = seatChange(eventType, sub.status, row?.paid ?? false);
  if (change === "lapse") await rpc("lapse_founder_seat", { p_subscription: sub.id });
  if (change === "release") await rpc("reopen_founder_seat", { p_subscription: sub.id });
  await rpc("refresh_billing_status", { p_user: userId });
  const plan = planFromLookupKey(key);
  if (plan && isLiveStatus(sub.status)) {
    await update("profiles", `id=${eq(userId)}`, { plan }).catch((e) => console.error("billing-hook: plan not saved", String(e).slice(0, 200)));
  }
}

type Invoice = {
  id: string;
  customer: string;
  customer_email: string | null;
  amount_due: number;
  attempt_count: number;
  next_payment_attempt: number | null;
  billing_reason?: string | null;
};

/** One billing notice per failed attempt: what failed, when Stripe tries again, how to fix it. Never marketing. */
async function dunning(inv: Invoice) {
  if (!inv.customer_email || !(inv.amount_due > 0)) return;
  const [a] = await select<{ user_id: string; is_founder: boolean }>(`billing_accounts?stripe_customer_id=${eq(inv.customer)}&select=user_id,is_founder`);
  try {
    await insert("dunning_notices", { invoice_id: inv.id, attempt: inv.attempt_count || 1, user_id: a?.user_id ?? null }, { returning: false });
  } catch {
    return; // already handled this attempt
  }
  const key = env("RESEND_API_KEY");
  if (!key) return console.error("billing-hook: RESEND_API_KEY not set; dunning notice not sent", inv.id);
  const msg = dunningEmail({ amountCents: inv.amount_due, attempt: inv.attempt_count || 1, next: inv.next_payment_attempt ? new Date(inv.next_payment_attempt * 1000) : null, founder: !!a?.is_founder });
  const r = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json", "Idempotency-Key": `dunning-${inv.id}-${inv.attempt_count || 1}` },
    body: JSON.stringify({ from: "Acq.Desk <hello@acqdesk.app>", to: [inv.customer_email], reply_to: "hello@acqdesk.app", subject: msg.subject, text: msg.text }),
    signal: AbortSignal.timeout(8000),
  });
  if (!r.ok) {
    // free the attempt so Stripe's retry of this event sends it (Resend's idempotency key stops a double send)
    await remove("dunning_notices", `invoice_id=${eq(inv.id)}&attempt=eq.${inv.attempt_count || 1}`).catch(() => null);
    throw new Error(`Resend ${r.status}`);
  }
  await update("dunning_notices", `invoice_id=${eq(inv.id)}&attempt=eq.${inv.attempt_count || 1}`, { sent: true });
}

async function apply(ev: Event) {
  const obj = ev.data.object;
  switch (ev.type) {
    case "checkout.session.completed": {
      const s = obj as unknown as Session;
      if (!s.subscription) return;
      if (s.metadata?.seat_no) {
        const seat = await rpc<number | null>("take_founder_seat", { p_session: s.id, p_subscription: s.subscription });
        if (!seat) console.error("billing-hook: paid Founder checkout had no held seat", s.id);
      }
      const sub = await stripe<Sub>("GET", `subscriptions/${s.subscription}`);
      await syncSubscription(sub, ev.type);
      return;
    }
    case "checkout.session.expired": {
      await rpc("release_founder_seat", { p_session: (obj as unknown as Session).id });
      return;
    }
    case "customer.subscription.created":
    case "customer.subscription.updated":
    case "customer.subscription.deleted":
      await syncSubscription(obj as unknown as Sub, ev.type);
      return;
    case "invoice.paid": {
      // Marks the subscription paid once real money is collected (the $0 trial invoice doesn't count).
      const inv = obj as { id?: string; amount_paid?: number; subscription?: string | null; parent?: { subscription_details?: { subscription?: string | null } } };
      const subId = inv.subscription ?? inv.parent?.subscription_details?.subscription ?? null;
      if (subId && (inv.amount_paid ?? 0) > 0) await rpc("mark_subscription_paid", { p_subscription: subId });
      return;
    }
    case "invoice.payment_failed":
      // Status changes arrive as customer.subscription.updated; this sends the billing notice (dunning).
      await dunning(obj as unknown as Invoice);
      return;
    default:
      return;
  }
}

export async function handle(req: Request): Promise<Response> {
  if (req.method !== "POST") return ok({ error: "POST only." }, 405);
  const raw = await req.text();
  const good = await verifyStripeSignature(raw, req.headers.get("stripe-signature"), env("STRIPE_WEBHOOK_SECRET"));
  if (!good) return ok({ error: "Bad signature." }, 400);
  let ev: Event;
  try {
    ev = JSON.parse(raw) as Event;
  } catch {
    return ok({ error: "Bad JSON." }, 400);
  }
  // Claim the event id first; a duplicate delivery stops here.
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
