// Envoy, the messaging agent: drafts a reply for the user to approve. It never sends.
// Investor mode (Agent Re-point Spec): the user buys houses direct. With sellers and owners Envoy never puts
// a price or offer in a text; numbers are given by phone, after the user approves their max offer.
import { fallbackReply, helpReply, keyword, type Counterpart, type ReplyFacts } from "../../../packages/engine/src/sms";
import { cityForZip } from "../../../packages/engine/src/place";
import { env } from "./db";

export type Turn = { direction: "in" | "out"; body: string };

const money = (n?: number | null) => (n == null ? "" : `$${Math.round(n).toLocaleString("en-US")}`);

const SYSTEM = `You are Envoy, the messaging agent inside AcqDesk, an AI acquisitions team for real estate investors and first-time homebuyers.
You draft ONE text message reply for the user to review, edit and send from their own texting number.
Rules:
- Plain, friendly, short: under 300 characters, no emoji, no hashtags, no links unless a deal link is given.
- Write as the user, in first person. Never say you are an AI or mention AcqDesk.
- Only use the facts given. Never invent prices, dates, addresses, square footage, condition or promises.
- No pressure tactics, no guarantees, no legal, tax or financial advice.
- If they ask something the facts don't answer, say you'll check and get back to them.
- If they say STOP, are not interested, or ask not to be texted: thank them briefly and say you won't text again.
- Talking to a SELLER or OWNER: never state an offer, price, value or max offer in a text, even if asked. Offer a quick call to go over numbers and ask what time works. Ask one simple question at a time about the house (condition, who lives there, timing).
- Talking to a BUYER: you may restate the asking price if given, share the deal link, and offer a walkthrough.
Return only the text of the message.`;

export async function draftReply(
  history: Turn[],
  who: Counterpart,
  facts: ReplyFacts & { zip?: string | null },
  contactName?: string | null,
  sender?: string | null,
  allowAi: () => Promise<boolean> = async () => true,
): Promise<{ text: string; ai: boolean }> {
  const last = [...history].reverse().find((h) => h.direction === "in")?.body ?? "";
  if (keyword(last) === "help") return { text: helpReply(sender ?? null), ai: false };
  const safe: ReplyFacts = who === "buyer" ? facts : { address: facts.address, shareLink: null, askingPrice: null };
  const key = env("ANTHROPIC_API_KEY");
  if (!key) return { text: fallbackReply(last, who, safe), ai: false };
  // daily cap per account (use_quota "ai_drafts"): past it, drafts are rules-based (still useful, and free)
  if (!(await allowAi().catch(() => false))) return { text: fallbackReply(last, who, safe), ai: false };
  const lines = [
    `Talking to: ${who === "buyer" ? "a BUYER" : who === "seller" ? "a SELLER/OWNER" : "a contact on the deal (title, attorney, agent...)"}${contactName ? ` named ${contactName}` : ""}`,
    safe.address ? `Property: ${safe.address}${facts.zip ? `, ${[cityForZip(facts.zip), facts.zip].filter(Boolean).join(" ")}` : ""}` : null,
    safe.askingPrice ? `Asking price to buyers: ${money(safe.askingPrice)}` : null,
    safe.shareLink ? `Deal link (photos, comps): ${safe.shareLink}` : null,
  ].filter(Boolean).join("\n");
  const convo = history.slice(-12).map((h) => `${h.direction === "in" ? "THEM" : "ME"}: ${h.body}`).join("\n");
  try {
    const r = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: { "x-api-key": key, "anthropic-version": "2023-06-01", "content-type": "application/json" },
      body: JSON.stringify({
        model: env("ENVOY_MODEL") || "claude-haiku-5-5",
        max_tokens: 200,
        system: SYSTEM,
        messages: [{ role: "user", content: `Facts:\n${lines}\n\nConversation so far:\n${convo}\n\nDraft my next text.` }],
      }),
      signal: AbortSignal.timeout(20000),
    });
    if (!r.ok) throw new Error(String(r.status));
    const j = (await r.json()) as { content?: { type: string; text?: string }[] };
    let text = (j.content ?? []).filter((c) => c.type === "text").map((c) => c.text ?? "").join("").trim().replace(/^"|"$/g, "");
    if (!text) throw new Error("empty");
    // belt and braces: a seller draft with a dollar figure is replaced by the safe rules-only reply
    if (who !== "buyer" && /\$\s?\d|\b\d{2,3}(,\d{3}|k)\b/i.test(text)) text = fallbackReply(last, who, safe);
    return { text: text.slice(0, 480), ai: true };
  } catch {
    return { text: fallbackReply(last, who, safe), ai: false };
  }
}
