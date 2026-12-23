import { Platform } from "react-native";
import { readMode, type AppMode } from "@ares/engine/src/appMode";

/**
 * Which version of the app a visitor picked on the choice screen (Homebuyer, Investor or Wholesaler), kept in this
 * browser. Once someone is signed in, their account's own mode decides and this is only what setup starts from.
 * What each version shows is in the engine: packages/engine/src/appMode.ts.
 */
const KEY = "acq_mode";

let now: AppMode | null = null; // storage can be missing or refuse: then the choice lasts until the page is closed
export function savedChoice(): AppMode | null {
  if (now || Platform.OS !== "web") return now;
  try {
    return readMode(window.localStorage.getItem(KEY));
  } catch {
    return null;
  }
}
export function saveChoice(mode: AppMode): void {
  now = mode;
  if (Platform.OS !== "web") return;
  try {
    window.localStorage.setItem(KEY, mode);
  } catch {}
}
