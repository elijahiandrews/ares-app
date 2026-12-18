/**
 * Calls through the user's Acq.Desk number (Telnyx Voice API). Pure rules, tested; the edge functions
 * `voice` and `telnyx-voice` do the talking to Telnyx.
 *
 * Three kinds of call:
 * - "bridge": the user taps Call. Acq.Desk rings the user's own phone first ("Press 1 to call Sam"),
 *   then dials the other person from the user's Acq.Desk number and joins them. Recorded with a notice,
 *   transcribed, summarized into the deal.
 * - "inbound": someone calls the user's Acq.Desk number. It rings the user's phone ("Press 1 to answer");
 *   if they don't pick up, the assistant answers, takes the details (name, address, why they called,
 *   condition, timing, best time to call back) and never discusses price.
 * - "ai": the assistant calls someone back for the user. Only after the user taps yes for that call, only
 *   to people who agreed to calls (they called in and asked for a call back, or the user confirms they
 *   agreed), only 9 AM to 8 PM their time, and it says up front that it's an automated assistant and the
 *   call is recorded. "Stop calling" puts the number on the user's do-not-call list.
 *
 * Nothing here quotes a price, offer or value: numbers go to sellers by the user, by phone, never above the
 * approved max offer.
 */

export type CallKind = "bridge" | "inbound" | "ai" | "desk";
export type CallStatus =
  | "ringing_you" // bridge: calling the user's own phone
  | "ringing_them" // bridge/ai: calling the other person
  | "in_progress"
  | "assistant" // the assistant is on the line (inbound not picked up, or an ai call)
  | "completed"
  | "no_answer"
  | "busy"
  | "voicemail"
  | "canceled"
  | "failed";
export const LIVE_STATUSES: readonly CallStatus[] = ["ringing_you", "ringing_them", "in_progress", "assistant"];
export type CallPurpose = "intake" | "followup" | "schedule";
export type Leg = "u" | "p" | "i" | "f" | "a" | "d";

export const RECORDED = "This call is recorded.";

/** Telnyx client_state: base64 JSON, echoed on every webhook for that leg. */
export interface LegState {
  c: string; // calls.id
  l: Leg; // u = user's phone (bridge), p = the other person (bridge), i = inbound caller, f = user's phone (forwarded inbound), a = assistant call, d = the user talking to their agents
}
const b64e = (s: string) => btoa(String.fromCharCode(...new TextEncoder().encode(s)));
const b64d = (s: string) => new TextDecoder().decode(Uint8Array.from(atob(s), (ch) => ch.charCodeAt(0)));
export const encodeState = (s: LegState) => b64e(JSON.stringify(s));
export function decodeState(raw: string | null | undefined): LegState | null {
  if (!raw) return null;
  try {
    const j = JSON.parse(b64d(raw)) as Partial<LegState>;
    if (typeof j.c === "string" && /^[0-9a-f-]{36}$/.test(j.c) && typeof j.l === "string" && ["u", "p", "i", "f", "a", "d"].includes(j.l)) return { c: j.c, l: j.l as Leg };
  } catch {
    // not ours
  }
  return null;
}

const firstName = (n?: string | null) => (n ? n.trim().split(/\s+/)[0] : "");
/** Speakable phone number: "+13135550111" -> "313 555 0111". */
export const sayNumber = (p: string) => {
  const d = p.replace(/\D/g, "").replace(/^1(?=\d{10}$)/, "");
  return d.length === 10 ? `${d.slice(0, 3)} ${d.slice(3, 6)} ${d.slice(6)}` : d.split("").join(" ");
};

/** What the user hears when their phone rings for a call they started. */
export const bridgePrompt = (name?: string | null) => `Acq. Desk. Press 1 to call ${firstName(name) || "your contact"} now. ${RECORDED}`; // spoken aloud: the period is a pause, so the written name Acq.Desk is said the same way
/** What the user hears when someone calls their Acq.Desk number. */
export const inboundPrompt = (callerName: string | null, callerPhone: string, about?: string | null) =>
  `Call for you from ${callerName || sayNumber(callerPhone)}${about ? `, about ${about}` : ""}. Press 1 to answer. ${RECORDED}`;
