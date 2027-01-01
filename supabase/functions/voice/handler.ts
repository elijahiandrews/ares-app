// Voice: calls through the user's AcqDesk number. Signed-in users only (the gateway verifies the JWT),
// except `setup` and the detailed `health`, which need the server-only cron key.
//   status          the line's call setup and any live call
//   call            click-to-call: rings the user's phone, then the other person (recorded, transcribed, summarized)
//   assistant_call  the assistant calls someone back (consent, calling hours and the daily cap are checked here)
//   hangup          end a live call
//   recording       a fresh link to a call's recording
//   settings        ring my phone / the assistant answers / my phone number
//   call_ok, dnc    the user confirms someone agreed to calls / asked not to be called
import { deskIdFrom } from "../_shared/auth";
import { numberStale } from "../../../packages/engine/src/numbers";
import { assistantCallBlock, callingBusiness, consentProblem, userCallBlock, type CallPurpose, type ConsentHow, type ConsentRecord } from "../../../packages/engine/src/voice";
import { e164, env, eq, hasAccess, insert, NO_ACCESS, remove, select, update, useQuota } from "../_shared/db";
import { getCall, startAssistantCall, startBridge, userPhone, voiceLine, type CallRow } from "../_shared/calls";
import { upsertThread, type Thread } from "../_shared/outbound";
import { TelnyxError, telnyxReady } from "../_shared/telnyx";
import { attachNumber, connectionId, hangup, recordingUrl, setupVoice, voiceHealth } from "../_shared/voice";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info, x-cron-key",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });
const uuid = (v: unknown) => (typeof v === "string" && /^[0-9a-f-]{36}$/.test(v) ? v : null);
const one = (s: unknown, n = 80) => (s == null ? null : String(s).trim().slice(0, n) || null);

async function cronOk(req: Request): Promise<boolean> {
  const k = req.headers.get("x-cron-key") ?? "";
  if (k.length < 16) return false;
  const row = (await select<{ value: string }>(`app_config?key=eq.cron_token&select=value`))[0];
  return !!row && row.value === k;
}

type ThreadV = Thread & { call_ok_at: string | null; called_in_at: string | null; do_not_call_at: string | null };

/** The person's conversation (shared with texting), found by thread id or phone. */
async function person(userId: string, b: Record<string, unknown>): Promise<ThreadV | null> {
  if (uuid(b.threadId)) return (await select<ThreadV>(`sms_threads?id=${eq(String(b.threadId))}&user_id=${eq(userId)}&select=*`))[0] ?? null;
  const phone = e164(String(b.phone ?? ""));
  if (!phone) return null;
  return (await upsertThread(userId, phone, one(b.name), uuid(b.contactId), uuid(b.dealId))) as ThreadV;
}
async function doNotCall(t: ThreadV): Promise<boolean> {
  if (t.do_not_call_at) return true;
  if (!t.contact_id) return false;
  const c = (await select<{ do_not_contact: boolean }>(`buyer_contacts?id=${eq(t.contact_id)}&select=do_not_contact`))[0];
  return !!c?.do_not_contact;
}

type ConsentRow = { created_at: string; how: ConsentHow; words: string; business: string; recording_url: string | null; call_id: string | null; revoked_at: string | null };
async function consents(t: ThreadV): Promise<ConsentRecord[]> {
  const rows = await select<ConsentRow>(`call_consents?thread_id=${eq(t.id)}&select=created_at,how,words,business,recording_url,call_id,revoked_at`).catch(() => []);
  return rows.map((r) => ({ at: r.created_at, how: r.how, words: r.words, business: r.business, recordingUrl: r.recording_url, callId: r.call_id, revokedAt: r.revoked_at }));
}
async function business(userId: string): Promise<string> {
  const p = (await select<{ sender_name: string | null; full_name: string | null }>(`profiles?id=${eq(userId)}&select=sender_name,full_name`).catch(() => []))[0];
  return callingBusiness(p?.sender_name, p?.full_name);
}
const revokeConsents = (threadId: string) => update("call_consents", `thread_id=${eq(threadId)}&revoked_at=is.null`, { revoked_at: new Date().toISOString() });

