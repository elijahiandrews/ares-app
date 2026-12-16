/**
 * Buyer intros (Buyer Engine Spec §5-6, Phase 2a; Acq.Desk Pro, Wholesaler mode; 2026-12-16, migration 0048).
 * When a deal is under contract, rank the buyers on the user's own list who have an email, draft one short personal
 * email per buyer built on what that buyer really bought (county deeds), and sort the replies. Pure: nothing here sends.
 * The user approves the batch, then sends each one (mail app now; connected Gmail in Phase 2b).
 *
 * Rules kept: first contact is email only, with the sender's name and physical address, an honest subject and a working
 * way to stop (CAN-SPAM); no seller name or contact in the email; only deals under contract or later go out.
 */
import { buyerFit, type BuyerPurchase, type InferredBuyBox } from "./buyerEngine";

const money = (n: number) => "$" + Math.round(n).toLocaleString("en-US");

/** A buyer on the user's list, with what the county deeds say they bought (when the contact came from Find buyers). */
export interface IntroContact {
  id: string;
  name: string;
  email: string | null;
  doNotContact: boolean;
  /** The user's own notes on where and up to what price they buy. */
  zips: string[];
  maxPrice: number | null;
  /** From market_buyers, when linked. */
  box?: InferredBuyBox | null;
  purchases?: BuyerPurchase[];
}

export interface IntroDeal {
  address: string;
  zip: string | null;
  city?: string | null;
  sqft: number | null;
  yearBuilt?: number | null;
  arvLow: number | null;
  arvHigh: number | null;
  rehab: number | null;
  /** What the buyer pays: contract price plus the assignment fee. */
  price: number;
  link: string | null;
  closeType: "assignment" | "double_close";
  stage: string;
}

export interface Sender {
  name: string;
  /** A physical mailing address (street or PO box), required by CAN-SPAM. */
  address: string;
}

/** Stages a deal can be in for intros to go out: under contract or later, never before. */
export const INTRO_STAGES = ["under_contract", "marketing", "assigned"] as const;
export const introStageOk = (stage: string) => (INTRO_STAGES as readonly string[]).includes(stage);

/** Intros each desk may send in a day (app_config.intros_daily overrides it in the database). */
export const INTROS_PER_DAY = 100;

export interface RankedIntro {
  contact: IntroContact;
  score: number;
  why: string;
  /** Why this buyer can't get an intro (no email, asked not to be contacted). Null when they can. */
  blocked: string | null;
}

/**
 * Best-fit buyers on the user's list for this deal, best first. A buyer linked to county deeds is scored on their real
 * buy box (ZIPs, price band, how recently they bought); one the user added by hand on the ZIPs and top price the user
 * gave. Buyers with no email or marked do-not-contact are listed last with the reason, never drafted.
 */
export function rankIntroBuyers(deal: Pick<IntroDeal, "zip" | "price">, contacts: IntroContact[], today = new Date(), top = 10): RankedIntro[] {
  const zip = deal.zip ?? "";
  const ranked = contacts.map((c): RankedIntro => {
    let score = 0;
    const why: string[] = [];
    if (c.box) {
      const f = buyerFit(c.box, { zips: zip ? [zip] : [], priceMin: deal.price * 0.8, priceMax: deal.price * 1.2 }, today);
      score = f.score;
      why.push(...f.why);
      const here = (c.purchases ?? []).filter((p) => p.zip === zip).length;
      if (here) why.unshift(`${here} buy${here === 1 ? "" : "s"} in ${zip} on record`);
    } else {
      if (zip && c.zips.includes(zip)) {
        score += 50;
        why.push(`buys in ${zip} (your notes)`);
      } else if (!c.zips.length) score += 20;
      if (c.maxPrice == null || c.maxPrice >= deal.price) {
        score += 30;
        if (c.maxPrice != null) why.push(`pays up to ${money(c.maxPrice)} (your notes)`);
      }
    }
    const blocked = c.doNotContact ? "Asked not to be contacted" : !c.email ? "No email yet" : null;
    return { contact: c, score: Math.min(100, score), why: why.join(" · ") || "On your buyer list", blocked };
  });
  return ranked
    .sort((a, b) => Number(!!a.blocked) - Number(!!b.blocked) || b.score - a.score || a.contact.name.localeCompare(b.contact.name))
    .slice(0, Math.max(top, ranked.filter((r) => r.blocked).length + top));
}

/** "Lincoln Rd" from "1234 LINCOLN RD", title-cased, for a human sentence. */
function street(address: string): string {
  const s = address.replace(/^\d+[a-z]?\s+/i, "").trim();
  return s.toLowerCase().replace(/\b\w/g, (m) => m.toUpperCase());
}

function greeting(name: string): string {
  // a company name stays whole; a person's first name only
  if (/\b(llc|inc|corp|co|company|properties|holdings|group|trust|investments?|homes|capital|realty|partners|ventures)\b/i.test(name)) return `Hi ${name.trim()} team,`;
  const first = name.trim().split(/\s+/)[0] ?? "";
  return first ? `Hi ${first.charAt(0).toUpperCase()}${first.slice(1).toLowerCase()},` : "Hi,";
}

