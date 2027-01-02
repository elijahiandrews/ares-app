import { useEffect, useState } from "react";
import { ActivityIndicator, Linking, Pressable, Text, TextInput, View } from "react-native";
import {
  analystVerdict, callGate, callScript, cityForZip, conditionSeen, currentApproval, dncClearLine, dncListedLine, DNC_BUSINESS_URL, foundNumberLine, letterMissing, lettersHtml, mailtoLink, normalizePhone, outreachAllowed, ownerLetter, ownerRoutes, publishedOwner,
  sellerEmails, senderMissing, sentLine, sequenceState, SELLER_TOUCH_DAYS, STOPPED_LINE, unseenRead, type OutreachLead,
} from "@ares/engine";
import { stateForZip } from "@ares/engine/src/coverage";
import { C, ui } from "../theme";
import { addFollowup, addParty, leadForDeal, lettersMailed, logEvent, numberNotes, stopLetters, type DealEvent, type DealRow, type Mode, type Party } from "../data";
import { saveSender } from "../intros";
import { useNav } from "../nav";
import { nicePhone } from "../format";
import CallerCard from "./CallerCard";
import SenderCard, { useSender } from "./SenderCard";
import { CAN_PRINT, printHtml } from "../print";
import { useScreenshotMode } from "../privacy";

/** The ceiling the user approved on this deal (the last dollar figure in the latest approval), or null. */
export function approvedCeiling(events: DealEvent[]): number | null {
  const approval = currentApproval(events);
  const m = [...(approval?.body ?? "").matchAll(/\$([\d,]+)/g)].pop();
  return m ? parseInt(m[1].replace(/,/g, ""), 10) : null;
}

/**
 * REACH THE OWNER (from the retired desk's Envoy): the call script for this house and the 4-touch seller email
 * sequence. Every email opens in the user's own mail app; nothing is sent by AcqDesk. No number in writing, ever.
 */
