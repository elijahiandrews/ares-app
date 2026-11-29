// Messages: give the user an Acq. Desk AI texting number (Telnyx) or connect their Dialpad, approve blasts,
// send approved texts, and ask Envoy for a draft.
// Signed-in users only (the gateway verifies the JWT). The send worker also runs here every minute.
import { userIdFrom } from "../_shared/auth";
import { e164, env, eq, hasAccess, insert, NO_ACCESS, remove, select, update, useQuota } from "../_shared/db";
import { DialpadError, checkKey, createWebhook, deleteSubscription, deleteWebhook, sendSms, subscribeSms } from "../_shared/dialpad";
import { makeDraft } from "../_shared/drafts";
import { TelnyxError, findNumber, messagingProfileId, numberHealth, orderNumber, ownedNumber, sendTelnyx, telnyxReady } from "../_shared/telnyx";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });

type Account = { user_id: string; api_key: string; from_number: string; webhook_id: string | null; subscription_id: string | null; webhook_secret: string };
type Thread = { id: string; user_id: string; phone: string; name: string | null; contact_id: string | null; deal_id: string | null; opted_out: boolean };
type Line = { user_id: string; provider: "telnyx" | "dialpad"; from_number: string };
type Msg = { id: string; user_id: string; thread_id: string; campaign_id: string | null; body: string; direction: "in" | "out"; status: string };

const STOP_LINE = "Reply STOP to opt out.";

function randomSecret() {
  const b = new Uint8Array(24);
  crypto.getRandomValues(b);
  return Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
}

async function account(userId: string): Promise<Account | null> {
  return (await select<Account>(`dialpad_accounts?user_id=${eq(userId)}&select=*`))[0] ?? null;
}
async function line(userId: string): Promise<Line | null> {
  return (await select<Line>(`sms_lines?user_id=${eq(userId)}&select=user_id,provider,from_number`))[0] ?? null;
}
/** Send through whichever provider the user's line is on. Returns the provider's message id. */
async function sendVia(l: Line, to: string, text: string, msgId: string): Promise<string | null> {
  if (l.provider === "telnyx") return (await sendTelnyx(l.from_number, to, text, msgId)).id;
  const acct = await account(l.user_id);
  if (!acct) throw new DialpadError(401, "Dialpad isn't connected.");
  const r = await sendSms(acct.api_key, acct.from_number, to, text);
  return r.id != null ? String(r.id) : null;
}

async function upsertThread(userId: string, phone: string, name: string | null, contactId: string | null, dealId: string | null): Promise<Thread> {
  const existing = (await select<Thread>(`sms_threads?user_id=${eq(userId)}&phone=${eq(phone)}&select=*`))[0];
  if (existing) {
    const patch: Record<string, unknown> = {};
    if (name && !existing.name) patch.name = name;
    if (contactId && !existing.contact_id) patch.contact_id = contactId;
    if (dealId) patch.deal_id = dealId;
    if (Object.keys(patch).length) await update("sms_threads", `id=${eq(existing.id)}`, patch);
    return { ...existing, ...patch } as Thread;
  }
  return (await insert<Thread>("sms_threads", { user_id: userId, phone, name, contact_id: contactId, deal_id: dealId }))[0];
}

/** May we text this thread? Only if they opted in (buyer list) or they texted us first. Never after STOP. */
async function allowed(t: Thread): Promise<string | null> {
  if (t.opted_out) return "They replied STOP.";
  if (t.contact_id) {
    const c = (await select<{ opted_in: boolean; do_not_contact: boolean }>(`buyer_contacts?id=${eq(t.contact_id)}&select=opted_in,do_not_contact`))[0];
    if (c?.do_not_contact) return "Marked do not contact.";
    if (c?.opted_in) return null;
  }
  const inbound = await select<{ id: string }>(`sms_messages?thread_id=${eq(t.id)}&direction=eq.in&select=id&limit=1`);
  return inbound.length ? null : "Not opted in to texts yet. Mark them as opted in on Buyers first.";
}

/** 6:00 AM Detroit time tomorrow, as an ISO timestamp (when capped texts go back in line). */
function nextMorning(now = new Date()): string {
  const local = new Date(now.toLocaleString("en-US", { timeZone: "America/Detroit" }));
  const offsetMs = now.getTime() - local.getTime(); // Detroit's offset from UTC right now
  const t = new Date(local);
  t.setDate(t.getDate() + 1);
  t.setHours(6, 0, 0, 0);
  return new Date(t.getTime() + offsetMs).toISOString();
}

