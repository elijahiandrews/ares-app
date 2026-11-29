// Envoy's reply draft for a thread, saved as a 'draft' message the user can edit and send.
import { samePhone, type Counterpart } from "../../../packages/engine/src/sms";
import { env, eq, insert, remove, select, useQuota } from "./db";
import { draftReply, type Turn } from "./envoy";

export type DraftThread = { id: string; user_id: string; name: string | null; deal_id: string | null; contact_id?: string | null; phone?: string | null };
const site = () => env("SITE_URL") || "https://acqdesk.app";

/** Who is on the other end: a buyer from the user's list, a party on the deal, or (by default, the safe choice) a seller. */
async function counterpart(t: DraftThread): Promise<Counterpart> {
  if (t.contact_id) return "buyer";
  if (t.deal_id && t.phone) {
    const parties = await select<{ role: string; phone: string | null }>(`deal_parties?deal_id=${eq(t.deal_id)}&phone=not.is.null&select=role,phone`).catch(() => []);
    const p = parties.find((x) => samePhone(x.phone, t.phone));
    if (p?.role === "buyer") return "buyer";
    if (p && p.role !== "seller") return "other";
  }
  return "seller";
}

export async function makeDraft(t: DraftThread): Promise<{ draft: string; ai: boolean }> {
  const full = t.phone === undefined || t.contact_id === undefined ? (await select<DraftThread>(`sms_threads?id=${eq(t.id)}&select=id,user_id,name,deal_id,contact_id,phone`))[0] ?? t : t;
  const history = (await select<Turn>(`sms_messages?thread_id=${eq(t.id)}&status=not.in.(draft,cancelled,failed)&select=direction,body&order=created_at.desc&limit=12`)).reverse();
  const deal = full.deal_id
    ? (await select<{ address: string; zip: string | null; assignment_price: number | null; buyer_price: number | null; share_id: string | null }>(`deals?id=${eq(full.deal_id)}&select=address,zip,assignment_price,buyer_price,share_id`))[0]
    : null;
  const sender = (await select<{ full_name: string | null }>(`profiles?id=${eq(full.user_id)}&select=full_name`).catch(() => []))[0]?.full_name ?? null;
  const who = await counterpart(full);
  const r = await draftReply(
    history,
    who,
    { address: deal?.address ?? null, zip: deal?.zip ?? null, askingPrice: deal ? deal.assignment_price ?? deal.buyer_price : null, shareLink: deal?.share_id ? `${site()}/?d=${deal.share_id}` : null },
    full.name,
    sender,
    () => useQuota(full.user_id, "ai_drafts"),
  );
  await remove("sms_messages", `thread_id=${eq(t.id)}&status=eq.draft`).catch(() => null);
  await insert("sms_messages", { user_id: full.user_id, thread_id: t.id, direction: "out", body: r.text, status: "draft", agent: "envoy" }, { returning: false });
  return { draft: r.text, ai: r.ai };
}