/** The one line that makes the email personal: what this buyer bought near this house, from the deeds. */
export function personalLine(c: IntroContact, deal: Pick<IntroDeal, "zip" | "address">, today = new Date()): string | null {
  const since = new Date(today);
  since.setUTCFullYear(since.getUTCFullYear() - 1);
  const recent = (c.purchases ?? []).filter((p) => (p.parcels ?? 1) === 1 && new Date(p.saleDate) >= since);
  const here = recent.filter((p) => deal.zip && p.zip === deal.zip);
  if (here.length) {
    const sameStreet = here.find((p) => street(p.address) === street(deal.address));
    if (sameStreet) return `County records show you bought on ${street(deal.address)} this past year. This one is on the same street.`;
    return `County records show you bought ${here.length === 1 ? "a house" : `${here.length} houses`} in ${deal.zip} this past year, including one on ${street(here[0].address)}.`;
  }
  if (recent.length) return `County records show you've bought ${recent.length === 1 ? "a house" : `${recent.length} houses`} nearby this past year.`;
  if (deal.zip && c.zips.includes(deal.zip)) return `You told me you buy in ${deal.zip}.`;
  return null;
}

/** The stop line: a link when there is one, and a reply that works either way. */
export function stopLine(unsubscribeUrl: string | null): string {
  return unsubscribeUrl
    ? `Not for you? Reply STOP or use this link and I won't send you deals again: ${unsubscribeUrl}`
    : "Not for you? Reply STOP and I won't send you deals again.";
}

/**
 * One intro email. Honest subject (what it is, where, the price); the house's facts with their source; how it closes;
 * the sender's name and physical address; a way to stop. No seller details, no pressure, no invented numbers.
 */
export function introDraft(c: IntroContact, deal: IntroDeal, sender: Sender, unsubscribeUrl: string | null, today = new Date()): { subject: string; body: string } {
  const where = `${street(deal.address)}${deal.zip ? `, ${deal.zip}` : ""}`;
  const subject = `Off-market house under contract: ${where}, ${money(deal.price)}`;
  const facts = [
    deal.sqft ? `${deal.sqft.toLocaleString("en-US")} sq ft${deal.yearBuilt ? `, built ${deal.yearBuilt}` : ""}` : null,
    deal.arvLow != null && deal.arvHigh != null ? `Fixed-up value ${money(deal.arvLow)}-${money(deal.arvHigh)}, from recent renovated county sales nearby` : null,
    deal.rehab != null ? `Repairs estimated at about ${money(deal.rehab)} (walk it and judge for yourself)` : null,
    `Your price: ${money(deal.price)}`,
    deal.closeType === "assignment" ? "Closes by assignment of my purchase contract, through title" : "Closes as a double close through title",
  ].filter((x): x is string => !!x);
  const personal = personalLine(c, deal, today);
  const body = [
    greeting(c.name),
    "",
    [personal, `I have a house under contract at ${deal.address}${deal.zip ? ` (${deal.zip})` : ""} and thought it might fit what you buy.`].filter(Boolean).join(" "),
    "",
    ...facts.map((f) => `- ${f}`),
    deal.link ? `\nPhotos and details: ${deal.link}` : "",
    "",
    "If you want to walk it or see the numbers, just reply.",
    "",
    sender.name,
    sender.address,
    "",
    stopLine(unsubscribeUrl),
  ]
    .filter((l, i, a) => !(l === "" && a[i - 1] === ""))
    .join("\n");
  return { subject, body };
}

/** What a buyer's reply means (Buyer Engine Spec §6). STOP and its kin always win. */
export type BuyerReplyKind = "stop" | "text_me" | "interested" | "send_me_deals" | "change_buy_box" | "not_interested" | "unclear";

const STOP = /\b(stop|unsubscribe|remove me|take me off|opt[\s-]?out|quit|end|revoke|cancel|do not (contact|email|send)|don'?t (contact|email|send))\b/i;
const TEXT = /\b(text me|send (me )?a text|txt me|text (is|works) (better|best)|my cell is|you can text)\b/i;
const NOT = /\b(not interested|no thanks|no thank you|pass(ing)?\b|i'?ll pass|not for me|too (far|high|much|expensive|rough)|out of my area|not my area|no interest)\b/i;
const YES = /\b(interested|i'?ll take it|i want it|send (me )?(the )?(address|details|photos|pics|numbers)|can i (see|walk)|when can i|let'?s (walk|see|do)|still available|is it available|what'?s the lockbox|book a walk|walk ?through)\b/i;
const MORE = /\b(send (me )?(more )?deals|keep me (posted|in mind)|add me|put me on your list|what else (do you have|you got)|anything else)\b/i;
const BOX = /\b(i (only )?buy (in|around|under|over|between)|looking for|my (buy box|criteria|range)|only (in|under|over)|budget (is|of)|max (is|of)|up to \$?\d)/i;

export function buyerReplyKind(text: string): BuyerReplyKind {
  const t = String(text ?? "").trim();
  if (!t) return "unclear";
  if (STOP.test(t)) return "stop";
  if (TEXT.test(t)) return "text_me";
  if (NOT.test(t)) return "not_interested";
  if (YES.test(t)) return "interested";
  if (BOX.test(t)) return "change_buy_box";
  if (MORE.test(t)) return "send_me_deals";
  return "unclear";
}

/** One line for each kind, saying what Acq.Desk will do with it. */
export function replyAction(kind: BuyerReplyKind): string {
  switch (kind) {
    case "stop":
      return "Marked do-not-contact on every channel. No more deals go to them.";
    case "text_me":
      return "They asked for texts: saved as their text opt-in, with this reply as the proof.";
    case "interested":
      return "Interested in this deal. Reply to set up a walk-through.";
    case "send_me_deals":
      return "Wants more deals. They stay on your list for the next one.";
    case "change_buy_box":
      return "They described what they buy. Update their ZIPs or top price on Contacts.";
    case "not_interested":
      return "Passed on this one. They stay on your list for the next deal.";
    default:
      return "Saved. Read it and decide what to do next.";
  }
}

/** Mail-app link for one approved intro (Phase 2a: the user's own mail app sends it). */
export function mailtoLink(to: string, subject: string, body: string): string {
  return `mailto:${encodeURIComponent(to)}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
}