/** Send queued (user-approved) texts. Up to `limit` per run, oldest first, ~1 per second to respect Dialpad's limits. */
async function work(onlyUser: string | null, limit = 50): Promise<{ sent: number; failed: number }> {
  const filter = onlyUser ? `&user_id=${eq(onlyUser)}` : "";
  // texts held by the daily cap wait until their hold ends, so they never block everyone else's queue
  const now = new Date().toISOString();
  const queued = await select<Msg>(`sms_messages?status=eq.queued&direction=eq.out${filter}&or=(hold_until.is.null,hold_until.lt.${now})&select=id,user_id,thread_id,campaign_id,body,direction,status&order=created_at.asc&limit=${limit}`);
  const capped = new Set<string>();
  const lines = new Map<string, Line | null>();
  const campaigns = new Set<string>();
  let sent = 0, failed = 0;
  const started = Date.now();
  for (const m of queued) {
    if (Date.now() - started > 100_000) break; // stay inside the function time limit; the next run picks up the rest
    // claim it so two runs never send the same text
    const claimed = await fetch(`${env("SUPABASE_URL")}/rest/v1/sms_messages?id=${eq(m.id)}&status=eq.queued`, {
      method: "PATCH",
      headers: { apikey: env("SUPABASE_SERVICE_ROLE_KEY"), Authorization: `Bearer ${env("SUPABASE_SERVICE_ROLE_KEY")}`, "Content-Type": "application/json", Prefer: "return=representation" },
      body: JSON.stringify({ status: "sent", sent_at: new Date().toISOString() }),
    }).then((r) => (r.ok ? r.json() : [])).catch(() => []);
    if (!Array.isArray(claimed) || !claimed.length) continue;
    // daily send cap per account: over it, the text goes back in line until 6am Detroit tomorrow
    if (capped.has(m.user_id) || !(await useQuota(m.user_id, "texts_out").catch(() => false))) {
      capped.add(m.user_id);
      await update("sms_messages", `id=${eq(m.id)}`, { status: "queued", sent_at: null, hold_until: nextMorning(), error: "Daily text limit reached. It goes out tomorrow morning." });
      continue;
    }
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
    try {
      const pid = await sendVia(l, t.phone, m.body, m.id);
      await update("sms_messages", `id=${eq(m.id)}`, { dialpad_id: pid, hold_until: null, error: null });
      await update("sms_threads", `id=${eq(t.id)}`, { last_at: new Date().toISOString(), last_preview: m.body.slice(0, 140) });
      sent++;
    } catch (e) {
      const msg = e instanceof DialpadError ? `Dialpad: ${e.message}` : e instanceof TelnyxError ? `Carrier: ${e.message}` : "Couldn't reach the texting service.";
      await update("sms_messages", `id=${eq(m.id)}`, { status: "failed", error: msg });
      failed++;
      if ((e instanceof DialpadError || e instanceof TelnyxError) && (e.status === 401 || e.status === 403)) lines.set(m.user_id, null);
    }
    await new Promise((r) => setTimeout(r, 700));
  }
  for (const id of campaigns) await recount(id);
  return { sent, failed };
}

