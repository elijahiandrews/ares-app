// Sending texts: who may be texted, the per-user line, and the worker that hands approved texts to the carrier.
// Message life: draft -> queued (user approved) -> sending (claimed by one worker) -> sent -> delivered | failed.
import { sendProblem } from "../../../packages/engine/src/sms";
import { env, eq, insert, select, update, useQuota } from "./db";
import { DialpadError, sendSms } from "./dialpad";
import { TelnyxError, sendTelnyx } from "./telnyx";

export type Thread = { id: string; user_id: string; phone: string; name: string | null; contact_id: string | null; deal_id: string | null; opted_out: boolean; text_ok_at: string | null };
export type Line = { user_id: string; provider: "telnyx" | "dialpad"; from_number: string };
type Msg = { id: string; user_id: string; thread_id: string; campaign_id: string | null; body: string; attempts: number };

const MAX_ATTEMPTS = 4;
const STUCK_MS = 5 * 60_000;

export async function line(userId: string): Promise<Line | null> {
  return (await select<Line>(`sms_lines?user_id=${eq(userId)}&select=user_id,provider,from_number`))[0] ?? null;
}

/** Send through whichever provider the user's line is on. Returns the provider's message id. */
async function sendVia(l: Line, to: string, text: string, msgId: string): Promise<string | null> {
  if (l.provider === "telnyx") return (await sendTelnyx(l.from_number, to, text, msgId)).id;
  const acct = (await select<{ api_key: string; from_number: string }>(`dialpad_accounts?user_id=${eq(l.user_id)}&select=api_key,from_number`))[0];
  if (!acct) throw new DialpadError(401, "Dialpad isn't connected.");
  const r = await sendSms(acct.api_key, acct.from_number, to, text);
  return r.id != null ? String(r.id) : null;
}

export async function upsertThread(userId: string, phone: string, name: string | null, contactId: string | null, dealId: string | null, textOk = false): Promise<Thread> {
  const existing = (await select<Thread>(`sms_threads?user_id=${eq(userId)}&phone=${eq(phone)}&select=*`))[0];
  if (existing) {
    const patch: Record<string, unknown> = {};
    if (name && !existing.name) patch.name = name;
    if (contactId && !existing.contact_id) patch.contact_id = contactId;
    if (dealId && existing.deal_id !== dealId) patch.deal_id = dealId;
    if (textOk && !existing.text_ok_at) patch.text_ok_at = new Date().toISOString();
    if (Object.keys(patch).length) await update("sms_threads", `id=${eq(existing.id)}`, patch);
    return { ...existing, ...patch } as Thread;
  }
  const row = { user_id: userId, phone, name, contact_id: contactId, deal_id: dealId, text_ok_at: textOk ? new Date().toISOString() : null };
  try {
    return (await insert<Thread>("sms_threads", row))[0];
  } catch {
    // someone else created it a moment ago (an inbound text, another tab)
    return (await select<Thread>(`sms_threads?user_id=${eq(userId)}&phone=${eq(phone)}&select=*`))[0];
  }
}

/**
 * May we text this thread? Yes if they're an opted-in buyer, the user marked them Text OK (they agreed to texts),
 * or they texted the user first. Never after STOP or "do not contact".
 */
export async function allowed(t: Thread): Promise<string | null> {
  if (t.opted_out) return "They replied STOP. You can't text this number unless they text START.";
  if (t.contact_id) {
    const c = (await select<{ opted_in: boolean; do_not_contact: boolean }>(`buyer_contacts?id=${eq(t.contact_id)}&select=opted_in,do_not_contact`))[0];
    if (c?.do_not_contact) return "This contact is marked do not contact.";
    if (c?.opted_in) return null;
  }
  if (t.text_ok_at) return null;
  const inbound = await select<{ id: string }>(`sms_messages?thread_id=${eq(t.id)}&direction=eq.in&select=id&limit=1`);
  return inbound.length ? null : "They haven't agreed to texts yet. Confirm they agreed (Text OK), or wait for them to text you first.";
}

