/**
 * What to ask a cash buyer for a signed house (wholesaler). It used to be the contract price plus the fee everywhere,
 * which gives away the rest: the AI test user asked for more and got it on 8 of 13 houses (Dec 30, 2026).
 * The start is what the desk's own numbers say a buyer can pay (fixed-up value x buyers' % less repairs, which is the max
 * offer plus the fee), and never less than the contract plus the fee. The user can change it; the deal text, the intro
 * emails, the buyer list and Envoy's answers all use the saved one (deals.buyer_price).
 */
export interface AskFacts {
  /** The buyer's agreed price: once there is one, that's the price. */
  assignment?: number | null;
  contract?: number | null;
  maxOffer?: number | null;
  /** deals.buyer_price. */
  saved?: number | null;
  fee: number;
}

/** The price a signed house starts at. */
export const startAsk = (d: { contract: number; maxOffer?: number | null; fee: number }): number => Math.max(d.contract, d.maxOffer ?? 0) + d.fee;

/** The price buyers hear today, or null before there is anything to go on. */
export function askPrice(d: AskFacts): number | null {
  if (d.assignment != null) return d.assignment;
  if (d.contract != null) return d.saved != null && d.saved > d.contract ? d.saved : startAsk({ contract: d.contract, maxOffer: d.maxOffer, fee: d.fee });
  return d.maxOffer != null && d.maxOffer > 0 ? d.maxOffer + d.fee : null;
}

/** The lowest price that still pays the desk's fee: a buyer whose top price reaches it is worth asking. */
export const askFloor = (d: AskFacts): number | null => (d.assignment != null ? d.assignment : d.contract != null ? d.contract + d.fee : askPrice(d));

const money = (n: number) => `$${Math.round(n).toLocaleString("en-US")}`;

/** Where the number comes from, in plain words, with what companies paid nearby as evidence and not as a promise. */
export function askWhy(d: AskFacts, investor?: { low: number; high: number; comps?: unknown[] } | null): string {
  if (d.contract == null) return "";
  const floor = d.contract + d.fee, start = startAsk({ contract: d.contract, maxOffer: d.maxOffer, fee: d.fee });
  const near = investor ? ` The ${investor.comps?.length ? `${investor.comps.length} ` : ""}closest company purchases ran from ${money(investor.low)} to ${money(investor.high)} at this house's size.` : "";
  return (start > floor
    ? `Your numbers leave room for a buyer to pay about ${money(start)}, so start there. ${money(floor)} is your contract plus your ${money(d.fee)} fee: the lowest that still pays you in full.`
    : `${money(floor)} is your contract plus your ${money(d.fee)} fee. Your own numbers leave a buyer no more than that, so expect questions about the price.`) + near;
}
