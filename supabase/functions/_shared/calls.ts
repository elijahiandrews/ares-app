// Call flows on top of Telnyx Call Control: start a click-to-call or an assistant call, and wrap a call up
// (summary into the deal, follow-up, do-not-call). The step-by-step event handling lives in `telnyx-voice`.
import {
  assistantClosing,
  assistantGreeting,
  assistantInstructions,
  callFollowup,
  callSummary,
  callingBusiness,
  consentWordsFromCall,
  classifyCall,
  encodeState,
  gatherSchema,
  gatheredLines,
  type CallKind,
  type CallPurpose,
  type CallStatus,
  type Line,
} from "../../../packages/engine/src/voice";
import { e164, env, eq, insert, select, update, useQuota } from "./db";
import { later } from "./inbound";
import { upsertThread } from "./outbound";
import { VOICE, act, dial } from "./voice";

export type CallRow = {
  id: string;
  user_id: string;
  kind: CallKind;
  purpose: CallPurpose | null;
  phone: string;
  name: string | null;
  deal_id: string | null;
  thread_id: string | null;
  from_number: string;
  user_phone: string | null;
  status: CallStatus;
  user_leg: string | null;
  party_leg: string | null;
  session_id: string | null;
  answered_at: string | null;
  ended_at: string | null;
  duration_s: number | null;
  recording_id: string | null;
  transcript: Line[];
  gathered: Record<string, unknown> | null;
  outcome: string | null;
  summary: string | null;
  summarized_at: string | null;
  created_at: string;
};
export type VoiceLine = { user_id: string; provider: "telnyx" | "dialpad"; from_number: string; voice_ready: boolean; forward_to: string | null; ring_me: boolean; ai_answer: boolean };

export const getCall = async (id: string) => (await select<CallRow>(`calls?id=${eq(id)}&select=*`))[0] ?? null;
export const patchCall = (id: string, patch: Partial<CallRow> & Record<string, unknown>) => update("calls", `id=${eq(id)}`, patch);

export async function voiceLine(userId: string): Promise<VoiceLine | null> {
  return (await select<VoiceLine>(`sms_lines?user_id=${eq(userId)}&select=user_id,provider,from_number,voice_ready,forward_to,ring_me,ai_answer`))[0] ?? null;
}
/** The user's own phone: the forwarding number they set, or the phone from onboarding. */
export async function userPhone(l: VoiceLine): Promise<string | null> {
  if (l.forward_to) return e164(l.forward_to);
  const p = (await select<{ phone: string | null }>(`profiles?id=${eq(l.user_id)}&select=phone`))[0];
  return e164(p?.phone ?? null);
}
export async function ownerName(userId: string): Promise<string | null> {
  return (await select<{ full_name: string | null }>(`profiles?id=${eq(userId)}&select=full_name`).catch(() => []))[0]?.full_name ?? null;
}
async function dealAddress(dealId: string | null): Promise<string | null> {
  if (!dealId) return null;
  return (await select<{ address: string }>(`deals?id=${eq(dealId)}&select=address`).catch(() => []))[0]?.address ?? null;
}

/** Click-to-call: ring the user's own phone first; the other person is dialed when they press 1 (telnyx-voice). */
export async function startBridge(l: VoiceLine, mine: string, to: string, name: string | null, dealId: string | null, threadId: string | null): Promise<string> {
  const [row] = await insert<{ id: string }>("calls", { user_id: l.user_id, kind: "bridge", phone: to, name, deal_id: dealId, thread_id: threadId, from_number: l.from_number, user_phone: mine, status: "ringing_you" });
  try {
    const d = await dial({ to: mine, from: l.from_number, client_state: encodeState({ c: row.id, l: "u" }), timeout_secs: 25, command_id: `u-${row.id}` });
    await patchCall(row.id, { user_leg: d.call_control_id, session_id: d.call_session_id ?? null });
  } catch (e) {
    await patchCall(row.id, { status: "failed", error: e instanceof Error ? e.message.slice(0, 200) : "dial failed", ended_at: new Date().toISOString() });
    throw e;
  }
  return row.id;
}

/** The assistant calls someone for the user (consent and hours are checked by the caller of this). */
export async function startAssistantCall(l: VoiceLine, to: string, name: string | null, dealId: string | null, threadId: string | null, purpose: CallPurpose): Promise<string> {
  const [row] = await insert<{ id: string }>("calls", { user_id: l.user_id, kind: "ai", purpose, phone: to, name, deal_id: dealId, thread_id: threadId, from_number: l.from_number, status: "ringing_them" });
  try {
    const d = await dial({
      to,
      from: l.from_number,
      client_state: encodeState({ c: row.id, l: "a" }),
      timeout_secs: 30,
      answering_machine_detection: "detect_beep",
      record: "record-from-answer",
      record_format: "mp3",
      record_channels: "dual",
      command_id: `a-${row.id}`,
    });
    await patchCall(row.id, { party_leg: d.call_control_id, session_id: d.call_session_id ?? null });
  } catch (e) {
    await patchCall(row.id, { status: "failed", error: e instanceof Error ? e.message.slice(0, 200) : "dial failed", ended_at: new Date().toISOString() });
    throw e;
  }
  return row.id;
}

