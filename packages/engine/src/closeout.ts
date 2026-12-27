/**
 * Deal closeout: the few taps that record how a deal ended (Dec 27). County records show the sales that happened; only
 * the user knows about an offer that was turned down, why, and what shape the house was in. The server decides which way
 * a deal ended from its stage (migration 0075, `save_closeout`); `endedAs` is the same rule, so the screen asks the right
 * question. Import from "@ares/engine/src/closeout", not the engine index, so function bundles don't change.
 */
export type Ended = "closed" | "refused" | "fell_through";
export type CloseoutReason = "price" | "not_selling" | "sold_elsewhere" | "no_answer" | "condition" | "title" | "financing" | "seller_backed_out" | "no_buyer" | "other";

export const REASON_LABEL: Record<CloseoutReason, string> = {
  price: "Price too low",
  not_selling: "Not selling now",
  sold_elsewhere: "Sold to someone else",
  no_answer: "Never answered",
  condition: "The house's condition",
  title: "Title or liens",
  financing: "Money fell through",
  seller_backed_out: "Seller backed out",
  no_buyer: "No buyer found",
  other: "Something else",
};

/** How the deal ended, or would end if it stopped now. Null when no offer was made: there is nothing to record. */
export function endedAs(d: { stage: string; offer_price?: number | null; contract_price?: number | null }): Ended | null {
  if (d.stage === "closed") return "closed";
  if (d.stage === "offer_sent") return "refused";
  if (["under_contract", "marketing", "assigned", "at_title"].includes(d.stage)) return "fell_through";
  if (d.stage === "dead") return d.contract_price != null ? "fell_through" : d.offer_price != null ? "refused" : null;
  return null;
}

/** The answers worth offering for that ending. "No buyer found" only happens to a wholesaler. */
export function closeoutReasons(ended: Ended, mode?: string | null): CloseoutReason[] {
  if (ended === "refused") return ["price", "not_selling", "sold_elsewhere", "no_answer", "other"];
  if (ended === "fell_through") return ["condition", "title", "financing", "seller_backed_out", ...(mode === "wholesaler" ? (["no_buyer"] as const) : []), "other"];
  return [];
}

/** Whole dollars typed by a person ("$62,000", "62000.50"). Null when there is no number; "0" is a real answer. */
export function typedDollars(s: string): number | null {
  const t = s.replace(/[$,\s]/g, "");
  return /^\d+(\.\d*)?$/.test(t) ? Math.round(Number(t)) : null;
}
