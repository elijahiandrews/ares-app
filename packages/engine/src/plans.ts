// Pricing ladder approved Dec 3. Stripe prices are created later; these lookup keys are the contract.
// Founder is not its own plan: founder_monthly is Desk, monthly only, while the subscription stays active.
// Dec 6 (Elijah): no free plan and no Home or Custom on the page. Desk and Desk Pro start with a 7-day free trial (Dec 14; 30 days Dec 7-14, 7 before)
// trial (card at checkout). Explore remains only as the no-subscription state: nothing included.

export type Plan = "explore" | "home" | "starter" | "desk" | "desk_pro" | "custom";

export type Entitlements = {
  plan: Plan;
  /** null = no daily cap */
  analysesPerDay: number | null;
  /** null = no cap */
  savedDeals: number | null;
  /** null = every ZIP in the account. 0 = no scan. */
  zipScans: number | null;
  /** The eight-agent desk. Home (shown as "Homebuyer", $50 a month; Elijah, Dec 22) runs only the scout, the morning brief, and closing checklists, with 7 analyses a day and 3 ZIPs. */
  agents: boolean;
  scout: boolean;
  morningBrief: boolean;
  closingChecklists: boolean;
  /** Investor max-offer tools. Off for Explore and Home. */
  maoTools: boolean;
  homebuyerOnly: boolean;
  priority: boolean;
  csvExport: boolean;
  seats: number;
  /** Shown on the Jan 1 pricing page. Starter and Desk Pro wait. */
  visible: boolean;
};

export const ENTITLEMENTS: Record<Plan, Entitlements> = {
  explore: { plan: "explore", analysesPerDay: 0, savedDeals: 0, zipScans: 0, agents: false, scout: false, morningBrief: false, closingChecklists: false, maoTools: false, homebuyerOnly: false, priority: false, csvExport: false, seats: 1, visible: false },
  home: { plan: "home", analysesPerDay: 7, savedDeals: null, zipScans: 3, agents: false, scout: true, morningBrief: true, closingChecklists: true, maoTools: false, homebuyerOnly: true, priority: false, csvExport: false, seats: 1, visible: false },
  starter: { plan: "starter", analysesPerDay: 50, savedDeals: 25, zipScans: 5, agents: true, scout: true, morningBrief: true, closingChecklists: true, maoTools: true, homebuyerOnly: false, priority: false, csvExport: false, seats: 1, visible: false },
  desk: { plan: "desk", analysesPerDay: null, savedDeals: null, zipScans: null, agents: true, scout: true, morningBrief: true, closingChecklists: true, maoTools: true, homebuyerOnly: false, priority: false, csvExport: false, seats: 1, visible: true },
  desk_pro: { plan: "desk_pro", analysesPerDay: null, savedDeals: null, zipScans: null, agents: true, scout: true, morningBrief: true, closingChecklists: true, maoTools: true, homebuyerOnly: false, priority: true, csvExport: true, seats: 5, visible: true },
  custom: { plan: "custom", analysesPerDay: null, savedDeals: null, zipScans: null, agents: true, scout: true, morningBrief: true, closingChecklists: true, maoTools: true, homebuyerOnly: false, priority: true, csvExport: true, seats: 10, visible: false },
};

/** Self-serve lookup keys. custom_annual is sales-led. starter and desk_pro exist so billing can map them when those prices are created. */
export const PLAN_LOOKUP_KEYS = {
  home: "home_monthly",
  starter: "starter_monthly",
  desk: "standard_monthly",
  founder: "founder_monthly",
  desk_pro: "desk_pro_monthly",
  custom: "custom_annual",
} as const;

export function planFromLookupKey(key: string | null | undefined): Plan | null {
  switch (key) {
    case "founder_monthly":
    case "standard_monthly":
      return "desk";
    case "home_monthly":
      return "home";
    case "starter_monthly":
      return "starter";
    case "desk_pro_monthly":
      return "desk_pro";
    case "custom_annual":
      return "custom";
    default:
      return null;
  }
}

