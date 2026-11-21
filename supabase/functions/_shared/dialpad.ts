// Dialpad API v2, with the user's own API key. Docs: https://developers.dialpad.com
const API = "https://dialpad.com/api/v2";

async function call<T>(key: string, method: string, path: string, body?: unknown): Promise<T> {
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
      const j = JSON.parse(text) as { error?: { message?: string }; message?: string };
      msg = j.error?.message ?? j.message ?? text;
    } catch {
      // keep raw text
    }
    throw new DialpadError(r.status, msg.slice(0, 300));
  }
  return (text ? JSON.parse(text) : {}) as T;
}

export class DialpadError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

/** Checks the key works. */
export const checkKey = (key: string) => call<{ name?: string }>(key, "GET", "/company");

export const createWebhook = (key: string, hookUrl: string, secret: string) =>
  call<{ id: string | number }>(key, "POST", "/webhooks", { hook_url: hookUrl, secret });

export const subscribeSms = (key: string, webhookId: string | number) =>
  call<{ id: string | number }>(key, "POST", "/subscriptions/sms", { direction: "all", enabled: true, endpoint_id: Number(webhookId), status: true });

export const deleteWebhook = (key: string, id: string) => call<unknown>(key, "DELETE", `/webhooks/${id}`);
export const deleteSubscription = (key: string, id: string) => call<unknown>(key, "DELETE", `/subscriptions/sms/${id}`);

/** One text to one number, from the user's Dialpad number. */
export const sendSms = (key: string, from: string, to: string, text: string) =>
  call<{ id?: string | number; message_status?: string }>(key, "POST", "/sms", { from_number: from, to_numbers: [to], text });

/** Dialpad signs webhook events as an HS256 JWT with the secret we gave it. Returns the payload, or null if the signature is wrong. */
export async function verifyJwt(token: string, secret: string): Promise<Record<string, unknown> | null> {
  const parts = token.trim().split(".");
  if (parts.length !== 3) return null;
  const b64 = (s: string) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(s.length / 4) * 4, "=")), (c) => c.charCodeAt(0));
  try {
    const header = JSON.parse(new TextDecoder().decode(b64(parts[0]))) as { alg?: string };
    if (header.alg !== "HS256") return null;
    const k = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["verify"]);
    const ok = await crypto.subtle.verify("HMAC", k, b64(parts[2]), new TextEncoder().encode(`${parts[0]}.${parts[1]}`));
    if (!ok) return null;
    return JSON.parse(new TextDecoder().decode(b64(parts[1]))) as Record<string, unknown>;
  } catch {
    return null;
  }
}

/** Carrier-standard opt-out and opt-in words. */
export const isStop = (t: string) => /^\s*(stop|stopall|unsubscribe|cancel|end|quit|stop all|opt out|optout|remove me)\s*[.!]*\s*$/i.test(t);
export const isStart = (t: string) => /^\s*(start|unstop|yes)\s*[.!]*\s*$/i.test(t);
