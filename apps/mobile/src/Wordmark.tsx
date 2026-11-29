import { Image, Text, View } from "react-native";
import { C } from "./theme";

const LOGO = require("../assets/logo.png");

/**
 * The Acq. Desk AI logo: the green roof mark, then the name.
 * `size` is the font size of the name; the mark is drawn a little taller than the letters.
 */
export default function Wordmark({ size = 32, align = "flex-start" }: { size?: number; align?: "flex-start" | "center" }) {
  const mark = Math.round(size * 1.25);
  return (
    <View style={{ alignItems: align }} accessibilityRole="header" accessibilityLabel="Acq. Desk AI">
      <View style={{ flexDirection: "row", alignItems: "center", gap: Math.max(6, size * 0.28) }}>
        <Image source={LOGO} style={{ width: mark, height: mark }} accessibilityIgnoresInvertColors />
        <Text style={{ fontSize: size, fontWeight: "800", letterSpacing: size * 0.01 }}>
          <Text style={{ color: C.ink }}>Acq. </Text>
          <Text style={{ color: C.gold }}>Desk</Text>
        </Text>
        <View style={{ backgroundColor: C.tint, borderRadius: size * 0.18, paddingHorizontal: size * 0.2, paddingVertical: size * 0.04, marginLeft: -size * 0.12 }}>
          <Text style={{ color: C.gold, fontSize: size * 0.55, fontWeight: "800", letterSpacing: size * 0.01 }}>AI</Text>
        </View>
      </View>
    </View>
  );
}
