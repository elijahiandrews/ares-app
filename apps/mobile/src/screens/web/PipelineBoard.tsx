import { useState } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import { useNav } from "../../nav";
import { C, ui } from "../../theme";
import { modeOf, money, stagesFor, stageKey, upsideShort, type DealRow } from "../../data";
import { stageColor } from "../Deals";
import { Rise, lift } from "../../motion";

/** WEB: every deal on one board, a column per stage (redesign, Dec 22: soft columns, rounded cards). Click a card to work the deal. */
export default function PipelineBoard({ deals }: { deals: DealRow[] }) {
  const nav = useNav();
  const mode = modeOf(nav.profile);
  // every stage fits side by side when there is room; on a narrow window the board scrolls
  const [w, setW] = useState(0);
  const n = stagesFor(mode).length;
  const colW = Math.max(170, Math.floor((w - 10 * (n - 1)) / n));
  return (
    <View onLayout={(e) => setW(e.nativeEvent.layout.width)}>
    <ScrollView horizontal showsHorizontalScrollIndicator contentContainerStyle={{ gap: 10, paddingBottom: 8, alignItems: "flex-start" }}>
      {stagesFor(mode).map((s, ci) => {
        const col = deals.filter((d) => stageKey(d.stage, mode) === s.key);
        return (
          <Rise key={s.key} index={ci} style={{ width: colW, gap: 8, padding: 12, borderRadius: 22, backgroundColor: C.sunk }}>
            <View style={[ui.between, { paddingHorizontal: 2, paddingBottom: 4, alignItems: "baseline" }]}>
              <Text style={{ color: stageColor(s.key), fontWeight: "700", fontSize: 14 }}>{s.label}</Text>
              <Text style={{ color: C.muted, fontSize: 13 }}>{col.length}</Text>
            </View>
            {col.length === 0 && <Text style={[ui.note, { paddingVertical: 14, paddingHorizontal: 2 }]}>Nothing here yet.</Text>}
            {col.slice(0, 8).map((d) => {
              const u = upsideShort(d, mode, nav.profile.buyer_percent_of_arv);
              return (
                <Pressable
                  accessibilityRole="button"
                  key={d.id}
                  onPress={() => nav.go({ tab: "deals", dealId: d.id })}
                  style={(st) => [{ padding: 14, gap: 4, borderRadius: 16, backgroundColor: C.card, borderColor: C.line, borderWidth: 1 }, lift((st as { hovered?: boolean }).hovered)]}
                >
                  <Text style={{ color: C.ink, fontWeight: "700", fontSize: 14 }} numberOfLines={1}>
                    {d.address}
                  </Text>
                  <Text style={{ color: C.ink, fontSize: 18, fontWeight: "800", letterSpacing: -0.4 }}>{money(d.contract_price ?? d.offer_price ?? d.max_offer)}</Text>
                  <Text style={[ui.note, { fontSize: 12 }]} numberOfLines={1}>
                    {d.contract_price != null ? "accepted price" : d.offer_price != null ? "your offer" : "max offer"}
                  </Text>
                  {d.arv_low != null && (
                    <Text style={[ui.note, { fontSize: 12 }]} numberOfLines={1}>
                      worth {money(d.arv_low)}–{money(d.arv_high)}
                    </Text>
                  )}
                  {!!u && <Text style={{ color: C.green, fontSize: 12, fontWeight: "700" }}>{u}</Text>}
                  {d.next_step && (
                    <Text style={{ color: C.muted, fontSize: 12 }} numberOfLines={2}>
                      {d.next_step}
                    </Text>
                  )}
                </Pressable>
              );
            })}
            {col.length > 8 && <Text style={[ui.note, { paddingHorizontal: 2 }]}>+{col.length - 8} more</Text>}
          </Rise>
        );
      })}
    </ScrollView>
    </View>
  );
}
