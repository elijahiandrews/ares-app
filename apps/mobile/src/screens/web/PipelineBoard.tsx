import { useState } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import { useNav } from "../../nav";
import { C, ui } from "../../theme";
import { modeOf, money, offerShown, stagesFor, stageKey, type DealRow } from "../../data";
import { Rise, lift } from "../../motion";

/** Cards an open column shows at a time: a pipeline can hold thousands. */
const MORE = 30;

/** WEB: every deal on one board, a column per stage (redesign, Dec 22: soft columns, rounded cards). Click a card to work the deal. */
export default function PipelineBoard({ deals }: { deals: DealRow[] }) {
  const nav = useNav();
  const mode = modeOf(nav.profile);
  // every stage fits side by side when there is room; on a narrow window the board scrolls
  const [w, setW] = useState(0);
  // each column shows its first two deals; "N more" opens the rest of that column
  const [open, setOpen] = useState<string | null>(null);
  const [most, setMost] = useState(MORE);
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
              <Text style={{ color: C.muted, fontSize: 13 }}>{col.length.toLocaleString("en-US")}</Text>
            </View>
            {col.length === 0 && <Text style={[ui.note, { paddingVertical: 14, paddingHorizontal: 2 }]}>Nothing here yet.</Text>}
            {col.slice(0, open === s.key ? most : 2).map((d) => (
              <Pressable
                accessibilityRole="button"
                key={d.id}
                onPress={() => nav.go({ tab: "deals", dealId: d.id })}
                style={(st) => [{ padding: 14, gap: 4, borderRadius: 16, backgroundColor: C.card, borderColor: C.line, borderWidth: 1 }, lift((st as { hovered?: boolean }).hovered)]}
              >
                <Text style={{ color: C.ink, fontWeight: "700", fontSize: 14 }} numberOfLines={1}>
                  {d.address}
                </Text>
                <Text style={{ color: C.ink, fontSize: 18, fontWeight: "800", letterSpacing: -0.4 }}>{d.contract_price ?? d.offer_price ? money(d.contract_price ?? d.offer_price) : offerShown(d, nav.profile)}</Text>
                <Text style={{ color: C.muted, fontSize: 12 }} numberOfLines={1}>
                  {s.next}
                </Text>
              </Pressable>
            ))}
            {open === s.key && col.length > most && (
              <Pressable onPress={() => setMost(most + MORE)} accessibilityRole="button" style={{ paddingVertical: 4, paddingHorizontal: 2 }}>
                <Text style={{ color: C.ink, fontSize: 13, fontWeight: "600" }}>Show {Math.min(MORE, col.length - most)} more</Text>
              </Pressable>
            )}
            {col.length > 2 && (
              <Pressable
                onPress={() => {
                  setMost(MORE);
                  setOpen(open === s.key ? null : s.key);
                }} accessibilityRole="button" accessibilityState={{ expanded: open === s.key }} style={{ paddingVertical: 4, paddingHorizontal: 2 }}>
                <Text style={{ color: C.muted, fontSize: 13 }}>{open === s.key ? "Show fewer" : `${(col.length - 2).toLocaleString("en-US")} more`}</Text>
              </Pressable>
            )}
          </Rise>
        );
      })}
    </ScrollView>
    </View>
  );
}
