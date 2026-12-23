import { createElement, useEffect, useRef } from "react";
import { View } from "react-native";
import { C, useTheme } from "../theme";
import { isSiteTab, SITE_PAGE, useNav, type SiteTab, type Tab } from "../nav";

const TITLE: Record<SiteTab, string> = { site: "Acq.Desk homepage", pricing: "Acq.Desk pricing", learn: "Learn with Acq.Desk" };
// the app's own screens a page may open ("Open Buy box" on Learn, "See your plan" on Pricing)
const SCREENS: readonly Tab[] = ["home", "deals", "leads", "messages", "buyers", "buybox", "billing"];

/**
 * HOME, PRICING and LEARN tabs (Dec 22, 2026: the app and the site share acqdesk.app). Each is its own page of the
 * site, so search engines still read it as plain HTML; here it fills the tab in a frame, without its own nav bar.
 * The page tells the app when a link belongs to another tab (apps/site/embed.js), so nobody leaves the app.
 */
export default function SiteFrame({ tab, path, hash }: { tab: SiteTab; path?: string; hash?: string }) {
  const nav = useNav();
  const theme = useTheme();
  const frame = useRef<HTMLIFrameElement | null>(null);
  // only a page of this site: "/blog/…", never another address
  const page = path && /^\/[a-z]/i.test(path) ? path : SITE_PAGE[tab];

  useEffect(() => {
    const onMessage = (e: MessageEvent) => {
      if (e.origin !== window.location.origin || e.source !== frame.current?.contentWindow || e.data?.acq !== "open") return;
      const to = e.data.tab as Tab;
      if (isSiteTab(to)) nav.go({ tab: to, path: typeof e.data.path === "string" ? e.data.path : undefined, hash: typeof e.data.hash === "string" && e.data.hash ? e.data.hash : undefined });
      // the sample desk has no plan behind it
      else if (SCREENS.includes(to) && !(to === "billing" && nav.sample)) nav.go({ tab: to });
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [nav]);

  // the light/dark button changes the page in the frame too
  const paint = () => {
    frame.current?.contentDocument?.documentElement.classList.toggle("dark", theme === "dark");
  };
  useEffect(paint, [theme]);

  return (
    <View style={{ flex: 1, backgroundColor: C.bg }}>
      {createElement("iframe", {
        ref: frame,
        onLoad: paint,
        src: `${page}${page.includes("?") ? "&" : "?"}embed=1${tab === "pricing" ? `&v=${nav.app.plans}` : ""}${hash ? `#${encodeURIComponent(hash)}` : ""}`,
        title: TITLE[tab],
        style: { flex: 1, width: "100%", height: "100%", border: 0, display: "block" },
      })}
    </View>
  );
}
