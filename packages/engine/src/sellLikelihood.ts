/**
 * How often houses with a record like this one sold within a year (2026-12-23, Elijah: "build it tonight").
 *
 * Scout ranks leads with fixed points per signal (`SIGNAL_POINTS`). This is the measured version: for each kind of
 * owner record, how many in 100 such houses were sold in the following 12 months, counted on a county's own past
 * records (RE-Bench "sell backtest", `packages/rellm/bench/sell.ts`). It is a small logistic model: one weight per
 * fact, stored as JSON, run here in plain TypeScript. No model service and no cost per lead.
 *
 * Rules it lives under:
 * - Facts are the owner's record and the property's record only: where the tax bill is mailed, how long since the last
 *   recorded sale, whether the owner is a company, how many houses share that mailing address, the kind of building.
 *   Never who lives there, never the neighborhood, ZIP or block (fair housing; Hestia Spec §3).
 * - A line, never a filter. It doesn't touch the max offer, the verdict or approvals, and it doesn't reorder leads
 *   until an RE-Bench row shows it picks better than the points (Hestia Spec §3a).
 * - Off until a model is shipped: `SELL_MODELS` is empty, so `sellChance` answers null and nothing on screen changes.
 * - A market's model is only used in that market. No model, no line.
 *
 * Import from `@ares/engine/src/sellLikelihood`, not the engine index, so function bundles don't change.
 */
import { mailsToHouse, type MarketParcelRow } from "./marketLeads";
import { clean } from "./sources/detroitLeads";

/** The kind of building, from the county's property class. */
export type HomeKind = "house" | "small_multi" | "condo" | "other";

/** What one owner record shows on a given day. Nothing here is guessed: unknown stays null. */
export interface SellFacts {
  /** The tax bill is mailed to another state. */
  outOfState: boolean;
  /** The tax bill is mailed somewhere in state that isn't the house. Never true together with `outOfState`. */
  absentee: boolean;
  /** The name on the tax bill is a company or a trust. */
  ownerIsBusiness: boolean;
  /** How many houses in the file get their tax bill at this same address (1 = just this one). Null when unknown. */
  homesAtMailing: number | null;
  /** Whole years since the last recorded sale. Null when the county shows no sale date at all. */
  yearsHeld: number | null;
  /** True when the county's sale records go back `noSaleSince` years and show none: held at least that long. */
  noSaleOnFile?: boolean;
  kind: HomeKind;
}

export const SELL_FEATURES = [
  "out_of_state", "absentee", "owner_business", "homes_2_to_9", "homes_10_plus",
  "held_under_2", "held_2_to_5", "held_5_to_10", "held_15_to_25", "held_25_plus", "held_unknown",
  "small_multi", "condo", "other_kind",
] as const;
export type SellFeature = (typeof SELL_FEATURES)[number];

/** Plain words for each fact, for the visible line. */
export const SELL_FEATURE_WORDS: Record<SellFeature, string> = {
  out_of_state: "tax bill mailed out of state",
  absentee: "tax bill mailed to another address",
  owner_business: "owned by a company or trust",
  homes_2_to_9: "same mailing address as 2 to 9 houses",
  homes_10_plus: "same mailing address as 10 or more houses",
  held_under_2: "bought in the last 2 years",
  held_2_to_5: "held 2 to 5 years",
  held_5_to_10: "held 5 to 10 years",
  held_15_to_25: "held 15 to 25 years",
  held_25_plus: "held 25 years or more",
  held_unknown: "no sale date on file",
  small_multi: "2 to 6 units",
  condo: "condo",
  other_kind: "other residential",
};

/**
 * The model's inputs: 0 or 1 for each fact. The left-out case (a house, owner-occupied, one house at the address,
 * held 10 to 15 years) is the baseline every weight is measured against.
 */
export function sellFeatures(f: SellFacts): number[] {
  const homes = f.homesAtMailing ?? 1;
  const y = f.yearsHeld;
  const longest = f.noSaleOnFile === true;
  const x: Record<SellFeature, boolean> = {
    out_of_state: f.outOfState,
    absentee: f.absentee && !f.outOfState,
    owner_business: f.ownerIsBusiness,
    homes_2_to_9: homes >= 2 && homes <= 9,
    homes_10_plus: homes >= 10,
    held_under_2: !longest && y != null && y < 2,
    held_2_to_5: !longest && y != null && y >= 2 && y < 5,
    held_5_to_10: !longest && y != null && y >= 5 && y < 10,
    held_15_to_25: !longest && y != null && y >= 15 && y < 25,
    held_25_plus: longest || (y != null && y >= 25),
    held_unknown: !longest && y == null,
    small_multi: f.kind === "small_multi",
    condo: f.kind === "condo",
    other_kind: f.kind === "other",
  };
  return SELL_FEATURES.map((k) => (x[k] ? 1 : 0));
}

