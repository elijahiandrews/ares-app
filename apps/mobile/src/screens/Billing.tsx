import { useEffect, useState } from "react";
import { ActivityIndicator, Platform, Pressable, Text, View } from "react-native";
import { useNav } from "../nav";
import { C, ui } from "../theme";
import { billingStatus, openPortal, startCheckout, type BillingStatus } from "../billing";

/** Set once when the web app loads with ?billing=success|cancel (Stripe's return), then cleared from the URL. */
let returnedFrom: "success" | "cancel" | null = null;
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
 * Founder: the first 100 paid subscribers keep $129/mo or $1,290/yr for life while active. Standard: $199 / $1,990.
 */
export default function Billing() {
  const nav = useNav();
  const [s, setS] = useState<BillingStatus | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [period, setPeriod] = useState<"monthly" | "annual">("monthly");
  const [busy, setBusy] = useState(false);
  const [back] = useState(returnedFrom);
  const web = Platform.OS === "web";

  useEffect(() => {
    returnedFrom = null;
    billingStatus()
      .then(setS)
      .catch((e) => setErr(e instanceof Error ? e.message : "Couldn't load your plan."));
  }, [nav.version]);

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
  const key = `${founder ? "founder" : "standard"}_${period}` as const;
  const price = s ? s.prices[key] : 0;
  const yearSaves = s ? s.prices[`${founder ? "founder" : "standard"}_monthly`] * 12 - s.prices[`${founder ? "founder" : "standard"}_annual`] : 0;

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
          <View style={ui.row}>
            {(["monthly", "annual"] as const).map((k) => (
              <Pressable key={k} style={[ui.chip, period === k && ui.chipOn]} onPress={() => setPeriod(k)} accessibilityRole="radio" accessibilityState={{ selected: period === k }}>
                <Text style={ui.chipText}>{k === "monthly" ? "MONTHLY" : "ANNUAL"}</Text>
              </Pressable>
            ))}
          </View>
          <Text style={{ color: C.ink, fontSize: 34, fontWeight: "800" }}>
            {usd(price)}
            <Text style={{ color: C.muted, fontSize: 16, fontWeight: "600" }}>{period === "monthly" ? " / month" : " / year"}</Text>
          </Text>
          {period === "annual" && yearSaves > 0 && <Text style={[ui.note, { color: C.green }]}>Saves {usd(yearSaves)} a year over monthly.</Text>}
          {founder ? (
            <Text style={ui.note}>
              {s.founderSeatsLeft} of 100 Founder seats left. The first 100 subscribers keep this price for life while their subscription stays active. After that, Standard is {usd(s.prices[`standard_${period}`])}.
            </Text>
          ) : (
            <Text style={ui.note}>All 100 Founder seats are taken.</Text>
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
            <Pressable style={[ui.button, busy && { opacity: 0.6 }]} onPress={() => go(() => startCheckout(period))} disabled={busy} accessibilityRole="button">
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
