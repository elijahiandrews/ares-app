import { useEffect, useState } from "react";
import { ActivityIndicator, Platform, Pressable, Text, View } from "react-native";
import { useNav } from "../nav";
import { C, ui } from "../theme";
import { billingStatus, cancelHome, keepHome, openPortal, pausePlan, resumePlan, startCheckout, type BillingStatus } from "../billing";
import { HOME_MIN_MONTHS, PAUSE_MAX_MONTHS, pausedLine } from "@ares/engine/src/billing";
import { track } from "../pixel";
import { Feather } from "@expo/vector-icons";
import { PageHeader, Segmented } from "../PageHeader";
import UpgradeCard from "./UpgradeCard";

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
const PLAN_NAMES: Record<string, string> = { explore: "Explore", home: "Homebuyer", starter: "Starter", desk: "Acq.Desk", desk_pro: "Acq.Desk Pro", custom: "Custom" };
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
 * Dec 23: Desk ($100/mo, Founder $75/mo for the first 100) and Desk Pro ($150/mo), each with a 7-day free
 * trial (card at checkout, charged on day 8 unless cancelled; one trial per account). No free plan or Custom.
 * Homebuyer ($50/mo) has the same trial, then a 3-month minimum from the first charge: inside it, canceling is a button here, not the portal's.
 */
