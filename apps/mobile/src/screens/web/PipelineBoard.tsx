import { useState } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import { useNav } from "../../nav";
import { C, ui } from "../../theme";
import { modeOf, money, stagesFor, stageKey, type DealRow } from "../../data";
import { Rise, lift } from "../../motion";

/** WEB: every deal on one board, a column per stage (redesign, Dec 22: soft columns, rounded cards). Click a card to work the deal. */
export default function PipelineBoard({ deals }: { deals: DealRow[] }) {
  const nav = useNav();
  const mode = modeOf(nav.profile);
  // every stage fits side by side when there is room; on a narrow window the board scrolls
  const [w, setW] = useState(0);
  // each column shows its first two deals; "N more" opens the rest of that column
  const [open, setOpen] = useState<string | null>(null);
  const n = stagesFor(mode).length;
  const colW = Math.max(150, Math.floor((w - 10 * (n - 1)) / n));
  return (
    <View onLayout={(e) => setW(e.nativeEvent.layout.width)}>
    <ScrollView horizontal showsHorizontalScrollIndicator contentContainerStyle={{ gap: 10, paddingBottom: 8, alignItems: "flex-start" }}>
      {stagesFor(mode).map((s, ci) => {
        const col = deals.filter((d) => stageKey(d.stage, mode) === s.key);
        return (
          <Rise key={s.key} index={ci} style={{ width: colW, gap: 8, padding: 12, borderRadius: 22, backgroundColor: C.sunk }}>
            <View style={[ui.between, { paddingHorizontal: 2, paddingBottom: 4, alignItems: "baseline" }]}>
              <Text style={{ color: C.ink, fontWeight: "700", fontSize: 14 }}>{s.label}</Text>
              <Text style={{ color: C.muted, fontSize: 13 }}>{col.length}</Text>
            </View>
            {col.length === 0 && <Text style={[ui.note, { paddingVertical: 14, paddingHorizontal: 2 }]}>Nothing here yet.</Text>}
            {col.slice(0, open === s.key ? col.length : 2).map((d) => (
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
                <Text style={{ color: C.muted, fontSize: 12 }} numberOfLines={1}>
                  {s.next}
                </Text>
              </Pressable>
            ))}
            {col.length > 2 && (
              <Pressable onPress={() => setOpen(open === s.key ? null : s.key)} accessibilityRole="button" accessibilityState={{ expanded: open === s.key }} style={{ paddingVertical: 4, paddingHorizontal: 2 }}>
                <Text style={{ color: C.muted, fontSize: 13 }}>{open === s.key ? "Show fewer" : `${col.length - 2} more`}</Text>
              </Pressable>
            )}
          </Rise>
        );
      })}
    </ScrollView>
    </View>
  );
}
