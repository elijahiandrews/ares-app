import { Pressable, Text, View } from "react-native";
import { useNav } from "../nav";
import { C } from "../theme";

/** One bar on every screen while the owner's agents don't run, with the one button that turns them on. */
export default function AgentsOffBanner() {
  const nav = useNav();
  const notice = nav.agentsOff;
  if (!notice || nav.route.tab === "billing" || nav.route.tab === "first") return null;
  return (
    <View accessibilityRole="alert" style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", justifyContent: "center", gap: 12, paddingVertical: 8, paddingHorizontal: 16, backgroundColor: C.tint, borderBottomColor: C.line, borderBottomWidth: 1 }}>
      <Text style={{ color: C.ink, fontSize: 13, fontWeight: "600" }}>
        {notice.title}. {notice.body}
      </Text>
      <Pressable onPress={() => nav.go({ tab: "billing" })} hitSlop={8} style={{ borderColor: C.gold, borderWidth: 1, borderRadius: 4, paddingHorizontal: 12, paddingVertical: 6 }} accessibilityRole="button">
        <Text style={{ color: C.gold, fontSize: 12, fontWeight: "800", letterSpacing: 1 }}>{notice.button}</Text>
      </Pressable>
    </View>
  );
}
