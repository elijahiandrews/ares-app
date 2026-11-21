// Dialpad calls this for every text in or out of a connected user's number (?u=<user id>).
// The event is a JWT signed with that user's webhook secret; anything unsigned is dropped.
// Inbound: saved to the thread, STOP/START handled, and Envoy writes a reply draft for the user to approve.
// Outbound: delivery status saved on the message.
import { e164, eq, insert, select, update } from "../_shared/db";
import { isStart, isStop, verifyJwt } from "../_shared/dialpad";
import { makeDraft } from "../messages/handler";

const ok = () => new Response("ok", { status: 200 });

type Account = { user_id: string; from_number: string; webhook_secret: string };
type Thread = { id: string; user_id: string; phone: string; name: string | null; contact_id: string | null; deal_id: string | null; opted_out: boolean; unread: number };

export async function handle(req: Request): Promise<Response> {
  if (req.method !== "POST") return ok();
  const userId = new URL(req.url).searchParams.get("u") ?? "";
  if (!/^[0-9a-f-]{36}$/.test(userId)) return ok();
  try {
    const acct = (await select<Account>(`dialpad_accounts?user_id=${eq(userId)}&select=user_id,from_number,webhook_secret`))[0];
    if (!acct) return ok();
    const raw = (await req.text()).trim();
    const ev = await verifyJwt(raw.replace(/^"|"$/g, ""), acct.webhook_secret);
    if (!ev) return new Response("bad signature", { status: 401 });

    const direction = String(ev.direction ?? "");
    const dialpadId = ev.id != null ? String(ev.id) : null;

    if (direction === "outbound") {
      if (!dialpadId) return ok();
      const result = String(ev.message_delivery_result ?? ev.message_status ?? "");
      const status = /deliver/i.test(result) ? "delivered" : /fail|undeliver|reject/i.test(result) ? "failed" : null;
      if (status) await update("sms_messages", `user_id=${eq(userId)}&dialpad_id=${eq(dialpadId)}`, status === "failed" ? { status, error: `Carrier: ${result}` } : { status });
      return ok();
    }
    if (direction !== "inbound" || ev.is_internal) return ok();

    const from = e164(String(ev.from_number ?? ""));
    const to = (Array.isArray(ev.to_number) ? ev.to_number : [ev.to_number]).map((x) => e164(String(x ?? "")));
    if (!from || !to.includes(acct.from_number)) return ok(); // a text to someone else in the company
    const text = String(ev.text ?? ev.text_content ?? "").trim() || "(message content not shared by Dialpad: turn on message content export for this API key)";

    // the thread, tied to a buyer on the list if the number matches one
    let t = (await select<Thread>(`sms_threads?user_id=${eq(userId)}&phone=${eq(from)}&select=*`))[0];
    if (!t) {
      const contacts = await select<{ id: string; name: string; phone: string | null }>(`buyer_contacts?user_id=${eq(userId)}&phone=not.is.null&select=id,name,phone`);
      const c = contacts.find((x) => e164(x.phone) === from);
      t = (await insert<Thread>("sms_threads", { user_id: userId, phone: from, name: c?.name ?? null, contact_id: c?.id ?? null }))[0];
    }

    // save it once, even if Dialpad retries
    if (dialpadId && (await select(`sms_messages?user_id=${eq(userId)}&dialpad_id=${eq(dialpadId)}&select=id`)).length) return ok();
    await insert("sms_messages", { user_id: userId, thread_id: t.id, direction: "in", body: text, status: "received", dialpad_id: dialpadId }, { returning: false });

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

    // count campaign replies
    const lastOut = (await select<{ campaign_id: string | null }>(`sms_messages?thread_id=${eq(t.id)}&direction=eq.out&campaign_id=not.is.null&select=campaign_id&order=created_at.desc&limit=1`))[0];
    if (lastOut?.campaign_id) {
      const c = (await select<{ replies: number }>(`sms_campaigns?id=${eq(lastOut.campaign_id)}&select=replies`))[0];
      if (c) await update("sms_campaigns", `id=${eq(lastOut.campaign_id)}`, { replies: c.replies + 1 });
    }

    // Envoy drafts the reply; the user approves it in Messages
    if (!patch.opted_out) await makeDraft({ ...t, opted_out: false }).catch((e) => console.error("draft failed", String(e)));
    return ok();
  } catch (e) {
    console.error("dialpad-hook failed", e instanceof Error ? e.message : String(e));
    return ok(); // never make Dialpad retry forever on our bug
  }
}
