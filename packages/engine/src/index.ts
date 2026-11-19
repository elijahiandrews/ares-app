import type { BuyBox, DealAnswer, Sale, Subject } from "./types";
import { classifySales, valueFromSales } from "./valuation";
import { estimateRehab, maxOffer } from "./offer";
import { rankBuyers } from "./buyers";

export * from "./types";
export { valueFromSales, pricePerSqft, classifySales, isBusiness } from "./valuation";
export { estimateRehab, maxOffer } from "./offer";
export { rankBuyers, normalizeBuyer } from "./buyers";

/** The whole napkin: one address in, three answers out. */
export function answer(
  subject: Subject,
  sales: Sale[],
  box: BuyBox,
  today = new Date(),
): DealAnswer {
  const classified = classifySales(sales);
  const valuation = valueFromSales(subject, classified);
  const rehab = estimateRehab(subject);
  const offer = maxOffer(valuation.lowArv, rehab, box);
  const buyers = rankBuyers(subject, classified, offer.maxOffer || offer.buyerMaxPrice, today);
  return { subject, valuation, offer, buyers };
}