const NOT_READY = "Calling through your AcqDesk number isn't switched on yet. Call from your phone for now.";
const live = (c: CallRow) => ["ringing_you", "ringing_them", "in_progress", "assistant"].includes(c.status);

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
    if (action === "health") {
      const out: Record<string, unknown> = { apiKey: telnyxReady(), app: !!(await connectionId()) };
      if (await cronOk(req)) Object.assign(out, await voiceHealth());
      return json(out);
    }
    if (action === "setup") {
      if (!(await cronOk(req))) return json({ error: "Not allowed." }, 403);
      if (!telnyxReady()) return json({ error: "TELNYX_API_KEY isn't set." }, 503);
      const token = (await select<{ value: string }>(`app_config?key=eq.telnyx_webhook_token&select=value`))[0]?.value;
      if (!token) return json({ error: "app_config.telnyx_webhook_token is missing." }, 503);
      return json(await setupVoice(`${env("SUPABASE_URL")}/functions/v1/telnyx-voice?k=${token}`));
    }

    const who = await deskIdFrom(req);
    if (!who) return json({ error: "Sign in again to make calls." }, 401);
    // calls ring the owner's own phone from the owner's number, so teammates read calls but don't place them
    if (who.deskId !== who.userId) {
      if (action === "status") return json({ ready: false, teammate: true, note: "Calls ring the account owner's phone, so the owner places them." });
      return json({ error: "Calls ring the account owner's phone, so only the owner can place them." }, 403);
    }
    const userId = who.userId;

    if (action === "status") {
      let l = await voiceLine(userId);
      const app = await connectionId();
      if (l && l.provider === "telnyx" && !l.voice_ready && app && telnyxReady()) {
        // a number bought before calling was switched on: put it on the voice app now
        const on = await attachNumber(l.from_number).catch(() => null);
        l.voice_ready = on === true;
        // Telnyx answered and we don't have it: once the order has had its time, take it off so "Get my number" comes back
        if (on === false) {
          const row = (await select<{ provider_number_id: string | null; created_at: string }>(`sms_lines?user_id=${eq(userId)}&select=provider_number_id,created_at`))[0];
          if (row && numberStale(row.created_at, !!row.provider_number_id)) {
            await remove("sms_lines", `user_id=${eq(userId)}&from_number=${eq(l.from_number)}&voice_ready=is.false`);
            l = null;
          }
        }
      }
      const ready = !!(l && l.provider === "telnyx" && l.voice_ready && app && telnyxReady());
      const mine = l ? await userPhone(l) : null;
      const current = (await select<CallRow>(`calls?user_id=${eq(userId)}&status=in.(ringing_you,ringing_them,in_progress,assistant)&created_at=gt.${new Date(Date.now() - 2 * 3600_000).toISOString()}&select=id,kind,status,phone,name,deal_id&order=created_at.desc&limit=1`))[0] ?? null;
      return json({
        ready,
        note: ready ? null : !l ? "Get your AcqDesk number first." : app && telnyxReady() ? "Your number is being switched on. This can take a few minutes. Call from your phone for now." : NOT_READY,
        line: l ? { from_number: l.from_number, ring_me: l.ring_me, ai_answer: l.ai_answer, my_phone: mine } : null,
        live: current,
      });
    }

    if (action === "settings") {
      const l = await voiceLine(userId);
      if (!l) return json({ error: "Get your AcqDesk number in Messages first." }, 400);
      const patch: Record<string, unknown> = {};
      if (typeof b.ringMe === "boolean") patch.ring_me = b.ringMe;
      if (typeof b.aiAnswer === "boolean") patch.ai_answer = b.aiAnswer;
      if (b.myPhone !== undefined) {
        const p = b.myPhone ? e164(String(b.myPhone)) : null;
        if (b.myPhone && !p) return json({ error: "That phone number doesn't look right." }, 400);
        if (p && p === l.from_number) return json({ error: "Use your own cell phone, not your AcqDesk number." }, 400);
        patch.forward_to = p;
      }
      if (Object.keys(patch).length) await update("sms_lines", `user_id=${eq(userId)}`, patch);
      return json({ ok: true });
    }

    if (action === "call" || action === "assistant_call") {
      if (!(await hasAccess(userId))) return json({ error: NO_ACCESS }, 402);
      const l = await voiceLine(userId);
      if (!l || l.provider !== "telnyx" || !l.voice_ready || !(await connectionId())) return json({ error: NOT_READY, notReady: true }, 409);
      const t = await person(userId, b);
      if (!t) return json({ error: "That phone number doesn't look right." }, 400);
      if (t.phone === l.from_number) return json({ error: "That's your own AcqDesk number." }, 400);
      const dnc = await doNotCall(t);
      const dealId = uuid(b.dealId) ?? t.deal_id ?? null;
      const name = one(b.name) ?? t.name;
      const busy = (await select<{ id: string }>(`calls?user_id=${eq(userId)}&status=in.(ringing_you,ringing_them,in_progress)&created_at=gt.${new Date(Date.now() - 3600_000).toISOString()}&select=id&limit=1`))[0];
      if (busy && action === "call") return json({ error: "You're already on a call. Hang up first.", callId: busy.id }, 409);

      if (action === "call") {
        const why = userCallBlock({ doNotCall: dnc });
        if (why && !b.override) return json({ error: why, canOverride: true, threadId: t.id }, 400);
        const mine = await userPhone(l);
        if (!mine) return json({ error: "Add your cell phone number in Settings → Calls so AcqDesk can ring you first.", needsPhone: true }, 400);
        if (!(await useQuota(userId, "calls_out"))) return json({ error: "You've hit today's call limit. It resets at midnight." }, 429);
        const callId = await startBridge(l, mine, t.phone, name, dealId, t.id);
        return json({ ok: true, callId, threadId: t.id, note: `Calling your phone now. Answer and press 1 to connect to ${name ?? "them"}.` });
      }

      const purpose: CallPurpose = b.purpose === "schedule" ? "schedule" : b.purpose === "intake" ? "intake" : "followup";
      const biz = await business(userId);
      if (!biz) return json({ error: "Add your name or business name in Settings first. The assistant only calls for a business the person agreed to.", needsSender: true }, 400);
      const why = assistantCallBlock(t.phone, { doNotCall: dnc, consents: await consents(t), business: biz });
      if (why) return json({ error: why, needsConsent: !dnc && !why.startsWith("It's outside"), business: biz, threadId: t.id }, 400);
      if (!(await useQuota(userId, "ai_calls"))) return json({ error: "Your assistant has made today's limit of calls. It resets at midnight." }, 429);
      const callId = await startAssistantCall(l, t.phone, name, dealId, t.id, purpose);
      return json({ ok: true, callId, threadId: t.id, note: `Your assistant is calling ${name ?? "them"}. The summary lands on the deal when it's done.` });
    }

    if (action === "hangup") {
      const c = uuid(b.callId) ? await getCall(String(b.callId)) : null;
      if (!c || c.user_id !== userId) return json({ error: "Call not found." }, 404);
      if (live(c)) {
        for (const leg of [c.party_leg, c.user_leg]) if (leg) await hangup(leg).catch(() => false);
        if (!c.user_leg && !c.party_leg) await update("calls", `id=${eq(c.id)}`, { status: "canceled", ended_at: new Date().toISOString() });
      }
      return json({ ok: true });
    }

    if (action === "recording") {
      const c = uuid(b.callId) ? await getCall(String(b.callId)) : null;
      if (!c || c.user_id !== userId) return json({ error: "Call not found." }, 404);
      let id = c.recording_id;
      if (!id && c.session_id) {
        // older event shapes don't carry the recording id: look it up by the call session
        const key = env("TELNYX_API_KEY");
        const r = await fetch(`https://api.telnyx.com/v2/recordings?filter[call_session_id]=${encodeURIComponent(c.session_id)}`, { headers: { Authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(10000) }).catch(() => null);
        id = r?.ok ? ((await r.json()) as { data?: { id: string }[] }).data?.[0]?.id ?? null : null;
        if (id) await update("calls", `id=${eq(c.id)}`, { recording_id: id });
      }
      if (!id) return json({ error: "No recording for this call." }, 404);
      const url = await recordingUrl(id);
      return url ? json({ url }) : json({ error: "The recording isn't ready yet." }, 404);
    }

    if (action === "call_ok" || action === "dnc") {
      const t = await person(userId, b);
      if (!t) return json({ error: "Conversation not found." }, 404);
      const on = b.on !== false;
      if (action === "dnc") {
        await update("sms_threads", `id=${eq(t.id)}`, { do_not_call_at: on ? new Date().toISOString() : null });
        if (on) await revokeConsents(t.id);
        return json({ ok: true, threadId: t.id });
      }
      if (!on) {
        await revokeConsents(t.id);
        await update("sms_threads", `id=${eq(t.id)}`, { call_ok_at: null });
        return json({ ok: true, threadId: t.id });
      }
      // a consent record: when (now), how, their exact words, the business named, and the recording for a call
      const how = String(b.how ?? "") as ConsentHow;
      const rec = { how, words: one(b.words, 1000) ?? "", business: one(b.business, 120) ?? (await business(userId)), recordingUrl: one(b.recordingUrl, 500), callId: uuid(b.callId) };
      const problem = consentProblem(rec);
      if (problem) return json({ error: problem, needsConsent: true }, 400);
      if (rec.callId) {
        const c = await getCall(rec.callId);
        if (!c || c.user_id !== userId) return json({ error: "Call not found." }, 404);
      }
      await insert("call_consents", { user_id: userId, thread_id: t.id, phone: t.phone, how, words: rec.words, business: rec.business, recording_url: rec.recordingUrl, call_id: rec.callId, recorded_by: userId });
      await update("sms_threads", `id=${eq(t.id)}`, { call_ok_at: new Date().toISOString() });
      return json({ ok: true, threadId: t.id });
    }

    return json({ error: "Unknown action." }, 400);
  } catch (e) {
    console.error("voice failed", action, e instanceof Error ? e.message : String(e));
    if (e instanceof TelnyxError) return json({ error: e.code === "10010" || e.status === 403 ? "Telnyx refused the call (account level). Calling needs the Telnyx account verified." : "The call couldn't be placed. Try again in a minute." }, 502);
    return json({ error: "Calls hit a snag. Try again." }, 500);
  }
}
