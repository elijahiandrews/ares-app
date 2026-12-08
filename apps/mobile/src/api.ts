import type { DealAnswer } from "@ares/engine";
import { planLimitFrom } from "./limits";
import { supabase } from "./supabase";
import { freshSession, niceAnswer } from "./data";
import { timeoutSignal } from "./format";
import { track } from "./pixel";

/**
 * The three answers come from the A.R.E.S. `lookup` function in Supabase,
 * which reads live City of Detroit county sales and the signed-in user's buy box.
 */
export type LiveAnswer = DealAnswer & {
  source?: string;
  parcelId?: string;
  location?: { lat: number; lng: number } | null;
  /** Set when the county didn't answer and saved county data was used: when that data was pulled. */
  countyAsOf?: string | null;
};

/** The county's servers are down or slow and there's nothing saved for this address. */
export class CountyDown extends Error {
  constructor() {
    super("Detroit's county records aren't answering right now.");
  }
}

const SUFFIX = /\b(STREET|ST|AVENUE|AVE|ROAD|RD|BOULEVARD|BLVD|DRIVE|DR|COURT|CT|PLACE|PL|LANE|LN|PARKWAY|PKWY|TERRACE|TER)\b\s*$/;
const norm = (a: string) => (a.split(",")[0] ?? "").toUpperCase().replace(/[.#%_]/g, " ").replace(SUFFIX, "").replace(/\s+/g, " ").trim();

/** The last numbers this user got for an address (their search history, then their deals). */
async function savedAnswer(address: string): Promise<LiveAnswer | null> {
  const n = norm(address);
  if (!/^\d+\s+\S/.test(n)) return null;
  try {
    const { data: s } = await supabase.from("searches").select("answer, created_at").ilike("address", `${n}%`).order("created_at", { ascending: false }).limit(1);
    const hit = s?.[0] as { answer: LiveAnswer | null; created_at: string } | undefined;
    if (hit?.answer) return { ...hit.answer, countyAsOf: hit.created_at };
    const { data: d } = await supabase.from("deals").select("answer, updated_at").ilike("address", `${n}%`).limit(1);
    const deal = d?.[0] as { answer: LiveAnswer | null; updated_at: string } | undefined;
    if (deal?.answer) return { ...deal.answer, countyAsOf: deal.updated_at };
  } catch {
    // nothing saved
  }
  return null;
}

function withLocation(a: LiveAnswer): LiveAnswer {
  if (a.location || a.subject.lat == null || a.subject.lng == null) return a;
  return { ...a, location: { lat: a.subject.lat, lng: a.subject.lng } };
}

async function callLookup(address: string, rehabLevel: string): Promise<LiveAnswer> {
  const { data, error } = await supabase.functions.invoke<LiveAnswer & { error?: string; countyDown?: boolean }>("lookup", {
    body: { address, rehabLevel },
    // never let a stuck county call hang the screen
    signal: timeoutSignal(35000),
  });
  if (error) {
    let body: { error?: string; countyDown?: boolean } | null = null;
    try {
      body = await (error as { context?: Response }).context?.json();
    } catch {
      body = null;
    }
    if (body?.countyDown) throw new CountyDown();
    const capped = planLimitFrom(body?.error, (body as { code?: string } | null)?.code);
    if (capped) throw capped;
    if (body?.error) throw new Error(body.error);
    if (/abort|timeout/i.test(String(error.message) + String((error as { context?: unknown }).context))) throw new CountyDown();
    if (/fetch|network/i.test(String(error.message))) throw new Error("No connection. Check your signal and try again.");
    throw new CountyDown();
  }
  if (!data || data.error) throw new Error(data?.error ?? "Lookup failed. Try again.");
  return data;
}

/**
 * Price an address. If the county is down or slow, Acq.Desk tries once more, then falls back to
 * the last numbers saved for that address, marked with when they were pulled (`countyAsOf`).
 */
export async function lookup(address: string, rehabLevel: "light" | "medium" | "heavy" = "medium"): Promise<LiveAnswer> {
  if (!address.trim()) throw new Error("Type an address first.");
  await freshSession();
  try {
    const a = niceAnswer(withLocation(await callLookup(address, rehabLevel))) as LiveAnswer;
    track("Search", { content_category: "analysis" });
    return a;
  } catch (e) {
    if (!(e instanceof CountyDown)) throw e;
  }
  const saved = await savedAnswer(address);
  if (saved) return niceAnswer(withLocation(saved)) as LiveAnswer;
  // one more try after a short pause; county hiccups are often brief
  await new Promise((r) => setTimeout(r, 2500));
  return niceAnswer(withLocation(await callLookup(address, rehabLevel))) as LiveAnswer;
}
