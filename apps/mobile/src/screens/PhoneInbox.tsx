import { useCallback, useEffect, useState } from "react";
import { AppState, Pressable, Text, View } from "react-native";
import { Feather } from "@expo/vector-icons";
import { C, ui } from "../theme";
import { openCall, openEmail, openText } from "../compose";
import { heartbeat, listenForPhoneMessages, markOutbox, queuedForPhone, type OutboxItem } from "../phoneLink";
import { logEvent } from "../data";

/**
 * On the phone: messages sent from the web dashboard land here, live. One tap opens each in the phone's own
 * Messages/Mail/dialer so it goes out from the user's own number and email.
 */
export default function PhoneInbox({ userId, onHandled }: { userId: string; onHandled: () => void }) {
  const [items, setItems] = useState<OutboxItem[]>([]);

  const refresh = useCallback(() => {
    queuedForPhone().then(setItems).catch(() => {});
  }, []);

  useEffect(() => {
    heartbeat();
    refresh();
    const beat = setInterval(heartbeat, 120000);
    const stop = listenForPhoneMessages(userId, (i) => setItems((xs) => (xs.some((x) => x.id === i.id) ? xs : [...xs, i])));
    const sub = AppState.addEventListener("change", (s) => {
      if (s === "active") {
        heartbeat();
        refresh();
      }
    });
    return () => {
      clearInterval(beat);
      stop();
      sub.remove();
    };
  }, [userId, refresh]);

  async function send(i: OutboxItem) {
    const o =
      i.channel === "text" ? await openText(i.to_address, i.body) : i.channel === "email" ? await openEmail(i.to_address, i.subject ?? "", i.body) : await openCall(i.to_address);
    const status = o.status === "cancelled" ? "cancelled" : o.ok ? (o.status === "sent" ? "sent" : "opened") : "failed";
    await markOutbox(i.id, status);
    if (o.ok && i.deal_id) {
      const what = i.channel === "call" ? `Called ${i.to_name ?? i.to_address} from your phone` : `${i.channel === "text" ? "Text" : "Email"} to ${i.to_name ?? i.to_address} ${o.status === "sent" ? "sent" : "opened"} from your phone`;
      await logEvent(i.deal_id, { kind: i.channel, agent: i.agent ?? "logger", party: i.to_name, body: what });
    }
    setItems((xs) => xs.filter((x) => x.id !== i.id));
    onHandled();
  }

  async function skip(i: OutboxItem) {
    await markOutbox(i.id, "cancelled");
    setItems((xs) => xs.filter((x) => x.id !== i.id));
  }

  if (!items.length) return null;
  return (
    <View style={{ borderBottomColor: C.gold, borderBottomWidth: 1, backgroundColor: C.card, padding: 12, gap: 8 }}>
      <View style={ui.row}>
        <Feather name="smartphone" size={16} color={C.gold} />
        <Text style={ui.label}>FROM YOUR DASHBOARD · {items.length} TO SEND</Text>
      </View>
      {items.slice(0, 3).map((i) => (
        <View key={i.id} style={ui.between}>
          <View style={{ flex: 1 }}>
            <Text style={{ color: C.ink, fontWeight: "700" }} numberOfLines={1}>
              {i.channel === "call" ? "Call" : i.channel === "text" ? "Text" : "Email"} {i.to_name ?? i.to_address}
            </Text>
            {i.channel !== "call" && (
              <Text style={ui.note} numberOfLines={1}>
                {i.body}
              </Text>
            )}
          </View>
          <Pressable style={[ui.button, ui.small]} onPress={() => send(i)} accessibilityRole="button">
            <Text style={ui.buttonText}>{i.channel === "call" ? "CALL" : "SEND"}</Text>
          </Pressable>
          <Pressable onPress={() => skip(i)} hitSlop={8} accessibilityRole="button" accessibilityLabel="Skip">
            <Feather name="x" size={18} color={C.muted} />
          </Pressable>
        </View>
      ))}
    </View>
  );
}
