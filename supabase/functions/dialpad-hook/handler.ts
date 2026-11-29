// Dialpad calls this for every text in or out of a connected user's number (?u=<user id>).
// The event is a JWT signed with that user's webhook secret; anything unsigned is dropped.
// Inbound: saved to the thread, STOP/START handled, and Envoy writes a reply draft for the user to approve.
// Outbound: delivery status saved on the message.
import { e164, eq, select } from "../_shared/db";
import { verifyJwt } from "../_shared/dialpad";
import { recordInbound, recordStatus } from "../_shared/inbound";
import { recount } from "../_shared/outbound";

const ok = () => new Response("ok", { status: 200 });

type Account = { user_id: string; from_number: string; webhook_secret: string };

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
      const campaign = await recordStatus(dialpadId, String(ev.message_delivery_result ?? ev.message_status ?? ""));
      if (campaign) await recount(campaign);
      return ok();
    }
    if (direction !== "inbound" || ev.is_internal) return ok();
    const to = (Array.isArray(ev.to_number) ? ev.to_number : [ev.to_number]).map((x) => e164(String(x ?? "")));
    if (!to.includes(acct.from_number)) return ok(); // a text to someone else in the company
    const text = String(ev.text ?? ev.text_content ?? "").trim() || "(message content not shared by Dialpad: turn on message content export for this API key)";
    await recordInbound(userId, String(ev.from_number ?? ""), text, dialpadId);
    return ok();
  } catch (e) {
    console.error("dialpad-hook failed", e instanceof Error ? e.message : String(e));
    return new Response("try again", { status: 500 }); // Dialpad retries; repeats are de-duplicated by its message id
  }
}
