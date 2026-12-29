import { useState } from "react";
import { ActivityIndicator, Pressable, Text, View } from "react-native";
import { VERSIONS } from "@ares/engine/src/appMode";
import { per } from "@ares/engine/src/billing";
import { quoteUpgrade, upgradePlan, type BillingStatus, type UpgradeQuote } from "../billing";
import { useNav } from "../nav";
import { Segmented } from "../PageHeader";
import type { Profile } from "../supabase";
import { C, ui } from "../theme";
import { switchAccount } from "./VersionSwitch";

const usd = (cents: number) => `$${(cents / 100).toLocaleString("en-US", { minimumFractionDigits: cents % 100 ? 2 : 0, maximumFractionDigits: 2 })}`;
const on = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString("en-US", { timeZone: "America/Chicago", month: "long", day: "numeric", year: "numeric" }) : "your next billing date");

/** What a quote means, in words. Everything the card will be charged is said before the button that charges it. */
export function upgradeLines(q: UpgradeQuote): string[] {
  const name = q.plan === "desk_pro" ? "Ultra" : q.founder ? "Pro at the Founder price" : "Pro";
  const each = q.interval ?? "monthly";
  const yearly = each === "annual";
  return [
    q.trialing
      ? `Today: nothing. Your free trial keeps going until ${on(q.nextChargeAt)}.`
      : `Today: ${q.exact ? usd(q.dueNow) : `about ${usd(q.dueNow)} plus tax`}. That's the difference for the rest of the ${yearly ? "year" : "month"} you've already paid for.`,
    `${q.trialing ? "Then" : `From ${on(q.nextChargeAt)}`}: ${usd(q.monthly)} ${per(each)}, plus tax, for ${name}, until you cancel.${q.founder ? " The Founder price is yours for as long as the subscription stays active." : ""}`,
    `${yearly ? "Your plan stays yearly." : "Your 3-month Starter minimum ends when you move up."} Your saved homes and settings come with you.`,
  ];
}

/** Starter (homebuyers) moving up to Pro or Ultra (Dec 23): pick who you are, see the exact charge, then confirm. Web only, like every purchase. */
export default function UpgradeCard({ s, done }: { s: BillingStatus; done: () => void }) {
  const nav = useNav();
  const [who, setWho] = useState<"investor" | "wholesaler">("investor");
  const [q, setQ] = useState<UpgradeQuote | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const each = s.interval ?? "monthly";
  const yearly = each === "annual";
  const pro = s.founderSeatsLeft > 0 ? (yearly ? s.prices.founder_annual : s.prices.founder_monthly) : yearly ? s.prices.standard_annual : s.prices.standard_monthly;
  const ultra = yearly ? s.prices.desk_pro_annual : s.prices.desk_pro_monthly;

  async function price(plan: "desk" | "desk_pro") {
    setBusy(true);
    setErr(null);
    try {
      setQ(await quoteUpgrade(plan));
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Couldn't get the price. Try again.");
    }
    setBusy(false);
  }
  async function confirm() {
    if (!q || busy) return;
    setBusy(true);
    setErr(null);
    try {
      const r = await upgradePlan(q);
      const profile = { ...nav.profile, plan: r.plan } as Profile;
      nav.setProfile(profile);
      done();
      // the plan has moved whatever happens here; the version can be switched again from the top bar
      await switchAccount({ ...nav, profile }, who);
    } catch (e) {
      // the price is asked for again before another try, so an old one can never be charged
      setQ(null);
      setErr(e instanceof Error ? e.message : "That didn't go through. Check your plan here before trying again.");
      done();
    }
    setBusy(false);
  }

  return (
    <View style={[ui.card, { borderRadius: nav.wide ? 28 : 24, padding: nav.wide ? 24 : 20, gap: 12 }]}>
      <Text accessibilityRole="header" style={{ color: C.ink, fontSize: 20, fontWeight: "700" }}>Buying to flip, rent or wholesale?</Text>
      {q ? (
        <>
          <Text style={ui.body}>Move up to {q.plan === "desk_pro" ? "Ultra" : "Pro"}, in the {VERSIONS[who].name} version.</Text>
          {upgradeLines(q).map((t) => <Text key={t} style={{ color: C.ink, fontSize: 15, lineHeight: 22 }}>{t}</Text>)}
          <Pressable style={[ui.button, { paddingHorizontal: 24 }, busy && { opacity: 0.6 }]} onPress={confirm} disabled={busy} accessibilityRole="button">
            {busy ? <ActivityIndicator color={C.onFill} /> : <Text style={ui.buttonText}>{q.trialing ? "Move up, nothing due today" : `Move up and pay ${q.exact ? usd(q.dueNow) : `about ${usd(q.dueNow)} plus tax`} today`}</Text>}
          </Pressable>
          <Pressable style={ui.ghost} onPress={() => setQ(null)} disabled={busy} accessibilityRole="button">
            <Text style={ui.ghostText}>Stay on Starter</Text>
          </Pressable>
        </>
      ) : (
        <>
          <Text style={ui.note}>Move your plan up to Pro: all eight agents, your max offer on every house, and the cash buyer list. Pick a plan to see the exact cost first.</Text>
          <Segmented options={[["investor", VERSIONS.investor.name], ["wholesaler", VERSIONS.wholesaler.name]] as const} value={who} onChange={setWho} />
          <Pressable style={[ui.button, { paddingHorizontal: 24 }, busy && { opacity: 0.6 }]} onPress={() => price("desk")} disabled={busy} accessibilityRole="button">
            {busy ? <ActivityIndicator color={C.onFill} /> : <Text style={ui.buttonText}>See the cost of Pro, {usd(pro ?? 0)} {per(each)}</Text>}
          </Pressable>
          <Pressable style={[ui.ghost, busy && { opacity: 0.6 }]} onPress={() => price("desk_pro")} disabled={busy} accessibilityRole="button">
            <Text style={ui.ghostText}>See the cost of Ultra, {usd(ultra ?? 0)} {per(each)}</Text>
          </Pressable>
        </>
      )}
      {err && <Text style={ui.error}>{err}</Text>}
    </View>
  );
}
