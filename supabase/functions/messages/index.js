// supabase/functions/_shared/auth.ts
function userIdFrom(req) {
  const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
  const part = token.split(".")[1];
  if (!part) return null;
  try {
    const json2 = atob(part.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(part.length / 4) * 4, "="));
    const claims = JSON.parse(json2);
    return claims.role === "authenticated" && claims.sub ? claims.sub : null;
  } catch {
    return null;
  }
}

// supabase/functions/_shared/db.ts
var env = (k) => (typeof Deno !== "undefined" ? Deno.env.get(k) : void 0) ?? "";
var base = () => `${env("SUPABASE_URL")}/rest/v1`;
var headers = (extra = {}) => {
  const key = env("SUPABASE_SERVICE_ROLE_KEY");
  return { apikey: key, Authorization: `Bearer ${key}`, "Content-Type": "application/json", ...extra };
};
async function select(path) {
  const r = await fetch(`${base()}/${path}`, { headers: headers(), signal: AbortSignal.timeout(8e3) });
  if (!r.ok) throw new Error(`db select ${path.split("?")[0]}: ${r.status} ${await r.text()}`);
  return await r.json();
}
async function insert(table, rows, opts = {}) {
  const prefer = [opts.returning === false ? "return=minimal" : "return=representation"];
  if (opts.upsert) prefer.push("resolution=merge-duplicates");
  const q = opts.upsert ? `?on_conflict=${opts.upsert}` : "";
  const r = await fetch(`${base()}/${table}${q}`, { method: "POST", headers: headers({ Prefer: prefer.join(",") }), body: JSON.stringify(rows), signal: AbortSignal.timeout(8e3) });
  if (!r.ok) throw new Error(`db insert ${table}: ${r.status} ${await r.text()}`);
  return opts.returning === false ? [] : await r.json();
}
async function update(table, filter, patch) {
  const r = await fetch(`${base()}/${table}?${filter}`, { method: "PATCH", headers: headers({ Prefer: "return=minimal" }), body: JSON.stringify(patch), signal: AbortSignal.timeout(8e3) });
  if (!r.ok) throw new Error(`db update ${table}: ${r.status} ${await r.text()}`);
}
async function remove(table, filter) {
  const r = await fetch(`${base()}/${table}?${filter}`, { method: "DELETE", headers: headers({ Prefer: "return=minimal" }), signal: AbortSignal.timeout(8e3) });
  if (!r.ok) throw new Error(`db delete ${table}: ${r.status} ${await r.text()}`);
}
async function rpc(fn, args) {
  const r = await fetch(`${base()}/rpc/${fn}`, { method: "POST", headers: headers(), body: JSON.stringify(args), signal: AbortSignal.timeout(8e3) });
  if (!r.ok) throw new Error(`db rpc ${fn}: ${r.status} ${await r.text()}`);
  const text = await r.text();
  return text ? JSON.parse(text) : null;
}
var hasAccess = (userId) => rpc("has_agent_access", { uid: userId });
var useQuota = (userId, what) => rpc("use_quota", { uid: userId, what });
var NO_ACCESS = "Your agents work for subscribed accounts. Subscribe at acqdesk.app to switch them on.";
var eq = (v) => `eq.${encodeURIComponent(v)}`;
function e164(raw) {
  if (!raw) return null;
  const t = raw.trim();
  const d = t.replace(/\D/g, "");
  if (t.startsWith("+") && d.length >= 10 && d.length <= 15) return `+${d}`;
  if (d.length === 10) return `+1${d}`;
  if (d.length === 11 && d.startsWith("1")) return `+${d}`;
  return null;
}

