// Telnyx calls this for every text to or from an Acq. Desk number (one webhook on the messaging profile).
// Accepted if Telnyx's Ed25519 signature checks out, or the secret ?k= token in the URL matches (backup).
// Answers fast: Envoy's draft is written after the response. If a text can't be saved it answers 500,
// so Telnyx retries (retries are de-duplicated by the Telnyx message id).
import { samePhone } from "../../../packages/engine/src/commands";
import { constantTimeEqual, keyword } from "../../../packages/engine/src/sms";
import { e164, env, select } from "../_shared/db";
import { later, recordInbound, recordStatus, type Media } from "../_shared/inbound";
import { userPhone, voiceLine } from "../_shared/calls";
import { runCommand } from "../_shared/commands";
import { recount } from "../_shared/outbound";
import { verifyTelnyx } from "../_shared/telnyx";

const ok = () => new Response("ok", { status: 200 });
const retry = () => new Response("try again", { status: 500 });

async function tokenOk(k: string | null): Promise<boolean> {
  if (!k || k.length < 32) return false;
  const row = (await select<{ value: string }>(`app_config?key=eq.telnyx_webhook_token&select=value`))[0];
  return !!row && constantTimeEqual(row.value, k);
}

type Party = { phone_number?: string; status?: string };
type Payload = {
  id?: string;
  text?: string;
  from?: Party;
  to?: Party[];
  media?: { url?: string; content_type?: string }[];
  errors?: { code?: string | number; title?: string; detail?: string }[];
};
type Event = { data?: { event_type?: string; payload?: Payload } };

export async function handle(req: Request): Promise<Response> {
  if (req.method !== "POST") return ok();
  const raw = await req.text();
  // When the public key is set, only a valid signature is accepted. The URL token is the backup for when the key is not set.
  const pub = env("TELNYX_PUBLIC_KEY");
  const signed = pub
    ? await verifyTelnyx(raw, req.headers.get("telnyx-signature-ed25519"), req.headers.get("telnyx-timestamp"))
    : await tokenOk(new URL(req.url).searchParams.get("k")).catch(() => false);
  if (!signed) {
    console.warn("telnyx-hook: rejected an unsigned request");
    return new Response("not allowed", { status: 401 });
  }
  let ev: Event;
  try {
    ev = JSON.parse(raw) as Event;
  } catch {
    return ok(); // not JSON: retrying won't help
  }
  const type = ev.data?.event_type ?? "";
  const p = ev.data?.payload ?? {};
  try {
    if (type === "message.received") {
      // the text may list several numbers (group MMS): route it to whichever one is ours
      const ours = (p.to ?? []).map((x) => e164(x.phone_number ?? "")).filter((x): x is string => !!x);
      if (!ours.length) return ok();
      const owner = (await select<{ user_id: string }>(`sms_lines?from_number=in.(${encodeURIComponent(ours.map((n) => `"${n}"`).join(","))})&provider=eq.telnyx&select=user_id`))[0];
      if (!owner) {
        console.warn("telnyx-hook: text to a number no account owns", ours.map((n) => `…${n.slice(-4)}`).join(","));
        return ok();
      }
      // The account owner texting their own Acq. Desk number from their own phone is giving their agents an order
      // (the reply is in the command center's Talk panel). STOP, START and HELP keep their usual meaning.
      const text = String(p.text ?? "");
      const l = await voiceLine(owner.user_id).catch(() => null);
      const own = l ? await userPhone(l).catch(() => null) : null;
      if (own && samePhone(p.from?.phone_number, own) && !keyword(text)) {
        const seen = p.id ? await select<{ id: string }>(`agent_commands?provider_id=eq.${encodeURIComponent(p.id)}&select=id`) : [];
        if (!seen.length) later(runCommand(owner.user_id, "sms", text, p.id ?? null).catch((e) => console.error("texted order failed", e instanceof Error ? e.message : String(e))));
        return ok();
      }
      const media: Media = (p.media ?? []).filter((m) => m.url).map((m) => ({ url: m.url as string, type: m.content_type ?? null }));
      await recordInbound(owner.user_id, p.from?.phone_number ?? "", text, p.id ?? null, media.length ? media : null);
    } else if (type === "message.finalized" && p.id) {
      const e = p.errors?.[0];
      const campaign = await recordStatus(p.id, String(p.to?.[0]?.status ?? ""), e ? { code: e.code != null ? String(e.code) : null, detail: e.detail || e.title || null } : null);
      if (campaign) await recount(campaign);
    }
    return ok();
  } catch (err) {
    console.error("telnyx-hook failed", type, err instanceof Error ? err.message : String(err));
    return retry();
  }
}
