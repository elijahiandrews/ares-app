// Setup (Elijah, Dec 22: make the journey simpler; same day: "there needs to be more ... what about the buybox?"):
// where do you buy, investor or wholesaler, then the buy box on one screen, already filled in with standard numbers.
// Setup then ends on a real deal where the market allows it, and says plainly what works there where it doesn't.
import { boxFromProfile } from "./agents";
import { coverageFor, stateForZip } from "./coverage";
import { autoMarketFor, isDetroit, searchOnlyFor, valuesOnTheirOwn } from "./autoValues";
import { LIVE_MARKETS } from "./markets";
import { maxOffer } from "./offer";

export type SetupMode = "investor" | "wholesaler" | "homebuyer";

/** The ZIP codes in what someone typed, in order, each once. */
export const parseZips = (text: string): string[] => [...new Set((text ?? "").split(/[^\d]+/).filter((z) => /^\d{5}$/.test(z)))];

/** The standard starting numbers. The same ones setup used to pre-fill on five separate screens. */
export const SETUP_DEFAULTS = { percentOfArv: 0.7, assignmentFee: 10000, rehabLight: 25, rehabMedium: 40, rehabHeavy: 60 } as const;

/** The buy box as typed on setup's last step. Blank means no limit for prices and sizes, the standard number otherwise. */
export interface BoxAnswers {
  priceMax: string;
  sqftMin: string;
  sqftMax: string;
  percent: string;
  fee: string;
  gut: string;
  /** Homebuyers: the most they can spend. Blank means no limit. */
  budget?: string;
}
export const boxStart = (): BoxAnswers => ({
  priceMax: "",
  sqftMin: "",
  sqftMax: "",
  percent: String(Math.round(SETUP_DEFAULTS.percentOfArv * 100)),
  fee: String(SETUP_DEFAULTS.assignmentFee),
  gut: String(SETUP_DEFAULTS.rehabHeavy),
  budget: "",
});

const whole = (s: string) => {
  const d = (s ?? "").replace(/\..*$/, "").replace(/\D/g, "");
  return d ? Number(d) : null;
};

/** What's wrong with the buy box as typed, in one plain line, or null. */
export function boxProblem(a: BoxAnswers): string | null {
  const [pct, gut, lo, hi, max] = [whole(a.percent), whole(a.gut), whole(a.sqftMin), whole(a.sqftMax), whole(a.priceMax)];
  if (pct != null && (pct < 1 || pct > 100)) return "The percent has to be between 1 and 100.";
  if (gut != null && (gut < 1 || gut > 500)) return "Repairs have to be between $1 and $500 per sq ft.";
  if (max === 0) return "Enter a highest price above $0, or leave it blank for no limit.";
  if (whole(a.budget ?? "") === 0) return "Enter a budget above $0, or leave it blank for no limit.";
  if (lo != null && hi != null && lo > hi) return "The smallest house is bigger than the largest one.";
  return null;
}

/** The profile setup saves. The state comes from the first ZIP; nothing about a market is assumed. */
export function setupProfile(zips: string[], mode: SetupMode, a: BoxAnswers = boxStart()) {
  const heavy = whole(a.gut) ?? SETUP_DEFAULTS.rehabHeavy;
  return {
    markets: zips,
    mode,
    strategy: mode === "wholesaler" ? ("wholesale" as const) : ("flip" as const),
    min_fee: mode === "wholesaler" ? (whole(a.fee) ?? SETUP_DEFAULTS.assignmentFee) : 0,
    buyer_percent_of_arv: (whole(a.percent) ?? SETUP_DEFAULTS.percentOfArv * 100) / 100,
    // a lighter job never costs more than the full gut they told us
    rehab_light: Math.min(SETUP_DEFAULTS.rehabLight, heavy),
    rehab_medium: Math.min(SETUP_DEFAULTS.rehabMedium, heavy),
    rehab_heavy: heavy,
    price_min: null,
    // a homebuyer's ceiling is their budget, kept in its own column; the investor price limit doesn't apply
    price_max: mode === "homebuyer" ? null : whole(a.priceMax),
    ...(mode === "homebuyer" ? { max_budget: whole(a.budget ?? "") } : {}),
    sqft_min: whole(a.sqftMin),
    sqft_max: whole(a.sqftMax),
    home_state: zips.length ? stateForZip(zips[0]) : null,
  };
}

