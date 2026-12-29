// Billing rules for Acq.Desk: who may check out, which price they get, and who gets the agents.
// Pure functions only (no Stripe, no database) so the rules are tested here and shared by the
// `billing` and `billing-hook` edge functions. Plan details: project doc "Payments Rollout".

import { ENTITLEMENTS, effectivePlan, type Plan } from "./plans";

export type Tier = "founder" | "standard";
/** How often a plan is billed. Customers read "monthly" and "yearly"; Stripe's keys say `_annual`. */
export type Interval = "monthly" | "annual";
/**
 * Stripe lookup keys. Every plan sold has a monthly and a yearly price since Dec 28 (Elijah), Founder included:
 * the first 100 Pro subscribers, either way, locked while that subscription stays active.
 */
export type LookupKey =
  | "founder_monthly" | "standard_monthly" | "home_monthly" | "starter_monthly" | "desk_pro_monthly"
  | "founder_annual" | "standard_annual" | "home_annual" | "desk_pro_annual"
  | "custom_annual";

/**
 * List prices in cents. Stripe holds the real prices (looked up by lookup key).
 * home_monthly, starter_monthly and desk_pro_monthly are placeholders until those Stripe prices exist.
 * custom_annual is the sales-led plan; the displayed price is "from $6,000/yr" and replaces the old $3,000 price when Sage updates Stripe.
 * standard_monthly stays the Desk price. founder_monthly stays Desk, monthly only.
 */
export const PRICES: Record<LookupKey, number> = {
  // Dec 24 (Elijah): Starter $50 with a 3-month minimum, Pro $150, Founder $100 for the first 100, Ultra $450.
  founder_monthly: 10000,
  standard_monthly: 15000,
  home_monthly: 5000,
  starter_monthly: 4900,
  desk_pro_monthly: 45000,
  // Dec 28 (Elijah): yearly is the same rate as monthly, twelve months paid at once. No discount, so never call it a saving.
  founder_annual: 120000,
  standard_annual: 180000,
  home_annual: 60000,
  desk_pro_annual: 540000,
  custom_annual: 600000,
};

/** Prices Checkout can sell: Desk (Founder or standard), Desk Pro, and Homebuyer for homebuyer-mode accounts (Dec 22). Custom is off the page; Starter waits. */
export const CHECKOUT_KEYS = ["founder_monthly", "standard_monthly", "desk_pro_monthly", "home_monthly", "founder_annual", "standard_annual", "desk_pro_annual", "home_annual"] as const;

/** One free trial per account: only when the account has never had a subscription. */
export const trialDaysFor = (hadSubscription: boolean, days = 7): number | null => (hadSubscription ? null : days);

export const FOUNDER_SEATS = 100;
/** How long a Founder seat is held while the user is on the Stripe Checkout page. Stripe's minimum session life is 30 minutes. */
export const SEAT_HOLD_MINUTES = 30;

export const lookupKey = (tier: Tier, interval: Interval = "monthly"): "founder_monthly" | "standard_monthly" | "founder_annual" | "standard_annual" => `${tier}_${interval}`;
export const isFounderKey = (k: string): boolean => k === "founder_monthly" || k === "founder_annual";
export const intervalOf = (k: string | null | undefined): Interval => (k?.endsWith("_annual") ? "annual" : "monthly");
/** The price a checkout or a move up sells. Only Pro has a Founder price. */
export const planKey = (plan: "home" | "desk" | "desk_pro", tier: Tier, interval: Interval): LookupKey => (plan === "desk" ? lookupKey(tier, interval) : `${plan}_${interval}`);
/** "a month" or "a year", for a price. */
export const per = (interval: Interval): string => (interval === "annual" ? "a year" : "a month");

export type Gate = {
  /** When waitlist members may start checking out (ISO). Missing = checkout closed. */
  waitlistOpenAt?: string | null;
  /** When everyone may start checking out (ISO). Missing = public checkout closed. */
  publicOpenAt?: string | null;
};

export type GateAnswer =
  | { open: true; phase: "waitlist" | "public" }
  | { open: false; reason: "not_open" | "waitlist_only"; opensAt: string | null };

