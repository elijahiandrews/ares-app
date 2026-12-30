/**
 * Reaching the owner (from the retired Detroit desk's Envoy, Elijah Dec 7: "the app replaces the desk").
 * Two pieces, both drafts the user acts on; nothing here sends anything:
 * - a 4-touch seller email sequence (first touch, a bump at 3 days, a new angle at 7, "close your file?" at 14),
 *   each one opened in the user's own mail app and sent by the user;
 * - a short call script for the lead.
 *
 * Rules that never bend here:
 * - No price, offer, range or value in writing to a seller. Every email is checked (`hasNumberForSeller`).
 * - The call script names a number only after the user approved the max offer, and never above it.
 * - Every email ends with a stop line and the sender's physical address (CAN-SPAM).
 * - Openers use public-record facts only (ownership, distance, vacancy) and never mention tickets, taxes,
 *   condition notices or anything about who lives nearby (fair housing).
 */

import { cityForZip } from "./place";

export type OutreachMode = "investor" | "wholesaler" | "homebuyer";

export interface OutreachLead {
  address: string;
  /** City for the email text. Left out, it comes from the ZIP; with neither, the email names no city. */
  city?: string | null;
  zip?: string | null;
  /** County owner name as recorded (used only to tell a company from a person). */
  owner?: string | null;
  /** The seller's name if the user saved one on the deal (People). */
  sellerName?: string | null;
  /** Scout's signals: out_of_state, absentee, long_held, blight, vacant, land_bank. */
  signals?: string[];
}

export interface OutreachSender {
  /** The user's name as it should sign the email. */
  name: string | null;
  phone?: string | null;
  /** Physical mailing address (required in every commercial email). */
  address: string | null;
}

export interface SellerEmail {
  touch: 1 | 2 | 3 | 4;
  /** Days after the first touch. */
  day: number;
  subject: string;
  body: string;
}

export const SELLER_TOUCH_DAYS = [0, 3, 7, 14] as const;
export const SELLER_STOP_LINE = "Reply STOP and I won't contact you again.";

const COMPANY = /\b(LLC|L L C|INC|CORP|CORPORATION|LP|LLP|LTD|TRUST|HOLDINGS|PROPERTIES|INVESTMENTS|COMPANY|CO|BANK|ESTATE OF)\b/i;

const title = (s: string) => s.toLowerCase().replace(/\b([a-z])/g, (m) => m.toUpperCase());

