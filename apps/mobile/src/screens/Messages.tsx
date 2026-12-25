import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import AgentTag from "../AgentTag";
import { Initials, PageHeader, Segmented } from "../PageHeader";
import { ActivityIndicator, Linking, Platform, Pressable, Text, TextInput, View } from "react-native";
import { useNav } from "../nav";
import { C, ui } from "../theme";
import { ago, buyerFits, getDealRow, isBuyer, listDeals, listNetwork, modeOf, setStage, type DealRow, type NetworkContact } from "../data";
import { buyerBlast } from "@ares/engine";
import { dealPageLink } from "../deal";
import { outcomeVerb, type Outcome } from "../compose";
import { nicePhone } from "../format";
import Calls from "./Calls";
import {
  MessagesError,
  askEnvoy,
  claimNumber,
  connectDialpad,
  getNumber,
  disconnectDialpad,
  listenForMessages,
  logPhoneText,
  logReply,
  listMessages,
  listThreads,
  markRead,
  retryText,
  sendText,
  setTextOk,
  textingStatus,
  approveCampaign,
  deleteCampaign,
  listCampaigns,
  markCampaignTexted,
  saveCampaign,
  type Campaign,
  type Line,
  type Msg,
  type Thread,
} from "../messages";

/**
 * MESSAGES, run by ENVOY. Two-way texting from the user's own Acq.Desk number (Telnyx) or their Dialpad.
 * Envoy drafts every reply; nothing goes out until the user taps send. Text blasts to buyers are for wholesaler mode
 * only (investors and homebuyers have none, per the Agent Re-point Spec), and only to buyers who agreed to texts.
 */
export default function Messages({ blastId }: { blastId?: string }) {
  const nav = useNav();
  const wholesale = modeOf(nav.profile) === "wholesaler";
  const [tab, setTab] = useState<"inbox" | "calls" | "blasts">(blastId ? "blasts" : "inbox");
  const [status, setStatus] = useState<Line | null | undefined>(undefined);
  const [mode, setMode] = useState<"phone" | "line">("phone");
  const [note, setNote] = useState<string | null>(null);
  // wide header: how many conversations have an unread reply, and a tap on New text (both live in the inbox below)
  const [waiting, setWaiting] = useState<number | null>(null);
  const [newText, setNewText] = useState(0);
  // phones: an open conversation takes the whole screen (redesign, Dec 22)
  const [inThread, setInThread] = useState(false);

  const loadStatus = useCallback(async () => {
    const s = await textingStatus();
    setStatus(s.line);
    setMode(s.mode);
    setNote(s.canSend === false ? s.note ?? null : null);
  }, []);
  useEffect(() => {
    loadStatus();
  }, [loadStatus, nav.version]);

  return (
    <View style={{ gap: 14 }}>
      {nav.wide ? (
        <PageHeader
          above="Messages"
          title={waiting === null ? "Messages." : waiting === 0 ? "No replies waiting." : `${waiting} ${waiting === 1 ? "reply is" : "replies are"} waiting on you.`}
          sub={mode === "phone" ? "Envoy drafts each answer. You edit it and send it from your own phone." : "Envoy drafts each answer. Nothing goes out until you send it."}
          right={
            status !== undefined ? (
              <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
                <Segmented
                  options={[["inbox", "Texts"], ["calls", "Calls"], ...(wholesale && (mode === "phone" || status) ? ([["blasts", "Text your buyers"]] as const) : [])] as const}
                  value={tab}
                  onChange={setTab}
                />
                {tab === "inbox" && (mode === "phone" || status) && (
                  <Pressable style={[ui.button, { paddingHorizontal: 24 }]} onPress={() => setNewText((n) => n + 1)} accessibilityRole="button">
                    <Text style={ui.buttonText}>New text</Text>
                  </Pressable>
                )}
              </View>
            ) : undefined
          }
        />
      ) : inThread && tab === "inbox" ? null : (
        <>
          <View style={ui.between}>
            <Text accessibilityRole="header" style={{ color: C.ink, fontSize: 30, lineHeight: 34, fontWeight: "800", letterSpacing: -1 }}>Messages</Text>
            <AgentTag agent="envoy" />
          </View>
          {status !== undefined && (
            <Segmented
              options={[["inbox", "Conversations"], ["calls", "Calls"], ...(wholesale && (mode === "phone" || status) ? ([["blasts", "Text your buyers"]] as const) : [])] as const}
              value={tab}
              onChange={setTab}
            />
          )}
        </>
      )}
      {status === undefined && <ActivityIndicator color={C.gold} />}
      {tab === "calls" ? (
        <Calls noLine={<GetNumber onDone={loadStatus} />} />
      ) : wholesale && tab === "blasts" && status !== undefined && (mode === "phone" || status) ? (
        <Blasts viaPhone={mode === "phone"} openId={blastId} />
      ) : (
        <>
      {status !== undefined && mode === "phone" && <PhoneTexting onWaiting={setWaiting} newText={newText} onOpen={setInThread} />}
      {status === null && mode === "line" && <GetNumber onDone={loadStatus} />}
      {status && mode === "line" && (
        <>
          <View style={[ui.between, { flexWrap: "wrap" }]}>
            <Text style={ui.note}>
              Your texting number: {nicePhone(status.from_number)}
              {status.provider === "dialpad" ? " (Dialpad)" : ""}
            </Text>
          </View>
          {note && (
            <View style={[ui.card, { borderColor: C.gold, backgroundColor: C.tint, paddingVertical: 10 }]}>
              <Text style={ui.body}>{note}</Text>
            </View>
          )}
          <Inbox onWaiting={setWaiting} composeTick={newText} onOpen={setInThread} />
          {status.provider === "dialpad" && (
            <Pressable
              onPress={async () => {
                await disconnectDialpad().catch(() => null);
                loadStatus();
              }}
              accessibilityRole="button"
            >
              <Text style={[ui.note, { textDecorationLine: "underline" }]}>Disconnect Dialpad</Text>
            </Pressable>
          )}
        </>
      )}
        </>
      )}
      {nav.wide && tab === "inbox" && status !== undefined && (
        <View style={[ui.card, { borderRadius: 28, padding: 28, gap: 14 }]}>
          <View style={[ui.between, { flexWrap: "wrap", gap: 8 }]}>
            <Text accessibilityRole="header" style={{ color: C.ink, fontSize: 20, fontWeight: "700" }}>Recent calls</Text>
            <Text style={{ color: C.muted, fontSize: 13 }}>Every recorded call starts with a recorded-call notice.</Text>
          </View>
          <Calls noLine={<GetNumber onDone={loadStatus} />} />
        </View>
      )}
    </View>
  );
}