const t = (iso: string | null | undefined) => (iso ? Date.parse(iso) : NaN);

/**
 * May this user start a checkout right now?
 * `onWaitlist` = their account email is on the waitlist and they joined before the head start opened.
 */
export function checkoutGate(gate: Gate, now: Date, onWaitlist: boolean): GateAnswer {
  const n = now.getTime();
  const pub = t(gate.publicOpenAt);
  const wl = t(gate.waitlistOpenAt);
  if (!Number.isNaN(pub) && n >= pub) return { open: true, phase: "public" };
  if (!Number.isNaN(wl) && n >= wl) {
    return onWaitlist
      ? { open: true, phase: "waitlist" }
      : { open: false, reason: "waitlist_only", opensAt: gate.publicOpenAt ?? null };
  }
  const next = !Number.isNaN(wl) ? gate.waitlistOpenAt! : gate.publicOpenAt ?? null;
  return { open: false, reason: "not_open", opensAt: next };
}

/** Joined the waitlist before the head start opened (later joins don't get the head start). */
export function earnedHeadStart(joinedAt: string | null | undefined, gate: Gate): boolean {
  const j = t(joinedAt);
  const wl = t(gate.waitlistOpenAt);
  if (Number.isNaN(j)) return false;
  return Number.isNaN(wl) ? true : j < wl;
}

/** Stripe subscription statuses that keep the agents working. past_due = card failed, retries still running. */
const LIVE = new Set(["active", "trialing", "past_due"]);
export const isLiveStatus = (status: string | null | undefined): boolean => !!status && LIVE.has(status);

/** Statuses after which a Founder seat is gone for good ("lapsed" in the terms). */
const ENDED = new Set(["canceled", "unpaid", "incomplete_expired"]);
export const isEndedStatus = (status: string | null | undefined): boolean => !!status && ENDED.has(status);

// The database's has_agent_access() (migration 0017) is the rule the server actually runs; this mirrors it
// for tests and for the app's own messaging.
export type Entitlement = {
  /** app_config billing_enforced = 'true' switches enforcement on at once. */
  enforced?: boolean;
  /** Or: from this time (ISO) on. Before it, every onboarded account keeps its agents, paid or not. */
  enforceAt?: string | null;
  comped?: boolean;
  status?: string | null;
  /** app_config plans_enforced. Off and shadow keep the billing rule above. Enforce uses the plan ladder. */
  plansMode?: "off" | "shadow" | "enforce";
  plan?: Plan;
};

/** Should the agents run for this account? */
export function agentsAllowed(e: Entitlement, now: Date): boolean {
  if (e.plansMode === "enforce") {
    const plan = effectivePlan({ plan: e.plan ?? "explore", comped: e.comped, subscribed: isLiveStatus(e.status) });
    const ent = ENTITLEMENTS[plan];
    return ent.agents || ent.scout || ent.morningBrief || ent.closingChecklists;
  }
  const enforce = t(e.enforceAt);
  const on = !!e.enforced || (!Number.isNaN(enforce) && now.getTime() >= enforce);
  if (!on) return true;
  return !!e.comped || isLiveStatus(e.status);
}

export type SeatState = "held" | "taken" | "lapsed";
export type SeatChange = "take" | "release" | "lapse" | "keep";

/**
 * What a Stripe event means for a Founder seat.
 * - checkout completed -> take the held seat
 * - checkout expired -> release the hold (someone else can buy it)
 * - subscription ended (canceled / unpaid) after a real payment -> lapse for good; lapsed seats are never resold
 * - subscription ended before anything was paid (a free trial cancelled or not converted) -> release, so the
 *   seat goes back to the 100 (Dec 6: trials take a card; a cancelled trial must not burn a Founder seat)
 * - anything else (renewals, past_due, cancel-at-period-end) -> keep
 */