/** What these numbers do to one made-up house, with the same math as every max offer. */
export function boxExample(mode: SetupMode, a: BoxAnswers): string {
  const [arv, sqft] = [200000, 1200];
  if (mode === "homebuyer") return homeExample(a);
  const box = boxFromProfile(setupProfile([], mode, a), "heavy");
  const o = maxOffer(arv, sqft * box.rehabPerSqft!, box);
  const $ = (n: number) => `$${n.toLocaleString("en-US")}`;
  return (
    `Example: a ${sqft.toLocaleString("en-US")} sq ft house worth ${$(arv)} fixed up. ${Math.round(box.buyerPercentOfArv * 100)}% is ${$(o.buyerMaxPrice)}, minus ${$(o.rehab)} repairs` +
    (o.fee ? `, minus your ${$(o.fee)} fee` : "") +
    (o.maxOffer > 0 ? `: offer up to ${$(o.maxOffer)}.` : ": nothing left to offer, so your agents would skip it.")
  );
}

/** The homebuyer version of the example: the same made-up house in each condition, with the engine's own math. */
export function homeExample(a: BoxAnswers): string {
  const [arv, sqft] = [200000, 1200];
  const $ = (n: number) => `$${n.toLocaleString("en-US")}`;
  const at = (level: "light" | "medium" | "heavy") => {
    const box = boxFromProfile(setupProfile([], "homebuyer", a), level);
    return maxOffer(arv, sqft * box.rehabPerSqft!, box).maxOffer;
  };
  const budget = whole(a.budget ?? "");
  return (
    `Example: a ${sqft.toLocaleString("en-US")} sq ft house where fixed-up homes sell for ${$(arv)}. Move-in ready: offer up to ${$(at("light"))}. ` +
    `Needs work: up to ${$(at("medium"))}. Full gut: up to ${$(at("heavy"))}.` +
    (budget ? ` Never above your ${$(budget)} budget.` : "")
  );
}

/** Where setup hands off. Homebuyers start on one address (most are looking at a house already); everyone else on the agents' first run. */
export const setupLanding = (mode: string | null | undefined): "analyze" | "first" => (mode === "homebuyer" ? "analyze" : "first");

export interface SetupItem {
  key: "caller" | "title" | "buyer" | "number";
  title: string;
  why: string;
}
/** What's still missing for a desk to work start to finish. Empty when it's all there. Never holds anything up. */
export function setupLeft(p: { mode: string | null | undefined; full_name?: string | null; phone?: string | null; title_company?: string | null }, buyers: number | null, hasNumber: boolean | null = null): SetupItem[] {
  return [
    ...(p.full_name && p.phone ? [] : [{ key: "caller" as const, title: "Add your name and phone", why: "They go in your call scripts, and your phone is the one that rings when you call an owner." }]),
    // null: not known, or there is no plan to get one with
    ...(hasNumber === false ? [{ key: "number" as const, title: "Add your AcqDesk number", why: "Your own local number for calls. It comes with your plan: pick an area code and tap once." }] : []),
    ...(p.mode === "wholesaler" && buyers === 0 ? [{ key: "buyer" as const, title: "Add your first cash buyer", why: "So there's someone to send a deal to once it's under contract." }] : []),
    ...(p.title_company ? [] : [{ key: "title" as const, title: p.mode === "homebuyer" ? "Add your title company or attorney" : "Add your title company", why: "Your closing checklist names them, so you know who gets the contract." }]),
  ];
}

/**
 * What the app does in a ZIP today. auto: the agents find, value and price houses on their own. check: owners are
 * found and an address can be valued on request. leads: owners only, where county records are loaded.
 */
