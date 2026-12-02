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
const when = (iso: string | null) =>
  iso ? new Date(iso).toLocaleString("en-US", { timeZone: "America/Chicago", month: "long", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" }) + " Central" : "soon";
const STATUS: Record<string, string> = {
  active: "Active",
  trialing: "Active",
  past_due: "Payment past due: update your card in Manage billing",
  canceled: "Canceled",
  unpaid: "Unpaid",
  incomplete: "Waiting on payment",
  incomplete_expired: "Checkout didn't finish",
};

/**
 * PLAN & BILLING. Checkout is web only (Stripe Checkout; Stripe handles tax); the phone app has no buy button.
 * Founder: the first 100 monthly subscribers keep $100/mo for life while active. Standard: $149/mo.
 * Custom markets are $3,000/yr and are not sold here.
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
          track("Purchase", { currency: "USD", value: cents / 100, content_name: status.founder ? "Founder" : "Standard" });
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

      {back && (
        <View style={[ui.card, { borderColor: back === "success" ? C.green : C.line, backgroundColor: C.tint }]}>
          <Text style={ui.body}>
            {back === "success" ? "Thanks for subscribing. Stripe is confirming your payment; your plan shows here within a minute." : "Checkout canceled. Nothing was charged."}
          </Text>
        </View>
      )}

      {s === null && !err && <ActivityIndicator color={C.gold} />}
      {err && <Text style={ui.error}>{err}</Text>}

      {s && s.subscribed && (
        <View style={[ui.card, { gap: 8 }]}>
          <Text style={ui.label}>YOUR PLAN</Text>
          <Text style={[ui.body, { fontWeight: "800", fontSize: 18 }]}>{s.founder ? "Founder" : "Standard"}</Text>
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
          <Text style={ui.label}>{founder ? "FOUNDER PRICE" : "STANDARD PRICE"}</Text>
          <Text style={{ color: C.ink, fontSize: 34, fontWeight: "800" }}>
            {usd(price)}
            <Text style={{ color: C.muted, fontSize: 16, fontWeight: "600" }}> / month</Text>
          </Text>
          {founder ? (
            <Text style={ui.note}>
              {s.founderSeatsLeft} of 100 Founder seats left. The first 100 monthly subscribers keep {usd(s.prices.founder_monthly)}/month for life while the subscription stays active. Founder pricing is monthly only. After that, Standard is {usd(s.prices.standard_monthly)}/month.
            </Text>
          ) : (
            <Text style={ui.note}>All 100 Founder seats are taken. Standard is {usd(s.prices.standard_monthly)}/month.</Text>
          )}
          <Text style={ui.note}>
            Custom markets and custom business solutions are {usd(s.prices.custom_annual)} a year.
            {web ? (
              <Text style={{ color: C.gold, fontWeight: "700" }} onPress={() => window.open("mailto:hello@acqdesk.app", "_self")}>
                {" "}
                Email hello@acqdesk.app.
              </Text>
            ) : (
              " Email hello@acqdesk.app."
            )}
          </Text>

          {!s.gate.open ? (
            <Text style={[ui.body, { color: C.steel }]}>
              {s.gate.reason === "waitlist_only"
                ? `Right now only waitlist members can subscribe. Everyone else can from ${when(s.gate.opensAt)}.`
                : s.waitlistHeadStart
                  ? `Subscriptions open ${when(s.gate.opensAt)}. You're on the waitlist, so you get in 24 hours before everyone else.`
                  : `Subscriptions open ${when(s.gate.opensAt)}. Waitlist members get in 24 hours early.`}
            </Text>
          ) : web ? (
            <Pressable style={[ui.button, busy && { opacity: 0.6 }]} onPress={() => go(() => startCheckout())} disabled={busy} accessibilityRole="button">
              {busy ? <ActivityIndicator color={C.bg} /> : <Text style={ui.buttonText}>SUBSCRIBE</Text>}
            </Pressable>
          ) : (
            <Text style={ui.body}>Subscribe on the web at acqdesk.app, then sign in here.</Text>
          )}
          <Text style={[ui.note, { fontSize: 12 }]}>Payments are handled by Stripe. Cancel anytime from Manage billing.</Text>
        </View>
      )}
    </View>
  );
}
