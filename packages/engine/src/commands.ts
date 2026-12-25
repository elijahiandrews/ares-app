/**
 * Talk to your agents: plain-language orders the user gives by voice (calling their Acq.Desk number from their own
 * phone), by text, or in the command center's Talk panel. Pure rules here (tested); the server runs them in
 * `supabase/functions/_shared/commands.ts`.
 *
 * Rules (Elijah, Dec 6): the agents report, run and draft on their own. Approving a max offer waits for a YES
 * (a tap in the app, or a YES from the user's own phone within 10 minutes). Nothing here sends, signs or spends,
 * and an approval only ever covers the formula max offer on a deal Analyst calls GO.
 */
import { analystVerdict } from "./agents";

export type Channel = "app" | "voice" | "sms";

export type Intent =
  | { kind: "help" }
  | { kind: "today" }
  | { kind: "pipeline" }
  | { kind: "run" }
  | { kind: "deal"; q: string }
  | { kind: "approve"; q: string }
  | { kind: "note"; q: string; text: string }
  | { kind: "yes" }
  | { kind: "no" }
  | { kind: "bye" }
  | { kind: "unknown" };

/** How long a YES can answer a pending approval. */
export const YES_WINDOW_MS = 10 * 60 * 1000;

export const COMMAND_HELP =
  'Try: "my deals today", "pipeline", "run my agents", "tell me about 1185 Seward", "approve 1185 Seward", or "note 1185 Seward: owner wants 30 days".';

