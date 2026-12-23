// The three versions of the app (Elijah, Dec 23: "letting users choose what app they want to see when they first open
// the acqdesk.app link … Once they choose they should only see that version of the app"). One app, one release: this
// file is the only place that says what each version shows. To move a feature between versions, change its line here.
// Import it as @ares/engine/src/appMode, not through the engine index, so function bundles don't change.

export type AppMode = "homebuyer" | "investor" | "wholesaler";

/** A tab of the app, by its route key. */
export type AppTab = "site" | "home" | "search" | "deals" | "leads" | "messages" | "buyers" | "buybox" | "bulk" | "rentals" | "pricing" | "learn";

export interface AppVersion {
  mode: AppMode;
  /** What the version is called: on the choice screen, in the sample desk's banner and in Settings. */
  name: string;
  /** Who it's for, in one line. */
  who: string;
  /** What you get, on the choice screen. Only what is live in this version. */
  points: readonly string[];
  /** The screen it opens on. */
  start: "home" | "search";
  /** Opening or reloading acqdesk.app lands here: the homepage tab, or the version's own first screen. */
  reload: "site" | "search";
  /** The tabs, in order, with their names in this version. A tab that isn't listed isn't in this version. */
  tabs: readonly (readonly [AppTab, string])[];
  /** The same for the phone's bottom bar. */
  phoneTabs: readonly (readonly [AppTab, string])[];
  /** The agents this version shows, by key ("analyst" is stored as "pricer"). Null: all eight. */
  agents: readonly string[] | null;
  /** The command center visual, the deal funnel, the agents button and Talk to your agents. */
  commandCenter: boolean;
  /** Selling tools and team features in Settings: Bulk analyze, My rentals, texting, Gmail for buyer intros, team, CSV export; and the share card on a deal. */
  tools: { bulk: boolean; rentals: boolean; messages: boolean; gmail: boolean; team: boolean; csv: boolean; share: boolean };
  /** The plan on /pricing this version is shown. */
  plans: "homebuyer" | "desk";
}

const DESK_TABS: AppVersion["tabs"] = [
  ["site", "Home"],
  ["home", "Command"],
  ["deals", "Deals"],
  ["leads", "Leads"],
  ["messages", "Messages"],
  ["buyers", "Contacts"],
  ["buybox", "Buy box"],
  ["bulk", "Bulk analyze"],
  ["rentals", "My rentals"],
  ["pricing", "Pricing"],
  ["learn", "Learn"],
];
const DESK_PHONE: AppVersion["phoneTabs"] = [
  ["home", "Command"],
  ["deals", "Deals"],
  ["leads", "Leads"],
  ["messages", "Messages"],
  ["buyers", "Contacts"],
  ["buybox", "Buy box"],
];
const named = (tabs: AppVersion["tabs"], names: Partial<Record<AppTab, string>>, without: readonly AppTab[] = []) =>
  tabs.filter(([k]) => !without.includes(k)).map(([k, label]) => [k, names[k] ?? label] as const);

