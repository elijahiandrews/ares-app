import { useCallback, useEffect, useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, Text, View } from "react-native";
import { useNav } from "../../nav";
import { supabase } from "../../supabase";
import { AGENTS, C, ui } from "../../theme";
import { ago, completeFollowup, dueFollowups, expectedFee, listDeals, listLeads, money, shortDate, STAGES, type DealEvent, type DealRow } from "../../data";
import { stageColor } from "../Deals";

type Feed = DealEvent & { deals: { address: string } | null };

/** WEB HOME: the command center. Every deal on one board, what's due, and what the agents did. */
export default function Command() {
  const nav = useNav();
  const [deals, setDeals] = useState<DealRow[] | null>(null);
  const [due, setDue] = useState<Feed[]>([]);
  const [feed, setFeed] = useState<Feed[]>([]);
  const [leadCount, setLeadCount] = useState({ off: 0, on: 0 });

  const load = useCallback(async () => {
    const [d, f, l, a] = await Promise.all([
      listDeals().catch(() => []),
      dueFollowups().catch(() => []),
      listLeads().catch(() => []),
      supabase.from("deal_events").select("*, deals(address)").neq("kind", "followup").order("created_at", { ascending: false }).limit(14),
    ]);
    setDeals(d);
    setDue(f);
    setLeadCount({ off: l.filter((x) => x.status === "new" && x.market === "off").length, on: l.filter((x) => x.status === "new" && x.market === "on").length });
    setFeed((a.data ?? []) as Feed[]);
  }, []);
  useEffect(() => {
    load();
  }, [load, nav.version]);

  if (!deals) return <ActivityIndicator color={C.gold} style={{ marginTop: 60 }} />;

  const active = deals.filter((d) => d.stage !== "closed" && d.stage !== "dead");
  const contracted = active.filter((d) => ["under_contract", "marketing", "assigned", "at_title"].includes(d.stage));
  const closedThisMonth = deals.filter((d) => d.stage === "closed" && d.closed_at && new Date(d.closed_at).getMonth() === new Date().getMonth());
  const kpis = [
    { label: "Active deals", value: String(active.length) },
    { label: "Under contract", value: String(contracted.length) },
    { label: "Fees in pipeline", value: money(contracted.reduce((a, d) => a + (expectedFee(d) ?? 0), 0)) },
    { label: "Closed this month", value: money(closedThisMonth.reduce((a, d) => a + (expectedFee(d) ?? 0), 0)) },
    { label: "Follow-ups due", value: String(due.length), hot: due.length > 0 },
  ];

  return (
    <View style={{ gap: 18 }}>
      <View style={{ flexDirection: "row", gap: 12 }}>
        {kpis.map((k) => (
          <View key={k.label} style={[ui.card, { flex: 1, paddingVertical: 14 }]}>
            <Text style={[ui.label, { fontSize: 10 }]}>{k.label.toUpperCase()}</Text>
            <Text style={{ color: k.hot ? C.red : C.hot, fontSize: 26, fontWeight: "800" }}>{k.value}</Text>
          </View>
        ))}
      </View>

      <View style={{ gap: 18 }}>
        {/* pipeline board */}
        <View style={{ gap: 10 }}>
          <View style={ui.between}>
            <Text style={ui.h2}>Pipeline</Text>
            <Pressable onPress={() => nav.go({ tab: "deals" })}>
              <Text style={{ color: C.gold, fontWeight: "700" }}>All deals as a table →</Text>
            </Pressable>
          </View>
          <ScrollView horizontal showsHorizontalScrollIndicator contentContainerStyle={{ gap: 10, paddingBottom: 8, minWidth: "100%" }}>
            {STAGES.map((s) => {
              const col = deals.filter((d) => d.stage === s.key);
              return (
                <View key={s.key} style={{ flex: 1, minWidth: 150, gap: 8 }}>
                  <View style={[ui.between, { borderBottomColor: stageColor(s.key), borderBottomWidth: 2, paddingBottom: 6 }]}>
                    <Text style={{ color: C.ink, fontWeight: "800", fontSize: 12, letterSpacing: 1 }}>{s.label.toUpperCase()}</Text>
                    <Text style={{ color: C.muted, fontWeight: "800" }}>{col.length}</Text>
                  </View>
                  {col.length === 0 && <Text style={[ui.note, { fontSize: 12 }]}>—</Text>}
                  {col.slice(0, 8).map((d) => (
                    <Pressable
                      key={d.id}
                      onPress={() => nav.go({ tab: "deals", dealId: d.id })}
                      style={(st) => [ui.card, { padding: 12, gap: 3 }, (st as { hovered?: boolean }).hovered && { borderColor: C.gold }]}
                    >
                      <Text style={{ color: C.ink, fontWeight: "800" }} numberOfLines={1}>
                        {d.address}
                      </Text>
                      <Text style={[ui.note, { fontSize: 12 }]}>
                        {money(d.arv_low)}–{money(d.arv_high)}
                      </Text>
                      {expectedFee(d) != null && <Text style={{ color: C.green, fontSize: 12, fontWeight: "700" }}>fee {money(expectedFee(d))}</Text>}
                      {d.next_step && (
                        <Text style={{ color: C.gold, fontSize: 11 }} numberOfLines={2}>
                          {d.next_step}
                        </Text>
                      )}
                    </Pressable>
                  ))}
                  {col.length > 8 && <Text style={ui.note}>+{col.length - 8} more</Text>}
                </View>
              );
            })}
          </ScrollView>

        </View>

        <View style={{ flexDirection: "row", gap: 18, alignItems: "flex-start" }}>
          <Pressable style={[ui.card, { flex: 1 }]} onPress={() => nav.go({ tab: "leads" })}>
            <View style={ui.between}>
              <Text style={ui.label}>NEW LEADS</Text>
              <Text style={ui.agent}>SCOUT</Text>
            </View>
            <Text style={ui.body}>
              {leadCount.off} off-market · {leadCount.on} land bank listings in {nav.profile.markets.join(", ")}
            </Text>
            <Text style={[ui.note, { color: C.gold }]}>Open Leads →</Text>
          </Pressable>

          <View style={[ui.card, { flex: 1.3 }]}>
            <View style={ui.between}>
              <Text style={ui.label}>DUE TODAY</Text>
              <Text style={ui.agent}>ENVOY</Text>
            </View>
            {due.length === 0 && <Text style={ui.note}>Nothing due.</Text>}
            {due.map((f) => (
              <View key={f.id} style={[ui.between, ui.divider]}>
                <Pressable style={{ flex: 1 }} onPress={() => nav.go({ tab: "deals", dealId: f.deal_id })}>
                  <Text style={{ color: C.ink, fontWeight: "600" }}>{f.body}</Text>
                  <Text style={[ui.note, { fontSize: 12 }]}>
                    {f.deals?.address} · due {shortDate(f.due_at!)}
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

          <View style={[ui.card, { flex: 1.6 }]}>
            <Text style={ui.label}>AGENT ACTIVITY</Text>
            {feed.length === 0 && <Text style={ui.note}>Every move on your deals shows up here.</Text>}
            {feed.map((e) => (
              <Pressable key={e.id} style={ui.divider} onPress={() => nav.go({ tab: "deals", dealId: e.deal_id })}>
                <View style={ui.between}>
                  <Text style={ui.agent}>{AGENTS[e.agent ?? ""] ?? "YOU"}</Text>
                  <Text style={[ui.note, { fontSize: 11 }]}>{ago(e.created_at)}</Text>
                </View>
                <Text style={{ color: C.ink, fontSize: 13 }}>{e.body}</Text>
                <Text style={[ui.note, { fontSize: 11 }]}>{e.deals?.address}</Text>
              </Pressable>
            ))}
          </View>
        </View>
      </View>
    </View>
  );
}