const clean = (s: string) =>
  s
    .toLowerCase()
    .replace(/[’']/g, "")
    .replace(/[^a-z0-9#:,\- ]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();

/** Read one order. Whole-message words only for yes/no, so "no rush on 12 Main" isn't a NO. */
export function parseCommand(raw: string): Intent {
  const t = clean(raw ?? "");
  if (!t) return { kind: "unknown" };
  const bare = t.replace(/[,.:\-]+/g, " ").replace(/\s+/g, " ").trim();
  if (/^(yes|yes please|yep|yeah|y|confirm|confirmed|do it|approve it|go ahead)$/.test(bare)) return { kind: "yes" };
  if (/^(no|nope|n|cancel|cancel that|never ?mind|dont)$/.test(bare)) return { kind: "no" };
  if (/^(bye|goodbye|good bye|thats all|that is all|hang up|im done|done|thanks bye|thank you bye)$/.test(bare)) return { kind: "bye" };
  if (/^(help|commands|what can you do|what can i say|menu)\b/.test(bare)) return { kind: "help" };

  const note = t.match(/^(?:add (?:a )?)?note(?: on| for| to)? (.+?)\s*[:\-,]\s*(.+)$/);
  if (note) return { kind: "note", q: note[1].trim(), text: note[2].trim() };

  const approve = bare.match(/^approve(?: the)?(?: max)?(?: offer)?(?: on| for)? (.+)$/);
  if (approve && approve[1] !== "it") return { kind: "approve", q: approve[1].trim() };

  if (/\b(run|start|wake)( up)?( my| the)? (agents|scout|desk)\b|\bgo to work\b|\bfind (me )?(new |more )?leads\b/.test(bare)) return { kind: "run" };
  if (/\b(3|three) deals\b|\b(my )?deals (for )?today\b|\bwhat should i work( on)?\b|\btodays deals\b|^today$/.test(bare)) return { kind: "today" };
  if (/\b(pipeline|how many (deals|leads)|my numbers|status report|stats)\b|^status$/.test(bare)) return { kind: "pipeline" };

  const about = bare.match(/^(?:tell me about|what about|how is|hows|status of|look up|pull up|open|deal|show me) (.+)$/);
  if (about) return { kind: "deal", q: about[1].trim() };
  if (/^\d+ [a-z]/.test(bare)) return { kind: "deal", q: bare };
  return { kind: "unknown" };
}

const norm = (s: string) => clean(s).replace(/[,#:\-]/g, " ").replace(/\s+/g, " ").trim();
const STREET_WORDS = new Set(["st", "street", "ave", "avenue", "rd", "road", "dr", "drive", "blvd", "ct", "court", "ln", "lane", "pl", "place", "way", "detroit", "mi", "michigan", "the", "on", "at"]);

/**
 * Find the deal an order is about: the house number must match, then every street word the user said.
 * One match only; otherwise the closest few come back so the reply can ask which one.
 */
export function matchDeal<T extends { id: string; address: string }>(q: string, deals: T[]): { match: T | null; options: T[] } {
  const words = norm(q).split(" ").filter(Boolean);
  const num = words.find((w) => /^\d+$/.test(w));
  const street = words.filter((w) => !/^\d+$/.test(w) && !STREET_WORDS.has(w) && w.length > 1);
  if (!num && !street.length) return { match: null, options: [] };
  const hits = deals.filter((d) => {
    const a = norm(d.address).split(" ");
    if (num && a[0] !== num) return false;
    return street.every((w) => a.some((x) => x === w || x.startsWith(w)));
  });
  if (hits.length === 1) return { match: hits[0], options: [] };
  return { match: null, options: hits.slice(0, 3) };
}

export interface ApprovalFacts {
  stage: string;
  maxOffer: number | null;
  comps: number | null;
  alreadyApproved: boolean;
}

/** Can an order approve this deal's max offer? Only the formula number, only early stages, only a GO verdict. */
export function approvalCheck(f: ApprovalFacts): { ok: true } | { ok: false; why: string } {
  if (!["lead", "analyzing"].includes(f.stage)) return { ok: false, why: "Its max offer can only be approved while it's a Lead or Analyzing" };
  if (f.alreadyApproved) return { ok: false, why: "Its max offer is already approved" };
  if (f.maxOffer == null) return { ok: false, why: "Analyst hasn't valued it yet" };
  const v = analystVerdict({ comps: f.comps, maxOffer: f.maxOffer });
  if (v.verdict !== "GO") return { ok: false, why: `Analyst says ${v.verdict}: ${v.why}. Approve it in the app after you've checked it` };
  return { ok: true };
}

/** Same number, written the same way: +1 and punctuation don't matter. */
export function samePhone(a: string | null | undefined, b: string | null | undefined): boolean {
  const d = (s: string | null | undefined) => (s ?? "").replace(/\D/g, "").replace(/^1(?=\d{10}$)/, "");
  return d(a).length === 10 && d(a) === d(b);
}

export const money = (n: number | null | undefined) => (n == null ? "not valued yet" : "$" + Math.round(n).toLocaleString("en-US"));

const STAGES: Record<string, string> = {
  lead: "Lead",
  analyzing: "Analyzing",
  offer_sent: "Offer sent",
  under_contract: "Under contract",
  marketing: "Marketing",
  assigned: "Assigned",
  at_title: "At title",
  closed: "Closed",
  dead: "Dead",
};
export const stageName = (s: string) => STAGES[s] ?? s;

/** Short enough to say out loud: "Lead, 12; Analyzing, 3; Offer sent, 1." */
export function pipelineLine(counts: Record<string, number>): string {
  const order = ["lead", "analyzing", "offer_sent", "under_contract", "marketing", "assigned", "at_title", "closed"];
  const parts = order.filter((s) => counts[s]).map((s) => `${stageName(s)}, ${counts[s].toLocaleString("en-US")}`);
  return parts.length ? `Your pipeline: ${parts.join("; ")}.` : "Your pipeline is empty. Your agents add deals that fit your buy box.";
}

// ---------- open questions go to Hestia (Hestia Spec §6a: the model answers open questions first) ----------

/** An order the rules didn't read is worth asking Hestia only when it reads like a real question: 3+ words. */
export function worthAskingHestia(raw: string): boolean {
  const words = clean(raw ?? "").split(" ").filter((w) => /[a-z]/.test(w));
  return words.length >= 3;
}

/**
 * A question that only looks like a short order: "show me my cheapest deals" isn't an address, and "how many deals in
 * 48224 have an offer out" isn't the pipeline count. Hestia gets the first try; the rules reply stands if she can't.
 */
export function hestiaFirst(raw: string, intent: Intent): boolean {
  const words = clean(raw ?? "").split(" ").filter(Boolean);
  if (intent.kind === "deal") return !/\d/.test(intent.q) && words.length >= 4;
  return (intent.kind === "today" || intent.kind === "pipeline") && words.length >= 7;
}

/** How far back a conversation reaches: the last few turns on the same channel within half an hour. */
export const HESTIA_MEMORY = { turns: 4, ms: 30 * 60_000, chars: 600 };

/** Saved orders (newest first) as the conversation so far, oldest first. Orders nobody understood teach nothing. */
export function conversation(rows: { body: string; reply: string | null }[]): { question: string; answer: string }[] {
  return rows
    .filter((r) => r.body?.trim() && r.reply?.trim() && !r.reply.startsWith("I didn't catch that"))
    .slice(0, HESTIA_MEMORY.turns)
    .reverse()
    .map((r) => ({ question: fitReply(r.body, HESTIA_MEMORY.chars), answer: fitReply(r.reply!, HESTIA_MEMORY.chars) }));
}

/** The part of a Hestia answer Talk to your agents needs. Kept here so the engine doesn't depend on the brain. */
export interface HestiaReplyInput {
  answer: string;
  path: "rules" | "model";
  refused?: { why: string } | null;
}

/** How much one reply can hold: a call reads it aloud, a text should stay a few segments, the panel has room. */
export const HESTIA_REPLY_CHARS: Record<Channel, number> = { voice: 320, sms: 480, app: 1200 };

/** Cut at the last whole sentence that fits; a single long sentence is cut at a word and gets "…". */
export function fitReply(text: string, max: number): string {
  const t = (text ?? "").replace(/\s+/g, " ").trim();
  if (t.length <= max) return t;
  const head = t.slice(0, max);
  const stop = Math.max(head.lastIndexOf(". "), head.lastIndexOf("? "), head.lastIndexOf("! "));
  if (stop >= max * 0.4) return head.slice(0, stop + 1);
  const space = head.lastIndexOf(" ");
  return (space > 0 ? head.slice(0, space) : head).replace(/[,;:]$/, "") + "…";
}

/**
 * What Talk to your agents says back for an order the rules didn't read.
 * - Hestia refused it (a price to a seller in writing, fair-housing sorting, skipping the approval…): say why. No model needed.
 * - Hestia's model answered: its answer, sized for the channel.
 * - Otherwise (the model is off or past its budget): null, and the caller keeps "I didn't catch that".
 */
export function hestiaReply(a: HestiaReplyInput | null, channel: Channel, done: string[] = []): string | null {
  if (!a) return null;
  if (a.refused?.why) return fitReply(a.refused.why, HESTIA_REPLY_CHARS[channel]);
  if (a.path !== "model" || !a.answer?.trim()) return null;
  // what was done, or waits for a YES, is never what gets cut
  const tail = done.join(" ");
  if (!tail) return fitReply(a.answer, HESTIA_REPLY_CHARS[channel]);
  const room = Math.max(120, HESTIA_REPLY_CHARS[channel] - tail.length - 1);
  return `${fitReply(a.answer, room)} ${tail}`;
}
