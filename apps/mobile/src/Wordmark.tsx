import { Text, View } from "react-native";
import { C } from "./theme";

/**
 * The product name. AcqDesk is the product; A.R.E.S. is the agent network that runs inside it.
 * `size` is the font size of the name; `powered` adds the "powered by" line under it.
 */
export default function Wordmark({ size = 32, powered = false, align = "flex-start" }: { size?: number; powered?: boolean; align?: "flex-start" | "center" }) {
  return (
    <View style={{ alignItems: align, gap: 2 }} accessibilityRole="header" accessibilityLabel={powered ? "AcqDesk, powered by the A.R.E.S. agent network" : "AcqDesk"}>
      <View style={{ flexDirection: "row", alignItems: "flex-end" }}>
        <Text style={{ color: C.ink, fontSize: size, fontWeight: "800", letterSpacing: size * 0.02 }}>Acq</Text>
        <Text style={{ color: C.gold, fontSize: size, fontWeight: "800", letterSpacing: size * 0.02 }}>Desk</Text>
        <View style={{ width: Math.max(4, size * 0.16), height: Math.max(4, size * 0.16), backgroundColor: C.red, marginLeft: Math.max(2, size * 0.06), marginBottom: size * 0.2 }} />
      </View>
      {powered && (
        <Text style={{ color: C.steel, fontSize: Math.max(9, size * 0.28), fontWeight: "700", letterSpacing: 1.6 }}>POWERED BY THE A.R.E.S. AGENT NETWORK</Text>
      )}
    </View>
  );
}
