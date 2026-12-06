import { CALL_DNC_WARNING } from "@ares/engine/src/voice";
import { useEffect, useRef, useState } from "react";
import { ActivityIndicator, Pressable, Text, View } from "react-native";
import { C, ui } from "../theme";
import { nicePhone } from "../format";
import type { Outcome } from "../compose";
import { VoiceError, assistantCall, callStatusText, getCall, hangupCall, isLive, placeCall, setCallOk, voiceStatus, type Call, type VoiceStatus } from "../voice";

/**
 * Calling through the user's Acq. Desk number, inside the Composer's call sheet:
 * CALL THROUGH ACQ. DESK rings their phone, then the other person (recorded, transcribed, summarized on the deal);
 * HAVE MY ASSISTANT CALL is for people who agreed to calls. Renders nothing until calling is switched on.
 */
export default function CallPanel({ req, onDone, onLive }: { req: { toName: string; toAddress: string; dealId?: string | null }; onDone: (o: Outcome) => void; onLive?: (live: boolean) => void }) {
  const [s, setS] = useState<VoiceStatus | null>(null);
  const [busy, setBusy] = useState<"call" | "ai" | "hangup" | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [needConsent, setNeedConsent] = useState(false);
  const [consent, setConsent] = useState(false);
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
      if (needConsent && consent) await setCallOk(who);
      const r = await assistantCall({ ...who, purpose: "followup" });
      onDone({ ok: true, status: "logged", note: r.note });
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Couldn't start the assistant's call.");
      if (e instanceof VoiceError && e.data.needsConsent) setNeedConsent(true);
    } finally {
      setBusy(null);
    }
  };

  if (call) {
    return (
      <View style={[ui.card, { gap: 8, borderColor: C.green }]}>
        <Text style={[ui.label, { color: C.green }]}>{isLive(call) ? "LIVE CALL" : "CALL ENDED"}</Text>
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
            <Text style={ui.buttonText}>HANG UP</Text>
          </Pressable>
        )}
      </View>
    );
  }

  const box = (on: boolean, set: (v: boolean) => void, label: string) => (
    <Pressable onPress={() => set(!on)} style={[ui.row, { alignItems: "flex-start", gap: 10 }]} accessibilityRole="checkbox" accessibilityState={{ checked: on }}>
      <View style={{ width: 22, height: 22, borderRadius: 4, borderWidth: 1.5, borderColor: on ? C.gold : C.silver, backgroundColor: on ? C.gold : "transparent", marginTop: 1 }} />
      <Text style={[ui.note, { flex: 1 }]}>{label}</Text>
    </Pressable>
  );

  return (
    <View style={{ gap: 8 }}>
      <Pressable style={[ui.button, (busy !== null || (canOverride && !override)) && { opacity: 0.5 }]} disabled={busy !== null || (canOverride && !override)} onPress={go} accessibilityRole="button">
        {busy === "call" ? <ActivityIndicator color={C.bg} /> : <Text style={ui.buttonText}>CALL FROM {nicePhone(s.line!.from_number)}</Text>}
      </Pressable>
      <Text style={ui.note}>
        We ring {s.line?.my_phone ? nicePhone(s.line.my_phone) : "your phone"} first. Answer and press 1, and we connect you. They see your Acq. Desk number. The call is recorded (both sides hear a notice), and the summary goes on the deal.
      </Text>
      {canOverride && box(override, setOverride, "They've asked me to call them since they said not to.")}
      <Pressable style={[ui.ghost, (busy !== null || (needConsent && !consent)) && { opacity: 0.5 }]} disabled={busy !== null || (needConsent && !consent)} onPress={assistant} accessibilityRole="button">
        {busy === "ai" ? <ActivityIndicator color={C.green} /> : <Text style={ui.ghostText}>HAVE MY ASSISTANT CALL</Text>}
      </Pressable>
      {needConsent && box(consent, setConsent, "They agreed to get calls from my assistant. It says it's automated, never talks price, and stops if they ask.")}
      <Text style={ui.note}>{CALL_DNC_WARNING}</Text>
      {err && <Text style={ui.error}>{err}</Text>}
      <Text style={[ui.note, { textAlign: "center" }]}>or</Text>
    </View>
  );
}
