import { useEffect, useState } from "react";
import { ActivityIndicator, Linking, Pressable, Text, TextInput, View } from "react-native";
import {
  analystVerdict, callScript, mailtoLink, outreachAllowed, sellerEmails, senderMissing, sentLine, sequenceState, SELLER_TOUCH_DAYS, STOPPED_LINE,
  type OutreachLead,
} from "@ares/engine";
import { C, ui } from "../theme";
import { addFollowup, leadForDeal, logEvent, type DealEvent, type DealRow, type Mode, type Party } from "../data";
import { saveSender } from "../intros";
import { useNav } from "../nav";

/** The ceiling the user approved on this deal (the last dollar figure in the latest approval), or null. */
export function approvedCeiling(events: DealEvent[]): number | null {
  const approval = [...events]
    .sort((x, y) => y.created_at.localeCompare(x.created_at))
    .find((e) => e.kind === "offer" && (e.body?.startsWith("Max offer approved") || e.body?.startsWith("Offer range approved")));
  const m = [...(approval?.body ?? "").matchAll(/\$([\d,]+)/g)].pop();
  return m ? parseInt(m[1].replace(/,/g, ""), 10) : null;
}

/**
 * REACH THE OWNER (from the retired desk's Envoy): the call script for this house and the 4-touch seller email
 * sequence. Every email opens in the user's own mail app; nothing is sent by Acq.Desk. No number in writing, ever.
 */