/** Has anything gone out in this thread before? (The first text carries the opt-out line.) */
export async function firstOut(threadId: string): Promise<boolean> {
  return !(await select<{ id: string }>(`sms_messages?thread_id=${eq(threadId)}&direction=eq.out&status=in.(queued,sending,sent,delivered)&select=id&limit=1`)).length;
}

/** 6:00 AM Detroit time tomorrow, as an ISO timestamp (when texts held by the daily cap go back in line). */
export function nextMorning(now = new Date()): string {
  const local = new Date(now.toLocaleString("en-US", { timeZone: "America/Detroit" }));
  const offsetMs = now.getTime() - local.getTime(); // Detroit's offset from UTC right now
  const t = new Date(local);
  t.setDate(t.getDate() + 1);
  t.setHours(6, 0, 0, 0);
  return new Date(t.getTime() + offsetMs).toISOString();
}

async function patchWhere(filter: string, patch: Record<string, unknown>): Promise<unknown[]> {
  const r = await fetch(`${env("SUPABASE_URL")}/rest/v1/sms_messages?${filter}`, {
    method: "PATCH",
    headers: { apikey: env("SUPABASE_SERVICE_ROLE_KEY"), Authorization: `Bearer ${env("SUPABASE_SERVICE_ROLE_KEY")}`, "Content-Type": "application/json", Prefer: "return=representation" },
    body: JSON.stringify(patch),
    signal: AbortSignal.timeout(8000),
  }).catch(() => null);
  if (!r || !r.ok) return [];
  return (await r.json().catch(() => [])) as unknown[];
}

/** Texts stuck in 'sending' (the worker died mid-send). Telnyx de-duplicates by message id, so those go back in line; Dialpad ones are flagged. */
async function unstick() {
  const before = new Date(Date.now() - STUCK_MS).toISOString();
  const stuck = await select<{ id: string; user_id: string; attempts: number }>(`sms_messages?status=eq.sending&sent_at=lt.${before}&dialpad_id=is.null&select=id,user_id,attempts&limit=100`);
  const lines = new Map<string, Line | null>();
  for (const m of stuck) {
    if (!lines.has(m.user_id)) lines.set(m.user_id, await line(m.user_id));
    const telnyx = lines.get(m.user_id)?.provider === "telnyx";
    if (telnyx && m.attempts < MAX_ATTEMPTS) await patchWhere(`id=${eq(m.id)}&status=eq.sending`, { status: "queued" });
    else await patchWhere(`id=${eq(m.id)}&status=eq.sending`, { status: "failed", error: "Sending didn't confirm. Check with them before you resend." });
  }
}

