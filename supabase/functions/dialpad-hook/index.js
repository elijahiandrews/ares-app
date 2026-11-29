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
var useQuota = (userId, what) => rpc("use_quota", { uid: userId, what });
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
async function verifyJwt(token, secret) {
  const parts = token.trim().split(".");
  if (parts.length !== 3) return null;
  const b64 = (s) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(s.length / 4) * 4, "=")), (c) => c.charCodeAt(0));
  try {
    const header = JSON.parse(new TextDecoder().decode(b64(parts[0])));
    if (header.alg !== "HS256") return null;
    const k = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["verify"]);
    const ok2 = await crypto.subtle.verify("HMAC", k, b64(parts[2]), new TextEncoder().encode(`${parts[0]}.${parts[1]}`));
    if (!ok2) return null;
    return JSON.parse(new TextDecoder().decode(b64(parts[1])));
  } catch {
    return null;
  }
}
var isStop = (t) => /^\s*(stop|stopall|unsubscribe|cancel|end|quit|stop all|opt out|optout|remove me)\s*[.!]*\s*$/i.test(t);
var isStart = (t) => /^\s*(start|unstop|yes)\s*[.!]*\s*$/i.test(t);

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

// supabase/functions/_shared/inbound.ts
async function recordInbound(userId, fromRaw, text, providerId) {
  const from = e164(fromRaw);
  if (!from) return;
  let t = (await select(`sms_threads?user_id=${eq(userId)}&phone=${eq(from)}&select=*`))[0];
  if (!t) {
    const contacts = await select(`buyer_contacts?user_id=${eq(userId)}&phone=not.is.null&select=id,name,phone`);
    const c = contacts.find((x) => e164(x.phone) === from);
    t = (await insert("sms_threads", { user_id: userId, phone: from, name: c?.name ?? null, contact_id: c?.id ?? null }))[0];
  }
  if (providerId && (await select(`sms_messages?user_id=${eq(userId)}&dialpad_id=${eq(providerId)}&select=id`)).length) return;
  await insert("sms_messages", { user_id: userId, thread_id: t.id, direction: "in", body: text, status: "received", dialpad_id: providerId }, { returning: false });
  const patch = { last_at: (/* @__PURE__ */ new Date()).toISOString(), last_preview: text.slice(0, 140), unread: (t.unread ?? 0) + 1 };
  if (isStop(text)) {
    patch.opted_out = true;
    if (t.contact_id) await update("buyer_contacts", `id=${eq(t.contact_id)}`, { opted_in: false, do_not_contact: true });
    await update("sms_messages", `thread_id=${eq(t.id)}&status=in.(queued,draft)`, { status: "cancelled" });
  } else if (isStart(text) && t.opted_out) {
    patch.opted_out = false;
    if (t.contact_id) await update("buyer_contacts", `id=${eq(t.contact_id)}`, { opted_in: true, do_not_contact: false });
  }
  await update("sms_threads", `id=${eq(t.id)}`, patch);
  const lastOut = (await select(`sms_messages?thread_id=${eq(t.id)}&direction=eq.out&campaign_id=not.is.null&select=campaign_id&order=created_at.desc&limit=1`))[0];
  if (lastOut?.campaign_id) {
    const c = (await select(`sms_campaigns?id=${eq(lastOut.campaign_id)}&select=replies`))[0];
    if (c) await update("sms_campaigns", `id=${eq(lastOut.campaign_id)}`, { replies: c.replies + 1 });
  }
  if (!patch.opted_out) await makeDraft(t).catch((e) => console.error("draft failed", String(e)));
}
async function recordStatus(providerId, result) {
  const status = /deliver/i.test(result) && !/fail/i.test(result) ? "delivered" : /fail|undeliver|reject/i.test(result) ? "failed" : null;
  if (!status) return;
  await update("sms_messages", `dialpad_id=${eq(providerId)}`, status === "failed" ? { status, error: `Carrier: ${result}` } : { status });
}

// supabase/functions/dialpad-hook/handler.ts
var ok = () => new Response("ok", { status: 200 });
async function handle(req) {
  if (req.method !== "POST") return ok();
  const userId = new URL(req.url).searchParams.get("u") ?? "";
  if (!/^[0-9a-f-]{36}$/.test(userId)) return ok();
  try {
    const acct = (await select(`dialpad_accounts?user_id=${eq(userId)}&select=user_id,from_number,webhook_secret`))[0];
    if (!acct) return ok();
    const raw = (await req.text()).trim();
    const ev = await verifyJwt(raw.replace(/^"|"$/g, ""), acct.webhook_secret);
    if (!ev) return new Response("bad signature", { status: 401 });
    const direction = String(ev.direction ?? "");
    const dialpadId = ev.id != null ? String(ev.id) : null;
    if (direction === "outbound") {
      if (!dialpadId) return ok();
      await recordStatus(dialpadId, String(ev.message_delivery_result ?? ev.message_status ?? ""));
      return ok();
    }
    if (direction !== "inbound" || ev.is_internal) return ok();
    const to = (Array.isArray(ev.to_number) ? ev.to_number : [ev.to_number]).map((x) => e164(String(x ?? "")));
    if (!to.includes(acct.from_number)) return ok();
    const text = String(ev.text ?? ev.text_content ?? "").trim() || "(message content not shared by Dialpad: turn on message content export for this API key)";
    await recordInbound(userId, String(ev.from_number ?? ""), text, dialpadId);
    return ok();
  } catch (e) {
    console.error("dialpad-hook failed", e instanceof Error ? e.message : String(e));
    return ok();
  }
}

// supabase/functions/dialpad-hook/entry.ts
globalThis.Deno.serve(handle);
