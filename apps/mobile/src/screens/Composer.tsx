import { DNC_WARNING } from "@ares/engine";
import { nicePhone } from "../format";
import { useEffect, useState } from "react";
import { ActivityIndicator, Modal, Platform, Pressable, ScrollView, Text, TextInput, View } from "react-native";
import { C, ui } from "../theme";
import { openCall, openEmail, openText, type Outcome } from "../compose";
import { ago, linkedPhone, queueToPhone, type Device } from "../phoneLink";
import { MessagesError, sendText, textingStatus, type Line } from "../messages";
import CallPanel from "./CallPanel";

export interface ComposeRequest {
  channel: "text" | "email" | "call";
  toName: string;
  toAddress: string;
  subject?: string;
  body: string;
  dealId?: string | null;
  agent?: string;
}

/**
 * Every message is reviewed and editable before it goes. On a phone it opens in the phone's own
 * Messages/Mail/dialer; on the web dashboard it goes to the user's linked phone (their own number),
 * or for email, the computer's mail app.
 */
export default function Composer({ req, onDone }: { req: ComposeRequest | null; onDone: (o: Outcome) => void }) {
  const [body, setBody] = useState("");
  const [subject, setSubject] = useState("");
  const [phone, setPhone] = useState<Device | null | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [line, setLine] = useState<Line | null>(null);
  const [askOk, setAskOk] = useState(false);
  const [ok, setOk] = useState(false);
  const [onCall, setOnCall] = useState(false);
  const web = Platform.OS === "web";

  useEffect(() => {
    if (!req) return;
    setBody(req.body);
    setSubject(req.subject ?? "");
    setErr(null);
    setAskOk(false);
    setOk(false);
    if (web) linkedPhone().then(setPhone).catch(() => setPhone(null));
    // the in-app number is offered only when texting runs through it (texting_mode "line"); by default texts go from the phone
    setLine(null);
    if (req.channel === "text") textingStatus().then((s) => setLine(s.mode === "line" ? s.line : null)).catch(() => setLine(null));
  }, [req, web]);

  if (!req) return null;
  const verb = req.channel === "text" ? "TEXT" : req.channel === "email" ? "EMAIL" : "CALL";

  async function here() {
    setBusy(true);
    const o =
      req!.channel === "text" ? await openText(req!.toAddress, body) : req!.channel === "email" ? await openEmail(req!.toAddress, subject, body) : await openCall(req!.toAddress);
    setBusy(false);
    onDone(o);
  }

  /** Send from the user's AcqDesk texting number, so replies land in Messages with Envoy's draft. */
  async function viaLine() {
    setBusy(true);
    setErr(null);
    try {
      const r = await sendText({ phone: req!.toAddress, name: req!.toName, dealId: req!.dealId ?? null, body, textOk: askOk && ok ? true : undefined, fromDraft: !!req!.agent });
      if (!r.ok) setErr(r.error ?? "The text didn't go through.");
      else onDone({ ok: true, status: "sent", note: `Texted ${req!.toName} from ${nicePhone(line!.from_number)}. Replies show up in Messages.` });
    } catch (e) {
      if (e instanceof MessagesError && e.data.needsTextOk) setAskOk(true);
      setErr(e instanceof Error ? e.message : "Couldn't send. Try again.");
    } finally {
      setBusy(false);
    }
  }

  async function viaPhone() {
    setBusy(true);
    setErr(null);
    try {
      await queueToPhone({
        deal_id: req!.dealId ?? null,
        channel: req!.channel,
        to_name: req!.toName,
        to_address: req!.toAddress,
        subject: subject || null,
        body,
        agent: req!.agent ?? null,
      });
      onDone({ ok: true, status: "queued", note: `Sent to your ${phone?.label ?? "phone"}. Tap send there; it goes out from your own ${req!.channel === "email" ? "email" : "number"}.` });
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Couldn't reach your phone.");
    } finally {
      setBusy(false);
    }
  }

  const phoneLine =
    phone === undefined ? "Checking your phone…" : phone ? `${phone.label ?? "Phone"} linked · ${ago(phone.last_seen)}` : "No phone linked yet. Open AcqDesk on your phone and sign in; it links automatically.";

  return (
    <Modal transparent animationType="fade" visible onRequestClose={() => onDone({ ok: false, status: "cancelled" })}>
      <View style={{ flex: 1, backgroundColor: "rgba(27,31,29,0.45)", justifyContent: "center", padding: 16 }}>
        <View style={[ui.card, { maxWidth: 620, width: "100%", alignSelf: "center", gap: 10, maxHeight: "92%" }]}>
          <Text style={ui.label}>
            {verb} · {req.toName}
          </Text>
          <Text style={ui.note}>{req.channel === "email" ? req.toAddress : nicePhone(req.toAddress)}</Text>
          {req.channel === "email" && <TextInput accessibilityLabel="Subject" style={ui.input} value={subject} onChangeText={setSubject} placeholder="Subject" placeholderTextColor={C.muted} />}
          {req.channel !== "call" && (
            <ScrollView style={{ maxHeight: 340 }}>
              <TextInput
                style={[ui.input, { minHeight: 200, textAlignVertical: "top", fontSize: 15 }]}
                value={body}
                onChangeText={setBody}
                multiline
                accessibilityLabel="Message"
              />
            </ScrollView>
          )}
          {req.channel !== "call" && <Text style={ui.note}>Edit anything. Nothing goes out until you hit send.</Text>}
          {req.channel === "text" && <Text style={ui.note}>{DNC_WARNING}</Text>}
          {err && <Text style={ui.error}>{err}</Text>}
          {req.channel === "call" && <CallPanel req={req} onDone={onDone} onLive={setOnCall} />}

          {req.channel === "text" && line && (
            <>
              {askOk && (
                <Pressable onPress={() => setOk(!ok)} style={[ui.row, { alignItems: "flex-start", gap: 10 }]} accessibilityRole="checkbox" accessibilityState={{ checked: ok }}>
                  <View style={{ width: 22, height: 22, borderRadius: 4, borderWidth: 1.5, borderColor: ok ? C.gold : C.silver, backgroundColor: ok ? C.fill : "transparent", marginTop: 1 }} />
                  <Text style={[ui.note, { flex: 1 }]}>They agreed to get texts from me. Texting people who didn't agree breaks carrier rules and can get your number blocked.</Text>
                </Pressable>
              )}
              <Pressable style={[ui.button, (busy || !body.trim() || (askOk && !ok)) && { opacity: 0.5 }]} disabled={busy || !body.trim() || (askOk && !ok)} onPress={viaLine} accessibilityRole="button">
                {busy ? <ActivityIndicator color={C.onFill} /> : <Text style={ui.buttonText}>Send from {nicePhone(line.from_number)}</Text>}
              </Pressable>
              <Text style={[ui.note, { textAlign: "center" }]}>or</Text>
            </>
          )}

          {onCall ? null : web ? (
            <>
              <Text style={[ui.note, { color: phone ? C.green : C.muted }]}>{phoneLine}</Text>
              {(phone || req.channel !== "text") && (
                <Pressable style={[ui.button, (!phone || busy) && { opacity: 0.5 }]} disabled={!phone || busy} onPress={viaPhone} accessibilityRole="button">
                  {busy ? <ActivityIndicator color={C.onFill} /> : <Text style={ui.buttonText}>{req.channel === "call" ? "Call from my phone" : `Send from my phone`}</Text>}
                </Pressable>
              )}
              {req.channel === "text" && (
                // no phone linked is no dead end: the words can still be copied and sent by hand
                <Pressable style={[phone ? ui.ghost : ui.button, busy && { opacity: 0.6 }]} onPress={here} disabled={busy || !body.trim()} accessibilityRole="button">
                  <Text style={phone ? ui.ghostText : ui.buttonText}>Copy the text to send it myself</Text>
                </Pressable>
              )}
              {req.channel === "email" && (
                <Pressable style={ui.ghost} onPress={here} accessibilityRole="button">
                  <Text style={ui.ghostText}>Open in this computer's mail</Text>
                </Pressable>
              )}
            </>
          ) : (
            <Pressable style={[ui.button, busy && { opacity: 0.6 }]} onPress={here} disabled={busy} accessibilityRole="button">
              {busy ? <ActivityIndicator color={C.onFill} /> : <Text style={ui.buttonText}>{req.channel === "text" ? "Open in messages" : req.channel === "email" ? "Open in mail" : `Call ${req.toName}`}</Text>}
            </Pressable>
          )}
          <Pressable style={{ alignItems: "center", padding: 8 }} onPress={() => onDone({ ok: false, status: "cancelled" })} accessibilityRole="button">
            <Text style={ui.note}>Cancel</Text>
          </Pressable>
        </View>
      </View>
    </Modal>
  );
}
