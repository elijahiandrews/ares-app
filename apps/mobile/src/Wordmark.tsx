import { Image, Text, View } from "react-native";
import { C } from "./theme";

const LOGO = require("../assets/logo.png");

/**
 * The Acq.Desk logo: the green roof mark, then the name.
 * `size` is the font size of the name; `markOnly` drops the name (the collapsed sidebar); the mark is drawn a little taller than the letters.
 */
export default function Wordmark({ size = 32, align = "flex-start", markOnly = false }: { size?: number; align?: "flex-start" | "center"; markOnly?: boolean }) {
  const mark = Math.round(size * 1.25);
  return (
    <View style={{ alignItems: align }} accessibilityRole="header" accessibilityLabel="Acq.Desk">
      <View style={{ flexDirection: "row", alignItems: "center", flexWrap: "nowrap", gap: Math.max(6, size * 0.28) }}>
        <Image source={LOGO} style={{ width: mark, height: mark }} accessibilityIgnoresInvertColors />
        {!markOnly && <Text numberOfLines={1} style={{ fontSize: size, fontWeight: "800", letterSpacing: size * 0.01, flexShrink: 0 }}>
          <Text style={{ color: C.ink }}>Acq.</Text>
          <Text style={{ color: C.gold }}>Desk</Text>
        </Text>}
      </View>
    </View>
  );
}
