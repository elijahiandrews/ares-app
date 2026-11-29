// Envoy's reply draft for a thread, saved as a 'draft' message the user can edit and send.
import { env, eq, insert, remove, select, useQuota } from "./db";
import { draftReply, type Turn } from "./envoy";

type Thread = { id: string; user_id: string; name: string | null; deal_id: string | null };
const site = () => env("SITE_URL") || "https://acqdesk.app";

export async function makeDraft(t: Thread): Promise<{ draft: string; ai: boolean }> {
  const history = (await select<Turn & { status: string }>(`sms_messages?thread_id=${eq(t.id)}&status=neq.draft&status=neq.cancelled&select=direction,body,status&order=created_at.desc&limit=12`)).reverse();
  const deal = t.deal_id
    ? (await select<{ address: string; zip: string | null; assignment_price: number | null; buyer_price: number | null; arv_low: number | null; arv_high: number | null; rehab: number | null; share_id: string | null }>(`deals?id=${eq(t.deal_id)}&select=address,zip,assignment_price,buyer_price,arv_low,arv_high,rehab,share_id`))[0]
    : null;
  const facts = deal ? { address: deal.address, zip: deal.zip, price: deal.assignment_price ?? deal.buyer_price, arv_low: deal.arv_low, arv_high: deal.arv_high, rehab: deal.rehab, share_link: deal.share_id ? `${site()}/?d=${deal.share_id}` : null } : null;
  const r = await draftReply(history, facts, t.name, () => useQuota(t.user_id, "ai_drafts"));
  await remove("sms_messages", `thread_id=${eq(t.id)}&status=eq.draft`).catch(() => null);
  await insert("sms_messages", { user_id: t.user_id, thread_id: t.id, direction: "out", body: r.text, status: "draft", agent: "envoy" }, { returning: false });
  return { draft: r.text, ai: r.ai };
}
