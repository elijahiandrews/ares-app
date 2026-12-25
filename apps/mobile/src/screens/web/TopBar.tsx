import { useEffect, useRef, useState, type ComponentRef } from "react";
import { Modal, Pressable, Text, useWindowDimensions, View } from "react-native";
import { Feather } from "@expo/vector-icons";
import { useNav, type Tab } from "../../nav";
import { C, NIGHT, setTheme, useTheme } from "../../theme";
import { supabase } from "../../supabase";
import { niceRuns } from "../../format";
import { ago, linkedPhone, type Device } from "../../phoneLink";
import { useVisiblePoll } from "../../freshness";
import LogoMark from "../../LogoMark";
import SearchBox from "../SearchBox";
import VersionSwitch from "../VersionSwitch";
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
  // tabs that don't fit wait under More, at the end of the row
  const [moreAt, setMoreAt] = useState<{ top: number; left: number } | null>(null);
  const moreButton = useRef<ComponentRef<typeof View>>(null);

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
  useEffect(() => {
    setAt(null);
    setMoreAt(null);
  }, [nav.route, width]);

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

  // One line at every width: as room runs out the bar tightens and the agents button shortens, then search becomes a button, then the
  // last tabs move under More. Each step's width is worked out from the tabs this desk has (Bulk analyze and My rentals vary).
  const letters = tabs.reduce((n, t) => n + t.label.length, 0);
  const need = (step: number) => {
    const tabsWide = letters * (step >= 2 ? 7.1 : 7.7) + tabs.length * (step >= 1 ? 20 : 28);
    const search = step >= 2 ? 44 : 200;
    const agents = !nav.app.commandCenter ? 0 : step >= 1 ? 44 : 118;
    const account = nav.sample ? 245 : 44;
    const version = 128 + (step >= 1 ? 0 : 6); // the version switch; "Wholesaler" is the widest
    return (step >= 1 ? 40 : 64) + 34 + tabsWide + search + agents + 44 + account + version + 70;
  };
  const step = width >= need(0) ? 0 : width >= need(1) ? 1 : width >= need(2) ? 2 : 3;
  const shortAgents = step >= 2 || (step === 1 && width < need(1) + 74); // "8" in place of "8 agents on"
  // the narrowest step still short of room: the last tabs move under More until the rest fit
  let shown = tabs.length;
  if (step === 3) {
    const room = width - (40 + 34 + 138 + 44 * 3 + (nav.sample ? 222 : 44) + 48);
    const wide = (n: number) => tabs.slice(0, n).reduce((w, t) => w + t.label.length * 7.3 + 14, 0);
    if (wide(shown) > room) while (shown > 1 && wide(shown) + 66 > room) shown--;
  }
  const hidden = tabs.slice(shown);
  const isOn = (t: TopTab) => nav.route.tab === t.key || (t.key === "deals" && !!nav.route.dealId);
  const moreOn = hidden.some(isOn);
  const tabPad = step === 0 ? 13 : step < 3 ? 9 : 7;

  const pill = { height: 44, borderRadius: 22, borderWidth: 1, borderColor: NIGHT.line, flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 14 } as const;

  return (
    <View style={{ zIndex: 50, borderBottomColor: NIGHT.line, borderBottomWidth: 1, backgroundColor: NIGHT.bg }}>
      <View style={{ flexDirection: "row", alignItems: "center", columnGap: 10, paddingHorizontal: step === 0 ? 32 : 20, paddingTop: 12, paddingBottom: 10 }}>
        {/* the mark alone, not a link (Elijah, Dec 22): the Home tab beside it opens the homepage */}
        <LogoMark size={34} />
        <VersionSwitch small={step > 0} />
        <View accessibilityRole="tablist" style={{ flexDirection: "row", flexShrink: 0, gap: step === 3 ? 0 : 2 }}>
          {tabs.slice(0, shown).map((t) => {
            const on = isOn(t);
            return (
              <Pressable
                key={t.key}
                onPress={() => nav.go({ tab: t.key })}
                accessibilityRole="tab"
                accessibilityState={{ selected: on }}
                accessibilityLabel={t.label}
                style={{ height: 40, justifyContent: "center", paddingHorizontal: tabPad, borderRadius: 20, backgroundColor: on ? NIGHT.sunk : "transparent" }}
              >
                <Text numberOfLines={1} style={{ color: on ? NIGHT.ink : NIGHT.muted, fontSize: step >= 2 ? 13 : 14, fontWeight: on ? "700" : "500" }}>{t.label}</Text>
              </Pressable>
            );
          })}
          {hidden.length > 0 && (
            <Pressable
              ref={moreButton}
              onPress={() => (moreAt ? setMoreAt(null) : moreButton.current?.measureInWindow((x: number, y: number, _w: number, h: number) => setMoreAt({ top: y + h + 6, left: Math.min(x, width - 200) })))}
              accessibilityRole="button"
              accessibilityState={{ expanded: !!moreAt }}
              accessibilityLabel={`More: ${hidden.map((t) => t.label).join(", ")}`}
              style={{ height: 40, flexDirection: "row", alignItems: "center", gap: 3, paddingHorizontal: tabPad, borderRadius: 20, backgroundColor: moreOn || moreAt ? NIGHT.sunk : "transparent" }}
            >
              <Text style={{ color: moreOn ? NIGHT.ink : NIGHT.muted, fontSize: 13, fontWeight: moreOn ? "700" : "500" }}>More</Text>
              <Feather name="chevron-down" size={14} color={moreOn ? NIGHT.ink : NIGHT.muted} />
            </Pressable>
          )}
        </View>
        <View style={{ flexGrow: 1, flexShrink: 1, flexBasis: 0, flexDirection: "row", alignItems: "center", justifyContent: "flex-end", gap: step === 3 ? 6 : 10, zIndex: 60 }}>
          {step >= 2 ? (
            <Pressable
              onPress={() => nav.go({ tab: "search" })}
              accessibilityRole="button"
              accessibilityLabel="Search or analyze an address"
              style={{ width: 44, height: 44, borderRadius: 22, borderWidth: 1, borderColor: nav.route.tab === "search" ? NIGHT.gold : NIGHT.line, backgroundColor: NIGHT.sunk, alignItems: "center", justifyContent: "center" }}
            >
              <Feather name="search" size={16} color={NIGHT.ink} />
            </Pressable>
          ) : (
            <View style={{ flexGrow: 0, flexShrink: 1, flexBasis: 320, minWidth: 140, zIndex: 60 }}>
              <SearchBox floating />
            </View>
          )}
          {/* the eight agents are the investor's and wholesaler's; a homebuyer's Scout and Closer are on Today */}
          {nav.app.commandCenter && <Pressable
            ref={agentsButton}
            onPress={() => (at ? setAt(null) : openAgents())}
            accessibilityRole="button"
            accessibilityState={{ expanded: !!at }}
            accessibilityLabel={off ? `${off.title}. Open for details` : "8 agents on. Open for today's actions and Run agents now"}
            style={[pill, shortAgents && { width: 44, paddingHorizontal: 0, gap: 4, justifyContent: "center" }, at && { backgroundColor: NIGHT.sunk }]}
          >
            <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: off ? NIGHT.silver : NIGHT.green }} />
            <Text style={{ color: off ? NIGHT.muted : NIGHT.gold, fontSize: 13, fontWeight: "700" }}>{shortAgents ? (off ? "0" : "8") : off ? "Agents off" : "8 agents on"}</Text>
          </Pressable>}
          <Pressable
            onPress={() => setTheme(dark ? "light" : "dark")}
            accessibilityRole="switch"
            accessibilityState={{ checked: dark }}
            accessibilityLabel="Dark mode"
            style={{ width: 44, height: 44, borderRadius: 22, borderWidth: 1, borderColor: NIGHT.line, backgroundColor: NIGHT.sunk, alignItems: "center", justifyContent: "center" }}
          >
            <Feather name={dark ? "sun" : "moon"} size={16} color={NIGHT.ink} />
          </Pressable>
          {nav.sample ? (
            // the sample desk has no account behind it: the way in, and the way to a real desk
            <>
              <Pressable onPress={nav.signIn} accessibilityRole="button" style={{ height: 44, borderRadius: 22, borderWidth: 1, borderColor: NIGHT.line, paddingHorizontal: step >= 2 ? 13 : 18, justifyContent: "center" }}>
                <Text numberOfLines={1} style={{ color: NIGHT.ink, fontSize: 14, fontWeight: "600" }}>Log in</Text>
              </Pressable>
              <Pressable onPress={() => nav.go({ tab: "site", hash: "waitlist" })} accessibilityRole="button" style={{ height: 44, borderRadius: 22, paddingHorizontal: step >= 2 ? 13 : 18, justifyContent: "center", backgroundColor: NIGHT.fill }}>
                <Text numberOfLines={1} style={{ color: NIGHT.onFill, fontSize: 14, fontWeight: "700" }}>Join the waitlist</Text>
              </Pressable>
            </>
          ) : (
          <Pressable
            onPress={() => nav.go({ tab: "me" })}
            accessibilityRole="button"
            accessibilityLabel="Settings"
            style={{ width: 44, height: 44, borderRadius: 22, borderWidth: 1, borderColor: onSettings ? NIGHT.gold : NIGHT.line, backgroundColor: NIGHT.sunk, alignItems: "center", justifyContent: "center" }}
          >
            {initials ? <Text style={{ color: NIGHT.ink, fontSize: 13, fontWeight: "800" }}>{initials}</Text> : <Feather name="user" size={16} color={NIGHT.ink} />}
          </Pressable>
          )}
        </View>
      </View>
      <Modal visible={!!moreAt} transparent animationType="fade" onRequestClose={() => setMoreAt(null)}>
        <Pressable onPress={() => setMoreAt(null)} accessibilityRole="button" accessibilityLabel="Close the menu" style={{ position: "absolute", top: 0, left: 0, right: 0, bottom: 0 }} />
        {moreAt && (
          <View style={{ position: "absolute", top: moreAt.top, left: moreAt.left, width: 180, borderRadius: 16, padding: 6, borderWidth: 1, borderColor: C.line, backgroundColor: C.card, shadowColor: "#000", shadowOpacity: 0.16, shadowRadius: 18, shadowOffset: { width: 0, height: 8 }, elevation: 10 }}>
            {hidden.map((t) => (
              <Pressable key={t.key} onPress={() => nav.go({ tab: t.key })} accessibilityRole="button" style={{ minHeight: 44, justifyContent: "center", paddingHorizontal: 12, borderRadius: 10, backgroundColor: isOn(t) ? C.sunk : "transparent" }}>
                <Text style={{ color: C.ink, fontSize: 14, fontWeight: isOn(t) ? "700" : "500" }}>{t.label}</Text>
              </Pressable>
            ))}
          </View>
        )}
      </Modal>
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
