// Messages: connect Dialpad, approve blasts, send approved texts, and ask Envoy for a draft.
// Signed-in users only (the gateway verifies the JWT). The send worker also runs here every minute.
import { userIdFrom } from "../_shared/auth";
import { e164, env, eq, insert, remove, select, update } from "../_shared/db";
import { DialpadError, checkKey, createWebhook, deleteSubscription, deleteWebhook, sendSms, subscribeSms } from "../_shared/dialpad";
import { draftReply, type Turn } from "../_shared/envoy";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });

type Account = { user_id: string; api_key: string; from_number: string; webhook_id: string | null; subscription_id: string | null; webhook_secret: string };
type Thread = { id: string; user_id: string; phone: string; name: string | null; contact_id: string | null; deal_id: string | null; opted_out: boolean };
type Msg = { id: string; user_id: string; thread_id: string; campaign_id: string | null; body: string; direction: "in" | "out"; status: string };

const STOP_LINE = "Reply STOP to opt out.";
const site = () => env("SITE_URL") || "https://acqdesk.app";

function randomSecret() {
  const b = new Uint8Array(24);
  crypto.getRandomValues(b);
  return Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
}

async function account(userId: string): Promise<Account | null> {
  return (await select<Account>(`dialpad_accounts?user_id=${eq(userId)}&select=*`))[0] ?? null;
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

/** Send queued (user-approved) texts. Up to `limit` per run, oldest first, ~1 per second to respect Dialpad's limits. */
async function work(onlyUser: string | null, limit = 50): Promise<{ sent: number; failed: number }> {
  const filter = onlyUser ? `&user_id=${eq(onlyUser)}` : "";
  const queued = await select<Msg>(`sms_messages?status=eq.queued&direction=eq.out${filter}&select=id,user_id,thread_id,campaign_id,body,direction,status&order=created_at.asc&limit=${limit}`);
  const accounts = new Map<string, Account | null>();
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
    if (m.campaign_id) campaigns.add(m.campaign_id);

    if (!accounts.has(m.user_id)) accounts.set(m.user_id, await account(m.user_id));
    const acct = accounts.get(m.user_id);
    const t = (await select<Thread>(`sms_threads?id=${eq(m.thread_id)}&select=*`))[0];
    const why = !acct ? "Dialpad isn't connected." : !t ? "Conversation not found." : await allowed(t);
    if (why || !acct || !t) {
      await update("sms_messages", `id=${eq(m.id)}`, { status: "failed", error: why ?? "Can't send." });
      failed++;
      continue;
    }
    try {
      const r = await sendSms(acct.api_key, acct.from_number, t.phone, m.body);
      await update("sms_messages", `id=${eq(m.id)}`, { dialpad_id: r.id != null ? String(r.id) : null });
      await update("sms_threads", `id=${eq(t.id)}`, { last_at: new Date().toISOString(), last_preview: m.body.slice(0, 140) });
      sent++;
    } catch (e) {
      const msg = e instanceof DialpadError ? `Dialpad: ${e.message}` : "Couldn't reach Dialpad.";
      await update("sms_messages", `id=${eq(m.id)}`, { status: "failed", error: msg });
      failed++;
      if (e instanceof DialpadError && (e.status === 401 || e.status === 403)) accounts.set(m.user_id, null);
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

    const userId = userIdFrom(req);
    if (!userId) return json({ error: "Sign in again to use Messages." }, 401);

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
      return json({ ok: true, fromNumber: from, replies: !!sub });
    }

    if (action === "disconnect") {
      const old = await account(userId);
      if (old) {
        if (old.subscription_id) await deleteSubscription(old.api_key, old.subscription_id).catch(() => null);
        if (old.webhook_id) await deleteWebhook(old.api_key, old.webhook_id).catch(() => null);
        await remove("dialpad_accounts", `user_id=${eq(userId)}`);
      }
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
      if (!(await account(userId))) return json({ error: "Connect Dialpad first, in Messages." }, 400);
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
      if (!(await account(userId))) return json({ error: "Connect Dialpad first." }, 400);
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

export async function makeDraft(t: Thread): Promise<{ draft: string; ai: boolean }> {
  const history = (await select<Turn & { status: string }>(`sms_messages?thread_id=${eq(t.id)}&status=neq.draft&status=neq.cancelled&select=direction,body,status&order=created_at.desc&limit=12`)).reverse();
  const deal = t.deal_id
    ? (await select<{ address: string; zip: string | null; assignment_price: number | null; buyer_price: number | null; arv_low: number | null; arv_high: number | null; rehab: number | null; share_id: string | null }>(`deals?id=${eq(t.deal_id)}&select=address,zip,assignment_price,buyer_price,arv_low,arv_high,rehab,share_id`))[0]
    : null;
  const facts = deal ? { address: deal.address, zip: deal.zip, price: deal.assignment_price ?? deal.buyer_price, arv_low: deal.arv_low, arv_high: deal.arv_high, rehab: deal.rehab, share_link: deal.share_id ? `${site()}/?d=${deal.share_id}` : null } : null;
  const r = await draftReply(history, facts, t.name);
  await remove("sms_messages", `thread_id=${eq(t.id)}&status=eq.draft`).catch(() => null);
  await insert("sms_messages", { user_id: t.user_id, thread_id: t.id, direction: "out", body: r.text, status: "draft", agent: "envoy" }, { returning: false });
  return { draft: r.text, ai: r.ai };
}
