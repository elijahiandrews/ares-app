import { useCallback, useEffect, useState, type ReactNode } from "react";
import { ActivityIndicator, Linking, Pressable, Switch, Text, TextInput, View } from "react-native";
import { useNav } from "../nav";
import { C, ui } from "../theme";
import { ago } from "../data";
import { nicePhone } from "../format";
import { callLength, callStatusText, hangupCall, isLive, listCalls, recordingLink, saveVoiceSettings, setDoNotCall, voiceStatus, watchCalls, type Call, type VoiceStatus } from "../voice";

/**
 * CALLS: every call through the user's Acq.Desk number. Calls they placed (rang their phone, then the other person),
 * calls that came in (rang their phone; the assistant answered if they didn't), and assistant call-backs.
 * Each one has its summary, transcript and recording; the summary is also on the deal.
 */
export default function Calls({ noLine }: { noLine?: ReactNode }) {
  const nav = useNav();
  const [calls, setCalls] = useState<Call[] | null>(null);
  const [s, setS] = useState<VoiceStatus | null>(null);
  const [open, setOpen] = useState<string | null>(null);

  const load = useCallback(async () => {
    const [c, st] = await Promise.all([listCalls({ limit: 60 }), voiceStatus(true)]);
    setCalls(c);
    setS(st);
  }, []);
  useEffect(() => {
    load();
  }, [load, nav.version]);
  useEffect(() => {
    if (!nav.profile?.id) return;
    return watchCalls(nav.profile.id, (c) =>
      setCalls((list) => {
        if (!list) return list;
        const i = list.findIndex((x) => x.id === c.id);
        if (i < 0) return [c, ...list];
        const next = list.slice();
        next[i] = { ...next[i], ...c };
        return next;
      }),
    );
  }, [nav.profile?.id]);

  return (
    <View style={{ gap: 12 }}>
      {s && !s.line && noLine}
      {s && <CallSettings s={s} onSaved={load} />}
      {calls === null && <ActivityIndicator color={C.gold} />}
      {calls?.length === 0 && <Text style={ui.note}>No calls yet. Tap Call on a deal or a contact, or give people your Acq.Desk number.</Text>}
      {calls?.map((c) => (
        <CallCard key={c.id} c={c} open={open === c.id} onToggle={() => setOpen(open === c.id ? null : c.id)} />
      ))}
    </View>
  );
}

function CallSettings({ s, onSaved }: { s: VoiceStatus; onSaved: () => void }) {
  const [phone, setPhone] = useState(s.line?.my_phone ? nicePhone(s.line.my_phone) : "");
  const [err, setErr] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  if (!s.line) return <Text style={ui.note}>Get an Acq.Desk number to call through the app: we ring your phone, connect you, record the call and put the summary on the deal. When you miss a call, your assistant answers.</Text>;
  const save = async (p: Parameters<typeof saveVoiceSettings>[0]) => {
    setErr(null);
    try {
      await saveVoiceSettings(p);
      setSaved(true);
      setTimeout(() => setSaved(false), 2000);
      onSaved();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Couldn't save.");
    }
  };
  return (
    <View style={[ui.card, { gap: 10 }]}>
      <Text style={ui.label}>Your Acq.Desk number · {nicePhone(s.line.from_number)}</Text>
      {!s.ready && s.note && <Text style={ui.note}>{s.note}</Text>}
      <Text style={ui.note}>Your cell phone (we ring it for every call):</Text>
      <View style={[ui.row, { gap: 8 }]}>
        <TextInput style={[ui.input, { flex: 1 }]} value={phone} onChangeText={setPhone} placeholder="(313) 555-0100" placeholderTextColor={C.muted} keyboardType="phone-pad" accessibilityLabel="Your cell phone" />
        <Pressable style={[ui.button, ui.small]} onPress={() => save({ myPhone: phone.trim() || null })} accessibilityRole="button">
          <Text style={ui.buttonText}>{saved ? "Saved" : "Save"}</Text>
        </Pressable>
      </View>
      <View style={ui.between}>
        <Text style={[ui.body, { flex: 1 }]}>Ring my phone when someone calls</Text>
        <Switch value={s.line.ring_me} onValueChange={(v) => save({ ringMe: v })} />
      </View>
      <View style={ui.between}>
        <Text style={[ui.body, { flex: 1 }]}>My assistant answers when I don't</Text>
        <Switch value={s.line.ai_answer} onValueChange={(v) => save({ aiAnswer: v })} />
      </View>
      <Text style={ui.note}>The assistant says it's automated and that the call is recorded, takes their name, the address, why they're calling, condition, timing and a good time to call back. It never talks price. A seller with an address becomes a new deal.</Text>
      {err && <Text style={ui.error}>{err}</Text>}
    </View>
  );
}

