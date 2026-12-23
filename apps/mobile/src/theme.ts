import { useSyncExternalStore } from "react";
import { Platform, StyleSheet } from "react-native";
import AsyncStorage from "@react-native-async-storage/async-storage";

/**
 * Light is the default; dark is the user's choice, kept on this device (redesign, Dec 22).
 * Light: ghost-white paper, logo green for money and actions, quiet lines, dark red only for alerts.
 * Dark: near-black with the same roles, greens brightened so they read on it.
 * (Key names are kept from the first palette so every screen picks up the colors.)
 *
 * `C` is one object whose values change with the theme, and `ui` is rebuilt with it. Read both while
 * rendering (`C.ink`, `ui.card`), never once at file load: a color saved in a file-level constant
 * keeps the old theme. For file-level style sheets use `themed(() => StyleSheet.create({...}))`.
 */
const LIGHT = {
  bg: "#F8F8FF", // ghost white page (Elijah, Dec 5; was #ECEBE6)
  card: "#FFFFFF",
  sunk: "#EFF0F5", // table headers, quiet panels, the current tab
  line: "#E1E4E9", // hairlines
  silver: "#8A9097",
  steel: "#4A5057", // section labels
  gold: "#366948", // primary: logo green (buttons, links, active)
  hot: "#24503A", // big numbers: deep green
  ink: "#1B1F1D",
  muted: "#5F666D",
  red: "#8B1A1F", // dark red accents and alerts
  green: "#2F7D4E", // success
  tint: "rgba(54,105,72,0.10)", // selected chips and rows
  hero: "#E3EADB", // pastel sage panels (Elijah, Dec 22)
  heroLine: "#C7D3BB",
};
const DARK: typeof LIGHT = {
  bg: "#0B0D0C",
  card: "#151917",
  sunk: "#1C211E",
  line: "#262C28",
  silver: "#6B746E",
  steel: "#9AA39D",
  gold: "#3DBE7F", // on dark, text on a green button is C.bg (near black), same as light's ghost white
  hot: "#5FD08A",
  ink: "#F4F3EE",
  muted: "#A3ACA6",
  red: "#FF8A8F",
  green: "#5FD08A",
  tint: "rgba(61,190,127,0.14)",
  hero: "#1F271C",
  heroLine: "#3B4835",
};

/** For text and edges drawn on a surface that is light in both themes (the command center visual, the map HUD). */
export const ON_LIGHT = { green: LIGHT.gold, ink: LIGHT.ink, red: LIGHT.red } as const;

export type ThemeMode = "light" | "dark";
// the same key and values as the homepage (apps/site/index.html), so the site and the web app share one choice
const THEME_KEY = "acq_theme";

/** The choice saved in this browser, read before the first paint (storage can be missing or throw: then light). */
function savedOnWeb(): ThemeMode {
  if (Platform.OS !== "web") return "light";
  try {
    return window.localStorage.getItem(THEME_KEY) === "dark" ? "dark" : "light";
  } catch {
    return "light";
  }
}

let mode: ThemeMode = savedOnWeb();
let version = 0;
const listeners = new Set<() => void>();

export const C = { ...(mode === "dark" ? DARK : LIGHT) };

/** The page behind the app (overscroll, the moment before the app draws) and the browser's own controls follow the theme. */
function paintPage() {
  if (Platform.OS !== "web" || typeof document === "undefined") return;
  document.documentElement.style.backgroundColor = C.bg;
  document.documentElement.style.colorScheme = mode;
}
paintPage();

export const themeMode = (): ThemeMode => mode;

/** Switch the theme: recolors `C`, rebuilds `ui`, and tells the app to redraw. Remembered on this device unless `save` is false. */
export function setTheme(next: ThemeMode, save = true): void {
  if (next !== mode) {
    mode = next;
    Object.assign(C, next === "dark" ? DARK : LIGHT);
    ui = makeUi();
    version++;
    paintPage();
    listeners.forEach((l) => l());
  }
  if (!save) return;
  try {
    if (Platform.OS === "web") window.localStorage.setItem(THEME_KEY, next);
    else AsyncStorage.setItem(THEME_KEY, next).catch(() => {});
  } catch {}
}

