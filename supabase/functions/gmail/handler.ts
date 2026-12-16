// Source for the `gmail` Edge Function (Buyer Engine Spec §5-6 Phase 2b; migration 0049). Bundled into index.js.
// Deploy with JWT verification OFF: Google's redirect back carries no Supabase token, so this function checks every
// app call's token itself (Supabase Auth /user). Tokens are stored AES-GCM encrypted and never leave the server.
// Secrets: GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, GMAIL_TOKEN_KEY (32 random bytes, base64). Optional SITE_URL, GMAIL_REDIRECT_URI.
import { GMAIL_SCOPES, GMAIL_SEND_GAP_MS, buyerReplyKind, findReply, gmailPlan, payloadText, rawEmail, type ThreadMessage } from "../../../packages/engine/src/index";
import { fromCron } from "../_shared/cron";
import { env, eq, insert, remove, rpc, select, update } from "../_shared/db";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
};
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });
const site = () => env("SITE_URL") || "https://acqdesk.app";
// Google's redirect lands on acqdesk.app/gmail (a domain we own, as Google's verification requires), which forwards
// the code and state here unchanged. GMAIL_REDIRECT_URI overrides it (e.g. for a test client).
const redirectUri = () => env("GMAIL_REDIRECT_URI") || `${site()}/gmail`;
const back = (result: string) => new Response(null, { status: 302, headers: { Location: `${site()}/app?gmail=${encodeURIComponent(result)}` } });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** The signed-in user, checked with Supabase Auth (this function runs without the gateway's JWT check). */
async function signedIn(req: Request): Promise<string | null> {
  const auth = req.headers.get("Authorization") ?? "";
  if (!/^Bearer\s+\S+/.test(auth)) return null;
  try {
    const r = await fetch(`${env("SUPABASE_URL")}/auth/v1/user`, { headers: { Authorization: auth, apikey: env("SUPABASE_ANON_KEY") }, signal: AbortSignal.timeout(5000) });
    if (!r.ok) return null;
    const u = (await r.json()) as { id?: string };
    return u.id ?? null;
  } catch {
    return null;
  }
}

// ---------- token encryption (AES-GCM, key from GMAIL_TOKEN_KEY) ----------
let keyP: Promise<CryptoKey> | null = null;
function key(): Promise<CryptoKey> {
  if (!keyP) {
    const raw = Uint8Array.from(atob(env("GMAIL_TOKEN_KEY")), (c) => c.charCodeAt(0));
    if (raw.length !== 32) throw new Error("GMAIL_TOKEN_KEY must be 32 bytes, base64");
    keyP = crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["encrypt", "decrypt"]);
  }
  return keyP;
}
async function seal(text: string): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await key(), new TextEncoder().encode(text)));
  const all = new Uint8Array(iv.length + ct.length);
  all.set(iv);
  all.set(ct, iv.length);
  let bin = "";
  all.forEach((b) => (bin += String.fromCharCode(b)));
  return btoa(bin);
}
async function open(sealed: string): Promise<string> {
  const all = Uint8Array.from(atob(sealed), (c) => c.charCodeAt(0));
  const pt = await crypto.subtle.decrypt({ name: "AES-GCM", iv: all.slice(0, 12) }, await key(), all.slice(12));
  return new TextDecoder().decode(pt);
}

// ---------- Google ----------
interface Account { user_id: string; email: string; refresh_token_enc: string; access_token_enc: string | null; access_expires_at: string | null; last_sent_at: string | null }

async function tokenCall(params: Record<string, string>) {
  const r = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: env("GOOGLE_CLIENT_ID"), client_secret: env("GOOGLE_CLIENT_SECRET"), ...params }),
    signal: AbortSignal.timeout(10000),
  });
  const body = (await r.json().catch(() => ({}))) as { access_token?: string; refresh_token?: string; expires_in?: number; id_token?: string; error?: string };
  if (!r.ok) throw new Error(body.error || `token ${r.status}`);
  return body;
}

