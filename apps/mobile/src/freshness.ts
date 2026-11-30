import { useEffect, useRef, useState } from "react";
import { AppState, Platform } from "react-native";
import * as Updates from "expo-updates";

/**
 * Keeps a web tab from running old or idle work.
 *  - `useVisiblePoll`: an interval that skips while the tab is hidden and catches up once when it comes back.
 *  - `useNewBuild`: notices when acqdesk.app has a newer build than this tab (`/version.json`, written by
 *    apps/site/build.sh from EXPO_PUBLIC_BUILD). A visible tab gets a Reload banner; a tab hidden for
 *    30 minutes reloads itself, so a tab left open overnight never keeps running an old build's queries.
 * Phones check the same acqdesk.app/version.json when the app opens, comes back to the front, and every 5 minutes
 * while it's open; `applyNewBuild` downloads the update and restarts into it where Expo allows.
 */

const WEB = Platform.OS === "web" && typeof document !== "undefined";
const BUILD = process.env.EXPO_PUBLIC_BUILD ?? "";
const BUILD_AT = Date.parse(process.env.EXPO_PUBLIC_BUILD_AT ?? "") || 0; // commit time; 0 when unknown
const SITE = process.env.EXPO_PUBLIC_SITE_URL ?? "https://acqdesk.app";
const VERSION_URL = WEB ? "/version.json" : `${SITE}/version.json`;
const CHECK_MS = 5 * 60000;
const HIDDEN_RELOAD_MS = 30 * 60000;

const hidden = () => WEB && document.visibilityState === "hidden";

/** setInterval that does nothing while the tab is hidden, and runs once as soon as it's visible again. */
export function useVisiblePoll(fn: () => void, ms: number, deps: unknown[] = []) {
  const ref = useRef(fn);
  ref.current = fn;
  useEffect(() => {
    let missed = false;
    const t = setInterval(() => {
      if (hidden()) missed = true;
      else ref.current();
    }, ms);
    const onVis = () => {
      if (!hidden() && missed) {
        missed = false;
        ref.current();
      }
    };
    if (WEB) document.addEventListener("visibilitychange", onVis);
    return () => {
      clearInterval(t);
      if (WEB) document.removeEventListener("visibilitychange", onVis);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ms, ...deps]);
}

/** Is the build acqdesk.app serves newer than this one? Commit times decide when both are known, so a phone that
 *  got its update before the web deploy finished never calls the older web build "new". */
function newer(live: { build: string; at: number }) {
  if (live.build === BUILD) return false;
  return !(live.at && BUILD_AT) || live.at > BUILD_AT;
}

/** The live build, or null when it can't be read (offline, local dev, no version.json). */
async function liveBuild(): Promise<{ build: string; at: number } | null> {
  try {
    const r = await fetch(`${VERSION_URL}?t=${Date.now()}`, { cache: "no-store" });
    if (!r.ok) return null;
    const j = (await r.json()) as { build?: unknown; at?: unknown };
    if (typeof j.build !== "string" || !j.build) return null;
    return { build: j.build, at: (typeof j.at === "string" && Date.parse(j.at)) || 0 };
  } catch {
    return null;
  }
}

/** True once acqdesk.app is serving a newer build than the one running in this tab. */
export function useNewBuild(): boolean {
  const [stale, setStale] = useState(false);
  useEffect(() => {
    if (!BUILD) return; // local dev: nothing to compare
    if (!WEB) {
      // phones: check on open, on coming back to the front, and every 5 minutes while open
      let stop = false;
      const check = async () => {
        if (stop || AppState.currentState !== "active") return;
        const live = await liveBuild();
        if (!stop && live && newer(live)) setStale(true);
      };
      check();
      const t = setInterval(check, CHECK_MS);
      const sub = AppState.addEventListener("change", (st) => st === "active" && check());
      return () => {
        stop = true;
        clearInterval(t);
        sub.remove();
      };
    }
    let hiddenSince: number | null = hidden() ? Date.now() : null;
    let isStale = false;
    let stop = false;

    const maybeReload = () => {
      if (isStale && hiddenSince !== null && Date.now() - hiddenSince >= HIDDEN_RELOAD_MS) window.location.reload();
    };
    const check = async () => {
      if (stop || isStale) return maybeReload();
      const live = await liveBuild();
      if (stop || !live || !newer(live)) return;
      isStale = true;
      setStale(true);
      maybeReload();
    };
    const onVis = () => {
      if (hidden()) hiddenSince = Date.now();
      else {
        hiddenSince = null;
        check(); // coming back to the tab is the moment to look
      }
    };

    const t = setInterval(check, CHECK_MS);
    document.addEventListener("visibilitychange", onVis);
    return () => {
      stop = true;
      clearInterval(t);
      document.removeEventListener("visibilitychange", onVis);
    };
  }, []);
  return stale;
}

/**
 * Move this app onto the newest build. Web: reload the page. Phones: download the update and restart into it.
 * Returns false where the phone can't restart itself (Expo Go), so the caller can say "close and reopen".
 */
export async function applyNewBuild(): Promise<boolean> {
  if (WEB) {
    window.location.reload();
    return true;
  }
  try {
    if (!Updates.isEnabled) return false;
    const r = await Updates.fetchUpdateAsync();
    if (!r.isNew) return false;
    await Updates.reloadAsync();
    return true;
  } catch {
    return false; // Expo Go and development builds can't restart into an update
  }
}
