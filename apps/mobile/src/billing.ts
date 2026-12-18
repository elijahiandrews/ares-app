import { supabase } from "./supabase";

/** What the `billing` function's `status` action returns (see supabase/functions/billing). */
export interface BillingStatus {
  gate: { open: true; phase: "waitlist" | "public" } | { open: false; reason: "not_open" | "waitlist_only"; opensAt: string | null };
  waitlistHeadStart: boolean;
  founderSeatsLeft: number;
  /** cents, by lookup key. Desk stays on standard_monthly. Custom is shown as from $6,000/yr and is not sold in Checkout. */
  prices: Record<"founder_monthly" | "standard_monthly" | "custom_annual", number> & Partial<Record<"home_monthly" | "starter_monthly" | "desk_pro_monthly", number>>;
  subscribed: boolean;
  status: string | null;
  founder: boolean;
  comped: boolean;
  /** explore, home, starter, desk, desk_pro, or custom. Null until the plans migration is applied. */
  plan?: string | null;
  /** When a paused plan picks up again (status "paused"). */
  pausedUntil?: string | null;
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
export const startCheckout = (plan?: "desk" | "desk_pro") =>
  call<{ url: string; tier: "founder" | "standard"; trialDays?: number | null }>({ action: "checkout", interval: "monthly", ...(plan ? { plan } : {}) });
export const openPortal = () => call<{ url: string }>({ action: "portal" });
/** Pause instead of cancel: 1 to 3 months; billing and the agents stop, the price and any Founder seat are kept. */
export const pausePlan = (months: 1 | 2 | 3) => call<{ ok: true; pausedUntil: string }>({ action: "pause", months });
export const resumePlan = () => call<{ ok: true }>({ action: "resume" });

/** The access message the agents send when an account has no subscription (keep in sync with _shared/db.ts NO_ACCESS). */
export const isNoAccess = (msg: string | null | undefined) => !!msg && /work for subscribed accounts/i.test(msg);
