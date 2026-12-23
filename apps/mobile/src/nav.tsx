import { createContext, useContext } from "react";
import type { Profile } from "./supabase";
import type { PlanNotice } from "@ares/engine/src/setup";
import type { Outcome } from "./compose";
import type { ComposeRequest } from "./screens/Composer";

export type Tab = "site" | "home" | "leads" | "search" | "deals" | "messages" | "buyers" | "buybox" | "billing" | "rentals" | "brain" | "bulk" | "first" | "me";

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
  /** Contacts: show the people matching this name */
  find?: string;
  /** Home tab: the section of the homepage to open on ("waitlist") */
  hash?: string;
}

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
