// The two-question setup (Elijah, Dec 22: make the journey simpler): where do you buy, and are you an investor or a
// wholesaler. Everything else starts on standard numbers the user can change later. Setup then ends on a real deal
// where the market allows it, and says plainly what works there where it doesn't.
import { coverageFor, stateForZip } from "./coverage";
import { LIVE_MARKETS } from "./markets";

export type SetupMode = "investor" | "wholesaler";

/** The ZIP codes in what someone typed, in order, each once. */
export const parseZips = (text: string): string[] => [...new Set((text ?? "").split(/[^\d]+/).filter((z) => /^\d{5}$/.test(z)))];

/** The standard starting numbers. The same ones setup used to pre-fill on five separate screens. */
export const SETUP_DEFAULTS = { percentOfArv: 0.7, assignmentFee: 10000, rehabLight: 25, rehabMedium: 40, rehabHeavy: 60 } as const;

/** The profile two answers make. The state comes from the first ZIP; nothing about a market is assumed. */
export function setupProfile(zips: string[], mode: SetupMode) {
  return {
    markets: zips,
    mode,
    strategy: mode === "wholesaler" ? ("wholesale" as const) : ("flip" as const),
    min_fee: mode === "wholesaler" ? SETUP_DEFAULTS.assignmentFee : 0,
    buyer_percent_of_arv: SETUP_DEFAULTS.percentOfArv,
    rehab_light: SETUP_DEFAULTS.rehabLight,
    rehab_medium: SETUP_DEFAULTS.rehabMedium,
    rehab_heavy: SETUP_DEFAULTS.rehabHeavy,
    price_min: null,
    price_max: null,
    home_state: zips.length ? stateForZip(zips[0]) : null,
  };
}

/**
 * What the app does in a ZIP today. auto: the agents find, value and price houses on their own. check: owners are
 * found and an address can be valued on request. leads: owners only, where county records are loaded.
 */
export type ZipLevel = "auto" | "check" | "leads";
export function zipLevel(zip: string): ZipLevel {
  const c = coverageFor(zip);
  if (c.valuesHouses) return "auto";
  return c.market && c.market.id in LIVE_MARKETS ? "check" : "leads";
}

/** The best level across a buy box, or null with no ZIPs. */
export function bestLevel(zips: string[]): ZipLevel | null {
  const levels = zips.map(zipLevel);
  return levels.includes("auto") ? "auto" : levels.includes("check") ? "check" : levels.length ? "leads" : null;
}

const list = (zips: string[]) => (zips.length <= 3 ? zips.join(", ") : `${zips.length} of your ZIPs`);

/** One plain line per level, for the ZIPs typed so far: what to expect there, said before they finish. */
export function coverageLines(zips: string[]): string[] {
  const at = (l: ZipLevel) => zips.filter((z) => zipLevel(z) === l);
  const [auto, check, leads] = [at("auto"), at("check"), at("leads")];
  return [
    ...(auto.length ? [`${list(auto)}: your agents find owners, value the houses and work out your max offer.`] : []),
    ...(check.length ? [`${list(check)}: your agents look for owners. You pick a house, and Acq.Desk values it.`] : []),
    ...(leads.length ? [`${list(leads)}: your agents look for owners where county records are loaded. Acq.Desk can't value houses here yet.`] : []),
  ];
}

/** An address the Analyze search can place: outside Detroit it needs its ZIP, or the search looks in Detroit. */
export function searchAddress(address: string, zip: string | null | undefined): string {
  if (!zip || zipLevel(zip) === "auto" || address.includes(zip)) return address;
  return `${address}, ${zip}`;
}

export interface FirstDealInput {
  zips: string[];
  /** The best open deal the agents have added, if any. */
  dealId: string | null;
  /** Leads found so far, and the best one. */
  leads: number;
  topLead: { address: string; zip: string | null } | null;
  /** The first run has ended (or we've waited long enough). */
  finished: boolean;
  /** The run ended because time ran out on our side, not because the agents were done. */
  timedOut?: boolean;
}

