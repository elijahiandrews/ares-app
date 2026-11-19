import type { DealAnswer } from "@ares/engine";

/**
 * The three answers come from the A.R.E.S. `lookup` function in Supabase,
 * which reads live City of Detroit county sales (packages/engine/src/sources/detroit.ts).
 * The URL and the anon key are public by design; row-level security protects user data.
 */
const SUPABASE_URL = "https://hnonwatsxxmhwypbjtzt.supabase.co";
const SUPABASE_ANON_KEY =
  "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Imhub253YXRzeHhtaHd5cGJqdHp0Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTUwNTU2NjIsImV4cCI6MjExMDYzMTY2Mn0.X7ImUYdCuXPQUDHj3I8pswwOF837SvkmCJhiyzgffMc";

export type LiveAnswer = DealAnswer & { source?: string; parcelId?: string };

export async function lookup(address: string): Promise<LiveAnswer> {
  if (!address.trim()) throw new Error("Type an address first.");
  let res: Response;
  try {
    res = await fetch(`${SUPABASE_URL}/functions/v1/lookup`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${SUPABASE_ANON_KEY}`,
        apikey: SUPABASE_ANON_KEY,
      },
      body: JSON.stringify({ address }),
    });
  } catch {
    throw new Error("No connection. Check your signal and try again.");
  }
  const body = (await res.json().catch(() => ({}))) as LiveAnswer & { error?: string };
  if (!res.ok || body.error) throw new Error(body.error ?? `Lookup failed (${res.status}). Try again.`);
  return body;
}
