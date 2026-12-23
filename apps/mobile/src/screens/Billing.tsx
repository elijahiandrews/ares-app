import { useEffect, useState } from "react";
import { ActivityIndicator, Platform, Pressable, Text, View } from "react-native";
import { useNav } from "../nav";
import { C, ui } from "../theme";
import { billingStatus, openPortal, pausePlan, resumePlan, startCheckout, type BillingStatus } from "../billing";
import { PAUSE_MAX_MONTHS, pausedLine } from "@ares/engine/src/billing";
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
  trialing: "Free trial: your card is charged when the 7 days end, unless you cancel in Manage billing",
  past_due: "Payment past due: update your card in Manage billing",
  canceled: "Canceled",
  unpaid: "Unpaid",
  incomplete: "Waiting on payment",
  incomplete_expired: "Checkout didn't finish",
};

/**
 * PLAN & BILLING. Checkout is web only (Stripe Checkout; Stripe handles tax); the phone app has no buy button.
 * Dec 6: Desk ($149/mo, Founder $100/mo for the first 100) and Desk Pro ($300/mo), each with a 7-day free
 * trial (card at checkout, charged on day 8 unless cancelled; one trial per account). No free plan, Home or Custom.
 */
export default function Billing() {
  const nav = useNav();
  const [s, setS] = useState<BillingStatus | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [back] = useState(returnedFrom);
  const web = Platform.OS === "web";
  const [months, setMonths] = useState<1 | 2 | 3 | null>(null);
  const reload = () => billingStatus().then(setS).catch(() => null);
  async function act(fn: () => Promise<unknown>) {
    setBusy(true);
    setErr(null);
    try {
      await fn();
      setMonths(null);
      await reload();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "That didn't go through. Try again.");
    } finally {
      setBusy(false);
    }
  }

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
        <Pressable accessibilityRole="button" onPress={() => nav.go({ tab: "me" })} hitSlop={10}>
          <Text style={{ color: C.gold, fontWeight: "700" }}>‹ Settings</Text>
        </Pressable>
      )}
      <Text accessibilityRole="header" style={ui.h1}>Plan & billing</Text>

      {nav.profile.team?.role === "member" && (
        <View style={ui.card}>
          <Text style={ui.body}>You're on {nav.profile.team.owner_email ?? "the account owner"}'s desk. The owner's plan covers you, and the owner handles billing.</Text>
        </View>
      )}

      {back && (
        <View style={[ui.card, { borderColor: back === "success" ? C.green : C.line, backgroundColor: C.tint }]}>
          <Text style={ui.body}>
            {back === "success" ? "You're in. Stripe is confirming; your plan shows here within a minute. If you started a free trial, nothing is charged for 7 days." : "Checkout canceled. Nothing was charged."}
          </Text>
          {/* a new desk that stopped at the plan step picks up where setup left off */}
          {back === "success" && !nav.profile.agents_ran_at && (
            <Pressable style={[ui.button, { marginTop: 10 }]} onPress={() => nav.go({ tab: "first" })} accessibilityRole="button">
              <Text style={ui.buttonText}>Find my first deal</Text>
            </Pressable>
          )}
        </View>
      )}

      {s === null && !err && <ActivityIndicator color={C.gold} />}
      {err && <Text style={ui.error}>{err}</Text>}

      {s && s.subscribed && (
        <View style={[ui.card, { gap: 8 }]}>
          <Text style={ui.label}>Your plan</Text>
          <Text style={[ui.body, { fontWeight: "800", fontSize: 18 }]}>{s.founder ? "Founder" : planName(s.plan)}</Text>
          <Text style={ui.note}>{STATUS[s.status ?? ""] ?? s.status}</Text>
          {s.founder && <Text style={ui.note}>Your Founder price is locked for life as long as your subscription stays active.</Text>}
          {web ? (
            <Pressable style={[ui.ghost, busy && { opacity: 0.6 }]} onPress={() => go(openPortal)} disabled={busy} accessibilityRole="button">
              {busy ? <ActivityIndicator color={C.gold} /> : <Text style={ui.ghostText}>Manage billing</Text>}
            </Pressable>
          ) : (
            <Text style={ui.note}>Manage your plan on the web at acqdesk.app.</Text>
          )}
          {s.status === "active" && (
            <View style={{ gap: 6, marginTop: 6 }}>
              <Text style={ui.label}>Need a break? Pause instead of canceling</Text>
              <Text style={ui.note}>Pause for up to {PAUSE_MAX_MONTHS} months. You aren't billed and your agents stop; your {s.founder ? "Founder price and seat are" : "price is"} kept. Resume any time.</Text>
              <View style={[ui.row, { gap: 6 }]}>
                {([1, 2, 3] as const).map((m) => (
                  <Pressable key={m} onPress={() => setMonths(m)} style={[ui.ghost, ui.small, { flex: 1 }, months === m && { borderColor: C.green, backgroundColor: C.green }]} accessibilityRole="radio" accessibilityState={{ selected: months === m }}>
                    <Text style={[ui.ghostText, months === m && { color: C.bg }]}>{m} month{m > 1 ? "S" : ""}</Text>
                  </Pressable>
                ))}
              </View>
              {months && (
                <Pressable style={[ui.button, busy && { opacity: 0.6 }]} onPress={() => act(() => pausePlan(months))} disabled={busy} accessibilityRole="button">
                  {busy ? <ActivityIndicator color={C.bg} /> : <Text style={ui.buttonText}>Pause for {months} month{months > 1 ? "S" : ""}</Text>}
                </Pressable>
              )}
            </View>
          )}
        </View>
      )}

      {s && s.status === "paused" && (
        <View style={[ui.card, { gap: 8 }]}>
          <Text style={ui.label}>Your plan is paused</Text>
          <Text style={ui.body}>{s.pausedUntil ? pausedLine(s.pausedUntil, s.founder) : "Your plan is paused. Your agents are stopped and you aren't billed."}</Text>
          <Pressable style={[ui.button, busy && { opacity: 0.6 }]} onPress={() => act(resumePlan)} disabled={busy} accessibilityRole="button">
            {busy ? <ActivityIndicator color={C.bg} /> : <Text style={ui.buttonText}>Resume now</Text>}
          </Pressable>
        </View>
      )}

      {s && !s.subscribed && s.comped && (
        <View style={[ui.card, { gap: 6 }]}>
          <Text style={ui.label}>Your plan</Text>
          <Text style={ui.body}>Your account is comped: your agents stay on at no charge.</Text>
        </View>
      )}

      {s && !s.subscribed && !s.comped && s.status !== "paused" && (
        <View style={[ui.card, { gap: 10 }]}>
          <Text style={ui.label}>Start your 7-day free trial</Text>
          <Text style={ui.note}>
            Acq.Desk is the full eight-agent desk. Acq.Desk Pro adds priority agent runs, Bulk analyze, buyer intros, CSV export and 5 seats for {usd(s.prices.desk_pro_monthly ?? 30000)}/month. Both start with 7 days free: your card is taken at checkout and charged on day 8 unless you cancel.
          </Text>
          {founder ? (
            <Text style={ui.note}>
              {s.founderSeatsLeft} of 100 Founder seats left. The first 100 monthly subscribers keep {usd(s.prices.founder_monthly)}/month for life while the subscription stays active. Founder pricing is monthly only. After that, Acq.Desk is {usd(s.prices.standard_monthly)}/month.
            </Text>
          ) : (
            <Text style={ui.note}>All 100 Founder seats are taken. Acq.Desk is {usd(s.prices.standard_monthly)}/month.</Text>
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
                {busy ? <ActivityIndicator color={C.bg} /> : <Text style={ui.buttonText}>{founder ? `Acq.desk Founder · ${usd(s.prices.founder_monthly)}/mo after 7 free days` : `Acq.desk · ${usd(price)}/mo after 7 free days`}</Text>}
              </Pressable>
              <Pressable style={[ui.ghost, busy && { opacity: 0.6 }]} onPress={() => go(() => startCheckout("desk_pro"))} disabled={busy} accessibilityRole="button">
                <Text style={ui.ghostText}>Acq.desk Pro · {usd(s.prices.desk_pro_monthly ?? 30000)}/mo after 7 free days</Text>
              </Pressable>
              <Text style={[ui.note, { fontSize: 12 }]}>One free trial per account. If you've had a plan before, checkout starts billing right away.</Text>
            </View>
          ) : (
            <Text style={ui.body}>Subscribe on the web at acqdesk.app, then sign in here.</Text>
          )}
          <Text style={ui.note}>
            Your plan renews every month at the price shown, plus tax, until you cancel. Cancel anytime from Manage billing and keep access through the period you paid for. Past charges aren't refunded except where the law requires it or we billed you by mistake. Payments are handled by Stripe.
          </Text>
          {web && (
            <Pressable accessibilityRole="link" onPress={() => window.open("/terms#billing", "_blank")}>
              <Text style={[ui.note, { color: C.gold, fontWeight: "700", textDecorationLine: "underline" }]}>Full billing terms</Text>
            </Pressable>
          )}
        </View>
      )}
    </View>
  );
}
