import type { DealAnswer } from "@ares/engine";
import { supabase } from "./supabase";
import { freshSession, niceAnswer } from "./data";

/**
 * The three answers come from the A.R.E.S. `lookup` function in Supabase,
 * which reads live City of Detroit county sales and the signed-in user's buy box.
 */
export type LiveAnswer = DealAnswer & { source?: string; parcelId?: string; location?: { lat: number; lng: number } | null };

export async function lookup(address: string, rehabLevel: "light" | "medium" | "heavy" = "medium"): Promise<LiveAnswer> {
  if (!address.trim()) throw new Error("Type an address first.");
  await freshSession();
  const { data, error } = await supabase.functions.invoke<LiveAnswer & { error?: string }>("lookup", {
    body: { address, rehabLevel },
  });
  if (error) {
    // the function returns { error } with a readable message on 4xx/5xx
    let msg = "Lookup failed. Try again.";
    try {
      const body = await (error as { context?: Response }).context?.json();
      if (body?.error) msg = body.error;
    } catch {
      if (/fetch|network/i.test(String(error.message))) msg = "No connection. Check your signal and try again.";
    }
    throw new Error(msg);
  }
  if (!data || data.error) throw new Error(data?.error ?? "Lookup failed. Try again.");
  return niceAnswer(data) as LiveAnswer;
}
