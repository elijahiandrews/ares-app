import { useEffect, useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, Text, View } from "react-native";
import { useNav } from "../nav";
import { C, ui } from "../theme";
import { ago, expectedFee, listDeals, money, STAGES, stageLabel, type DealRow } from "../data";

/** Every deal, filtered by stage. Tap one to work it. */
export default function Deals() {
  const nav = useNav();
  const [deals, setDeals] = useState<DealRow[] | null>(null);
  const [filter, setFilter] = useState<string>("active");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    listDeals()
      .then(setDeals)
      .catch((e) => setError(e.message));
  }, [nav.version]);

  const shown = (deals ?? []).filter((d) =>
    filter === "active" ? d.stage !== "closed" && d.stage !== "dead" : filter === "all" ? true : d.stage === filter,
  );
  const filters = [{ key: "active", label: "Active" }, ...STAGES.map((s) => ({ key: s.key, label: s.label })), { key: "dead", label: "Dead" }, { key: "all", label: "All" }];

  return (
    <View style={{ gap: 14 }}>
      <Text style={ui.h1}>Deals</Text>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
        {filters.map((f) => {
          const n = (deals ?? []).filter((d) => (f.key === "active" ? d.stage !== "closed" && d.stage !== "dead" : f.key === "all" ? true : d.stage === f.key)).length;
          return (
            <Pressable key={f.key} onPress={() => setFilter(f.key)} style={[ui.chip, filter === f.key && ui.chipOn]}>
              <Text style={ui.chipText}>
                {f.label} {n}
              </Text>
            </Pressable>
          );
        })}
      </ScrollView>

      {error && <Text style={ui.error}>{error}</Text>}
      {deals === null && !error && <ActivityIndicator color={C.gold} />}
      {deals && shown.length === 0 && (
        <View style={ui.card}>
          <Text style={ui.body}>No deals here yet.</Text>
          <Text style={ui.note}>Analyze an address and tap START THIS DEAL. It lands here and moves through each stage to closed.</Text>
          <Pressable style={[ui.button, { marginTop: 8 }]} onPress={() => nav.go({ tab: "search" })}>
            <Text style={ui.buttonText}>ANALYZE AN ADDRESS</Text>
          </Pressable>
        </View>
      )}

      <View style={{ flexDirection: nav.wide ? "row" : "column", flexWrap: "wrap", gap: 10 }}>
        {shown.map((d) => {
          const fee = expectedFee(d);
          return (
            <Pressable key={d.id} onPress={() => nav.go({ tab: "deals", dealId: d.id })} style={({ pressed }) => [ui.card, nav.wide && { width: "49%" }, pressed && { opacity: 0.85 }]}>
              <View style={ui.between}>
                <Text style={[ui.chipText, { color: stageColor(d.stage) }]}>{stageLabel(d.stage).toUpperCase()}</Text>
                <Text style={ui.note}>{ago(d.updated_at)}</Text>
              </View>
              <Text style={{ color: C.ink, fontSize: 18, fontWeight: "800" }}>{d.address}</Text>
              <Text style={ui.note}>
                Worth {money(d.arv_low)}–{money(d.arv_high)} · max offer {money(d.max_offer)}
                {fee != null ? ` · fee ${money(fee)}` : ""}
              </Text>
              {d.next_step && <Text style={{ color: C.gold, fontSize: 13 }}>Next: {d.next_step}</Text>}
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

export const stageColor = (s: string) =>
  s === "closed" ? C.green : s === "dead" ? C.muted : ["under_contract", "marketing", "assigned", "at_title"].includes(s) ? C.hot : C.gold;
