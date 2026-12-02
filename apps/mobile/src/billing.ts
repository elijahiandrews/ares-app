import { supabase } from "./supabase";

/** What the `billing` function's `status` action returns (see supabase/functions/billing). */
export interface BillingStatus {
  gate: { open: true; phase: "waitlist" | "public" } | { open: false; reason: "not_open" | "waitlist_only"; opensAt: string | null };
  waitlistHeadStart: boolean;
  founderSeatsLeft: number;
  /** cents, by lookup key. Founder and Standard are monthly. Custom is annual and not sold in Checkout. */
  prices: Record<"founder_monthly" | "standard_monthly" | "custom_annual", number>;
  subscribed: boolean;
  status: string | null;
  founder: boolean;
  comped: boolean;
}

async function call<T>(body: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.functions.invoke<T & { error?: string }>("billing", { body });
  if (data && (data as { error?: string }).error) throw new Error((data as { error?: string }).error);
  if (error) {
    // the function answers 4xx with a JSON { error } body; show that sentence, not a generic one
    const ctx = (error as { context?: Response }).context;
    const msg = ctx ? await ctx.json().then((j: { error?: string }) => j.error).catch(() => null) : null;
    throw new Error(msg ?? "Billing isn't reachable right now. Try again in a minute.");
  }
  return data as T;
}

export const billingStatus = () => call<BillingStatus>({ action: "status" });
/** Opens Stripe Checkout for the monthly plan (web only). Holds a Founder seat while it's open. */
export const startCheckout = () => call<{ url: string; tier: "founder" | "standard" }>({ action: "checkout", interval: "monthly" });
export const openPortal = () => call<{ url: string }>({ action: "portal" });

/** The access message the agents send when an account has no subscription (keep in sync with _shared/db.ts NO_ACCESS). */
export const isNoAccess = (msg: string | null | undefined) => !!msg && /work for subscribed accounts/i.test(msg);