export type FirstDeal =
  | { kind: "working" }
  | { kind: "deal"; dealId: string }
  | { kind: "check"; address: string; title: string; body: string }
  | { kind: "leads"; title: string; body: string }
  | { kind: "later"; title: string; body: string };

/** Where setup ends: a real deal when there is one, otherwise the most useful true thing. Nothing is invented. */
export function firstDeal(p: FirstDealInput): FirstDeal {
  if (p.dealId) return { kind: "deal", dealId: p.dealId };
  if (!p.finished) return { kind: "working" };
  const n = p.leads.toLocaleString("en-US");
  const owners = p.leads === 1 ? "1 owner" : `${n} owners`;
  if (p.topLead?.zip && zipLevel(p.topLead.zip) === "check")
    return {
      kind: "check",
      address: searchAddress(p.topLead.address, p.topLead.zip),
      title: `Your agents found ${owners}`,
      body: "Start with the strongest one. Acq.Desk values it from county sales and works out your max offer.",
    };
  if (bestLevel(p.zips) === "auto")
    return p.leads > 0 || p.timedOut
      ? {
          kind: "later",
          title: p.leads > 0 ? `Your agents found ${owners}` : "Your agents are still working",
          body: "They're still valuing houses. The first ones that fit your buy box land in your Command center.",
        }
      : { kind: "later", title: "No owners to work yet", body: "Your agents scan your ZIPs every day. Add a nearby ZIP to your buy box to give them more to look at." };
  if (p.leads > 0)
    return {
      kind: "leads",
      title: `Your agents found ${owners}`,
      body: "You can see who owns each house and why they might sell. Acq.Desk can't value houses here yet, so use your own numbers before you offer.",
    };
  if (p.timedOut) return { kind: "later", title: "Your agents are still working", body: "They're reading county records for your ZIPs. Anything they find lands in Leads." };
  return {
    kind: "later",
    title: "No owners found in your ZIPs yet",
    body: "County records may not be loaded there yet. Your agents check again every day, and you can add other ZIPs to your buy box.",
  };
}

export interface PlanState {
  /** From the server: do this account's agents run right now? Null when unknown (nothing is claimed then). */
  agentsOn: boolean | null | undefined;
  /** When running agents starts to need a plan. */
  enforceAt: string | null | undefined;
  subscribed: boolean;
  comped: boolean;
  status: string | null;
}

export interface PlanNotice {
  /** off: agents don't run, so say so everywhere. soon: they run free until a date. */
  kind: "off" | "soon";
  title: string;
  body: string;
  button: string;
}

/** What to tell someone about their plan, or null when there's nothing to say. */
export function planNotice(p: PlanState, now = new Date()): PlanNotice | null {
  if (p.agentsOn === false) {
    if (p.status === "paused") return { kind: "off", title: "Your plan is paused", body: "Your agents are off until you resume.", button: "RESUME" };
    // someone who had a plan before may not get a second trial, so only a first-timer is told about one
    return p.status
      ? { kind: "off", title: "Your agents are off", body: "Restart your plan and they pick up where they left off.", button: "SEE PLANS" }
      : { kind: "off", title: "Your agents are off", body: "They start when your 7-day free trial does.", button: "START FREE TRIAL" };
  }
  if (p.agentsOn !== true || p.subscribed || p.comped || !p.enforceAt) return null;
  const at = new Date(p.enforceAt);
  if (!(at.getTime() > now.getTime())) return null;
  const day = at.toLocaleDateString("en-US", { timeZone: "America/Chicago", month: "long", day: "numeric" });
  return { kind: "soon", title: `Free until ${day}`, body: `Your agents work free until ${day}. After that, a plan keeps them on, starting with a 7-day free trial.`, button: "SEE PLANS" };
}
