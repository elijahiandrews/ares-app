import { createContext, useContext } from "react";
import type { Profile } from "./supabase";
import type { PlanNotice } from "@ares/engine/src/setup";
import type { Outcome } from "./compose";
import type { ComposeRequest } from "./screens/Composer";
import type { AppVersion } from "@ares/engine/src/appMode";

export type Tab = "site" | "pricing" | "learn" | "home" | "leads" | "search" | "deals" | "messages" | "buyers" | "buybox" | "billing" | "rentals" | "brain" | "bulk" | "first" | "me";

export interface Route {
  tab: Tab;
  /** open one deal on top of the Deals tab */
  dealId?: string;
  /** prefill (and run) a search */
  address?: string;
  /** the county record behind that address, when it was picked from the list */
  ref?: string;
  /** Messages: open this text blast (wholesaler mode) */
  blastId?: string;
  /** Messages: open on Calls, where the AcqDesk number is */
  calls?: boolean;
  /** Contacts: show the people matching this name */
  find?: string;
  /** Home, Pricing and Learn tabs: the site page to show ("/blog/…"), and the section to open on ("waitlist") */
  path?: string;
  hash?: string;
}

/** The tabs that show a page of the website inside the app (web only), and the page each one opens on. */
export const SITE_PAGE = { site: "/home", pricing: "/pricing", learn: "/learn" } as const;
export type SiteTab = keyof typeof SITE_PAGE;
export const isSiteTab = (t: Tab): t is SiteTab => t in SITE_PAGE;

export interface Nav {
  route: Route;
  go: (r: Route) => void;
  profile: Profile;
  setProfile: (p: Profile) => void;
  /** bump to make lists reload after a change elsewhere */
  version: number;
  touch: () => void;
  wide: boolean;
  /** set while the owner's agents don't run (no plan, or paused): screens say off instead of live */
  agentsOff: PlanNotice | null;
  /** the sample desk a signed-out visitor sees on the web: made-up data, nothing saves */
  sample: boolean;
  /** leave the sample desk for the sign-in screen */
  signIn: () => void;
  /** which version of the app this is (Homebuyer, Investor, Wholesaler) and what it shows: engine appMode.ts */
  app: AppVersion;
  /** the sample desk: show another version (an account switches with switchAccount, screens/VersionSwitch.tsx) */
  switchVersion: (m: AppVersion["mode"]) => void;
  /** a short message at the bottom of the screen */
  toast: (msg: string) => void;
  /** review/edit a message, then send it from this phone or hand it to the linked phone */
  compose: (r: ComposeRequest) => Promise<Outcome>;
}

export const NavContext = createContext<Nav | null>(null);
export function useNav(): Nav {
  const n = useContext(NavContext);
  if (!n) throw new Error("useNav outside the app shell");
  return n;
}