async function recount(campaignId: string) {
  const rows = await select<{ status: string }>(`sms_messages?campaign_id=${eq(campaignId)}&direction=eq.out&select=status`);
  const sentN = rows.filter((r) => r.status === "sent" || r.status === "delivered").length;
  const failedN = rows.filter((r) => r.status === "failed").length;
  const left = rows.filter((r) => r.status === "queued").length;
  await update("sms_campaigns", `id=${eq(campaignId)}`, { sent: sentN, failed: failedN, ...(left === 0 ? { status: "done" } : {}) });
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
    // the every-minute worker (scheduled job) and any signed-in nudge
    if (action === "work") return json(await work(null));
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
      const out: Record<string, unknown> = { apiKey: telnyxReady(), publicKey: !!env("TELNYX_PUBLIC_KEY"), profile, carrier };
      const phone = e164(String(b.phone ?? ""));
      if (phone && telnyxReady()) out.number = await numberHealth(phone).catch((e) => ({ error: e instanceof TelnyxError ? `${e.status} ${e.message}` : "unreachable" }));
      return json(out);
    }

    const userId = userIdFrom(req);
    if (!userId) return json({ error: "Sign in again to use Messages." }, 401);

    // The user tapped "Get my number": Acq. Desk AI buys a local number for them (about $1/month).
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

    // Use a number already bought in Acq. Desk AI's Telnyx account (set up by hand in the Telnyx portal).
    if (action === "claim_number") {
      if (!(await hasAccess(userId))) return json({ error: NO_ACCESS }, 402);
      const phone = e164(String(b.phone ?? ""));
      if (!phone) return json({ error: "That phone number doesn't look right." }, 400);
      if (!telnyxReady()) return json({ error: "Texting numbers aren't switched on yet." }, 503);
      const taken = await select<{ user_id: string }>(`sms_lines?from_number=${eq(phone)}&select=user_id`);
      if (taken.length && taken[0].user_id !== userId) return json({ error: "That number is already in use." }, 409);
      const n = await ownedNumber(phone);
      if (!n) return json({ error: "That number isn't in Acq. Desk AI's Telnyx account." }, 404);
      await remove("sms_lines", `user_id=${eq(userId)}`);
      await insert("sms_lines", { user_id: userId, provider: "telnyx", from_number: phone, provider_number_id: n.id }, { returning: false });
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

    // One text, approved by the user tapping Send.
    if (action === "send") {
      const body = String(b.body ?? "").trim();
      if (!body) return json({ error: "Write a message first." }, 400);
      let thread: Thread | undefined;
      if (b.threadId) thread = (await select<Thread>(`sms_threads?id=${eq(String(b.threadId))}&user_id=${eq(userId)}&select=*`))[0];
      else {
        const phone = e164(String(b.phone ?? ""));
        if (!phone) return json({ error: "That phone number doesn't look right." }, 400);
        thread = await upsertThread(userId, phone, (b.name as string) ?? null, (b.contactId as string) ?? null, (b.dealId as string) ?? null);
      }
      if (!thread) return json({ error: "Conversation not found." }, 404);
      const why = await allowed(thread);
      if (why) return json({ error: why }, 400);
      if (!(await line(userId))) return json({ error: "Get your texting number first, in Messages." }, 400);
      // drop Envoy's pending draft in this thread: the user just sent their own version
      await remove("sms_messages", `thread_id=${eq(thread.id)}&status=eq.draft`).catch(() => null);
      await insert("sms_messages", { user_id: userId, thread_id: thread.id, direction: "out", body, status: "queued", agent: b.fromDraft ? "envoy" : null }, { returning: false });
      const r = await work(userId, 5);
      return json({ ok: r.failed === 0, threadId: thread.id, ...r });
    }

    // Approve a blast: queue it to every opted-in buyer picked. Sending runs in the background.
    if (action === "approve") {
      const campaign = (await select<{ id: string; body: string; deal_id: string | null; status: string }>(`sms_campaigns?id=${eq(String(b.campaignId ?? ""))}&user_id=${eq(userId)}&select=id,body,deal_id,status`))[0];
      if (!campaign) return json({ error: "Blast not found." }, 404);
      if (campaign.status !== "draft") return json({ error: "This blast was already sent." }, 400);
      if (!(await line(userId))) return json({ error: "Get your texting number first, in Messages." }, 400);
      const ids = (Array.isArray(b.contactIds) ? b.contactIds : []).map(String).filter((x) => /^[0-9a-f-]{36}$/.test(x)).slice(0, 2000);
      if (!ids.length) return json({ error: "Pick who gets it." }, 400);
      const contacts = await select<{ id: string; name: string; phone: string | null; opted_in: boolean; do_not_contact: boolean }>(`buyer_contacts?user_id=${eq(userId)}&id=in.(${ids.join(",")})&select=id,name,phone,opted_in,do_not_contact`);
      const text = campaign.body.includes("STOP") ? campaign.body : `${campaign.body}\n${STOP_LINE}`;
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
        await insert("sms_messages", { user_id: userId, thread_id: t.id, campaign_id: campaign.id, direction: "out", body: text, status: "queued", agent: "envoy" }, { returning: false });
        queued++;
      }
      await update("sms_campaigns", `id=${eq(campaign.id)}`, { status: queued ? "sending" : "done", recipients: queued, approved_at: new Date().toISOString() });
      const r = queued ? await work(userId, 20) : { sent: 0, failed: 0 };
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