/** Put the assistant on a live leg (an inbound caller nobody picked up for, or an assistant call that a person answered). */
export async function runAssistant(c: CallRow, ccid: string, purpose: CallPurpose, clientState: string) {
  const owner = await ownerName(c.user_id);
  const address = await dealAddress(c.deal_id);
  const them = purpose === "intake" ? null : c.name;
  await patchCall(c.id, { status: "assistant", purpose });
  await act(ccid, "gather_using_ai", {
    parameters: gatherSchema(purpose),
    greeting: assistantGreeting(purpose, owner, them, address),
    voice: VOICE(),
    assistant: { instructions: assistantInstructions(purpose, owner, address) },
    user_response_timeout_ms: 12000,
    client_state: clientState,
    command_id: `g-${c.id}-${ccid.slice(-8)}`,
  });
}
export async function assistantGoodbye(c: CallRow, ccid: string, clientState: string) {
  const owner = await ownerName(c.user_id);
  await act(ccid, "speak", { payload: assistantClosing(c.purpose ?? "intake", owner), voice: VOICE(), language: "en-US", client_state: clientState });
}

/** Wait, then wrap up (transcript lines can trail the hangup by a few seconds). Safe to call more than once. */
export function finalizeSoon(callId: string, ms = 12000) {
  later(new Promise((r) => setTimeout(r, ms)).then(() => finalize(callId)));
}

const host = () => env("SUPABASE_URL");
async function claim(callId: string): Promise<CallRow | null> {
  const key = env("SUPABASE_SERVICE_ROLE_KEY");
  const r = await fetch(`${host()}/rest/v1/calls?id=eq.${callId}&summarized_at=is.null&ended_at=not.is.null`, {
    method: "PATCH",
    headers: { apikey: key, Authorization: `Bearer ${key}`, "Content-Type": "application/json", Prefer: "return=representation" },
    body: JSON.stringify({ summarized_at: new Date().toISOString() }),
  });
  if (!r.ok) throw new Error(`claim call: ${r.status}`);
  return ((await r.json()) as CallRow[])[0] ?? null;
}

/** An optional AI gist of a talked call (Anthropic key set, within the daily AI cap). Never invents numbers. */
async function aiGist(lines: Line[], userId: string): Promise<string | null> {
  const key = env("ANTHROPIC_API_KEY");
  if (!key || lines.length < 2) return null;
  if (!(await useQuota(userId, "ai_drafts").catch(() => false))) return null;
  const convo = lines.slice(-80).map((l) => `${l.who === "you" ? "ME" : l.who === "assistant" ? "ASSISTANT" : "THEM"}: ${l.text}`).join("\n");
  try {
    const r = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: { "x-api-key": key, "anthropic-version": "2023-06-01", "content-type": "application/json" },
      body: JSON.stringify({
        model: env("ENVOY_MODEL") || "claude-haiku-5-5",
        max_tokens: 220,
        system:
          "Summarize this real estate phone call for the buyer's deal log in 2 to 4 short plain sentences: what the other person wants, the property's condition and timing if mentioned, any price THEY named, and what was agreed as the next step. Only use what was said. No headings, no bullet points.",
        messages: [{ role: "user", content: convo }],
      }),
      signal: AbortSignal.timeout(20000),
    });
    if (!r.ok) return null;
    const j = (await r.json()) as { content?: { type: string; text?: string }[] };
    const t = (j.content ?? []).filter((c) => c.type === "text").map((c) => c.text ?? "").join("").trim();
    return t ? t.slice(0, 700) : null;
  } catch {
    return null;
  }
}

/**
 * Wrap up a finished call once: outcome, summary, do-not-call / consent flags on the person, the deal it belongs to
 * (an inbound seller with an address gets a Lead-stage deal), a log entry on the deal and the follow-up task.
 */