/** A fresh access token for this mailbox, refreshing when it's within a minute of expiring. */
async function accessToken(a: Account, force = false): Promise<string> {
  if (!force && a.access_token_enc && a.access_expires_at && new Date(a.access_expires_at).getTime() > Date.now() + 60_000) return open(a.access_token_enc);
  const t = await tokenCall({ grant_type: "refresh_token", refresh_token: await open(a.refresh_token_enc) });
  const expires = new Date(Date.now() + (t.expires_in ?? 3600) * 1000).toISOString();
  const enc = await seal(t.access_token!);
  await update("gmail_accounts", `user_id=${eq(a.user_id)}`, { access_token_enc: enc, access_expires_at: expires, last_error: null });
  a.access_token_enc = enc;
  a.access_expires_at = expires;
  return t.access_token!;
}

async function gmail(a: Account, path: string, init: RequestInit = {}): Promise<Response> {
  const call = async (force: boolean) =>
    fetch(`https://gmail.googleapis.com/gmail/v1/users/me/${path}`, {
      ...init,
      headers: { ...(init.headers ?? {}), Authorization: `Bearer ${await accessToken(a, force)}`, "Content-Type": "application/json" },
      signal: AbortSignal.timeout(15000),
    });
  const r = await call(false);
  return r.status === 401 ? call(true) : r;
}

// ---------- connect / callback / disconnect ----------
async function connect(userId: string): Promise<Response> {
  if (!env("GOOGLE_CLIENT_ID") || !env("GOOGLE_CLIENT_SECRET") || !env("GMAIL_TOKEN_KEY")) return json({ error: "Gmail isn't switched on yet." }, 503);
  await remove("gmail_oauth_states", `created_at=lt.${new Date(Date.now() - 3600_000).toISOString()}`).catch(() => {});
  const [s] = await insert<{ state: string }>("gmail_oauth_states", { user_id: userId });
  const url = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  url.search = new URLSearchParams({
    client_id: env("GOOGLE_CLIENT_ID"),
    redirect_uri: redirectUri(),
    response_type: "code",
    scope: GMAIL_SCOPES.join(" "),
    access_type: "offline",
    prompt: "consent",
    include_granted_scopes: "true",
    state: s.state,
  }).toString();
  return json({ url: url.toString() });
}

async function callback(u: URL): Promise<Response> {
  const state = u.searchParams.get("state") ?? "";
  const code = u.searchParams.get("code") ?? "";
  if (u.searchParams.get("error")) return back("cancelled");
  if (!/^[0-9a-f-]{36}$/.test(state) || !code) return back("failed");
  const [s] = await select<{ user_id: string; created_at: string }>(`gmail_oauth_states?state=${eq(state)}&select=user_id,created_at`);
  await remove("gmail_oauth_states", `state=${eq(state)}`).catch(() => {});
  if (!s || Date.now() - new Date(s.created_at).getTime() > 15 * 60_000) return back("expired");
  try {
    const t = await tokenCall({ grant_type: "authorization_code", code, redirect_uri: redirectUri() });
    if (!t.refresh_token || !t.access_token) return back("failed");
    const claims = JSON.parse(atob((t.id_token ?? "..").split(".")[1].replace(/-/g, "+").replace(/_/g, "/"))) as { email?: string; email_verified?: boolean };
    if (!claims.email) return back("failed");
    await insert(
      "gmail_accounts",
      {
        user_id: s.user_id,
        email: claims.email.toLowerCase(),
        refresh_token_enc: await seal(t.refresh_token),
        access_token_enc: await seal(t.access_token),
        access_expires_at: new Date(Date.now() + (t.expires_in ?? 3600) * 1000).toISOString(),
        connected_at: new Date().toISOString(),
        last_error: null,
      },
      { upsert: "user_id", returning: false },
    );
    return back("connected");
  } catch (e) {
    console.error("gmail callback failed", e instanceof Error ? e.message : String(e));
    return back("failed");
  }
}

async function disconnect(userId: string): Promise<Response> {
  const [a] = await select<Account>(`gmail_accounts?user_id=${eq(userId)}&select=*`);
  if (a) {
    try {
      await fetch(`https://oauth2.googleapis.com/revoke?token=${encodeURIComponent(await open(a.refresh_token_enc))}`, { method: "POST", signal: AbortSignal.timeout(8000) });
    } catch {
      // the row goes either way; the user can also remove access at myaccount.google.com
    }
    await remove("gmail_accounts", `user_id=${eq(userId)}`);
  }
  // anything still waiting goes back to approved, to send from the mail app or after reconnecting
  await update("buyer_intros", `sent_by=${eq(userId)}&status=eq.queued`, { status: "approved", via: "mail_app" });
  return json({ connected: false });
}

