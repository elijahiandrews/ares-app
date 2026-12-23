import { useEffect, useRef, useState, type ComponentRef } from "react";
import { Modal, Pressable, Text, useWindowDimensions, View } from "react-native";
import { Feather } from "@expo/vector-icons";
import { useNav, type Tab } from "../../nav";
import { C, setTheme, useTheme } from "../../theme";
import { supabase } from "../../supabase";
import { niceRuns } from "../../format";
import { ago, linkedPhone, type Device } from "../../phoneLink";
import { useVisiblePoll } from "../../freshness";
import Wordmark from "../../Wordmark";
import SearchBox from "../SearchBox";
import AgentStatus from "./AgentStatus";

export type TopTab = { key: Tab; label: string };

/**
 * WEB: the one bar across the top (redesign, Dec 22: it replaces the sidebar). The logo, the tabs, search from
 * anywhere, the agents (tap for today's actions, the next check-in and Run agents now), light or dark, and settings.
 * Under it, one quiet line: the newest thing an agent did, and the linked phone.
 */
export default function TopBar({ tabs }: { tabs: TopTab[] }) {
  const nav = useNav();
  const theme = useTheme();
  const { width } = useWindowDimensions();
  const [phone, setPhone] = useState<Device | null | undefined>(undefined);
  const [latest, setLatest] = useState<{ agent: string | null; body: string | null; created_at: string } | null>(null);
  // the agents panel opens under its button; `at` is where that is on the page
  const [at, setAt] = useState<{ top: number; right: number } | null>(null);
  const agentsButton = useRef<ComponentRef<typeof View>>(null);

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

  // a tab change or a resize closes the agents panel (it is placed from the button's position)
  useEffect(() => setAt(null), [nav.route, width]);

  const live = phone && Date.now() - new Date(phone.last_seen).getTime() < 10 * 60000;
  const off = nav.agentsOff;
  const dark = theme === "dark";
  const initials = (nav.profile.full_name ?? "")
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0].toUpperCase())
    .join("");
  const onSettings = nav.route.tab === "me" && !nav.route.dealId;

  const openAgents = () =>
    agentsButton.current?.measureInWindow((x: number, y: number, w: number, h: number) => setAt({ top: y + h + 8, right: Math.max(12, width - (x + w)) }));

  const pill = { height: 44, borderRadius: 22, borderWidth: 1, borderColor: C.line, flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 14 } as const;

  return (
    <View style={{ zIndex: 50, borderBottomColor: C.line, borderBottomWidth: 1, backgroundColor: C.bg }}>
      <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", columnGap: 16, rowGap: 10, paddingHorizontal: 32, paddingTop: 12, paddingBottom: 10 }}>
        {/* the wordmark opens the homepage, signed in (Elijah, Dec 6: no need to sign out to see it) */}
        <Pressable
          onPress={() => { if (typeof window !== "undefined") window.location.href = "/?home"; }}
          accessibilityRole="link"
          accessibilityLabel="Acq.Desk homepage"
        >
          <Wordmark size={19} />
        </Pressable>
        <View accessibilityRole="tablist" style={{ flexDirection: "row", flexWrap: "wrap", gap: 4 }}>
          {tabs.map((t) => {
            const on = nav.route.tab === t.key || (t.key === "deals" && !!nav.route.dealId);
            return (
              <Pressable
                key={t.key}
                onPress={() => nav.go({ tab: t.key })}
                accessibilityRole="tab"
                accessibilityState={{ selected: on }}
                accessibilityLabel={t.label}
                style={{ height: 40, justifyContent: "center", paddingHorizontal: 16, borderRadius: 20, backgroundColor: on ? C.sunk : "transparent" }}
              >
                <Text numberOfLines={1} style={{ color: on ? C.ink : C.muted, fontSize: 14, fontWeight: on ? "700" : "500" }}>{t.label}</Text>
              </Pressable>
            );
          })}
        </View>
        <View style={{ flexGrow: 1, flexShrink: 1, flexBasis: 240, flexDirection: "row", flexWrap: "wrap", alignItems: "center", justifyContent: "flex-end", gap: 10, zIndex: 60 }}>
          <View style={{ flexGrow: 0, flexShrink: 1, flexBasis: 320, minWidth: 200, zIndex: 60 }}>
            <SearchBox floating />
          </View>
          <Pressable
            ref={agentsButton}
            onPress={() => (at ? setAt(null) : openAgents())}
            accessibilityRole="button"
            accessibilityState={{ expanded: !!at }}
            accessibilityLabel={off ? `${off.title}. Open for details` : "8 agents on. Open for today's actions and Run agents now"}
            style={[pill, at && { backgroundColor: C.sunk }]}
          >
            <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: off ? C.silver : C.green }} />
            <Text style={{ color: off ? C.muted : C.gold, fontSize: 13, fontWeight: "700" }}>{off ? "Agents off" : "8 agents on"}</Text>
          </Pressable>
          <Pressable
            onPress={() => setTheme(dark ? "light" : "dark")}
            accessibilityRole="switch"
            accessibilityState={{ checked: dark }}
            accessibilityLabel="Dark mode"
            style={[pill, { backgroundColor: C.sunk }]}
          >
            <Feather name={dark ? "sun" : "moon"} size={15} color={C.ink} />
            <Text style={{ color: C.ink, fontSize: 13, fontWeight: "700" }}>{dark ? "Light" : "Dark"}</Text>
          </Pressable>
          <Pressable
            onPress={() => nav.go({ tab: "me" })}
            accessibilityRole="button"
            accessibilityLabel="Settings"
            style={{ width: 44, height: 44, borderRadius: 22, borderWidth: 1, borderColor: onSettings ? C.gold : C.line, backgroundColor: C.sunk, alignItems: "center", justifyContent: "center" }}
          >
            {initials ? <Text style={{ color: C.ink, fontSize: 13, fontWeight: "800" }}>{initials}</Text> : <Feather name="user" size={16} color={C.ink} />}
          </Pressable>
        </View>
      </View>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 14, paddingHorizontal: 32, paddingBottom: 10, minHeight: 28 }}>
        <Pressable onPress={() => nav.go({ tab: "home" })} style={{ flex: 1, flexDirection: "row", alignItems: "center", gap: 8, minWidth: 0 }} accessibilityRole="button" accessibilityLabel="Latest agent activity">
          {/* the command center shows the latest action itself, with the agent's mark */}
          {latest && !(nav.route.tab === "home" && !nav.route.dealId) && (
            <>
              <View style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: C.green }} />
              <Text numberOfLines={1} style={{ flexShrink: 1, color: C.muted, fontSize: 13, fontWeight: "600" }}>{headline(latest.agent, latest.body)}</Text>
            </>
          )}
        </Pressable>
        <Pressable accessibilityRole="button" onPress={() => nav.go({ tab: "me" })} hitSlop={8} style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
          <Feather name="smartphone" size={14} color={live ? C.green : C.muted} />
          <Text style={{ color: live ? C.green : C.muted, fontSize: 12, fontWeight: "700" }}>
            {phone === undefined ? "Phone…" : phone ? `${phone.label ?? "Phone"} · ${ago(phone.last_seen)}` : "Link your phone"}
          </Text>
        </Pressable>
      </View>
      <Modal visible={!!at} transparent animationType="fade" onRequestClose={() => setAt(null)}>
        {/* anywhere outside the panel closes it */}
        <Pressable onPress={() => setAt(null)} accessibilityRole="button" accessibilityLabel="Close the agents panel" style={{ position: "absolute", top: 0, left: 0, right: 0, bottom: 0 }} />
        {at && (
          <View style={{ position: "absolute", top: at.top, right: at.right, width: 280, borderRadius: 14, shadowColor: "#000", shadowOpacity: 0.16, shadowRadius: 18, shadowOffset: { width: 0, height: 8 }, elevation: 10 }}>
            <AgentStatus panel />
          </View>
        )}
      </Modal>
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
