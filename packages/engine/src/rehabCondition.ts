/**
 * Repairs by condition (from the retired Detroit desk; Elijah Dec 7): light / medium / full gut, set from photos or a
 * walkthrough. Without one, repairs stay priced as a full gut (DEFAULT_REPAIR_LEVEL), so a max offer never assumes a
 * house is in better shape than anyone has seen.
 *
 * Changing the level reprices repairs and the max offer from the deal's own fixed-up value (no county calls), and an
 * approval made before the change no longer counts: the user approves the new max offer again (MAO gate).
 */
import { boxFromProfile, DEFAULT_REPAIR_LEVEL, offerFromShared, type BuyBoxProfile } from "./agents";
import { maxOffer } from "./offer";

export type RepairLevel = "light" | "medium" | "heavy";
export const REPAIR_LEVEL_LABEL: Record<RepairLevel, string> = { light: "Light", medium: "Medium", heavy: "Full gut" };

/** What a homebuyer calls the same three levels: the lightest one is a home that needs nothing, priced with no repairs. */
export const HOME_LEVEL_LABEL: Record<RepairLevel, string> = { light: "Move-in ready", medium: "Needs work", heavy: "Full gut" };
export const levelLabel = (level: RepairLevel, mode?: string | null) => (mode === "homebuyer" ? HOME_LEVEL_LABEL : REPAIR_LEVEL_LABEL)[level];

const BID = /^Repairs set to your contractor's bid/;
type Ev = { kind?: string | null; body: string | null; created_at: string };

/** Has the user seen the house? Photos on the deal, or the "walked it or have photos" check. */
export function conditionSeen(d: { photoCount: number }, events: Ev[]): { seen: boolean; how: string } {
  if (d.photoCount > 0) return { seen: true, how: `${d.photoCount} photo${d.photoCount === 1 ? "" : "s"} on the deal` };
  const walked = events.find((e) => (e.body ?? "").startsWith("Checked in person"));
  if (walked) return { seen: true, how: "you walked it or have photos" };
  if (events.some((e) => BID.test(e.body ?? ""))) return { seen: true, how: "you have a contractor's bid" };
  return { seen: false, how: "" };
}

/** The level the deal may use: what the user picked once they've seen the house, a full gut until then. */
export function allowedLevel(chosen: RepairLevel, seen: boolean): { level: RepairLevel; held: boolean; why: string } {
  if (chosen === DEFAULT_REPAIR_LEVEL || seen) return { level: chosen, held: false, why: "" };
  return { level: DEFAULT_REPAIR_LEVEL, held: true, why: "Add photos or walk the house first. Until then repairs stay priced as a full gut." };
}

/** Repairs and max offer at a level, from the deal's saved value and the desk's own repair prices and buy box. */
export function repriceForLevel(
  d: { address: string; zip: string | null; sqft: number | null; yearBuilt: number | null; arvLow: number | null; arvHigh: number | null; comps: number },
  profile: BuyBoxProfile,
  level: RepairLevel,
): { rehab: number; maxOffer: number; fee: number } | null {
  if (!d.sqft || d.arvLow == null) return null;
  const o = offerFromShared(
    { address: d.address, zip: d.zip ?? "", sqft: d.sqft, yearBuilt: d.yearBuilt, lowArv: d.arvLow, highArv: d.arvHigh ?? d.arvLow, comps: d.comps, buyersNearby: 0, topBuyer: null },
    boxFromProfile(profile, level),
  );
  return { rehab: o.rehab, maxOffer: o.maxOffer, fee: o.fee };
}

const money = (n: number) => `$${Math.round(n).toLocaleString("en-US")}`;
/** Activity-log line for a level change. Also how an earlier approval is known to be out of date. */
export const repairsLine = (level: RepairLevel, how: string, rehab: number, maxOffer: number) =>
  `Repairs set to ${REPAIR_LEVEL_LABEL[level].toLowerCase()} (${how}): ${money(rehab)}. Max offer now ${money(maxOffer)}; approve it again before any offer.`;

/**
 * Repairs as the contractor bid them (Dec 30: the AI test user's contractor said $34,500 where the desk could only say
 * $61,000). The bid replaces the per-square-foot figure for this house; the formula and the approval step are the same.
 */
export function repriceForBid(d: { arvLow: number | null }, profile: BuyBoxProfile, bid: number): { rehab: number; maxOffer: number; fee: number } | null {
  if (d.arvLow == null || !Number.isFinite(bid) || bid < 0) return null;
  const rehab = Math.round(bid);
  const o = maxOffer(d.arvLow, rehab, boxFromProfile(profile));
  return { rehab, maxOffer: o.maxOffer, fee: o.fee };
}
/** Activity-log line for a bid. It starts like `repairsLine`, so an earlier approval stops counting. */
export const bidLine = (bid: number, maxOffer: number) => `Repairs set to your contractor's bid: ${money(bid)}. Max offer now ${money(maxOffer)}; approve it again before any offer.`;

/**
 * The approval that still counts: the latest "Max offer approved" / "Offer range approved" made after the last
 * repairs change. Null when there's none, so the MAO gate asks again.
 */
export function currentApproval<E extends Ev>(events: E[]): E | null {
  const sorted = [...events].sort((x, y) => y.created_at.localeCompare(x.created_at));
  for (const e of sorted) {
    const b = e.body ?? "";
    if (b.startsWith("Repairs set to")) return null;
    if (e.kind === "offer" && (b.startsWith("Max offer approved") || b.startsWith("Offer range approved"))) return e;
  }
  return null;
}
