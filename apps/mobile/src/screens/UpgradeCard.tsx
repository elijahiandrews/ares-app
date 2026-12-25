import { useState } from "react";
import { ActivityIndicator, Pressable, Text, View } from "react-native";
import { VERSIONS } from "@ares/engine/src/appMode";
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
  const name = q.plan === "desk_pro" ? "Acq.Desk Pro" : q.founder ? "Acq.Desk at the Founder price" : "Acq.Desk";
  return [
    q.trialing
      ? `Today: nothing. Your free trial keeps going until ${on(q.nextChargeAt)}.`
      : `Today: ${q.exact ? usd(q.dueNow) : `about ${usd(q.dueNow)} plus tax`}. That's the difference for the rest of the month you've already paid for.`,
    `${q.trialing ? "Then" : `From ${on(q.nextChargeAt)}`}: ${usd(q.monthly)} a month, plus tax, for ${name}, until you cancel.${q.founder ? " The Founder price is yours for as long as the subscription stays active." : ""}`,
    "Your 3-month Homebuyer minimum ends when you move up. Your saved homes and settings come with you.",
  ];
}

/** Homebuyer moving up to Acq.Desk (Dec 23): pick who you are, see the exact charge, then confirm. Web only, like every purchase. */
export default function UpgradeCard({ s, done }: { s: BillingStatus; done: () => void }) {
  const nav = useNav();
  const [who, setWho] = useState<"investor" | "wholesaler">("investor");
  const [q, setQ] = useState<UpgradeQuote | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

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
          <Text style={ui.body}>Move up to {q.plan === "desk_pro" ? "Acq.Desk Pro" : "Acq.Desk"}, in the {VERSIONS[who].name} version.</Text>
          {upgradeLines(q).map((t) => <Text key={t} style={{ color: C.ink, fontSize: 15, lineHeight: 22 }}>{t}</Text>)}
          <Pressable style={[ui.button, { paddingHorizontal: 24 }, busy && { opacity: 0.6 }]} onPress={confirm} disabled={busy} accessibilityRole="button">
            {busy ? <ActivityIndicator color={C.onFill} /> : <Text style={ui.buttonText}>{q.trialing ? "Move up, nothing due today" : `Move up and pay ${q.exact ? usd(q.dueNow) : `about ${usd(q.dueNow)} plus tax`} today`}</Text>}
          </Pressable>
          <Pressable style={ui.ghost} onPress={() => setQ(null)} disabled={busy} accessibilityRole="button">
            <Text style={ui.ghostText}>Stay on Homebuyer</Text>
          </Pressable>
        </>
      ) : (
        <>
          <Text style={ui.note}>Move your plan up to Acq.Desk: all eight agents, your max offer on every house, and the cash buyer list. Pick a plan to see the exact cost first.</Text>
          <Segmented options={[["investor", VERSIONS.investor.name], ["wholesaler", VERSIONS.wholesaler.name]] as const} value={who} onChange={setWho} />
          <Pressable style={[ui.button, { paddingHorizontal: 24 }, busy && { opacity: 0.6 }]} onPress={() => price("desk")} disabled={busy} accessibilityRole="button">
            {busy ? <ActivityIndicator color={C.onFill} /> : <Text style={ui.buttonText}>See the cost of Acq.Desk, {usd(s.prices[s.founderSeatsLeft > 0 ? "founder_monthly" : "standard_monthly"])} a month</Text>}
          </Pressable>
          <Pressable style={[ui.ghost, busy && { opacity: 0.6 }]} onPress={() => price("desk_pro")} disabled={busy} accessibilityRole="button">
            <Text style={ui.ghostText}>See the cost of Acq.Desk Pro, {usd(s.prices.desk_pro_monthly ?? 15000)} a month</Text>
          </Pressable>
        </>
      )}
      {err && <Text style={ui.error}>{err}</Text>}
    </View>
  );
}
