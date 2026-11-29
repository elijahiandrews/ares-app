import { nice, niceRuns } from "../../format";
import { useCallback, useEffect, useState } from "react";
import { ActivityIndicator, Modal, Pressable, Text, View, useWindowDimensions } from "react-native";
import { Feather } from "@expo/vector-icons";
import { useNav } from "../../nav";
import { supabase } from "../../supabase";
import { C, ui } from "../../theme";
import { completeFollowup, dueFollowups, expectedFee, listDeals, listLeads, listNetwork, money, shortDate, type DealEvent, type DealRow } from "../../data";
import AgentNetwork, { type NetEvent, type NetStats } from "./AgentNetwork";

type Due = DealEvent & { deals: { address: string } | null };

/**
 * WEB HOME: the command center. The live agent network (the A.R.E.S. film, running on the user's real
 * deals) up top; what needs a decision today underneath.
 */
export default function Command() {
  const nav = useNav();
  const { width, height } = useWindowDimensions();
  const [deals, setDeals] = useState<DealRow[] | null>(null);
  const [due, setDue] = useState<Due[]>([]);
  const [events, setEvents] = useState<NetEvent[]>([]);
  const [stats, setStats] = useState<NetStats>({ zips: nav.profile.markets ?? [], leads: 0, buyers: 0, activeDeals: 0, underContract: 0, asIs: null, fixedUp: null });
  const [full, setFull] = useState(false);
  const [boxW, setBoxW] = useState(1100);

  const loadEvents = useCallback(async () => {
    const { data } = await supabase.from("deal_events").select("id, agent, kind, body, created_at, deals(address)").neq("kind", "followup").order("created_at", { ascending: false }).limit(60);
    setEvents(
      ((data ?? []) as unknown as (Omit<NetEvent, "address"> & { deals: { address: string } | null })[]).map((e) => ({
        id: e.id,
        agent: e.agent,
        kind: e.kind,
        body: niceRuns(e.body),
        created_at: e.created_at,
        address: nice(e.deals?.address ?? null),
      })),
    );
  }, []);

  const load = useCallback(async () => {
    const [d, f, l, n] = await Promise.all([listDeals().catch(() => []), dueFollowups().catch(() => []), listLeads().catch(() => []), listNetwork().catch(() => [])]);
    setDeals(d);
    setDue(f);
    const active = d.filter((x) => x.stage !== "closed" && x.stage !== "dead");
    const latest = d.find((x) => x.answer);
    setStats({
      zips: nav.profile.markets ?? [],
      leads: l.length,
      buyers: n.length,
      activeDeals: active.length,
      underContract: active.filter((x) => ["under_contract", "marketing", "assigned", "at_title"].includes(x.stage)).length,
      asIs: latest?.answer?.valuation.asIsMedian ?? null,
      fixedUp: latest?.arv_low ?? null,
    });
    loadEvents();
  }, [loadEvents, nav.profile.markets]);

  useEffect(() => {
    load();
  }, [load, nav.version]);

  // agents light up the moment they act, from any device
  useEffect(() => {
    const ch = supabase
      .channel(`events-${nav.profile.id}`)
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "deal_events", filter: `user_id=eq.${nav.profile.id}` }, () => loadEvents())
      .subscribe();
    const poll = setInterval(loadEvents, 60000);
    return () => {
      supabase.removeChannel(ch);
      clearInterval(poll);
    };
  }, [loadEvents, nav.profile.id]);

  const active = (deals ?? []).filter((d) => d.stage !== "closed" && d.stage !== "dead");
  const contracted = active.filter((d) => ["under_contract", "marketing", "assigned", "at_title"].includes(d.stage));
  const month = new Date().getMonth();
  const closedFees = (deals ?? []).filter((d) => d.stage === "closed" && d.closed_at && new Date(d.closed_at).getMonth() === month).reduce((a, d) => a + (expectedFee(d) ?? 0), 0);
  const heroH = Math.round(Math.min(boxW * 0.5625, height * 0.72));

  return (
    <View style={{ gap: 18 }}>
      <View onLayout={(e) => setBoxW(e.nativeEvent.layout.width)}>
        <AgentNetwork events={events} stats={stats} height={heroH} />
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
            <View style={ui.card}>
              <View style={ui.between}>
                <Text style={ui.label}>DUE TODAY</Text>
                <Text style={ui.agent}>ENVOY</Text>
              </View>
              {due.length === 0 && <Text style={ui.note}>Nothing due. Your agents add tasks here as they work your leads and deals.</Text>}
              {due.map((f) => (
                <View key={f.id} style={[ui.between, ui.divider]}>
                  <Pressable style={{ flex: 1 }} onPress={() => (f.deal_id ? nav.go({ tab: "deals", dealId: f.deal_id }) : nav.go({ tab: "leads" }))}>
                    <Text style={{ color: C.ink, fontWeight: "600" }}>{f.body}</Text>
                    <Text style={[ui.note, { fontSize: 12 }]}>
                      {f.deals?.address && !f.body?.includes(f.deals.address) ? `${f.deals.address} · ` : ""}due {shortDate(f.due_at!)}
                    </Text>
                  </Pressable>
                  <Pressable
                    style={[ui.ghost, ui.small]}
                    onPress={async () => {
                      await completeFollowup(f.id);
                      load();
                    }}
                  >
                    <Text style={ui.ghostText}>DONE</Text>
                  </Pressable>
                </View>
              ))}
            </View>
          </View>
          <View style={{ flex: 1, gap: 14 }}>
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
            <AgentNetwork events={events} stats={stats} height={Math.min(height, Math.round(width * 0.5625))} />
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
