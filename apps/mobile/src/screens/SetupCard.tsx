import { useEffect, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { setupLeft, type SetupItem } from "@ares/engine/src/setup";
import { useNav, type Tab } from "../nav";
import { supabase } from "../supabase";
import { C, ui } from "../theme";

const WHERE: Record<SetupItem["key"], Tab> = { caller: "me", title: "me", buyer: "buyers" };

/** FINISH SETTING UP: what a desk still needs to work start to finish (engine setupLeft). Gone once it's all there. */
export default function SetupCard() {
  const nav = useNav();
  const p = nav.profile;
  const member = p.team?.role === "member";
  const wholesaler = p.mode === "wholesaler";
  const [buyers, setBuyers] = useState<number | null>(null);
  useEffect(() => {
    if (member || !wholesaler) return;
    let live = true;
    supabase
      .from("buyer_contacts")
      .select("id", { count: "exact", head: true })
      .eq("strategy", "buyer")
      .then(({ count, error }) => live && setBuyers(error ? null : count));
    return () => {
      live = false;
    };
  }, [member, wholesaler, nav.version]);
  const left = member ? [] : setupLeft(p, buyers);
  if (!left.length) return null;
  return (
    <View style={[ui.card, { gap: 10 }]}>
      <Text style={ui.label}>FINISH SETTING UP</Text>
      {left.map((x) => (
        <Pressable key={x.key} style={[ui.between, { gap: 12 }]} onPress={() => nav.go({ tab: WHERE[x.key] })} accessibilityRole="button" accessibilityLabel={x.title}>
          <View style={{ flex: 1, gap: 2 }}>
            <Text style={[ui.body, { fontWeight: "700" }]}>{x.title}</Text>
            <Text style={ui.note}>{x.why}</Text>
          </View>
          <Text style={{ color: C.gold, fontWeight: "800" }}>→</Text>
        </Pressable>
      ))}
    </View>
  );
}
