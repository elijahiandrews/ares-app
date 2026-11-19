import type { BuyBox, DealAnswer, Sale, Subject } from "./types";
import { valueFromSales } from "./valuation";
import { estimateRehab, maxOffer } from "./offer";
import { rankBuyers } from "./buyers";

export * from "./types";
export { valueFromSales, pricePerSqft } from "./valuation";
export { estimateRehab, maxOffer } from "./offer";
export { rankBuyers, normalizeBuyer } from "./buyers";

/** The whole napkin: one address in, three answers out. */
export function answer(
  subject: Subject,
  sales: Sale[],
  box: BuyBox,
  today = new Date(),
): DealAnswer {
  const valuation = valueFromSales(subject, sales);
  const rehab = estimateRehab(subject);
  const offer = maxOffer(valuation.lowArv, rehab, box);
  const buyers = rankBuyers(subject, sales, offer.maxOffer || offer.buyerMaxPrice, today);
  return { subject, valuation, offer, buyers };
}
