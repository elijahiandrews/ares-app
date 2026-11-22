// What happens when a text comes in, for any provider: save it, handle STOP/START, count blast replies,
// and have Envoy draft the answer for the user to approve.
import { e164, eq, insert, select, update } from "./db";
import { isStart, isStop } from "./dialpad";
import { makeDraft } from "./drafts";

type Thread = { id: string; user_id: string; phone: string; name: string | null; contact_id: string | null; deal_id: string | null; opted_out: boolean; unread: number };

export async function recordInbound(userId: string, fromRaw: string, text: string, providerId: string | null) {
  const from = e164(fromRaw);
  if (!from) return;
  let t = (await select<Thread>(`sms_threads?user_id=${eq(userId)}&phone=${eq(from)}&select=*`))[0];
  if (!t) {
    const contacts = await select<{ id: string; name: string; phone: string | null }>(`buyer_contacts?user_id=${eq(userId)}&phone=not.is.null&select=id,name,phone`);
    const c = contacts.find((x) => e164(x.phone) === from);
    t = (await insert<Thread>("sms_threads", { user_id: userId, phone: from, name: c?.name ?? null, contact_id: c?.id ?? null }))[0];
  }
  // save it once, even if the provider retries
  if (providerId && (await select(`sms_messages?user_id=${eq(userId)}&dialpad_id=${eq(providerId)}&select=id`)).length) return;
  await insert("sms_messages", { user_id: userId, thread_id: t.id, direction: "in", body: text, status: "received", dialpad_id: providerId }, { returning: false });

  const patch: Record<string, unknown> = { last_at: new Date().toISOString(), last_preview: text.slice(0, 140), unread: (t.unread ?? 0) + 1 };
  if (isStop(text)) {
    patch.opted_out = true;
    if (t.contact_id) await update("buyer_contacts", `id=${eq(t.contact_id)}`, { opted_in: false, do_not_contact: true });
    await update("sms_messages", `thread_id=${eq(t.id)}&status=in.(queued,draft)`, { status: "cancelled" });
  } else if (isStart(text) && t.opted_out) {
    patch.opted_out = false;
    if (t.contact_id) await update("buyer_contacts", `id=${eq(t.contact_id)}`, { opted_in: true, do_not_contact: false });
  }
  await update("sms_threads", `id=${eq(t.id)}`, patch);

  const lastOut = (await select<{ campaign_id: string | null }>(`sms_messages?thread_id=${eq(t.id)}&direction=eq.out&campaign_id=not.is.null&select=campaign_id&order=created_at.desc&limit=1`))[0];
  if (lastOut?.campaign_id) {
    const c = (await select<{ replies: number }>(`sms_campaigns?id=${eq(lastOut.campaign_id)}&select=replies`))[0];
    if (c) await update("sms_campaigns", `id=${eq(lastOut.campaign_id)}`, { replies: c.replies + 1 });
  }

  if (!patch.opted_out) await makeDraft(t).catch((e) => console.error("draft failed", String(e)));
}

/** Delivery result for a text we sent. */
export async function recordStatus(providerId: string, result: string) {
  const status = /deliver/i.test(result) && !/fail/i.test(result) ? "delivered" : /fail|undeliver|reject/i.test(result) ? "failed" : null;
  if (!status) return;
  await update("sms_messages", `dialpad_id=${eq(providerId)}`, status === "failed" ? { status, error: `Carrier: ${result}` } : { status });
}