/**
 * Phone mode (the default): every text goes from the user's own phone and number, one tap each. That's a
 * person-to-person text, so carriers need no business registration. Replies arrive on the phone, not here.
 */
function PhoneTexting({ onWaiting, newText, onOpen }: { onWaiting?: (n: number) => void; newText?: number; onOpen?: (open: boolean) => void }) {
  const wide = useNav().wide;
  const [inThread, setInThread] = useState(false);
  return (
    <View style={{ gap: 12 }}>
      {/* wide screens say this in the header's one line */}
      {!wide && !inThread && (
        <View style={[ui.card, { backgroundColor: C.tint, paddingVertical: 10, gap: 4 }]}>
          <Text style={ui.body}>Texts go from your own phone, from your number. Envoy writes them, you check them, and one tap sends each one.</Text>
          <Text style={ui.note}>
            {Platform.OS === "web" ? "On the computer, each text goes to your linked phone to send. " : ""}
            When they reply on your phone, open the conversation here and paste their reply: Envoy drafts your answer.
          </Text>
        </View>
      )}
      <Inbox phone onWaiting={onWaiting} composeTick={newText} onOpen={(o) => { setInThread(o); onOpen?.(o); }} />
    </View>
  );
}

/** First run: Acq.Desk gives the user a local texting number in one tap. Dialpad users can connect theirs instead. */
function GetNumber({ onDone }: { onDone: () => void }) {
  const nav = useNav();
  const fromProfile = (nav.profile.phone ?? "").replace(/\D/g, "").replace(/^1(?=\d{10}$)/, "").slice(0, 3);
  const [area, setArea] = useState(fromProfile || "313");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [more, setMore] = useState<"none" | "dialpad" | "claim">("none");
  const [claim, setClaim] = useState("");
  async function go(kind: "new" | "claim") {
    setBusy(true);
    setErr(null);
    try {
      if (kind === "new") await getNumber(area);
      else await claimNumber(claim);
      onDone();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Couldn't set up your number. Try again.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <View style={{ gap: 12, maxWidth: 640 }}>
      <View style={[ui.card, { gap: 10 }]}>
        <Text style={ui.label}>Your Acq.Desk number</Text>
        <Text style={ui.body}>
          Get a local number for your deals. Call and text sellers, title and your other contacts from it right here: calls are recorded and summarized on the deal, your assistant answers the calls you miss, and Envoy drafts every text reply for you to edit and send. You only text people who agreed to it, and a STOP reply opts them out on the spot.
        </Text>
        <Text style={ui.note}>Area code you want</Text>
        <TextInput style={[ui.input, { maxWidth: 160 }]} value={area} onChangeText={(t) => setArea(t.replace(/\D/g, "").slice(0, 3))} keyboardType="number-pad" placeholder="313" placeholderTextColor={C.muted} accessibilityLabel="Area code" />
        {err && <Text style={ui.error}>{err}</Text>}
        <Pressable style={[ui.button, busy && { opacity: 0.6 }]} onPress={() => go("new")} disabled={busy} accessibilityRole="button">
          {busy && more === "none" ? <ActivityIndicator color={C.onFill} /> : <Text style={ui.buttonText}>Get my number</Text>}
        </Pressable>
        <Text style={ui.note}>Included with Acq.Desk. If that area code is sold out, you get another US number.</Text>
      </View>
      <View style={ui.row}>
        <Pressable onPress={() => setMore(more === "dialpad" ? "none" : "dialpad")} accessibilityRole="button">
          <Text style={[ui.note, { textDecorationLine: "underline" }]}>I already use Dialpad</Text>
        </Pressable>
        <Pressable onPress={() => setMore(more === "claim" ? "none" : "claim")} accessibilityRole="button">
          <Text style={[ui.note, { textDecorationLine: "underline" }]}>I have an Acq.Desk number already</Text>
        </Pressable>
      </View>
      {more === "dialpad" && <Connect onDone={onDone} />}
      {more === "claim" && (
        <View style={[ui.card, { gap: 10 }]}>
          <TextInput style={ui.input} value={claim} onChangeText={setClaim} keyboardType="phone-pad" placeholder="The number, like (313) 555-0100" placeholderTextColor={C.muted} accessibilityLabel="Your Acq.Desk number" />
          <Pressable style={[ui.button, (!claim || busy) && { opacity: 0.6 }]} onPress={() => go("claim")} disabled={!claim || busy} accessibilityRole="button">
            <Text style={ui.buttonText}>Use this number</Text>
          </Pressable>
        </View>
      )}
    </View>
  );
}

/** For users who already pay for Dialpad: their own API key and number. */
function Connect({ onDone }: { onDone: () => void }) {
  const [key, setKey] = useState("");
  const [num, setNum] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  async function go() {
    setBusy(true);
    setErr(null);
    try {
      await connectDialpad(key, num);
      setKey("");
      onDone();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Couldn't connect. Try again.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <View style={[ui.card, { gap: 10, maxWidth: 640 }]}>
      <Text style={ui.label}>Connect Dialpad</Text>
      <Text style={ui.note}>
        In Dialpad, go to Admin Settings, then My Company, then Authentication, and create an API key. Turn on message content so replies show up here. Paste it below with the Dialpad number you text from.
      </Text>
      <TextInput style={ui.input} placeholder="Dialpad API key" placeholderTextColor={C.muted} value={key} onChangeText={setKey} autoCapitalize="none" autoCorrect={false} secureTextEntry accessibilityLabel="Dialpad API key" />
      <TextInput style={ui.input} placeholder="Your Dialpad number, like (313) 555-0100" placeholderTextColor={C.muted} value={num} onChangeText={setNum} keyboardType="phone-pad" accessibilityLabel="Your Dialpad number" />
      {err && <Text style={ui.error}>{err}</Text>}
      <Pressable style={[ui.button, (busy || !key || !num) && { opacity: 0.6 }]} onPress={go} disabled={busy || !key || !num} accessibilityRole="button">
        {busy ? <ActivityIndicator color={C.onFill} /> : <Text style={ui.buttonText}>Connect</Text>}
      </Pressable>
      <Text style={ui.note}>Your key is stored on the server only. It never shows in the app again.</Text>
    </View>
  );
}

function Inbox({ phone = false, onWaiting, composeTick = 0, onOpen }: { phone?: boolean; onWaiting?: (n: number) => void; composeTick?: number; onOpen?: (open: boolean) => void }) {
  const nav = useNav();
  const [threads, setThreads] = useState<Thread[] | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  useEffect(() => {
    onOpen?.(open !== null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  const [composing, setComposing] = useState(false);
  const [tick, setTick] = useState(0);
  const load = useCallback(async () => setThreads(await listThreads().catch(() => [])), []);
  useEffect(() => {
    load();
  }, [load, tick]);
  useEffect(() => listenForMessages(() => setTick((t) => t + 1)), []);
  useEffect(() => {
    if (threads) onWaiting?.(threads.filter((t) => t.unread > 0 && !t.opted_out).length);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [threads]);
  useEffect(() => {
    if (composeTick > 0) {
      setComposing(true);
      setOpen(null);
    }
  }, [composeTick]);

  const current = threads?.find((t) => t.id === open) ?? null;
  const list = (
    <View style={nav.wide ? [ui.card, { flex: 0.8, borderRadius: 28, padding: 12, gap: 4 }] : { gap: 8 }}>
      {!nav.wide && (
        <Pressable style={ui.button} onPress={() => (setComposing(true), setOpen(null))} accessibilityRole="button">
          <Text style={ui.buttonText}>New text</Text>
        </Pressable>
      )}
      {threads === null && <ActivityIndicator color={C.gold} />}
      {threads?.length === 0 && (
        <Text style={ui.note}>
          {phone
            ? "No conversations yet. Start one with New text. When they reply on your phone, paste the reply into the conversation and Envoy drafts your answer."
            : "No texts yet. Start one with New text. Replies show up here with Envoy's draft answer ready."}
        </Text>
      )}
      {threads?.map((t) => (
        <Pressable key={t.id} onPress={() => setOpen(t.id)} style={[nav.wide ? { borderRadius: 16 } : ui.card, { flexDirection: "row", alignItems: "center", gap: 12, paddingVertical: 12, paddingHorizontal: 14 }, open === t.id && (nav.wide ? { backgroundColor: C.hero } : { borderColor: C.gold, backgroundColor: C.tint })]} accessibilityRole="button">
          <Initials name={t.name ?? "#"} dim={t.opted_out} />
          <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
          <View style={ui.between}>
            <Text style={{ color: C.ink, fontWeight: "700", fontSize: 15, flex: 1 }} numberOfLines={1}>
              {t.name ?? nicePhone(t.phone)}
            </Text>
            <Text style={ui.note}>{ago(t.last_at)}</Text>
          </View>
          <View style={ui.between}>
            <Text style={[ui.note, { flex: 1 }]} numberOfLines={1}>
              {t.opted_out ? "Opted out (STOP)" : t.last_preview || ""}
            </Text>
            {t.unread > 0 && (
              <View style={{ backgroundColor: C.volt, borderRadius: 10, paddingHorizontal: 7, paddingVertical: 1 }}>
                <Text style={{ color: C.onFill, fontSize: 11, fontWeight: "800" }}>{t.unread}</Text>
              </View>
            )}
          </View>
          </View>
        </Pressable>
      ))}
    </View>
  );

  const started = (id: string) => {
    setComposing(false);
    setOpen(id);
    setTick((t) => t + 1);
  };
  // phone mode: the text opens on the user's phone; once it's sent, it's recorded in the conversation here
  const viaPhone = async (to: string, name: string | null, body: string, extra: { contactId?: string | null; textOk?: boolean }) => {
    const o = await nav.compose({ channel: "text", toName: name ?? nicePhone(to), toAddress: to, body });
    if (!o.ok) return o;
    const r = await logPhoneText({ phone: to, name, contactId: extra.contactId ?? null, body, textOk: extra.textOk }).catch(() => null);
    return { ...o, threadId: r?.threadId };
  };
  const newText = <NewText onClose={() => setComposing(false)} onSent={started} viaPhone={phone ? viaPhone : undefined} />;
  if (!nav.wide) return composing ? newText : current ? <Conversation phone={phone} thread={current} onBack={() => setOpen(null)} tick={tick} /> : list;
  return (
    <View style={{ flexDirection: "row", gap: 16, alignItems: "flex-start" }}>
      {list}
      <View style={{ flex: 1.6 }}>{composing ? newText : current ? <Conversation phone={phone} thread={current} tick={tick} /> : (
          <View style={[ui.card, { alignItems: "center", justifyContent: "center", minHeight: 260, gap: 8, backgroundColor: C.sunk, borderStyle: "dashed" }]}>
            <AgentTag agent="envoy" />
            <Text style={ui.note}>{threads?.length ? "Pick a conversation." : "Your conversations show up here."}</Text>
          </View>
        )}</View>
    </View>
  );
}

/** "They agreed to get texts from me": the user's own confirmation, required before texting a new number. */
function TextOkBox({ on, onChange }: { on: boolean; onChange: (v: boolean) => void }) {
  return (
    <Pressable onPress={() => onChange(!on)} style={[ui.row, { alignItems: "flex-start", gap: 10 }]} accessibilityRole="checkbox" accessibilityState={{ checked: on }}>
      <View style={{ width: 22, height: 22, borderRadius: 4, borderWidth: 1.5, borderColor: on ? C.gold : C.silver, backgroundColor: on ? C.fill : "transparent", marginTop: 1 }} />
      <Text style={[ui.note, { flex: 1 }]}>They agreed to get texts from me (for example, they gave me this number and said texting is OK). Texting people who didn't agree breaks carrier rules and can get your number blocked.</Text>
    </Pressable>
  );
}

function statusLine(m: Msg, phone = false) {
  if (m.direction === "in") return ago(m.created_at);
  const what =
    m.status === "queued" ? (m.error ? `Waiting to retry: ${m.error}` : "Sending…") : m.status === "sending" ? "Sending…" : m.status === "delivered" ? "Delivered" : phone ? "Sent from your phone" : "Sent";
  return `${what} · ${ago(m.created_at)}${m.agent === "envoy" ? " · Envoy" : ""}`;
}

/** Start a conversation: an opted-in contact, or any number the user confirms agreed to texts. */
function NewText({
  onClose,
  onSent,
  viaPhone,
}: {
  onClose: () => void;
  onSent: (threadId: string) => void;
  /** phone mode: hand the text to the user's phone instead of sending it from the in-app number */
  viaPhone?: (to: string, name: string | null, body: string, extra: { contactId?: string | null; textOk?: boolean }) => Promise<Outcome & { threadId?: string }>;
}) {
  const [buyers, setBuyers] = useState<NetworkContact[]>([]);
  const [contact, setContact] = useState<NetworkContact | null>(null);
  const [phone, setPhone] = useState("");
  const [name, setName] = useState("");
  const [body, setBody] = useState("");
  const [ok, setOk] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    listNetwork()
      .then((b) => setBuyers(b.filter((x) => x.opted_in && !x.do_not_contact && x.phone)))
      .catch(() => setBuyers([]));
  }, []);
  const needsOk = !contact;
  const digits = phone.replace(/\D/g, "");
  const ready = body.trim().length > 0 && (contact || (digits.length >= 10 && ok));

  async function go() {
    setBusy(true);
    setErr(null);
    try {
      if (viaPhone) {
        const o = await viaPhone(contact ? contact.phone! : phone, contact ? contact.name : name.trim() || null, body, { contactId: contact?.id ?? null, textOk: contact ? undefined : ok });
        if (!o.ok && o.status !== "cancelled") setErr(o.note ?? "Couldn't open your phone's messages.");
        if (o.threadId) onSent(o.threadId);
        return;
      }
      const r = await sendText(contact ? { phone: contact.phone!, name: contact.name, contactId: contact.id, body } : { phone, name: name.trim() || null, body, textOk: ok });
      if (!r.ok && r.error) setErr(r.error);
      onSent(r.threadId);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Couldn't send. Try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <View style={[ui.card, { gap: 10 }]}>
      <View style={ui.between}>
        <Text style={ui.label}>New text</Text>
        <Pressable onPress={onClose} accessibilityRole="button">
          <Text style={[ui.note, { color: C.gold, fontWeight: "700" }]}>Close</Text>
        </Pressable>
      </View>
      {buyers.length > 0 && (
        <View style={{ gap: 6 }}>
          <Text style={ui.note}>Contacts who agreed to your texts:</Text>
          <View style={[ui.row, { flexWrap: "wrap" }]}>
            {buyers.slice(0, 12).map((b) => (
              <Pressable key={b.id} style={[ui.chip, contact?.id === b.id && ui.chipOn]} onPress={() => setContact(contact?.id === b.id ? null : b)} accessibilityRole="button">
                <Text style={[ui.chipText, contact?.id === b.id && ui.chipOnText]}>{b.name}</Text>
              </Pressable>
            ))}
          </View>
        </View>
      )}
      {contact ? (
        <Text style={ui.body}>
          To {contact.name} · {nicePhone(contact.phone)}
        </Text>
      ) : (
        <>
          <TextInput style={ui.input} value={phone} onChangeText={setPhone} keyboardType="phone-pad" placeholder="Their number, like (313) 555-0100" placeholderTextColor={C.muted} accessibilityLabel="Phone number" />
          <TextInput style={ui.input} value={name} onChangeText={setName} placeholder="Their name (optional)" placeholderTextColor={C.muted} accessibilityLabel="Name" />
        </>
      )}
      <TextInput style={[ui.input, { minHeight: 110, textAlignVertical: "top" }]} multiline value={body} onChangeText={setBody} placeholder="Your message" placeholderTextColor={C.muted} accessibilityLabel="Message" />
      <Text style={ui.note}>{viaPhone ? `Goes from your phone. ${body.length} characters.` : `"Reply STOP to opt out." is added to your first text automatically. ${body.length} characters.`}</Text>
      {needsOk && <TextOkBox on={ok} onChange={setOk} />}
      {err && <Text style={ui.error}>{err}</Text>}
      <Pressable style={[ui.button, (!ready || busy) && { opacity: 0.6 }]} onPress={go} disabled={!ready || busy} accessibilityRole="button">
        {busy ? <ActivityIndicator color={C.onFill} /> : <Text style={ui.buttonText}>Send</Text>}
      </Pressable>
    </View>
  );
}

function Conversation({ thread, onBack, tick, phone = false }: { thread: Thread; onBack?: () => void; tick: number; phone?: boolean }) {
  const nav = useNav();
  const small = !nav.wide;
  // the redesign's conversation look is the same on every width; `small` only changes how the header stacks
  const wide = true as boolean;
  const [msgs, setMsgs] = useState<Msg[] | null>(null);
  const [reply, setReply] = useState("");
  const [text, setText] = useState("");
  const [busy, setBusy] = useState<"send" | "envoy" | "retry" | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [askOk, setAskOk] = useState(false);
  const [ok, setOk] = useState(false);
  const [info, setInfo] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  const draftId = useRef<string | null>(null);

  useEffect(() => {
    setAskOk(false);
    setOk(false);
    setErr(null);
    setInfo(null);
    setText("");
    setReply("");
    draftId.current = null;
  }, [thread.id]);

  useEffect(() => {
    let alive = true;
    listMessages(thread.id)
      .then((m) => {
        if (!alive) return;
        setMsgs(m);
        const draft = [...m].reverse().find((x) => x.status === "draft");
        // fill the box with Envoy's draft, unless the user is already typing their own
        if (draft && draft.id !== draftId.current) {
          draftId.current = draft.id;
          setText((cur) => (cur.trim() ? cur : draft.body));
        }
      })
      .catch(() => alive && setMsgs([]));
    if (thread.unread) markRead(thread.id).catch(() => null);
    return () => {
      alive = false;
    };
  }, [thread.id, tick, thread.unread, reload]);

  const shown = (msgs ?? []).filter((m) => m.status !== "draft");
  const hasDraft = (msgs ?? []).some((m) => m.status === "draft" && m.body === text);

  /** Phone mode: open the text on the user's phone; once it's sent, record it here. */
  async function sendFromPhone() {
    setBusy("send");
    setErr(null);
    setInfo(null);
    try {
      const o = await nav.compose({ channel: "text", toName: thread.name ?? nicePhone(thread.phone), toAddress: thread.phone, body: text, dealId: thread.deal_id });
      if (o.ok) {
        await logPhoneText({ threadId: thread.id, body: text, fromDraft: hasDraft });
        setText("");
        draftId.current = null;
        setInfo(`Done: ${outcomeVerb(o, "text")} ${thread.name ?? nicePhone(thread.phone)}.`);
      } else if (o.status !== "cancelled") setErr(o.note ?? "Couldn't open your phone's messages.");
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Couldn't save it. The text itself went from your phone.");
    } finally {
      setBusy(null);
      setReload((n) => n + 1);
    }
  }
  /** Phone mode: save the reply they sent to the user's phone, and get Envoy's answer. */
  async function addReply() {
    setBusy("envoy");
    setErr(null);
    setInfo(null);
    try {
      const r = await logReply(thread.id, reply);
      setReply("");
      if (r.optedOut) setInfo("They asked to stop. This number won't be texted again unless they text START.");
      else if (r.draft) {
        setText(r.draft);
        setInfo("Envoy drafted your answer below. Edit it, then send it from your phone.");
      }
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Couldn't save their reply. Try again.");
    } finally {
      setBusy(null);
      setReload((n) => n + 1);
    }
  }

  async function send() {
    if (phone) return sendFromPhone();
    setBusy("send");
    setErr(null);
    setInfo(null);
    try {
      const r = await sendText({ threadId: thread.id, body: text, fromDraft: hasDraft, textOk: askOk && ok ? true : undefined });
      setText("");
      draftId.current = null;
      setAskOk(false);
      if (!r.ok) setErr(r.error ?? "The text didn't go through. See why under it.");
      else if (r.addedOptOut) setInfo('First text in this conversation: "Reply STOP to opt out." was added.');
    } catch (e) {
      if (e instanceof MessagesError && e.data.needsTextOk) setAskOk(true);
      setErr(e instanceof Error ? e.message : "Couldn't send. Try again.");
    } finally {
      setBusy(null);
      setReload((n) => n + 1);
    }
  }
  async function retry(id: string) {
    setBusy("retry");
    setErr(null);
    try {
      const r = await retryText(id);
      if (!r.ok && r.error) setErr(r.error);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Couldn't resend. Try again.");
    } finally {
      setBusy(null);
      setReload((n) => n + 1);
    }
  }
  async function envoy() {
    setBusy("envoy");
    setErr(null);
    try {
      const r = await askEnvoy(thread.id);
      setText(r.draft);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Envoy couldn't draft right now.");
    } finally {
      setBusy(null);
    }
  }

  return (
    <View style={small ? { gap: 12 } : [ui.card, { gap: 10, borderRadius: 28, padding: 24 }]}>
      <View style={small ? { gap: 10 } : ui.between}>
        <View style={small ? undefined : { flex: 1 }}>
          {onBack && (
            <Pressable onPress={onBack} accessibilityRole="button">
              <Text style={[ui.note, { color: C.gold, fontWeight: "700" }]}>‹ All messages</Text>
            </Pressable>
          )}
          <Text accessibilityRole="header" style={{ color: C.ink, fontSize: small ? 26 : 22, fontWeight: "800", letterSpacing: -0.6 }}>{thread.name ?? nicePhone(thread.phone)}</Text>
          <Text style={ui.note}>
            {nicePhone(thread.phone)}
            {!wide && thread.text_ok_at ? " · Agreed to texts" : ""}
          </Text>
        </View>
        {wide && (
          <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
            {!!thread.text_ok_at && (
              <View style={{ paddingVertical: 4, paddingHorizontal: 10, borderRadius: 999, borderWidth: 1, borderColor: C.green }}>
                <Text style={{ color: C.green, fontSize: 11, fontWeight: "700", letterSpacing: 0.6 }}>AGREED TO TEXTS</Text>
              </View>
            )}
            {!!thread.deal_id && (
              <Pressable style={[ui.ghost, { paddingVertical: 9, paddingHorizontal: 16, backgroundColor: C.card }]} onPress={() => nav.go({ tab: "deals", dealId: thread.deal_id! })} accessibilityRole="button">
                <Text style={[ui.ghostText, { fontSize: 13 }]}>Open deal</Text>
              </Pressable>
            )}
            {!thread.opted_out && (
              <Pressable style={[ui.ghost, { paddingVertical: 9, paddingHorizontal: 16 }]} onPress={async () => { const o = await nav.compose({ channel: "call", toName: thread.name ?? nicePhone(thread.phone), toAddress: thread.phone, body: "", dealId: thread.deal_id ?? undefined }); if (o.note) nav.toast(o.note); }} accessibilityRole="button">
                <Text style={[ui.ghostText, { fontSize: 13 }]}>Call</Text>
              </Pressable>
            )}
          </View>
        )}
      </View>
      {msgs === null && <ActivityIndicator color={C.gold} />}
      <View style={{ gap: 8 }}>
        {shown.map((m) => (
          <View key={m.id} style={{ alignSelf: m.direction === "in" ? "flex-start" : "flex-end", maxWidth: "85%", gap: 2 }}>
            <View style={{ backgroundColor: m.direction === "in" ? C.sunk : wide ? C.fill : C.tint, borderColor: m.status === "failed" ? C.red : m.direction === "in" ? C.line : C.gold, borderWidth: 1, borderRadius: 18, ...(m.direction === "in" ? { borderBottomLeftRadius: 6 } : { borderBottomRightRadius: 6 }), paddingHorizontal: 12, paddingVertical: 8, gap: 4 }}>
              {!!m.body && <Text style={[ui.body, wide && m.direction === "out" && { color: C.onFill }]}>{m.body}</Text>}
              {(m.media ?? []).map((x, i) => (
                <Pressable key={i} onPress={() => Linking.openURL(x.url).catch(() => null)} accessibilityRole="link">
                  <Text style={[ui.note, { color: C.gold, textDecorationLine: "underline" }]}>{/video/.test(x.type ?? "") ? "Open video" : "Open photo"}</Text>
                </Pressable>
              ))}
            </View>
            {m.status === "failed" ? (
              <View style={[ui.row, { alignSelf: "flex-end", gap: 8, flexWrap: "wrap", justifyContent: "flex-end" }]}>
                <Text style={[ui.note, { fontSize: 11, color: C.red, flexShrink: 1 }]}>Not sent: {m.error ?? "the carrier didn't take it"}</Text>
                {!thread.opted_out && (
                  <Pressable onPress={() => retry(m.id)} disabled={busy !== null} accessibilityRole="button">
                    <Text style={[ui.note, { fontSize: 11, color: C.gold, fontWeight: "800", textDecorationLine: "underline" }]}>{busy === "retry" ? "Retrying…" : "Retry"}</Text>
                  </Pressable>
                )}
              </View>
            ) : (
              <Text style={[ui.note, { fontSize: 11, alignSelf: m.direction === "in" ? "flex-start" : "flex-end", color: C.muted }]}>{statusLine(m, phone)}</Text>
            )}
          </View>
        ))}
      </View>
      {thread.opted_out ? (
        <Text style={[ui.note, { color: C.red }]}>They replied STOP. Don't text this number unless they text START.</Text>
      ) : (
        <View style={[{ gap: 8 }, wide && { backgroundColor: C.hero, borderColor: C.heroLine, borderWidth: 1, borderRadius: 20, padding: 16 }]}>
          {wide && (
            <View style={ui.between}>
              <AgentTag agent="envoy" />
              <Text style={{ color: C.muted, fontSize: 13 }}>{hasDraft ? "Envoy drafted your answer. Edit it, then send it." : "Write your reply, or have Envoy draft it."}</Text>
            </View>
          )}
          {phone && (
            <View style={{ gap: 6 }}>
              <Text style={ui.label}>Their reply</Text>
              <TextInput
                style={[ui.input, { minHeight: 70, textAlignVertical: "top" }]}
                multiline
                value={reply}
                onChangeText={setReply}
                placeholder="Got a reply on your phone? Paste it here"
                placeholderTextColor={C.muted}
                accessibilityLabel="Their reply"
              />
              {!!reply.trim() && (
                <Pressable style={ui.ghost} onPress={addReply} disabled={busy !== null} accessibilityRole="button">
                  {busy === "envoy" ? <ActivityIndicator color={C.gold} /> : <Text style={ui.ghostText}>Add it · Envoy drafts my answer</Text>}
                </Pressable>
              )}
            </View>
          )}
          {hasDraft && !wide && <Text style={[ui.label, { color: C.red }]}>Envoy's draft · edit, then send</Text>}
          <TextInput style={[ui.input, { minHeight: 120, textAlignVertical: "top" }]} multiline value={text} onChangeText={setText} placeholder="Write a reply" placeholderTextColor={C.muted} accessibilityLabel="Reply" />
          {askOk && <TextOkBox on={ok} onChange={setOk} />}
          {err && <Text style={ui.error}>{err}</Text>}
          {info && <Text style={[ui.note, { color: C.green }]}>{info}</Text>}
          <View style={[ui.row, wide && { flexDirection: "row-reverse", alignItems: "center", flexWrap: "wrap" }]}>
            <Pressable style={[ui.button, wide ? { paddingHorizontal: 24 } : { flex: 2 }, (!text.trim() || busy !== null || (askOk && !ok)) && { opacity: 0.6 }]} onPress={send} disabled={!text.trim() || busy !== null || (askOk && !ok)} accessibilityRole="button">
              {busy === "send" ? <ActivityIndicator color={C.onFill} /> : <Text style={ui.buttonText}>{phone ? "Send from my phone" : "Send"}</Text>}
            </Pressable>
            <Pressable style={[ui.ghost, wide ? { paddingVertical: 14, paddingHorizontal: 24, backgroundColor: C.card } : { flex: 1 }]} onPress={envoy} disabled={busy !== null} accessibilityRole="button">
              {busy === "envoy" ? <ActivityIndicator color={C.gold} /> : <Text style={ui.ghostText}>{wide && hasDraft ? "Draft again" : "Envoy draft"}</Text>}
            </Pressable>
            {wide && <Text style={{ flex: 1, minWidth: 200, color: C.muted, fontSize: 13 }}>Prices never go by text. Your offer goes by phone only.</Text>}
          </View>
          {thread.text_ok_at && (
            <Pressable onPress={() => setTextOk(thread.id, false).catch(() => null)} accessibilityRole="button">
              <Text style={[ui.note, { fontSize: 11, textDecorationLine: "underline" }]}>They didn't agree to texts after all</Text>
            </Pressable>
          )}
        </View>
      )}
    </View>
  );
}

/** Wholesaler mode: text blasts to buyers who agreed to texts. Matchmaker writes them from a deal; the user approves every one. */
function Blasts({ viaPhone = false, openId }: { viaPhone?: boolean; openId?: string }) {
  const [campaigns, setCampaigns] = useState<Campaign[] | null>(null);
  const [editing, setEditing] = useState<Campaign | "new" | null>(null);
  const [tick, setTick] = useState(0);
  const [opened, setOpened] = useState(false);
  useEffect(() => {
    listCampaigns()
      .then((c) => {
        setCampaigns(c);
        // opened from a deal's TEXT MY BUYERS: go straight into that draft
        if (openId && !opened) {
          setOpened(true);
          const hit = c.find((x) => x.id === openId && x.status === "draft");
          if (hit) setEditing(hit);
        }
      })
      .catch(() => setCampaigns([]));
  }, [tick]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => listenForMessages(() => setTick((t) => t + 1)), []);

  if (editing) return <BlastEditor viaPhone={viaPhone} start={editing === "new" ? null : editing} onClose={() => (setEditing(null), setTick((t) => t + 1))} />;
  return (
    <View style={{ gap: 10 }}>
      <Pressable style={ui.button} onPress={() => setEditing("new")} accessibilityRole="button">
        <Text style={ui.buttonText}>New deal text</Text>
      </Pressable>
      {campaigns === null && <ActivityIndicator color={C.gold} />}
      {campaigns?.length === 0 && (
        <Text style={ui.note}>
          Nothing sent to buyers yet. Open a deal under contract and tap Text my buyers: Matchmaker writes the text and picks the buyers whose ZIPs and price fit
          {viaPhone ? ". You text them one by one from your phone." : ". You approve it before anything sends."}
        </Text>
      )}
      {campaigns?.map((c) => (
        <Pressable key={c.id} style={[ui.card, { gap: 4 }]} onPress={() => c.status === "draft" && setEditing(c)} accessibilityRole="button">
          <View style={ui.between}>
            <Text style={{ color: C.ink, fontWeight: "700", fontSize: 15, flex: 1 }}>{c.name}</Text>
            <Text style={[ui.label, { color: c.status === "draft" ? C.steel : c.status === "sending" ? C.gold : C.green }]}>{c.status === "draft" ? "Draft" : c.status === "sending" ? "Sending" : "Sent"}</Text>
          </View>
          <Text style={ui.note} numberOfLines={2}>
            {c.body}
          </Text>
          {c.status !== "draft" && (
            <Text style={ui.note}>
              {c.sent} of {c.recipients} sent{c.failed ? ` · ${c.failed} failed` : ""}
              {viaPhone ? " from your phone" : ` · ${c.replies} ${c.replies === 1 ? "reply" : "replies"}`}
            </Text>
          )}
        </Pressable>
      ))}
    </View>
  );
}

const askPrice = (d: DealRow, fee: number) => d.assignment_price ?? (d.contract_price != null ? d.contract_price + fee : d.max_offer != null ? d.max_offer + fee : null);

function BlastEditor({ start, onClose, viaPhone = false }: { start: Campaign | null; onClose: () => void; viaPhone?: boolean }) {
  const nav = useNav();
  const fee = nav.profile.min_fee || 0;
  const [name, setName] = useState(start?.name ?? "");
  const [body, setBody] = useState(start?.body ?? "");
  const [dealId, setDealId] = useState<string | null>(start?.deal_id ?? null);
  const [deals, setDeals] = useState<DealRow[]>([]);
  const [buyers, setBuyers] = useState<NetworkContact[] | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ kind: "ok" | "error"; text: string } | null>(null);
  // phone mode: the saved blast and who has been texted so far
  const [run, setRun] = useState<Campaign | null>(null);
  const [texted, setTexted] = useState<Set<string>>(new Set());

  const deal = deals.find((d) => d.id === dealId) ?? null;
  const price = deal ? askPrice(deal, fee) : null;
  const fits = (b: NetworkContact) => !deal || buyerFits(b, { zip: deal.zip, price });

  useEffect(() => {
    Promise.all([listDeals().catch(() => [] as DealRow[]), listNetwork().catch(() => [] as NetworkContact[])]).then(([d, b]) => {
      const live = d.filter((x) => x.stage !== "dead" && x.stage !== "closed");
      setDeals(live);
      const list = b.filter(isBuyer);
      setBuyers(list);
      const dl = live.find((x) => x.id === (start?.deal_id ?? null));
      const p = dl ? askPrice(dl, fee) : null;
      setPicked(new Set(list.filter((x) => x.opted_in && !x.do_not_contact && x.phone && (!dl || buyerFits(x, { zip: dl.zip, price: p }))).map((x) => x.id)));
    });
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const eligible = useMemo(() => (buyers ?? []).filter((b) => b.opted_in && !b.do_not_contact && b.phone), [buyers]);

  async function writeFromDeal(row: DealRow) {
    setDealId(row.id);
    if (!name) setName(row.address);
    const d = (await getDealRow(row.id).catch(() => null)) ?? row;
    const p = askPrice(d, fee);
    if (p) setBody(buyerBlast({ address: d.address, zip: d.zip, sqft: d.sqft, arvLow: d.arv_low, arvHigh: d.arv_high, rehab: d.rehab, price: p, link: dealPageLink(d) }));
    setPicked(new Set(eligible.filter((b) => buyerFits(b, { zip: d.zip, price: p })).map((b) => b.id)));
  }

  async function save(): Promise<Campaign | null> {
    if (!name.trim() || !body.trim()) {
      setMsg({ kind: "error", text: "Give it a name and a message." });
      return null;
    }
    return saveCampaign({ id: start?.id ?? run?.id, name: name.trim(), body: body.trim(), deal_id: dealId });
  }

  /** The deal is now out to buyers: Under contract → Marketing. */
  async function markMarketing() {
    if (!dealId) return;
    const d = await getDealRow(dealId).catch(() => null);
    if (d && d.stage === "under_contract") await setStage(d, "marketing", {}, "matchmaker").catch(() => null);
  }

  /** Phone mode: save the blast, then text each picked buyer from the phone, one tap each. */
  async function startPhoneRun() {
    setMsg(null);
    try {
      const c = await save();
      if (c) setRun(c);
    } catch (e) {
      setMsg({ kind: "error", text: e instanceof Error ? e.message : "Couldn't save." });
    }
  }
  async function textOne(b: NetworkContact) {
    const text = /\bstop\b/i.test(body) ? body.trim() : `${body.trim()}\nReply STOP to opt out.`;
    const o = await nav.compose({ channel: "text", toName: b.name, toAddress: b.phone!, body: text, agent: "matchmaker", dealId: dealId ?? undefined });
    if (!o.ok) return;
    setTexted((t) => new Set(t).add(b.id));
    // keep the conversation, so their reply can be pasted in and Envoy drafts your answer
    await logPhoneText({ phone: b.phone!, name: b.name, contactId: b.id, dealId, body: text, textOk: true }).catch(() => null);
  }
  async function finishPhoneRun() {
    if (run && texted.size) {
      await markCampaignTexted(run.id, texted.size).catch(() => null);
      await markMarketing();
    }
    onClose();
  }

  async function approve() {
    setBusy(true);
    setMsg(null);
    try {
      const c = await save();
      if (!c) return;
      const r = await approveCampaign(c.id, [...picked]);
      await markMarketing();
      setMsg({ kind: "ok", text: `Sending to ${r.queued} ${r.queued === 1 ? "buyer" : "buyers"}${r.skipped ? ` (${r.skipped} skipped: not opted in or opted out)` : ""}. Replies land in your inbox with Envoy's draft answer.` });
      setTimeout(onClose, 2500);
    } catch (e) {
      setMsg({ kind: "error", text: e instanceof Error ? e.message : "Couldn't send. Try again." });
    } finally {
      setBusy(false);
      setConfirm(false);
    }
  }

  const saveDraft = (
    <Pressable
      style={[ui.ghost, { flex: 1 }]}
      onPress={async () => {
        try {
          if (await save()) onClose();
        } catch (e) {
          setMsg({ kind: "error", text: e instanceof Error ? e.message : "Couldn't save." });
        }
      }}
      accessibilityRole="button"
    >
      <Text style={ui.ghostText}>Save draft</Text>
    </Pressable>
  );

  return (
    <View style={[ui.card, { gap: 10 }]}>
      <View style={ui.between}>
        <Text style={ui.label}>{start ? "Deal text to your buyers" : "New deal text"}</Text>
        <Pressable onPress={onClose} accessibilityRole="button">
          <Text style={[ui.note, { color: C.gold, fontWeight: "700" }]}>Close</Text>
        </Pressable>
      </View>
      {deals.length > 0 && !start && (
        <View style={{ gap: 6 }}>
          <Text style={ui.note}>Write it from a deal (Matchmaker fills in the numbers, your price and the deal link):</Text>
          <View style={[ui.row, { flexWrap: "wrap" }]}>
            {deals.slice(0, 8).map((d) => (
              <Pressable key={d.id} style={[ui.chip, dealId === d.id && ui.chipOn]} onPress={() => writeFromDeal(d)} accessibilityRole="button">
                <Text style={[ui.chipText, dealId === d.id && ui.chipOnText]}>{d.address}</Text>
              </Pressable>
            ))}
          </View>
        </View>
      )}
      <TextInput accessibilityLabel="Name (only you see it)" style={ui.input} placeholder="Name (only you see it)" placeholderTextColor={C.muted} value={name} onChangeText={setName} />
      <TextInput accessibilityLabel="The text your buyers get" style={[ui.input, { minHeight: 140, textAlignVertical: "top" }]} multiline placeholder="The text your buyers get" placeholderTextColor={C.muted} value={body} onChangeText={setBody} />
      <Text style={ui.note}>"Reply STOP to opt out." is added to the end automatically. Check the price before it goes out.</Text>

      <Text style={ui.label}>Who gets it</Text>
      {buyers === null && <ActivityIndicator color={C.gold} />}
      {buyers && eligible.length === 0 && (
        <Text style={ui.note}>No buyers have agreed to get texts yet. Under Buyers & contacts, open a buyer and turn on "Agreed to get texts from you".</Text>
      )}
      {eligible.map((b) => {
        const on = picked.has(b.id);
        return (
          <Pressable
            key={b.id}
            onPress={() => {
              const n = new Set(picked);
              if (on) n.delete(b.id);
              else n.add(b.id);
              setPicked(n);
            }}
            style={[ui.between, { paddingVertical: 6 }]}
            accessibilityRole="checkbox"
            accessibilityState={{ checked: on }}
          >
            <View style={{ flex: 1 }}>
              <Text style={ui.body}>{b.name}</Text>
              <Text style={ui.note}>
                {nicePhone(b.phone)}
                {deal && !fits(b) ? " · outside their ZIPs or price" : ""}
              </Text>
            </View>
            <View style={{ width: 22, height: 22, borderRadius: 4, borderWidth: 1.5, borderColor: on ? C.gold : C.silver, backgroundColor: on ? C.fill : "transparent" }} />
          </Pressable>
        );
      })}
      {buyers && buyers.length > eligible.length && (
        <Text style={ui.note}>{buyers.length - eligible.length} other buyers aren't shown: no phone, not opted in, or asked not to be contacted.</Text>
      )}

      {msg && <Text style={msg.kind === "ok" ? [ui.note, { color: C.green }] : ui.error}>{msg.text}</Text>}
      {viaPhone && run ? (
        <View style={[ui.card, { borderColor: C.gold, gap: 8 }]}>
          <Text style={ui.body}>
            Tap each buyer to text them from your phone. {texted.size} of {picked.size} done.
          </Text>
          {eligible
            .filter((b) => picked.has(b.id))
            .map((b) => {
              const isDone = texted.has(b.id);
              return (
                <View key={b.id} style={[ui.between, { paddingVertical: 4 }]}>
                  <Text style={[ui.body, { flex: 1 }]}>
                    {b.name} · {nicePhone(b.phone)}
                  </Text>
                  <Pressable style={[isDone ? ui.ghost : ui.button, { paddingHorizontal: 14 }]} onPress={() => textOne(b)} accessibilityRole="button">
                    <Text style={isDone ? ui.ghostText : ui.buttonText}>{isDone ? "Texted" : "Text"}</Text>
                  </Pressable>
                </View>
              );
            })}
          <Pressable style={ui.ghost} onPress={finishPhoneRun} accessibilityRole="button">
            <Text style={ui.ghostText}>{texted.size ? "Done" : "Close"}</Text>
          </Pressable>
        </View>
      ) : viaPhone ? (
        <View style={ui.row}>
          <Pressable style={[ui.button, { flex: 2 }, (picked.size === 0 || !body.trim()) && { opacity: 0.6 }]} disabled={picked.size === 0 || !body.trim()} onPress={startPhoneRun} accessibilityRole="button">
            <Text style={ui.buttonText}>Text them one by one ({picked.size})</Text>
          </Pressable>
          {saveDraft}
        </View>
      ) : confirm ? (
        <View style={[ui.card, { borderColor: C.gold, gap: 8 }]}>
          <Text style={ui.body}>
            Send this text to {picked.size} {picked.size === 1 ? "buyer" : "buyers"} from your texting number?
          </Text>
          <View style={ui.row}>
            <Pressable style={[ui.button, { flex: 2 }]} onPress={approve} disabled={busy} accessibilityRole="button">
              {busy ? <ActivityIndicator color={C.onFill} /> : <Text style={ui.buttonText}>Yes, send it</Text>}
            </Pressable>
            <Pressable style={[ui.ghost, { flex: 1 }]} onPress={() => setConfirm(false)} accessibilityRole="button">
              <Text style={ui.ghostText}>Not yet</Text>
            </Pressable>
          </View>
        </View>
      ) : (
        <View style={ui.row}>
          <Pressable style={[ui.button, { flex: 2 }, (picked.size === 0 || !body.trim()) && { opacity: 0.6 }]} disabled={picked.size === 0 || !body.trim()} onPress={() => setConfirm(true)} accessibilityRole="button">
            <Text style={ui.buttonText}>Review and send ({picked.size})</Text>
          </Pressable>
          {saveDraft}
        </View>
      )}
      {start && (
        <Pressable
          onPress={async () => {
            await deleteCampaign(start.id).catch(() => null);
            onClose();
          }}
          accessibilityRole="button"
        >
          <Text style={[ui.note, { color: C.red }]}>Delete this draft</Text>
        </Pressable>
      )}
    </View>
  );
}
