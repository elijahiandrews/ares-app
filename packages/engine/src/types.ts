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
}

/** The house the user typed in. */
export interface Subject {
  address: string;
  zip: string;
  sqft: number;
  yearBuilt?: number;
  beds?: number;
  baths?: number;
}

/** What the user told us at onboarding that changes the math. */
export interface BuyBox {
  strategy: "wholesale" | "flip" | "rental";
  buyerPercentOfArv: number; // e.g. 0.70
  minFee: number; // dollars the user wants to make
  priceMin?: number;
  priceMax?: number;
}

export interface Valuation {
  lowArv: number;
  highArv: number;
  asIsMedian: number | null;
  renovatedComps: Sale[];
  asIsComps: Sale[];
  confidence: "county-verified" | "thin";
}

export interface Offer {
  maxOffer: number;
  buyerMaxPrice: number;
  rehab: number;
  fee: number;
  /** Plain-words breakdown shown under the number. */
  math: string;
}

export interface RankedBuyer {
  name: string;
  purchasesNearby: number;
  purchasesTotal: number;
  closestPurchase: Sale | null;
  score: number;
  why: string;
}

/** The three answers the app shows for one address. */
export interface DealAnswer {
  subject: Subject;
  valuation: Valuation;
  offer: Offer;
  buyers: RankedBuyer[];
}
