import { Text, View } from "react-native";
import { buyersPublished, whyNumber } from "@ares/engine/src/whyNumber";
import type { LiveAnswer } from "./api";
import { useNav } from "./nav";
import { C } from "./theme";

/**
 * "Why this number": the max offer explained in plain words, from the figures already on the screen (engine `whyNumber`).
 * `saved` is a deal's own numbers, which can have moved since its answer was saved.
 */
export default function WhyNumber({ answer: a, saved, title = true }: { answer: LiveAnswer; saved?: { arv_low: number | null; rehab: number | null; max_offer: number | null }; title?: boolean }) {
  const nav = useNav();
  const lines = whyNumber(
    {
      subject: a.subject,
      lowArv: saved ? saved.arv_low : a.valuation.lowArv,
      rehab: saved ? saved.rehab : a.offer.rehab,
      maxOffer: saved ? saved.max_offer : a.offer.maxOffer,
      comps: a.valuation.renovatedComps.length,
      spread: a.valuation.spread,
      salesThrough: a.salesThrough,
      buyersNamed: buyersPublished(a),
    },
    nav.profile,
  );
  if (!lines.length) return null;
  return (
    <View style={{ gap: 12 }}>
      {title && <Text accessibilityRole="header" style={{ color: C.ink, fontSize: 20, fontWeight: "700" }}>Why this number</Text>}
      <View style={{ flexDirection: "row", flexWrap: "wrap", columnGap: 32, rowGap: 14 }}>
        {lines.map((l) => (
          <View key={l.key} style={{ flexGrow: 1, flexShrink: 1, flexBasis: 280, minWidth: 0, gap: 3 }}>
            <Text style={{ color: C.ink, fontSize: 15, fontWeight: "700" }}>{l.title}</Text>
            <Text style={{ color: C.muted, fontSize: 14, lineHeight: 21 }}>{l.text}</Text>
          </View>
        ))}
      </View>
    </View>
  );
}
