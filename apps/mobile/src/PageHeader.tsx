import type { ReactNode } from "react";
import { Pressable, Text, View, useWindowDimensions } from "react-native";
import { C } from "./theme";

/**
 * The redesign's wide-screen page header: a small line above (an agent's tag or a word), one large sentence,
 * a quiet line under it, and room for the page's main button on the right.
 */
export function PageHeader({ above, title, sub, right }: { above?: ReactNode; title: string; sub?: ReactNode; right?: ReactNode }) {
  // phones get the same header at the phone mockups' sizes
  const small = useWindowDimensions().width < 600;
  return (
    <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "flex-end", justifyContent: "space-between", gap: small ? 12 : 20, marginBottom: small ? 0 : 6 }}>
      <View style={{ flexGrow: 1, flexShrink: 1, flexBasis: small ? "100%" : 520, minWidth: 0, gap: small ? 6 : 12 }}>
        {typeof above === "string" ? <Text style={{ color: C.gold, fontSize: 13, fontWeight: "600" }}>{above}</Text> : above}
        <Text accessibilityRole="header" style={small ? { color: C.ink, fontSize: 30, lineHeight: 34, fontWeight: "800", letterSpacing: -1 } : { color: C.ink, fontSize: 56, lineHeight: 58, fontWeight: "800", letterSpacing: -2 }}>
          {title}
        </Text>
        {sub != null && (typeof sub === "string" ? <Text style={small ? { color: C.muted, fontSize: 15, lineHeight: 21 } : { color: C.muted, fontSize: 18, lineHeight: 26, maxWidth: 760 }}>{sub}</Text> : sub)}
      </View>
      {right}
    </View>
  );
}

/** A pill switch between a few views of the same screen (Table / Map, Conversations / Calls). */
export function Segmented<K extends string>({ options, value, onChange }: { options: readonly (readonly [K, string])[]; value: K; onChange: (k: K) => void }) {
  return (
    <View accessibilityRole="tablist" style={{ flexDirection: "row", alignSelf: "flex-start", backgroundColor: C.sunk, borderRadius: 999, padding: 4 }}>
      {options.map(([k, label]) => (
        <Pressable
          key={k}
          onPress={() => onChange(k)}
          accessibilityRole="tab"
          accessibilityState={{ selected: value === k }}
          style={{ height: 36, paddingHorizontal: 18, borderRadius: 18, justifyContent: "center", backgroundColor: value === k ? C.card : "transparent", borderWidth: 1, borderColor: value === k ? C.line : "transparent" }}
        >
          <Text style={{ color: value === k ? C.ink : C.muted, fontSize: 14, fontWeight: "600" }}>{label}</Text>
        </Pressable>
      ))}
    </View>
  );
}

/** A round tile with a person's or company's initials, for lists of people. */
export function Initials({ name, size = 40, dim = false }: { name: string; size?: number; dim?: boolean }) {
  const letters = name.replace(/[^\p{L}\p{N} ]/gu, " ").trim().split(/\s+/).slice(0, 2).map((w) => w[0]?.toUpperCase() ?? "").join("") || "#";
  return (
    <View style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: C.hero, borderWidth: 1, borderColor: C.heroLine, alignItems: "center", justifyContent: "center", opacity: dim ? 0.55 : 1 }}>
      <Text style={{ color: C.gold, fontSize: size * 0.36, fontWeight: "700" }}>{letters}</Text>
    </View>
  );
}