export async function finalize(callId: string): Promise<void> {
  const c = await claim(callId);
  if (!c) return;
  const lines = Array.isArray(c.transcript) ? c.transcript : [];
  const assistantHandled = c.kind === "ai" || (c.kind === "inbound" && !!c.purpose);
  const status: CallStatus = c.kind === "inbound" && c.purpose ? "assistant" : c.status;
  const outcome = classifyCall(status, lines, c.gathered);
  const g = c.gathered ?? {};
  const name = c.name || (typeof g.caller_name === "string" && g.caller_name.trim() ? g.caller_name.trim().slice(0, 80) : null);
  let summary = callSummary({ kind: c.kind, status, name, durationS: c.duration_s, lines, gathered: c.gathered, outcome });
  const gist = !assistantHandled && c.status === "completed" ? await aiGist(lines, c.user_id) : null;
  if (gist) summary = summary.split("\n").slice(0, 1).concat(gist, summary.split("\n").slice(1).filter((l) => !l.startsWith("They said:"))).join("\n");

  // the person: one conversation per phone number, shared with texting
  const t = await upsertThread(c.user_id, c.phone, name, null, c.deal_id);
  const now = new Date().toISOString();
  const tPatch: Record<string, unknown> = {};
  if (outcome === "do_not_call") tPatch.do_not_call_at = now;
  // a call-back request on a recorded call the assistant handled becomes a consent record (30 days; voice.ts)
  const words = consentWordsFromCall(lines);
  if (g.ok_to_call_back === true && outcome !== "do_not_call" && assistantHandled && words) {
    const p = (await select<{ sender_name: string | null; full_name: string | null }>(`profiles?id=${eq(c.user_id)}&select=sender_name,full_name`).catch(() => []))[0];
    const business = callingBusiness(p?.sender_name, p?.full_name);
    if (business) {
      await insert("call_consents", { user_id: c.user_id, thread_id: t.id, phone: c.phone, how: "recorded_call", words, business, call_id: c.id }).catch((e) => console.error("consent record failed", e instanceof Error ? e.message : e));
      tPatch.call_ok_at = now;
    }
  }
  if (outcome === "do_not_call") await update("call_consents", `thread_id=${eq(t.id)}&revoked_at=is.null`, { revoked_at: now }).catch(() => null);
  if (g.ok_to_text === true && !t.opted_out) tPatch.text_ok_at = now;
  if (Object.keys(tPatch).length) await update("sms_threads", `id=${eq(t.id)}`, tPatch);

  // the deal: the call's, the thread's, or for a seller who called in with an address, a new Lead
  let dealId = c.deal_id ?? t.deal_id ?? null;
  const address = typeof g.property_address === "string" ? g.property_address.trim().slice(0, 160) : "";
  if (!dealId && address && g.reason === "selling") {
    const clean = address.split(",")[0].replace(/[%_*,()]/g, "").trim();
    const found = clean ? await select<{ id: string }>(`deals?user_id=${eq(c.user_id)}&address=ilike.${encodeURIComponent(`${clean}*`)}&select=id&order=created_at.desc&limit=1`).catch(() => []) : [];
    dealId = found[0]?.id ?? null;
    if (!dealId && clean) {
      const [d] = await insert<{ id: string }>("deals", { user_id: c.user_id, address: clean, stage: "lead", next_step: `${name ?? "A seller"} called in. Analyze it, then call back` }).catch(() => [] as { id: string }[]);
      dealId = d?.id ?? null;
    }
  }
  if (dealId && t.deal_id !== dealId) await update("sms_threads", `id=${eq(t.id)}`, { deal_id: dealId }).catch(() => null);

  if (dealId) {
    // a call the user was on counts as their action; one only the assistant handled is a note
    const humanTalked = c.kind === "bridge" || (c.kind === "inbound" && !c.purpose && c.status === "completed");
    await insert("deal_events", { user_id: c.user_id, deal_id: dealId, kind: humanTalked ? "call" : "note", agent: humanTalked ? "logger" : "envoy", party: name, body: summary.slice(0, 1500) }, { returning: false });
    const f = callFollowup(outcome, name, c.kind);
    if (f) {
      await insert(
        "deal_events",
        { user_id: c.user_id, deal_id: dealId, kind: "followup", agent: "envoy", party: name, body: f.body, due_at: new Date(Date.now() + f.inHours * 3600_000).toISOString(), task_key: `call:${c.id}` },
        { returning: false },
      ).catch(() => null); // task_key already used: fine
    }
  }
  await patchCall(c.id, { outcome, summary, name, deal_id: dealId, thread_id: t.id });
}

/** The number someone dialed belongs to which account? */
export async function lineByNumber(to: string): Promise<VoiceLine | null> {
  return (await select<VoiceLine>(`sms_lines?from_number=${eq(to)}&provider=eq.telnyx&select=user_id,provider,from_number,voice_ready,forward_to,ring_me,ai_answer`))[0] ?? null;
}
