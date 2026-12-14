import { useEffect, useState } from "react";
import { ActivityIndicator, Platform, Pressable, Text, View } from "react-native";
import { useNav } from "../nav";
import { C, ui } from "../theme";
import { billingStatus, openPortal, startCheckout, type BillingStatus } from "../billing";
import { track } from "../pixel";

/** Set once when the web app loads with ?billing=success|cancel (Stripe's return), then cleared from the URL. */
let returnedFrom: "success" | "cancel" | null = null;
let purchaseTracked = false;
export function captureBillingReturn(): boolean {
  if (Platform.OS !== "web" || typeof window === "undefined") return false;
  const q = new URLSearchParams(window.location.search);
  const b = q.get("billing");
  if (b !== "success" && b !== "cancel") return false;
  returnedFrom = b;
  q.delete("billing");
  const rest = q.toString();
  window.history.replaceState(null, "", window.location.pathname + (rest ? `?${rest}` : "") + window.location.hash);
  return true;
}

const usd = (cents: number) => `$${(cents / 100).toLocaleString("en-US", { maximumFractionDigits: 0 })}`;
const PLAN_NAMES: Record<string, string> = { explore: "Explore", home: "Home", starter: "Starter", desk: "Acq.Desk", desk_pro: "Acq.Desk Pro", custom: "Custom" };
const planName = (plan: string | null | undefined) => (plan && PLAN_NAMES[plan]) || "Acq.Desk";
const when = (iso: string | null) =>
  iso ? new Date(iso).toLocaleString("en-US", { timeZone: "America/Chicago", month: "long", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" }) + " Central" : "soon";
const STATUS: Record<string, string> = {
  active: "Active",
  trialing: "Free trial: your card is charged when the 30 days end, unless you cancel in Manage billing",
  past_due: "Payment past due: update your card in Manage billing",
  canceled: "Canceled",
  unpaid: "Unpaid",
  incomplete: "Waiting on payment",
  incomplete_expired: "Checkout didn't finish",
};

/**
 * PLAN & BILLING. Checkout is web only (Stripe Checkout; Stripe handles tax); the phone app has no buy button.
 * Dec 6: Desk ($149/mo, Founder $100/mo for the first 100) and Desk Pro ($300/mo), each with a 30-day free
 * trial (card at checkout, charged on day 31 unless cancelled; one trial per account). No free plan, Home or Custom.
 */
export default function Billing() {
  const nav = useNav();
  const [s, setS] = useState<BillingStatus | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [back] = useState(returnedFrom);
  const web = Platform.OS === "web";

  useEffect(() => {
    returnedFrom = null;
    billingStatus()
      .then((status) => {
        setS(status);
        if (back === "success" && !purchaseTracked) {
          purchaseTracked = true;
          const cents = status.founder ? status.prices.founder_monthly : status.prices.standard_monthly;
          track("Purchase", { currency: "USD", value: cents / 100, content_name: status.founder ? "Founder" : "Desk" });
        }
      })
      .catch((e) => setErr(e instanceof Error ? e.message : "Couldn't load your plan."));
  }, [nav.version, back]);

  async function go(fn: () => Promise<{ url: string }>) {
    setBusy(true);
    setErr(null);
    try {
      const { url } = await fn();
      window.location.assign(url);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Something went wrong.");
      setBusy(false);
    }
  }

  const founder = (s?.founderSeatsLeft ?? 0) > 0;
  const price = s ? s.prices[founder ? "founder_monthly" : "standard_monthly"] : 0;

  return (
    <View style={{ gap: 14, maxWidth: 640 }}>
      {!nav.wide && (
        <Pressable onPress={() => nav.go({ tab: "me" })} hitSlop={10}>
          <Text style={{ color: C.gold, fontWeight: "700" }}>‹ Settings</Text>
        </Pressable>
      )}
      <Text style={ui.h1}>Plan & billing</Text>

      {nav.profile.team?.role === "member" && (
        <View style={ui.card}>
          <Text style={ui.body}>You're on {nav.profile.team.owner_email ?? "the account owner"}'s desk. The owner's plan covers you, and the owner handles billing.</Text>
        </View>
      )}

      {back && (
        <View style={[ui.card, { borderColor: back === "success" ? C.green : C.line, backgroundColor: C.tint }]}>
          <Text style={ui.body}>
            {back === "success" ? "You're in. Stripe is confirming; your plan shows here within a minute. If you started a free trial, nothing is charged for 30 days." : "Checkout canceled. Nothing was charged."}
          </Text>
        </View>
      )}

      {s === null && !err && <ActivityIndicator color={C.gold} />}
      {err && <Text style={ui.error}>{err}</Text>}

      {s && s.subscribed && (
        <View style={[ui.card, { gap: 8 }]}>
          <Text style={ui.label}>YOUR PLAN</Text>
          <Text style={[ui.body, { fontWeight: "800", fontSize: 18 }]}>{s.founder ? "Founder" : planName(s.plan)}</Text>
          <Text style={ui.note}>{STATUS[s.status ?? ""] ?? s.status}</Text>
          {s.founder && <Text style={ui.note}>Your Founder price is locked for life as long as your subscription stays active.</Text>}
          {web ? (
            <Pressable style={[ui.ghost, busy && { opacity: 0.6 }]} onPress={() => go(openPortal)} disabled={busy} accessibilityRole="button">
              {busy ? <ActivityIndicator color={C.gold} /> : <Text style={ui.ghostText}>MANAGE BILLING</Text>}
            </Pressable>
          ) : (
            <Text style={ui.note}>Manage your plan on the web at acqdesk.app.</Text>
          )}
        </View>
      )}

      {s && !s.subscribed && s.comped && (
        <View style={[ui.card, { gap: 6 }]}>
          <Text style={ui.label}>YOUR PLAN</Text>
          <Text style={ui.body}>Your account is comped: your agents stay on at no charge.</Text>
        </View>
      )}

      {s && !s.subscribed && !s.comped && (
        <View style={[ui.card, { gap: 10 }]}>
          <Text style={ui.label}>START YOUR 7-DAY FREE TRIAL</Text>
          <Text style={ui.note}>
            Acq.Desk is the full eight-agent desk. Acq.Desk Pro adds priority agent runs, CSV export and 3 seats for {usd(s.prices.desk_pro_monthly ?? 30000)}/month. Both start with 30 days free: your card is taken at checkout and charged on day 31 unless you cancel.
          </Text>
          {founder ? (
            <Text style={ui.note}>
              {s.founderSeatsLeft} of 100 Founder seats left. The first 100 monthly subscribers keep {usd(s.prices.founder_monthly)}/month for life while the subscription stays active. Founder pricing is monthly only. After that, Desk is {usd(s.prices.standard_monthly)}/month.
            </Text>
          ) : (
            <Text style={ui.note}>All 100 Founder seats are taken. Desk is {usd(s.prices.standard_monthly)}/month.</Text>
          )}

          {!s.gate.open ? (
            <Text style={[ui.body, { color: C.steel }]}>
              {s.gate.reason === "waitlist_only"
                ? `Right now only waitlist members can subscribe. Everyone else can from ${when(s.gate.opensAt)}.`
                : s.waitlistHeadStart
                  ? `Subscriptions open ${when(s.gate.opensAt)}. You're on the waitlist, so you get in 24 hours before everyone else.`
                  : `Subscriptions open ${when(s.gate.opensAt)}. Waitlist members get in 24 hours early.`}
            </Text>
          ) : web ? (
            <View style={{ gap: 8 }}>
              <Pressable style={[ui.button, busy && { opacity: 0.6 }]} onPress={() => go(() => startCheckout("desk"))} disabled={busy} accessibilityRole="button">
                {busy ? <ActivityIndicator color={C.bg} /> : <Text style={ui.buttonText}>{founder ? `FOUNDER DESK · ${usd(s.prices.founder_monthly)}/MO AFTER 7 FREE DAYS` : `DESK · ${usd(price)}/MO AFTER 7 FREE DAYS`}</Text>}
              </Pressable>
              <Pressable style={[ui.ghost, busy && { opacity: 0.6 }]} onPress={() => go(() => startCheckout("desk_pro"))} disabled={busy} accessibilityRole="button">
                <Text style={ui.ghostText}>DESK PRO · {usd(s.prices.desk_pro_monthly ?? 30000)}/MO AFTER 7 FREE DAYS</Text>
              </Pressable>
              <Text style={[ui.note, { fontSize: 12 }]}>One free trial per account. If you've had a plan before, checkout starts billing right away.</Text>
            </View>
          ) : (
            <Text style={ui.body}>Subscribe on the web at acqdesk.app, then sign in here.</Text>
          )}
          <Text style={[ui.note, { fontSize: 12 }]}>Payments are handled by Stripe. Cancel anytime from Manage billing.</Text>
        </View>
      )}
    </View>
  );
}