// supabase/functions/_shared/dialpad.ts
var API = "https://dialpad.com/api/v2";
async function call(key, method, path, body) {
  const r = await fetch(`${API}${path}`, {
    method,
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json", Accept: "application/json" },
    body: body === void 0 ? void 0 : JSON.stringify(body),
    signal: AbortSignal.timeout(15e3)
  });
  const text = await r.text();
  if (!r.ok) {
    let msg = text;
    try {
      const j = JSON.parse(text);
      msg = j.error?.message ?? j.message ?? text;
    } catch {
    }
    throw new DialpadError(r.status, msg.slice(0, 300));
  }
  return text ? JSON.parse(text) : {};
}
var DialpadError = class extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
};
var checkKey = (key) => call(key, "GET", "/company");
var createWebhook = (key, hookUrl, secret) => call(key, "POST", "/webhooks", { hook_url: hookUrl, secret });
var subscribeSms = (key, webhookId) => call(key, "POST", "/subscriptions/sms", { direction: "all", enabled: true, endpoint_id: Number(webhookId), status: true });
var deleteWebhook = (key, id) => call(key, "DELETE", `/webhooks/${id}`);
var deleteSubscription = (key, id) => call(key, "DELETE", `/subscriptions/sms/${id}`);
var sendSms = (key, from, to, text) => call(key, "POST", "/sms", { from_number: from, to_numbers: [to], text });

// supabase/functions/_shared/envoy.ts
var money = (n) => n == null ? "" : `$${Math.round(n).toLocaleString("en-US")}`;
var SYSTEM = `You are Envoy, the messaging agent inside Acq. Desk AI, a deal desk for real estate wholesalers and investors.
You draft ONE text message reply for the user (the wholesaler/investor) to review and send from their own number.
Rules:
- Plain, friendly, short: under 300 characters, no emoji, no hashtags, no links unless the deal link is given.
- Write as the user, in first person. Never say you are an AI.
- Only use facts given below. Never invent prices, dates, addresses, square footage or promises.
- No pressure tactics, no guarantees of profit, no legal or financial advice.
- If they ask something you can't answer from the facts, say the user will check and get back to them.
- If they want to see the house, offer to set a walkthrough and ask what day works.
- If they make an offer or ask about price, restate the asking price if given and ask for their best number.
Return only the text of the message.`;
function fallback(last, deal) {
  const t = last.toLowerCase();
  const where = deal?.address ? ` on ${deal.address}` : "";
  if (/walk|see it|showing|tour|look at|access|lockbox/.test(t)) return `Happy to get you in${where}. What day and time works for a walkthrough?`;
  if (/price|how much|best|lowest|number|\$|offer/.test(t)) return deal?.price ? `I'm at ${money(deal.price)}${where}. What's your best number? I can move fast for a clean cash close.` : `What number works for you${where}? I'll see what I can do.`;
  if (/comp|arv|value|repairs?|rehab/.test(t)) return deal?.share_link ? `The comps, repair estimate and photos are all here: ${deal.share_link}` : `I'll send over the comps and repair estimate shortly.`;
  if (/interested|yes|send|details|info|more/.test(t)) return deal?.share_link ? `Great. Everything's here: ${deal.share_link}. Want to set a walkthrough?` : `Great, I'll send the details over. Want to set a walkthrough?`;
  if (/no|pass|not interested/.test(t)) return `No problem, thanks for the quick reply. I'll keep you posted on the next one.`;
  return `Thanks for getting back to me. What questions can I answer?`;
}
async function draftReply(history, deal, contactName, allowAi = async () => true) {
  const last = [...history].reverse().find((h) => h.direction === "in")?.body ?? "";
  const key = env("ANTHROPIC_API_KEY");
  if (!key) return { text: fallback(last, deal), ai: false };
  if (!await allowAi().catch(() => false)) return { text: fallback(last, deal), ai: false };
  const facts = [
    contactName ? `Contact: ${contactName}` : null,
    deal?.address ? `Property: ${deal.address}${deal.zip ? `, Detroit, MI ${deal.zip}` : ""}` : null,
    deal?.price ? `Asking price: ${money(deal.price)}` : null,
    deal?.arv_low ? `Fixed-up value from county sales: ${money(deal.arv_low)}-${money(deal.arv_high)}` : null,
    deal?.rehab ? `Estimated repairs: ${money(deal.rehab)}` : null,
    deal?.share_link ? `Deal link (photos, comps, contract): ${deal.share_link}` : null
  ].filter(Boolean).join("\n");
  const convo = history.slice(-12).map((h) => `${h.direction === "in" ? "THEM" : "ME"}: ${h.body}`).join("\n");
  try {
    const r = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: { "x-api-key": key, "anthropic-version": "2023-06-01", "content-type": "application/json" },
      body: JSON.stringify({
        model: env("ENVOY_MODEL") || "claude-haiku-5-5",
        max_tokens: 200,
        system: SYSTEM,
        messages: [{ role: "user", content: `Facts:
${facts || "(none)"}

Conversation so far:
${convo}

Draft my next text.` }]
      }),
      signal: AbortSignal.timeout(2e4)
    });
    if (!r.ok) throw new Error(String(r.status));
    const j = await r.json();
    const text = (j.content ?? []).filter((c) => c.type === "text").map((c) => c.text ?? "").join("").trim();
    if (!text) throw new Error("empty");
    return { text: text.slice(0, 480), ai: true };
  } catch {
    return { text: fallback(last, deal), ai: false };
  }
}

