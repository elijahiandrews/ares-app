import { useCallback, useEffect, useState } from "react";
import { ActivityIndicator, Modal, Pressable, Text, View, useWindowDimensions } from "react-native";
import { Feather } from "@expo/vector-icons";
import { useNav } from "../../nav";
import { C, ON_LIGHT } from "../../theme";
import { sameCalendarMonth } from "@ares/engine";
import { leadCounts, listDeals, modeOf, money, upside, type DealRow } from "../../data";
import AgentNetwork from "./AgentNetwork";
import { AgentCards, BrainTile, DayHeader, DealCards, FunnelTile, LiningUp } from "./CommandParts";
import { useAgentFeed } from "../useAgentFeed";
import { useFocus } from "../FocusCard";
import SetupCard from "../SetupCard";

/**
 * WEB HOME: the day first (Elijah, Dec 24): the date, the day in one sentence and today's deals as cards; then the
 * command center (the live agent network on the user's real deals, unchanged), the eight agents with their marks
 * and latest work, the brain line, and the deal funnel in one tile. The homebuyer version has no command center.
 * Talk to your agents, Today, This week, Pipeline and Leads were removed (Elijah, Dec 9).
 */
export default function Command() {
  const nav = useNav();
  const { width, height } = useWindowDimensions();
  const [deals, setDeals] = useState<DealRow[] | null>(null);
  const [counts, setCounts] = useState({ total: 0, priced: 0, fits: 0 });
  const { events, stats } = useAgentFeed();
  const [full, setFull] = useState(false);
  const [boxW, setBoxW] = useState(1100);

  const load = useCallback(async () => {
    const [d, c] = await Promise.all([listDeals().catch(() => []), leadCounts().catch(() => null)]);
    setDeals(d);
    if (c) setCounts(c);
  }, []);
  useEffect(() => {
    load();
  }, [load, nav.version]);

  const active = (deals ?? []).filter((d) => d.stage !== "closed" && d.stage !== "dead");
  const contracted = active.filter((d) => ["under_contract", "marketing", "assigned", "at_title"].includes(d.stage));
  const now = new Date();
  const mode = modeOf(nav.profile);
  const desk = nav.app.commandCenter; // the homebuyer version has the day, the homes and its own few agents, no command center
  const gain = (d: DealRow) => Math.max(0, upside(d, mode, nav.profile.buyer_percent_of_arv)?.amount ?? 0);
  // closed_at, or updated_at when a closed deal was saved before closed_at existed. Year and month both count.
  const thisMonth = (deals ?? []).filter((d) => d.stage === "closed" && sameCalendarMonth(d.closed_at ?? d.updated_at, now));
  const closedMonth = thisMonth.length, closedGain = thisMonth.reduce((a, d) => a + gain(d), 0);
  const heroH = Math.round(Math.min(boxW * 0.5625, height * 0.72));

  const focus = useFocus(deals);
  const allDone = focus.ready && !focus.quiet && focus.done >= focus.picks.length;
  const steps = [
    { label: desk ? "Leads found" : "Homes found", value: counts.total, sub: `in ${(nav.profile.markets ?? []).join(", ") || "your markets"}`, go: () => nav.go({ tab: "leads" }) },
    { label: "Priced", value: counts.priced, sub: "valued from county sales", go: () => nav.go({ tab: "leads" }) },
    { label: desk ? "Fit your box" : "In your budget", value: counts.fits, sub: "worth an offer", go: () => nav.go({ tab: "leads" }) },
    { label: desk ? "In pipeline" : "My homes", value: active.length, sub: desk ? "active deals" : "homes you're weighing up", go: () => nav.go({ tab: "deals" }) },
    { label: desk ? "Under contract" : "Accepted", value: contracted.length, sub: mode === "homebuyer" ? "offers accepted" : `${money(contracted.reduce((a, d) => a + gain(d), 0))} projected profit`, go: () => nav.go({ tab: "deals" }) },
    { label: "Closed", value: (deals ?? []).filter((d) => d.stage === "closed").length, sub: mode === "homebuyer" ? "homes bought" : `${money(closedGain)} projected from the ${closedMonth} closed this month`, go: () => nav.go({ tab: "deals" }) },
  ];

  return (
    <View style={{ gap: 22 }}>
      {/* the day first (Elijah, Dec 24): the date and headline, then today's deals */}
      {focus.ready ? (
        <>
          <DayHeader total={focus.picks.length} done={focus.done} quiet={focus.quiet} counts={counts} />
          {focus.picks.length > 0 && <DealCards picks={focus.picks} worked={focus.worked} />}
          {allDone && desk && !nav.agentsOff && <LiningUp fits={counts.fits} />}
        </>
      ) : (
        <ActivityIndicator color={C.gold} />
      )}
      <SetupCard />

      {/* then the agents: the command center visual (unchanged, light in both themes), the eight agents, the brain line */}
      {desk && <View onLayout={(e) => setBoxW(e.nativeEvent.layout.width)}>
        <AgentNetwork events={events ?? []} stats={stats} height={heroH} />
        <Pressable
          onPress={() => setFull(true)}
          style={{ position: "absolute", right: 12, bottom: 12, flexDirection: "row", alignItems: "center", gap: 6, backgroundColor: "rgba(255,255,255,0.92)", borderRadius: 4, borderColor: ON_LIGHT.green, borderWidth: 1, paddingHorizontal: 10, paddingVertical: 6 }}
          accessibilityRole="button"
        >
          <Feather name="maximize-2" size={13} color={ON_LIGHT.green} />
          <Text style={{ color: ON_LIGHT.green, fontSize: 11, fontWeight: "800", letterSpacing: 1.5 }}>FULL SCREEN</Text>
        </Pressable>
      </View>}

      {desk && <AgentCards events={events} />}
      {desk && <BrainTile learned={focus.learned} />}

      {deals !== null && (
        <>
          <FunnelTile steps={steps} />
          {!desk && <AgentCards events={events} />}
        </>
      )}

      {full && (
        <Modal visible transparent animationType="fade" onRequestClose={() => setFull(false)}>
          <View style={{ flex: 1, backgroundColor: C.bg, justifyContent: "center" }}>
            <AgentNetwork events={events ?? []} stats={stats} height={Math.min(height, Math.round(width * 0.5625))} />
            <Pressable
              onPress={() => setFull(false)}
              style={{ position: "absolute", top: 16, right: 16, flexDirection: "row", alignItems: "center", gap: 6, backgroundColor: "rgba(255,255,255,0.92)", borderRadius: 4, borderColor: ON_LIGHT.green, borderWidth: 1, paddingHorizontal: 12, paddingVertical: 8 }}
              accessibilityRole="button"
            >
              <Feather name="minimize-2" size={14} color={ON_LIGHT.green} />
              <Text style={{ color: ON_LIGHT.green, fontSize: 12, fontWeight: "800", letterSpacing: 1.5 }}>EXIT</Text>
            </Pressable>
          </View>
        </Modal>
      )}
    </View>
  );
}
