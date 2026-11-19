import { useEffect, useState } from "react";
import { Pressable, Text, TextInput, View } from "react-native";
import { Feather } from "@expo/vector-icons";
import { useNav } from "../../nav";
import { C } from "../../theme";
import { ago, linkedPhone, type Device } from "../../phoneLink";

/** WEB: analyze from anywhere, see the linked phone, get to settings. */
export default function TopBar() {
  const nav = useNav();
  const [q, setQ] = useState("");
  const [phone, setPhone] = useState<Device | null | undefined>(undefined);

  useEffect(() => {
    const check = () => linkedPhone().then(setPhone).catch(() => setPhone(null));
    check();
    const t = setInterval(check, 60000);
    return () => clearInterval(t);
  }, []);

  const go = () => {
    if (!q.trim()) return;
    nav.go({ tab: "search", address: q.trim() });
    setQ("");
  };
  const live = phone && Date.now() - new Date(phone.last_seen).getTime() < 10 * 60000;

  return (
    <View style={{ height: 64, flexDirection: "row", alignItems: "center", gap: 14, paddingHorizontal: 32, borderBottomColor: C.line, borderBottomWidth: 1 }}>
      <View style={{ flex: 1, maxWidth: 560, flexDirection: "row", alignItems: "center", borderColor: C.line, borderWidth: 1, backgroundColor: C.card, paddingHorizontal: 12 }}>
        <Feather name="search" size={16} color={C.muted} />
        <TextInput
          value={q}
          onChangeText={setQ}
          onSubmitEditing={go}
          placeholder="Analyze an address (e.g. 303 Marston)"
          placeholderTextColor={C.muted}
          style={{ flex: 1, color: C.ink, fontSize: 15, paddingVertical: 11, paddingHorizontal: 10 }}
          accessibilityLabel="Analyze an address"
        />
      </View>
      <View style={{ flex: 1 }} />
      <Pressable
        onPress={() => nav.go({ tab: "me" })}
        style={{ flexDirection: "row", alignItems: "center", gap: 8, borderColor: live ? C.green : C.line, borderWidth: 1, paddingHorizontal: 12, paddingVertical: 8 }}
      >
        <Feather name="smartphone" size={15} color={live ? C.green : C.muted} />
        <Text style={{ color: live ? C.green : C.muted, fontSize: 12, fontWeight: "700" }}>
          {phone === undefined ? "Phone…" : phone ? `${phone.label ?? "Phone"} · ${ago(phone.last_seen)}` : "Link your phone"}
        </Text>
      </Pressable>
      <Pressable onPress={() => nav.go({ tab: "me" })} hitSlop={8} accessibilityLabel="Settings">
        <View style={{ width: 34, height: 34, borderRadius: 17, borderColor: C.gold, borderWidth: 1, alignItems: "center", justifyContent: "center" }}>
          <Feather name="user" size={16} color={C.gold} />
        </View>
      </Pressable>
    </View>
  );
}
