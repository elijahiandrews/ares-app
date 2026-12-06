// Pricing ladder approved Dec 3. Stripe prices are created later; these lookup keys are the contract.
// Founder is not its own plan: founder_monthly is Desk, monthly only, while the subscription stays active.
// Dec 6 (Elijah): no Home on the page. Desk and Desk Pro start with a 7-day free trial (card at checkout).
// Dec 6, 2:05 AM (Elijah): "Explore free stays permanently": 3 analyses a day, 3 saved deals, no agents, no card.

export type Plan = "explore" | "home" | "starter" | "desk" | "desk_pro" | "custom";

export type Entitlements = {
  plan: Plan;
  /** null = no daily cap */
  analysesPerDay: number | null;
  /** null = no cap */
  savedDeals: number | null;
  /** null = every ZIP in the account. 0 = no scan. */
  zipScans: number | null;
  /** The eight-agent desk. Home runs only the scout, the morning brief, and closing checklists. */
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
  explore: { plan: "explore", analysesPerDay: 3, savedDeals: 3, zipScans: 0, agents: false, scout: false, morningBrief: false, closingChecklists: false, maoTools: false, homebuyerOnly: false, priority: false, csvExport: false, seats: 1, visible: true },
  home: { plan: "home", analysesPerDay: 25, savedDeals: null, zipScans: 2, agents: false, scout: true, morningBrief: true, closingChecklists: true, maoTools: false, homebuyerOnly: true, priority: false, csvExport: false, seats: 1, visible: false },
  starter: { plan: "starter", analysesPerDay: 50, savedDeals: 25, zipScans: 5, agents: true, scout: true, morningBrief: true, closingChecklists: true, maoTools: true, homebuyerOnly: false, priority: false, csvExport: false, seats: 1, visible: false },
  desk: { plan: "desk", analysesPerDay: null, savedDeals: null, zipScans: null, agents: true, scout: true, morningBrief: true, closingChecklists: true, maoTools: true, homebuyerOnly: false, priority: false, csvExport: false, seats: 1, visible: true },
  desk_pro: { plan: "desk_pro", analysesPerDay: null, savedDeals: null, zipScans: null, agents: true, scout: true, morningBrief: true, closingChecklists: true, maoTools: true, homebuyerOnly: false, priority: true, csvExport: true, seats: 3, visible: true },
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
  if (input.action === "analysis" && e.analysesPerDay != null && used >= e.analysesPerDay) reason = none ? "You've used today's 3 free analyses. Start your 7-day free trial for unlimited." : "You've used today's analyses on this plan.";
  if (input.action === "saved_deal" && e.savedDeals != null && used >= e.savedDeals) reason = none ? "Explore saves 3 deals. Start your 7-day free trial to save more." : "You've saved the deals included in this plan.";
  if (input.action === "zip_scan" && e.zipScans != null && used >= e.zipScans) reason = "Today's ZIP scans on this plan are used.";
  if (!reason || input.mode === "off") return { allow: true, shadow: false, reason };
  if (input.mode === "shadow") return { allow: true, shadow: true, reason };
  return { allow: false, shadow: false, reason };
}

/** The page (Dec 6): Explore free, then Desk and Desk Pro, each with a 7-day free trial. Starter stays hidden until showLater is on. */
export function plansOnPage(showLater: boolean): Plan[] {
  return showLater ? ["explore", "starter", "desk", "desk_pro"] : ["explore", "desk", "desk_pro"];
}

/** Every paid plan starts with this many free days. A card is taken at checkout; one trial per account. */
export const TRIAL_DAYS = 7;
