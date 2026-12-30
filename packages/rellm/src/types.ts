import type { ValueOptions } from "../../engine/src/valuation";
// Hestia: AcqDesk's real estate reasoning engine (project doc "Hestia Spec").
// Shared types for the brain, its tools and each account's brain.
import type { BuyBox, Sale } from "../../engine/src/types";

/** A number in an answer, with where it came from. The brain never shows a number without one. */
export interface CitedNumber {
  label: string;
  value: number;
  /** The tool that produced it (engine math, never the model). */
  tool: string;
  /** One plain line of how it was worked out. */
  math?: string;
  /** "City of Detroit sales records", "your 4 closed deals", ... */
  source: string;
  /** ISO date the source data runs through. */
  asOf: string | null;
}

export type Verdict = "GO" | "NEGOTIATE" | "VERIFY" | "PASS";

/**
 * Hestia's three deal principles (Hestia Spec §3a). Each is a measured line on a deal answer, never a filter:
 * it never changes the max offer formula, the verdict or the user's approval.
 * - value: know what it's worth (how many sales back the value, and whether they agree)
 * - buy: the deal is made when you buy (the max offer against what unrenovated houses nearby sold for; no future price rise counted)
 * - crowd: look where others aren't (how many active cash buyers already buy in this ZIP, from deeds)
 */
export type PrincipleKey = "value" | "buy" | "crowd";

export interface Principle {
  key: PrincipleKey;
  title: string;
  /** One plain line stating only what the data measures. */
  line: string;
}

/** A rule the brain held to, and why. */
export interface Refusal {
  rule: RuleKey;
  why: string;
}

export type RuleKey =
  | "price_to_seller_in_writing"
  | "fair_housing"
  | "no_contracts"
  | "buyers_contacted_by_user"
  | "user_approves"
  | "above_max_offer"
  | "wholesalers_are_customers";

/** Every brain answer has this shape, whichever path (rules or model) wrote it. */
export interface BrainAnswer {
  answer: string;
  numbers: CitedNumber[];
  verdict?: Verdict;
  caveats: string[];
  /** Ids of this account's memories that shaped the answer. */
  usedMemory: string[];
  /** Suggestions the user can accept (learned patterns). Never applied on their own. */
  suggestions: Suggestion[];
  /** Hestia's three deal principles, on deal answers (Hestia Spec §3a). */
  principles?: Principle[];
  /** What to carry out now that the answer passed its checks. Empty on any answer that fell back to the rules. */
  actions?: DeskAction[];
  refused?: Refusal;
  /** "rules" when the model switch is off (or the model's answer failed a check). */
  path: "rules" | "model";
  /** Tokens the model used for this answer, even when its answer was replaced by the rules answer. Metered, never shown. */
  modelUsage?: { inputTokens: number; outputTokens: number; calls: number };
}

// ---------- the account brain (Hestia Spec §2a) ----------

export type MemoryKind = "decision" | "pattern" | "voice" | "relationship" | "order";

export interface Memory {
  id: string;
  /** The account (desk) this memory belongs to. Answers for any other account never read it. */
  accountId: string;
  kind: MemoryKind;
  content: string;
  facts: DecisionFacts | Record<string, unknown>;
  createdAt: string;
  /** Which team seat it came from (Desk Pro), when known. */
  seatId?: string | null;
}

/** What a max-offer decision or a pass records about the house. */
export interface DecisionFacts {
  action?: "approved" | "passed";
  zip?: string | null;
  sqft?: number | null;
  yearBuilt?: number | null;
  arvLow?: number | null;
  maxOffer?: number | null;
}

/** One closed deal's estimate against what really happened. */
export interface Outcome {
  dealId: string;
  metric: "rehab" | "arv" | "days";
  estimate: number;
  actual: number;
  closedAt: string;
}

export interface AccountBrain {
  accountId: string;
  memories: Memory[];
  outcomes: Outcome[];
}

export interface Suggestion {
  kind: "buy_box";
  field: "sqftMax" | "dropZip";
  value: number | string;
  text: string;
  /** The memories behind it. */
  from: string[];
}

// ---------- what tools can reach ----------

/** One of the user's own saved deals, as Hestia sees it: the house and its numbers. The people are in `DeskDealDetail` and `DeskBuyers`. */
export interface DeskDeal {
  id: string;
  /** The desk it belongs to. Rows from any other desk are dropped before a tool answers. */
  accountId: string;
  address: string;
  zip: string | null;
  stage: string;
  sqft: number | null;
  yearBuilt: number | null;
  arvLow: number | null;
  arvHigh: number | null;
  rehab: number | null;
  maxOffer: number | null;
  /** The offer the user logged, once there is one. */
  offerPrice: number | null;
  /** What the max offer would be with medium repairs, while they're still priced as a full gut (engine unseen.ts). */
  ifMedium?: number | null;
  /** How today's list ranks it (engine focusNumbers and focusHints); left out, its own numbers are used. */
  focus?: { upside: number | null; maxOffer: number | null; due?: boolean; resting?: boolean; clock?: boolean };
  /** What the deal is worth to the user at today's price (engine `dealUpside`). Ranks today's deals; not shown. */
  upside: number | null;
  nextStep: string | null;
  updatedAt: string;
  /** When Analyst last valued it. */
  pricedAt: string | null;
}