// supabase/functions/_shared/drafts.ts
var site = () => env("SITE_URL") || "https://acqdesk.app";
async function makeDraft(t) {
  const history = (await select(`sms_messages?thread_id=${eq(t.id)}&status=neq.draft&status=neq.cancelled&select=direction,body,status&order=created_at.desc&limit=12`)).reverse();
  const deal = t.deal_id ? (await select(`deals?id=${eq(t.deal_id)}&select=address,zip,assignment_price,buyer_price,arv_low,arv_high,rehab,share_id`))[0] : null;
  const facts = deal ? { address: deal.address, zip: deal.zip, price: deal.assignment_price ?? deal.buyer_price, arv_low: deal.arv_low, arv_high: deal.arv_high, rehab: deal.rehab, share_link: deal.share_id ? `${site()}/?d=${deal.share_id}` : null } : null;
  const r = await draftReply(history, facts, t.name, () => useQuota(t.user_id, "ai_drafts"));
  await remove("sms_messages", `thread_id=${eq(t.id)}&status=eq.draft`).catch(() => null);
  await insert("sms_messages", { user_id: t.user_id, thread_id: t.id, direction: "out", body: r.text, status: "draft", agent: "envoy" }, { returning: false });
  return { draft: r.text, ai: r.ai };
}

// supabase/functions/_shared/telnyx.ts
var API2 = "https://api.telnyx.com/v2";
var TelnyxError = class extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
};
async function call2(method, path, body) {
  const key = env("TELNYX_API_KEY");
  if (!key) throw new TelnyxError(0, "Texting isn't set up on the server yet.");
  const r = await fetch(`${API2}${path}`, {
    method,
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json", Accept: "application/json" },
    body: body === void 0 ? void 0 : JSON.stringify(body),
    signal: AbortSignal.timeout(15e3)
  });
  const text = await r.text();
  if (!r.ok) {
    let msg = text;
    try {
      const j = JSON.parse(text);
      msg = j.errors?.map((e) => e.detail || e.title).filter(Boolean).join("; ") || text;
    } catch {
    }
    throw new TelnyxError(r.status, msg.slice(0, 300));
  }
  return text ? JSON.parse(text) : {};
}
var telnyxReady = () => !!env("TELNYX_API_KEY");
var profileId = null;
async function messagingProfileId() {
  if (env("TELNYX_MESSAGING_PROFILE_ID")) return env("TELNYX_MESSAGING_PROFILE_ID");
  if (profileId) return profileId;
  const r = await call2("GET", `/messaging_profiles?page[size]=250`);
  profileId = r.data?.find((p) => p.name.trim().toLowerCase() === "acqdesk")?.id ?? r.data?.[0]?.id ?? null;
  return profileId;
}
async function sendTelnyx(from, to, text, idempotencyKey) {
  const key = env("TELNYX_API_KEY");
  const r = await fetch(`${API2}/messages`, {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json", "Idempotency-Key": idempotencyKey },
    body: JSON.stringify({ from, to, text }),
    signal: AbortSignal.timeout(15e3)
  });
  const body = await r.json().catch(() => ({}));
  if (!r.ok) throw new TelnyxError(r.status, (body.errors ?? []).map((e) => e.detail || e.title).join("; ") || `HTTP ${r.status}`);
  return { id: body.data?.id ?? null };
}
async function findNumber(areaCode) {
  const q = new URLSearchParams({ "filter[country_code]": "US", "filter[features][]": "sms", "filter[limit]": "1" });
  if (areaCode) q.set("filter[national_destination_code]", areaCode);
  const r = await call2("GET", `/available_phone_numbers?${q}`);
  return r.data?.[0]?.phone_number ?? null;
}
async function orderNumber(phone) {
  const r = await call2("POST", "/number_orders", { phone_numbers: [{ phone_number: phone }], messaging_profile_id: await messagingProfileId() });
  const campaign = env("TELNYX_CAMPAIGN_ID");
  if (campaign) await call2("POST", "/10dlc/phone_number_campaigns", { phoneNumber: phone, campaignId: campaign }).catch(() => null);
  return { orderId: r.data?.id ?? null };
}
async function ownedNumber(phone) {
  const q = new URLSearchParams({ "filter[phone_number]": phone });
  const r = await call2("GET", `/phone_numbers?${q}`);
  return r.data?.find((n) => n.phone_number === phone) ?? null;
}
async function numberHealth(phone) {
  const line2 = await select(`sms_lines?from_number=${eq(phone)}&select=provider_number_id`);
  const orderId = line2[0]?.provider_number_id ?? null;
  const order = orderId ? await call2("GET", `/number_orders/${orderId}`).catch(() => null) : null;
  const q = new URLSearchParams({ "filter[phone_number]": phone });
  const n = (await call2("GET", `/phone_numbers?${q}`)).data?.find((x) => x.phone_number === phone);
  const msg = await call2("GET", `/phone_numbers/${encodeURIComponent(phone)}/messaging`).catch(() => null);
  const pid = msg?.data?.messaging_profile_id ?? n?.messaging_profile_id ?? null;
  const prof = pid ? await call2("GET", `/messaging_profiles/${pid}`).catch(() => null) : null;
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
    webhookHasToken: hook.includes("k=")
  };
}

