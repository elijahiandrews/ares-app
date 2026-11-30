import { Platform, Pressable, Text, View } from "react-native";
import { useNewBuild } from "../freshness";
import { C } from "../theme";

/** WEB: one thin bar when acqdesk.app has a newer build than this tab. Nothing on phones (EAS updates them). */
export default function NewBuildBanner() {
  const stale = useNewBuild();
  if (!stale || Platform.OS !== "web") return null;
  return (
    <View
      accessibilityRole="alert"
      style={{ flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 14, paddingVertical: 8, paddingHorizontal: 16, backgroundColor: C.green }}
    >
      <Text style={{ color: "#F4F3EE", fontSize: 13, fontWeight: "600" }}>A new version of Acq. Desk AI is ready.</Text>
      <Pressable
        onPress={() => window.location.reload()}
        accessibilityRole="button"
        hitSlop={8}
        style={{ borderColor: "#F4F3EE", borderWidth: 1, paddingHorizontal: 12, paddingVertical: 4 }}
      >
        <Text style={{ color: "#F4F3EE", fontSize: 12, fontWeight: "800", letterSpacing: 1 }}>RELOAD</Text>
      </Pressable>
    </View>
  );
}
