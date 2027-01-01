// Telnyx v2, with AcqDesk's own account. Docs: https://developers.telnyx.com
import type { FoundNumber, NumberSearch } from "../../../packages/engine/src/numbers";
import { env, eq, select } from "./db";

const API = "https://api.telnyx.com/v2";

export class TelnyxError extends Error {
  constructor(public status: number, message: string, public code: string | null = null) {
    super(message);
  }
}
type ApiErrors = { errors?: { code?: string | number; title?: string; detail?: string }[] };
const firstCode = (j: ApiErrors) => (j.errors?.[0]?.code != null ? String(j.errors[0].code) : null);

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
    let msg = text, code: string | null = null;
    try {
      const j = JSON.parse(text) as ApiErrors;
      msg = j.errors?.map((e) => e.detail || e.title).filter(Boolean).join("; ") || text;
      code = firstCode(j);
    } catch {
      // keep raw
    }
    throw new TelnyxError(r.status, msg.slice(0, 300), code);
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
  if (!key) throw new TelnyxError(401, "Texting isn't set up on the server yet.");
  const r = await fetch(`${API}/messages`, {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json", "Idempotency-Key": idempotencyKey },
    body: JSON.stringify({ from, to, text }),
    signal: AbortSignal.timeout(15000),
  });
  const body = (await r.json().catch(() => ({}))) as { data?: { id?: string } } & ApiErrors;
  if (!r.ok) throw new TelnyxError(r.status, (body.errors ?? []).map((e) => e.detail || e.title).join("; ") || `HTTP ${r.status}`, firstCode(body));
  return { id: body.data?.id ?? null };
}

/** Local numbers that can call and text, in an area code, a state, or anywhere in the US. */
export async function findNumbers(s: NumberSearch): Promise<FoundNumber[]> {
  const q = new URLSearchParams({ "filter[country_code]": "US", "filter[phone_number_type]": "local", "filter[limit]": "10" });
  for (const f of ["sms", "voice"]) q.append("filter[features][]", f);
  if (s.area) q.set("filter[national_destination_code]", s.area);
  if (s.state) q.set("filter[administrative_area]", s.state);
  const r = await call<{ data?: { phone_number: string; cost_information?: { monthly_cost?: string; upfront_cost?: string } }[] }>("GET", `/available_phone_numbers?${q}`);
  const cost = (v?: string) => (v == null || Number.isNaN(Number(v)) ? null : Number(v));
  return (r.data ?? []).map((n) => ({ phone: n.phone_number, monthly: cost(n.cost_information?.monthly_cost), upfront: cost(n.cost_information?.upfront_cost) }));
}

/** Can we keep handing out numbers? The balance left on our Telnyx account and how many numbers it holds. Server only. */
export const numberSupply = () =>
  settle(async () => {
    const b = await call<{ data?: { balance?: string; available_credit?: string; currency?: string } }>("GET", "/balance");
    const n = await call<{ meta?: { total_results?: number } }>("GET", "/phone_numbers?page[size]=1");
    return { balance: b.data?.balance ?? null, availableCredit: b.data?.available_credit ?? null, currency: b.data?.currency ?? null, numbersOwned: n.meta?.total_results ?? null };
  });

/** Buy it onto AcqDesk's messaging profile, and attach it to the registered 10DLC campaign when there is one. */
export async function orderNumber(phone: string): Promise<{ orderId: string | null }> {
  const r = await call<{ data?: { id?: string } }>("POST", "/number_orders", { phone_numbers: [{ phone_number: phone }], messaging_profile_id: await messagingProfileId() });
  const campaign = env("TELNYX_CAMPAIGN_ID");
  if (campaign) await assignCampaign(phone).catch((e) => console.error("10DLC assignment failed", e instanceof Error ? e.message : String(e)));
  return { orderId: r.data?.id ?? null };
}

/** Attach a number to the registered 10DLC campaign (TELNYX_CAMPAIGN_ID). Carriers block business texts from numbers that aren't. */
export async function assignCampaign(phone: string) {
  const campaign = env("TELNYX_CAMPAIGN_ID");
  if (!campaign) throw new TelnyxError(0, "No 10DLC campaign is set (TELNYX_CAMPAIGN_ID).");
  return call("POST", "/10dlc/phone_number_campaigns", { phoneNumber: phone, campaignId: campaign });
}

