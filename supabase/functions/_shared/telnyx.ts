// Telnyx v2, with AcqDesk's own account. Docs: https://developers.telnyx.com
import { env, eq, select } from "./db";

const API = "https://api.telnyx.com/v2";

export class TelnyxError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  const key = env("TELNYX_API_KEY");
  if (!key) throw new TelnyxError(0, "Texting isn't set up on the server yet.");
  const r = await fetch(`${API}${path}`, {
    method,
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json", Accept: "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(15000),
  });
  const text = await r.text();
  if (!r.ok) {
    let msg = text;
    try {
      const j = JSON.parse(text) as { errors?: { title?: string; detail?: string }[] };
      msg = j.errors?.map((e) => e.detail || e.title).filter(Boolean).join("; ") || text;
    } catch {
      // keep raw
    }
    throw new TelnyxError(r.status, msg.slice(0, 300));
  }
  return (text ? JSON.parse(text) : {}) as T;
}

export const telnyxReady = () => !!env("TELNYX_API_KEY");

/** The messaging profile new numbers go on: the TELNYX_MESSAGING_PROFILE_ID secret, or the profile named "AcqDesk". */
let profileId: string | null = null;
export async function messagingProfileId(): Promise<string | null> {
  if (env("TELNYX_MESSAGING_PROFILE_ID")) return env("TELNYX_MESSAGING_PROFILE_ID");
  if (profileId) return profileId;
  const r = await call<{ data?: { id: string; name: string }[] }>("GET", `/messaging_profiles?page[size]=250`);
  profileId = r.data?.find((p) => p.name.trim().toLowerCase() === "acqdesk")?.id ?? r.data?.[0]?.id ?? null;
  return profileId;
}

/** One text from a user's AcqDesk number. */
export async function sendTelnyx(from: string, to: string, text: string, idempotencyKey: string) {
  const key = env("TELNYX_API_KEY");
  const r = await fetch(`${API}/messages`, {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json", "Idempotency-Key": idempotencyKey },
    body: JSON.stringify({ from, to, text }),
    signal: AbortSignal.timeout(15000),
  });
  const body = (await r.json().catch(() => ({}))) as { data?: { id?: string }; errors?: { detail?: string; title?: string }[] };
  if (!r.ok) throw new TelnyxError(r.status, (body.errors ?? []).map((e) => e.detail || e.title).join("; ") || `HTTP ${r.status}`);
  return { id: body.data?.id ?? null };
}

/** Find one local number with SMS, near the area code asked for. */
export async function findNumber(areaCode: string | null): Promise<string | null> {
  const q = new URLSearchParams({ "filter[country_code]": "US", "filter[features][]": "sms", "filter[limit]": "1" });
  if (areaCode) q.set("filter[national_destination_code]", areaCode);
  const r = await call<{ data?: { phone_number: string }[] }>("GET", `/available_phone_numbers?${q}`);
  return r.data?.[0]?.phone_number ?? null;
}

/** Buy it onto AcqDesk's messaging profile, and attach it to the registered 10DLC campaign when there is one. */
export async function orderNumber(phone: string): Promise<{ orderId: string | null }> {
  const r = await call<{ data?: { id?: string } }>("POST", "/number_orders", { phone_numbers: [{ phone_number: phone }], messaging_profile_id: await messagingProfileId() });
  const campaign = env("TELNYX_CAMPAIGN_ID");
  if (campaign) await call("POST", "/10dlc/phone_number_campaigns", { phoneNumber: phone, campaignId: campaign }).catch(() => null);
  return { orderId: r.data?.id ?? null };
}

/** A number already in AcqDesk's Telnyx account (e.g. one bought by hand in the portal). */
export async function ownedNumber(phone: string): Promise<{ id: string } | null> {
  const q = new URLSearchParams({ "filter[phone_number]": phone });
  const r = await call<{ data?: { id: string; phone_number: string }[] }>("GET", `/phone_numbers?${q}`);
  return r.data?.find((n) => n.phone_number === phone) ?? null;
}

/** Telnyx signs webhooks with Ed25519 over `${timestamp}|${body}`. */
export async function verifyTelnyx(raw: string, signatureB64: string | null, timestamp: string | null): Promise<boolean> {
  const pub = env("TELNYX_PUBLIC_KEY");
  if (!pub || !signatureB64 || !timestamp) return false;
  if (Math.abs(Date.now() / 1000 - Number(timestamp)) > 300) return false; // replay guard
  const b64 = (s: string) => Uint8Array.from(atob(s.trim()), (c) => c.charCodeAt(0));
  try {
    const key = await crypto.subtle.importKey("raw", b64(pub), { name: "Ed25519" }, false, ["verify"]);
    return await crypto.subtle.verify("Ed25519", key, b64(signatureB64), new TextEncoder().encode(`${timestamp}|${raw}`));
  } catch {
    return false;
  }
}

/** Where a number stands: its order, its status, its messaging profile, and whether that profile's webhook points at telnyx-hook. No keys or tokens are returned. */
export async function numberHealth(phone: string) {
  const line = await select<{ provider_number_id: string | null }>(`sms_lines?from_number=${eq(phone)}&select=provider_number_id`);
  const orderId = line[0]?.provider_number_id ?? null;
  const order = orderId ? await call<{ data?: { status?: string; requirements_met?: boolean } }>("GET", `/number_orders/${orderId}`).catch(() => null) : null;
  const q = new URLSearchParams({ "filter[phone_number]": phone });
  const n = (await call<{ data?: { phone_number: string; status?: string; messaging_profile_id?: string | null }[] }>("GET", `/phone_numbers?${q}`)).data?.find((x) => x.phone_number === phone);
  const msg = await call<{ data?: { messaging_profile_id?: string | null; features?: unknown } }>("GET", `/phone_numbers/${encodeURIComponent(phone)}/messaging`).catch(() => null);
  const pid = msg?.data?.messaging_profile_id ?? n?.messaging_profile_id ?? null;
  const prof = pid ? await call<{ data?: { name?: string; enabled?: boolean; webhook_url?: string | null; webhook_api_version?: string } }>("GET", `/messaging_profiles/${pid}`).catch(() => null) : null;
  const hook = prof?.data?.webhook_url ?? "";
  return {
    orderStatus: order?.data?.status ?? null,
    requirementsMet: order?.data?.requirements_met ?? null,
    owned: !!n,
    numberStatus: n?.status ?? null,
    profileName: prof?.data?.name ?? null,
    profileEnabled: prof?.data?.enabled ?? null,
    webhookApi: prof?.data?.webhook_api_version ?? null,
    webhookSet: !!hook,
    webhookHost: hook ? new URL(hook).host + new URL(hook).pathname : null,
    webhookHasToken: hook.includes("k="),
  };
}
