import { useCallback, useEffect, useState } from "react";
import { ActivityIndicator, Pressable, Text, View } from "react-native";
import { Feather } from "@expo/vector-icons";
import { useNav } from "../nav";
import { supabase } from "../supabase";
import { C, AGENTS, ui } from "../theme";
import { ago, completeFollowup, dueFollowups, expectedFee, listDeals, listLeads, money, STAGES, type DealEvent, type DealRow } from "../data";

type Feed = DealEvent & { deals: { address: string } | null };

/** The first screen: what needs you today, where every deal stands, and what the agents did. */
export default function Home() {
  const nav = useNav();
  const [deals, setDeals] = useState<DealRow[] | null>(null);
  const [due, setDue] = useState<Feed[]>([]);
  const [feed, setFeed] = useState<Feed[]>([]);
  const [newLeads, setNewLeads] = useState(0);

  const load = useCallback(async () => {
    const [d, f, l, a] = await Promise.all([
      listDeals().catch(() => []),
      dueFollowups().catch(() => []),
      listLeads().catch(() => []),
      supabase.from("deal_events").select("*, deals(address)").neq("kind", "followup").order("created_at", { ascending: false }).limit(8),
    ]);
    setDeals(d);
    setDue(f);
    setNewLeads(l.filter((x) => x.status === "new").length);
    setFeed(((a.data ?? []) as Feed[]));
  }, []);

  useEffect(() => {
    load();
  }, [load, nav.version]);

  const first = (nav.profile.full_name ?? "").split(" ")[0];
  const active = (deals ?? []).filter((d) => d.stage !== "closed" && d.stage !== "dead");
  const contracted = active.filter((d) => ["under_contract", "marketing", "assigned", "at_title"].includes(d.stage));
  const pipelineFees = contracted.reduce((a, d) => a + (expectedFee(d) ?? 0), 0);
  const closedFees = (deals ?? []).filter((d) => d.stage === "closed").reduce((a, d) => a + (expectedFee(d) ?? 0), 0);

  return (
    <View style={{ gap: 16 }}>
      <View style={ui.between}>
        <View>
          {!nav.wide && <Text style={[ui.brand, { fontSize: 30, letterSpacing: 8 }]}>A.R.E.S.</Text>}
          <Text style={ui.tag}>{first ? `Good to see you, ${first}.` : "Your deal desk."}</Text>
        </View>
      </View>

      <Pressable style={({ pressed }) => [ui.button, { flexDirection: "row", justifyContent: "center", gap: 10 }, pressed && { opacity: 0.85 }]} onPress={() => nav.go({ tab: "search" })} accessibilityRole="button">
        <Feather name="search" size={18} color={C.bg} />
        <Text style={ui.buttonText}>ANALYZE AN ADDRESS</Text>
      </Pressable>

      {deals === null ? (
        <ActivityIndicator color={C.gold} />
      ) : (
        <>
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 10 }}>
            <Kpi label="ACTIVE DEALS" value={String(active.length)} onPress={() => nav.go({ tab: "deals" })} />
            <Kpi label="UNDER CONTRACT" value={String(contracted.length)} onPress={() => nav.go({ tab: "deals" })} />
            <Kpi label="FEES IN PIPELINE" value={money(pipelineFees)} />
            <Kpi label="FEES CLOSED" value={money(closedFees)} />
          </View>

          <View style={ui.card}>
            <View style={ui.between}>
              <Text style={ui.label}>TODAY · FOLLOW-UPS DUE</Text>
              <Text style={ui.agent}>ENVOY</Text>
            </View>
            {due.length === 0 && <Text style={ui.note}>Nothing due. Follow-ups appear here after you send a deal to buyers.</Text>}
            {due.map((f) => (
              <View key={f.id} style={[ui.between, ui.divider]}>
                <Pressable style={{ flex: 1 }} onPress={() => nav.go({ tab: "deals", dealId: f.deal_id })}>
                  <Text style={{ color: C.ink, fontWeight: "700" }}>{f.body}</Text>
                  <Text style={ui.note}>
                    {f.deals?.address ?? ""} · {new Date(f.due_at!).getTime() < Date.now() - 864e5 ? "overdue" : "today"}
                  </Text>
                </Pressable>
                <Pressable
                  style={[ui.ghost, ui.small]}
                  onPress={async () => {
                    await completeFollowup(f.id);
                    load();
                  }}
                  accessibilityRole="button"
                >
                  <Text style={ui.ghostText}>DONE</Text>
                </Pressable>
              </View>
            ))}
          </View>

          <View style={ui.card}>
            <Text style={ui.label}>PIPELINE</Text>
            {STAGES.map((s) => {
              const n = (deals ?? []).filter((d) => d.stage === s.key).length;
              return (
                <Pressable key={s.key} style={[ui.between, ui.divider]} onPress={() => nav.go({ tab: "deals" })}>
                  <Text style={{ color: n ? C.ink : C.muted, fontWeight: "600" }}>{s.label}</Text>
                  <Text style={{ color: n ? C.hot : C.muted, fontWeight: "800" }}>{n}</Text>
                </Pressable>
              );
            })}
          </View>

          <Pressable style={ui.card} onPress={() => nav.go({ tab: "leads" })}>
            <View style={ui.between}>
              <Text style={ui.label}>LEADS</Text>
              <Text style={ui.agent}>SCOUT</Text>
            </View>
            <Text style={ui.body}>{newLeads ? `${newLeads} new off-market leads from county records.` : "Run Scout to pull off-market leads in your ZIPs."}</Text>
          </Pressable>

          <View style={ui.card}>
            <Text style={ui.label}>AGENT ACTIVITY</Text>
            {feed.length === 0 && <Text style={ui.note}>Every move the agents make on your deals shows up here.</Text>}
            {feed.map((e) => (
              <Pressable key={e.id} style={ui.divider} onPress={() => nav.go({ tab: "deals", dealId: e.deal_id })}>
                <View style={ui.between}>
                  <Text style={ui.agent}>{AGENTS[e.agent ?? ""] ?? "YOU"}</Text>
                  <Text style={ui.note}>{ago(e.created_at)}</Text>
                </View>
                <Text style={{ color: C.ink }}>{e.body}</Text>
                <Text style={ui.note}>{e.deals?.address}</Text>
              </Pressable>
            ))}
          </View>
        </>
      )}
    </View>
  );
}

function Kpi({ label, value, onPress }: { label: string; value: string; onPress?: () => void }) {
  return (
    <Pressable onPress={onPress} disabled={!onPress} style={[ui.card, { flexGrow: 1, flexBasis: 150 }]}>
      <Text style={ui.label}>{label}</Text>
      <Text style={[ui.big, { fontSize: 24 }]}>{value}</Text>
    </Pressable>
  );
}