/** What a caller hears while the user's phone rings. */
export const holdLine = (ownerName?: string | null) => `Thanks for calling${firstName(ownerName) ? ` ${firstName(ownerName)}` : ""}. ${RECORDED} One moment while I connect you.`;
/** What the other person hears when they pick up a bridged call. */
export const partyNotice = RECORDED;

// ---------- when calls may go out ----------

/** Hour (0-23) and minute in a time zone. */
export function localTime(now: Date, tz: string): { hour: number; minute: number; day: number } {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: tz, hour: "numeric", minute: "numeric", weekday: "short", hourCycle: "h23" }).formatToParts(now);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  const days = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  return { hour: Number(get("hour")) % 24, minute: Number(get("minute")), day: days.indexOf(get("weekday")) };
}

/** US area code -> the state's main time zone for the few that aren't Eastern. Unknown means Eastern (the stricter for most of our markets). */
const AREA_TZ: Record<string, string> = {
  // Central
  "205": "America/Chicago", "251": "America/Chicago", "256": "America/Chicago", "334": "America/Chicago", "479": "America/Chicago", "501": "America/Chicago", "870": "America/Chicago",
  "217": "America/Chicago", "224": "America/Chicago", "309": "America/Chicago", "312": "America/Chicago", "331": "America/Chicago", "618": "America/Chicago", "630": "America/Chicago", "708": "America/Chicago", "773": "America/Chicago", "779": "America/Chicago", "815": "America/Chicago", "847": "America/Chicago", "872": "America/Chicago",
  "319": "America/Chicago", "515": "America/Chicago", "563": "America/Chicago", "641": "America/Chicago", "712": "America/Chicago",
  "225": "America/Chicago", "318": "America/Chicago", "337": "America/Chicago", "504": "America/Chicago", "985": "America/Chicago",
  "218": "America/Chicago", "320": "America/Chicago", "507": "America/Chicago", "612": "America/Chicago", "651": "America/Chicago", "763": "America/Chicago", "952": "America/Chicago",
  "228": "America/Chicago", "601": "America/Chicago", "662": "America/Chicago", "769": "America/Chicago",
  "314": "America/Chicago", "417": "America/Chicago", "573": "America/Chicago", "636": "America/Chicago", "660": "America/Chicago", "816": "America/Chicago",
  "405": "America/Chicago", "539": "America/Chicago", "580": "America/Chicago", "918": "America/Chicago",
  "210": "America/Chicago", "214": "America/Chicago", "254": "America/Chicago", "281": "America/Chicago", "361": "America/Chicago", "409": "America/Chicago", "430": "America/Chicago", "432": "America/Chicago", "469": "America/Chicago", "512": "America/Chicago", "682": "America/Chicago", "713": "America/Chicago", "737": "America/Chicago", "806": "America/Chicago", "817": "America/Chicago", "830": "America/Chicago", "832": "America/Chicago", "903": "America/Chicago", "936": "America/Chicago", "940": "America/Chicago", "956": "America/Chicago", "972": "America/Chicago", "979": "America/Chicago",
  "262": "America/Chicago", "414": "America/Chicago", "608": "America/Chicago", "715": "America/Chicago", "920": "America/Chicago",
  "316": "America/Chicago", "620": "America/Chicago", "785": "America/Chicago", "913": "America/Chicago",
  "402": "America/Chicago", "531": "America/Chicago", "308": "America/Chicago",
  "615": "America/Chicago", "629": "America/Chicago", "731": "America/Chicago", "901": "America/Chicago", "931": "America/Chicago",
  // Mountain / Arizona / Pacific
  "303": "America/Denver", "719": "America/Denver", "720": "America/Denver", "970": "America/Denver", "385": "America/Denver", "435": "America/Denver", "801": "America/Denver", "505": "America/Denver", "575": "America/Denver", "406": "America/Denver", "307": "America/Denver", "208": "America/Boise",
  "480": "America/Phoenix", "520": "America/Phoenix", "602": "America/Phoenix", "623": "America/Phoenix", "928": "America/Phoenix",
  "209": "America/Los_Angeles", "213": "America/Los_Angeles", "310": "America/Los_Angeles", "323": "America/Los_Angeles", "408": "America/Los_Angeles", "415": "America/Los_Angeles", "510": "America/Los_Angeles", "559": "America/Los_Angeles", "562": "America/Los_Angeles", "619": "America/Los_Angeles", "626": "America/Los_Angeles", "650": "America/Los_Angeles", "661": "America/Los_Angeles", "707": "America/Los_Angeles", "714": "America/Los_Angeles", "747": "America/Los_Angeles", "760": "America/Los_Angeles", "805": "America/Los_Angeles", "818": "America/Los_Angeles", "831": "America/Los_Angeles", "858": "America/Los_Angeles", "909": "America/Los_Angeles", "916": "America/Los_Angeles", "925": "America/Los_Angeles", "949": "America/Los_Angeles", "951": "America/Los_Angeles",
  "206": "America/Los_Angeles", "253": "America/Los_Angeles", "360": "America/Los_Angeles", "425": "America/Los_Angeles", "509": "America/Los_Angeles", "503": "America/Los_Angeles", "541": "America/Los_Angeles", "971": "America/Los_Angeles", "702": "America/Los_Angeles", "725": "America/Los_Angeles", "775": "America/Los_Angeles",
  "907": "America/Anchorage", "808": "Pacific/Honolulu",
};
export function phoneTimeZone(e164: string): string {
  const d = e164.replace(/\D/g, "");
  const area = d.length === 11 && d.startsWith("1") ? d.slice(1, 4) : d.length === 10 ? d.slice(0, 3) : "";
  return AREA_TZ[area] ?? "America/New_York";
}

