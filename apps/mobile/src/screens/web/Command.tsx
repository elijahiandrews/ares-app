import { useCallback, useEffect, useState } from "react";
import { ActivityIndicator, Modal, Pressable, Text, View, useWindowDimensions } from "react-native";
import { Feather } from "@expo/vector-icons";
import { useNav } from "../../nav";
import { C, ON_LIGHT, ui } from "../../theme";
import { sameCalendarMonth } from "@ares/engine";
import { leadCounts, listDeals, modeOf, money, upside, type DealRow } from "../../data";
import AgentNetwork from "./AgentNetwork";
import { AgentGrid } from "../phone/PhoneCommand";
import { useAgentFeed } from "../useAgentFeed";
import FocusCard from "../FocusCard";
import SetupCard from "../SetupCard";

/**
 * WEB HOME: the command center (the live agent network on the user's real deals, unchanged), then Your 3
 * deals today right below it (Elijah, Dec 6), then the funnel tiles and the agent grid. Talk to your agents, Today,
 * This week, Pipeline and Leads were removed (Elijah, Dec 9).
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
  const gain = (d: DealRow) => Math.max(0, upside(d, mode, nav.profile.buyer_percent_of_arv)?.amount ?? 0);
  // closed_at, or updated_at when a closed deal was saved before closed_at existed. Year and month both count.
  const closedGain = (deals ?? []).filter((d) => d.stage === "closed" && sameCalendarMonth(d.closed_at ?? d.updated_at, now)).reduce((a, d) => a + gain(d), 0);
  const heroH = Math.round(Math.min(boxW * 0.5625, height * 0.72));

  return (
    <View style={{ gap: 18 }}>
      <View onLayout={(e) => setBoxW(e.nativeEvent.layout.width)}>
        <AgentNetwork events={events ?? []} stats={stats} height={heroH} />
        <Pressable
          onPress={() => setFull(true)}
          style={{ position: "absolute", right: 12, bottom: 12, flexDirection: "row", alignItems: "center", gap: 6, backgroundColor: "rgba(255,255,255,0.92)", borderRadius: 4, borderColor: ON_LIGHT.green, borderWidth: 1, paddingHorizontal: 10, paddingVertical: 6 }}
          accessibilityRole="button"
        >
          <Feather name="maximize-2" size={13} color={ON_LIGHT.green} />
          <Text style={{ color: ON_LIGHT.green, fontSize: 11, fontWeight: "800", letterSpacing: 1.5 }}>FULL SCREEN</Text>
        </Pressable>
      </View>

      <FocusCard deals={deals} />
      <SetupCard />

      {deals === null ? (
        <ActivityIndicator color={C.gold} />
      ) : (
        <View style={{ gap: 18 }}>
        {/* the deal funnel: every house the agents found, carried step by step toward a closing */}
        <View style={{ flexDirection: "row", alignItems: "stretch" }}>
          {[
            { label: "Leads found", value: counts.total, sub: `in ${(nav.profile.markets ?? []).join(", ") || "your markets"}`, go: () => nav.go({ tab: "leads" }) },
            { label: "Priced", value: counts.priced, sub: "valued from county sales", go: () => nav.go({ tab: "leads" }) },
            { label: "Fit your box", value: counts.fits, sub: "worth an offer", go: () => nav.go({ tab: "leads" }) },
            { label: "In pipeline", value: active.length, sub: "active deals", go: () => nav.go({ tab: "deals" }) },
            { label: "Under contract", value: contracted.length, sub: mode === "homebuyer" ? "offers accepted" : `${money(contracted.reduce((a, d) => a + gain(d), 0))} projected profit`, go: () => nav.go({ tab: "deals" }) },
            { label: "Closed", value: (deals ?? []).filter((d) => d.stage === "closed").length, sub: mode === "homebuyer" ? "homes bought" : `${money(closedGain)} projected, closed this month`, go: () => nav.go({ tab: "deals" }) },
          ].map((f, i) => (
            <View key={f.label} style={{ flex: 1, flexDirection: "row", alignItems: "center" }}>
              {i > 0 && <Feather name="chevron-right" size={18} color={C.line} style={{ marginHorizontal: 2 }} />}
              <Funnel {...f} first={i === 0} />
            </View>
          ))}
        </View>
        <AgentGrid events={events} />
        </View>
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

function Funnel({ label, value, sub, go, first }: { label: string; value: number; sub: string; go: () => void; first: boolean }) {
  return (
    <Pressable onPress={go} style={[ui.card, { flex: 1, paddingVertical: 14, paddingHorizontal: 14, gap: 2 }, first && { borderColor: C.gold }]} accessibilityRole="button">
      <Text style={[ui.label, { fontSize: 10 }]} numberOfLines={1}>{label.toUpperCase()}</Text>
      <Text style={{ color: value ? C.hot : C.muted, fontSize: 26, fontWeight: "800" }}>{value.toLocaleString("en-US")}</Text>
      <Text style={[ui.note, { fontSize: 12 }]} numberOfLines={1}>{sub}</Text>
    </Pressable>
  );
}
