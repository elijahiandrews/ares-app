import { countyLine, matchScore, readAddress, type CountyRecord, type DealAnswer } from "@ares/engine";
import { planLimitFrom } from "./limits";
import { supabase } from "./supabase";
import { freshSession, niceAnswer } from "./data";
import { timeoutSignal } from "./format";
import { track } from "./pixel";
import type { CountyHouse } from "./search";

/**
 * The three answers come from the `lookup` function in Supabase,
 * which reads live county sales and the signed-in user's buy box.
 */
export type LiveAnswer = DealAnswer & {
  source?: string;
  parcelId?: string;
  location?: { lat: number; lng: number } | null;
  /** Set when the county didn't answer and saved county data was used: when that data was pulled. */
  countyAsOf?: string | null;
  /** Last day of sales on file, where the county publishes them once a year. */
  salesThrough?: string | null;
};

/** The county's servers are down or slow and there's nothing saved for this address. */
export class CountyDown extends Error {
  constructor() {
    super("The county's records aren't answering right now.");
  }
}

/** Nothing on record says exactly what was typed; these are the closest houses to choose from. */
export class WhichHouse extends Error {
  constructor(message: string, readonly choices: CountyHouse[]) {
    super(message);
  }
}

/** The last numbers this user got for an address (their search history, then their deals). */
async function savedAnswer(address: string): Promise<LiveAnswer | null> {
  const t = readAddress(address);
  const n = countyLine(t).replace(/[%_]/g, "");
  if (!/^\d+\S?\s+\S/.test(n)) return null;
  // only the house that was typed: "123 Main" must not bring back 123 Maine
  const isIt = (r: { address: string; zip: string | null }) => matchScore(t, { address: r.address, zip: r.zip ?? "" }) === 100;
  try {
    const { data: s } = await supabase.from("searches").select("address, zip, answer, created_at").ilike("address", `${n}%`).order("created_at", { ascending: false }).limit(20);
    const hit = ((s ?? []) as { address: string; zip: string | null; answer: LiveAnswer | null; created_at: string }[]).find(isIt);
    if (hit?.answer) return { ...hit.answer, countyAsOf: hit.created_at };
    const { data: d } = await supabase.from("deals").select("address, zip, answer, updated_at").ilike("address", `${n}%`).limit(20);
    const deal = ((d ?? []) as { address: string; zip: string | null; answer: LiveAnswer | null; updated_at: string }[]).find(isIt);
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

/** The house is on file but can't be valued: what the county published, and why there's no price. */
export class RecordOnly extends Error {
  constructor(readonly record: CountyRecord) {
    super(record.why);
  }
}

async function callLookup(address: string, rehabLevel: string, ref?: string): Promise<LiveAnswer> {
  const { data, error } = await supabase.functions.invoke<LiveAnswer & { error?: string; countyDown?: boolean; record?: CountyRecord }>("lookup", {
    body: { address, rehabLevel, ref },
    // never let a stuck county call hang the screen
    signal: timeoutSignal(35000),
  });
  if (error) {
    let body: { error?: string; code?: string; countyDown?: boolean; choices?: CountyHouse[] } | null = null;
    try {
      body = await (error as { context?: Response }).context?.json();
    } catch {
      body = null;
    }
    if (body?.countyDown) throw new CountyDown();
    const capped = planLimitFrom(body?.error, (body as { code?: string } | null)?.code);
    if (capped) throw capped;
    if (body?.code === "choose" && body.choices?.length) throw new WhichHouse(body.error ?? "Which house did you mean?", body.choices);
    if (body?.error) throw new Error(body.error);
    if (/abort|timeout/i.test(String(error.message) + String((error as { context?: unknown }).context))) throw new CountyDown();
    if (/fetch|network/i.test(String(error.message))) throw new Error("No connection. Check your signal and try again.");
    throw new CountyDown();
  }
  if (data?.record) throw new RecordOnly(data.record);
  if (!data || data.error) throw new Error(data?.error ?? "Lookup failed. Try again.");
  return data;
}

/**
 * Price an address. If the county is down or slow, Acq.Desk tries once more, then falls back to
 * the last numbers saved for that address, marked with when they were pulled (`countyAsOf`).
 */
export async function lookup(address: string, rehabLevel: "light" | "medium" | "heavy" = "medium", ref?: string): Promise<LiveAnswer> {
  if (!address.trim()) throw new Error("Type an address first.");
  await freshSession();
  try {
    const a = niceAnswer(withLocation(await callLookup(address, rehabLevel, ref))) as LiveAnswer;
    track("Search", { content_category: "analysis" });
    return a;
  } catch (e) {
    if (!(e instanceof CountyDown)) throw e;
  }
  const saved = await savedAnswer(address);
  if (saved) return niceAnswer(withLocation(saved)) as LiveAnswer;
  // one more try after a short pause; county hiccups are often brief
  await new Promise((r) => setTimeout(r, 2500));
  return niceAnswer(withLocation(await callLookup(address, rehabLevel, ref))) as LiveAnswer;
}
