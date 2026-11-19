import { useEffect } from "react";
import { Text, View } from "react-native";
import { C, ui } from "../theme";

/** Web has no native map; show the status and hand off. */
export default function MapScan({ target, onLocked }: { target: { lat: number; lng: number } | null | undefined; address?: string; onLocked: () => void }) {
  useEffect(() => {
    if (target !== undefined) onLocked();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [target]);
  return (
    <View style={[ui.card, { height: 120, justifyContent: "center" }]}>
      <Text style={{ color: C.hot, letterSpacing: 3, fontWeight: "800" }}>A.R.E.S. · SEARCHING…</Text>
    </View>
  );
}
