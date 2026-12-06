import { StyleSheet } from "react-native";

/**
 * Light, easy on the eyes: off-white paper, US-dollar green for money and actions,
 * metallic silver for structure, dark red only for accents and alerts.
 * (Key names are kept from the first palette so every screen picks up the new colors.)
 */
export const C = {
  bg: "#F8F8FF", // ghost white page (Elijah, Dec 5; was #ECEBE6)
  card: "#FFFFFF",
  sunk: "#ECECF2", // table headers, quiet panels (cool, to sit on ghost white)
  line: "#CACDD2", // silver lines (logo door)
  silver: "#8A9097",
  steel: "#4A5057", // section labels
  gold: "#366948", // primary: logo green (buttons, links, active)
  hot: "#24503A", // big numbers: deep green
  ink: "#1B1F1D",
  muted: "#5F666D",
  red: "#8B1A1F", // dark red accents and alerts
  green: "#2F7D4E", // success
  tint: "rgba(54,105,72,0.10)", // selected chips and rows
};

export const money = (n: number) => "$" + Math.round(n).toLocaleString("en-US");

export const ui = StyleSheet.create({
  screen: { flex: 1, backgroundColor: C.bg },
  wrap: { padding: 20, gap: 14, flexGrow: 1 },
  brand: { color: C.ink, fontSize: 40, fontWeight: "800", letterSpacing: 10, marginTop: 12 },
  tag: { color: C.gold, fontSize: 16, letterSpacing: 1 },
  h1: { color: C.ink, fontSize: 28, fontWeight: "800" },
  label: { color: C.steel, fontSize: 12, letterSpacing: 2, fontWeight: "800" },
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
    borderRadius: 6,
  },
  button: { backgroundColor: C.gold, padding: 16, alignItems: "center", borderRadius: 6 },
  buttonText: { color: C.bg, fontWeight: "800", letterSpacing: 2 },
  ghost: { padding: 14, alignItems: "center", borderColor: C.silver, borderWidth: 1, borderRadius: 6, backgroundColor: C.card },
  ghostText: { color: C.ink, fontWeight: "700", letterSpacing: 1 },
  card: { backgroundColor: C.card, borderColor: C.line, borderWidth: 1, borderRadius: 6, padding: 16, gap: 6 },
  h2: { color: C.ink, fontSize: 20, fontWeight: "800" },
  big: { color: C.hot, fontSize: 28, fontWeight: "800" },
  row: { flexDirection: "row", alignItems: "center", gap: 10 },
  between: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 10 },
  divider: { borderTopColor: C.line, borderTopWidth: 1, paddingTop: 10, marginTop: 6 },
  chip: { borderColor: C.line, borderWidth: 1, borderRadius: 4, paddingHorizontal: 10, paddingVertical: 6, backgroundColor: C.card },
  chipOn: { borderColor: C.gold, backgroundColor: C.tint },
  chipText: { color: C.ink, fontSize: 12, fontWeight: "700", letterSpacing: 1 },
  small: { paddingHorizontal: 12, paddingVertical: 9, alignItems: "center", justifyContent: "center" },
  agent: { color: C.red, fontSize: 10, letterSpacing: 2, fontWeight: "800" },
});

export const AGENTS: Record<string, string> = {
  scout: "SCOUT",
  pricer: "ANALYST",
  offer: "OFFER",
  matchmaker: "MATCHMAKER",
  envoy: "ENVOY",
  logger: "LOGGER",
  auditor: "AUDITOR",
  closer: "CLOSER",
};
