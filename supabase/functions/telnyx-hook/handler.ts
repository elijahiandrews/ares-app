// Telnyx calls this for every text to or from an AcqDesk number (one webhook on AcqDesk's messaging profile).
// Signed with Ed25519; anything unsigned is dropped. Routed to the user who owns the number.
import { e164, eq, select } from "../_shared/db";
import { recordInbound, recordStatus } from "../_shared/inbound";
import { verifyTelnyx } from "../_shared/telnyx";

const ok = () => new Response("ok", { status: 200 });

type Event = { data?: { event_type?: string; payload?: { id?: string; text?: string; from?: { phone_number?: string }; to?: { phone_number?: string; status?: string }[] } } };

export async function handle(req: Request): Promise<Response> {
  if (req.method !== "POST") return ok();
  const raw = await req.text();
  if (!(await verifyTelnyx(raw, req.headers.get("telnyx-signature-ed25519"), req.headers.get("telnyx-timestamp")))) return new Response("bad signature", { status: 401 });
  try {
    const ev = JSON.parse(raw) as Event;
    const type = ev.data?.event_type ?? "";
    const p = ev.data?.payload ?? {};
    if (type === "message.received") {
      const to = e164(p.to?.[0]?.phone_number ?? "");
      if (!to) return ok();
      const owner = (await select<{ user_id: string }>(`sms_lines?from_number=${eq(to)}&provider=eq.telnyx&select=user_id`))[0];
      if (!owner) return ok();
      await recordInbound(owner.user_id, p.from?.phone_number ?? "", String(p.text ?? "").trim() || "(empty message)", p.id ?? null);
    } else if (type === "message.finalized" && p.id) {
      await recordStatus(p.id, String(p.to?.[0]?.status ?? ""));
    }
    return ok();
  } catch (e) {
    console.error("telnyx-hook failed", e instanceof Error ? e.message : String(e));
    return ok();
  }
}