export default function OwnerPanel({ deal, parties, events, mode, reload }: { deal: DealRow; parties: Party[]; events: DealEvent[]; mode: Mode; reload: () => void }) {
  const nav = useNav();
  const [tab, setTab] = useState<"call" | "email">("call");
  const [lead, setLead] = useState<OutreachLead | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [senderName, setSenderName] = useState(nav.profile.sender_name ?? nav.profile.full_name ?? "");
  const [senderAddress, setSenderAddress] = useState(nav.profile.sender_address ?? "");
  const [savedSender, setSavedSender] = useState({ name: nav.profile.sender_name ?? null, address: nav.profile.sender_address ?? null });

  const seller = parties.find((p) => p.role === "seller") ?? null;
  useEffect(() => {
    leadForDeal(deal.address)
      .then((l) => setLead({ address: deal.address, owner: l?.owner ?? null, signals: l?.signals ?? [], sellerName: seller?.name ?? null }))
      .catch(() => setLead({ address: deal.address, sellerName: seller?.name ?? null }));
  }, [deal.address, seller?.name]);

  if (!lead) return <ActivityIndicator color={C.gold} />;
  const outreachMode = mode === "wholesaler" ? "wholesaler" : mode === "homebuyer" ? "homebuyer" : "investor";
  const verdict = analystVerdict({ comps: deal.answer?.valuation.renovatedComps.length ?? (deal.answer ? 0 : null), maxOffer: deal.max_offer, spread: deal.answer?.valuation.spread }).verdict;
  const verified = events.some((e) => e.body?.startsWith("Checked in person"));
  const ceiling = approvedCeiling(events);
  const script = callScript(lead, { mode: outreachMode, approvedMax: ceiling, verdict: verdict === "VERIFY" && !verified ? "VERIFY" : verdict, callerName: savedSender.name ?? nav.profile.full_name });

  const allowed = outreachAllowed(lead);
  const sender = { name: savedSender.name, phone: nav.profile.phone, address: savedSender.address };
  const missing = senderMissing(sender);
  const emails = sellerEmails(lead, sender, outreachMode);
  const state = sequenceState(events);
  const next = state.next ? emails[state.next - 1] : null;

  const run = async (f: () => Promise<void>) => {
    setBusy(true);
    setErr(null);
    try {
      await f();
      reload();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Something went wrong. Try again.");
    } finally {
      setBusy(false);
    }
  };
  const Tab = ({ k, label }: { k: "call" | "email"; label: string }) => (
    <Pressable onPress={() => setTab(k)} style={[ui.chip, tab === k && { backgroundColor: C.gold }]} accessibilityRole="button">
      <Text style={[ui.chipText, tab === k && { color: C.bg }]}>{label}</Text>
    </Pressable>
  );
  const Btn = ({ text, onPress, quiet }: { text: string; onPress: () => void; quiet?: boolean }) => (
    <Pressable style={quiet ? { padding: 6 } : [ui.button, { marginTop: 6 }, busy && { opacity: 0.6 }]} onPress={onPress} disabled={busy} accessibilityRole="button">
      {busy && !quiet ? <ActivityIndicator color={C.bg} /> : <Text style={quiet ? [ui.note, { color: C.gold }] : ui.buttonText}>{text}</Text>}
    </Pressable>
  );

  return (
    <View style={{ gap: 10 }}>
      <View style={{ flexDirection: "row", gap: 6 }}>
        <Tab k="call" label="CALL SCRIPT" />
        <Tab k="email" label={`EMAILS${state.sent ? ` · ${state.sent}/4` : ""}`} />
      </View>

      {tab === "call" ? (
        <View style={{ gap: 8 }}>
          <Text style={[ui.body, { fontWeight: "700" }]}>Goal: {script.goal}</Text>
          <Text style={ui.note}>{script.numberRule}</Text>
          <Text style={ui.label}>SAY THIS</Text>
          <Text style={ui.body}>{script.opener}</Text>
          <Text style={ui.label}>ASK</Text>
          {script.questions.map((q, i) => (
            <Text key={q} style={ui.body}>{i + 1}. {q}</Text>
          ))}
          <Text style={ui.label}>IF THEY SAY</Text>
          {script.answers.map((a) => (
            <View key={a.q} style={{ gap: 2 }}>
              <Text style={[ui.body, { fontWeight: "700" }]}>"{a.q}"</Text>
              <Text style={ui.body}>{a.a}</Text>
            </View>
          ))}
          <Text style={ui.note}>After the call, log it on the deal (Activity) so Logger schedules the next touch.</Text>
        </View>
      ) : !allowed.ok ? (
        <Text style={ui.note}>{allowed.why}</Text>
      ) : missing.length ? (
        <View style={{ gap: 8 }}>
          <Text style={ui.note}>Every seller email carries your name and mailing address (the law requires a physical address). Add {missing.join(" and ")} once:</Text>
          <TextInput style={ui.input} placeholder="Your name" placeholderTextColor={C.muted} value={senderName} onChangeText={setSenderName} />
          <TextInput style={ui.input} placeholder="Mailing address (street, city, state, ZIP)" placeholderTextColor={C.muted} value={senderAddress} onChangeText={setSenderAddress} />
          <Btn
            text="SAVE"
            onPress={() =>
              run(async () => {
                if (!senderName.trim() || !senderAddress.trim()) throw new Error("Add both your name and your mailing address.");
                await saveSender(nav.profile.id, senderName, senderAddress);
                setSavedSender({ name: senderName.trim(), address: senderAddress.trim() });
              })
            }
          />
        </View>
      ) : state.done ? (
        <Text style={ui.note}>{state.why}</Text>
      ) : next ? (
        <View style={{ gap: 8 }}>
          <Text style={ui.label}>
            EMAIL {next.touch} OF 4 · {state.dueAt && state.dueAt.getTime() > Date.now() ? `due ${state.dueAt.toLocaleDateString("en-US", { month: "short", day: "numeric" })}` : "due now"}
          </Text>
          <Text style={[ui.body, { fontWeight: "700" }]}>Subject: {next.subject}</Text>
          <Text style={ui.body}>{next.body}</Text>
          {!seller?.email ? (
            <Text style={ui.note}>Add the seller with their email under People on this deal, then open it in your mail app.</Text>
          ) : (
            <Btn text={`OPEN IN MY MAIL APP (${seller.email})`} onPress={() => Linking.openURL(mailtoLink(seller.email!, next.subject, next.body)).catch(() => setErr("Couldn't open your mail app."))} />
          )}
          <Btn
            text="I SENT IT"
            quiet
            onPress={() =>
              run(async () => {
                await logEvent(deal.id, { kind: "email", agent: "envoy", party: seller?.name ?? null, body: `${sentLine(next.touch)}: ${next.subject}` });
                if (next.touch < 4)
                  await addFollowup(deal.id, seller?.name ?? null, `Send seller email ${next.touch + 1} of 4 for ${deal.address}`, (SELLER_TOUCH_DAYS as readonly number[])[next.touch] - (SELLER_TOUCH_DAYS as readonly number[])[next.touch - 1]);
              })
            }
          />
          <Btn
            text="They replied or asked me to stop"
            quiet
            onPress={() => run(() => logEvent(deal.id, { kind: "note", agent: "envoy", party: seller?.name ?? null, body: `${STOPPED_LINE}: the owner replied or asked not to be contacted` }))}
          />
          <Text style={ui.note}>Envoy drafts; you send from your own email. No price or offer ever goes in writing: numbers go by phone, after you approve your max offer.</Text>
        </View>
      ) : null}
      {err && <Text style={[ui.note, { color: C.red }]}>{err}</Text>}
    </View>
  );
}
