import { canSuggest, readAddress } from "@ares/engine";
import { freshSession } from "./data";
import { supabase } from "./supabase";

/** A house on this desk (a deal, or a lead that isn't one yet). */
export interface MyHouse { address: string; zip: string | null; deal_id: string | null; stage: string | null; max_offer: number | null; lead_id: string | null; owner: string | null }
export interface MyContact { id: string; name: string; phone: string | null; email: string | null }
/** A house in county records. `line` finds exactly this house again. */
export interface CountyHouse { address: string; zip: string; place: string; line: string }

export async function searchDesk(text: string): Promise<{ houses: MyHouse[]; contacts: MyContact[] }> {
  const t = readAddress(text);
  const { data, error } = await supabase.rpc("desk_search", { p_text: text.trim(), p_line: t.number ? t.line.replace(/\s+(STREET|ST|AVENUE|AVE|ROAD|RD|BOULEVARD|BLVD|DRIVE|DR|COURT|CT|PLACE|PL|LANE|LN)$/, "") : null });
  if (error || !data) return { houses: [], contacts: [] };
  return data as { houses: MyHouse[]; contacts: MyContact[] };
}

export async function suggestHouses(text: string): Promise<CountyHouse[]> {
  if (!canSuggest(readAddress(text))) return [];
  await freshSession();
  const { data } = await supabase.functions.invoke<{ houses?: CountyHouse[] }>("lookup", { body: { action: "suggest", q: text } });
  return data?.houses ?? [];
}

/** The last few addresses analyzed on this account, newest first. */
export async function recentSearches(): Promise<{ address: string; zip: string | null }[]> {
  const { data } = await supabase.from("searches").select("address,zip").order("created_at", { ascending: false }).limit(30);
  const seen = new Set<string>();
  return ((data ?? []) as { address: string; zip: string | null }[]).filter((r) => !seen.has(r.address) && !!seen.add(r.address)).slice(0, 5);
}
