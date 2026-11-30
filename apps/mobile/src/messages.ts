import { supabase } from "./supabase";
import { freshSession } from "./data";
import { nice, timeoutSignal } from "./format";

export interface Thread {
  id: string;
  phone: string;
  name: string | null;
  contact_id: string | null;
  deal_id: string | null;
  last_at: string;
  last_preview: string | null;
  unread: number;
  opted_out: boolean;
  text_ok_at: string | null;
}
export interface Msg {
  id: string;
  thread_id: string;
  campaign_id: string | null;
  direction: "in" | "out";
  body: string;
  status: "draft" | "queued" | "sending" | "sent" | "delivered" | "failed" | "received" | "cancelled";
  agent: string | null;
  error: string | null;
  media: { url: string; type?: string | null }[] | null;
  created_at: string;
}
export interface Campaign {
  id: string;
  deal_id: string | null;
  name: string;
  body: string;
  status: "draft" | "sending" | "done" | "cancelled";
  recipients: number;
  sent: number;
  failed: number;
  replies: number;
  approved_at: string | null;
  created_at: string;
}

/** A Messages error with the server's details (e.g. needsTextOk when the person hasn't agreed to texts yet). */
export class MessagesError extends Error {
  constructor(message: string, public data: Record<string, unknown> = {}) {
    super(message);
  }
}

async function call<T>(body: Record<string, unknown>): Promise<T> {
  await freshSession();
  const { data, error } = await supabase.functions.invoke<T & { error?: string }>("messages", { body, signal: timeoutSignal(90000) });
  if (error) {
    let msg = "Messages hit a snag. Check your connection and try again.";
    let extra: Record<string, unknown> = {};
    try {
      const j = await (error as { context?: Response }).context?.json();
      if (j?.error) msg = j.error;
      extra = j ?? {};
    } catch {
      // keep default
    }
    throw new MessagesError(msg, extra);
  }
  if (data && (data as { error?: string }).error) throw new MessagesError((data as { error: string }).error, data as Record<string, unknown>);
  return data as T;
}

export interface Line {
  provider: "telnyx" | "dialpad";
  from_number: string;
}
/** The user's texting line, or null if they don't have one yet. */
export async function lineStatus(): Promise<Line | null> {
  const { data, error } = await supabase.rpc("sms_line_status");
  if (error) throw new Error("Couldn't load Messages.");
  return ((data as Line[] | null) ?? [])[0] ?? null;
}
export interface TextingStatus {
  line: Line | null;
  /** "phone": texts go from the user's own phone (default). "line": from their Acq. Desk AI number or Dialpad. */
  mode: "phone" | "line";
  /** false while carriers won't take texts from the number yet (10DLC approval), with a plain-words note */
  canSend?: boolean;
  note?: string | null;
}
/** The line plus whether carriers will take texts from it yet. Never throws: falls back to the plain line check. */
export async function textingStatus(): Promise<TextingStatus> {
  try {
    return await call<TextingStatus>({ action: "status" });
  } catch {
    const line = await lineStatus().catch(() => null);
    return { line, mode: line?.provider === "dialpad" ? "line" : "phone", canSend: true, note: null };
  }
}

/** Acq. Desk AI gives the user a local number (the user tapped "Get my number"). */
export const getNumber = (areaCode: string) => call<{ ok: boolean; fromNumber: string }>({ action: "get_number", areaCode });
/** Use a number already bought in AcqDesk's Telnyx account. */
export const claimNumber = (phone: string) => call<{ ok: boolean; fromNumber: string }>({ action: "claim_number", phone });
export const connectDialpad = (apiKey: string, fromNumber: string) => call<{ ok: boolean; fromNumber: string; replies: boolean }>({ action: "connect", apiKey, fromNumber });
export const disconnectDialpad = () => call<{ ok: boolean }>({ action: "disconnect" });

