import { useEffect, useRef } from "react";
import { Platform } from "react-native";
import type { Route, Tab } from "./nav";

/**
 * The browser's Back and Forward walk through the app's screens (web only). Every screen opened is a history entry that
 * remembers its route; before Dec 24 only Pricing had one, so Back skipped the others and could bounce between Pricing
 * and the plan screen.
 *
 * The Pricing tab has its own address, acqdesk.app/pricing (Elijah, Dec 24). Every other screen stays at "/".
 * The server answers /pricing with the site's own page, which search engines and visitors read. The tab's entry is
 * marked (acqTab), so when the browser loads it again (reload, Back from another page) apps/site/embed.js sends it to
 * /?tab=pricing and the visitor is back on the tab, not on the page outside the app.
 */
const WEB = Platform.OS === "web" && typeof window !== "undefined";
const ADDRESS = "/pricing";
const atPricing = () => /^\/pricing\/?$/.test(window.location.pathname);
const isPricing = (r: Route) => r.tab === "pricing" && !r.dealId;

type Entry = { acqRoute?: Route; acqDesk?: string; acqTab?: "pricing" } | null;

// ?tab=pricing: read once, when the app loads; useTabAddress then puts /pricing in the address bar
let asked = WEB && new URLSearchParams(window.location.search).get("tab") === "pricing";
export const askedForPricing = () => asked;

// Back from a page outside the app (Terms, Stripe) loads the app again: open the screen they left. A reload doesn't
// count: it lands on Home (Elijah, Dec 22).
const left: Entry =
  WEB && (performance.getEntriesByType?.("navigation")[0] as PerformanceNavigationTiming | undefined)?.type === "back_forward"
    ? (window.history.state as Entry)
    : null;
let leftUsed = false;
export const screenLeft = (desk: string): Route | null => (!leftUsed && left?.acqRoute && left.acqDesk === desk ? left.acqRoute : null);

/** What an entry remembers. Coming back must never run a search (it can count as an analysis) or the agents again. */
const kept = (r: Route, start: Tab): Route => (r.dealId ? r : r.tab === "search" ? { tab: "search" } : r.tab === "first" ? { tab: start } : r);

/** Keeps the browser's history and the open screen in step. `desk` is whose app this is: account and version. */
export function useTabAddress(route: Route, setRoute: (r: Route) => void, desk: string, start: Tab) {
  const first = useRef(true);
  const shown = useRef(""); // the screen the current history entry stands for
  const whose = useRef(desk);

  useEffect(() => {
    if (!WEB) return;
    const keep = kept(route, start);
    const key = JSON.stringify(keep);
    const same = first.current || key === shown.current; // the app just opened, or its version changed on this screen
    if (!same || first.current || whose.current !== desk) {
      const entry: Entry = { acqRoute: keep, acqDesk: desk, ...(isPricing(route) ? { acqTab: "pricing" as const } : {}) };
      const url = isPricing(route) ? ADDRESS : "/";
      if (same) window.history.replaceState(entry, "", url);
      else window.history.pushState(entry, "", url);
    }
    shown.current = key;
    whose.current = desk;
    first.current = false;
    asked = false;
    leftUsed = true;
  }, [route, desk, start]);

  useEffect(() => {
    if (!WEB) return;
    const onPop = (e: PopStateEvent) => {
      const entry = e.state as Entry;
      if (!entry?.acqRoute) return; // a section link, not one of the app's screens
      // an entry from another account or version of the app: that screen may not exist here
      const to: Route = entry.acqDesk === desk ? entry.acqRoute : { tab: atPricing() ? "pricing" : "site" };
      const key = JSON.stringify(to);
      if (key === shown.current) return;
      shown.current = key; // already this entry, so the effect above adds none
      setRoute(to);
    };
    window.addEventListener("popstate", onPop);
    return () => {
      window.removeEventListener("popstate", onPop);
      // leaving the desk (Log in, another version): the next screen isn't Pricing
      if (atPricing()) window.history.replaceState(null, "", "/");
    };
  }, [setRoute, desk]);
}