/** Point the messaging profile's webhooks at telnyx-hook, with the URL token as a backup to the signature, and a failover URL. */
export async function repairWebhook(profile: string, hookUrl: string) {
  return call("PATCH", `/messaging_profiles/${profile}`, { webhook_url: hookUrl, webhook_failover_url: hookUrl, webhook_api_version: "2", enabled: true });
}

/** A number already in AcqDesk's Telnyx account (e.g. one bought by hand in the portal). */
export async function ownedNumber(phone: string): Promise<{ id: string } | null> {
  const q = new URLSearchParams({ "filter[phone_number]": phone });
  const r = await call<{ data?: { id: string; phone_number: string }[] }>("GET", `/phone_numbers?${q}`);
  return r.data?.find((n) => n.phone_number === phone) ?? null;
}

/** Give a number back to Telnyx (it stops costing money; this can't be undone). */
export async function releaseNumber(id: string): Promise<void> {
  await call("DELETE", `/phone_numbers/${encodeURIComponent(id)}`);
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

const last4 = (p?: string | null) => (p ? `…${String(p).slice(-4)}` : null);
const settle = async <T>(f: () => Promise<T>): Promise<T | { error: string }> => {
  try {
    return await f();
  } catch (e) {
    return { error: e instanceof TelnyxError ? `${e.status} ${e.message}`.slice(0, 200) : "unreachable" };
  }
};

/**
 * Deep check for a texting number: 10DLC brand and campaign, whether the number is attached to the campaign,
 * the number's messaging settings, and Telnyx's own records of recent texts to and from it.
 * Answers "why aren't texts arriving?" without opening the Telnyx portal. Never returns keys, tokens or full phone numbers.
 */
/** Is this number attached to a 10DLC campaign, and how far along is that? One Telnyx call. */
export const campaignAssignment = (phone: string) =>
  settle(async () => {
    const r = await call<Record<string, unknown>>("GET", `/10dlc/phone_number_campaigns/${encodeURIComponent(phone)}`);
    return { campaignId: r.campaignId ?? null, status: r.assignmentStatus ?? r.status ?? null, failure: r.failureReasons ?? null };
  });

export async function doctor(phone: string) {
  const campaignSecret = env("TELNYX_CAMPAIGN_ID");
  const assignment = await campaignAssignment(phone);
  const brands = await settle(async () => {
    const r = await call<{ records?: Record<string, unknown>[] }>("GET", `/10dlc/brand?page=1&recordsPerPage=10`);
    return (r.records ?? []).map((b) => ({ brandId: b.brandId, name: b.displayName ?? b.companyName, entity: b.entityType, identity: b.identityStatus, status: b.status }));
  });
  const campaigns = await settle(async () => {
    const r = await call<{ records?: Record<string, unknown>[] }>("GET", `/10dlc/campaign?page=1&recordsPerPage=10`);
    return (r.records ?? []).map((c) => ({ campaignId: c.campaignId, brandId: c.brandId, usecase: c.usecase, status: c.campaignStatus ?? c.status, submitted: c.submissionStatus ?? null, failure: c.failureReasons ?? null }));
  });
  const messaging = await settle(async () => {
    const r = await call<{ data?: Record<string, unknown> }>("GET", `/phone_numbers/${encodeURIComponent(phone)}/messaging`);
    const d = r.data ?? {};
    return { product: d.messaging_product ?? null, traffic: d.traffic_type ?? null, features: d.features ?? null, eligible: d.eligible_messaging_products ?? null, health: d.health ?? null, type: d.type ?? null };
  });
  const records = await settle(async () => {
    const q = new URLSearchParams({ "filter[record_type]": "messaging", "page[size]": "10" });
    const r = await call<{ data?: Record<string, unknown>[] }>("GET", `/detail_records?${q}`);
    return (r.data ?? []).map((m) => ({ at: m.created_at ?? m.sent_at, direction: m.direction, status: m.status, from: last4(m.cli as string), to: last4(m.cld as string), errors: m.errors ?? m.error_code ?? null }));
  });
  return { campaignSecretSet: !!campaignSecret, campaignSecretMatches: campaignSecret ? (assignment as { campaignId?: unknown }).campaignId === campaignSecret : null, assignment, brands, campaigns, messaging, records };
}
