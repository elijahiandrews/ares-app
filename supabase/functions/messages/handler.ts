// Messages: give the user an Acq.Desk texting number (Telnyx) or connect their Dialpad, approve blasts,
// send approved texts, and ask Envoy for a draft.
// Signed-in users only (the gateway verifies the JWT). The send worker also runs here every minute.
import { deskIdFrom, viewerRefusal } from "../_shared/auth";
import { MAX_TEXT, STOP_LINE, hasOptOut, keyword, withOptOut } from "../../../packages/engine/src/sms";
import { e164, env, eq, hasAccess, insert, NO_ACCESS, remove, rpc, select, update } from "../_shared/db";
import { DialpadError, checkKey, createWebhook, deleteSubscription, deleteWebhook, subscribeSms } from "../_shared/dialpad";
import { makeDraft } from "../_shared/drafts";
import { voiceEdit } from "../../../packages/rellm/src/memory";
import { allowed, firstOut, line, queueText, upsertThread, work, type Line, type Thread } from "../_shared/outbound";
import { TelnyxError, assignCampaign, campaignAssignment, doctor, findNumber, messagingProfileId, numberHealth, orderNumber, ownedNumber, releaseNumber, repairWebhook, telnyxReady } from "../_shared/telnyx";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });

type Account = { user_id: string; api_key: string; from_number: string; webhook_id: string | null; subscription_id: string | null; webhook_secret: string };

function randomSecret() {
  const b = new Uint8Array(24);
  crypto.getRandomValues(b);
  return Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
}

/** True when the request carries the server-only cron key (app_config.cron_token), as pg_cron jobs do. */
async function cronOk(req: Request): Promise<boolean> {
  const k = req.headers.get("x-cron-key") ?? "";
  if (k.length < 16) return false;
  const row = (await select<{ value: string }>(`app_config?key=eq.cron_token&select=value`))[0];
  return !!row && row.value === k;
}

async function account(userId: string): Promise<Account | null> {
  return (await select<Account>(`dialpad_accounts?user_id=${eq(userId)}&select=*`))[0] ?? null;
}

/**
 * How texts go out (Elijah's decision, Nov 29): "phone" = from the user's own phone (person-to-person, no carrier
 * registration needed); "line" = from the user's Acq.Desk number (needs 10DLC). Set by app_config.texting_mode;
 * missing means "phone". A connected Dialpad always texts from Dialpad (Dialpad handles its own registration).
 */
async function textingMode(l: Line | null): Promise<"phone" | "line"> {
  if (l?.provider === "dialpad") return "line";
  const row = (await select<{ value: string }>(`app_config?key=eq.texting_mode&select=value`).catch(() => []))[0];
  return row?.value === "line" ? "line" : "phone";
}
const PHONE_MODE = "Texts go from your own phone right now. Use the Text button, and your phone sends it from your number.";

/** Is the user's line ready to send and receive? Plain words for the Messages screen. */
async function readiness(l: Line) {
  if (l.provider === "dialpad") return { canSend: true, note: null as string | null };
  if (!telnyxReady()) return { canSend: false, note: "Texting is being switched on. Your texts are saved and go out as soon as it is." };
  if (!env("TELNYX_CAMPAIGN_ID")) return { canSend: false, note: "Your number is waiting on carrier approval for business texting (10DLC). Until then carriers may block texts." };
  const a = (await campaignAssignment(l.from_number).catch(() => null)) as { status?: unknown; error?: string } | null;
  const st = String(a?.status ?? "").toUpperCase();
  if (!a || a.error) return { canSend: false, note: "Your number isn't attached to the approved texting campaign yet. Carriers may block texts until it is." };
  if (/FAIL|REJECT/.test(st)) return { canSend: false, note: "Carrier approval for your number failed. Acq.Desk support has to fix it before texts can go out." };
  if (st && !/ASSIGNED|ACTIVE|SUCCESS|COMPLETE/.test(st)) return { canSend: false, note: "Your number is being approved by the carriers (usually a few hours). Texts may be blocked until then." };
  return { canSend: true, note: null };
}

const one = (s: unknown, n = 80) => (s == null ? null : String(s).trim().slice(0, n) || null);

