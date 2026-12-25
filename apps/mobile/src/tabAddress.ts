import { useEffect, useRef } from "react";
import { Platform } from "react-native";
import type { Route } from "./nav";

/**
 * The Pricing tab has its own address, acqdesk.app/pricing (web only; Elijah, Dec 24). Every other tab stays at "/".
 * The server answers /pricing with the site's own page, which search engines and visitors read. This history entry is
 * marked, so when the browser loads it again (reload, Back from another page) apps/site/embed.js sends it to
 * /?tab=pricing and the visitor is back on the tab, not on the page outside the app.
 */
const WEB = Platform.OS === "web" && typeof window !== "undefined";
const ADDRESS = "/pricing";
const MARK = { acqTab: "pricing" };
const atPricing = () => /^\/pricing\/?$/.test(window.location.pathname);
const isPricing = (r: Route) => r.tab === "pricing" && !r.dealId;

// ?tab=pricing: read once, when the app loads; useTabAddress then puts /pricing in the address bar
let asked = WEB && new URLSearchParams(window.location.search).get("tab") === "pricing";
export const askedForPricing = () => asked;

/** Keeps the address bar and the open tab in step, the browser's Back and Forward included. */
export function useTabAddress(route: Route, setRoute: (r: Route) => void) {
  const current = useRef(route);
  const before = useRef<Route | null>(null); // the screen Pricing was opened from: Back returns to it
  const first = useRef(true);

  useEffect(() => {
    if (!WEB) return;
    const last = current.current;
    current.current = route;
    if (isPricing(route) && !isPricing(last)) before.current = last;
    if (isPricing(route) !== atPricing()) {
      const [mark, url] = isPricing(route) ? [MARK, ADDRESS] : [null, "/"];
      if (first.current) window.history.replaceState(mark, "", url);
      else window.history.pushState(mark, "", url);
    }
    first.current = false;
    asked = false;
  }, [route]);

  useEffect(() => {
    if (!WEB) return;
    const onPop = () => {
      if (atPricing() === isPricing(current.current)) return;
      setRoute(atPricing() ? { tab: "pricing" } : (before.current ?? { tab: "site" }));
    };
    window.addEventListener("popstate", onPop);
    return () => {
      window.removeEventListener("popstate", onPop);
      // leaving the desk (Log in, another version): the next screen isn't Pricing
      if (atPricing()) window.history.replaceState(null, "", "/");
    };
  }, [setRoute]);
}
