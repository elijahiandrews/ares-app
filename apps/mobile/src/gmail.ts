// Connected Gmail for buyer intros (Phase 2b; migration 0049, function `gmail`). Tokens never reach the app: it only
// asks whether Gmail is connected, opens Google's consent page, and queues approved intros to send.
import { Linking, Platform } from "react-native";
import { supabase } from "./supabase";

export interface GmailStatus {
  connected: boolean;
  email?: string;
  since?: string;
  problem?: string | null;
}

export async function myGmail(): Promise<GmailStatus | null> {
  const { data, error } = await supabase.rpc("my_gmail");
  if (error) return null; // before migration 0049
  return (data as GmailStatus | null) ?? null;
}

export async function connectGmail() {
  const { data, error } = await supabase.functions.invoke<{ url?: string; error?: string }>("gmail", { body: { action: "connect" } });
  if (error || !data?.url) throw new Error(data?.error ?? "Gmail isn't available right now.");
  if (Platform.OS === "web" && typeof window !== "undefined") window.location.href = data.url;
  else await Linking.openURL(data.url);
}

export async function disconnectGmail() {
  const { data, error } = await supabase.functions.invoke<{ error?: string }>("gmail", { body: { action: "disconnect" } });
  if (error || data?.error) throw new Error(data?.error ?? "Couldn't disconnect Gmail. Try again.");
}

export async function queueGmail(ids: string[]): Promise<number> {
  const { data, error } = await supabase.rpc("queue_intros_gmail", { p_ids: ids });
  if (error) throw new Error(error.message || "Couldn't queue the intros.");
  return Number(data ?? 0);
}

/** What Google's redirect back said (?gmail=connected|cancelled|failed|expired), once, on the web. */
export function gmailReturn(): string | null {
  if (Platform.OS !== "web" || typeof window === "undefined") return null;
  const v = new URLSearchParams(window.location.search).get("gmail");
  if (!v) return null;
  const u = new URL(window.location.href);
  u.searchParams.delete("gmail");
  window.history.replaceState(null, "", u.toString());
  return v;
}
