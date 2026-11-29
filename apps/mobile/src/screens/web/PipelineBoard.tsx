import { Pressable, ScrollView, Text, View } from "react-native";
import { useNav } from "../../nav";
import { C, ui } from "../../theme";
import { modeOf, money, STAGES, stageKey, upside, type DealRow } from "../../data";
import { stageColor } from "../Deals";

/** WEB: every deal on one board, a column per stage. Click a card to work the deal. */
export default function PipelineBoard({ deals }: { deals: DealRow[] }) {
  const nav = useNav();
  return (
          <ScrollView horizontal showsHorizontalScrollIndicator contentContainerStyle={{ gap: 10, paddingBottom: 8, minWidth: "100%" }}>
      {STAGES.map((s) => {
        const col = deals.filter((d) => stageKey(d.stage) === s.key);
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
                {(() => {
                  const u = upside(d, modeOf(nav.profile));
                  return u ? <Text style={{ color: C.green, fontSize: 12, fontWeight: "700" }}>{modeOf(nav.profile) === "homebuyer" ? `${u.label.replace(" by", "").toLowerCase()} ${money(u.amount)}` : `profit ${money(u.amount)}`}</Text> : null;
                })()}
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
  );
}