export const VERSIONS: Record<AppMode, AppVersion> = {
  homebuyer: {
    mode: "homebuyer",
    name: "Homebuyer",
    who: "I'm buying a home to live in.",
    points: ["See what a home is really worth", "See what the neighbors paid", "Know what to offer, inside your budget"],
    start: "search",
    // the same homepage as the other two (Elijah, Dec 23: "use the same homepage"); Learn stays out, its guides are for investors and wholesalers
    reload: "site",
    tabs: [
      ["site", "Home"],
      ["search", "Check a home"],
      ["deals", "My homes"],
      ["home", "Today"],
      ["leads", "Find homes"],
      ["buyers", "Contacts"],
      ["buybox", "Budget"],
      ["pricing", "Pricing"],
    ],
    phoneTabs: [
      ["search", "Check"],
      ["deals", "My homes"],
      ["home", "Today"],
      ["leads", "Find"],
      ["buyers", "Contacts"],
      ["buybox", "Budget"],
    ],
    // the Homebuyer plan: address checks, Scout, the morning brief and closing checklists
    agents: ["scout", "analyst", "logger", "closer"],
    commandCenter: false,
    tools: { bulk: false, rentals: false, messages: false, gmail: false, team: false, csv: false, share: false },
    plans: "homebuyer",
  },
  investor: {
    mode: "investor",
    name: "Investor",
    who: "I buy houses to flip or rent.",
    points: ["Off-market owners in your ZIP codes", "Your max offer on every house", "Eight agents, from lead to closing"],
    start: "home",
    reload: "site",
    tabs: DESK_TABS,
    phoneTabs: DESK_PHONE,
    agents: null,
    commandCenter: true,
    // buyer intros are a wholesaler's tool, so the Gmail that sends them is too
    tools: { bulk: true, rentals: true, messages: true, gmail: false, team: true, csv: true, share: true },
    plans: "desk",
  },
  wholesaler: {
    mode: "wholesaler",
    name: "Wholesaler",
    who: "I assign contracts to cash buyers.",
    points: ["Off-market owners in your ZIP codes", "Your assignment fee in every offer", "Your cash buyers, matched to each deal"],
    start: "home",
    reload: "site",
    tabs: named(DESK_TABS, { buyers: "Buyers" }, ["rentals"]),
    phoneTabs: named(DESK_PHONE, { buyers: "Buyers" }),
    agents: null,
    commandCenter: true,
    tools: { bulk: true, rentals: false, messages: true, gmail: true, team: true, csv: true, share: true },
    plans: "desk",
  },
};

/** The order on the choice screen. */
export const VERSION_ORDER: readonly AppMode[] = ["homebuyer", "investor", "wholesaler"];

/** A saved or typed choice, or null when it isn't one of the three. */
export const readMode = (v: unknown): AppMode | null => (typeof v === "string" && Object.prototype.hasOwnProperty.call(VERSIONS, v) ? (v as AppMode) : null);

/** The version an account or visitor sees. An account with no mode is an investor's, as everywhere else. */
export const versionOf = (mode: string | null | undefined): AppVersion => VERSIONS[readMode(mode) ?? "investor"];

/** Whether an agent's work shows in this version. */
export const showsAgent = (v: AppVersion, agent: string | null | undefined): boolean => {
  if (!v.agents) return true;
  return v.agents.includes(agent === "pricer" ? "analyst" : agent ?? "");
};

/** Agent notes are written once for every mode; a homebuyer reads them in their own words. */
export function inWords(v: AppVersion, text: string): string {
  if (v.mode !== "homebuyer") return text;
  return text
    .replace(/\byour buy box\b/gi, "your budget")
    .replace(/\byour pipeline\b/gi, "your homes")
    .replace(/\bmax offer\b/gi, "offer up to")
    .replace(/\b(\d[\d,]*) new leads\b/gi, "$1 new homes")
    .replace(/\b1 new lead\b/gi, "1 new home")
    .replace(/\b(\d+) deals\b/gi, "$1 homes");
}

/**
 * What to save when an account switches version in Settings. The buy box they had is kept; only what the new version's
 * max offer max offer needs is filled in. Open deals are worked out again except approved ones (repriceSaved.ts), and the plan doesn't change.
 */
export function switchPatch(p: { strategy?: string | null; min_fee?: number | null }, mode: AppMode): { mode: AppMode; strategy?: string; min_fee: number } {
  if (mode === "wholesaler") return { mode, strategy: "wholesale", min_fee: Number(p.min_fee) > 0 ? Number(p.min_fee) : 10000 };
  // investors have no profit target and homebuyers no fee, so nothing comes off for one
  return { mode, ...(p.strategy === "wholesale" ? { strategy: "flip" } : {}), min_fee: 0 };
}
