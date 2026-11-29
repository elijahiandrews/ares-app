// Minimal Stripe client for edge functions: form-encoded REST calls and webhook signature checks.
// Secrets: STRIPE_SECRET_KEY (a restricted key) and STRIPE_WEBHOOK_SECRET. The same code runs in the
// sandbox and live; only the secrets differ. Prices are always found by lookup key, never by id.
import { env } from "./db";

export class StripeError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

/** Stripe's form encoding: nested objects and arrays become a[b][0]=c. */
export function formEncode(obj: Record<string, unknown>, prefix = ""): string {
  const parts: string[] = [];
  for (const [k, v] of Object.entries(obj)) {
    if (v === undefined || v === null) continue;
    const key = prefix ? `${prefix}[${k}]` : k;
    if (Array.isArray(v)) {
      v.forEach((item, i) => {
        if (item !== null && typeof item === "object") parts.push(formEncode(item as Record<string, unknown>, `${key}[${i}]`));
        else parts.push(`${encodeURIComponent(`${key}[${i}]`)}=${encodeURIComponent(String(item))}`);
      });
    } else if (typeof v === "object") {
      parts.push(formEncode(v as Record<string, unknown>, key));
    } else {
      parts.push(`${encodeURIComponent(key)}=${encodeURIComponent(String(v))}`);
    }
  }
  return parts.filter(Boolean).join("&");
}

export async function stripe<T>(method: "GET" | "POST", path: string, body?: Record<string, unknown>, idempotencyKey?: string): Promise<T> {
  const key = env("STRIPE_SECRET_KEY");
  if (!key) throw new StripeError(503, "Billing isn't set up yet.");
  const qs = method === "GET" && body ? `?${formEncode(body)}` : "";
  const headers: Record<string, string> = { Authorization: `Bearer ${key}`, "Content-Type": "application/x-www-form-urlencoded" };
  if (idempotencyKey) headers["Idempotency-Key"] = idempotencyKey;
  const r = await fetch(`https://api.stripe.com/v1/${path}${qs}`, {
    method,
    headers,
    body: method === "POST" && body ? formEncode(body) : undefined,
    signal: AbortSignal.timeout(15_000),
  });
  const data = (await r.json().catch(() => ({}))) as T & { error?: { message?: string } };
  if (!r.ok) throw new StripeError(r.status, data.error?.message ?? `Stripe ${r.status}`);
  return data;
}

type Price = { id: string; lookup_key: string | null; unit_amount: number; active: boolean };

/** Price ids by lookup key (cached for the life of the function instance). */
let priceCache: { at: number; byKey: Record<string, Price> } | null = null;
export async function pricesByLookupKey(keys: string[]): Promise<Record<string, Price>> {
  if (priceCache && Date.now() - priceCache.at < 5 * 60_000 && keys.every((k) => priceCache!.byKey[k])) return priceCache.byKey;
  const res = await stripe<{ data: Price[] }>("GET", "prices", { lookup_keys: keys, active: "true", limit: 10 });
  const byKey: Record<string, Price> = { ...(priceCache?.byKey ?? {}) };
  for (const p of res.data) if (p.lookup_key) byKey[p.lookup_key] = p;
  priceCache = { at: Date.now(), byKey };
  return byKey;
}

const hex = (buf: ArrayBuffer) => Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, "0")).join("");

/** Constant-time string compare. */
function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/**
 * Check a Stripe-Signature header ("t=...,v1=...") against the raw body.
 * Rejects signatures older than `toleranceSec` (replay protection).
 */
export async function verifyStripeSignature(rawBody: string, header: string | null, secret: string, toleranceSec = 300, nowSec = Math.floor(Date.now() / 1000)): Promise<boolean> {
  if (!header || !secret) return false;
  const parts = header.split(",").map((p) => p.trim().split("="));
  const ts = parts.find(([k]) => k === "t")?.[1];
  const sigs = parts.filter(([k]) => k === "v1").map(([, v]) => v);
  if (!ts || !sigs.length) return false;
  if (Math.abs(nowSec - Number(ts)) > toleranceSec) return false;
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const expected = hex(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`${ts}.${rawBody}`)));
  return sigs.some((s) => safeEqual(s, expected));
}
