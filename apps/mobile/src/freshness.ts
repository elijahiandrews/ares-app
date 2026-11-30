import { useEffect, useRef, useState } from "react";
import { Platform } from "react-native";

/**
 * Keeps a web tab from running old or idle work.
 *  - `useVisiblePoll`: an interval that skips while the tab is hidden and catches up once when it comes back.
 *  - `useNewBuild`: notices when acqdesk.app has a newer build than this tab (`/version.json`, written by
 *    apps/site/build.sh from EXPO_PUBLIC_BUILD). A visible tab gets a Reload banner; a tab hidden for
 *    30 minutes reloads itself, so a tab left open overnight never keeps running an old build's queries.
 * Phones get updates through EAS, so both are web-only no-ops elsewhere (the poll still runs on phones).
 */

const WEB = Platform.OS === "web" && typeof document !== "undefined";
const BUILD = process.env.EXPO_PUBLIC_BUILD ?? "";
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

/** The live build id, or null when it can't be read (offline, local dev, no version.json). */
async function liveBuild(): Promise<string | null> {
  try {
    const r = await fetch(`/version.json?t=${Date.now()}`, { cache: "no-store" });
    if (!r.ok) return null;
    const j = (await r.json()) as { build?: unknown };
    return typeof j.build === "string" && j.build ? j.build : null;
  } catch {
    return null;
  }
}

/** True once acqdesk.app is serving a newer build than the one running in this tab. */
export function useNewBuild(): boolean {
  const [stale, setStale] = useState(false);
  useEffect(() => {
    if (!WEB || !BUILD) return; // local dev and phones: nothing to compare
    let hiddenSince: number | null = hidden() ? Date.now() : null;
    let isStale = false;
    let stop = false;

    const maybeReload = () => {
      if (isStale && hiddenSince !== null && Date.now() - hiddenSince >= HIDDEN_RELOAD_MS) window.location.reload();
    };
    const check = async () => {
      if (stop || isStale) return maybeReload();
      const live = await liveBuild();
      if (stop || !live || live === BUILD) return;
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