export default function Billing() {
  const nav = useNav();
  // Homebuyer-mode accounts are offered the Homebuyer plan and nothing else (engine checkoutPlanProblem)
  const homebuyer = nav.profile.mode === "homebuyer";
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

  // Homebuyer's minimum: when it ends, and the way out that respects it
  const homeTerm = s?.home && (s.home.inMinimum || s.home.endsAt) ? (
    <View style={{ gap: 8, alignItems: "flex-start" }}>
      <Text style={ui.note}>
        {s.home.endsAt
          ? `Your plan ends ${when(s.home.endsAt)}. It keeps billing monthly until then, and nothing is charged after.`
          : `Your ${HOME_MIN_MONTHS}-month minimum ends ${when(s.home.minimumEndsAt)}. If you cancel before then, your plan ends on that date.`}
      </Text>
      <Pressable style={[ui.ghost, { paddingVertical: 12, paddingHorizontal: 22 }, busy && { opacity: 0.6 }]} onPress={() => act(s.home!.endsAt ? keepHome : cancelHome)} disabled={busy} accessibilityRole="button">
        <Text style={ui.ghostText}>{s.home.endsAt ? "Keep my plan" : "Cancel when the minimum ends"}</Text>
      </Pressable>
    </View>
  ) : null;

  // a Homebuyer moves up here; paused and past-due plans are sorted out first, and the server refuses them too
  const upgrade = web && s?.plan === "home" && s.subscribed && s.status !== "past_due" ? <UpgradeCard s={s} done={() => void reload()} /> : null;

  if (nav.wide) {
    // the wide layout, to the redesign's mockup: the plan in one sentence, the plan tile on the left, pause and billing facts on the right
    const tile = [ui.card, { borderRadius: 28, padding: 24, gap: 10 }];
    const hero = [ui.card, { borderRadius: 28, padding: 28, gap: 10, backgroundColor: C.hero, borderColor: C.heroLine }];
    const h2 = { color: C.ink, fontSize: 20, fontWeight: "700" as const };
    const pro = s?.plan === "desk_pro";
    const name = s ? (s.founder ? "Acq.Desk Founder" : planName(s.plan)) : "";
    const cents = s ? (s.founder ? s.prices.founder_monthly : pro ? s.prices.desk_pro_monthly : s.plan === "home" ? s.prices.home_monthly : s.plan === "desk" || !s.plan ? s.prices.standard_monthly : undefined) : undefined;
    const has = pro
      ? ["All eight agents, on every deal", "5 seats, each Acquisitions or Viewer", "Bulk analyze, up to 500 addresses a list", "Buyer intros on deals under contract", "CSV export and priority agent runs"]
      : s?.plan === "home"
        ? ["7 address checks a day", "Scout in 3 ZIP codes", "Morning brief and closing checklists"]
        : ["All eight agents, on every deal", "Your buy box, max offers and follow-ups", "Texts and calls kept on each deal"];
    const member = nav.profile.team?.role === "member";
    const title = !s
      ? "Plan and billing."
      : s.status === "paused"
        ? "Your plan is paused."
        : s.subscribed
          ? `You are on ${name}.`
          : s.comped
            ? "Your account is comped."
            : s.agentsOn === false
              ? "Your agents are off."
              : "Start your 7-day free trial.";
    const sub = !s
      ? undefined
      : s.status === "paused"
        ? s.pausedUntil ? pausedLine(s.pausedUntil, s.founder) : "Your agents are stopped and you aren't billed."
        : s.subscribed
          ? `${STATUS[s.status ?? ""] ?? s.status ?? ""}.${s.agentsOn === true ? " Your agents are on." : ""}`
          : s.comped
            ? "Your agents stay on at no charge."
            : homebuyer ? `Homebuyer starts with 7 days free, then has a ${HOME_MIN_MONTHS}-month minimum. One free trial per account.` : "Start your 7-day free trial to turn your agents on. One free trial per account.";
    const badge = (t: string) => (
      <View style={{ paddingVertical: 4, paddingHorizontal: 10, borderRadius: 999, backgroundColor: C.fill }}>
        <Text style={{ color: C.onFill, fontSize: 11, fontWeight: "800", letterSpacing: 0.6 }}>{t}</Text>
      </View>
    );
    const terms = (
      <Pressable accessibilityRole="link" onPress={() => window.open("/terms#billing", "_blank")} style={{ alignSelf: "flex-start" }}>
        <Text style={{ color: C.gold, fontSize: 14, fontWeight: "600" }}>Full billing terms</Text>
      </Pressable>
    );
    return (
      <View style={{ gap: 24 }}>
        <PageHeader
          above={
            <View style={{ flexDirection: "row", gap: 6 }}>
              <Pressable onPress={() => nav.go({ tab: "me" })} accessibilityRole="link" hitSlop={8}>
                <Text style={{ color: C.gold, fontSize: 13, fontWeight: "600" }}>Settings</Text>
              </Pressable>
              <Text style={{ color: C.muted, fontSize: 13, fontWeight: "600" }}>/ Plan and billing</Text>
            </View>
          }
          title={title}
          sub={sub}
        />
        {member && (
          <View style={tile}>
            <Text style={ui.body}>You're on {nav.profile.team!.owner_email ?? "the account owner"}'s desk. The owner's plan covers you, and the owner handles billing.</Text>
          </View>
        )}
        {back && (
          <View style={[tile, { borderColor: back === "success" ? C.green : C.line, backgroundColor: C.tint }]}>
            <Text style={ui.body}>
              {back === "success" ? "You're in. Stripe is confirming; your plan shows here within a minute. If you started a free trial, nothing is charged for 7 days." : "Checkout canceled. Nothing was charged."}
            </Text>
            {back === "success" && !nav.profile.agents_ran_at && (
              <Pressable style={[ui.button, { alignSelf: "flex-start", paddingHorizontal: 24 }]} onPress={() => nav.go({ tab: "first" })} accessibilityRole="button">
                <Text style={ui.buttonText}>Find my first deal</Text>
              </Pressable>
            )}
          </View>
        )}
        {s === null && !err && <ActivityIndicator color={C.gold} />}
        {err && <Text style={ui.error}>{err}</Text>}
        {s && (
          <View style={{ flexDirection: "row", gap: 16, alignItems: "flex-start" }}>
            <View style={{ flex: 1.4, minWidth: 0, gap: 16 }}>
              {s.subscribed && (
                <View style={hero}>
                  <View style={[ui.between, { alignItems: "center" }]}>
                    <Text style={{ color: C.muted, fontSize: 13, fontWeight: "600" }}>Your plan</Text>
                    {badge(s.status === "active" ? "ACTIVE" : s.status === "trialing" ? "FREE TRIAL" : s.status === "past_due" ? "PAST DUE" : (s.status ?? "").toUpperCase())}
                  </View>
                  <Text style={{ color: C.ink, fontSize: 26, fontWeight: "700", letterSpacing: -0.6, marginTop: 6 }}>{name}</Text>
                  {cents != null && (
                    <View style={{ flexDirection: "row", alignItems: "flex-end", gap: 8 }}>
                      <Text style={{ color: C.ink, fontSize: 68, lineHeight: 70, fontWeight: "800", letterSpacing: -2.6 }}>{usd(cents)}</Text>
                      <Text style={{ color: C.muted, fontSize: 16, paddingBottom: 10 }}>a month</Text>
                    </View>
                  )}
                  <View style={{ gap: 6, marginVertical: 6 }}>
                    {has.map((t) => (
                      <View key={t} style={{ flexDirection: "row", gap: 10, alignItems: "center" }}>
                        <Feather name="check" size={16} color={C.gold} />
                        <Text style={{ color: C.ink, fontSize: 15 }}>{t}</Text>
                      </View>
                    ))}
                  </View>
                  {s.founder && <Text style={ui.note}>Your Founder price is locked for life as long as your subscription stays active.</Text>}
                  <Pressable style={[ui.button, { alignSelf: "flex-start", paddingHorizontal: 24 }, busy && { opacity: 0.6 }]} onPress={() => go(openPortal)} disabled={busy} accessibilityRole="button">
                    {busy ? <ActivityIndicator color={C.onFill} /> : <Text style={ui.buttonText}>Manage billing</Text>}
                  </Pressable>
                  <Text style={ui.note}>{s.home?.inMinimum ? "Change your card in Manage billing." : "Change your card, switch plans, see invoices or cancel in Manage billing."}</Text>
                  {homeTerm}
                </View>
              )}
              {s.status === "paused" && (
                <View style={hero}>
                  <Text style={{ color: C.muted, fontSize: 13, fontWeight: "600" }}>Your plan is paused</Text>
                  <Text style={ui.body}>{s.pausedUntil ? pausedLine(s.pausedUntil, s.founder) : "Your plan is paused. Your agents are stopped and you aren't billed."}</Text>
                  <Pressable style={[ui.button, { alignSelf: "flex-start", paddingHorizontal: 24 }, busy && { opacity: 0.6 }]} onPress={() => act(resumePlan)} disabled={busy} accessibilityRole="button">
                    {busy ? <ActivityIndicator color={C.onFill} /> : <Text style={ui.buttonText}>Resume now</Text>}
                  </Pressable>
                </View>
              )}
              {!s.subscribed && s.comped && (
                <View style={hero}>
                  <Text style={{ color: C.muted, fontSize: 13, fontWeight: "600" }}>Your plan</Text>
                  <Text style={{ color: C.ink, fontSize: 40, lineHeight: 46, fontWeight: "800", letterSpacing: -1.4 }}>Comped</Text>
                  <Text style={ui.body}>Your account is comped: your agents stay on at no charge.</Text>
                </View>
              )}
              {!s.subscribed && !s.comped && s.status !== "paused" && (
                <View style={hero}>
                  <Text style={h2}>Start your 7-day free trial</Text>
                  <Text style={ui.body}>
                    {homebuyer ? (
                      <>Homebuyer is for buying a home to live in: 7 address checks a day, Scout in 3 ZIP codes, the morning brief and closing checklists. It starts with 7 days free: cancel before they end and you pay nothing. After that there is a {HOME_MIN_MONTHS}-month minimum: your card is charged {usd(s.prices.home_monthly ?? 5000)} on day 8 and every month after, for at least {HOME_MIN_MONTHS} months ({usd((s.prices.home_monthly ?? 5000) * HOME_MIN_MONTHS)} in all, plus tax), then until you cancel.</>
                    ) : (
                      <>Acq.Desk is the full eight-agent desk. Acq.Desk Pro adds priority agent runs, Bulk analyze, buyer intros, CSV export and 5 seats for {usd(s.prices.desk_pro_monthly ?? 15000)} a month. Both start with 7 days free: your card is charged when they end, unless you cancel first.</>
                    )}
                  </Text>
                  {!homebuyer && <Text style={ui.note}>
                    {founder
                      ? `${s.founderSeatsLeft} of 100 Founder seats left. The first 100 monthly subscribers keep ${usd(s.prices.founder_monthly)} a month for life while the subscription stays active. After that, Acq.Desk is ${usd(s.prices.standard_monthly)} a month.`
                      : `All 100 Founder seats are taken. Acq.Desk is ${usd(s.prices.standard_monthly)} a month.`}
                  </Text>}
                  {!s.gate.open ? (
                    <Text style={[ui.body, { color: C.steel }]}>
                      {s.gate.reason === "waitlist_only"
                        ? `Right now only waitlist members can subscribe. Everyone else can from ${when(s.gate.opensAt)}.`
                        : s.waitlistHeadStart
                          ? `Subscriptions open ${when(s.gate.opensAt)}. You're on the waitlist, so you get in 24 hours before everyone else.`
                          : `Subscriptions open ${when(s.gate.opensAt)}. Waitlist members get in 24 hours early.`}
                    </Text>
                  ) : (
                    <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
                      <Pressable style={[ui.button, { paddingHorizontal: 24 }, busy && { opacity: 0.6 }]} onPress={() => go(() => startCheckout(homebuyer ? "home" : "desk"))} disabled={busy} accessibilityRole="button">
                        {busy ? <ActivityIndicator color={C.onFill} /> : <Text style={ui.buttonText}>{homebuyer ? `Homebuyer, ${usd(s.prices.home_monthly ?? 5000)} a month after 7 free days, ${HOME_MIN_MONTHS}-month minimum` : founder ? `Acq.Desk Founder, ${usd(s.prices.founder_monthly)} a month after 7 free days` : `Acq.Desk, ${usd(price)} a month after 7 free days`}</Text>}
                      </Pressable>
                      {!homebuyer && (
                        <Pressable style={[ui.ghost, { paddingVertical: 14, paddingHorizontal: 24, backgroundColor: C.card }, busy && { opacity: 0.6 }]} onPress={() => go(() => startCheckout("desk_pro"))} disabled={busy} accessibilityRole="button">
                          <Text style={ui.ghostText}>Acq.Desk Pro, {usd(s.prices.desk_pro_monthly ?? 15000)} a month after 7 free days</Text>
                        </Pressable>
                      )}
                    </View>
                  )}
                  <Text style={[ui.note, { fontSize: 12 }]}>One free trial per account. If you've had a plan before, checkout starts billing right away.</Text>
                </View>
              )}
            </View>
            <View style={{ flex: 1, minWidth: 0, gap: 16 }}>
              {upgrade}
              {s.subscribed && s.status === "active" && !s.home?.inMinimum && (
                <View style={tile}>
                  <Text style={h2}>Need a break? Pause instead of canceling.</Text>
                  <Text style={ui.note}>Pause for 1 to {PAUSE_MAX_MONTHS} months. You keep your {s.founder ? "Founder price and seat" : "price"}, your agents stop, and you aren't billed. Resume any time.</Text>
                  <Segmented options={[["1", "1 month"], ["2", "2 months"], ["3", "3 months"]] as const} value={String(months ?? 1)} onChange={(k) => setMonths(Number(k) as 1 | 2 | 3)} />
                  <Pressable style={[ui.ghost, { alignSelf: "flex-start", paddingVertical: 12, paddingHorizontal: 22 }, busy && { opacity: 0.6 }]} onPress={() => act(() => pausePlan(months ?? 1))} disabled={busy} accessibilityRole="button">
                    {busy ? <ActivityIndicator color={C.gold} /> : <Text style={ui.ghostText}>Pause my plan for {months ?? 1} month{(months ?? 1) > 1 ? "s" : ""}</Text>}
                  </Pressable>
                </View>
              )}
              <View style={tile}>
                <Text style={h2}>Billing</Text>
                <Text style={ui.note}>
                  Your plan renews every month at the price shown, plus tax, until you cancel. {homebuyer ? `Homebuyer has a ${HOME_MIN_MONTHS}-month minimum after the free trial; once it's met, cancel anytime from Manage billing` : "Cancel anytime from Manage billing"} and keep access through the period you paid for. Past charges aren't refunded except where the law requires it or we billed you by mistake. Payments are handled by Stripe.
                </Text>
                {s.subscribed && <Text style={ui.note}>Your card and invoices are in Manage billing, on Stripe's page.</Text>}
                {terms}
              </View>
            </View>
          </View>
        )}
      </View>
    );
  }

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
          {web && homeTerm}
          {s.status === "active" && !s.home?.inMinimum && (
            <View style={{ gap: 6, marginTop: 6 }}>
              <Text style={ui.label}>Need a break? Pause instead of canceling</Text>
              <Text style={ui.note}>Pause for up to {PAUSE_MAX_MONTHS} months. You aren't billed and your agents stop; your {s.founder ? "Founder price and seat are" : "price is"} kept. Resume any time.</Text>
              <View style={[ui.row, { gap: 6 }]}>
                {([1, 2, 3] as const).map((m) => (
                  <Pressable key={m} onPress={() => setMonths(m)} style={[ui.ghost, ui.small, { flex: 1 }, months === m && { borderColor: C.green, backgroundColor: C.fill }]} accessibilityRole="radio" accessibilityState={{ selected: months === m }}>
                    <Text style={[ui.ghostText, months === m && { color: C.onFill }]}>{m} month{m > 1 ? "s" : ""}</Text>
                  </Pressable>
                ))}
              </View>
              {months && (
                <Pressable style={[ui.button, busy && { opacity: 0.6 }]} onPress={() => act(() => pausePlan(months))} disabled={busy} accessibilityRole="button">
                  {busy ? <ActivityIndicator color={C.onFill} /> : <Text style={ui.buttonText}>Pause for {months} month{months > 1 ? "s" : ""}</Text>}
                </Pressable>
              )}
            </View>
          )}
        </View>
      )}

      {upgrade}

      {s && s.status === "paused" && (
        <View style={[ui.card, { gap: 8 }]}>
          <Text style={ui.label}>Your plan is paused</Text>
          <Text style={ui.body}>{s.pausedUntil ? pausedLine(s.pausedUntil, s.founder) : "Your plan is paused. Your agents are stopped and you aren't billed."}</Text>
          <Pressable style={[ui.button, busy && { opacity: 0.6 }]} onPress={() => act(resumePlan)} disabled={busy} accessibilityRole="button">
            {busy ? <ActivityIndicator color={C.onFill} /> : <Text style={ui.buttonText}>Resume now</Text>}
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
            {homebuyer ? (
              <>Homebuyer is for buying a home to live in: 7 address checks a day, Scout in 3 ZIP codes, the morning brief and closing checklists. It starts with 7 days free: cancel before they end and you pay nothing. After that there is a {HOME_MIN_MONTHS}-month minimum: your card is charged {usd(s.prices.home_monthly ?? 5000)} on day 8 and every month after, for at least {HOME_MIN_MONTHS} months ({usd((s.prices.home_monthly ?? 5000) * HOME_MIN_MONTHS)} in all, plus tax), then until you cancel.</>
            ) : (
              <>Acq.Desk is the full eight-agent desk. Acq.Desk Pro adds priority agent runs, Bulk analyze, buyer intros, CSV export and 5 seats for {usd(s.prices.desk_pro_monthly ?? 15000)}/month. Both start with 7 days free: your card is taken at checkout and charged on day 8 unless you cancel.</>
            )}
          </Text>
          {homebuyer ? null : founder ? (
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
              <Pressable style={[ui.button, busy && { opacity: 0.6 }]} onPress={() => go(() => startCheckout(homebuyer ? "home" : "desk"))} disabled={busy} accessibilityRole="button">
                {busy ? <ActivityIndicator color={C.onFill} /> : <Text style={ui.buttonText}>{homebuyer ? `Homebuyer · ${usd(s.prices.home_monthly ?? 5000)}/mo after 7 free days, ${HOME_MIN_MONTHS}-month minimum` : founder ? `Acq.Desk Founder · ${usd(s.prices.founder_monthly)}/mo after 7 free days` : `Acq.Desk · ${usd(price)}/mo after 7 free days`}</Text>}
              </Pressable>
              {!homebuyer && (
                <Pressable style={[ui.ghost, busy && { opacity: 0.6 }]} onPress={() => go(() => startCheckout("desk_pro"))} disabled={busy} accessibilityRole="button">
                  <Text style={ui.ghostText}>Acq.Desk Pro · {usd(s.prices.desk_pro_monthly ?? 15000)}/mo after 7 free days</Text>
                </Pressable>
              )}
              <Text style={[ui.note, { fontSize: 12 }]}>One free trial per account. If you've had a plan before, checkout starts billing right away.</Text>
            </View>
          ) : (
            <Text style={ui.body}>Subscribe on the web at acqdesk.app, then sign in here.</Text>
          )}
          <Text style={ui.note}>
            Your plan renews every month at the price shown, plus tax, until you cancel. {homebuyer ? `Homebuyer has a ${HOME_MIN_MONTHS}-month minimum after the free trial; once it's met, cancel anytime from Manage billing` : "Cancel anytime from Manage billing"} and keep access through the period you paid for. Past charges aren't refunded except where the law requires it or we billed you by mistake. Payments are handled by Stripe.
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