/** Someone saved on a deal under People (seller, title, attorney, lender...), or one of the user's own buyers. */
export interface DeskPerson {
  role: string;
  name: string | null;
  phone: string | null;
  email: string | null;
  /** Whether the user may call this number now, and why not (Do Not Call not checked, do not contact). */
  canCall: boolean;
  callNote: string;
  /** Marked do-not-contact, or replied STOP. */
  doNotContact: boolean;
  /** The person agreed to texts, or texted first. */
  textOk: boolean;
}

/** The county's owner record behind a deal. */
export interface DeskOwner {
  name: string | null;
  mailing: string | null;
  /** Scout's signals: out_of_state, absentee, long_held, blight, vacant. */
  signals: string[];
}

export interface OwnBuyer extends DeskPerson {
  zips: string[];
  maxPrice: number | null;
}

/** An active cash buyer from recorded deeds. */
export interface MarketBuyer {
  name: string;
  zips: string[];
  priceLow: number;
  priceHigh: number;
  medianPrice: number;
  buys12m: number;
  lastBuy: string | null;
  asOf: string | null;
}

export interface DeskBuyers {
  own: OwnBuyer[];
  market: MarketBuyer[];
  /** Why the market list is empty when it isn't open to this desk. */
  marketNote: string | null;
}

/**
 * Something Hestia does for the user, checked by the tool that proposed it and carried out by our code only after
 * her answer passes every check. `approve` and `pass` wait for the user's YES. None of them contacts anyone.
 */
export type DeskAction =
  | { kind: "reminder"; dealId: string; address: string; text: string; due: string }
  | { kind: "note"; dealId: string; address: string; text: string }
  | { kind: "run_agents" }
  | { kind: "approve"; dealId: string; address: string }
  | { kind: "pass"; dealId: string; address: string; reason: string };

/** What the log and the people add about one deal. */
export interface DeskDealDetail {
  owner: DeskOwner | null;
  people: DeskPerson[];
  /** The max offer the user approved, still standing (null once repairs changed). */
  approvedMax: number | null;
  /** The user walked it or has photos, so a VERIFY can carry a number. */
  seen: boolean;
  /** Renovated sales behind the value; null when it isn't known. */
  comps: number | null;
  tasks: { text: string; due: string | null }[];
  /** Newest first. */
  history: { date: string; text: string }[];
}

/** The asking desk's own pipeline. Read-only. */
export interface Desk {
  deals(): Promise<DeskDeal[]>;
  detail(dealId: string): Promise<DeskDealDetail>;
  buyers(zip: string): Promise<DeskBuyers>;
  mode: "investor" | "wholesaler" | "homebuyer";
  callerName: string | null;
}

/** An earlier question and its answer in the same conversation. */
export interface Turn {
  question: string;
  answer: string;
}

export interface BrainContext {
  /** The account asking. Its brain is the only one loaded. */
  accountId: string;
  brain: AccountBrain;
  box: BuyBox;
  /** County sales for a ZIP, recorded before `beforeIso` when given (backtests use it to forbid look-ahead). */
  sales(zip: string, beforeIso?: string): Promise<Sale[]>;
  /** Per-market value settings (engine `valueOptionsFor`); VALUE_DEFAULTS when absent. */
  valueOptions?(zip: string): Partial<ValueOptions>;
  /** Source line for a ZIP's sales, when it differs by market. */
  sourceFor?(zip: string): string;
  /** Active cash buyers whose buy box covers a ZIP, from deed records (Buyer Engine). Leave out where there are none loaded. */
  buyersNear?(zip: string): Promise<{ active: number; source: string } | null>;
  /** The user's own deals. Leave out where there is no desk (benches, the public check). */
  desk?: Desk;
  /** Plain name of the sales source for citations. */
  salesSource: string;
  today: Date;
}

/** What the brain is asked. Agents and the app send one of these. */
export type BrainRequest =
  | { task: "deal"; subject: { address: string; zip: string; sqft: number; yearBuilt?: number } }
  | { task: "reply"; text: string }
  | { task: "check"; text: string }
  | { task: "brain" }
  | { task: "question"; text: string; /** Earlier turns, oldest first, so "why?" has something to point at. */ history?: Turn[] };