/** A trained model for one market: log-odds of a recorded sale in the next 12 months. */
export interface SellModel {
  market: string;
  /** Where the counts came from, as shown to the user. */
  source: string;
  /** The 12 months the outcomes were counted in (the model was fitted on the year before that one's records). */
  trainedOnYear: number;
  /** Houses the model was fitted on. */
  houses: number;
  /** Share of all those houses that sold in the year. */
  baseRate: number;
  intercept: number;
  weights: Record<SellFeature, number>;
}

/**
 * Shipped models, by market id. Empty on purpose: a model goes in only after RE-Bench's sell backtest shows it ranks
 * held-out houses better than Scout's points in that market, and the merge that adds it is Elijah's.
 */
export const SELL_MODELS: Record<string, SellModel> = {};

const sigmoid = (z: number) => 1 / (1 + Math.exp(-z));

/** The chance (0 to 1) a house with these facts shows a recorded sale within 12 months, by this model. */
export function sellChanceWith(model: SellModel, f: SellFacts): number {
  const x = sellFeatures(f);
  let z = model.intercept;
  SELL_FEATURES.forEach((k, i) => { z += (model.weights[k] ?? 0) * x[i]; });
  return sigmoid(z);
}

/** The same, for a market id. Null when no model is shipped for that market: no model, no number. */
export function sellChance(market: string | null | undefined, f: SellFacts, models: Record<string, SellModel> = SELL_MODELS): number | null {
  const m = market ? models[market] : undefined;
  return m ? sellChanceWith(m, f) : null;
}

const per100 = (p: number) => {
  const v = p * 100;
  return v >= 10 ? String(Math.round(v)) : String(Math.round(v * 10) / 10);
};

/**
 * The visible line. States a count from past records and where it came from; it never says this owner will sell.
 * Null when the market has no model.
 */
export function sellLine(market: string | null | undefined, f: SellFacts, models: Record<string, SellModel> = SELL_MODELS): string | null {
  const m = market ? models[market] : undefined;
  if (!m) return null;
  const p = sellChanceWith(m, f);
  return `About ${per100(p)} in 100 houses with a record like this one sold within a year (all houses: ${per100(m.baseRate)} in 100). ${m.source}, sales in ${m.trainedOnYear}.`;
}

/** The facts that move this house's number the most, strongest first, in plain words. For "why" under the line. */
export function sellReasons(model: SellModel, f: SellFacts, top = 3): { fact: string; raises: boolean }[] {
  const x = sellFeatures(f);
  return SELL_FEATURES
    .map((k, i) => ({ k, w: (model.weights[k] ?? 0) * x[i] }))
    .filter((r) => Math.abs(r.w) >= 0.05)
    .sort((a, b) => Math.abs(b.w) - Math.abs(a.w))
    .slice(0, top)
    .map((r) => ({ fact: SELL_FEATURE_WORDS[r.k], raises: r.w > 0 }));
}

const COMPANY = /\b(LLC|L L C|INC|CORP|CO|COMPANY|LTD|LP|TRUST|HOLDINGS|PROPERTIES|GROUP|INVESTMENTS?|CAPITAL|REALTY|VENTURES)\b/;
/** Is the name on the record a company or trust? The same word list the sales classifier uses. */
export const ownerIsBusiness = (name: string | null | undefined) => COMPANY.test(clean(name));

/** Whole years between a recorded sale date and a day; null when there is no date. */
export function yearsHeld(lastSaleDate: string | null | undefined, today: Date): number | null {
  if (!lastSaleDate) return null;
  const t = Date.parse(lastSaleDate);
  if (!Number.isFinite(t) || t > today.getTime()) return null;
  return Math.floor((today.getTime() - t) / (365.25 * 86_400_000));
}

const KIND = [
  [/CONDO/i, "condo"],
  [/MULTI|2 ?- ?[2-6]|[2-6] ?(FAMILY|FLAT|UNIT)|DUPLEX|TRIPLEX/i, "small_multi"],
  [/RESIDENTIAL|SINGLE|1 ?FAM|HOUSE/i, "house"],
] as const;
/** The kind of building from a county's class words; "other" when they don't say. */
export function homeKind(propertyClass: string | null | undefined): HomeKind {
  const c = String(propertyClass ?? "");
  for (const [re, kind] of KIND) if (re.test(c)) return kind;
  return "other";
}

/** The facts for a parcel as stored in `market_parcels` (the row Scout already reads). */
export function sellFactsFromParcel(p: MarketParcelRow, today = new Date(), homesAtMailing: number | null = null): SellFacts {
  const st = clean(p.ownerState), home = clean(p.marketState);
  const outOfState = !!st && !!home && st !== home;
  return {
    outOfState,
    absentee: !outOfState && !!p.mailing && !!p.address && !mailsToHouse(p.mailing, p.address),
    ownerIsBusiness: ownerIsBusiness(p.owner),
    homesAtMailing,
    yearsHeld: yearsHeld(p.lastSaleDate, today),
    kind: homeKind(p.propertyClass),
  };
}
