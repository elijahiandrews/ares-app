import { useCallback, useEffect, useMemo, useState } from "react";
import { ActivityIndicator, Linking, Pressable, Text, TextInput, View } from "react-native";
import { introDraft, introStageOk, mailtoLink, rankIntroBuyers, replyAction, type IntroContact, type IntroDeal } from "@ares/engine";
import { C, ui } from "../theme";
import { money, type DealRow } from "../data";
import { dealPageLink } from "../deal";
import { useNav } from "../nav";
import { useScreenshotMode } from "../privacy";
import { deskPlan, type DeskPlan } from "../bulk";
import { approveIntros, dealIntros, introContacts, markIntroSent, recordIntroReply, saveSender, stopUrl, type IntroRow } from "../intros";
import { myGmail, queueGmail, type GmailStatus } from "../gmail";
import { useVisiblePoll } from "../freshness";

type Contact = IntroContact & { unsubToken: string };

/**
 * BUYER INTROS (Buyer Engine Spec §5-6, Phase 2a; Acq.Desk Pro, Wholesaler mode). Once the deal is under contract:
 * the best-fit buyers on your list, one personal email each built on what they really bought, one approval for the
 * batch, then each email opens in your own mail app. Paste a reply and Acq.Desk sorts it (STOP stops every channel).
 */
