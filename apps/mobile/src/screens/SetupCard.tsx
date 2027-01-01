import { useEffect, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { setupLeft, type SetupItem } from "@ares/engine/src/setup";
import { lineStatus } from "../messages";
import { useNav, type Tab } from "../nav";
import { supabase } from "../supabase";
import { C, ui } from "../theme";

const WHERE: Record<SetupItem["key"], Tab> = { caller: "me", title: "me", buyer: "buyers", number: "messages" };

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
  // only asked where they could get one: not the sample desk, not without a plan. Unknown says nothing
  const canHave = !member && !nav.sample && !nav.agentsOff;
  const [hasNumber, setHasNumber] = useState<boolean | null>(null);
  useEffect(() => {
    if (!canHave) return setHasNumber(null);
    let live = true;
    lineStatus().then((l) => live && setHasNumber(!!l), () => live && setHasNumber(null));
    return () => {
      live = false;
    };
  }, [canHave, nav.version]);
  const open = (k: SetupItem["key"]) => nav.go(k === "number" && !nav.app.tools.messages ? { tab: "me" } : { tab: WHERE[k], ...(k === "number" ? { calls: true } : {}) });
  const left = member ? [] : setupLeft(p, buyers, hasNumber);
  if (!left.length) return null;
  if (nav.wide) {
    // wide screens: one quiet row, a chip per thing still missing (redesign mockup)
    const words = ["", "One thing", "Two things", "Three things", "Four things"][left.length] ?? `${left.length} things`;
    return (
      <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: 14, backgroundColor: C.sunk, borderColor: C.line, borderWidth: 1, borderRadius: 22, paddingVertical: 16, paddingHorizontal: 24 }}>
        <View style={{ gap: 2 }}>
          <Text style={{ color: C.gold, fontSize: 13, fontWeight: "700" }}>Finish setting up</Text>
          <Text style={{ color: C.ink, fontSize: 15 }}>{words} left. Each takes about a minute.</Text>
        </View>
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
          {left.map((x) => (
            <Pressable key={x.key} onPress={() => open(x.key)} accessibilityRole="button" accessibilityLabel={x.title} accessibilityHint={x.why} style={{ flexDirection: "row", alignItems: "center", gap: 8, height: 40, paddingHorizontal: 16, borderRadius: 20, backgroundColor: C.card, borderColor: C.line, borderWidth: 1 }}>
              <View style={{ width: 14, height: 14, borderRadius: 7, borderWidth: 1.5, borderColor: C.silver }} />
              <Text style={{ color: C.ink, fontSize: 14, fontWeight: "600" }}>{x.title.replace(/^Add /, "").replace(/^./, (c) => c.toUpperCase())}</Text>
            </Pressable>
          ))}
        </View>
      </View>
    );
  }
  return (
    <View style={[ui.card, { gap: 10 }]}>
      <Text style={ui.label}>Finish setting up</Text>
      {left.map((x) => (
        <Pressable key={x.key} style={[ui.between, { gap: 12 }]} onPress={() => open(x.key)} accessibilityRole="button" accessibilityLabel={x.title}>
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
