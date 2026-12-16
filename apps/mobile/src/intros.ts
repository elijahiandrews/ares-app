// Buyer intros, Phase 2a (Acq.Desk Pro, Wholesaler mode; migration 0048). The app ranks the desk's buyers and drafts
// each email (engine intros.ts); approve_intros is the approval record; the user's mail app sends each one.
import { buyerReplyKind, type BuyerPurchase, type BuyerReplyKind, type InferredBuyBox, type IntroContact } from "@ares/engine";
import { supabase } from "./supabase";

const SITE = process.env.EXPO_PUBLIC_SITE_URL ?? "https://acqdesk.app";
export const stopUrl = (token: string) => `${SITE}/stop?u=${token}`;

export interface IntroRow {
  id: string;
  contact_id: string | null;
  email: string;
  name: string;
  subject: string;
  body: string;
  status: "approved" | "queued" | "sent" | "replied" | "cancelled" | "failed";
  approved_at: string;
  sent_at: string | null;
  reply: string | null;
  reply_kind: BuyerReplyKind | null;
}

type ContactRow = {
  id: string; name: string; email: string | null; do_not_contact: boolean; zips: string[] | null; max_price: number | null;
  strategy: string | null; market: string | null; market_key: string | null; unsub_token: string;
};
type MarketRow = {
  market: string; key: string; zips: string[]; price_low: number | null; price_high: number | null; median_price: number | null;
  tier: InferredBuyBox["tier"] | null; strategy: InferredBuyBox["strategy"] | null; condition: InferredBuyBox["condition"] | null;
  per_quarter: number | null; last_buy_at: string | null; buys_12m: number; purchases: BuyerPurchase[] | null;
};

/** The desk's buyers (Contacts marked as buyers), joined to what the county deeds say they bought. */
export async function introContacts(): Promise<(IntroContact & { unsubToken: string })[]> {
  const { data, error } = await supabase
    .from("buyer_contacts")
    .select("id,name,email,do_not_contact,zips,max_price,strategy,market,market_key,unsub_token")
    .eq("strategy", "buyer")
    .limit(1000);
  if (error) throw new Error("Your buyers didn't load.");
  const rows = (data ?? []) as ContactRow[];
  const keys = rows.filter((r) => r.market_key).map((r) => r.market_key!);
  const market = new Map<string, MarketRow>();
  for (let i = 0; i < keys.length; i += 100) {
    const { data: m } = await supabase
      .from("market_buyers")
      .select("market,key,zips,price_low,price_high,median_price,tier,strategy,condition,per_quarter,last_buy_at,buys_12m,purchases")
      .in("key", keys.slice(i, i + 100));
    for (const r of (m ?? []) as MarketRow[]) market.set(`${r.market}|${r.key}`, r);
  }
  return rows.map((r) => {
    const m = r.market_key ? market.get(`${r.market ?? "detroit"}|${r.market_key}`) : undefined;
    const box: InferredBuyBox | null = m
      ? {
          zips: m.zips ?? [], priceLow: m.price_low ?? 0, priceHigh: m.price_high ?? 0, medianPrice: m.median_price ?? 0,
          tier: m.tier ?? "entry", asIsShare: m.condition === "as-is" ? 1 : m.condition === "renovated" ? 0 : 0.5,
          condition: m.condition ?? "mixed", strategy: m.strategy ?? "unknown", perQuarter: Number(m.per_quarter ?? 0),
          lastBuy: m.last_buy_at ?? "", buys12m: m.buys_12m ?? 0,
        }
      : null;
    return {
      id: r.id, name: r.name, email: r.email, doNotContact: r.do_not_contact, zips: r.zips ?? [], maxPrice: r.max_price,
      box, purchases: m?.purchases ?? [], unsubToken: r.unsub_token,
    };
  });
}

export async function dealIntros(dealId: string): Promise<IntroRow[]> {
  const { data, error } = await supabase
    .from("buyer_intros")
    .select("id,contact_id,email,name,subject,body,status,approved_at,sent_at,reply,reply_kind")
    .eq("deal_id", dealId)
    .order("approved_at", { ascending: false });
  if (error) return [];
  return (data ?? []) as IntroRow[];
}

export async function approveIntros(dealId: string, items: { contact_id: string; subject: string; body: string }[]) {
  const { data, error } = await supabase.rpc("approve_intros", { p_deal: dealId, p_items: items });
  if (error) throw new Error(error.message || "Couldn't approve the intros.");
  return data as { approved: string[]; skipped: number };
}

export async function markIntroSent(id: string) {
  const { error } = await supabase.rpc("mark_intro_sent", { p_id: id });
  if (error) throw new Error(error.message || "Couldn't mark it sent.");
}

export async function recordIntroReply(id: string, text: string): Promise<BuyerReplyKind> {
  const kind = buyerReplyKind(text);
  const { error } = await supabase.rpc("record_intro_reply", { p_id: id, p_text: text, p_kind: kind });
  if (error) throw new Error(error.message || "Couldn't save the reply.");
  return kind;
}

/** The owner's sender block (CAN-SPAM: name and physical address in every intro). */
export async function saveSender(ownerId: string, name: string, address: string) {
  const { error } = await supabase.from("profiles").update({ sender_name: name.trim(), sender_address: address.trim() }).eq("id", ownerId);
  if (error) throw new Error("Couldn't save your sender details.");
}