export function seatChange(event: string, subscriptionStatus?: string | null, paid = true): SeatChange {
  if (event === "checkout.session.completed") return "take";
  if (event === "checkout.session.expired") return "release";
  const ended = event === "customer.subscription.deleted" || (event === "customer.subscription.updated" && isEndedStatus(subscriptionStatus));
  if (ended) return paid ? "lapse" : "release";
  return "keep";
}

/**
 * Does this status alone prove money was collected? Only when there was no free trial: Stripe marks a finished
 * trial "active" before it charges the card, so after a trial only a paid invoice counts (`invoice.paid`).
 */
export const activeMeansPaid = (status: string | null | undefined, trialEnd: number | null | undefined): boolean => status === "active" && !trialEnd;

export const dollars = (cents: number) => `$${(cents / 100).toLocaleString("en-US", { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;

/**
 * May this email create an account right now?
 * Mirrors signup_allowed() (migration 0023). The flag defaults ON. While it is on, and before public
 * signup opens, the email has to be on the waitlist or on the invite list. Existing accounts are not
 * checked again: the database trigger runs only when a user row is inserted.
 */
export function signupAllowed(input: {
  /** app_config signup_requires_waitlist. Missing or anything other than false means ON. */
  requiresWaitlist?: boolean | null;
  /** app_config billing_public_open_at. Missing means public signup stays closed. */
  publicOpenAt?: string | null;
  now: Date;
  onWaitlist: boolean;
  invited: boolean;
}): boolean {
  if (input.requiresWaitlist === false) return true;
  const pub = t(input.publicOpenAt);
  if (!Number.isNaN(pub) && input.now.getTime() >= pub) return true;
  return input.onWaitlist || input.invited;
}

// ---------- Homebuyer's 3-month minimum (Elijah, Dec 23) ----------

/** Homebuyer billed monthly runs for at least this many months. A yearly Homebuyer plan is paid a year at a time and has no minimum; nor does any other plan. */
export const HOME_MIN_MONTHS = 3;

/** The same moment `months` later: same day of the month, clamped to a shorter month's last day (how Stripe sets renewal dates). */
export function addMonths(from: Date, months: number): Date {
  const y = from.getUTCFullYear(), m = from.getUTCMonth() + months;
  const last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  return new Date(Date.UTC(y, m, Math.min(from.getUTCDate(), last), from.getUTCHours(), from.getUTCMinutes(), from.getUTCSeconds()));
}

/** When a Homebuyer subscription has met its minimum. `start` is the first charge: the end of the free trial, or checkout when there was none. */
export const homeMinimumEnd = (start: Date): Date => addMonths(start, HOME_MIN_MONTHS);

export const inHomeMinimum = (start: Date, now: Date): boolean => now.getTime() < homeMinimumEnd(start).getTime();

// ---------- moving up from Homebuyer to Acq.Desk (Elijah, Dec 23) ----------

/** The plans a Homebuyer can move up to. */
export type UpgradePlan = "desk" | "desk_pro";
export const isUpgradePlan = (p: unknown): p is UpgradePlan => p === "desk" || p === "desk_pro";

/**
 * Why this account can't move up right now, or null. The subscription they have is changed, never a second one started,
 * so there has to be a live Homebuyer one with nothing owed on it.
 */
export function upgradeProblem(p: { lookupKey: string | null | undefined; status: string | null | undefined; pausedUntil?: string | null }, now: Date): string | null {
  if ((p.lookupKey !== "home_monthly" && p.lookupKey !== "home_annual") || !isLiveStatus(p.status)) return "There's no Starter plan to move up from.";
  if (p.status === "past_due") return "Update your card in Manage billing first. Your last payment didn't go through.";
  if (p.pausedUntil && Date.parse(p.pausedUntil) > now.getTime()) return "Your plan is paused. Resume it first.";
  return null;
}

/**
 * What moving up costs today, before tax: the price difference for what's left of the month (or year) already paid for.
 * Only used when Stripe's own preview can't be read; Stripe's figure is the one charged. Nothing during a free trial.
 */
export function upgradeEstimate(p: { fromCents: number; toCents: number; periodStart: Date; periodEnd: Date; now: Date; trialing: boolean }): number {
  if (p.trialing) return 0;
  const whole = p.periodEnd.getTime() - p.periodStart.getTime();
  const left = Math.min(whole, Math.max(0, p.periodEnd.getTime() - p.now.getTime()));
  return whole > 0 ? Math.max(0, Math.round(((p.toCents - p.fromCents) * left) / whole)) : 0;
}

/** A quote is good for this long; after that the person sees a fresh one before anything is charged. */
export const UPGRADE_QUOTE_MINUTES = 30;
export const quoteFresh = (quotedAt: number, now: Date): boolean => {
  const s = Math.floor(now.getTime() / 1000);
  return Number.isInteger(quotedAt) && quotedAt <= s + 5 && s - quotedAt <= UPGRADE_QUOTE_MINUTES * 60;
};

// ---------- pause instead of cancel, and dunning notices (Command request 20261205-pause-not-cancel) ----------

/** Approved Dec 5: a pause lasts up to 3 months; the price and any Founder seat are kept; the agents stop. */
export const PAUSE_MAX_MONTHS = 3;

/** When a pause of `months` started at `now` ends (same day of the month, clamped to the month's last day), or null if not allowed. */
export function pauseEnd(now: Date, months: number): Date | null {
  if (!Number.isInteger(months) || months < 1 || months > PAUSE_MAX_MONTHS) return null;
  const y = now.getUTCFullYear(), m = now.getUTCMonth() + months, d = now.getUTCDate();
  const last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  return new Date(Date.UTC(y, m, Math.min(d, last), now.getUTCHours(), now.getUTCMinutes()));
}

/**
 * Why this subscription can't be paused right now, or null. Only a paid, active, monthly subscription pauses (not a trial).
 * Yearly never pauses: a pause voids the bills that fall in it, so one over the renewal date would give away a whole year,
 * and any other would stop agents already paid for.
 */
export function pauseProblem(status: string | null | undefined, pausedUntil: string | null | undefined, now: Date, interval: Interval = "monthly"): string | null {
  if (pausedUntil && Date.parse(pausedUntil) > now.getTime()) return "Your plan is already paused.";
  if (status === "trialing") return "Your free trial can't be paused. Cancel before day 8 if you don't want to continue.";
  if (status === "past_due") return "Update your card first; a plan with a failed payment can't be paused.";
  if (status !== "active") return "There's no active plan to pause.";
  if (interval === "annual") return "Yearly plans can't be paused: the year is already paid for.";
  return null;
}

const day = (d: Date) => d.toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "America/Chicago" });

/** The line Billing shows for a paused plan. */
export const pausedLine = (until: string, founder: boolean) =>
  `Paused until ${day(new Date(until))}. Your agents are stopped and you aren't billed. Your ${founder ? "Founder price and seat are" : "price is"} kept. Billing picks up again on that day, or resume any time.`;

/**
 * The billing notice sent when a payment fails (one per failed attempt; a billing notice, never marketing).
 * `next` is Stripe's next retry time, or null when Stripe has stopped retrying.
 */
export function dunningEmail(p: { amountCents: number; attempt: number; next: Date | null; founder: boolean }): { subject: string; text: string } {
  const amount = `$${(p.amountCents / 100).toFixed(2)}`;
  const fix = "Update your card: open acqdesk.app/app, then Settings → Plan & billing → MANAGE BILLING.";
  const keep = p.founder ? " Your Founder price stays yours while your subscription stays active." : "";
  const subject = p.next ? "Your Acq.Desk payment didn't go through" : "Last notice: your Acq.Desk payment didn't go through";
  const when = p.next
    ? `We'll try again on ${day(p.next)}.`
    : "We won't try again, so your subscription will end unless the card is updated.";
  const text = [
    `Your payment of ${amount} for Acq.Desk didn't go through${p.attempt > 1 ? ` (try ${p.attempt})` : ""}. ${when}`,
    `${fix}${keep}`,
    "Questions? Reply to this email.",
    "Acq.Desk · hello@acqdesk.app · This is a billing notice about your account.",
  ].join("\n\n");
  return { subject, text };
}
