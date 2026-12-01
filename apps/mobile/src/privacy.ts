import { useSyncExternalStore } from "react";

/**
 * Screenshot mode: hides owner names, mailing addresses and the user's own name and phone on screen, so the app
 * can be shown or recorded without blurring. Per device (browser storage), off by default. Display only: nothing
 * in the account changes.
 */
const KEY = "acq.screenshotMode";
let on = false;
try {
  on = typeof localStorage !== "undefined" && localStorage.getItem(KEY) === "1";
} catch {
  on = false;
}
const subs = new Set<() => void>();

export function setScreenshotMode(v: boolean) {
  on = v;
  try {
    if (typeof localStorage !== "undefined") localStorage.setItem(KEY, v ? "1" : "0");
  } catch {
    // storage blocked: the setting lasts for this visit
  }
  subs.forEach((f) => f());
}

export function useScreenshotMode(): boolean {
  return useSyncExternalStore(
    (f) => {
      subs.add(f);
      return () => subs.delete(f);
    },
    () => on,
    () => on,
  );
}

/** "Owner hidden" style placeholder when screenshot mode is on. */
export const mask = (hidden: boolean, v: string | null | undefined, placeholder = "Hidden") => (v ? (hidden ? placeholder : v) : v);