/** Voice (Hestia Spec §2a): if the user rewrote Envoy's pending draft, the desk's brain keeps the before and after. Never fails the send. */
async function rememberVoice(deskId: string, threadId: string, sent: string, fromDraft: boolean) {
  if (!fromDraft) return;
  try {
    const draft = (await select<{ id: string; body: string }>(`sms_messages?thread_id=${eq(threadId)}&status=eq.draft&agent=eq.envoy&select=id,body&order=created_at.desc&limit=1`))[0];
    const v = draft ? voiceEdit(draft.body, sent) : null;
    if (v) await insert("account_memory", { user_id: deskId, kind: "voice", content: v.content, facts: v.facts, source_table: "sms_messages", source_id: draft!.id }, { returning: false });
  } catch {
    // the brain is best-effort here; the text still goes out
  }
}

export async function handle(req: Request): Promise<Response> {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  let b: Record<string, unknown> = {};
  try {
    b = (await req.json()) as Record<string, unknown>;
  } catch {
    return json({ error: "Send JSON." }, 400);
  }
  const action = String(b.action ?? "");
  try {
    // the every-minute worker (scheduled job) and any nudge: sends only what users already approved
    // everyone's queue only for the scheduled job (cron key); a signed-in user nudges just their own
    if (action === "work") {
      if (await cronOk(req)) return json(await work(null));
      const uid = (await deskIdFrom(req))?.deskId;
      return uid ? json(await work(uid, 20)) : json({ error: "Not allowed." }, 403);
    }
    if (action === "health") {
      // Yes/no checks only; never returns a key.
      let profile = false, carrier = "";
      if (telnyxReady()) {
        try {
          profile = !!(await messagingProfileId());
        } catch (e) {
          carrier = e instanceof TelnyxError ? `${e.status}` : "unreachable";
        }
      }
      const out: Record<string, unknown> = { apiKey: telnyxReady(), publicKey: !!env("TELNYX_PUBLIC_KEY"), campaignSet: !!env("TELNYX_CAMPAIGN_ID"), anthropic: !!env("ANTHROPIC_API_KEY"), profile, carrier };
      const phone = e164(String(b.phone ?? ""));
      if (phone && telnyxReady()) out.number = await numberHealth(phone).catch((e) => ({ error: e instanceof TelnyxError ? `${e.status} ${e.message}` : "unreachable" }));
      // The deep report names the 10DLC brand and campaign, so only the server (cron key) gets it.
      if (phone && telnyxReady() && b.deep && (await cronOk(req))) out.deep = await doctor(phone);
      return json(out);
    }
    // Server-only (cron key, daily, only while app_config.release_lapsed_numbers = 'true'): give back the Telnyx
    // numbers of accounts lapsed 30+ days (numbers_to_release, migration 0055). Threads and history are kept.
    if (action === "release_numbers") {
      if (!(await cronOk(req))) return json({ error: "Not allowed." }, 403);
      const on = (await select<{ value: string }>(`app_config?key=eq.release_lapsed_numbers&select=value`))[0]?.value === "true";
      if (!on || !telnyxReady()) return json({ released: 0, off: true });
      const due = await rpc<{ user_id: string; from_number: string; provider_number_id: string | null }[]>("numbers_to_release", { p_limit: 50 });
      const out: string[] = [];
      for (const l of due ?? []) {
        try {
          const id = l.provider_number_id ?? (await ownedNumber(l.from_number))?.id ?? null;
          if (id) await releaseNumber(id);
          await remove("sms_lines", `user_id=${eq(l.user_id)}&from_number=${eq(l.from_number)}`);
          out.push(`…${l.from_number.slice(-4)} ${id ? "released" : "not at Telnyx; line removed"}`);
        } catch (e) {
          out.push(`…${l.from_number.slice(-4)} ${e instanceof TelnyxError ? `${e.status} ${e.message}` : "failed"}`);
        }
      }
      return json({ released: out.filter((x) => x.endsWith("released")).length, results: out });
    }
    // Server-only fix-up (cron key): point the profile's webhook at telnyx-hook with the backup token,
    // and attach every Telnyx number to the 10DLC campaign when one is set.
    if (action === "repair") {
      if (!(await cronOk(req))) return json({ error: "Not allowed." }, 403);
      const out: Record<string, unknown> = {};
      const pid = await messagingProfileId();
      const token = (await select<{ value: string }>(`app_config?key=eq.telnyx_webhook_token&select=value`))[0]?.value;
      if (pid && token) {
        out.webhook = await repairWebhook(pid, `${env("SUPABASE_URL")}/functions/v1/telnyx-hook?k=${token}`).then(() => "ok", (e) => (e instanceof TelnyxError ? `${e.status} ${e.message}` : "unreachable"));
      }
      if (env("TELNYX_CAMPAIGN_ID")) {
        const lines = await select<{ from_number: string }>(`sms_lines?provider=eq.telnyx&select=from_number`);
        out.assigned = await Promise.all(lines.map((l) => assignCampaign(l.from_number).then(() => `…${l.from_number.slice(-4)} ok`, (e) => `…${l.from_number.slice(-4)} ${e instanceof TelnyxError ? `${e.status} ${e.message}` : "unreachable"}`)));
      }
      return json(out);
    }

    const who = await deskIdFrom(req);
    if (!who) return json({ error: "Sign in again to use Messages." }, 401);
    const userId = who.deskId; // a teammate works the desk's conversations
    // the texting line and its provider belong to the account owner
    if (who.deskId !== who.userId && ["get_number", "claim_number", "connect", "disconnect"].includes(action)) {
      return json({ error: "Only the account owner sets up the texting line." }, 403);
    }
    // a viewer reads the desk's conversations and changes nothing (migration 0046)
    if (action !== "status") {
      const viewOnly = viewerRefusal(who);
      if (viewOnly) return viewOnly;
    }

    // The Messages screen: the user's line, and whether carriers will take texts from it yet.
    if (action === "status") {
      const l = await line(userId);
      const mode = await textingMode(l);
      if (!l) return json({ line: null, mode });
      if (mode === "phone") return json({ line: { provider: l.provider, from_number: l.from_number }, mode, canSend: false, note: null });
      const r = await readiness(l);
      const stuck = (await select<{ id: string }>(`sms_messages?user_id=${eq(userId)}&status=eq.failed&error_code=not.is.null&select=id&limit=50`)).length;
      return json({ line: { provider: l.provider, from_number: l.from_number }, mode, ...r, failedRecently: stuck });
    }

    // The user tapped "Get my number": Acq.Desk buys a local number for them (about $1/month).
    if (action === "get_number") {
      if (!(await hasAccess(userId))) return json({ error: NO_ACCESS }, 402);
      const existing = await line(userId);
      if (existing) return json({ ok: true, provider: existing.provider, fromNumber: existing.from_number });
      if (!telnyxReady()) return json({ error: "Texting numbers aren't switched on yet. Try again soon." }, 503);
      const area = String(b.areaCode ?? "").replace(/\D/g, "").slice(0, 3) || null;
      let phone = await findNumber(area);
      if (!phone && area) phone = await findNumber(null);
      if (!phone) return json({ error: "No numbers available right now. Try another area code." }, 404);
      const o = await orderNumber(phone);
      await insert("sms_lines", { user_id: userId, provider: "telnyx", from_number: phone, provider_number_id: o.orderId }, { returning: false });
      return json({ ok: true, provider: "telnyx", fromNumber: phone });
    }

    // Use a number already bought in Acq.Desk's Telnyx account (set up by hand in the Telnyx portal).
    if (action === "claim_number") {
      if (!(await hasAccess(userId))) return json({ error: NO_ACCESS }, 402);
      const phone = e164(String(b.phone ?? ""));
      if (!phone) return json({ error: "That phone number doesn't look right." }, 400);
      if (!telnyxReady()) return json({ error: "Texting numbers aren't switched on yet." }, 503);
      const taken = await select<{ user_id: string }>(`sms_lines?from_number=${eq(phone)}&select=user_id`);
      if (taken.length && taken[0].user_id !== userId) return json({ error: "That number is already in use." }, 409);
      const n = await ownedNumber(phone);
      if (!n) return json({ error: "That number isn't in Acq.Desk's Telnyx account." }, 404);
      await remove("sms_lines", `user_id=${eq(userId)}`);
      await insert("sms_lines", { user_id: userId, provider: "telnyx", from_number: phone, provider_number_id: n.id }, { returning: false });
      if (env("TELNYX_CAMPAIGN_ID")) await assignCampaign(phone).catch(() => null); // already attached is fine
      return json({ ok: true, provider: "telnyx", fromNumber: phone });
    }

    if (action === "connect") {
      const apiKey = String(b.apiKey ?? "").trim();
      const from = e164(String(b.fromNumber ?? ""));
      if (!apiKey) return json({ error: "Paste your Dialpad API key." }, 400);
      if (!from) return json({ error: "Enter your Dialpad phone number, like (313) 555-0100." }, 400);
      try {
        await checkKey(apiKey);
      } catch (e) {
        return json({ error: e instanceof DialpadError && (e.status === 401 || e.status === 403) ? "Dialpad didn't accept that API key. Check it in Dialpad under Admin Settings, then My Company, then Authentication." : "Couldn't reach Dialpad. Try again in a minute." }, 400);
      }
      const old = await account(userId);
      if (old) {
        if (old.subscription_id) await deleteSubscription(old.api_key, old.subscription_id).catch(() => null);
        if (old.webhook_id) await deleteWebhook(old.api_key, old.webhook_id).catch(() => null);
      }
      const secret = randomSecret();
      const hook = await createWebhook(apiKey, `${env("SUPABASE_URL")}/functions/v1/dialpad-hook?u=${userId}`, secret);
      const sub = await subscribeSms(apiKey, hook.id).catch(() => null);
      await insert("dialpad_accounts", { user_id: userId, api_key: apiKey, from_number: from, webhook_id: String(hook.id), subscription_id: sub ? String(sub.id) : null, webhook_secret: secret, connected_at: new Date().toISOString() }, { upsert: "user_id", returning: false });
      await remove("sms_lines", `user_id=${eq(userId)}`);
      await insert("sms_lines", { user_id: userId, provider: "dialpad", from_number: from }, { returning: false });
      return json({ ok: true, fromNumber: from, replies: !!sub });
    }

    if (action === "disconnect") {
      const old = await account(userId);
      if (old) {
        if (old.subscription_id) await deleteSubscription(old.api_key, old.subscription_id).catch(() => null);
        if (old.webhook_id) await deleteWebhook(old.api_key, old.webhook_id).catch(() => null);
        await remove("dialpad_accounts", `user_id=${eq(userId)}`);
      }
      // a Telnyx number stays assigned to the user (so their contacts keep the same number); only Dialpad is removed
      await remove("sms_lines", `user_id=${eq(userId)}&provider=eq.dialpad`);
      return json({ ok: true });
    }

    // One text, approved by the user tapping Send. A new number needs textOk: the user confirms the person agreed to texts.
    if (action === "send") {
      if ((await textingMode(await line(userId))) === "phone") return json({ error: PHONE_MODE, mode: "phone" }, 409);
      const raw = String(b.body ?? "").trim();
      if (!raw) return json({ error: "Write a message first." }, 400);
      if (raw.length > MAX_TEXT) return json({ error: `That's too long for a text (${raw.length} of ${MAX_TEXT} characters).` }, 400);
      let thread: Thread | undefined;
      if (b.threadId) {
        thread = (await select<Thread>(`sms_threads?id=${eq(String(b.threadId))}&user_id=${eq(userId)}&select=*`))[0];
        if (thread && b.textOk && !thread.text_ok_at) {
          await update("sms_threads", `id=${eq(thread.id)}`, { text_ok_at: new Date().toISOString() });
          thread.text_ok_at = new Date().toISOString();
        }
      } else {
        const phone = e164(String(b.phone ?? ""));
        if (!phone) return json({ error: "That phone number doesn't look right." }, 400);
        const mine = await line(userId);
        if (mine && mine.from_number === phone) return json({ error: "That's your own texting number." }, 400);
        const contactId = typeof b.contactId === "string" && /^[0-9a-f-]{36}$/.test(b.contactId) ? b.contactId : null;
        const dealId = typeof b.dealId === "string" && /^[0-9a-f-]{36}$/.test(b.dealId) ? b.dealId : null;
        thread = await upsertThread(userId, phone, one(b.name), contactId, dealId, !!b.textOk);
      }
      if (!thread) return json({ error: "Conversation not found." }, 404);
      const why = await allowed(thread);
      if (why) return json({ error: why, needsTextOk: !thread.opted_out, threadId: thread.id }, 400);
      if (!(await line(userId))) return json({ error: "Get your texting number first, in Messages." }, 400);
      const body = withOptOut(raw, await firstOut(thread.id));
      await rememberVoice(userId, thread.id, raw, !!b.fromDraft);
      // drop Envoy's pending draft in this thread: the user just sent their own version
      await remove("sms_messages", `thread_id=${eq(thread.id)}&status=eq.draft`).catch(() => null);
      await queueText(userId, thread.id, body, { agent: b.fromDraft ? "envoy" : null });
      const r = await work(userId, 5);
      const last = (await select<{ id: string; status: string; error: string | null }>(`sms_messages?thread_id=${eq(thread.id)}&direction=eq.out&status=neq.draft&select=id,status,error&order=created_at.desc&limit=1`))[0];
      return json({ ok: last?.status !== "failed", threadId: thread.id, status: last?.status ?? "queued", error: last?.status === "failed" ? last.error : null, addedOptOut: body !== raw, ...r });
    }

    // Phone mode: the user just texted from their own phone. Record it in the conversation so the history and
    // Envoy's next draft include it. Nothing is sent from here.
    if (action === "log_out") {
      const raw = String(b.body ?? "").trim();
      if (!raw) return json({ error: "Nothing to save." }, 400);
      if (raw.length > MAX_TEXT) return json({ error: "That's too long for a text." }, 400);
      let thread: Thread | undefined;
      if (b.threadId) thread = (await select<Thread>(`sms_threads?id=${eq(String(b.threadId))}&user_id=${eq(userId)}&select=*`))[0];
      else {
        const phone = e164(String(b.phone ?? ""));
        if (!phone) return json({ error: "That phone number doesn't look right." }, 400);
        const contactId = typeof b.contactId === "string" && /^[0-9a-f-]{36}$/.test(b.contactId) ? b.contactId : null;
        const dealId = typeof b.dealId === "string" && /^[0-9a-f-]{36}$/.test(b.dealId) ? b.dealId : null;
        thread = await upsertThread(userId, phone, one(b.name), contactId, dealId, !!b.textOk);
      }
      if (!thread) return json({ error: "Conversation not found." }, 404);
      const now = new Date().toISOString();
      await rememberVoice(userId, thread.id, raw, !!b.fromDraft);
      await remove("sms_messages", `thread_id=${eq(thread.id)}&status=eq.draft`).catch(() => null);
      await insert("sms_messages", { user_id: userId, thread_id: thread.id, direction: "out", body: raw, status: "sent", sent_at: now, agent: b.fromDraft ? "envoy" : null }, { returning: false });
      await update("sms_threads", `id=${eq(thread.id)}`, { last_at: now, last_preview: raw.slice(0, 140) });
      return json({ ok: true, threadId: thread.id });
    }

    // Phone mode: the user pastes the reply they got on their phone. It's saved like an incoming text (STOP/START
    // honored), and Envoy drafts the answer.
    if (action === "log_in") {
      const t = (await select<Thread>(`sms_threads?id=${eq(String(b.threadId ?? ""))}&user_id=${eq(userId)}&select=*`))[0];
      if (!t) return json({ error: "Conversation not found." }, 404);
      const raw = String(b.body ?? "").trim();
      if (!raw) return json({ error: "Paste their reply first." }, 400);
      if (raw.length > MAX_TEXT) return json({ error: "That's longer than a text. Paste just their message." }, 400);
      const saved = await rpc<{ status: string; opted_out?: boolean }>("sms_record_inbound", { p_user: userId, p_from: t.phone, p_body: raw, p_provider_id: null, p_media: null, p_keyword: keyword(raw) });
      await update("sms_threads", `id=${eq(t.id)}`, { unread: 0 });
      if (saved.opted_out) return json({ ok: true, optedOut: true });
      const d = await makeDraft(t);
      return json({ ok: true, draft: d.draft, ai: d.ai });
    }

    // Resend a text that failed (the user tapped Retry).
    if (action === "retry") {
      const m = (await select<{ id: string; thread_id: string; status: string; direction: string }>(`sms_messages?id=${eq(String(b.messageId ?? ""))}&user_id=${eq(userId)}&select=id,thread_id,status,direction`))[0];
      if (!m || m.direction !== "out") return json({ error: "Text not found." }, 404);
      if (m.status !== "failed") return json({ error: "That text isn't stuck." }, 400);
      const t = (await select<Thread>(`sms_threads?id=${eq(m.thread_id)}&select=*`))[0];
      const why = t ? await allowed(t) : "Conversation not found.";
      if (why) return json({ error: why }, 400);
      await update("sms_messages", `id=${eq(m.id)}`, { status: "queued", error: null, error_code: null, attempts: 0, dialpad_id: null });
      const r = await work(userId, 5);
      const now = (await select<{ status: string; error: string | null }>(`sms_messages?id=${eq(m.id)}&select=status,error`))[0];
      return json({ ok: now?.status !== "failed", status: now?.status, error: now?.status === "failed" ? now.error : null, ...r });
    }

    // The user confirms this person agreed to get texts from them.
    if (action === "text_ok") {
      const t = (await select<Thread>(`sms_threads?id=${eq(String(b.threadId ?? ""))}&user_id=${eq(userId)}&select=*`))[0];
      if (!t) return json({ error: "Conversation not found." }, 404);
      if (t.opted_out) return json({ error: "They replied STOP. Only they can turn texts back on, by texting START." }, 400);
      await update("sms_threads", `id=${eq(t.id)}`, { text_ok_at: b.on === false ? null : new Date().toISOString() });
      return json({ ok: true });
    }

    // Approve a blast: queue it to every opted-in buyer picked. Sending runs in the background.
    if (action === "approve") {
      if ((await textingMode(await line(userId))) === "phone") return json({ error: PHONE_MODE, mode: "phone" }, 409);
      const campaign = (await select<{ id: string; body: string; deal_id: string | null; status: string }>(`sms_campaigns?id=${eq(String(b.campaignId ?? ""))}&user_id=${eq(userId)}&select=id,body,deal_id,status`))[0];
      if (!campaign) return json({ error: "Blast not found." }, 404);
      if (campaign.status !== "draft") return json({ error: "This blast was already sent." }, 400);
      if (!(await line(userId))) return json({ error: "Get your texting number first, in Messages." }, 400);
      const ids = (Array.isArray(b.contactIds) ? b.contactIds : []).map(String).filter((x) => /^[0-9a-f-]{36}$/.test(x)).slice(0, 2000);
      if (!ids.length) return json({ error: "Pick who gets it." }, 400);
      const contacts = await select<{ id: string; name: string; phone: string | null; opted_in: boolean; do_not_contact: boolean }>(`buyer_contacts?user_id=${eq(userId)}&id=in.(${ids.join(",")})&select=id,name,phone,opted_in,do_not_contact`);
      if (campaign.body.length > MAX_TEXT - 30) return json({ error: "That blast is too long for a text. Trim it a little." }, 400);
      const text = hasOptOut(campaign.body) ? campaign.body : `${campaign.body}\n${STOP_LINE}`;
      let queued = 0, skipped = 0;
      for (const c of contacts) {
        const phone = e164(c.phone);
        if (!phone || !c.opted_in || c.do_not_contact) {
          skipped++;
          continue;
        }
        const t = await upsertThread(userId, phone, c.name, c.id, campaign.deal_id);
        if (t.opted_out) {
          skipped++;
          continue;
        }
        await queueText(userId, t.id, text, { campaignId: campaign.id, agent: "envoy" });
        queued++;
      }
      await update("sms_campaigns", `id=${eq(campaign.id)}`, { status: queued ? "sending" : "done", recipients: queued, approved_at: new Date().toISOString() });
      const r = queued ? await work(userId, 20) : { sent: 0, failed: 0, retrying: 0 };
      return json({ ok: true, queued, skipped, ...r });
    }

    // Ask Envoy for a reply draft in a thread.
    if (action === "draft") {
      const t = (await select<Thread>(`sms_threads?id=${eq(String(b.threadId ?? ""))}&user_id=${eq(userId)}&select=*`))[0];
      if (!t) return json({ error: "Conversation not found." }, 404);
      return json(await makeDraft(t));
    }

    return json({ error: "Unknown action." }, 400);
  } catch (e) {
    console.error("messages failed", e instanceof Error ? e.message : String(e));
    return json({ error: "Messages hit a snag. Try again." }, 500);
  }
}

