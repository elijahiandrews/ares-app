import { boxFromProfile, type BuyBoxProfile } from "./agents";
import { maxOffer } from "./offer";
import { currentApproval } from "./rehabCondition";

/**
 * Saved deals keep their max offer in step with the desk's buy box (Dec 23). A deal's value and repairs are its own;
 * the max offer is only ever those two through the desk's formula. Two things used to leave old ones behind: a buy box
 * change re-scored leads but not deals, and the weekly re-check kept the numbers whenever the house's value hadn't moved.
 * A max offer the user approved is never touched: it is the ceiling they agreed to, until repairs change.
 */
export interface SavedDeal {
  id: string;
  arv_low: number | null;
  rehab: number | null;
  max_offer: number | null;
}
export interface RepricedDeal {
  id: string;
  max_offer: number;
  buyer_price: number;
}
type Ev = { deal_id: string | null; kind: string; body: string | null; created_at: string };

/** Stages where the max offer still decides something. Later on, the accepted price does. */
export const REPRICE_STAGES = ["lead", "analyzing", "offer_sent"] as const;

/** The deal's max offer with the desk's numbers as they are now, and the math in words. Null without a saved value. */
export function savedOffer(d: Pick<SavedDeal, "arv_low" | "rehab">, p: BuyBoxProfile): { maxOffer: number; fee: number; math: string } | null {
  if (d.arv_low == null) return null;
  const { maxOffer: m, fee, math } = maxOffer(d.arv_low, d.rehab ?? 0, boxFromProfile(p));
  return { maxOffer: m, fee, math };
}

/** The math line for a deal, only when it really ends in the max offer the deal shows. */
export function savedMath(d: Pick<SavedDeal, "arv_low" | "rehab" | "max_offer">, p: BuyBoxProfile): string | null {
  const o = savedOffer(d, p);
  return o && o.maxOffer === d.max_offer ? o.math : null;
}

/** Deals whose saved max offer isn't what the formula gives today, leaving out the ones the user approved. */
export function repriceSaved(deals: SavedDeal[], events: Ev[], p: BuyBoxProfile): RepricedDeal[] {
  const byDeal = new Map<string, Ev[]>();
  for (const e of events) if (e.deal_id) byDeal.set(e.deal_id, [...(byDeal.get(e.deal_id) ?? []), e]);
  const out: RepricedDeal[] = [];
  for (const d of deals) {
    const o = savedOffer(d, p);
    if (!o || o.maxOffer === d.max_offer || currentApproval(byDeal.get(d.id) ?? [])) continue;
    out.push({ id: d.id, max_offer: o.maxOffer, buyer_price: o.maxOffer + o.fee });
  }
  return out;
}

/** The PostgREST filter for the events `repriceSaved` needs: approvals, and repairs changes that void them. */
export const APPROVAL_EVENTS = "or=(body.like.Max offer approved*,body.like.Offer range approved*,body.like.Repairs set to*)&select=deal_id,kind,body,created_at";
