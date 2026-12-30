/** A recorded sale from county deed records. */
export interface Sale {
  address: string;
  zip: string;
  saleDate: string; // ISO date, e.g. "2026-05-14"
  price: number; // dollars
  sqft: number | null;
  buyer: string; // grantee as recorded
  seller: string; // grantor as recorded
  armsLength: boolean;
  /** "renovated" = sold fixed up to an end buyer; "as-is" = bought by an investor. */
  condition: "renovated" | "as-is" | "unknown";
  lat?: number | null;
  lng?: number | null;
  /** Miles from the subject house, when both have coordinates. */
  miles?: number | null;
  /** The county's parcel id (PIN): the same house across sales, details and permits. */
  parcelId?: string;
  /** What the county's records say about the house (any market fills what it has). */
  facts?: HouseFacts;
  /** Dollars of building permits on this house between its previous sale (or 2 years before) and this sale. */
  rehabSpend?: number | null;
}

/** House details from free county records. Every field is optional: markets publish different things. */
export interface HouseFacts {
  yearBuilt?: number | null;
  lotSqft?: number | null;
  beds?: number | null;
  baths?: number | null;
  stories?: number | null;
  /** Assessor's construction quality, 1 (low) to 3 (high), where published. */
  quality?: number | null;
  /** Building style or type as the county writes it (e.g. "2 STORY", "BUNGALOW"). */
  style?: string | null;
}

/** How much rehab a house got or will get, from permits or the user's plan. */
export type RehabTier = "none" | "light" | "medium" | "full";

/** The house the user typed in. */
export interface Subject {
  address: string;
  zip: string;
  sqft: number;
  yearBuilt?: number;
  beds?: number;
  baths?: number;
  lat?: number | null;
  lng?: number | null;
  /** County details for the house (lot, stories, style, quality...). */
  facts?: HouseFacts;
  /** The rehab planned for it; the value then leans on comps that got that much work. Unknown when not set. */
  rehab?: RehabTier;
}

/** Who the user is: an investor buying for themselves, a wholesaler assigning to a cash buyer, or a first-time homebuyer. */
export type Mode = "investor" | "wholesaler" | "homebuyer";

/** What the user told us at onboarding that changes the math. */
export interface BuyBox {
  strategy: "wholesale" | "flip" | "rental";
  /** Investor (default): MAO = ARV x % - repairs (no profit target). Wholesaler: the same with the assignment fee.
   *  Homebuyer: fair as-is value, capped at the budget. */
  mode?: Mode;
  buyerPercentOfArv: number; // e.g. 0.70 (the MAO %)
  /** Wholesaler: the assignment fee (profiles.min_fee). Ignored for investors: no profit target since Dec 7. */
  minFee: number;
  /** Lowest and highest price the user will pay (a second filter on the max offer). */
  priceMin?: number;
  priceMax?: number;
  /** Homebuyer mode: the most they can spend. */
  maxBudget?: number;
  sqftMin?: number;
  sqftMax?: number;
  /** Only houses built this year or later. */
  yearBuiltMin?: number;
  /** Local repair cost, $ per sq ft, for the chosen rehab level. Default 40. */
  rehabPerSqft?: number;
  rehabLevel?: "light" | "medium" | "heavy";
  /** Set only while repairs are priced as a full gut nobody has checked: the desk's price for medium repairs. */
  mediumPerSqft?: number;
}

/** A buyer in the user's own network, with their buy box. */
export interface NetworkBuyer {
  id: string;
  name: string;
  phone: string | null;
  email: string | null;
  zips: string[];
  maxPrice: number | null;
  doNotContact?: boolean;
}

export interface NetworkMatch {
  id: string;
  name: string;
  phone: string | null;
  email: string | null;
  why: string;
}

export interface Valuation {
  lowArv: number;
  highArv: number;
  asIsMedian: number | null;
  renovatedComps: Sale[];
  asIsComps: Sale[];
  confidence: "county-verified" | "thin";
  /** How far the comps disagree: 75th / 25th percentile of their size-adjusted $/sq ft (1.0 = all the same). */
  spread?: number;
  /** Share of the comps that were proven flips (0 to 1). */
  flipShare?: number;
  /** The area's 12-month price change from its repeat-sales index (1.05 = up 5%), when there was one. */
  trend12?: number;
  /** The learned model's correction, when one was applied (1.04 = moved up 4%). */
  modelFactor?: number;
}

export interface Offer {
  maxOffer: number;
  buyerMaxPrice: number;
  rehab: number;
  /** "$40/sq ft x 1,637 sq ft (medium, +15% pre-1950)" */
  rehabMath?: string;
  fee: number;
  /** Plain-words breakdown shown under the number. */
  math: string;
}

export interface RankedBuyer {
  name: string;
  purchasesNearby: number;
  purchasesTotal: number;
  closestPurchase: Sale | null;
  /** Purchases within 1 mile of the subject. */
  purchasesWithinMile?: number;
  score: number;
  why: string;
}

/** What companies paid for the closest houses, sized to this one (`investorPrice.ts`). Evidence only, never the max offer. */
export interface InvestorPrice {
  price: number;
  /** The lowest and highest of those purchases, sized to this house. On graded sales it held the real price about 3 times in 4. */
  low: number;
  high: number;
  comps: Sale[];
}

/** The three answers the app shows for one address. */
export interface DealAnswer {
  subject: Subject;
  valuation: Valuation;
  offer: Offer;
  buyers: RankedBuyer[];
  /** Buyers from the user's own list whose buy box fits this house. */
  network?: NetworkMatch[];
  /** What investors pay here; null or missing when the county's sales can't say. */
  investor?: InvestorPrice | null;
}
