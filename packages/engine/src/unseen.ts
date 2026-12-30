/**
 * A house nobody has seen (AI test user, Dec 30, 2026; project doc "Test User"). Repairs start as a full gut, so the max
 * offer starts at its lowest: 12 of the test user's 13 contracts were above it, and houses that came to $0 never became
 * deals. This says what the max offer would be with lighter repairs, so the user knows which houses are worth seeing.
 *
 * It never raises a max offer. The number to approve stays the full gut one until the user has seen the house and set the
 * repairs (`rehabCondition.ts`). Homebuyers have their own words for condition and aren't part of this.
 */
import { boxFromProfile, type BuyBoxProfile } from "./agents";
import { estimateRehab, maxOffer, roundDown } from "./offer";

export interface UnseenDeal {
  arvLow: number | null;
  /** Repairs saved on the deal, at the desk's full gut price. */
  rehab: number | null;
  level?: string | null;
  /** The contractor's bid, once there is one: then the repairs are known. */
  bid?: number | null;
  /** With these the lighter repairs are worked out from the house itself, to the same dollar as "Why this number". */
  sqft?: number | null;
  yearBuilt?: number | null;
}
export interface UnseenRead {
  /** Max offers at the desk's own prices for medium and light repairs. */
  medium: number;
  light: number;
}

/** What the max offer would be with lighter repairs, or null when the repairs are already known (or can't be worked out). */
export function unseenRead(d: UnseenDeal, p: BuyBoxProfile): UnseenRead | null {
  if (p.mode === "homebuyer" || d.arvLow == null || !d.rehab || d.bid != null || (d.level ?? "heavy") !== "heavy") return null;
  const gut = boxFromProfile(p, "heavy");
  const house = { address: "", zip: "", sqft: d.sqft ?? 0, yearBuilt: d.yearBuilt ?? undefined };
  const known = house.sqft > 0 && estimateRehab(house, gut.rehabPerSqft!) === d.rehab;
  const at = (l: "medium" | "light") => {
    const box = boxFromProfile(p, l);
    return maxOffer(d.arvLow!, known ? estimateRehab(house, box.rehabPerSqft!) : roundDown((d.rehab! * box.rehabPerSqft!) / gut.rehabPerSqft!, 500), box).maxOffer;
  };
  return { medium: at("medium"), light: at("light") };
}

/** Nothing to offer if it needs a full gut, something if it needs less: worth seeing, not worth passing on. */
export const seeFirst = (maxOfferNow: number | null | undefined, u: UnseenRead | null): boolean => !!u && (maxOfferNow ?? 0) <= 0 && u.medium > 0;

const $ = (n: number) => `$${Math.round(n).toLocaleString("en-US")}`;
/** "about $46,000 with medium repairs, or $61,000 with light ones" */
export const lighterText = (u: UnseenRead) => `about ${$(u.medium)} with medium repairs, or ${$(u.light)} with light ones`;

/**
 * The figures today's list ranks a deal by. Before anyone has seen it, a house is ranked by its max offer with medium
 * repairs: ranking by the full gut number only put the houses with the smallest guessed repairs first.
 */
export function focusNumbers(
  d: UnseenDeal & { stage: string; maxOffer: number | null; upside: number | null },
  p: BuyBoxProfile,
): { upside: number | null; maxOffer: number | null } {
  const u = d.stage === "lead" || d.stage === "analyzing" ? unseenRead(d, p) : null;
  if (!u || u.medium <= 0) return { upside: d.upside, maxOffer: d.maxOffer };
  return { upside: p.mode === "wholesaler" ? boxFromProfile(p).minFee : 0, maxOffer: u.medium };
}