// ---------- the worker ----------
interface Queued { id: string; user_id: string; contact_id: string | null; email: string; name: string; subject: string; body: string; sent_by: string; send_tries: number }

async function sendFor(senderId: string, rows: Queued[], deadline: number): Promise<{ sent: number; failed: number }> {
  let sent = 0, failed = 0;
  const [a] = await select<Account>(`gmail_accounts?user_id=${eq(senderId)}&select=*`);
  if (!a) {
    for (const r of rows) await update("buyer_intros", `id=${eq(r.id)}`, { status: "approved", via: "mail_app", send_error: "Gmail isn't connected" });
    return { sent, failed: rows.length };
  }
  const cap = Number((await select<{ value: string }>(`app_config?key=eq.intros_daily&select=value`))[0]?.value ?? 100) || 100;
  const since = new Date(Date.now() - 86_400_000).toISOString();
  const last24 = (await select<{ id: string }>(`buyer_intros?sent_by=${eq(senderId)}&via=eq.gmail&sent_at=gt.${since}&select=id&limit=1000`)).length;
  const plan = gmailPlan(last24, cap, deadline - Date.now(), a.last_sent_at ? new Date(a.last_sent_at).getTime() : null, Date.now());
  if (plan.firstDelayMs) await sleep(plan.firstDelayMs);
  const [desk] = await select<{ sender_name: string | null }>(`profiles?id=${eq(rows[0].user_id)}&select=sender_name`);
  for (const r of rows.slice(0, plan.count)) {
    if (Date.now() > deadline) break;
    // the buyer was removed from Contacts: nothing to send to
    if (!r.contact_id) {
      await update("buyer_intros", `id=${eq(r.id)}`, { status: "cancelled" });
      continue;
    }
    // a STOP that came in since it was queued wins
    {
      const [c] = await select<{ do_not_contact: boolean; unsub_token: string }>(`buyer_contacts?id=${eq(r.contact_id)}&select=do_not_contact,unsub_token`);
      if (c?.do_not_contact) {
        await update("buyer_intros", `id=${eq(r.id)}`, { status: "cancelled" });
        continue;
      }
      try {
        const raw = rawEmail({ fromName: desk?.sender_name ?? null, fromEmail: a.email, to: r.email, toName: r.name, subject: r.subject, body: r.body, unsubscribeUrl: c ? `${site()}/stop?u=${c.unsub_token}` : null });
        const res = await gmail(a, "messages/send", { method: "POST", body: JSON.stringify({ raw }) });
        if (res.ok) {
          const m = (await res.json()) as { id: string; threadId: string };
          const now = new Date().toISOString();
          await update("buyer_intros", `id=${eq(r.id)}`, { status: "sent", sent_at: now, gmail_message_id: m.id, gmail_thread_id: m.threadId, send_error: null });
          await update("buyer_contacts", `id=${eq(r.contact_id!)}`, { last_contacted_at: now });
          await update("gmail_accounts", `user_id=${eq(senderId)}`, { last_sent_at: now });
          sent++;
        } else {
          const text = (await res.text()).slice(0, 300);
          const fatal = res.status === 400 || res.status === 403;
          await update("buyer_intros", `id=${eq(r.id)}`, {
            send_tries: r.send_tries + 1,
            send_error: res.status === 403 ? "Gmail refused the send (check the connection in Settings)" : `Gmail answered ${res.status}`,
            ...(fatal || r.send_tries + 1 >= 3 ? { status: "failed" } : {}),
          });
          if (res.status === 403) await update("gmail_accounts", `user_id=${eq(senderId)}`, { last_error: text });
          failed++;
        }
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        if (/invalid_grant/.test(msg)) {
          await update("gmail_accounts", `user_id=${eq(senderId)}`, { last_error: "Google ended the connection. Reconnect Gmail in Settings." });
          await update("buyer_intros", `sent_by=${eq(senderId)}&status=eq.queued`, { status: "failed", send_error: "Reconnect Gmail" });
          return { sent, failed: failed + 1 };
        }
        await update("buyer_intros", `id=${eq(r.id)}`, { send_tries: r.send_tries + 1, send_error: "Couldn't reach Gmail", ...(r.send_tries + 1 >= 3 ? { status: "failed" } : {}) });
        failed++;
      }
      await sleep(GMAIL_SEND_GAP_MS);
    }
  }
  return { sent, failed };
}

