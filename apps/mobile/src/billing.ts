import { useEffect, useState } from "react";
import type { Interval } from "@ares/engine/src/billing";
import { planNotice, type PlanNotice } from "@ares/engine/src/setup";
import { supabase, type Profile } from "./supabase";

/** What the `billing` function's `status` action returns (see supabase/functions/billing). */
export interface BillingStatus {
  gate: { open: true; phase: "waitlist" | "public" } | { open: false; reason: "not_open" | "waitlist_only"; opensAt: string | null };
  waitlistHeadStart: boolean;
  founderSeatsLeft: number;
  /** cents, by lookup key. Desk stays on standard_monthly. Custom is shown as from $6,000/yr and is not sold in Checkout. */
  prices: Record<"founder_monthly" | "standard_monthly" | "custom_annual", number> & Partial<Record<"home_monthly" | "starter_monthly" | "desk_pro_monthly" | "founder_annual" | "standard_annual" | "home_annual" | "desk_pro_annual", number>>;
  /** How the running plan is billed. Null with no plan; missing until the `billing` function with yearly prices is deployed. */
  interval?: Interval | null;
  subscribed: boolean;
  status: string | null;
  founder: boolean;
  comped: boolean;
  /** Do this account's agents run right now? Missing until the `billing` function with it is deployed; null if unreadable. */
  agentsOn?: boolean | null;
  /** When the agents start to need a plan. */
  enforceAt?: string | null;
  /** explore, home, starter, desk, desk_pro, or custom. Null until the plans migration is applied. */
  plan?: string | null;
  /** When a paused plan picks up again (status "paused"). */
  pausedUntil?: string | null;
  /** Homebuyer's 3-month minimum, while on that plan. `endsAt` is set when the plan is already set to end. */
  home?: { minimumEndsAt: string; inMinimum: boolean; endsAt: string | null } | null;
}

async function call<T>(body: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.functions.invoke<T & { error?: string }>("billing", { body });
  if (data && (data as { error?: string }).error) throw new Error((data as { error?: string }).error);
  if (error) {
    // the function answers 4xx with a JSON { error } body; show that sentence, not a generic one
    const ctx = (error as { context?: unknown }).context;
    const msg = ctx instanceof Response ? await ctx.json().then((j: { error?: string }) => j.error).catch(() => null) : null;
    throw new Error(msg ?? "Billing isn't reachable right now. Try again in a minute.");
  }
  return data as T;
}

export const billingStatus = () => call<BillingStatus>({ action: "status" });
/** Opens Stripe Checkout (web only), with a 7-day free trial on a first subscription. Desk holds a Founder seat while one is open. */
export const startCheckout = (plan: "desk" | "desk_pro" | "home", interval: Interval) =>
  call<{ url: string; tier: "founder" | "standard"; trialDays?: number | null }>({ action: "checkout", interval, plan });
export const openPortal = () => call<{ url: string }>({ action: "portal" });
/** Pause instead of cancel (monthly plans only): 1 to 3 months; billing and the agents stop, the price and any Founder seat are kept. */
export const pausePlan = (months: 1 | 2 | 3) => call<{ ok: true; pausedUntil: string }>({ action: "pause", months });
/** Homebuyer inside its 3-month minimum: end the plan when the minimum is met, or undo that. */
export const cancelHome = () => call<{ ok: true; endsAt: string }>({ action: "cancel_home" });
export const keepHome = () => call<{ ok: true }>({ action: "keep_home" });
/** What moving up from Homebuyer costs. `dueNow` is what the card is charged today (cents); `exact` false means before tax, worked out here. */
export interface UpgradeQuote {
  quote: { at: number; key: string };
  plan: "desk" | "desk_pro";
  founder: boolean;
  /** Moving up keeps how the plan is billed. `monthly` is the price each time it renews: a year's price on a yearly plan. */
  interval?: Interval;
  monthly: number;
  dueNow: number;
  exact: boolean;
  trialing: boolean;
  nextChargeAt: string | null;
}
/** Asks the price only; nothing changes. */
export const quoteUpgrade = (plan: "desk" | "desk_pro") => call<UpgradeQuote>({ action: "upgrade", plan });
/** Moves the plan at the price just shown. A declined card changes nothing. */
export const upgradePlan = (q: UpgradeQuote) => call<{ ok: true; plan: "desk" | "desk_pro"; founder: boolean }>({ action: "upgrade", plan: q.plan, quote: q.quote });
/**
 * Is this account held in the Homebuyer version by a Homebuyer plan that's still running? The database decides
 * (lock_homebuyer_mode); this asks the same thing first, so the version switch can say so.
 */
export async function onHomePlan(p: Profile): Promise<boolean> {
  if (p.plan !== "home" || p.comped) return false;
  const { data } = await supabase.from("billing_accounts").select("status").eq("user_id", p.id).maybeSingle();
  return ["active", "trialing", "past_due", "paused"].includes((data as { status?: string } | null)?.status ?? "");
}
export const resumePlan = () => call<{ ok: true }>({ action: "resume" });

/** The access message the agents send when an account has no subscription (keep in sync with _shared/db.ts NO_ACCESS). */
export const isNoAccess = (msg: string | null | undefined) => !!msg && /work for subscribed accounts/i.test(msg);

/** What a status answer means for the agents, in words. Null when there's nothing to say or nothing is known. */
export const noticeFrom = (s: BillingStatus | null, mode?: string | null): PlanNotice | null =>
  s ? planNotice({ agentsOn: s.agentsOn, enforceAt: s.enforceAt, subscribed: s.subscribed, comped: s.comped, status: s.status, mode }) : null;

/**
 * "Your agents are off" for the signed-in owner, or null. Checked on open, when `version` changes, and every 30 minutes
 * (so a desk left open past Jan 1 finds out). Teammates are covered by the owner's plan and never see it.
 */
export function useAgentsOff(profile: Profile, version: unknown): PlanNotice | null {
  const [n, setN] = useState<PlanNotice | null>(null);
  const skip = profile.team?.role === "member" || profile.comped === true;
  useEffect(() => {
    if (skip) return setN(null);
    let live = true;
    const check = () =>
      billingStatus()
        .then((s) => {
          const x = noticeFrom(s, profile.mode);
          if (live) setN(x?.kind === "off" ? x : null);
        })
        .catch(() => {}); // billing unreachable: keep what we last knew
    check();
    const t = setInterval(check, 30 * 60_000);
    return () => {
      live = false;
      clearInterval(t);
    };
  }, [profile.id, skip, version]);
  return n;
}