const KIND: Record<Call["kind"], string> = { bridge: "OUTGOING", inbound: "INCOMING", ai: "ASSISTANT" };

function CallCard({ c, open, onToggle }: { c: Call; open: boolean; onToggle: () => void }) {
  const nav = useNav();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const who = c.name ?? nicePhone(c.phone);
  const live = isLive(c);
  const play = async () => {
    setBusy(true);
    setErr(null);
    try {
      const r = await recordingLink(c.id);
      await Linking.openURL(r.url);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Couldn't open the recording.");
    } finally {
      setBusy(false);
    }
  };
  return (
    <View style={[ui.card, { gap: 6 }, live && { borderColor: C.green }]}>
      <Pressable onPress={onToggle} accessibilityRole="button" style={{ gap: 4 }}>
        <View style={ui.between}>
          <Text style={[ui.label, live && { color: C.green }]}>
            {KIND[c.kind]} · {who}
          </Text>
          <Text style={ui.note}>
            {ago(c.created_at)}
            {c.duration_s ? ` · ${callLength(c.duration_s)}` : ""}
          </Text>
        </View>
        <Text style={ui.body}>{live || !c.summary ? callStatusText(c) : c.summary.split("\n")[0]}</Text>
      </Pressable>
      {live && (
        <Pressable style={[ui.button, ui.small, { backgroundColor: C.red }]} onPress={() => hangupCall(c.id).catch(() => null)} accessibilityRole="button">
          <Text style={[ui.buttonText, { color: C.onRed }]}>Hang up</Text>
        </Pressable>
      )}
      {open && !live && (
        <View style={{ gap: 8 }}>
          {c.summary && <Text style={ui.body}>{c.summary.split("\n").slice(1).join("\n")}</Text>}
          {c.transcript?.length > 0 && (
            <View style={{ gap: 4, borderLeftWidth: 2, borderLeftColor: C.line, paddingLeft: 10 }}>
              {c.transcript.slice(0, 200).map((l, i) => (
                <Text key={i} style={ui.note}>
                  <Text style={{ fontWeight: "700", color: l.who === "you" ? C.gold : l.who === "assistant" ? C.silver : C.ink }}>{l.who === "you" ? "You" : l.who === "assistant" ? "Assistant" : who}: </Text>
                  {l.text}
                </Text>
              ))}
            </View>
          )}
          <View style={[ui.row, { gap: 8, flexWrap: "wrap" }]}>
            {(c.recording_id || c.answered_at) && (
              <Pressable style={[ui.ghost, ui.small]} onPress={play} disabled={busy} accessibilityRole="button">
                <Text style={ui.ghostText}>{busy ? "Opening…" : "Play recording"}</Text>
              </Pressable>
            )}
            <Pressable
              style={[ui.ghost, ui.small]}
              onPress={() => nav.compose({ channel: "call", toName: who, toAddress: c.phone, body: "", dealId: c.deal_id })}
              accessibilityRole="button"
            >
              <Text style={ui.ghostText}>Call back</Text>
            </Pressable>
            {c.deal_id && (
              <Pressable style={[ui.ghost, ui.small]} onPress={() => nav.go({ tab: "deals", dealId: c.deal_id! })} accessibilityRole="button">
                <Text style={ui.ghostText}>Open deal</Text>
              </Pressable>
            )}
            {c.outcome !== "do_not_call" && (
              <Pressable style={[ui.ghost, ui.small]} onPress={() => setDoNotCall({ phone: c.phone }).then(() => setErr("Marked do not call."), () => null)} accessibilityRole="button">
                <Text style={ui.ghostText}>Do not call</Text>
              </Pressable>
            )}
          </View>
          {err && <Text style={ui.note}>{err}</Text>}
        </View>
      )}
    </View>
  );
}
