// The market's read on one deal (Hestia, the market loop): the standing bid and the finished flips nearby.
// Server: supabase/functions/hestia `house`. Rules and wording: packages/engine/src/marketLoop.ts.
import type { DealTwin, StandingBid } from "@ares/engine";
import { supabase } from "./supabase";

export interface MarketRead {
  bid: StandingBid | null;
  twins: DealTwin[];
  note: string;
  twinsNote: string;
}

/** Null when the function isn't deployed yet or the deal has no ZIP: the panel then stays hidden. */
export async function marketRead(dealId: string): Promise<MarketRead | null> {
  try {
    const { data, error } = await supabase.functions.invoke<MarketRead & { error?: string }>("hestia", { body: { action: "house", deal_id: dealId } });
    if (error || !data || data.error) return null;
    // an answer without the list (an older or half-deployed function) must not break the deal screen
    return { ...data, twins: Array.isArray(data.twins) ? data.twins : [] };
  } catch {
    return null;
  }
}
