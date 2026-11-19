import { StyleSheet } from "react-native";

export const C = {
  bg: "#0B0907",
  card: "#16110B",
  line: "#3A2A14",
  gold: "#E9A13B",
  hot: "#FFD08A",
  ink: "#F3E7D1",
  muted: "#A89A85",
  red: "#E0482A",
  green: "#9FD28B",
};

export const money = (n: number) => "$" + Math.round(n).toLocaleString("en-US");

export const ui = StyleSheet.create({
  screen: { flex: 1, backgroundColor: C.bg },
  wrap: { padding: 20, gap: 14, flexGrow: 1 },
  brand: { color: C.ink, fontSize: 40, fontWeight: "800", letterSpacing: 10, marginTop: 12 },
  tag: { color: C.gold, fontSize: 16, letterSpacing: 1 },
  h1: { color: C.ink, fontSize: 28, fontWeight: "800" },
  label: { color: C.gold, fontSize: 12, letterSpacing: 2, fontWeight: "700" },
  body: { color: C.ink, fontSize: 15, lineHeight: 21 },
  note: { color: C.muted, fontSize: 13, lineHeight: 18 },
  error: { color: C.red, fontSize: 14 },
  input: {
    backgroundColor: C.card,
    borderColor: C.line,
    borderWidth: 1,
    color: C.ink,
    fontSize: 17,
    paddingHorizontal: 14,
    paddingVertical: 14,
  },
  button: { backgroundColor: C.gold, padding: 16, alignItems: "center" },
  buttonText: { color: C.bg, fontWeight: "800", letterSpacing: 2 },
  ghost: { padding: 14, alignItems: "center", borderColor: C.line, borderWidth: 1 },
  ghostText: { color: C.ink, fontWeight: "700", letterSpacing: 1 },
  card: { backgroundColor: C.card, borderColor: C.line, borderWidth: 1, padding: 16, gap: 6 },
  h2: { color: C.ink, fontSize: 20, fontWeight: "800" },
  big: { color: C.hot, fontSize: 28, fontWeight: "800" },
  row: { flexDirection: "row", alignItems: "center", gap: 10 },
  between: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 10 },
  divider: { borderTopColor: C.line, borderTopWidth: 1, paddingTop: 10, marginTop: 6 },
  chip: { borderColor: C.line, borderWidth: 1, paddingHorizontal: 10, paddingVertical: 6 },
  chipOn: { borderColor: C.gold, backgroundColor: "rgba(233,161,59,0.14)" },
  chipText: { color: C.ink, fontSize: 12, fontWeight: "700", letterSpacing: 1 },
  small: { paddingHorizontal: 12, paddingVertical: 9, alignItems: "center", justifyContent: "center" },
  agent: { color: C.gold, fontSize: 10, letterSpacing: 2, fontWeight: "800" },
});

export const AGENTS: Record<string, string> = {
  scout: "SCOUT",
  pricer: "PRICER",
  offer: "OFFER",
  matchmaker: "MATCHMAKER",
  envoy: "ENVOY",
  logger: "LOGGER",
  auditor: "AUDITOR",
  closer: "CLOSER",
};
