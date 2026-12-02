// Texting rules shared by the server (messages, telnyx-hook, dialpad-hook) and tested here.
// Pure functions only: no network, no database.

export type Keyword = "stop" | "start" | "help" | null;

/** Shown before a text goes out. There is no Do Not Call scrub in this build. */
export const DNC_WARNING = "Check your Do Not Call list before you text. Acq. Desk AI does not scrub numbers against it.";

/** Compare two strings without stopping at the first difference. */
export function constantTimeEqual(a: string, b: string): boolean {
  const enc = new TextEncoder();
  const x = enc.encode(a);
  const y = enc.encode(b);
  const n = Math.max(x.length, y.length, 1);
  let diff = x.length === y.length ? 0 : 1;
  for (let i = 0; i < n; i++) diff |= (x[i] ?? 0) ^ (y[i] ?? 0);
  return diff === 0;
}

/** Carrier-standard keywords (CTIA). Only the whole message counts: "stop by tomorrow?" is not an opt-out. */
export function keyword(text: string): Keyword {
  const t = text.trim().replace(/[.!\s]+$/g, "").trim().toLowerCase();
  if (/^(stop|stopall|stop all|unsubscribe|cancel|end|quit|opt out|optout|opt-out|remove me|revoke)$/.test(t)) return "stop";
  // "yes" is NOT here: a "yes" to an old question must never re-subscribe someone who said STOP.
  if (/^(start|unstop|subscribe|opt in|optin|opt-in)$/.test(t)) return "start";
  if (/^(help|info)$/.test(t)) return "help";
  return null;
}

export const STOP_LINE = "Reply STOP to opt out.";
export const MAX_TEXT = 1600; // carriers split long texts; past this most drop them

/** Does the message already tell them how to opt out? */
export const hasOptOut = (body: string) => /\bstop\b/i.test(body);

/** The first text in a conversation tells them how to opt out (10DLC rule). Later texts go as written. */
export function withOptOut(body: string, firstInThread: boolean): string {
  const b = body.trim();
  if (!firstInThread || hasOptOut(b)) return b;
  return `${b}\n${STOP_LINE}`;
}

/** The standard HELP answer: who is texting and how to stop. Drafted for the user to send. */
export const helpReply = (sender: string | null) =>
  `${sender ? `This is ${sender}` : "You're getting texts from a real estate investor"} about a property. Reply STOP to opt out. Msg & data rates may apply.`;

export type Delivery = "delivered" | "failed" | "sent" | null;

/**
 * A provider's delivery result in our words. Telnyx: delivered, delivery_failed, sending_failed,
 * delivery_unconfirmed, sent, queued. Dialpad: delivered, failed, undelivered, sent.
 * "Unconfirmed" means the carrier never answered: it stays "sent", not "delivered".
 */
export function deliveryStatus(result: string): Delivery {
  const r = result.trim().toLowerCase();
  if (!r) return null;
  if (/unconfirmed/.test(r)) return "sent";
  if (/fail|undeliver|reject|expired|blocked/.test(r)) return "failed";
  if (/^delivered$|delivery_success|^delivered_/.test(r) || r === "delivered") return "delivered";
  if (/^sent$/.test(r)) return "sent";
  return null;
}

export interface SendProblem {
  /** What the user reads under the text. */
  message: string;
  /** Try again later instead of failing (rate limits, outages). */
  retry: boolean;
  /** The number said STOP at the carrier: mark the conversation opted out. */
  optedOut?: boolean;
  /** The user's own line is the problem (not registered, bad key): stop sending their other texts this run. */
  lineProblem?: boolean;
}

/** Turn a provider error (HTTP status, error code, text) into plain English and a next step. */
export function sendProblem(status: number, detail: string, code?: string | number | null): SendProblem {
  const d = `${code ?? ""} ${detail}`.toLowerCase();
  if (status === 0 || status >= 500) return { message: "The texting service didn't answer. It will try again in a minute.", retry: true };
  if (status === 429 || /too many|rate limit|throttl|exceeded.*limit|limit.*exceeded/.test(d)) return { message: "Sending limit reached. It will try again in a minute.", retry: true };
  if (String(code) === "40300" || /opted.?out|stop message|unsubscribed|blocked due to stop/.test(d)) return { message: "They replied STOP to this number, so carriers block texts to them.", retry: false, optedOut: true };
  // Telnyx 10039 / "account level": the account is still on Telnyx's starter level, which can't text most numbers
  if (String(code) === "10039" || /account level|not permitted at this account|verified (destination|number)|unverified/.test(d))
    return { message: "Texting isn't fully switched on for your number yet (carrier account verification pending). Tap Retry once it's on.", retry: false, lineProblem: true };
  if (/10dlc|campaign|not registered|unregistered|registration|brand/.test(d))
    return { message: "Your texting number isn't approved for business texting (10DLC) yet. Carriers block texts until it is.", retry: false, lineProblem: true };
  if (status === 401 || status === 403 || /unauthori[sz]ed|forbidden|api key/.test(d)) return { message: `The texting account needs attention${detail ? ` (${detail.slice(0, 100)})` : ""}. Tap Retry once it's fixed.`, retry: false, lineProblem: true };
  if (/landline|not sms.?capable|not.*mobile|invalid.*(destination|to number|phone)|unreachable|not in service|not routable|unallocated/.test(d))
    return { message: "That number can't get texts (a landline, or not in service). Try calling instead.", retry: false };
  if (/spam|filtered|content|blocked/.test(d)) return { message: "The carrier blocked this text as possible spam. Try shorter, plainer wording without links.", retry: false };
  return { message: `The carrier didn't take it${detail ? `: ${detail.slice(0, 140)}` : "."}`, retry: false };
}

