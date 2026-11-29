import { useCallback, useEffect, useState } from "react";
import { ActivityIndicator, Modal, Pressable, Text, View, useWindowDimensions } from "react-native";
import { Feather } from "@expo/vector-icons";
import { useNav } from "../../nav";
import { C, ui } from "../../theme";
import { expectedFee, listDeals, money, type DealRow } from "../../data";
import AgentNetwork from "./AgentNetwork";
import { TodayBody } from "../phone/Today";
import { AgentGrid } from "../phone/PhoneCommand";
import { useAgentFeed } from "../useAgentFeed";

/**
 * WEB HOME: the command center. The live agent network (the marketing film, running on the user's real
 * deals) up top; the Today list (what needs a decision now, the next move on each deal) underneath, same as the phone.
 */
export default function Command() {
  const nav = useNav();
  const { width, height } = useWindowDimensions();
  const [deals, setDeals] = useState<DealRow[] | null>(null);
  const { events, stats } = useAgentFeed();
  const [full, setFull] = useState(false);
  const [boxW, setBoxW] = useState(1100);

  const load = useCallback(async () => {
    setDeals(await listDeals().catch(() => []));
  }, []);
  useEffect(() => {
    load();
  }, [load, nav.version]);

  const active = (deals ?? []).filter((d) => d.stage !== "closed" && d.stage !== "dead");
  const contracted = active.filter((d) => ["under_contract", "marketing", "assigned", "at_title"].includes(d.stage));
  const month = new Date().getMonth();
  const closedFees = (deals ?? []).filter((d) => d.stage === "closed" && d.closed_at && new Date(d.closed_at).getMonth() === month).reduce((a, d) => a + (expectedFee(d) ?? 0), 0);
  const heroH = Math.round(Math.min(boxW * 0.5625, height * 0.72));

  return (
    <View style={{ gap: 18 }}>
      <View onLayout={(e) => setBoxW(e.nativeEvent.layout.width)}>
        <AgentNetwork events={events ?? []} stats={stats} height={heroH} />
        <Pressable
          onPress={() => setFull(true)}
          style={{ position: "absolute", right: 12, bottom: 12, flexDirection: "row", alignItems: "center", gap: 6, backgroundColor: "rgba(255,255,255,0.92)", borderRadius: 4, borderColor: C.gold, borderWidth: 1, paddingHorizontal: 10, paddingVertical: 6 }}
          accessibilityRole="button"
        >
          <Feather name="maximize-2" size={13} color={C.gold} />
          <Text style={{ color: C.gold, fontSize: 11, fontWeight: "800", letterSpacing: 1.5 }}>FULL SCREEN</Text>
        </Pressable>
      </View>

      {deals === null ? (
        <ActivityIndicator color={C.gold} />
      ) : (
        <View style={{ flexDirection: "row", gap: 18, alignItems: "flex-start" }}>
          <View style={{ flex: 1.4, gap: 14 }}>
            <View style={{ flexDirection: "row", gap: 12 }}>
              <Kpi label="Under contract" value={String(contracted.length)} onPress={() => nav.go({ tab: "deals" })} />
              <Kpi label="Fees in pipeline" value={money(contracted.reduce((a, d) => a + (expectedFee(d) ?? 0), 0))} />
              <Kpi label="Closed this month" value={money(closedFees)} />
            </View>
            <TodayBody showStats={false} />
          </View>
          <View style={{ flex: 1, gap: 14 }}>
            <AgentGrid events={events} />
            <Pressable style={ui.card} onPress={() => nav.go({ tab: "deals" })}>
              <View style={ui.between}>
                <Text style={ui.label}>PIPELINE</Text>
                <Text style={ui.agent}>CLOSER</Text>
              </View>
              <Text style={ui.body}>
                {active.length} active deal{active.length === 1 ? "" : "s"} · {contracted.length} under contract
              </Text>
              <Text style={[ui.note, { color: C.gold }]}>Open the pipeline board →</Text>
            </Pressable>
            <Pressable style={ui.card} onPress={() => nav.go({ tab: "leads" })}>
              <View style={ui.between}>
                <Text style={ui.label}>LEADS</Text>
                <Text style={ui.agent}>SCOUT</Text>
              </View>
              <Text style={ui.body}>
                {stats.leads} leads in {(nav.profile.markets ?? []).join(", ")}
              </Text>
              <Text style={[ui.note, { color: C.gold }]}>Open Leads →</Text>
            </Pressable>
          </View>
        </View>
      )}

      {full && (
        <Modal visible transparent animationType="fade" onRequestClose={() => setFull(false)}>
          <View style={{ flex: 1, backgroundColor: C.bg, justifyContent: "center" }}>
            <AgentNetwork events={events ?? []} stats={stats} height={Math.min(height, Math.round(width * 0.5625))} />
            <Pressable
              onPress={() => setFull(false)}
              style={{ position: "absolute", top: 16, right: 16, flexDirection: "row", alignItems: "center", gap: 6, backgroundColor: "rgba(255,255,255,0.92)", borderRadius: 4, borderColor: C.gold, borderWidth: 1, paddingHorizontal: 12, paddingVertical: 8 }}
              accessibilityRole="button"
            >
              <Feather name="minimize-2" size={14} color={C.gold} />
              <Text style={{ color: C.gold, fontSize: 12, fontWeight: "800", letterSpacing: 1.5 }}>EXIT</Text>
            </Pressable>
          </View>
        </Modal>
      )}
    </View>
  );
}

function Kpi({ label, value, onPress }: { label: string; value: string; onPress?: () => void }) {
  return (
    <Pressable onPress={onPress} disabled={!onPress} style={[ui.card, { flex: 1, paddingVertical: 14 }]}>
      <Text style={[ui.label, { fontSize: 10 }]}>{label.toUpperCase()}</Text>
      <Text style={{ color: C.hot, fontSize: 24, fontWeight: "800" }}>{value}</Text>
    </Pressable>
  );
}