/** "Hi Maria," when the user saved the seller's name; "Hello," otherwise (county names are often "LAST, FIRST" or a company). */
export function greeting(lead: OutreachLead): string {
  const n = (lead.sellerName ?? "").trim();
  if (n && !/^OWNER\b/i.test(n) && !COMPANY.test(n)) { // "Owner", "Owner name not published": no name to greet
    const first = n.includes(",") ? n.split(",")[1]?.trim().split(/\s+/)[0] : n.split(/\s+/)[0];
    if (first && /^[A-Za-z'-]{2,}$/.test(first)) return `Hi ${title(first)},`;
  }
  return "Hello,";
}

/** The street line for a subject: "1234 Test St". */
export function streetLine(address: string): string {
  return title(address.split(",")[0].trim());
}

/** Whether Envoy may draft outreach to this owner at all, and why not. */
export function outreachAllowed(lead: OutreachLead): { ok: boolean; why: string } {
  if ((lead.signals ?? []).includes("land_bank") || /\bLAND BANK\b/i.test(lead.owner ?? ""))
    return { ok: false, why: "A land bank sells through its own listing and application, not by email. Apply on its site." };
  return { ok: true, why: "" };
}

/** One honest line from the public record, or nothing. Never tickets, taxes or condition notices. */
export function openerLine(lead: OutreachLead): string | null {
  const s = new Set(lead.signals ?? []);
  if (s.has("out_of_state")) return "If owning it from out of state has become more work than it's worth, I can make it simple.";
  if (s.has("vacant")) return "If the house is sitting empty right now, I can take it as it is.";
  if (s.has("absentee")) return "If it's a rental or a house you don't live in anymore and you're ready to be done with it, I can make it simple.";
  if (s.has("long_held")) return "If you've owned it a long time and are thinking about what's next, I'd be glad to talk.";
  return null;
}

/** A dollar amount, a "k" price, or words that put a number on the house. Sellers never get these in writing. */
export function hasNumberForSeller(text: string): boolean {
  return /\$\s?\d|\b\d{2,3}\s?k\b|\b\d{1,3}(,\d{3})+\b|\b(offer of|pay you|worth about|valued at|price of)\b/i.test(text);
}

function footer(sender: OutreachSender): string {
  const lines = [sender.name?.trim() || "", sender.phone?.trim() || "", sender.address?.trim() || ""].filter(Boolean);
  return `${lines.join("\n")}\n\n${SELLER_STOP_LINE}`;
}

/** What the sender has to fill in before Envoy can draft: name and physical address. */
export function senderMissing(sender: OutreachSender): string[] {
  const out: string[] = [];
  if (!sender.name?.trim()) out.push("your name");
  if (!sender.address?.trim()) out.push("your mailing address");
  return out;
}

/** The 4-touch sequence for one house. Pure; the app opens each one in the user's mail app. */
export function sellerEmails(lead: OutreachLead, sender: OutreachSender, mode: OutreachMode = "investor"): SellerEmail[] {
  const street = streetLine(lead.address);
  const city = title((lead.city ?? "").trim() || cityForZip(lead.zip) || "");
  const inCity = city ? `in ${city}` : "in the area";
  const hi = greeting(lead);
  const me = sender.name?.trim() ? `My name is ${sender.name.trim()}.` : "";
  const what =
    mode === "wholesaler"
      ? `I'm a local real estate investor. I put houses ${inCity} under contract as they are, and we close through a title company on your timeline. No repairs, no cleaning, no agent fees.`
      : `I'm a local investor and I buy houses ${inCity} as they are, for myself. No repairs, no cleaning, no agent fees, and we close through a title company on your timeline.`;
  const opener = openerLine(lead);
  const foot = footer(sender);
  const call = sender.phone?.trim() ? `Reply here or call me at ${sender.phone.trim()}.` : "Just reply here.";
  const remote = (lead.signals ?? []).includes("out_of_state");

  const t1 = [hi, "", `${me} ${what}`.trim(), opener ?? "", "", `Would you consider an offer on ${street} if it was simple?`, call, "", foot]
    .filter((l, i, a) => !(l === "" && a[i - 1] === ""))
    .join("\n");
  const t2 = [hi, "", `Just making sure my note about ${street} reached you. If you'd ever consider selling it as it is, I'd be glad to talk.`, call, "", foot].join("\n");
  const angle = remote
    ? `${city ? `No need to come back to ${city}` : "No need to come back for it"}: everything can be done by phone, email and a mobile notary, and the title company handles the closing.`
    : (lead.signals ?? []).includes("vacant")
      ? "Empty houses cost money every month in insurance, utilities and upkeep. If you'd rather be done with that, I can move quickly."
      : "If timing matters, I can close in as little as a couple of weeks, or later if you need more time to move.";
  const t3 = [hi, "", `A different thought on ${street}. ${angle}`, "", `Is selling it something you'd consider?`, call, "", foot].join("\n");
  const t4 = [hi, "", `I haven't heard back about ${street}, so I'll assume now isn't the right time. Should I close your file?`, "If anything changes, my door is open.", "", foot].join("\n");

  return [
    { touch: 1, day: SELLER_TOUCH_DAYS[0], subject: street, body: t1 },
    { touch: 2, day: SELLER_TOUCH_DAYS[1], subject: `Re: ${street}`, body: t2 },
    { touch: 3, day: SELLER_TOUCH_DAYS[2], subject: street, body: t3 },
    { touch: 4, day: SELLER_TOUCH_DAYS[3], subject: `Close your file on ${street}?`, body: t4 },
  ];
}

/** Activity-log line when the user marks a touch sent; also how the sequence's progress is read back. */
export const sentLine = (touch: number) => `Seller email ${touch} of 4 sent`;
const SENT = /^Seller email (\d) of 4 sent/;
export const STOPPED_LINE = "Seller email sequence stopped";

/**
 * Where the sequence stands, from the deal's activity log.
 * Stops for good on a reply, a "stopped" line or do-not-contact; otherwise the next touch is due `day` days after touch 1.
 */
export function sequenceState(
  events: { body: string | null; created_at: string }[],
  opts: { stopped?: boolean; today?: Date } = {},
): { sent: number; next: 1 | 2 | 3 | 4 | null; dueAt: Date | null; done: boolean; why: string } {
  const today = opts.today ?? new Date();
  if (opts.stopped || events.some((e) => (e.body ?? "").startsWith(STOPPED_LINE)))
    return { sent: 0, next: null, dueAt: null, done: true, why: "Stopped: the owner replied or asked not to be contacted." };
  const sent = events
    .map((e) => ({ n: Number((e.body ?? "").match(SENT)?.[1] ?? 0), at: new Date(e.created_at) }))
    .filter((x) => x.n > 0);
  const last = Math.max(0, ...sent.map((x) => x.n));
  if (last >= 4) return { sent: 4, next: null, dueAt: null, done: true, why: "All 4 emails sent. Envoy moves this owner to a slower follow-up." };
  const next = (last + 1) as 1 | 2 | 3 | 4;
  const first = sent.find((x) => x.n === 1)?.at;
  const dueAt = next === 1 || !first ? today : new Date(first.getTime() + SELLER_TOUCH_DAYS[next - 1] * 86400000);
  return { sent: last, next, dueAt, done: false, why: "" };
}

export interface CallScript {
  goal: string;
  opener: string;
  questions: string[];
  answers: { q: string; a: string }[];
  /** Shown to the user only: the ceiling for this call, or why there's no number yet. */
  numberRule: string;
}

/**
 * The call sheet's script. `approvedMax` is the user's approved max offer (null when not approved).
 * The script never puts a number above it and gives none without it.
 */
export function callScript(
  lead: OutreachLead,
  opts: { mode?: OutreachMode; approvedMax?: number | null; verdict?: "GO" | "VERIFY" | "PASS" | string | null; callerName?: string | null; /** Nobody has seen the house yet: what the max offer would be with lighter repairs (unseen.ts). */ unseen?: { medium: number; light: number } | null } = {},
): CallScript {
  const mode = opts.mode ?? "investor";
  const street = streetLine(lead.address);
  const name = opts.callerName?.trim() ? `this is ${opts.callerName.trim()}` : "I'm a local investor";
  const hi = greeting(lead).replace(/,$/, "");
  const reason = openerLine(lead);
  const buys = mode === "wholesaler" ? "I put houses under contract as they are" : "I buy houses as they are, for myself";
  const approved = opts.approvedMax != null && opts.approvedMax > 0 && opts.verdict !== "VERIFY";
  const money = (n: number) => `$${Math.round(n).toLocaleString("en-US")}`;
  // the full gut ceiling can be far under what they want, and a first number that low ends the call (AI test user, day 7)
  const lighter = approved && opts.unseen && opts.unseen.medium > opts.approvedMax! ? opts.unseen : null;
  return {
    goal: lighter
      ? "Hear their price first, then book a walkthrough. Your number can go up once you've seen the house."
      : approved
      ? `Make an offer at or under your approved max offer (${money(opts.approvedMax!)}) and book a walkthrough.`
      : "Find out why they'd sell and when, then book a walkthrough.",
    opener: `${hi}, ${name}. I'm calling about your house on ${street}. ${buys}: no repairs, no agent fees, and we close through a title company. ${reason ? reason + " " : ""}Would you ever consider an offer if it was simple?`,
    questions: [
      "What shape is the house in? Anything that needs work: roof, furnace, water, electrical?",
      "If you sold, when would you want to be done?",
      "What would you need to walk away happy?",
      "Is anyone else on the title who'd need to agree?",
    ],
    answers: [
      {
        q: "How did you get my number?",
        a: "Your name is on the public property record for the house, and I looked up a way to reach you. If you'd rather I not call again, I'll take you off my list right now.",
      },
      {
        q: "What's your offer?",
        a: lighter
          ? `"I'd want to see the house before I give you a number, so I'm fair to you. What would you need to walk away happy?" If their price is at or under ${money(opts.approvedMax!)}, you can agree by phone. If it's higher, don't say a number yet: book the walkthrough.`
          : approved
          ? `Say a number by phone, starting lower than your ceiling. Never above ${money(opts.approvedMax!)}. Then: "I'd want to walk through it before we put it in writing. When could I come by?"`
          : "\"I'd want to see the house before I give you a real number, so I'm not guessing. When could I come by?\" (No number yet: approve your max offer on the deal first.)",
      },
      ...(mode === "wholesaler"
        ? [{ q: "Are you going to live there?", a: "Be straight with them: you may assign the contract to another investor or close and resell. Closer's checklist has your state's wholesaling rules." }]
        : []),
      {
        q: "I'm not interested.",
        a: "\"No problem at all. Would it be all right if I checked back in a few months?\" If they say no, mark them do-not-contact.",
      },
    ],
    numberRule: approved
      ? `Ceiling for this call: ${money(opts.approvedMax!)} (your approved max offer). Say it only by phone.${lighter ? ` It assumes a full gut. Once you've seen the house it could be about ${money(lighter.medium)} with medium repairs, or ${money(lighter.light)} with light ones; set the repairs on the deal and approve it again before you go above it.` : ""}`
      : opts.verdict === "VERIFY"
        ? "No number yet: Analyst needs you to see the house first."
        : "No number yet: approve your max offer on this deal first.",
  };
}
