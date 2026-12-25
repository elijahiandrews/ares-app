import { Text, View } from "react-native";
import { money } from "./data";
import { C, NIGHT } from "./theme";

/**
 * The max offer as a bar (redesign, Dec 22): the fixed-up value split into the max offer, the repairs and
 * what the MAO % (and, for wholesalers, the assignment fee) holds back. Drawn only from figures that add up:
 * the three parts are the saved max offer, the saved repairs and whatever is left of the saved fixed-up value.
 * The formula and the approval are untouched; this only shows them.
 */
export default function MaxOfferBar({ arv, repairs, maxOffer, heldLabel, compact = false }: { arv: number | null; repairs: number | null; maxOffer: number | null; heldLabel: string; compact?: boolean }) {
  if (arv == null || repairs == null || maxOffer == null || arv <= 0 || maxOffer <= 0) return null;
  const held = arv - repairs - maxOffer;
  if (held < 0) return null;
  const parts = [
    { key: "offer", value: maxOffer, label: "max offer", style: { backgroundColor: C.fill } },
    { key: "repairs", value: repairs, label: "repairs", style: { backgroundColor: NIGHT.cyan } },
    { key: "held", value: held, label: heldLabel, style: { backgroundColor: C.card, borderWidth: 1, borderColor: C.heroLine } },
  ].filter((p) => p.value > 0);
  return (
    <View accessibilityRole="image" accessibilityLabel={`Of the ${money(arv)} fixed-up value: ${parts.map((p) => `${money(p.value)} ${p.label}`).join(", ")}`} style={{ gap: 8 }}>
      <View style={{ flexDirection: "row", gap: 3, height: compact ? 10 : 16 }}>
        {parts.map((p, i) => (
          <View
            key={p.key}
            style={[{ flexGrow: p.value, flexShrink: 1, flexBasis: 0, borderRadius: 4 }, i === 0 && { borderTopLeftRadius: 999, borderBottomLeftRadius: 999 }, i === parts.length - 1 && { borderTopRightRadius: 999, borderBottomRightRadius: 999 }, p.style]}
          />
        ))}
      </View>
      {!compact && (
        <View style={{ flexDirection: "row", gap: 3 }}>
          {parts.map((p, i) => (
            <View key={p.key} style={{ flexGrow: Math.max(p.value, arv * 0.16), flexShrink: 1, flexBasis: 0, minWidth: 0, alignItems: i === parts.length - 1 && parts.length > 1 ? "flex-end" : "flex-start" }}>
              <Text style={{ color: C.ink, fontSize: 13, fontWeight: "700" }}>{money(p.value)}</Text>
              <Text numberOfLines={2} style={{ color: C.muted, fontSize: 12, textAlign: i === parts.length - 1 && parts.length > 1 ? "right" : "left" }}>{p.label}</Text>
            </View>
          ))}
        </View>
      )}
    </View>
  );
}
