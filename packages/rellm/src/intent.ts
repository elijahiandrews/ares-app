// What a seller's (or buyer's) reply means, rules only. Used to sort replies before Envoy drafts an answer.
import { keyword } from "../../engine/src/sms";

export type Intent = "stop" | "wrong_person" | "price_ask" | "not_now" | "interested" | "unclear";

/**
 * Order matters: an opt-out always wins, then a wrong person, then a price question.
 * Opt-outs count when the whole text is a carrier keyword (all seven standard words, via `keyword`) or when the
 * person plainly asks not to be contacted ("stop texting me", "take me off your list").
 */
export function replyIntent(text: string): Intent {
  const raw = text.trim();
  if (keyword(raw) === "stop") return "stop";
  const t = ` ${raw.toLowerCase().replace(/[’']/g, "'").replace(/\s+/g, " ")} `;
  if (/\b(stop (texting|contacting|messaging|calling)|don't (text|contact|message|call) me|do not (text|contact|message|call)|take me off|remove (me|my number)|lose my number|leave me alone|unsubscribe|opt me out)\b/.test(t)) return "stop";
  if (/\b(wrong (number|person)|not the owner|don't own|do not own|never owned|sold it|already sold|isn't mine|is not mine|no longer own|you have the wrong)\b/.test(t)) return "wrong_person";
  if (/\b(how much|what('s| is| would| will)? (your|the|you) (offer|price|pay)|what would you (pay|offer|give)|make (me )?an offer|send (me )?(an |your )?offer|cash offer|what are you offering|your best (price|offer)|name your price)\b/.test(t) || /\$\s?\d/.test(t)) return "price_ask";
  if (/\b(not (right )?now|maybe later|not ready|next (year|month|spring|summer)|in a (few|couple) (months|weeks)|call (me )?(back )?(later|in)|not at this time|after the holidays|some ?day)\b/.test(t)) return "not_now";
  if (/\b(yes|yeah|yep|sure|interested|call me|give me a call|let's talk|tell me more|i'd consider|i might sell|open to (it|offers)|maybe|thinking about selling|i want to sell|willing to sell)\b/.test(t)) return "interested";
  return "unclear";
}

export const INTENT_LABEL: Record<Intent, string> = {
  stop: "Asked not to be contacted: opted out",
  wrong_person: "Wrong person or no longer the owner",
  price_ask: "Asking for a price: call them, numbers go by phone only",
  not_now: "Not now: set a follow-up",
  interested: "Interested: call them",
  unclear: "Unclear: read it yourself",
};