export async function listThreads(): Promise<Thread[]> {
  const { data } = await supabase.from("sms_threads").select("*").order("last_at", { ascending: false }).limit(200);
  return ((data ?? []) as Thread[]).map((t) => ({ ...t, name: nice(t.name) }));
}
export async function listMessages(threadId: string): Promise<Msg[]> {
  const { data } = await supabase.from("sms_messages").select("*").eq("thread_id", threadId).neq("status", "cancelled").order("created_at").limit(500);
  return (data ?? []) as Msg[];
}
export async function markRead(threadId: string) {
  await supabase.from("sms_threads").update({ unread: 0 }).eq("id", threadId);
}
export interface SendResult {
  ok: boolean;
  threadId: string;
  status: Msg["status"];
  error: string | null;
  /** the first text in a conversation gets "Reply STOP to opt out." added */
  addedOptOut: boolean;
}
/**
 * The user tapped Send: the server checks they may be texted, then sends from the user's texting number.
 * textOk = the user confirms this person agreed to get texts from them (needed for a new number).
 * Throws MessagesError with data.needsTextOk when that confirmation is missing.
 */
export const sendText = (p: { threadId?: string; phone?: string; name?: string | null; contactId?: string | null; dealId?: string | null; body: string; fromDraft?: boolean; textOk?: boolean }) =>
  call<SendResult>({ action: "send", ...p });
/** Resend a failed text. */
export const retryText = (messageId: string) => call<{ ok: boolean; status: Msg["status"]; error: string | null }>({ action: "retry", messageId });
/** The user confirms (or takes back) that this person agreed to get texts. */
export const setTextOk = (threadId: string, on = true) => call<{ ok: boolean }>({ action: "text_ok", threadId, on });
/** Ask Envoy for a fresh reply draft. */
export const askEnvoy = (threadId: string) => call<{ draft: string; ai: boolean }>({ action: "draft", threadId });

export async function listCampaigns(): Promise<Campaign[]> {
  const { data } = await supabase.from("sms_campaigns").select("*").order("created_at", { ascending: false }).limit(100);
  return (data ?? []) as Campaign[];
}
export async function saveCampaign(c: { id?: string; name: string; body: string; deal_id?: string | null }): Promise<Campaign> {
  const row = { name: c.name, body: c.body, deal_id: c.deal_id ?? null };
  const q = c.id ? supabase.from("sms_campaigns").update(row).eq("id", c.id).select().single() : supabase.from("sms_campaigns").insert(row).select().single();
  const { data, error } = await q;
  if (error || !data) throw new Error("Couldn't save the blast.");
  return data as Campaign;
}
export const deleteCampaign = async (id: string) => {
  await supabase.from("sms_campaigns").delete().eq("id", id).eq("status", "draft");
};
/** The user approved the blast: queue it to the picked, opted-in buyers. */
export const approveCampaign = (campaignId: string, contactIds: string[]) => call<{ queued: number; skipped: number; sent: number; failed: number }>({ action: "approve", campaignId, contactIds });

/** Live updates for the inbox: only this user's rows (filtered at the server, so it scales). */
export function listenForMessages(onChange: () => void): () => void {
  let ch: ReturnType<typeof supabase.channel> | null = null;
  let stopped = false;
  supabase.auth.getSession().then(({ data }) => {
    const uid = data.session?.user.id;
    if (stopped || !uid) return;
    const filter = `user_id=eq.${uid}`;
    ch = supabase
      .channel(`sms-${uid}-${Math.random().toString(36).slice(2)}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "sms_messages", filter }, onChange)
      .on("postgres_changes", { event: "*", schema: "public", table: "sms_threads", filter }, onChange)
      .subscribe();
  });
  return () => {
    stopped = true;
    if (ch) supabase.removeChannel(ch);
  };
}

/** Phone mode: the user texted a blast's buyers one by one from their phone. Record it as done. */
export async function markCampaignTexted(id: string, count: number) {
  const { error } = await supabase
    .from("sms_campaigns")
    .update({ status: "done", recipients: count, sent: count, approved_at: new Date().toISOString() })
    .eq("id", id);
  if (error) throw new Error("Couldn't save the blast.");
}

/** Phone mode: record a text the user just sent from their own phone, so the conversation keeps its history. */
export const logPhoneText = (p: { threadId?: string; phone?: string; name?: string | null; contactId?: string | null; dealId?: string | null; body: string; fromDraft?: boolean; textOk?: boolean }) =>
  call<{ ok: boolean; threadId: string }>({ action: "log_out", ...p });
/** Phone mode: save the reply they sent to the user's phone; Envoy drafts the answer (unless it was STOP). */
export const logReply = (threadId: string, body: string) => call<{ ok: boolean; draft?: string; ai?: boolean; optedOut?: boolean }>({ action: "log_in", threadId, body });
