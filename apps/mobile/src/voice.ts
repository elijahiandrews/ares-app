// Calls through the user's Acq.Desk number (server: the `voice` function; events: `telnyx-voice`).
import { supabase } from "./supabase";
import { freshSession } from "./data";
import { timeoutSignal } from "./format";

export type CallStatus = "ringing_you" | "ringing_them" | "in_progress" | "assistant" | "completed" | "no_answer" | "busy" | "voicemail" | "canceled" | "failed";
export interface Call {
  id: string;
  kind: "bridge" | "inbound" | "ai";
  purpose: "intake" | "followup" | "schedule" | null;
  phone: string;
  name: string | null;
  deal_id: string | null;
  thread_id: string | null;
  status: CallStatus;
  answered_at: string | null;
  ended_at: string | null;
  duration_s: number | null;
  recording_id: string | null;
  session_id: string | null;
  transcript: { who: "you" | "them" | "assistant"; text: string }[];
  gathered: Record<string, unknown> | null;
  outcome: string | null;
  summary: string | null;
  error: string | null;
  created_at: string;
}
export const LIVE: CallStatus[] = ["ringing_you", "ringing_them", "in_progress", "assistant"];
export const isLive = (c: Pick<Call, "status">) => LIVE.includes(c.status);

export class VoiceError extends Error {
  constructor(message: string, public data: Record<string, unknown> = {}) {
    super(message);
  }
}
async function call<T>(body: Record<string, unknown>): Promise<T> {
  await freshSession();
  const { data, error } = await supabase.functions.invoke<T & { error?: string }>("voice", { body, signal: timeoutSignal(30000) });
  if (error) {
    let msg = "Calls hit a snag. Check your connection and try again.";
    let extra: Record<string, unknown> = {};
    try {
      const j = await (error as { context?: Response }).context?.json();
      if (j?.error) msg = j.error;
      extra = j ?? {};
    } catch {
      // keep default
    }
    throw new VoiceError(msg, extra);
  }
  if (data && (data as { error?: string }).error) throw new VoiceError((data as { error: string }).error, data as Record<string, unknown>);
  return data as T;
}

export interface VoiceStatus {
  ready: boolean;
  note: string | null;
  line: { from_number: string; ring_me: boolean; ai_answer: boolean; my_phone: string | null } | null;
  live: Pick<Call, "id" | "kind" | "status" | "phone" | "name" | "deal_id"> | null;
}
let cached: { at: number; s: VoiceStatus } | null = null;
/** Never throws: "not ready" on any error, so screens fall back to calling from the phone. */
export async function voiceStatus(fresh = false): Promise<VoiceStatus> {
  if (!fresh && cached && Date.now() - cached.at < 60_000) return cached.s;
  try {
    const s = await call<VoiceStatus>({ action: "status" });
    cached = { at: Date.now(), s };
    return s;
  } catch {
    return { ready: false, note: null, line: null, live: null };
  }
}

type Who = { phone?: string; threadId?: string; name?: string | null; dealId?: string | null; contactId?: string | null };
/** Ring my phone, then connect me to them (recorded, transcribed, summarized on the deal). */
export const placeCall = (w: Who & { override?: boolean }) => call<{ ok: true; callId: string; threadId: string; note: string }>({ action: "call", ...w });
/** My assistant calls them (only people who agreed to calls; 9 AM to 8 PM their time). */
export const assistantCall = (w: Who & { purpose?: "followup" | "schedule" | "intake" }) => call<{ ok: true; callId: string; threadId: string; note: string }>({ action: "assistant_call", ...w });
export const hangupCall = (callId: string) => call<{ ok: true }>({ action: "hangup", callId });
export const recordingLink = (callId: string) => call<{ url: string }>({ action: "recording", callId });
/** Record that they agreed to calls from the assistant: how, their exact words and the business named (call_consents). */
export type ConsentInput = { how: "written" | "text" | "web_form" | "recorded_call"; words: string; business?: string; recordingUrl?: string; callId?: string };
export const setCallOk = (w: Who, consent: ConsentInput) => call<{ ok: true; threadId: string }>({ action: "call_ok", ...w, on: true, ...consent });
export const revokeCallOk = (w: Who) => call<{ ok: true; threadId: string }>({ action: "call_ok", ...w, on: false });
export const setDoNotCall = (w: Who, on = true) => call<{ ok: true; threadId: string }>({ action: "dnc", ...w, on });
export async function saveVoiceSettings(p: { ringMe?: boolean; aiAnswer?: boolean; myPhone?: string | null }) {
  const r = await call<{ ok: true }>({ action: "settings", ...p });
  cached = null;
  return r;
}

export async function listCalls(opts: { dealId?: string; limit?: number } = {}): Promise<Call[]> {
  let q = supabase.from("calls").select("id,kind,purpose,phone,name,deal_id,thread_id,status,answered_at,ended_at,duration_s,recording_id,session_id,transcript,gathered,outcome,summary,error,created_at").neq("kind", "desk").order("created_at", { ascending: false }).limit(opts.limit ?? 50);
  // desk calls (the user talking to their agents) show in the Talk panel, not the Calls list
  if (opts.dealId) q = q.eq("deal_id", opts.dealId);
  const { data } = await q;
  return (data ?? []) as Call[];
}
export async function getCall(id: string): Promise<Call | null> {
  const { data } = await supabase.from("calls").select("*").eq("id", id).maybeSingle();
  return (data as Call | null) ?? null;
}

/** Live updates for the user's calls (realtime, filtered to their own rows). Returns an unsubscribe. */
export function watchCalls(uid: string, onChange: (c: Call) => void): () => void {
  const ch = supabase
    .channel(`calls-${uid}-${Math.random().toString(36).slice(2)}`)
    .on("postgres_changes", { event: "*", schema: "public", table: "calls", filter: `user_id=eq.${uid}` }, (p) => p.new && onChange(p.new as Call))
    .subscribe();
  return () => {
    supabase.removeChannel(ch);
  };
}

/** Plain words for a call's state. */
export function callStatusText(c: Pick<Call, "status" | "kind" | "name" | "error">): string {
  const who = c.name ?? "them";
  switch (c.status) {
    case "ringing_you":
      return c.kind === "inbound" ? `${who} is calling. Ringing your phone…` : "Ringing your phone. Answer and press 1.";
    case "ringing_them":
      return c.kind === "ai" ? `Your assistant is calling ${who}…` : `Calling ${who}…`;
    case "in_progress":
      return `On the call with ${who} · recorded`;
    case "assistant":
      return `Your assistant is talking with ${who}`;
    case "completed":
      return "Call ended";
    case "no_answer":
      return "No answer";
    case "busy":
      return "Busy";
    case "voicemail":
      return c.kind === "ai" ? "Voicemail: your assistant left a message" : "Voicemail";
    case "canceled":
      return "Not connected";
    case "failed":
      return c.error ?? "The call didn't go through";
  }
}
export const callLength = (s: number | null) => (s == null ? "" : s < 60 ? `${s}s` : `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`);