/** Who the user is texting, which changes what Envoy may say. */
export type Counterpart = "seller" | "buyer" | "other";

export interface ReplyFacts {
  address?: string | null;
  /** Only ever given for buyers: the price the user is asking a buyer. Never an offer to a seller. */
  askingPrice?: number | null;
  shareLink?: string | null;
}

const money = (n: number) => `$${Math.round(n).toLocaleString("en-US")}`;

/**
 * Envoy's rules-only reply, used when the AI isn't available. Sellers never get a number by text:
 * offers are given by phone, after the user approves their max offer.
 */
export function fallbackReply(last: string, who: Counterpart, facts: ReplyFacts | null): string {
  const t = ` ${last.toLowerCase().replace(/[^a-z0-9$' ]+/g, " ")} `;
  const has = (re: RegExp) => re.test(t);
  const where = facts?.address ? ` ${facts.address}` : " the house";
  if (keyword(last) === "help") return helpReply(null);
  if (has(/\b(not interested|no thanks|no thank you|not selling|wrong number|leave me alone|don't text|dont text)\b/))
    return who === "seller" ? `Understood, thanks for letting me know. I won't bother you again.` : `No problem, thanks for the quick reply.`;
  if (who === "seller") {
    if (has(/\b(how much|price|offer|number|cash|pay|worth|value)\b|\$/)) return `I'd rather go over numbers on a quick call so I get the details right. What's a good time today or tomorrow?`;
    if (has(/\b(call|phone|talk)\b/)) return `Sounds good. What time works best for a quick call?`;
    if (has(/\b(who is this|who's this|whos this|how did you get)\b/)) return `Sorry for the confusion. I buy houses in the area and reached out about${where}. Happy to stop texting if you'd like.`;
    if (has(/\b(yes|yeah|yep|sure|maybe|interested|possibly|depends)\b/)) return `Great. A few quick questions so I can make a fair offer: what shape is it in, and is anyone living there now?`;
    return `Thanks for getting back to me. Would a quick call work to talk about${where}?`;
  }
  if (has(/\b(walk|walkthrough|see it|showing|tour|look at|access|lockbox)\b/)) return `Happy to get you in${facts?.address ? ` at ${facts.address}` : ""}. What day and time works for a walkthrough?`;
  if (has(/\b(price|how much|best|lowest|number|offer)\b|\$/))
    return facts?.askingPrice ? `I'm at ${money(facts.askingPrice)}${facts.address ? ` on ${facts.address}` : ""}. What number works for you?` : `What number works for you? I'll see what I can do.`;
  if (has(/\b(comps?|arv|repairs?|rehab|photos?|pics?)\b/)) return facts?.shareLink ? `Comps, repairs and photos are here: ${facts.shareLink}` : `I'll send over the comps and repair estimate shortly.`;
  if (has(/\b(yes|yeah|yep|sure|interested|details|info|more|send)\b/)) return facts?.shareLink ? `Great. Everything's here: ${facts.shareLink}. Want to set a walkthrough?` : `Great, I'll send the details over. Want to set a walkthrough?`;
  if (has(/\b(no|nope|pass)\b/)) return `No problem, thanks for the quick reply.`;
  return `Thanks for getting back to me. What questions can I answer?`;
}

/** Same number, any format: "(313) 555-0111" and "+13135550111" match. */
export const samePhone = (a: string | null | undefined, b: string | null | undefined) => {
  const d = (s: string | null | undefined) => (s ?? "").replace(/\D/g, "").replace(/^1(?=\d{10}$)/, "");
  return !!a && !!b && d(a).length >= 10 && d(a) === d(b);
};
