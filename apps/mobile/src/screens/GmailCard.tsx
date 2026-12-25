import { useEffect, useState } from "react";
import { ActivityIndicator, Pressable, Text, View } from "react-native";
import { C, ui } from "../theme";
import { deskPlan } from "../bulk";
import { connectGmail, disconnectGmail, gmailReturn, myGmail, type GmailStatus } from "../gmail";

const RETURN_NOTE: Record<string, { ok: boolean; text: string }> = {
  connected: { ok: true, text: "Gmail connected. Approved intros can now send from your address." },
  cancelled: { ok: false, text: "Gmail wasn't connected (you closed Google's page)." },
  expired: { ok: false, text: "That link expired. Tap CONNECT GMAIL again." },
  failed: { ok: false, text: "Google didn't connect. Try again; if it keeps failing, your Google account may not be on the early-access list yet." },
};

/**
 * GMAIL FOR BUYER INTROS (Acq.Desk Pro, Phase 2b). Each person connects their own Gmail once; approved intros then send
 * from their address, one every 10 seconds, at most 100 a day, and buyers' replies come back into the deal.
 * Acq.Desk opens only the threads of intros it sent.
 */
export default function GmailCard() {
  const [plan, setPlan] = useState<boolean | null>(null);
  const [g, setG] = useState<GmailStatus | null | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(() => {
    const r = gmailReturn();
    return r ? RETURN_NOTE[r] ?? null : null;
  });

  useEffect(() => {
    deskPlan().then((p) => setPlan(!!p?.buyer_intros && p.role !== "viewer")).catch(() => setPlan(false));
    myGmail().then(setG).catch(() => setG(null));
  }, []);

  if (!plan || g === undefined || g === null) return null;

  async function go(fn: () => Promise<void>) {
    setBusy(true);
    setMsg(null);
    try {
      await fn();
    } catch (e) {
      setMsg({ ok: false, text: e instanceof Error ? e.message : "That didn't work." });
    } finally {
      setBusy(false);
    }
  }

  return (
    <View style={ui.card}>
      <Text style={ui.label}>Gmail for buyer intros</Text>
      {g.connected ? (
        <>
          <Text style={ui.body}>Connected as {g.email}.</Text>
          {g.problem ? <Text style={[ui.note, { color: C.red }]}>{g.problem}</Text> : null}
          <Text style={ui.note}>Approved intros send from this address, one every 10 seconds, up to 100 a day. Replies come back into the deal. Acq.Desk opens only the threads of intros it sent.</Text>
          <Pressable style={ui.ghost} disabled={busy} onPress={() => go(async () => { await disconnectGmail(); setG({ connected: false }); })} accessibilityRole="button">
            {busy ? <ActivityIndicator color={C.gold} /> : <Text style={ui.ghostText}>Disconnect</Text>}
          </Pressable>
        </>
      ) : (
        <>
          <Text style={ui.note}>Send approved buyer intros from your own Gmail address instead of one at a time from your mail app, and get buyers' replies back in the deal.</Text>
          <Pressable style={ui.button} disabled={busy} onPress={() => go(connectGmail)} accessibilityRole="button">
            {busy ? <ActivityIndicator color={C.onFill} /> : <Text style={ui.buttonText}>Connect Gmail</Text>}
          </Pressable>
        </>
      )}
      {msg && <Text style={[ui.note, { color: msg.ok ? C.green : C.red }]}>{msg.text}</Text>}
    </View>
  );
}
