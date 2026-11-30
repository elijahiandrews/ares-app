import { useState } from "react";
import { ActivityIndicator, Pressable, Text, View } from "react-native";
import { applyNewBuild, useNewBuild } from "../freshness";
import { C } from "../theme";

const CREAM = "#F4F3EE";

/** One thin bar when acqdesk.app has a newer build than the one running here (web and phone). */
export default function NewBuildBanner() {
  const stale = useNewBuild();
  const [busy, setBusy] = useState(false);
  const [manual, setManual] = useState(false);
  if (!stale) return null;

  const reload = async () => {
    setBusy(true);
    const ok = await applyNewBuild();
    if (!ok) {
      setBusy(false);
      setManual(true);
    }
  };

  return (
    <View
      accessibilityRole="alert"
      style={{ flexDirection: "row", alignItems: "center", justifyContent: "center", flexWrap: "wrap", gap: 12, paddingVertical: 8, paddingHorizontal: 16, backgroundColor: C.green }}
    >
      <Text style={{ color: CREAM, fontSize: 13, fontWeight: "600", flexShrink: 1 }}>
        {manual ? "To update, close Acq. Desk AI completely and open it again." : "A new version of Acq. Desk AI is ready."}
      </Text>
      {!manual && (
        <Pressable onPress={reload} disabled={busy} accessibilityRole="button" hitSlop={8} style={{ borderColor: CREAM, borderWidth: 1, paddingHorizontal: 12, paddingVertical: 4, minWidth: 80, alignItems: "center" }}>
          {busy ? <ActivityIndicator color={CREAM} size="small" /> : <Text style={{ color: CREAM, fontSize: 12, fontWeight: "800", letterSpacing: 1 }}>RELOAD</Text>}
        </Pressable>
      )}
    </View>
  );
}