// supabase/functions/messages/handler.ts
var CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS"
};
var json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });
var STOP_LINE = "Reply STOP to opt out.";
function randomSecret() {
  const b = new Uint8Array(24);
  crypto.getRandomValues(b);
  return Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
}
async function account(userId) {
  return (await select(`dialpad_accounts?user_id=${eq(userId)}&select=*`))[0] ?? null;
}
async function line(userId) {
  return (await select(`sms_lines?user_id=${eq(userId)}&select=user_id,provider,from_number`))[0] ?? null;
}
async function sendVia(l, to, text, msgId) {
  if (l.provider === "telnyx") return (await sendTelnyx(l.from_number, to, text, msgId)).id;
  const acct = await account(l.user_id);
  if (!acct) throw new DialpadError(401, "Dialpad isn't connected.");
  const r = await sendSms(acct.api_key, acct.from_number, to, text);
  return r.id != null ? String(r.id) : null;
}
async function upsertThread(userId, phone, name, contactId, dealId) {
  const existing = (await select(`sms_threads?user_id=${eq(userId)}&phone=${eq(phone)}&select=*`))[0];
  if (existing) {
    const patch = {};
    if (name && !existing.name) patch.name = name;
    if (contactId && !existing.contact_id) patch.contact_id = contactId;
    if (dealId) patch.deal_id = dealId;
    if (Object.keys(patch).length) await update("sms_threads", `id=${eq(existing.id)}`, patch);
    return { ...existing, ...patch };
  }
  return (await insert("sms_threads", { user_id: userId, phone, name, contact_id: contactId, deal_id: dealId }))[0];
}
async function allowed(t) {
  if (t.opted_out) return "They replied STOP.";
  if (t.contact_id) {
    const c = (await select(`buyer_contacts?id=${eq(t.contact_id)}&select=opted_in,do_not_contact`))[0];
    if (c?.do_not_contact) return "Marked do not contact.";
    if (c?.opted_in) return null;
  }
  const inbound = await select(`sms_messages?thread_id=${eq(t.id)}&direction=eq.in&select=id&limit=1`);
  return inbound.length ? null : "Not opted in to texts yet. Mark them as opted in on Buyers first.";
}
function nextMorning(now = /* @__PURE__ */ new Date()) {
  const local = new Date(now.toLocaleString("en-US", { timeZone: "America/Detroit" }));
  const offsetMs = now.getTime() - local.getTime();
  const t = new Date(local);
  t.setDate(t.getDate() + 1);
  t.setHours(6, 0, 0, 0);
  return new Date(t.getTime() + offsetMs).toISOString();
}
async function work(onlyUser, limit = 50) {
  const filter = onlyUser ? `&user_id=${eq(onlyUser)}` : "";
  const now = (/* @__PURE__ */ new Date()).toISOString();
  const queued = await select(`sms_messages?status=eq.queued&direction=eq.out${filter}&or=(hold_until.is.null,hold_until.lt.${now})&select=id,user_id,thread_id,campaign_id,body,direction,status&order=created_at.asc&limit=${limit}`);
  const capped = /* @__PURE__ */ new Set();
  const lines = /* @__PURE__ */ new Map();
  const campaigns = /* @__PURE__ */ new Set();
  let sent = 0, failed = 0;
  const started = Date.now();
  for (const m of queued) {
    if (Date.now() - started > 1e5) break;
    const claimed = await fetch(`${env("SUPABASE_URL")}/rest/v1/sms_messages?id=${eq(m.id)}&status=eq.queued`, {
      method: "PATCH",
      headers: { apikey: env("SUPABASE_SERVICE_ROLE_KEY"), Authorization: `Bearer ${env("SUPABASE_SERVICE_ROLE_KEY")}`, "Content-Type": "application/json", Prefer: "return=representation" },
      body: JSON.stringify({ status: "sent", sent_at: (/* @__PURE__ */ new Date()).toISOString() })
    }).then((r) => r.ok ? r.json() : []).catch(() => []);
    if (!Array.isArray(claimed) || !claimed.length) continue;
    if (capped.has(m.user_id) || !await useQuota(m.user_id, "texts_out").catch(() => false)) {
      capped.add(m.user_id);
      await update("sms_messages", `id=${eq(m.id)}`, { status: "queued", sent_at: null, hold_until: nextMorning(), error: "Daily text limit reached. It goes out tomorrow morning." });
      continue;
    }
    if (m.campaign_id) campaigns.add(m.campaign_id);
    if (!lines.has(m.user_id)) lines.set(m.user_id, await line(m.user_id));
    const l = lines.get(m.user_id);
    const t = (await select(`sms_threads?id=${eq(m.thread_id)}&select=*`))[0];
    const why = !l ? "Texting isn't set up. Get your number in Messages." : !t ? "Conversation not found." : await allowed(t);
    if (why || !l || !t) {
      await update("sms_messages", `id=${eq(m.id)}`, { status: "failed", error: why ?? "Can't send." });
      failed++;
      continue;
    }
    try {
      const pid = await sendVia(l, t.phone, m.body, m.id);
      await update("sms_messages", `id=${eq(m.id)}`, { dialpad_id: pid, hold_until: null, error: null });
      await update("sms_threads", `id=${eq(t.id)}`, { last_at: (/* @__PURE__ */ new Date()).toISOString(), last_preview: m.body.slice(0, 140) });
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
async function recount(campaignId) {
  const rows = await select(`sms_messages?campaign_id=${eq(campaignId)}&direction=eq.out&select=status`);
  const sentN = rows.filter((r) => r.status === "sent" || r.status === "delivered").length;
  const failedN = rows.filter((r) => r.status === "failed").length;
  const left = rows.filter((r) => r.status === "queued").length;
  await update("sms_campaigns", `id=${eq(campaignId)}`, { sent: sentN, failed: failedN, ...left === 0 ? { status: "done" } : {} });
}
async function handle(req) {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  let b = {};
  try {
    b = await req.json();
  } catch {
    return json({ error: "Send JSON." }, 400);
  }
  const action = String(b.action ?? "");
  try {
    if (action === "work") return json(await work(null));
    if (action === "health") {
      let profile = false, carrier = "";
      if (telnyxReady()) {
        try {
          profile = !!await messagingProfileId();
        } catch (e) {
          carrier = e instanceof TelnyxError ? `${e.status}` : "unreachable";
        }
      }
      const out = { apiKey: telnyxReady(), publicKey: !!env("TELNYX_PUBLIC_KEY"), profile, carrier };
      const phone = e164(String(b.phone ?? ""));
      if (phone && telnyxReady()) out.number = await numberHealth(phone).catch((e) => ({ error: e instanceof TelnyxError ? `${e.status} ${e.message}` : "unreachable" }));
      return json(out);
    }
    const userId = userIdFrom(req);
    if (!userId) return json({ error: "Sign in again to use Messages." }, 401);
    if (action === "get_number") {
      if (!await hasAccess(userId)) return json({ error: NO_ACCESS }, 402);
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
    if (action === "claim_number") {
      if (!await hasAccess(userId)) return json({ error: NO_ACCESS }, 402);
      const phone = e164(String(b.phone ?? ""));
      if (!phone) return json({ error: "That phone number doesn't look right." }, 400);
      if (!telnyxReady()) return json({ error: "Texting numbers aren't switched on yet." }, 503);
      const taken = await select(`sms_lines?from_number=${eq(phone)}&select=user_id`);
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
      await insert("dialpad_accounts", { user_id: userId, api_key: apiKey, from_number: from, webhook_id: String(hook.id), subscription_id: sub ? String(sub.id) : null, webhook_secret: secret, connected_at: (/* @__PURE__ */ new Date()).toISOString() }, { upsert: "user_id", returning: false });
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
      await remove("sms_lines", `user_id=${eq(userId)}&provider=eq.dialpad`);
      return json({ ok: true });
    }
    if (action === "send") {
      const body = String(b.body ?? "").trim();
      if (!body) return json({ error: "Write a message first." }, 400);
      let thread;
      if (b.threadId) thread = (await select(`sms_threads?id=${eq(String(b.threadId))}&user_id=${eq(userId)}&select=*`))[0];
      else {
        const phone = e164(String(b.phone ?? ""));
        if (!phone) return json({ error: "That phone number doesn't look right." }, 400);
        thread = await upsertThread(userId, phone, b.name ?? null, b.contactId ?? null, b.dealId ?? null);
      }
      if (!thread) return json({ error: "Conversation not found." }, 404);
      const why = await allowed(thread);
      if (why) return json({ error: why }, 400);
      if (!await line(userId)) return json({ error: "Get your texting number first, in Messages." }, 400);
      await remove("sms_messages", `thread_id=${eq(thread.id)}&status=eq.draft`).catch(() => null);
      await insert("sms_messages", { user_id: userId, thread_id: thread.id, direction: "out", body, status: "queued", agent: b.fromDraft ? "envoy" : null }, { returning: false });
      const r = await work(userId, 5);
      return json({ ok: r.failed === 0, threadId: thread.id, ...r });
    }
    if (action === "approve") {
      const campaign = (await select(`sms_campaigns?id=${eq(String(b.campaignId ?? ""))}&user_id=${eq(userId)}&select=id,body,deal_id,status`))[0];
      if (!campaign) return json({ error: "Blast not found." }, 404);
      if (campaign.status !== "draft") return json({ error: "This blast was already sent." }, 400);
      if (!await line(userId)) return json({ error: "Get your texting number first, in Messages." }, 400);
      const ids = (Array.isArray(b.contactIds) ? b.contactIds : []).map(String).filter((x) => /^[0-9a-f-]{36}$/.test(x)).slice(0, 2e3);
      if (!ids.length) return json({ error: "Pick who gets it." }, 400);
      const contacts = await select(`buyer_contacts?user_id=${eq(userId)}&id=in.(${ids.join(",")})&select=id,name,phone,opted_in,do_not_contact`);
      const text = campaign.body.includes("STOP") ? campaign.body : `${campaign.body}
${STOP_LINE}`;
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
      await update("sms_campaigns", `id=${eq(campaign.id)}`, { status: queued ? "sending" : "done", recipients: queued, approved_at: (/* @__PURE__ */ new Date()).toISOString() });
      const r = queued ? await work(userId, 20) : { sent: 0, failed: 0 };
      return json({ ok: true, queued, skipped, ...r });
    }
    if (action === "draft") {
      const t = (await select(`sms_threads?id=${eq(String(b.threadId ?? ""))}&user_id=${eq(userId)}&select=*`))[0];
      if (!t) return json({ error: "Conversation not found." }, 404);
      return json(await makeDraft(t));
    }
    return json({ error: "Unknown action." }, 400);
  } catch (e) {
    console.error("messages failed", e instanceof Error ? e.message : String(e));
    return json({ error: "Messages hit a snag. Try again." }, 500);
  }
}

// supabase/functions/messages/entry.ts
globalThis.Deno.serve(handle);
