import type { BuyBox, Offer, Subject } from "./types";

/** Round down to a step, from the nearest cent: 70% of $180,000 is $126,000, not the 125,999.99… a computer works out. */
export const roundDown = (n: number, step = 100) => Math.floor(Math.round(n * 100) / 100 / step) * step;

/**
 * Rough full-rehab estimate for an older distressed house, per square foot.
 * Replaced by a buyer's real number once one is in.
 */
export function estimateRehab(subject: Subject, perSqft = 40): number {
  const ageBump = subject.yearBuilt && subject.yearBuilt < 1950 ? 1.15 : 1;
  return roundDown(subject.sqft * perSqft * ageBump, 500);
}

/** Plain-words version of the rehab number, shown under it. */
export function rehabMath(subject: Subject, perSqft = 40, level?: string): string {
  const old = subject.yearBuilt && subject.yearBuilt < 1950;
  return (
    `$${perSqft}/sq ft x ${subject.sqft.toLocaleString("en-US")} sq ft` +
    (level ? ` (${level} rehab, your local price)` : "") +
    (old ? ` + 15% for a pre-1950 house` : "") +
    ` = $${estimateRehab(subject, perSqft).toLocaleString("en-US")}`
  );
}

/**
 * Most the user should pay.
 * Investor: what the house is worth fixed up x the user's % (MAO %), minus repairs. No profit target (Elijah, Dec 7:
 * "dont set a profit target at all"): the MAO % is the cushion.
 * Wholesaler: the same, minus the assignment fee (what a cash buyer pays, less the wholesaler's fee).
 * Homebuyer: the fair as-is value (fixed-up value minus repairs), never above the user's budget.
 */
export function maxOffer(lowArv: number, rehab: number, box: BuyBox): Offer {
  const $ = (n: number) => `$${n.toLocaleString("en-US")}`;
  if (box.mode === "homebuyer") {
    const fair = Math.max(0, roundDown(lowArv - rehab));
    const capped = box.maxBudget != null && box.maxBudget > 0 && box.maxBudget < fair;
    const max = capped ? roundDown(box.maxBudget!) : fair;
    return {
      maxOffer: max,
      buyerMaxPrice: lowArv,
      rehab,
      fee: 0,
      math: `fixed-up ${$(lowArv)} - repairs ${$(rehab)} = ${$(fair)}` + (capped ? `, capped at your ${$(max)} budget` : ""),
    };
  }
  const buyerMaxPrice = roundDown(lowArv * box.buyerPercentOfArv);
  // only a wholesaler's assignment fee comes off; profiles.min_fee means nothing for investors any more
  const wholesale = box.mode === "wholesaler" || (box.mode == null && box.strategy === "wholesale");
  const fee = wholesale ? Math.max(0, box.minFee || 0) : 0;
  const max = Math.max(0, roundDown(buyerMaxPrice - rehab - fee));
  const pct = Math.round(box.buyerPercentOfArv * 100);
  return {
    maxOffer: max,
    buyerMaxPrice,
    rehab,
    fee,
    math:
      `${pct}% of ${$(lowArv)} = ${$(buyerMaxPrice)}` +
      ` - rehab ${$(rehab)}` +
      (fee ? ` - your assignment fee ${$(fee)}` : "") +
      ` = ${$(max)}`,
  };
}