export type ZipLevel = "auto" | "check" | "leads";
export function zipLevel(zip: string): ZipLevel {
  const c = coverageFor(zip);
  if (valuesOnTheirOwn(zip)) return "auto";
  return searchOnlyFor(zip) || (c.market && c.market.id in LIVE_MARKETS) ? "check" : "leads";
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
  const [auto, looked, leads] = [at("auto"), at("check"), at("leads")];
  const [check, typed] = [looked.filter((z) => !searchOnlyFor(z)), looked.filter((z) => searchOnlyFor(z))];
  // New Jersey publishes no house sizes, only one on each recent sale
  const [nj, all] = [auto.filter((z) => autoMarketFor(z)?.size.from === "own-sale"), auto.filter((z) => autoMarketFor(z)?.size.from !== "own-sale")];
  return [
    ...(all.length ? [`${list(all)}: your agents find owners, value the houses and work out your max offer.`] : []),
    ...(nj.length ? [`${list(nj)}: your agents find owners, and value the houses that sold in the last two years. The state publishes no size for the rest.`] : []),
    ...(check.length ? [`${list(check)}: your agents look for owners. You pick a house, and AcqDesk values it.`] : []),
    ...(typed.length ? [`${list(typed)}: owner lists aren't loaded here yet. You pick a house, and AcqDesk values it.`] : []),
    ...(leads.length ? [`${list(leads)}: your agents look for owners where county records are loaded. AcqDesk can't value houses here yet.`] : []),
  ];
}

/** An address the Analyze search can place: outside Detroit it needs its ZIP, or the search looks in Detroit. */
export function searchAddress(address: string, zip: string | null | undefined): string {
  if (!zip || isDetroit(zip) || address.includes(zip)) return address;
  return `${address}, ${zip}`;
}

export interface FirstDealInput {
  zips: string[];
  /** The best open deal the agents have added, if any. */
  dealId: string | null;
  /** Leads found so far, and the best one. */
  leads: number;
  topLead: { address: string; zip: string | null } | null;
  /** Houses valued so far, and how many of them fit the buy box. */
  priced?: number;
  fits?: number;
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
  | { kind: "nofit"; title: string; body: string }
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
      body: "Start with the strongest one. AcqDesk values it from county sales and works out your max offer.",
    };
  if (bestLevel(p.zips) === "auto" && (p.priced ?? 0) > 0 && p.fits === 0)
    return {
      kind: "nofit",
      title: "Nothing fits your buy box yet",
      body: `Your agents valued ${p.priced === 1 ? "1 house and it doesn't" : `${p.priced!.toLocaleString("en-US")} houses and none of them`} fit. They keep going every day. A higher price, a wider size range or another ZIP gives them more to bring you.`,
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
      body: "You can see who owns each house and why they might sell. AcqDesk can't value houses here yet, so use your own numbers before you offer.",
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
  /** The account's mode: a homebuyer is told about the Homebuyer plan, not the agents. */
  mode?: string | null;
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
      : p.mode === "homebuyer"
        ? { kind: "off", title: "Your plan isn't on yet", body: "Homes and Scout turn on when your 7-day free trial starts.", button: "START FREE TRIAL" }
        : { kind: "off", title: "Your agents are off", body: "They start when your 7-day free trial does.", button: "START FREE TRIAL" };
  }
  if (p.agentsOn !== true || p.subscribed || p.comped || !p.enforceAt) return null;
  const at = new Date(p.enforceAt);
  if (!(at.getTime() > now.getTime())) return null;
  const day = at.toLocaleDateString("en-US", { timeZone: "America/Chicago", month: "long", day: "numeric" });
  if (p.mode === "homebuyer") return { kind: "soon", title: `Free until ${day}`, body: `Everything works free until ${day}. After that, the Starter plan keeps it on, starting with a 7-day free trial.`, button: "SEE THE PLAN" };
  return { kind: "soon", title: `Free until ${day}`, body: `Your agents work free until ${day}. After that, a plan keeps them on, starting with a 7-day free trial.`, button: "SEE PLANS" };
}
