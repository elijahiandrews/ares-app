/**
 * Does a searched house join Deals by itself? (Elijah, Dec 28, 2026: searched and Scout's leads both flow into Deals.)
 * Investors and wholesalers: yes, whenever there is a max offer to work with. The user chose the house, so the buy box
 * doesn't hold it back; Analyst's verdict still shows on it and the max offer still waits for the user's approval.
 * Homebuyers save a home themselves. A view-only teammate and the sample desk never save.
 */
export function searchJoinsDeals(x: { mode: string; maxOffer: number; viewer?: boolean; sample?: boolean }): boolean {
  return x.mode !== "homebuyer" && !x.viewer && !x.sample && x.maxOffer > 0;
}

export type SearchedDeal = "off" | "adding" | "added" | "already" | "failed";

/** The one line under a search that says where the house went. */
export function searchedDealLine(s: SearchedDeal, maxOffer: number): string | null {
  if (s === "adding") return "Adding it to your deals…";
  if (s === "added") return "Added to your deals.";
  if (s === "already") return "Already in your deals. Open it to refresh the numbers.";
  if (s === "failed") return "Couldn't add it to your deals. Tap Start this deal to try again.";
  return maxOffer > 0 ? null : "Not added to your deals: there's no room for an offer at your numbers.";
}