export default function IntrosPanel({ deal }: { deal: DealRow }) {
  const nav = useNav();
  const hide = useScreenshotMode();
  const [plan, setPlan] = useState<DeskPlan | null | undefined>(undefined);
  const [contacts, setContacts] = useState<Contact[] | null>(null);
  const [intros, setIntros] = useState<IntroRow[]>([]);
  const [picked, setPicked] = useState<Record<string, boolean>>({});
  const [closeType, setCloseType] = useState<IntroDeal["closeType"]>("assignment");
  const [review, setReview] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [senderName, setSenderName] = useState(nav.profile.sender_name ?? nav.profile.full_name ?? "");
  const [senderAddress, setSenderAddress] = useState(nav.profile.sender_address ?? "");
  const [replyFor, setReplyFor] = useState<string | null>(null);
  const [replyText, setReplyText] = useState("");
  const [note, setNote] = useState<string | null>(null);
  const [gm, setGm] = useState<GmailStatus | null>(null);

  const load = useCallback(async () => {
    const [p, c, i, g] = await Promise.all([deskPlan(), introContacts().catch(() => [] as Contact[]), dealIntros(deal.id), myGmail().catch(() => null)]);
    setGm(g);
    setPlan(p);
    setContacts(c);
    setIntros(i);
  }, [deal.id]);
  useEffect(() => {
    load().catch(() => setPlan(null));
  }, [load]);
  useVisiblePoll(() => {
    if (intros.some((i) => i.status === "queued")) load().catch(() => {});
  }, 5000, [intros]);

  const fee = nav.profile.min_fee || 0;
  const price = deal.assignment_price ?? (deal.contract_price != null ? deal.contract_price + fee : null);
  const introDeal: IntroDeal | null = price
    ? {
        address: deal.address, zip: deal.zip, sqft: deal.sqft, yearBuilt: deal.year_built, arvLow: deal.arv_low, arvHigh: deal.arv_high,
        rehab: deal.rehab, price, link: dealPageLink(deal), closeType, stage: deal.stage,
      }
    : null;
  const already = useMemo(() => new Set(intros.filter((i) => i.status !== "cancelled").map((i) => i.contact_id)), [intros]);
  const ranked = useMemo(
    () => (introDeal && contacts ? rankIntroBuyers(introDeal, contacts.filter((c) => !already.has(c.id))) : []),
    [introDeal?.price, introDeal?.zip, contacts, already],
  );
  // the top 5 who can get one start ticked
  useEffect(() => {
    if (!ranked.length || Object.keys(picked).length) return;
    const start: Record<string, boolean> = {};
    ranked.filter((r) => !r.blocked).slice(0, 5).forEach((r) => (start[r.contact.id] = true));
    setPicked(start);
  }, [ranked]);

  const owner = nav.profile.team?.role !== "member";
  const sender = { name: (nav.profile.sender_name ?? "").trim(), address: (nav.profile.sender_address ?? "").trim() };
  const chosen = ranked.filter((r) => !r.blocked && picked[r.contact.id]);
  const drafts = introDeal && sender.name && sender.address
    ? chosen.map((r) => ({ r, ...introDraft(r.contact, introDeal, sender, stopUrl((r.contact as Contact).unsubToken)) }))
    : [];

  async function run(fn: () => Promise<void>) {
    setBusy(true);
    setErr(null);
    try {
      await fn();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "That didn't work. Try again.");
    } finally {
      setBusy(false);
    }
  }

  if (plan === undefined) return <ActivityIndicator color={C.gold} />;
  if (!plan?.buyer_intros) return <Text style={ui.note}>Buyer intros come with Acq.Desk Pro: personal emails to the best-fit buyers on your list, built on what they really bought.</Text>;
  if (!introStageOk(deal.stage)) return <Text style={ui.note}>Buyer intros open once this deal is under contract.</Text>;
  if (!price) return <Text style={ui.note}>Enter the contract price first (THE NUMBERS → Edit), so the intros can say what your buyer pays.</Text>;

  if (!sender.name || !sender.address) {
    if (!owner) return <Text style={ui.note}>The account owner adds the name and mailing address every intro carries. Ask them to set it here.</Text>;
    return (
      <View style={{ gap: 8 }}>
        <Text style={ui.note}>Every intro carries your name and a mailing address (street or PO box). The law requires it in emails like these.</Text>
        <TextInput accessibilityLabel="Your name or business name" style={ui.input} placeholder="Your name or business name" placeholderTextColor={C.muted} value={senderName} onChangeText={setSenderName} />
        <TextInput accessibilityLabel="Mailing address" style={ui.input} placeholder="Mailing address, like 100 Main St, Detroit, MI 48226" placeholderTextColor={C.muted} value={senderAddress} onChangeText={setSenderAddress} />
        <Pressable
          style={ui.button}
          disabled={busy || !senderName.trim() || senderAddress.trim().length < 10}
          onPress={() =>
            run(async () => {
              await saveSender(nav.profile.id, senderName, senderAddress);
              nav.setProfile({ ...nav.profile, sender_name: senderName.trim(), sender_address: senderAddress.trim() });
            })
          }
          accessibilityRole="button"
        >
          {busy ? <ActivityIndicator color={C.onFill} /> : <Text style={ui.buttonText}>Save</Text>}
        </Pressable>
        {err && <Text style={ui.error}>{err}</Text>}
      </View>
    );
  }

  const canWrite = plan.role !== "viewer";
  const waiting = intros.filter((i) => i.status === "approved" || i.status === "failed");
  const queued = intros.filter((i) => i.status === "queued");
  const sent = intros.filter((i) => i.status === "sent" || i.status === "replied");
  const blocked = ranked.filter((r) => r.blocked);

  return (
    <View style={{ gap: 10 }}>
      {waiting.length > 0 && (
        <View style={{ gap: 8 }}>
          <Text style={ui.label}>Ready to send · {waiting.length}</Text>
          {gm?.connected && canWrite ? (
            <Pressable
              style={ui.button}
              disabled={busy}
              onPress={() =>
                run(async () => {
                  const n = await queueGmail(waiting.map((i) => i.id));
                  setNote(`${n} intro${n === 1 ? "" : "s"} sending from ${gm.email}, one every 10 seconds.`);
                  await load();
                })
              }
              accessibilityRole="button"
            >
              <Text style={ui.buttonText}>Send {waiting.length} from Gmail</Text>
            </Pressable>
          ) : null}
          <Text style={ui.note}>
            {gm?.connected ? "Or open any one in your mail app." : "Each one opens in your mail app, written and addressed. Send it there, then come back. (Connect Gmail in Settings to send them all at once.)"}
          </Text>
          {waiting.map((i) => (
            <View key={i.id} style={[ui.between, { gap: 8 }]}>
              <View style={{ flex: 1 }}>
                <Text style={ui.body}>{hide ? "Buyer hidden" : i.name}</Text>
                {i.status === "failed" && <Text style={[ui.note, { color: C.red }]}>Gmail didn't send this one. Send it from your mail app or try Gmail again.</Text>}
              </View>
              {canWrite && (
                <Pressable
                  style={ui.chip}
                  disabled={busy}
                  onPress={() =>
                    run(async () => {
                      await Linking.openURL(mailtoLink(i.email, i.subject, i.body));
                      await markIntroSent(i.id);
                      await load();
                    })
                  }
                  accessibilityRole="button"
                >
                  <Text style={ui.chipText}>Open in mail</Text>
                </Pressable>
              )}
            </View>
          ))}
        </View>
      )}

      {queued.length > 0 && <Text style={ui.note}>Sending from Gmail now: {queued.length} left, one every 10 seconds.</Text>}

      {canWrite && ranked.some((r) => !r.blocked) && (
        <View style={{ gap: 8 }}>
          <Text style={ui.label}>Best-fit buyers on your list</Text>
          {ranked
            .filter((r) => !r.blocked)
            .map((r) => {
              const on = !!picked[r.contact.id];
              return (
                <Pressable
                  key={r.contact.id}
                  onPress={() => setPicked({ ...picked, [r.contact.id]: !on })}
                  accessibilityRole="checkbox"
                  accessibilityState={{ checked: on }}
                  style={[ui.row, { alignItems: "flex-start" }]}
                >
                  <View style={{ width: 20, height: 20, borderRadius: 4, borderWidth: 1, borderColor: on ? C.gold : C.line, backgroundColor: on ? C.fill : "transparent", marginTop: 2 }} />
                  <View style={{ flex: 1 }}>
                    <Text style={ui.body}>{hide ? "Buyer hidden" : r.contact.name}</Text>
                    <Text style={ui.note}>{r.why}</Text>
                  </View>
                </Pressable>
              );
            })}
          <Text style={ui.note}>How it closes:</Text>
          <View style={ui.row}>
            {(["assignment", "double_close"] as const).map((t) => (
              <Pressable key={t} style={[ui.chip, closeType === t && ui.chipOn]} onPress={() => setCloseType(t)} accessibilityRole="radio" accessibilityState={{ selected: closeType === t }}>
                <Text style={[ui.chipText, closeType === t && ui.chipOnText, closeType === t && { color: C.gold }]}>{t === "assignment" ? "Assignment" : "Double close"}</Text>
              </Pressable>
            ))}
          </View>
          {!review ? (
            <Pressable style={[ui.button, !chosen.length && { opacity: 0.6 }]} disabled={!chosen.length} onPress={() => setReview(true)} accessibilityRole="button">
              <Text style={ui.buttonText}>Review {chosen.length} intro{chosen.length === 1 ? "" : "S"}</Text>
            </Pressable>
          ) : (
            <View style={{ gap: 8 }}>
              {drafts.map((d) => (
                <View key={d.r.contact.id} style={[ui.card, { backgroundColor: C.bg }]}>
                  <Text style={ui.note}>To {hide ? "buyer" : d.r.contact.name} · {d.subject}</Text>
                  <Text style={[ui.body, { fontSize: 13 }]}>{d.body}</Text>
                </View>
              ))}
              <Text style={ui.note}>Your price in every email: {money(price)}. Nothing goes out until you send each one from your mail app.</Text>
              <Pressable
                style={ui.button}
                disabled={busy || !drafts.length}
                onPress={() =>
                  run(async () => {
                    const r = await approveIntros(deal.id, drafts.map((d) => ({ contact_id: d.r.contact.id, subject: d.subject, body: d.body })));
                    setReview(false);
                    setPicked({});
                    setNote(`${r.approved.length} intro${r.approved.length === 1 ? "" : "s"} approved${r.skipped ? ` (${r.skipped} skipped: no email, asked not to be contacted, or already sent)` : ""}. Send each one below.`);
                    await load();
                  })
                }
                accessibilityRole="button"
              >
                {busy ? <ActivityIndicator color={C.onFill} /> : <Text style={ui.buttonText}>Approve {drafts.length} intro{drafts.length === 1 ? "" : "S"}</Text>}
              </Pressable>
              <Pressable onPress={() => setReview(false)} accessibilityRole="button" style={{ alignSelf: "center" }}>
                <Text style={ui.note}>Back</Text>
              </Pressable>
            </View>
          )}
        </View>
      )}

      {contacts && contacts.length === 0 && (
        <Text style={ui.note}>No buyers on your list yet. Contacts → FIND BUYERS shows the cash buyers in your market; add them, then add each one's business email.</Text>
      )}
      {blocked.length > 0 && (
        <Text style={ui.note}>
          {blocked.filter((b) => b.blocked === "No email yet").length ? `${blocked.filter((b) => b.blocked === "No email yet").length} buyer(s) on your list need an email first (Contacts). ` : ""}
          {blocked.filter((b) => b.blocked !== "No email yet").length ? `${blocked.filter((b) => b.blocked !== "No email yet").length} asked not to be contacted.` : ""}
        </Text>
      )}

      {sent.length > 0 && (
        <View style={{ gap: 8 }}>
          <Text style={ui.label}>Sent · {sent.length}</Text>
          {sent.map((i) => (
            <View key={i.id} style={{ gap: 4 }}>
              <View style={ui.between}>
                <Text style={[ui.body, { flex: 1 }]}>{hide ? "Buyer hidden" : i.name}</Text>
                <Text style={[ui.chipText, { color: i.reply_kind === "interested" ? C.green : i.reply_kind === "stop" ? C.red : C.muted }]}>
                  {i.reply_kind ? i.reply_kind.replace(/_/g, " ") : "No reply yet"}
                </Text>
              </View>
              {i.reply_kind && <Text style={ui.note}>{replyAction(i.reply_kind)}</Text>}
              {canWrite && !i.reply_kind && (replyFor === i.id ? (
                <View style={{ gap: 6 }}>
                  <TextInput accessibilityLabel="Paste their reply" style={[ui.input, { fontSize: 14 }]} placeholder="Paste their reply" placeholderTextColor={C.muted} value={replyText} onChangeText={setReplyText} multiline />
                  <Pressable
                    style={ui.chip}
                    disabled={busy || !replyText.trim()}
                    onPress={() =>
                      run(async () => {
                        const kind = await recordIntroReply(i.id, replyText.trim());
                        setNote(replyAction(kind));
                        setReplyFor(null);
                        setReplyText("");
                        await load();
                      })
                    }
                    accessibilityRole="button"
                  >
                    <Text style={ui.chipText}>Save reply</Text>
                  </Pressable>
                </View>
              ) : (
                <Pressable onPress={() => { setReplyFor(i.id); setReplyText(""); }} accessibilityRole="button">
                  <Text style={[ui.note, { color: C.gold }]}>They replied? Paste it →</Text>
                </Pressable>
              ))}
            </View>
          ))}
        </View>
      )}

      {note && <Text style={[ui.note, { color: C.green }]}>{note}</Text>}
      {err && <Text style={ui.error}>{err}</Text>}
    </View>
  );
}
