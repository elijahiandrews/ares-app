/**
 * Connected Gmail for buyer intros (Buyer Engine Spec §5 Phase 2b; Acq.Desk Pro; 2026-12-16, migration 0049, function
 * `gmail`). Pure helpers: the RFC 2822 message Gmail's API takes, the pace that protects the user's sender reputation,
 * and finding a buyer's reply in a Gmail thread. Nothing here talks to Google.
 */

/** At most one send every 10 seconds per mailbox (spec §5). */
export const GMAIL_SEND_GAP_MS = 10_000;
/**
 * Send, plus read so replies to Acq.Desk intros come back. Google has no scope for one thread, so read access covers the
 * mailbox; the code only ever opens the threads of intros it sent (by thread id). Both are restricted scopes: Google must
 * verify the app before anyone outside its test users can connect.
 */
export const GMAIL_SCOPES = ["https://www.googleapis.com/auth/gmail.send", "https://www.googleapis.com/auth/gmail.readonly", "openid", "email"];

const utf8 = (s: string) => new TextEncoder().encode(s);

function b64(bytes: Uint8Array): string {
  let bin = "";
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin);
}
/** base64url without padding, as Gmail's `raw` field wants. */
export const base64url = (s: string) => b64(utf8(s)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

/** A header value: plain ASCII stays as is; anything else is RFC 2047 encoded-word UTF-8. */
export function headerValue(v: string): string {
  const clean = v.replace(/[\r\n]+/g, " ").trim();
  return /^[\x20-\x7e]*$/.test(clean) ? clean : `=?UTF-8?B?${b64(utf8(clean))}?=`;
}

/** A display-name + address, quoted when needed. Refuses anything that isn't one plain email address. */
export function mailbox(name: string | null, email: string): string {
  const e = email.trim();
  if (!/^[^@\s<>",;]+@[^@\s<>",;]+\.[^@\s<>",;]+$/.test(e)) throw new Error("That email address doesn't look right.");
  if (!name?.trim()) return e;
  const n = name.replace(/[\r\n"<>]+/g, " ").replace(/\s+/g, " ").trim();
  return `${/^[\x20-\x7e]*$/.test(n) ? `"${n}"` : headerValue(n)} <${e}>`;
}

/**
 * The whole message, ready for Gmail's `users.messages.send` (`raw`). Plain text, UTF-8, with List-Unsubscribe headers
 * (the stop link and a mailto that says STOP) so mail apps show their own unsubscribe button.
 */
export function rawEmail(m: { fromName: string | null; fromEmail: string; to: string; toName?: string | null; subject: string; body: string; unsubscribeUrl?: string | null; messageId?: string }): string {
  const lines = [
    `From: ${mailbox(m.fromName, m.fromEmail)}`,
    `To: ${mailbox(m.toName ?? null, m.to)}`,
    `Subject: ${headerValue(m.subject)}`,
    "MIME-Version: 1.0",
    'Content-Type: text/plain; charset="UTF-8"',
    "Content-Transfer-Encoding: base64",
  ];
  if (m.messageId) lines.push(`Message-ID: <${m.messageId}>`);
  if (m.unsubscribeUrl) {
    lines.push(`List-Unsubscribe: <${m.unsubscribeUrl}>, <mailto:${m.fromEmail.trim()}?subject=STOP>`);
    lines.push("List-Unsubscribe-Post: List-Unsubscribe=One-Click");
  }
  const body = b64(utf8(m.body.replace(/\r?\n/g, "\r\n"))).replace(/(.{76})/g, "$1\r\n");
  return base64url(`${lines.join("\r\n")}\r\n\r\n${body}`);
}

/**
 * Which approved intros a mailbox may send in this run: one every 10 seconds within the run's window, and never past the
 * daily cap counted over the last 24 hours. Returns how many to send now and the wait before each.
 */
export function gmailPlan(sentLast24h: number, dailyCap: number, windowMs: number, lastSentAt: number | null, now: number): { count: number; firstDelayMs: number } {
  const left = Math.max(0, dailyCap - sentLast24h);
  const firstDelayMs = lastSentAt ? Math.max(0, lastSentAt + GMAIL_SEND_GAP_MS - now) : 0;
  if (!left || firstDelayMs >= windowMs) return { count: 0, firstDelayMs };
  const fit = 1 + Math.floor((windowMs - firstDelayMs - 1) / GMAIL_SEND_GAP_MS);
  return { count: Math.min(left, Math.max(0, fit)), firstDelayMs };
}

/** One message in a Gmail thread, reduced to what reply matching needs. */
export interface ThreadMessage {
  id: string;
  from: string;
  internalDate: number;
  text: string;
}

/** The address inside a From header ("Pat <pat@x.com>" → "pat@x.com"), lower-cased. */
export const addressOf = (from: string) => (from.match(/<([^>]+)>/)?.[1] ?? from).trim().toLowerCase();

/**
 * The buyer's first reply in the thread we started: the earliest message after ours that isn't from the user's own
 * mailbox. Quoted history ("On Mon, ... wrote:" and lines starting with ">") is cut off.
 */
export function findReply(messages: ThreadMessage[], ourMessageId: string, ourEmail: string): ThreadMessage | null {
  const ours = messages.find((m) => m.id === ourMessageId);
  const after = ours ? ours.internalDate : 0;
  const me = ourEmail.trim().toLowerCase();
  const reply = messages
    .filter((m) => m.id !== ourMessageId && m.internalDate > after && addressOf(m.from) !== me)
    .sort((a, b) => a.internalDate - b.internalDate)[0];
  return reply ? { ...reply, text: stripQuoted(reply.text) } : null;
}

export function stripQuoted(text: string): string {
  const out: string[] = [];
  for (const line of text.replace(/\r\n/g, "\n").split("\n")) {
    if (/^On .{4,120} wrote:\s*$/.test(line.trim()) || /^-{2,}\s*Original Message/i.test(line.trim())) break;
    if (line.trim().startsWith(">")) continue;
    out.push(line);
  }
  return out.join("\n").trim();
}

/** The plain-text body of a Gmail API message payload (base64url parts), first text/plain found. */
export function payloadText(payload: { mimeType?: string; body?: { data?: string }; parts?: unknown[] } | undefined): string {
  if (!payload) return "";
  if (payload.mimeType === "text/plain" && payload.body?.data) {
    const s = payload.body.data.replace(/-/g, "+").replace(/_/g, "/");
    const bin = atob(s + "===".slice((s.length + 3) % 4));
    return new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)));
  }
  for (const p of (payload.parts ?? []) as { mimeType?: string; body?: { data?: string }; parts?: unknown[] }[]) {
    const t = payloadText(p);
    if (t) return t;
  }
  return "";
}
