import { useState } from "react";
import { Pressable, ScrollView, Text, View, useWindowDimensions } from "react-native";
import { Feather } from "@expo/vector-icons";
import { VERSION_ORDER, VERSIONS, type AppMode } from "@ares/engine/src/appMode";
import LogoMark from "../LogoMark";
import { Rise, lift } from "../motion";
import { C, ui } from "../theme";

const ICON: Record<AppMode, keyof typeof Feather.glyphMap> = { homebuyer: "home", investor: "trending-up", wholesaler: "repeat" };

/**
 * The first thing acqdesk.app asks: which version of the app do you want? (Elijah, Dec 23.) One tap, kept in this
 * browser, and from then on only that version shows. Someone with an account logs in from here and is never asked.
 */
export default function ChooseVersion({ current, onPick, onSignIn, onClose }: { current: AppMode | null; onPick: (m: AppMode) => void; onSignIn: () => void; onClose?: () => void }) {
  const { width } = useWindowDimensions();
  const wide = width >= 900;
  const [over, setOver] = useState<AppMode | null>(null);
  return (
    <ScrollView style={{ flex: 1, backgroundColor: C.bg }} contentContainerStyle={{ flexGrow: 1, paddingHorizontal: wide ? 32 : 20, paddingTop: 12, paddingBottom: 220 }}>
      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", minHeight: 48 }}>
        <LogoMark size={wide ? 38 : 34} />
        {onClose ? (
          <Pressable onPress={onClose} accessibilityRole="button" style={[ui.ghost, { paddingVertical: 11 }]}>
            <Text style={ui.ghostText}>Cancel</Text>
          </Pressable>
        ) : (
          <Pressable onPress={onSignIn} accessibilityRole="button" style={[ui.ghost, { paddingVertical: 11 }]}>
            <Text style={ui.ghostText}>Log in</Text>
          </Pressable>
        )}
      </View>

      <View role="main" style={{ flexGrow: 1, justifyContent: "flex-start", width: "100%", maxWidth: 1180, alignSelf: "center", gap: wide ? 28 : 20, paddingTop: wide ? 28 : 20 }}>
        <View style={{ gap: wide ? 14 : 8 }}>
          <Text accessibilityRole="header" aria-level={1} style={wide ? { color: C.ink, fontSize: 60, lineHeight: 62, fontWeight: "800", letterSpacing: -2.6 } : { color: C.ink, fontSize: 38, lineHeight: 41, fontWeight: "800", letterSpacing: -1.3 }}>
            Which one are you?
          </Text>
          <Text style={{ color: C.muted, fontSize: wide ? 20 : 16, lineHeight: wide ? 28 : 23, maxWidth: 640 }}>Acq.Desk opens as the version you pick. You can switch later.</Text>
        </View>

        <View style={{ flexDirection: wide ? "row" : "column", alignItems: "stretch", gap: wide ? 16 : 12 }}>
          {VERSION_ORDER.map((m, i) => {
            const v = VERSIONS[m];
            const on = over === m || (over === null && current === m);
            return (
              <Rise key={m} index={i} style={wide ? { flex: 1, minWidth: 0 } : {}}>
                <Pressable
                  onPress={() => onPick(m)}
                  onHoverIn={() => setOver(m)}
                  onHoverOut={() => setOver((x) => (x === m ? null : x))}
                  onFocus={() => setOver(m)}
                  onBlur={() => setOver((x) => (x === m ? null : x))}
                  accessibilityRole="button"
                  accessibilityLabel={`${v.name}. ${v.who} ${v.points.join(". ")}.${current === m ? " You're on this one now." : ""}`}
                  style={[
                    { flexGrow: 1, borderRadius: wide ? 28 : 24, borderWidth: 1, padding: wide ? 28 : 20, gap: wide ? 20 : 12, backgroundColor: on ? C.hero : C.card, borderColor: on ? C.heroLine : C.line },
                    lift(wide && over === m),
                  ]}
                >
                  <View style={{ flexDirection: wide ? "column" : "row", alignItems: wide ? "flex-start" : "center", gap: wide ? 16 : 14 }}>
                    <View style={{ width: wide ? 60 : 46, height: wide ? 60 : 46, borderRadius: 30, alignItems: "center", justifyContent: "center", backgroundColor: on ? C.gold : C.hero }}>
                      <Feather name={ICON[m]} size={wide ? 26 : 20} color={on ? C.bg : C.gold} />
                    </View>
                    <View style={{ gap: 4, flexShrink: 1 }}>
                      <Text style={{ color: C.ink, fontSize: wide ? 34 : 23, lineHeight: wide ? 38 : 27, fontWeight: "800", letterSpacing: wide ? -1.1 : -0.6 }}>{v.name}</Text>
                      <Text style={{ color: C.muted, fontSize: wide ? 16 : 14, lineHeight: wide ? 23 : 20 }}>{v.who}</Text>
                    </View>
                    {!wide && <Feather name="chevron-right" size={20} color={C.muted} style={{ marginLeft: "auto" }} />}
                  </View>
                  {/* phones: name and one line each, so all three fit on the first screen */}
                  {wide && (
                    <View style={{ gap: 10 }}>
                      {v.points.map((p) => (
                        <View key={p} style={{ flexDirection: "row", gap: 10, alignItems: "flex-start" }}>
                          <Feather name="check" size={16} color={C.green} style={{ marginTop: 3 }} />
                          <Text style={{ color: C.ink, fontSize: 15, lineHeight: 22, flex: 1 }}>{p}</Text>
                        </View>
                      ))}
                    </View>
                  )}
                  {wide && (
                    <View style={{ marginTop: "auto", height: 50, borderRadius: 25, alignItems: "center", justifyContent: "center", borderWidth: 1, backgroundColor: on ? C.gold : C.sunk, borderColor: on ? C.gold : C.line }}>
                      <Text style={{ color: on ? C.bg : C.ink, fontSize: 15, fontWeight: "700" }}>{current === m ? "Stay here" : `Open ${v.name}`}</Text>
                    </View>
                  )}
                </Pressable>
              </Rise>
            );
          })}
        </View>
      </View>
    </ScrollView>
  );
}
