// Envoy, the A.R.E.S. messaging agent: drafts a reply for the user to approve. It never sends.
import { env } from "./db";

export type Turn = { direction: "in" | "out"; body: string };
export type DealFacts = { address?: string | null; zip?: string | null; price?: number | null; arv_low?: number | null; arv_high?: number | null; rehab?: number | null; share_link?: string | null } | null;

const money = (n?: number | null) => (n == null ? "" : `$${Math.round(n).toLocaleString("en-US")}`);

const SYSTEM = `You are Envoy, the messaging agent inside Acq. Desk AI, a deal desk for real estate wholesalers and investors.
You draft ONE text message reply for the user (the wholesaler/investor) to review and send from their own number.
Rules:
- Plain, friendly, short: under 300 characters, no emoji, no hashtags, no links unless the deal link is given.
- Write as the user, in first person. Never say you are an AI.
- Only use facts given below. Never invent prices, dates, addresses, square footage or promises.
- No pressure tactics, no guarantees of profit, no legal or financial advice.
- If they ask something you can't answer from the facts, say the user will check and get back to them.
- If they want to see the house, offer to set a walkthrough and ask what day works.
- If they make an offer or ask about price, restate the asking price if given and ask for their best number.
Return only the text of the message.`;

/** Rules-based fallback when no AI key is set, so drafts always appear. */
function fallback(last: string, deal: DealFacts): string {
  const t = last.toLowerCase();
  const where = deal?.address ? ` on ${deal.address}` : "";
  if (/walk|see it|showing|tour|look at|access|lockbox/.test(t)) return `Happy to get you in${where}. What day and time works for a walkthrough?`;
  if (/price|how much|best|lowest|number|\$|offer/.test(t)) return deal?.price ? `I'm at ${money(deal.price)}${where}. What's your best number? I can move fast for a clean cash close.` : `What number works for you${where}? I'll see what I can do.`;
  if (/comp|arv|value|repairs?|rehab/.test(t)) return deal?.share_link ? `The comps, repair estimate and photos are all here: ${deal.share_link}` : `I'll send over the comps and repair estimate shortly.`;
  if (/interested|yes|send|details|info|more/.test(t)) return deal?.share_link ? `Great. Everything's here: ${deal.share_link}. Want to set a walkthrough?` : `Great, I'll send the details over. Want to set a walkthrough?`;
  if (/no|pass|not interested/.test(t)) return `No problem, thanks for the quick reply. I'll keep you posted on the next one.`;
  return `Thanks for getting back to me. What questions can I answer?`;
}

export async function draftReply(history: Turn[], deal: DealFacts, contactName?: string | null, allowAi: () => Promise<boolean> = async () => true): Promise<{ text: string; ai: boolean }> {
  const last = [...history].reverse().find((h) => h.direction === "in")?.body ?? "";
  const key = env("ANTHROPIC_API_KEY");
  if (!key) return { text: fallback(last, deal), ai: false };
  // daily cap per account: past it, drafts are rules-based (still useful, and free)
  if (!(await allowAi().catch(() => false))) return { text: fallback(last, deal), ai: false };
  const facts = [
    contactName ? `Contact: ${contactName}` : null,
    deal?.address ? `Property: ${deal.address}${deal.zip ? `, Detroit, MI ${deal.zip}` : ""}` : null,
    deal?.price ? `Asking price: ${money(deal.price)}` : null,
    deal?.arv_low ? `Fixed-up value from county sales: ${money(deal.arv_low)}-${money(deal.arv_high)}` : null,
    deal?.rehab ? `Estimated repairs: ${money(deal.rehab)}` : null,
    deal?.share_link ? `Deal link (photos, comps, contract): ${deal.share_link}` : null,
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
        messages: [{ role: "user", content: `Facts:\n${facts || "(none)"}\n\nConversation so far:\n${convo}\n\nDraft my next text.` }],
      }),
      signal: AbortSignal.timeout(20000),
    });
    if (!r.ok) throw new Error(String(r.status));
    const j = (await r.json()) as { content?: { type: string; text?: string }[] };
    const text = (j.content ?? []).filter((c) => c.type === "text").map((c) => c.text ?? "").join("").trim();
    if (!text) throw new Error("empty");
    return { text: text.slice(0, 480), ai: true };
  } catch {
    return { text: fallback(last, deal), ai: false };
  }
}