/** Replies: open only the threads of intros sent through Gmail in the last 30 days, oldest-checked first. */
async function syncReplies(deadline: number): Promise<number> {
  const since = new Date(Date.now() - 30 * 86_400_000).toISOString();
  const rows = await select<{ id: string; sent_by: string; gmail_thread_id: string; gmail_message_id: string }>(
    `buyer_intros?via=eq.gmail&status=eq.sent&sent_at=gt.${since}&gmail_thread_id=not.is.null&select=id,sent_by,gmail_thread_id,gmail_message_id&order=reply_checked_at.asc.nullsfirst&limit=40`,
  );
  const accounts = new Map<string, Account | null>();
  let found = 0;
  for (const r of rows) {
    if (Date.now() > deadline) break;
    if (!accounts.has(r.sent_by)) accounts.set(r.sent_by, (await select<Account>(`gmail_accounts?user_id=${eq(r.sent_by)}&select=*`))[0] ?? null);
    const a = accounts.get(r.sent_by);
    if (!a) continue;
    try {
      const res = await gmail(a, `threads/${encodeURIComponent(r.gmail_thread_id)}?format=full`);
      if (res.ok) {
        const t = (await res.json()) as { messages?: { id: string; internalDate: string; payload?: { headers?: { name: string; value: string }[]; mimeType?: string; body?: { data?: string }; parts?: unknown[] } }[] };
        const msgs: ThreadMessage[] = (t.messages ?? []).map((m) => ({
          id: m.id,
          internalDate: Number(m.internalDate),
          from: m.payload?.headers?.find((h) => h.name.toLowerCase() === "from")?.value ?? "",
          text: payloadText(m.payload),
        }));
        const reply = findReply(msgs, r.gmail_message_id, a.email);
        if (reply && reply.text) {
          await rpc("apply_intro_reply", { p_id: r.id, p_text: reply.text, p_kind: buyerReplyKind(reply.text) });
          found++;
        }
      }
    } catch (e) {
      console.error("gmail reply check failed", e instanceof Error ? e.message : String(e));
    }
    await update("buyer_intros", `id=${eq(r.id)}`, { reply_checked_at: new Date().toISOString() });
  }
  return found;
}

async function work(): Promise<Response> {
  const deadline = Date.now() + 75_000;
  const queued = await select<Queued>(`buyer_intros?status=eq.queued&select=id,user_id,contact_id,email,name,subject,body,sent_by,send_tries&order=approved_at.asc&limit=300`);
  const bySender = new Map<string, Queued[]>();
  for (const q of queued) bySender.set(q.sent_by, [...(bySender.get(q.sent_by) ?? []), q]);
  const results = await Promise.all([...bySender].map(([s, rows]) => sendFor(s, rows, deadline)));
  const replies = new Date().getUTCMinutes() % 10 === 3 ? await syncReplies(deadline) : 0;
  return json({ sent: results.reduce((n, r) => n + r.sent, 0), failed: results.reduce((n, r) => n + r.failed, 0), replies });
}

export async function handle(req: Request): Promise<Response> {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  const u = new URL(req.url);
  if (req.method === "GET") return u.searchParams.has("state") || u.searchParams.has("error") ? callback(u) : json({ ok: true });
  let b: { action?: string } = {};
  try {
    b = await req.json();
  } catch {
    return json({ error: "Send JSON." }, 400);
  }
  try {
    if (b.action === "work") {
      if (!(await fromCron(req))) return json({ error: "Not allowed." }, 403);
      return await work();
    }
    const userId = await signedIn(req);
    if (!userId) return json({ error: "Sign in again." }, 401);
    if (b.action === "connect") return await connect(userId);
    if (b.action === "disconnect") return await disconnect(userId);
    return json({ error: "Unknown action." }, 400);
  } catch (e) {
    console.error("gmail failed", e instanceof Error ? e.message : String(e));
    return json({ error: "Gmail didn't answer. Try again in a minute." }, 500);
  }
}