/** Send queued (user-approved) texts, oldest first. ~1 per second per run to stay inside carrier limits. */
export async function work(onlyUser: string | null, limit = 50): Promise<{ sent: number; failed: number; retrying: number }> {
  await unstick().catch((e) => console.error("unstick failed", String(e)));
  const filter = onlyUser ? `&user_id=${eq(onlyUser)}` : "";
  // texts held by the daily cap (hold_until) wait until their hold ends, so they never block everyone else's queue
  const now = new Date().toISOString();
  const queued = await select<Msg>(`sms_messages?status=eq.queued&direction=eq.out${filter}&or=(hold_until.is.null,hold_until.lt.${now})&select=id,user_id,thread_id,campaign_id,body,attempts&order=created_at.asc&limit=${limit}`);
  const capped = new Set<string>();
  const lines = new Map<string, Line | null>();
  const broken = new Map<string, string>(); // user -> why their line can't send this run
  const campaigns = new Set<string>();
  let sent = 0, failed = 0, retrying = 0;
  const started = Date.now();
  for (const m of queued) {
    if (Date.now() - started > 100_000) break; // inside the function time limit; the next run picks up the rest
    if (broken.has(m.user_id)) continue; // leave them queued: they send once the line is fixed
    // claim it so two runs never send the same text
    const claimed = await patchWhere(`id=${eq(m.id)}&status=eq.queued`, { status: "sending", sent_at: new Date().toISOString(), attempts: (m.attempts ?? 0) + 1 });
    if (!claimed.length) continue;
    if (m.campaign_id) campaigns.add(m.campaign_id);

    if (!lines.has(m.user_id)) lines.set(m.user_id, await line(m.user_id));
    const l = lines.get(m.user_id);
    const t = (await select<Thread>(`sms_threads?id=${eq(m.thread_id)}&select=*`))[0];
    const why = !l ? "Texting isn't set up. Get your number in Messages." : !t ? "Conversation not found." : await allowed(t);
    if (why || !l || !t) {
      await update("sms_messages", `id=${eq(m.id)}`, { status: "failed", error: why ?? "Can't send." });
      failed++;
      continue;
    }
    // daily send cap per account (use_quota "texts_out"): over it, the text goes back in line until 6am Detroit tomorrow
    if (capped.has(m.user_id) || !(await useQuota(m.user_id, "texts_out").catch(() => false))) {
      capped.add(m.user_id);
      await update("sms_messages", `id=${eq(m.id)}`, { status: "queued", sent_at: null, attempts: m.attempts ?? 0, hold_until: nextMorning(), error: "Daily text limit reached. It goes out tomorrow morning." });
      retrying++;
      continue;
    }
    try {
      const pid = await sendVia(l, t.phone, m.body, m.id);
      await update("sms_messages", `id=${eq(m.id)}`, { status: "sent", dialpad_id: pid, error: null, error_code: null, hold_until: null });
      await update("sms_threads", `id=${eq(t.id)}`, { last_at: new Date().toISOString(), last_preview: m.body.slice(0, 140) });
      sent++;
    } catch (e) {
      const status = e instanceof TelnyxError || e instanceof DialpadError ? e.status : 0;
      const code = e instanceof TelnyxError ? e.code : null;
      const p = sendProblem(status, e instanceof Error ? e.message : "", code);
      console.warn("send failed", l.provider, status, code ?? "", (e instanceof Error ? e.message : String(e)).slice(0, 200));
      // a timeout may have gone through: Telnyx de-duplicates by message id, Dialpad doesn't, so Dialpad isn't retried blind
      const canRetry = p.retry && (m.attempts ?? 0) + 1 < MAX_ATTEMPTS && !(l.provider === "dialpad" && status === 0);
      if (canRetry) {
        await update("sms_messages", `id=${eq(m.id)}`, { status: "queued", error: p.message });
        retrying++;
      } else {
        await update("sms_messages", `id=${eq(m.id)}`, { status: "failed", error: !p.retry ? p.message : status === 0 ? "Sending didn't confirm. Check with them before you resend." : "The texting service kept failing. Tap Retry to try again.", error_code: code });
        if (p.optedOut) await update("sms_threads", `id=${eq(t.id)}`, { opted_out: true });
        // the user's line itself can't send (10DLC, account): don't hit the carrier again for them this run
        if (p.lineProblem) broken.set(m.user_id, p.message);
        failed++;
      }
    }
    await new Promise((r) => setTimeout(r, 700));
  }
  for (const id of campaigns) await recount(id);
  return { sent, failed, retrying };
}

export async function recount(campaignId: string) {
  const rows = await select<{ status: string }>(`sms_messages?campaign_id=${eq(campaignId)}&direction=eq.out&select=status`);
  const sentN = rows.filter((r) => r.status === "sent" || r.status === "delivered").length;
  const failedN = rows.filter((r) => r.status === "failed").length;
  const left = rows.filter((r) => r.status === "queued" || r.status === "sending").length;
  await update("sms_campaigns", `id=${eq(campaignId)}`, { sent: sentN, failed: failedN, ...(left === 0 ? { status: "done" } : {}) });
}

/** Queue one approved text. */
export async function queueText(userId: string, threadId: string, body: string, opts: { campaignId?: string | null; agent?: string | null } = {}) {
  await insert("sms_messages", { user_id: userId, thread_id: threadId, campaign_id: opts.campaignId ?? null, direction: "out", body, status: "queued", agent: opts.agent ?? null }, { returning: false });
}