export function isFounderLookup(key: string | null | undefined): boolean {
  return key === "founder_monthly";
}

/** off: ignore plans. shadow: log what would be blocked and allow it. enforce: block. */
export type PlansMode = "off" | "shadow" | "enforce";

export function plansMode(value: string | null | undefined): PlansMode {
  if (value === "true" || value === "enforce") return "enforce";
  if (value === "shadow") return "shadow";
  return "off";
}

/** Comped accounts keep the full desk. A paid plan with no live subscription falls back to Explore. Custom is sales-led and does not require a card. */
export function effectivePlan(input: { plan: Plan; comped?: boolean; subscribed?: boolean }): Plan {
  if (input.comped) return "desk";
  if (input.plan === "explore" || input.plan === "custom") return input.plan;
  if (!input.subscribed) return "explore";
  return input.plan;
}

/** Plans that start with the free trial. Homebuyer has none: it is charged at checkout (Elijah, Dec 22: "no trial"). */
export const planHasTrial = (plan: string | null | undefined): boolean => plan !== "home";

/** What customers call each plan. */
export const PLAN_PUBLIC_NAME: Record<Plan, string> = { explore: "Explore", home: "Homebuyer", starter: "Starter", desk: "Acq.Desk", desk_pro: "Acq.Desk Pro", custom: "Custom" };

/** The plan a mode may subscribe to at checkout: homebuyers get Homebuyer and nothing else; nobody else gets it. */
export const checkoutPlanProblem = (plan: string | undefined, mode: string | null | undefined): string | null => {
  const home = mode === "homebuyer";
  if (plan === "custom" || plan === "starter") return "That plan isn't offered.";
  if (plan === "home" && !home) return "The Homebuyer plan is for accounts in Homebuyer mode. Switch on the Buy box first.";
  if (plan !== "home" && home) return "Accounts in Homebuyer mode subscribe to the Homebuyer plan. Switch to Investor or Wholesaler on the Buy box for Acq.Desk.";
  return null;
};

export type PlanAction = "analysis" | "saved_deal" | "zip_scan" | "agents" | "mao";

export function planDecision(input: {
  mode: PlansMode;
  plan: Plan;
  action: PlanAction;
  /** How many of this action have already been used today (or how many deals are saved). */
  used?: number;
}): { allow: boolean; shadow: boolean; reason: string | null } {
  const e = ENTITLEMENTS[input.plan];
  const used = input.used ?? 0;
  let reason: string | null = null;
  const none = input.plan === "explore";
  if (input.action === "agents" && !e.agents && !e.scout && !e.morningBrief && !e.closingChecklists) reason = none ? "Start your 7-day free trial to turn on the agents." : "The agents are on the Desk plans.";
  if (input.action === "mao" && !e.maoTools) reason = none ? "Start your 7-day free trial to use the offer tools." : "Offer tools are on the Desk plans.";
  if (input.action === "analysis" && e.analysesPerDay != null && used >= e.analysesPerDay) reason = none ? "Start your 7-day free trial to analyze addresses." : "You've used today's analyses on this plan.";
  if (input.action === "saved_deal" && e.savedDeals != null && used >= e.savedDeals) reason = none ? "Start your 7-day free trial to save deals." : "You've saved the deals included in this plan.";
  if (input.action === "zip_scan" && e.zipScans != null && used >= e.zipScans) reason = "Today's ZIP scans on this plan are used.";
  if (!reason || input.mode === "off") return { allow: true, shadow: false, reason };
  if (input.mode === "shadow") return { allow: true, shadow: true, reason };
  return { allow: false, shadow: false, reason };
}

/** The page (Dec 6): Desk and Desk Pro, each with a 7-day free trial, then payment (Elijah, Dec 14). Starter stays hidden until showLater is on. */
export function plansOnPage(showLater: boolean): Plan[] {
  return showLater ? ["starter", "desk", "desk_pro"] : ["desk", "desk_pro"];
}

/** Every paid plan starts with this many free days. A card is taken at checkout; one trial per account. */
export const TRIAL_DAYS = 7;