/** Phones: storage answers after the app starts, so the saved choice is applied once it arrives. */
export async function loadSavedTheme(): Promise<void> {
  if (Platform.OS === "web") return;
  try {
    if ((await AsyncStorage.getItem(THEME_KEY)) === "dark") setTheme("dark", false);
  } catch {}
}

/** The current theme; a component that calls this redraws when it changes. */
export function useTheme(): ThemeMode {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => {
        listeners.delete(l);
      };
    },
    themeMode,
    themeMode,
  );
}

/** For style sheets declared at file level: built on first use and again after a theme change. Call it inside the component. */
export function themed<T>(make: () => T): () => T {
  let at = -1;
  let made: T;
  return () => {
    if (at !== version) {
      made = make();
      at = version;
    }
    return made;
  };
}

export const money = (n: number) => "$" + Math.round(n).toLocaleString("en-US");

// The shared shapes (redesign, Dec 22): rounded tiles, pill buttons and chips, soft fields. Every screen that
// uses `ui` picks them up, so a screen's own PR only has to handle its layout.
const makeUi = () => StyleSheet.create({
  screen: { flex: 1, backgroundColor: C.bg },
  wrap: { padding: 20, gap: 14, flexGrow: 1 },
  brand: { color: C.ink, fontSize: 40, fontWeight: "800", letterSpacing: 10, marginTop: 12 },
  tag: { color: C.gold, fontSize: 16, letterSpacing: 1 },
  h1: { color: C.ink, fontSize: 32, fontWeight: "800", letterSpacing: -0.8 },
  label: { color: C.ink, fontSize: 17, letterSpacing: -0.2, fontWeight: "700" }, // card titles, sentence case (redesign: no capital labels)
  body: { color: C.ink, fontSize: 15, lineHeight: 21 },
  note: { color: C.muted, fontSize: 13, lineHeight: 18 },
  error: { color: C.red, fontSize: 14 },
  input: {
    backgroundColor: C.bg,
    borderColor: C.line,
    borderWidth: 1,
    color: C.ink,
    fontSize: 16,
    paddingHorizontal: 16,
    paddingVertical: 13,
    borderRadius: 14,
  },
  button: { backgroundColor: C.gold, paddingVertical: 15, paddingHorizontal: 22, alignItems: "center", borderRadius: 999 },
  buttonText: { color: C.bg, fontSize: 15, fontWeight: "700" },
  ghost: { paddingVertical: 13, paddingHorizontal: 20, alignItems: "center", borderColor: C.line, borderWidth: 1, borderRadius: 999, backgroundColor: C.sunk },
  ghostText: { color: C.ink, fontSize: 15, fontWeight: "600" },
  card: { backgroundColor: C.card, borderColor: C.line, borderWidth: 1, borderRadius: 22, padding: 20, gap: 6 },
  h2: { color: C.ink, fontSize: 20, fontWeight: "800", letterSpacing: -0.3 },
  big: { color: C.hot, fontSize: 28, fontWeight: "800", letterSpacing: -0.6 },
  row: { flexDirection: "row", alignItems: "center", gap: 10 },
  between: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 10 },
  divider: { borderTopColor: C.line, borderTopWidth: 1, paddingTop: 10, marginTop: 6 },
  chip: { borderColor: C.line, borderWidth: 1, borderRadius: 999, paddingHorizontal: 16, paddingVertical: 9, backgroundColor: C.card },
  chipOn: { borderColor: C.ink, backgroundColor: C.ink }, // the picked chip is filled; its text takes chipOnText
  chipOnText: { color: C.bg },
  chipText: { color: C.ink, fontSize: 14, fontWeight: "600" },
  small: { paddingHorizontal: 16, paddingVertical: 9, alignItems: "center", justifyContent: "center" },
  agent: { color: C.red, fontSize: 10, letterSpacing: 2, fontWeight: "800" },
});

export let ui = makeUi();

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
