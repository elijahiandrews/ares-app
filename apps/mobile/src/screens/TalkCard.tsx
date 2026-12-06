import { useCallback, useEffect, useState } from "react";
import { ActivityIndicator, Pressable, Text, TextInput, View } from "react-native";
import { Feather } from "@expo/vector-icons";
import { supabase } from "../supabase";
import { useVisiblePoll } from "../freshness";
import { useNav } from "../nav";
import { voiceStatus } from "../voice";
import { C, ui } from "../theme";

type Cmd = { id: string; channel: "app" | "voice" | "sms"; body: string; reply: string | null; status: string; expires_at: string | null; created_at: string };

const pretty = (p: string) => p.replace(/^\+1(\d{3})(\d{3})(\d{4})$/, "($1) $2-$3");
const via: Record<Cmd["channel"], string> = { app: "typed", voice: "by voice", sms: "by text" };

/**
 * TALK TO YOUR AGENTS: one line to give the agents an order, by typing here, calling your Acq. Desk number from
 * your own phone, or texting it. Replies land here. Approving a max offer waits for YES (a tap here, or YES from
 * your phone within 10 minutes); nothing is sent, signed or spent from here.
 */
export default function TalkCard() {
  const nav = useNav();
  const [rows, setRows] = useState<Cmd[] | null>(null);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [line, setLine] = useState<string | null>(null);

  const load = useCallback(async () => {
    const { data } = await supabase.from("agent_commands").select("id,channel,body,reply,status,expires_at,created_at").order("created_at", { ascending: false }).limit(6);
    setRows(((data ?? []) as Cmd[]).reverse());
  }, []);
  useEffect(() => {
    load();
    voiceStatus().then((s) => setLine(s.line?.from_number ?? null));
  }, [load, nav.version]);
  useVisiblePoll(load, 15000, [load]); // voice and texted orders show up here too

  const send = async (say: string) => {
    const t = say.trim();
    if (!t || busy) return;
    setBusy(true);
    setErr(null);
    try {
      const { data, error } = await supabase.functions.invoke<{ reply?: string; error?: string }>("agents", { body: { action: "command", text: t } });
      if (error || data?.error) setErr(data?.error ?? "Your agents didn't answer. Try again in a moment.");
      else setText("");
      await load();
      nav.touch(); // an approval or a run changes the deals on screen
    } finally {
      setBusy(false);
    }
  };

  const waiting = rows?.slice().reverse().find((r) => r.status === "awaiting_yes" && r.expires_at && Date.parse(r.expires_at) > Date.now());

  return (
    <View style={[ui.card, { gap: 10 }]}>
      <View style={ui.between}>
        <Text style={ui.label}>TALK TO YOUR AGENTS</Text>
        <Feather name="mic" size={15} color={C.gold} />
      </View>
      <Text style={ui.note}>
        {line
          ? `Type below, or call or text ${pretty(line)} from your phone. Approvals wait for your YES.`
          : "Type an order below. Approvals wait for your YES. Get your Acq. Desk number in Messages → Calls to talk to your agents by phone."}
      </Text>

      {rows === null ? (
        <ActivityIndicator color={C.gold} />
      ) : rows.length === 0 ? (
        <Text style={ui.note}>Try "my deals today", "run my agents", or "approve 1185 Seward".</Text>
      ) : (
        <View style={{ gap: 8 }}>
          {rows.map((r) => (
            <View key={r.id} style={{ gap: 3 }}>
              <Text style={[ui.body, { fontWeight: "700" }]}>
                {r.body} <Text style={[ui.note, { fontSize: 11 }]}>· {via[r.channel]}</Text>
              </Text>
              {r.reply ? <Text style={[ui.body, { color: C.muted }]}>{r.reply}</Text> : null}
            </View>
          ))}
        </View>
      )}

      {waiting && (
        <View style={[ui.row, { flexWrap: "wrap" }]}>
          <Pressable style={[ui.button, ui.small, { flexGrow: 1 }]} onPress={() => send("yes")} disabled={busy} accessibilityRole="button">
            <Text style={ui.buttonText}>YES, APPROVE</Text>
          </Pressable>
          <Pressable style={[ui.ghost, ui.small, { flexGrow: 1 }]} onPress={() => send("no")} disabled={busy} accessibilityRole="button">
            <Text style={ui.ghostText}>NO</Text>
          </Pressable>
        </View>
      )}

      <View style={ui.row}>
        <TextInput
          style={[ui.input, { flex: 1, paddingVertical: 10, fontSize: 15 }]}
          value={text}
          onChangeText={setText}
          placeholder="Tell your agents what to do"
          placeholderTextColor={C.muted}
          returnKeyType="send"
          onSubmitEditing={() => send(text)}
          editable={!busy}
          accessibilityLabel="Order for your agents"
        />
        <Pressable style={[ui.button, ui.small, { opacity: text.trim() ? 1 : 0.5 }]} onPress={() => send(text)} disabled={busy || !text.trim()} accessibilityRole="button" accessibilityLabel="Send to your agents">
          {busy ? <ActivityIndicator color={C.bg} /> : <Feather name="send" size={16} color={C.bg} />}
        </Pressable>
      </View>
      {err && <Text style={ui.error}>{err}</Text>}
    </View>
  );
}