export default function OwnerPanel({ deal, parties, events, mode, reload, start = "call" }: { deal: DealRow; parties: Party[]; events: DealEvent[]; mode: Mode; reload: () => void; start?: "call" | "letter" | "email" | "find" }) {
  const nav = useNav();
  const letterFrom = useSender(), hide = useScreenshotMode();
  const [tab, setTab] = useState<"call" | "letter" | "email" | "find">(start);
  const [lead, setLead] = useState<(OutreachLead & { mailing?: string | null; id?: string | null }) | null>(null);
  const [found, setFound] = useState({ phone: "", source: "" });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [senderName, setSenderName] = useState(nav.profile.sender_name ?? nav.profile.full_name ?? "");
  const [senderAddress, setSenderAddress] = useState(nav.profile.sender_address ?? "");
  const [savedSender, setSavedSender] = useState({ name: nav.profile.sender_name ?? null, address: nav.profile.sender_address ?? null });

  const seller = parties.find((p) => p.role === "seller") ?? null;
  // what the whole desk knows about these numbers: a Do Not Call answer on another deal counts here too
  const foundKey = [...new Set(events.map((e) => (e.body ?? "").match(/^Owner number found \([^)]*\): (\+1\d{10})/)?.[1]).filter((x): x is string => !!x))].join(",");
  const [notes, setNotes] = useState<{ body: string | null; created_at: string }[] | null>(null);
  useEffect(() => {
    let live = true;
    setNotes(null);
    numberNotes(foundKey ? foundKey.split(",") : []).then((n) => live && setNotes(n)).catch((e) => live && setErr(e instanceof Error ? e.message : "Couldn't check that number."));
    return () => {
      live = false;
    };
  }, [foundKey, events]);
  useEffect(() => {
    leadForDeal(deal.address)
      .then((l) => setLead({ address: deal.address, zip: deal.zip, id: l?.id ?? null, owner: l?.owner ?? null, mailing: l?.owner_mailing ?? null, signals: l?.signals ?? [], sellerName: seller?.name ?? null }))
      .catch(() => setLead({ address: deal.address, zip: deal.zip, sellerName: seller?.name ?? null }));
  }, [deal.address, seller?.name]);

  if (!lead) return <ActivityIndicator color={C.gold} />;
  const outreachMode = mode === "wholesaler" ? "wholesaler" : mode === "homebuyer" ? "homebuyer" : "investor";
  const unseen = conditionSeen({ photoCount: deal.photo_paths?.length ?? 0 }, events).seen ? null : unseenRead({ arvLow: deal.arv_low, rehab: deal.rehab, level: deal.rehab_level, bid: deal.repair_bid, sqft: deal.sqft, yearBuilt: deal.year_built }, nav.profile);
  const verdict = analystVerdict({ comps: deal.answer?.valuation.renovatedComps.length ?? (deal.answer ? 0 : null), maxOffer: deal.max_offer, spread: deal.answer?.valuation.spread, ifMedium: unseen?.medium }).verdict;
  const verified = events.some((e) => e.body?.startsWith("Checked in person"));
  const ceiling = approvedCeiling(events);
  const script = callScript(lead, { mode: outreachMode, approvedMax: ceiling, verdict: verdict === "VERIFY" && !verified ? "VERIFY" : verdict, callerName: savedSender.name ?? nav.profile.full_name, unseen });

  const routes = ownerRoutes({ owner: lead.owner ?? null, ownerMailing: lead.mailing ?? null, address: deal.address, city: cityForZip(deal.zip), state: (deal.zip ? stateForZip(deal.zip) : null) ?? nav.profile.home_state ?? "MI" });
  const foundPhones = foundKey ? foundKey.split(",") : [];
  const allowed = outreachAllowed(lead);
  const sender = { name: savedSender.name, phone: nav.profile.phone, address: savedSender.address };
  const missing = senderMissing(sender);
  const emails = sellerEmails(lead, sender, outreachMode);
  const state = sequenceState(events);
  const next = state.next ? emails[state.next - 1] : null;

  const letter = lead.id ? ownerLetter([{ id: lead.id, address: deal.address, zip: deal.zip, owner: lead.owner ?? null, owner_mailing: lead.mailing ?? null, signals: lead.signals ?? [] }], letterFrom, outreachMode) : null;
  const mailed = events.filter((e) => /^Letter \d+ mailed/.test(e.body ?? "")).length;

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
  const Tab = ({ k, label }: { k: "call" | "letter" | "email" | "find"; label: string }) => (
    <Pressable onPress={() => setTab(k)} style={[ui.chip, tab === k && { backgroundColor: C.fill }]} accessibilityRole="button">
      <Text style={[ui.chipText, tab === k && { color: C.onFill }]}>{label}</Text>
    </Pressable>
  );
  const Btn = ({ text, onPress, quiet }: { text: string; onPress: () => void; quiet?: boolean }) => (
    <Pressable style={quiet ? { padding: 6 } : [ui.button, { marginTop: 6 }, busy && { opacity: 0.6 }]} onPress={onPress} disabled={busy} accessibilityRole="button">
      {busy && !quiet ? <ActivityIndicator color={C.onFill} /> : <Text style={quiet ? [ui.note, { color: C.gold }] : ui.buttonText}>{text}</Text>}
    </Pressable>
  );

  return (
    <View style={{ gap: 10 }}>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
        <Tab k="call" label="Call script" />
        {mode !== "homebuyer" && <Tab k="letter" label="Letter" />}
        <Tab k="email" label={`Emails${state.sent ? ` · ${state.sent}/4` : ""}`} />
        <Tab k="find" label="Find the owner" />
      </View>

      {tab === "find" ? (
        <View style={{ gap: 8 }}>
          <Text style={ui.note}>Free routes only. {lead.owner && !publishedOwner(lead.owner) ? "This county doesn't publish the owner's name. Here's where to find it." : lead.owner ? `Owner on the county record: ${lead.owner}.` : "No owner on file for this house yet: Scout's lead has it when the house came from a scan."}</Text>
          {routes.map((r) => (
            <View key={r.label} style={{ gap: 2 }}>
              {r.url ? (
                <Pressable onPress={() => Linking.openURL(r.url!).catch(() => setErr("Couldn't open that link."))} accessibilityRole="link">
                  <Text style={[ui.body, { color: C.gold, fontWeight: "700" }]}>{r.label} ↗</Text>
                </Pressable>
              ) : (
                <Text style={[ui.body, { fontWeight: "700" }]}>{r.label}: {r.value}</Text>
              )}
              <Text style={ui.note}>{r.why}</Text>
            </View>
          ))}
          <Text style={ui.label}>Found a number?</Text>
          <TextInput accessibilityLabel="Phone" style={ui.input} placeholder="Phone" placeholderTextColor={C.muted} keyboardType="phone-pad" value={found.phone} onChangeText={(t) => setFound({ ...found, phone: t })} />
          <TextInput accessibilityLabel="Where you found it" style={ui.input} placeholder="Where you found it (e.g. company website)" placeholderTextColor={C.muted} value={found.source} onChangeText={(t) => setFound({ ...found, source: t })} />
          <Btn
            text="Save the number"
            onPress={() =>
              run(async () => {
                if (!normalizePhone(found.phone)) throw new Error("Type a 10-digit U.S. phone number.");
                if (!found.source.trim()) throw new Error("Say where you found it, so the record shows its source.");
                await logEvent(deal.id, { kind: "note", agent: "envoy", party: publishedOwner(lead.owner), body: foundNumberLine(found.phone, found.source.trim()) });
                if (!parties.some((p) => p.role === "seller" && normalizePhone(p.phone ?? "") === normalizePhone(found.phone)))
                  await addParty(deal.id, { role: "seller", name: seller?.name ?? publishedOwner(lead.owner) ?? "Owner", phone: normalizePhone(found.phone), email: null });
                setFound({ phone: "", source: "" });
              })
            }
          />
          <Text style={ui.note}>A number you find is never consent to text. Before you call it, check it on the Do Not Call registry; calling stays locked until you do.</Text>
          {foundPhones.map((ph) => {
            const g = notes ? callGate(ph, [...events, ...notes]) : { ok: false, why: "Checking your other deals", found: true };
            return (
              <View key={ph} style={{ gap: 4, borderTopWidth: 1, borderColor: C.line, paddingTop: 6 }}>
                <Text style={ui.body}>{nicePhone(ph)} · {g.ok ? "DNC checked: clear, you can call" : g.why}</Text>
                {!g.ok && g.why === "DNC not checked" && (
                  <View style={{ flexDirection: "row", gap: 6, flexWrap: "wrap" }}>
                    <Btn text="Open the DNC registry ↗" quiet onPress={() => Linking.openURL(DNC_BUSINESS_URL).catch(() => {})} />
                    <Btn text="Checked: not on it" quiet onPress={() => run(() => logEvent(deal.id, { kind: "note", agent: "envoy", body: dncClearLine(ph) }))} />
                    <Btn text="Checked: it's listed" quiet onPress={() => run(() => logEvent(deal.id, { kind: "note", agent: "envoy", body: dncListedLine(ph) }))} />
                  </View>
                )}
              </View>
            );
          })}
        </View>
      ) : tab === "call" ? (
        <View style={{ gap: 8 }}>
          <CallerCard />
          <Text style={[ui.body, { fontWeight: "700" }]}>Goal: {script.goal}</Text>
          <Text style={ui.note}>{script.numberRule}</Text>
          <Text style={ui.label}>Say this</Text>
          <Text style={ui.body}>{script.opener}</Text>
          <Text style={ui.label}>Ask</Text>
          {script.questions.map((q, i) => (
            <Text key={q} style={ui.body}>{i + 1}. {q}</Text>
          ))}
          <Text style={ui.label}>If they say</Text>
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
      ) : tab === "letter" ? (
        <View style={{ gap: 8 }}>
          {state.done && state.why.startsWith("Stopped") ? <Text style={ui.note}>{state.why}</Text>
            : letterMissing(letterFrom).length ? <SenderCard />
            : !letter ? <Text style={ui.note}>{lead.mailing ? `The county's mailing address isn't complete enough to print: ${hide ? "hidden" : lead.mailing}. Look the owner up under Find the owner.` : "There's no mailing address on file for this owner. Look under Find the owner."}</Text>
            : (
              <>
                {mailed > 0 && <Text style={ui.label}>{mailed === 1 ? "1 letter mailed" : `${mailed} letters mailed`}</Text>}
                {!hide && <Text style={ui.body}>{letter.to.join("\n")}</Text>}
                {!hide && <Text style={ui.body}>{letter.body}</Text>}
                {CAN_PRINT ? <Btn text="Print the letter" onPress={() => run(() => printHtml(lettersHtml([letter], letterFrom)))} /> : <Text style={ui.note}>Open acqdesk.app on a computer to print it.</Text>}
                <Btn text="I mailed it" quiet onPress={() => run(async () => { if (!(await lettersMailed(letter.ids))) throw new Error("Nothing new to save: this owner was written to in the last day, or asked not to be."); })} />
                <Btn text="They answered or asked me not to write" quiet onPress={() => run(async () => { await logEvent(deal.id, { kind: "note", agent: "envoy", party: seller?.name ?? null, body: `${STOPPED_LINE}: the owner replied or asked not to be contacted` }); await stopLetters(deal.address); })} />
                <Text style={ui.note}>You print, sign and mail it; AcqDesk sends nothing. No price ever goes in writing. To write to many owners at once, use Leads.</Text>
              </>
            )}
        </View>
      ) : missing.length ? (
        <View style={{ gap: 8 }}>
          <Text style={ui.note}>Every seller email carries your name and mailing address (the law requires a physical address). Add {missing.join(" and ")} once:</Text>
          <TextInput accessibilityLabel="Your name" style={ui.input} placeholder="Your name" placeholderTextColor={C.muted} value={senderName} onChangeText={setSenderName} />
          <TextInput accessibilityLabel="Mailing address (street, city, state, ZIP)" style={ui.input} placeholder="Mailing address (street, city, state, ZIP)" placeholderTextColor={C.muted} value={senderAddress} onChangeText={setSenderAddress} />
          <Btn
            text="Save"
            onPress={() =>
              run(async () => {
                if (!senderName.trim() || !senderAddress.trim()) throw new Error("Add both your name and your mailing address.");
                await saveSender(nav.profile.id, senderName, senderAddress);
                setSavedSender({ name: senderName.trim(), address: senderAddress.trim() });
                // the next deal reads it from here
                nav.setProfile({ ...nav.profile, sender_name: senderName.trim(), sender_address: senderAddress.trim() });
              })
            }
          />
        </View>
      ) : state.done ? (
        <Text style={ui.note}>{state.why}</Text>
      ) : next ? (
        <View style={{ gap: 8 }}>
          <Text style={ui.label}>
            Email {next.touch} of 4 · {state.dueAt && state.dueAt.getTime() > Date.now() ? `due ${state.dueAt.toLocaleDateString("en-US", { month: "short", day: "numeric" })}` : "due now"}
          </Text>
          <Text style={[ui.body, { fontWeight: "700" }]}>Subject: {next.subject}</Text>
          <Text style={ui.body}>{next.body}</Text>
          {!seller?.email ? (
            <Text style={ui.note}>Add the seller with their email under People on this deal, then open it in your mail app.</Text>
          ) : (
            <Btn text={`Open in my mail app (${seller.email})`} onPress={() => Linking.openURL(mailtoLink(seller.email!, next.subject, next.body)).catch(() => setErr("Couldn't open your mail app."))} />
          )}
          <Btn
            text="I sent it"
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
            onPress={() => run(async () => { await logEvent(deal.id, { kind: "note", agent: "envoy", party: seller?.name ?? null, body: `${STOPPED_LINE}: the owner replied or asked not to be contacted` }); await stopLetters(deal.address); })}
          />
          <Text style={ui.note}>Envoy drafts; you send from your own email. No price or offer ever goes in writing: numbers go by phone, after you approve your max offer.</Text>
        </View>
      ) : null}
      {err && <Text style={[ui.note, { color: C.red }]}>{err}</Text>}
    </View>
  );
}
