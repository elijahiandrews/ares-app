import { CALL_DNC_WARNING, CONSENT_HOW_LABEL, consentProblem, type ConsentHow } from "@ares/engine/src/voice";
import { useEffect, useRef, useState } from "react";
import { ActivityIndicator, Pressable, Text, TextInput, View } from "react-native";
import { C, ui } from "../theme";
import { nicePhone } from "../format";
import type { Outcome } from "../compose";
import { VoiceError, assistantCall, callStatusText, getCall, hangupCall, isLive, placeCall, setCallOk, voiceStatus, type Call, type VoiceStatus } from "../voice";

/**
 * Calling through the user's Acq.Desk number, inside the Composer's call sheet:
 * CALL THROUGH ACQ. DESK rings their phone, then the other person (recorded, transcribed, summarized on the deal);
 * HAVE MY ASSISTANT CALL is for people who agreed to calls. Renders nothing until calling is switched on.
 */
export default function CallPanel({ req, onDone, onLive }: { req: { toName: string; toAddress: string; dealId?: string | null }; onDone: (o: Outcome) => void; onLive?: (live: boolean) => void }) {
  const [s, setS] = useState<VoiceStatus | null>(null);
  const [busy, setBusy] = useState<"call" | "ai" | "hangup" | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [needConsent, setNeedConsent] = useState(false);
  const [how, setHow] = useState<ConsentHow | null>(null);
  const [words, setWords] = useState("");
  const [biz, setBiz] = useState("");
  const [recUrl, setRecUrl] = useState("");
  const [canOverride, setCanOverride] = useState(false);
  const [override, setOverride] = useState(false);
  const [call, setCall] = useState<Call | null>(null);
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);

  useEffect(() => {
    voiceStatus(true).then(setS);
    return () => {
      if (timer.current) clearInterval(timer.current);
    };
  }, []);

  // follow the call until it ends, then hand back: the server writes the summary to the deal
  const follow = (id: string) => {
    onLive?.(true);
    timer.current = setInterval(async () => {
      const c = await getCall(id).catch(() => null);
      if (!c) return;
      setCall(c);
      if (!isLive(c)) {
        if (timer.current) clearInterval(timer.current);
        onLive?.(false);
        setTimeout(() => onDone({ ok: true, status: "logged", note: c.status === "completed" ? "Call saved. The summary lands on the deal in a few seconds." : `${callStatusText(c)}. Saved to the deal.` }), 1200);
      }
    }, 2000);
    setErr(null);
    setCall({ id, status: "ringing_you", kind: "bridge", name: req.toName } as Call);
  };

  if (!s?.ready) return null;
  const who = { phone: req.toAddress, name: req.toName, dealId: req.dealId ?? null };

  const go = async () => {
    setBusy("call");
    setErr(null);
    try {
      const r = await placeCall({ ...who, override: override || undefined });
      follow(r.callId);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Couldn't place the call.");
      if (e instanceof VoiceError && e.data.canOverride) setCanOverride(true);
    } finally {
      setBusy(null);
    }
  };
  const assistant = async () => {
    setBusy("ai");
    setErr(null);
    try {
      if (needConsent && consentReady) await setCallOk(who, { how: how!, words: words.trim(), business: biz.trim(), recordingUrl: recUrl.trim() || undefined });
      const r = await assistantCall({ ...who, purpose: "followup" });
      onDone({ ok: true, status: "logged", note: r.note });
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Couldn't start the assistant's call.");
      if (e instanceof VoiceError && e.data.needsConsent) {
        setNeedConsent(true);
        if (typeof e.data.business === "string" && !biz) setBiz(e.data.business);
      }
    } finally {
      setBusy(null);
    }
  };

  if (call) {
    return (
      <View style={[ui.card, { gap: 8, borderColor: C.green }]}>
        <Text style={[ui.label, { color: C.green }]}>{isLive(call) ? "Live call" : "Call ended"}</Text>
        <Text style={ui.body}>{callStatusText(call)}</Text>
        {isLive(call) && (
          <Pressable
            style={[ui.button, { backgroundColor: C.red }, busy === "hangup" && { opacity: 0.6 }]}
            disabled={busy === "hangup"}
            onPress={async () => {
              setBusy("hangup");
              await hangupCall(call.id).catch(() => null);
              setBusy(null);
            }}
            accessibilityRole="button"
          >
            <Text style={[ui.buttonText, { color: C.onRed }]}>Hang up</Text>
          </Pressable>
        )}
      </View>
    );
  }

  const consentReady = !!how && !consentProblem({ how, words, business: biz, recordingUrl: recUrl.trim() || null });
  const box = (on: boolean, set: (v: boolean) => void, label: string) => (
    <Pressable onPress={() => set(!on)} style={[ui.row, { alignItems: "flex-start", gap: 10 }]} accessibilityRole="checkbox" accessibilityState={{ checked: on }}>
      <View style={{ width: 22, height: 22, borderRadius: 4, borderWidth: 1.5, borderColor: on ? C.gold : C.silver, backgroundColor: on ? C.fill : "transparent", marginTop: 1 }} />
      <Text style={[ui.note, { flex: 1 }]}>{label}</Text>
    </Pressable>
  );

  return (
    <View style={{ gap: 8 }}>
      <Pressable style={[ui.button, (busy !== null || (canOverride && !override)) && { opacity: 0.5 }]} disabled={busy !== null || (canOverride && !override)} onPress={go} accessibilityRole="button">
        {busy === "call" ? <ActivityIndicator color={C.onFill} /> : <Text style={ui.buttonText}>Call from {nicePhone(s.line!.from_number)}</Text>}
      </Pressable>
      <Text style={ui.note}>
        We ring {s.line?.my_phone ? nicePhone(s.line.my_phone) : "your phone"} first. Answer and press 1, and we connect you. They see your Acq.Desk number. The call is recorded (both sides hear a notice), and the summary goes on the deal.
      </Text>
      {canOverride && box(override, setOverride, "They've asked me to call them since they said not to.")}
      <Pressable style={[ui.ghost, (busy !== null || (needConsent && !consentReady)) && { opacity: 0.5 }]} disabled={busy !== null || (needConsent && !consentReady)} onPress={assistant} accessibilityRole="button">
        {busy === "ai" ? <ActivityIndicator color={C.green} /> : <Text style={ui.ghostText}>Have my assistant call</Text>}
      </Pressable>
      {needConsent && (
        <View style={{ gap: 8 }}>
          <Text style={ui.label}>Their consent to assistant calls</Text>
          <Text style={ui.note}>An automated voice needs their agreement to calls from your business. Record how they agreed and their exact words. The assistant says it's automated, never talks price, and stops if they ask.</Text>
          <View style={[ui.row, { flexWrap: "wrap", gap: 6 }]}>
            {(Object.keys(CONSENT_HOW_LABEL) as ConsentHow[]).map((k) => (
              <Pressable key={k} onPress={() => setHow(k)} style={[ui.ghost, { paddingVertical: 6, paddingHorizontal: 10 }, how === k && { borderColor: C.green, backgroundColor: C.fill }]} accessibilityRole="radio" accessibilityState={{ selected: how === k }}>
                <Text style={[ui.ghostText, how === k && { color: C.onFill }]}>{CONSENT_HOW_LABEL[k]}</Text>
              </Pressable>
            ))}
          </View>
          <TextInput accessibilityLabel="Their exact words" style={[ui.input, { minHeight: 60 }]} multiline value={words} onChangeText={setWords} placeholder="Their exact words, e.g. “Yes, have your assistant call me about the house.”" placeholderTextColor={C.muted} />
          <TextInput accessibilityLabel="The business they agreed to hear from" style={ui.input} value={biz} onChangeText={setBiz} placeholder="The business they agreed to hear from" placeholderTextColor={C.muted} />
          {how === "recorded_call" && <TextInput accessibilityLabel="Link to the call recording (https://…)" style={ui.input} value={recUrl} onChangeText={setRecUrl} placeholder="Link to the call recording (https://…)" placeholderTextColor={C.muted} autoCapitalize="none" />}
          {how && consentProblem({ how, words, business: biz, recordingUrl: recUrl.trim() || null }) && <Text style={ui.note}>{consentProblem({ how, words, business: biz, recordingUrl: recUrl.trim() || null })}</Text>}
        </View>
      )}
      <Text style={ui.note}>{CALL_DNC_WARNING}</Text>
      {err && <Text style={ui.error}>{err}</Text>}
      <Text style={[ui.note, { textAlign: "center" }]}>or</Text>
    </View>
  );
}