/** Calling hours for the person being called: 9 AM to 8 PM their time (stricter than the federal 8 AM–9 PM). */
export const CALL_HOURS = { start: 9, end: 20 } as const;
export function inCallHours(to: string, now = new Date()): boolean {
  const { hour } = localTime(now, phoneTimeZone(to));
  return hour >= CALL_HOURS.start && hour < CALL_HOURS.end;
}

export type ConsentHow = "written" | "text" | "web_form" | "recorded_call";
export const CONSENT_HOW_LABEL: Record<ConsentHow, string> = {
  written: "In writing (a signed form, letter or email)",
  text: "By text, in their own words",
  web_form: "On a web form",
  recorded_call: "On a recorded call",
};
/** A consent record (table `call_consents`): when, how, their exact words, the business named, and the recording. */
export interface ConsentRecord {
  at: string;
  how: ConsentHow;
  words: string;
  business: string;
  recordingUrl?: string | null;
  callId?: string | null;
  revokedAt?: string | null;
}
/** A consent given on a recorded call is a call-back request: it covers the assistant for 30 days. Written ones last until revoked. */
export const RECORDED_CONSENT_DAYS = 30;

const norm = (v: string) => v.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

/** Why a consent record can't be saved, or null when it's complete. */
export function consentProblem(r: Partial<ConsentRecord>): string | null {
  if (!r.how || !(r.how in CONSENT_HOW_LABEL)) return "Say how they agreed.";
  if (!r.words || r.words.trim().length < 12) return "Paste or type their exact words agreeing to calls.";
  if (!r.business || r.business.trim().length < 2) return "Name the business they agreed to hear from.";
  if (r.how === "recorded_call" && !r.recordingUrl && !r.callId) return "A consent on a call needs the call's recording.";
  if (r.recordingUrl && !/^https:\/\//.test(r.recordingUrl)) return "The recording link must start with https://.";
  return null;
}

/** Does this record let the assistant call for `business` now? Not revoked, names the business, recorded-call ones within 30 days. */
export function consentCovers(r: ConsentRecord, business: string, now = new Date()): boolean {
  if (r.revokedAt || consentProblem(r)) return false;
  const named = norm(business);
  if (!named || norm(r.business) !== named) return false;
  if (r.how === "recorded_call" && now.getTime() - Date.parse(r.at) > RECORDED_CONSENT_DAYS * 86400_000) return false;
  return true;
}

export interface CallFacts {
  doNotCall: boolean; // they asked not to be called, or the contact is marked do not contact
  consents: ConsentRecord[]; // consent records for this number (call_consents)
  business: string; // the business the assistant calls for (the desk's sender name)
}

/**
 * May the assistant call this person? Returns why not, or null when it may.
 * Only with a consent record that names the business calling (an AI voice is an artificial voice under the TCPA).
 */
export function assistantCallBlock(to: string, f: CallFacts, now = new Date()): string | null {
  if (f.doNotCall) return "They asked not to be called. Only you can call them, and only if they ask you to.";
  if (!f.consents.some((r) => consentCovers(r, f.business, now)))
    return f.consents.some((r) => !r.revokedAt && norm(r.business) !== norm(f.business))
      ? `Their consent names a different business than ${f.business}. Record a new consent, or call them yourself.`
      : "The assistant only calls people with a consent record: when and how they agreed, their exact words and your business name. Record it, or call them yourself.";
  if (!inCallHours(to, now)) return `It's outside calling hours where they are (${CALL_HOURS.start} AM to ${CALL_HOURS.end - 12} PM their time). Try again then.`;
  return null;
}
/** A call the user places themselves: only the do-not-call request blocks it (the user's own judgment does the rest). */
export function userCallBlock(f: Pick<CallFacts, "doNotCall">): string | null {
  return f.doNotCall ? "They asked not to be called. Call only if they've asked you to since." : null;
}

export const CALL_DNC_WARNING = "Check your Do Not Call list before you call. Acq.Desk does not scrub numbers against it.";

// ---------- what the assistant says and gathers ----------

/** Rules the assistant follows on every call. */
export const ASSISTANT_RULES = [
  "You are a polite phone assistant for a real estate buyer. Speak in short, natural sentences.",
  "Never state, suggest or agree to a price, offer, value or number of dollars, even if asked. Say the buyer will go over numbers personally on a call.",
  "Never promise anything, never give legal, tax or financial advice, never pressure.",
  "If they ask not to be called again, apologize, confirm they won't be called again, and end the call.",
  "If they ask whether you are a person, say you're an automated assistant.",
].join(" ");

/** JSON Schema for Telnyx gather_using_ai: what the assistant collects when it answers or calls back. */
export function gatherSchema(purpose: CallPurpose) {
  const base = {
    caller_name: { type: "string", description: "The person's name." },
    do_not_call: { type: "boolean", description: "True if they asked not to be called again." },
    ok_to_call_back: { type: "boolean", description: "True if they want a call back or agreed to be called again." },
    ok_to_text: { type: "boolean", description: "True if they said it's OK to text them." },
    best_time: { type: "string", description: "The best day and time to call them back." },
  };
  if (purpose === "intake")
    return {
      type: "object",
      properties: {
        ...base,
        reason: { type: "string", enum: ["selling", "buying", "returning_call", "other"], description: "Why they called." },
        property_address: { type: "string", description: "Street address of the property, with city if given." },
        condition: { type: "string", description: "Condition of the property in their words (repairs needed, vacant, rented)." },
        timeline: { type: "string", description: "How soon they want to sell or move." },
        motivation: { type: "string", description: "Why they want to sell, in their words." },
        their_price: { type: "string", description: "A price THEY mentioned wanting, if any. Never suggest one." },
        message: { type: "string", description: "Anything else they want passed on." },
      },
      required: ["caller_name", "reason", "ok_to_call_back"],
    };
  if (purpose === "schedule")
    return {
      type: "object",
      properties: { ...base, walkthrough_time: { type: "string", description: "A day and time that works for them to show the property." }, access_notes: { type: "string", description: "How to get in (lockbox, tenant, they'll be there)." } },
      required: ["walkthrough_time"],
    };
  return {
    type: "object",
    properties: {
      ...base,
      still_interested: { type: "boolean", description: "True if they are still interested in selling." },
      update: { type: "string", description: "Any change since the last conversation (condition, timing, other offers)." },
    },
    required: ["still_interested"],
  };
}

export function assistantGreeting(purpose: CallPurpose, owner: string | null, them: string | null, address: string | null): string {
  const who = firstName(owner) ? `${firstName(owner)}'s` : "the buyer's";
  const hi = firstName(them) ? `Hi ${firstName(them)}, this` : "Hi, this";
  const place = address ? ` about ${address}` : "";
  if (purpose === "intake") return `Hi, you've reached ${who} office. I'm an automated assistant and ${RECORDED.toLowerCase()} ${firstName(owner) || "They"} can't pick up right now. Can I get your name and what you're calling about?`;
  if (purpose === "schedule") return `${hi} is ${who} automated assistant calling${place}. ${RECORDED} I'd like to set up a time to see the house. What day and time works for you?`;
  return `${hi} is ${who} automated assistant following up${place}. ${RECORDED} Are you still thinking about selling?`;
}
export function assistantClosing(purpose: CallPurpose, owner: string | null): string {
  const o = firstName(owner) || "They";
  if (purpose === "schedule") return `Thank you. ${o} will confirm the time with you. Goodbye.`;
  return `Thank you. I'll pass this along and ${o} will get back to you soon. Goodbye.`;
}
export const voicemailFor = (owner: string | null, callback: string, address: string | null) =>
  `Hi, this is ${firstName(owner) ? `${firstName(owner)}'s` : "a"} automated assistant${address ? ` calling about ${address}` : ""}. Please call back at ${sayNumber(callback)} when you have a minute. Thank you.`;

/** The full instructions for the assistant on one call. */
export function assistantInstructions(purpose: CallPurpose, owner: string | null, address: string | null): string {
  const job =
    purpose === "intake"
      ? "Someone called and the owner couldn't pick up. Find out who they are, why they called, and if it's about a property: the address, condition, timeline, why they want to sell, and the best time for a call back. Ask one question at a time."
      : purpose === "schedule"
        ? `Set up a time to see the property${address ? ` at ${address}` : ""}, and ask how to get in.`
        : `Check in about the property${address ? ` at ${address}` : ""}: are they still interested in selling, has anything changed, and when is a good time for ${firstName(owner) || "the buyer"} to call.`;
  return `${ASSISTANT_RULES} ${job}`;
}

// ---------- after the call ----------

export interface Line {
  who: "you" | "them" | "assistant";
  text: string;
}
export type CallOutcome = "do_not_call" | "wrong_number" | "accepted" | "not_interested" | "callback" | "interested" | "voicemail" | "no_answer" | "unclear";

const DNC_RE = /\b(stop calling|don'?t call( me)?( again| anymore)?|do not call|take me off|remove (me|my number)|quit calling|lose my number)\b/i;
export const askedNotToCall = (text: string) => DNC_RE.test(text);

/** What came of the call, from what the other person said (and the assistant's gathered answers). Rules only. */
export function classifyCall(status: CallStatus, lines: Line[], gathered?: Record<string, unknown> | null): CallOutcome {
  if (status === "no_answer" || status === "busy" || status === "canceled" || status === "failed") return "no_answer";
  if (status === "voicemail") return "voicemail";
  const them = lines.filter((l) => l.who === "them").map((l) => l.text).join(" ");
  if (gathered?.do_not_call === true || askedNotToCall(them)) return "do_not_call";
  if (/\b(wrong number|you have the wrong|no one by that name|nobody here by that name)\b/i.test(them)) return "wrong_number";
  if (/\b(not interested|no thanks|not selling|already sold|it'?s sold|not for sale)\b/i.test(them) || gathered?.still_interested === false) return "not_interested";
  if (/\b(we have a deal|you('ve)? got a deal|i accept|i'?ll (take|accept) (it|that|your offer)|let'?s do it|sounds good,? let'?s (do|go))\b/i.test(them)) return "accepted";
  if (/\b(call (me )?back|call later|try me (later|tomorrow)|busy right now|not a good time)\b/i.test(them) || (gathered?.best_time && !gathered?.still_interested)) return "callback";
  if (gathered?.still_interested === true || gathered?.reason === "selling" || /\b(interested|want to sell|looking to sell|thinking about selling|how much|what would you (pay|offer))\b/i.test(them)) return "interested";
  if (gathered?.ok_to_call_back === true) return "callback";
  return "unclear";
}

const minutes = (s: number | null | undefined) => (s == null ? "" : s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, "0")}s`);
const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);

/** Answers the assistant gathered, as short "Label: value" lines (no empties, no booleans that say nothing). */
export function gatheredLines(g: Record<string, unknown> | null | undefined): string[] {
  if (!g) return [];
  const labels: Record<string, string> = {
    caller_name: "Name", reason: "Calling about", property_address: "Property", condition: "Condition", timeline: "Timeline",
    motivation: "Why selling", their_price: "Price they mentioned", best_time: "Best time to call", walkthrough_time: "Walkthrough", access_notes: "Access",
    update: "Update", message: "Message",
  };
  const out: string[] = [];
  for (const [k, label] of Object.entries(labels)) {
    const v = g[k];
    if (typeof v === "string" && v.trim()) out.push(`${label}: ${clip(v.trim().replace(/_/g, " "), 160)}`);
  }
  if (g.still_interested === true) out.push("Still interested in selling");
  if (g.still_interested === false) out.push("Not interested anymore");
  if (g.ok_to_text === true) out.push("OK to text");
  return out;
}

const OUTCOME_WORDS: Record<CallOutcome, string> = {
  do_not_call: "They asked not to be called again (added to your do-not-call list).",
  wrong_number: "Wrong number.",
  accepted: "They sounded ready to accept. Confirm the price, then tap OFFER ACCEPTED on the deal.",
  not_interested: "Not interested.",
  callback: "They want a call back.",
  interested: "Interested.",
  voicemail: "Went to voicemail.",
  no_answer: "No answer.",
  unclear: "",
};

/** One plain summary for the deal log. Rules only (the server may replace the middle with an AI summary). */
export function callSummary(c: { kind: CallKind; status: CallStatus; name: string | null; durationS: number | null; lines: Line[]; gathered?: Record<string, unknown> | null; outcome: CallOutcome }): string {
  const who = c.name || "them";
  const head =
    c.kind === "inbound"
      ? c.status === "assistant" || c.gathered
        ? `${who} called; your assistant took the call${c.durationS ? ` (${minutes(c.durationS)})` : ""}.`
        : c.status === "completed" || c.status === "in_progress"
          ? `${who} called; you talked${c.durationS ? ` for ${minutes(c.durationS)}` : ""}.`
          : `Missed call from ${who}.`
      : c.kind === "ai"
        ? `Your assistant called ${who}${c.durationS ? ` (${minutes(c.durationS)})` : ""}.`
        : c.status === "completed"
          ? `Called ${who}${c.durationS ? ` (${minutes(c.durationS)})` : ""}.`
          : `Called ${who}: ${c.status === "busy" ? "busy" : c.status === "voicemail" ? "voicemail" : c.status === "canceled" ? "you didn't connect" : c.status === "failed" ? "the call didn't go through" : "no answer"}.`;
  const facts = gatheredLines(c.gathered);
  const said = c.lines.filter((l) => l.who === "them").map((l) => l.text.trim()).filter(Boolean);
  const gist = !facts.length && said.length ? `They said: "${clip(said.slice(0, 3).join(" "), 220)}"` : "";
  return [head, ...facts, gist, OUTCOME_WORDS[c.outcome]].filter(Boolean).join("\n");
}

/** The follow-up the call leaves behind, if any: what to do and when (hours from now). */
export function callFollowup(outcome: CallOutcome, name: string | null, kind: CallKind): { body: string; inHours: number } | null {
  const who = name || "them";
  switch (outcome) {
    case "accepted":
      return { body: `${who} sounded ready to accept. Confirm the price and tap OFFER ACCEPTED`, inHours: 0 };
    case "callback":
    case "interested":
      return { body: kind === "bridge" ? `Follow up with ${who}` : `Call ${who} back`, inHours: kind === "bridge" ? 48 : 2 };
    case "no_answer":
    case "voicemail":
      return kind === "inbound" ? { body: `Call ${who} back (missed call)`, inHours: 1 } : { body: `Try ${who} again`, inHours: 48 };
    case "unclear":
      return kind === "inbound" ? { body: `Call ${who} back`, inHours: 2 } : null;
    default:
      return null;
  }
}

/** Telnyx hangup -> our status, for a leg that rang someone. */
export function hangupStatus(cause: string | null | undefined, answered: boolean): CallStatus {
  if (answered) return "completed";
  const c = String(cause ?? "").toLowerCase();
  if (c.includes("busy")) return "busy";
  if (c === "originator_cancel") return "canceled"; // our side hung up before they answered
  if (c.includes("unallocated") || c === "not_found" || c.includes("invalid")) return "failed";
  return "no_answer"; // timeout, call_rejected (declined), normal_clearing before answer, unspecified
}

/** Transcript of the assistant's conversation (gather_using_ai message_history) as our lines. */
export function linesFromHistory(history: unknown): Line[] {
  if (!Array.isArray(history)) return [];
  return history
    .map((m) => m as { role?: string; content?: unknown })
    .filter((m) => (m.role === "user" || m.role === "assistant") && typeof m.content === "string" && m.content.trim())
    .map((m) => ({ who: m.role === "user" ? ("them" as const) : ("assistant" as const), text: String(m.content).trim() }));
}

/** A gather result can come as an object or a JSON string. */
export function gatheredFrom(result: unknown): Record<string, unknown> | null {
  if (result && typeof result === "object" && !Array.isArray(result)) return result as Record<string, unknown>;
  if (typeof result === "string") {
    try {
      const j = JSON.parse(result);
      return j && typeof j === "object" && !Array.isArray(j) ? (j as Record<string, unknown>) : null;
    } catch {
      return null;
    }
  }
  return null;
}

/** The user called their own Acq.Desk number from their own phone: they're talking to their agents. */
export const deskGreeting = (name?: string | null) =>
  `Hi${firstName(name) ? " " + firstName(name) : ""}, your agents are listening. Your words are transcribed. Say what you need, like: what are my deals today, run my agents, or approve 1185 Seward. Say goodbye when you're done.`;

/** Their own words from a recorded call, for a consent record: the caller's last lines, up to 400 characters. */
export function consentWordsFromCall(lines: Line[]): string | null {
  const said = lines.filter((l) => l.who === "them").map((l) => l.text.trim()).filter(Boolean);
  const words = said.slice(-3).join(" / ").slice(0, 400).trim();
  return words.length >= 12 ? words : null;
}
/** The business the assistant calls for: the desk's sender name (Settings), else the owner's name. */
export const callingBusiness = (senderName: string | null | undefined, ownerName: string | null | undefined) =>
  (senderName ?? "").trim() || (ownerName ?? "").trim();
