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
}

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
}

/** Who the user is: an investor buying for themselves, a wholesaler assigning to a cash buyer, or a first-time homebuyer. */
export type Mode = "investor" | "wholesaler" | "homebuyer";

/** What the user told us at onboarding that changes the math. */
export interface BuyBox {
  strategy: "wholesale" | "flip" | "rental";
  /** Investor (default): MAO = ARV x % - repairs - profit target. Wholesaler: the same with the assignment fee.
   *  Homebuyer: fair as-is value, capped at the budget. */
  mode?: Mode;
  buyerPercentOfArv: number; // e.g. 0.70 (the MAO %)
  /** Investor: the profit the user wants per deal. Wholesaler: the assignment fee. (Stored as profiles.min_fee.) */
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

/** The three answers the app shows for one address. */
export interface DealAnswer {
  subject: Subject;
  valuation: Valuation;
  offer: Offer;
  buyers: RankedBuyer[];
  /** Buyers from the user's own list whose buy box fits this house. */
  network?: NetworkMatch[];
}
