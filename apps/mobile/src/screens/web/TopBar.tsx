import { useEffect, useState } from "react";
import { Pressable, Text, TextInput, View } from "react-native";
import { Feather } from "@expo/vector-icons";
import { useNav } from "../../nav";
import { C } from "../../theme";
import { supabase } from "../../supabase";
import { niceRuns } from "../../format";
import { ago, linkedPhone, type Device } from "../../phoneLink";
import { useVisiblePoll } from "../../freshness";

/** WEB: analyze from anywhere, see the linked phone, get to settings. */
export default function TopBar() {
  const nav = useNav();
  const [q, setQ] = useState("");
  const [phone, setPhone] = useState<Device | null | undefined>(undefined);
  const [latest, setLatest] = useState<{ agent: string | null; body: string | null; created_at: string } | null>(null);

  // the newest thing an agent did, live: updates the moment an agent acts
  const loadLatest = async () => {
    const { data } = await supabase.from("deal_events").select("agent, body, created_at").neq("kind", "followup").not("agent", "is", null).order("created_at", { ascending: false }).limit(1);
    setLatest(data?.[0] ?? null);
  };
  useEffect(() => {
    loadLatest();
    const ch = supabase
      .channel(`topbar-${nav.profile.id}`)
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "deal_events", filter: `user_id=eq.${nav.profile.id}` }, loadLatest)
      .subscribe();
    return () => {
      supabase.removeChannel(ch);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [nav.profile.id]);
  useVisiblePoll(loadLatest, 60000, [nav.profile.id]); // backstop for a missed realtime event; skipped while hidden

  const checkPhone = () => linkedPhone().then(setPhone).catch(() => setPhone(null));
  useEffect(() => {
    checkPhone();
  }, []);
  useVisiblePoll(checkPhone, 60000);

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
          placeholder="Analyze an address"
          placeholderTextColor={C.muted}
          style={{ flex: 1, color: C.ink, fontSize: 15, paddingVertical: 11, paddingHorizontal: 10 }}
          accessibilityLabel="Analyze an address"
        />
      </View>
      <Pressable onPress={() => nav.go({ tab: "home" })} style={{ flex: 1, flexDirection: "row", alignItems: "center", gap: 8, minWidth: 0 }} accessibilityRole="button" accessibilityLabel="Latest agent activity">
        {latest && (
          <>
            <View style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: C.green }} />
            <Text numberOfLines={1} style={{ flexShrink: 1, color: C.ink, fontSize: 13, fontWeight: "600" }}>{headline(latest.agent, latest.body)}</Text>
          </>
        )}
      </Pressable>
      <Pressable accessibilityRole="button"
        onPress={() => nav.go({ tab: "me" })}
        style={{ flexDirection: "row", alignItems: "center", gap: 8, borderColor: live ? C.green : C.line, borderWidth: 1, paddingHorizontal: 12, paddingVertical: 8 }}
      >
        <Feather name="smartphone" size={15} color={live ? C.green : C.muted} />
        <Text style={{ color: live ? C.green : C.muted, fontSize: 12, fontWeight: "700" }}>
          {phone === undefined ? "Phone…" : phone ? `${phone.label ?? "Phone"} · ${ago(phone.last_seen)}` : "Link your phone"}
        </Text>
      </Pressable>
      <Pressable accessibilityRole="button" onPress={() => nav.go({ tab: "me" })} hitSlop={8} accessibilityLabel="Settings">
        <View style={{ width: 34, height: 34, borderRadius: 17, borderColor: C.gold, borderWidth: 1, alignItems: "center", justifyContent: "center" }}>
          <Feather name="user" size={16} color={C.gold} />
        </View>
      </Pressable>
    </View>
  );
}

/** "Offer added 35 Burlingame to your pipeline." The agent, then the first part of what it did, nothing after. */
function headline(agent: string | null, body: string | null) {
  const name = agent === "pricer" ? "analyst" : agent; // the agent stored as "pricer" is shown as Analyst
  const who = name ? name[0].toUpperCase() + name.slice(1) : "Your agents";
  let what = niceRuns(body ?? "").split(/:| \(|, led by| \u00B7 |\. /)[0].trim().replace(/[.,;]+$/, "");
  if (!what) return `${who} is working.`;
  if (/^morning brief/i.test(what)) return `${who} wrote your morning brief.`;
  // "Added 35 Burlingame…" reads after the agent's name; "157 Englewood fits…" needs a colon
  const verb = /^[A-Z][a-z]+ed\b|^Drafted|^Scanned|^Moved/.test(what);
  return verb ? `${who} ${what[0].toLowerCase()}${what.slice(1)}.` : `${who}: ${what}.`;
}
