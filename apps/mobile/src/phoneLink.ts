import { Platform } from "react-native";
import AsyncStorage from "@react-native-async-storage/async-storage";
import * as SMS from "expo-sms";
import { supabase } from "./supabase";

/**
 * Phone link: the web dashboard hands messages to the user's phone, which opens them in its own
 * Messages/Mail/Phone so they go out from the user's real number and email. The phone is "linked"
 * simply by being signed in to the same account; this file tracks devices and the outbox.
 */

export interface OutboxItem {
  id: string;
  deal_id: string | null;
  channel: "text" | "email" | "call";
  to_name: string | null;
  to_address: string;
  subject: string | null;
  body: string;
  agent: string | null;
  status: "queued" | "opened" | "sent" | "cancelled" | "failed";
  created_at: string;
}

export interface Device {
  id: string;
  platform: string;
  label: string | null;
  can_text: boolean;
  last_seen: string;
}

const KEY = "ares.device.id";
let cached: string | null = null;

export async function deviceId(): Promise<string> {
  if (cached) return cached;
  let id: string | null = null;
  try {
    id = Platform.OS === "web" ? window.localStorage.getItem(KEY) : await AsyncStorage.getItem(KEY);
  } catch {
    id = null;
  }
  if (!id) {
    id = `${Platform.OS}-${Math.random().toString(36).slice(2)}${Date.now().toString(36)}`;
    try {
      if (Platform.OS === "web") window.localStorage.setItem(KEY, id);
      else await AsyncStorage.setItem(KEY, id);
    } catch {
      // a fresh id next time is fine
    }
  }
  cached = id;
  return id;
}

/** Say "this device is here" (called when the app opens and every couple of minutes while it's open). */
export async function heartbeat() {
  const { data } = await supabase.auth.getSession();
  if (!data.session) return;
  const canText = Platform.OS !== "web" && (await SMS.isAvailableAsync().catch(() => false));
  const label = Platform.OS === "ios" ? "iPhone" : Platform.OS === "android" ? "Android phone" : "Web";
  await supabase
    .from("devices")
    .upsert({ id: await deviceId(), user_id: data.session.user.id, platform: Platform.OS, label, can_text: canText, last_seen: new Date().toISOString() })
    .then(() => undefined, () => undefined);
}

/** The user's linked phone, most recently active first. */
export async function linkedPhone(): Promise<Device | null> {
  const { data } = await supabase.from("devices").select("*").eq("can_text", true).order("last_seen", { ascending: false }).limit(1);
  return ((data ?? [])[0] as Device | undefined) ?? null;
}

export async function queueToPhone(item: Omit<OutboxItem, "id" | "status" | "created_at">) {
  const { error } = await supabase.from("outbox").insert({ ...item, status: "queued" });
  if (error) throw new Error("Couldn't reach your phone. Try again.");
}

export async function queuedForPhone(): Promise<OutboxItem[]> {
  const { data } = await supabase.from("outbox").select("*").eq("status", "queued").order("created_at");
  return (data ?? []) as OutboxItem[];
}

export async function markOutbox(id: string, status: OutboxItem["status"]) {
  await supabase.from("outbox").update({ status, handled_at: new Date().toISOString() }).eq("id", id);
}

/** Live: run `onItem` whenever the dashboard sends something to this phone. Returns an unsubscribe. */
export function listenForPhoneMessages(userId: string, onItem: (i: OutboxItem) => void) {
  const ch = supabase
    .channel(`outbox-${userId}`)
    .on("postgres_changes", { event: "INSERT", schema: "public", table: "outbox", filter: `user_id=eq.${userId}` }, (p) => onItem(p.new as OutboxItem))
    .subscribe();
  return () => {
    supabase.removeChannel(ch);
  };
}

export const ago = (iso: string) => {
  const m = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  if (m < 2) return "active now";
  if (m < 60) return `active ${m} min ago`;
  const h = Math.round(m / 60);
  return h < 24 ? `active ${h} hr ago` : `active ${Math.round(h / 24)} days ago`;
};
