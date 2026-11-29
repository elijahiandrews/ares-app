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
}
export interface Msg {
  id: string;
  thread_id: string;
  campaign_id: string | null;
  direction: "in" | "out";
  body: string;
  status: "draft" | "queued" | "sent" | "delivered" | "failed" | "received" | "cancelled";
  agent: string | null;
  error: string | null;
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

async function call<T>(body: Record<string, unknown>): Promise<T> {
  await freshSession();
  const { data, error } = await supabase.functions.invoke<T & { error?: string }>("messages", { body, signal: timeoutSignal(90000) });
  if (error) {
    let msg = "Messages hit a snag. Try again.";
    try {
      const j = await (error as { context?: Response }).context?.json();
      if (j?.error) msg = j.error;
    } catch {
      // keep default
    }
    throw new Error(msg);
  }
  if (data && (data as { error?: string }).error) throw new Error((data as { error: string }).error);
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
/** AcqDesk gives the user a local number (the user tapped "Get my number"). */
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
/** The user tapped Send: the server checks opt-in, then sends through Dialpad. */
export const sendText = (p: { threadId?: string; phone?: string; name?: string | null; contactId?: string | null; dealId?: string | null; body: string; fromDraft?: boolean }) =>
  call<{ ok: boolean; threadId: string; sent: number; failed: number }>({ action: "send", ...p });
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

/** Live updates for the inbox. */
export function listenForMessages(onChange: () => void): () => void {
  // Only this account's rows: an unfiltered listener makes the database check every account's texts against every open inbox.
  let ch: ReturnType<typeof supabase.channel> | null = null;
  let stopped = false;
  supabase.auth.getSession().then(({ data }) => {
    const uid = data.session?.user.id;
    if (!uid || stopped) return;
    const filter = `user_id=eq.${uid}`;
    ch = supabase
      .channel(`sms-${uid}-${Math.random().toString(36).slice(2, 8)}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "sms_messages", filter }, onChange)
      .on("postgres_changes", { event: "*", schema: "public", table: "sms_threads", filter }, onChange)
      .subscribe();
  });
  return () => {
    stopped = true;
    if (ch) supabase.removeChannel(ch);
  };
}
