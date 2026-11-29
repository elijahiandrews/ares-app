// What happens when a text comes in, for any provider: one atomic database step (sms_record_inbound) saves it,
// handles STOP/START, counts blast replies and bumps unread; then Envoy drafts the answer in the background.
// Throws when the text couldn't be saved, so the webhook answers 500 and the carrier retries (retries are de-duplicated).
import { deliveryStatus, keyword } from "../../../packages/engine/src/sms";
import { e164, env, eq } from "./db";
import { makeDraft } from "./drafts";

export type Media = { url: string; type?: string | null }[] | null;

async function rpc<T>(fn: string, args: Record<string, unknown>): Promise<T> {
  const key = env("SUPABASE_SERVICE_ROLE_KEY");
  const r = await fetch(`${env("SUPABASE_URL")}/rest/v1/rpc/${fn}`, {
    method: "POST",
    headers: { apikey: key, Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify(args),
    signal: AbortSignal.timeout(8000),
  });
  if (!r.ok) throw new Error(`rpc ${fn}: ${r.status} ${(await r.text()).slice(0, 200)}`);
  return (await r.json()) as T;
}

/** Run work after the response is sent (Supabase Edge Runtime), so carriers get their 200 in milliseconds. */
export function later(p: Promise<unknown>) {
  const rt = (globalThis as { EdgeRuntime?: { waitUntil(p: Promise<unknown>): void } }).EdgeRuntime;
  const safe = p.catch((e) => console.error("background job failed", e instanceof Error ? e.message : String(e)));
  if (rt?.waitUntil) rt.waitUntil(safe);
  return safe;
}

type Saved = { status: "new" | "duplicate"; thread_id?: string; opted_out?: boolean; name?: string | null; deal_id?: string | null; contact_id?: string | null };

export async function recordInbound(userId: string, fromRaw: string, text: string, providerId: string | null, media: Media = null): Promise<Saved | null> {
  const from = e164(fromRaw);
  if (!from) return null;
  const body = text.trim() || (media?.length ? "" : "(empty message)");
  const saved = await rpc<Saved>("sms_record_inbound", { p_user: userId, p_from: from, p_body: body, p_provider_id: providerId, p_media: media?.length ? media : null, p_keyword: keyword(body) });
  if (saved.status === "new" && saved.thread_id && !saved.opted_out) {
    later(makeDraft({ id: saved.thread_id, user_id: userId, name: saved.name ?? null, deal_id: saved.deal_id ?? null, contact_id: saved.contact_id ?? null, phone: from }));
  }
  return saved;
}

/**
 * Delivery result for a text we sent. The carrier can report back before the worker has saved the provider id,
 * so if nothing matched, wait a moment and try once more.
 */
export async function recordStatus(providerId: string, result: string, error?: { code?: string | null; detail?: string | null } | null) {
  const status = deliveryStatus(result);
  if (!status || status === "sent") return;
  const key = env("SUPABASE_SERVICE_ROLE_KEY");
  const patch =
    status === "failed"
      ? { status, error: `Not delivered${error?.detail ? `: ${error.detail.slice(0, 160)}` : ` (${result})`}`, error_code: error?.code ?? null }
      : { status };
  for (let i = 0; i < 2; i++) {
    const r = await fetch(`${env("SUPABASE_URL")}/rest/v1/sms_messages?dialpad_id=${eq(providerId)}&direction=eq.out&status=in.(sending,sent,delivered)`, {
      method: "PATCH",
      headers: { apikey: key, Authorization: `Bearer ${key}`, "Content-Type": "application/json", Prefer: "return=representation" },
      body: JSON.stringify(patch),
      signal: AbortSignal.timeout(8000),
    });
    if (!r.ok) throw new Error(`status update: ${r.status}`);
    const rows = (await r.json()) as { campaign_id: string | null }[];
    if (rows.length) return rows[0].campaign_id;
    await new Promise((res) => setTimeout(res, 1500));
  }
  return null;
}
