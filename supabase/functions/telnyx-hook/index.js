// packages/engine/src/sms.ts
function constantTimeEqual(a, b) {
  const enc = new TextEncoder();
  const x = enc.encode(a);
  const y = enc.encode(b);
  const n = Math.max(x.length, y.length, 1);
  let diff = x.length === y.length ? 0 : 1;
  for (let i = 0; i < n; i++) diff |= (x[i] ?? 0) ^ (y[i] ?? 0);
  return diff === 0;
}
function keyword(text) {
  const t = text.trim().replace(/[.!\s]+$/g, "").trim().toLowerCase();
  if (/^(stop|stopall|stop all|unsubscribe|cancel|end|quit|opt out|optout|opt-out|remove me|revoke)$/.test(t)) return "stop";
  if (/^(start|unstop|subscribe|opt in|optin|opt-in)$/.test(t)) return "start";
  if (/^(help|info)$/.test(t)) return "help";
  return null;
}
var helpReply = (sender) => `${sender ? `This is ${sender}` : "You're getting texts from a real estate investor"} about a property. Reply STOP to opt out. Msg & data rates may apply.`;
function deliveryStatus(result) {
  const r = result.trim().toLowerCase();
  if (!r) return null;
  if (/unconfirmed/.test(r)) return "sent";
  if (/fail|undeliver|reject|expired|blocked/.test(r)) return "failed";
  if (/^delivered$|delivery_success|^delivered_/.test(r) || r === "delivered") return "delivered";
  if (/^sent$/.test(r)) return "sent";
  return null;
}
var money = (n) => `$${Math.round(n).toLocaleString("en-US")}`;
function fallbackReply(last, who, facts) {
  const t = ` ${last.toLowerCase().replace(/[^a-z0-9$' ]+/g, " ")} `;
  const has = (re) => re.test(t);
  const where = facts?.address ? ` ${facts.address}` : " the house";
  if (keyword(last) === "help") return helpReply(null);
  if (has(/\b(not interested|no thanks|no thank you|not selling|wrong number|leave me alone|don't text|dont text)\b/))
    return who === "seller" ? `Understood, thanks for letting me know. I won't bother you again.` : `No problem, thanks for the quick reply.`;
  if (who === "seller") {
    if (has(/\b(how much|price|offer|number|cash|pay|worth|value)\b|\$/)) return `I'd rather go over numbers on a quick call so I get the details right. What's a good time today or tomorrow?`;
    if (has(/\b(call|phone|talk)\b/)) return `Sounds good. What time works best for a quick call?`;
    if (has(/\b(who is this|who's this|whos this|how did you get)\b/)) return `Sorry for the confusion. I buy houses in the area and reached out about${where}. Happy to stop texting if you'd like.`;
    if (has(/\b(yes|yeah|yep|sure|maybe|interested|possibly|depends)\b/)) return `Great. A few quick questions so I can make a fair offer: what shape is it in, and is anyone living there now?`;
    return `Thanks for getting back to me. Would a quick call work to talk about${where}?`;
  }
  if (has(/\b(walk|walkthrough|see it|showing|tour|look at|access|lockbox)\b/)) return `Happy to get you in${facts?.address ? ` at ${facts.address}` : ""}. What day and time works for a walkthrough?`;
  if (has(/\b(price|how much|best|lowest|number|offer)\b|\$/))
    return facts?.askingPrice ? `I'm at ${money(facts.askingPrice)}${facts.address ? ` on ${facts.address}` : ""}. What number works for you?` : `What number works for you? I'll see what I can do.`;
  if (has(/\b(comps?|arv|repairs?|rehab|photos?|pics?)\b/)) return facts?.shareLink ? `Comps, repairs and photos are here: ${facts.shareLink}` : `I'll send over the comps and repair estimate shortly.`;
  if (has(/\b(yes|yeah|yep|sure|interested|details|info|more|send)\b/)) return facts?.shareLink ? `Great. Everything's here: ${facts.shareLink}. Want to set a walkthrough?` : `Great, I'll send the details over. Want to set a walkthrough?`;
  if (has(/\b(no|nope|pass)\b/)) return `No problem, thanks for the quick reply.`;
  return `Thanks for getting back to me. What questions can I answer?`;
}
var samePhone = (a, b) => {
  const d = (s) => (s ?? "").replace(/\D/g, "").replace(/^1(?=\d{10}$)/, "");
  return !!a && !!b && d(a).length >= 10 && d(a) === d(b);
};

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

// supabase/functions/_shared/envoy.ts
var money2 = (n) => n == null ? "" : `$${Math.round(n).toLocaleString("en-US")}`;
var SYSTEM = `You are Envoy, the messaging agent inside Acq. Desk AI, an AI acquisitions team for real estate investors and first-time homebuyers.
You draft ONE text message reply for the user to review, edit and send from their own texting number.
Rules:
- Plain, friendly, short: under 300 characters, no emoji, no hashtags, no links unless a deal link is given.
- Write as the user, in first person. Never say you are an AI or mention Acq. Desk AI.
- Only use the facts given. Never invent prices, dates, addresses, square footage, condition or promises.
- No pressure tactics, no guarantees, no legal, tax or financial advice.
- If they ask something the facts don't answer, say you'll check and get back to them.
- If they say STOP, are not interested, or ask not to be texted: thank them briefly and say you won't text again.
- Talking to a SELLER or OWNER: never state an offer, price, value or max offer in a text, even if asked. Offer a quick call to go over numbers and ask what time works. Ask one simple question at a time about the house (condition, who lives there, timing).
- Talking to a BUYER: you may restate the asking price if given, share the deal link, and offer a walkthrough.
Return only the text of the message.`;
async function draftReply(history, who, facts, contactName, sender, allowAi = async () => true) {
  const last = [...history].reverse().find((h) => h.direction === "in")?.body ?? "";
  if (keyword(last) === "help") return { text: helpReply(sender ?? null), ai: false };
  const safe = who === "buyer" ? facts : { address: facts.address, shareLink: null, askingPrice: null };
  const key = env("ANTHROPIC_API_KEY");
  if (!key) return { text: fallbackReply(last, who, safe), ai: false };
  if (!await allowAi().catch(() => false)) return { text: fallbackReply(last, who, safe), ai: false };
  const lines = [
    `Talking to: ${who === "buyer" ? "a BUYER" : who === "seller" ? "a SELLER/OWNER" : "a contact on the deal (title, attorney, agent...)"}${contactName ? ` named ${contactName}` : ""}`,
    safe.address ? `Property: ${safe.address}${facts.zip ? `, Detroit, MI ${facts.zip}` : ""}` : null,
    safe.askingPrice ? `Asking price to buyers: ${money2(safe.askingPrice)}` : null,
    safe.shareLink ? `Deal link (photos, comps): ${safe.shareLink}` : null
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
${lines}

Conversation so far:
${convo}

Draft my next text.` }]
      }),
      signal: AbortSignal.timeout(2e4)
    });
    if (!r.ok) throw new Error(String(r.status));
    const j = await r.json();
    let text = (j.content ?? []).filter((c) => c.type === "text").map((c) => c.text ?? "").join("").trim().replace(/^"|"$/g, "");
    if (!text) throw new Error("empty");
    if (who !== "buyer" && /\$\s?\d|\b\d{2,3}(,\d{3}|k)\b/i.test(text)) text = fallbackReply(last, who, safe);
    return { text: text.slice(0, 480), ai: true };
  } catch {
    return { text: fallbackReply(last, who, safe), ai: false };
  }
}

// supabase/functions/_shared/drafts.ts
var site = () => env("SITE_URL") || "https://acqdesk.app";
async function counterpart(t) {
  if (t.contact_id) return "buyer";
  if (t.deal_id && t.phone) {
    const parties = await select(`deal_parties?deal_id=${eq(t.deal_id)}&phone=not.is.null&select=role,phone`).catch(() => []);
    const p = parties.find((x) => samePhone(x.phone, t.phone));
    if (p?.role === "buyer") return "buyer";
    if (p && p.role !== "seller") return "other";
  }
  return "seller";
}
async function makeDraft(t) {
  const full = t.phone === void 0 || t.contact_id === void 0 ? (await select(`sms_threads?id=${eq(t.id)}&select=id,user_id,name,deal_id,contact_id,phone`))[0] ?? t : t;
  const history = (await select(`sms_messages?thread_id=${eq(t.id)}&status=not.in.(draft,cancelled,failed)&select=direction,body&order=created_at.desc&limit=12`)).reverse();
  const deal = full.deal_id ? (await select(`deals?id=${eq(full.deal_id)}&select=address,zip,assignment_price,buyer_price,share_id`))[0] : null;
  const sender = (await select(`profiles?id=${eq(full.user_id)}&select=full_name`).catch(() => []))[0]?.full_name ?? null;
  const who = await counterpart(full);
  const r = await draftReply(
    history,
    who,
    { address: deal?.address ?? null, zip: deal?.zip ?? null, askingPrice: deal ? deal.assignment_price ?? deal.buyer_price : null, shareLink: deal?.share_id ? `${site()}/?d=${deal.share_id}` : null },
    full.name,
    sender,
    () => useQuota(full.user_id, "ai_drafts")
  );
  await remove("sms_messages", `thread_id=${eq(t.id)}&status=eq.draft`).catch(() => null);
  await insert("sms_messages", { user_id: full.user_id, thread_id: t.id, direction: "out", body: r.text, status: "draft", agent: "envoy" }, { returning: false });
  return { draft: r.text, ai: r.ai };
}

// supabase/functions/_shared/inbound.ts
function later(p) {
  const rt = globalThis.EdgeRuntime;
  const safe = p.catch((e) => console.error("background job failed", e instanceof Error ? e.message : String(e)));
  if (rt?.waitUntil) rt.waitUntil(safe);
  return safe;
}
async function recordInbound(userId, fromRaw, text, providerId, media = null) {
  const from = e164(fromRaw);
  if (!from) return null;
  const body = text.trim() || (media?.length ? "" : "(empty message)");
  const saved = await rpc("sms_record_inbound", { p_user: userId, p_from: from, p_body: body, p_provider_id: providerId, p_media: media?.length ? media : null, p_keyword: keyword(body) });
  if (saved.status === "new" && saved.thread_id && !saved.opted_out) {
    later(makeDraft({ id: saved.thread_id, user_id: userId, name: saved.name ?? null, deal_id: saved.deal_id ?? null, contact_id: saved.contact_id ?? null, phone: from }));
  }
  return saved;
}
async function recordStatus(providerId, result, error) {
  const status = deliveryStatus(result);
  if (!status || status === "sent") return;
  const key = env("SUPABASE_SERVICE_ROLE_KEY");
  const patch = status === "failed" ? { status, error: `Not delivered${error?.detail ? `: ${error.detail.slice(0, 160)}` : ` (${result})`}`, error_code: error?.code ?? null } : { status };
  for (let i = 0; i < 2; i++) {
    const r = await fetch(`${env("SUPABASE_URL")}/rest/v1/sms_messages?dialpad_id=${eq(providerId)}&direction=eq.out&status=in.(sending,sent,delivered)`, {
      method: "PATCH",
      headers: { apikey: key, Authorization: `Bearer ${key}`, "Content-Type": "application/json", Prefer: "return=representation" },
      body: JSON.stringify(patch),
      signal: AbortSignal.timeout(8e3)
    });
    if (!r.ok) throw new Error(`status update: ${r.status}`);
    const rows = await r.json();
    if (rows.length) return rows[0].campaign_id;
    await new Promise((res) => setTimeout(res, 1500));
  }
  return null;
}

// supabase/functions/_shared/telnyx.ts
async function verifyTelnyx(raw, signatureB64, timestamp) {
  const pub = env("TELNYX_PUBLIC_KEY");
  if (!pub || !signatureB64 || !timestamp) return false;
  if (Math.abs(Date.now() / 1e3 - Number(timestamp)) > 300) return false;
  const b64 = (s) => Uint8Array.from(atob(s.trim()), (c) => c.charCodeAt(0));
  try {
    const key = await crypto.subtle.importKey("raw", b64(pub), { name: "Ed25519" }, false, ["verify"]);
    return await crypto.subtle.verify("Ed25519", key, b64(signatureB64), new TextEncoder().encode(`${timestamp}|${raw}`));
  } catch {
    return false;
  }
}

// supabase/functions/_shared/outbound.ts
var STUCK_MS = 5 * 6e4;
async function recount(campaignId) {
  const rows = await select(`sms_messages?campaign_id=${eq(campaignId)}&direction=eq.out&select=status`);
  const sentN = rows.filter((r) => r.status === "sent" || r.status === "delivered").length;
  const failedN = rows.filter((r) => r.status === "failed").length;
  const left = rows.filter((r) => r.status === "queued" || r.status === "sending").length;
  await update("sms_campaigns", `id=${eq(campaignId)}`, { sent: sentN, failed: failedN, ...left === 0 ? { status: "done" } : {} });
}

// supabase/functions/telnyx-hook/handler.ts
var ok = () => new Response("ok", { status: 200 });
var retry = () => new Response("try again", { status: 500 });
async function tokenOk(k) {
  if (!k || k.length < 32) return false;
  const row = (await select(`app_config?key=eq.telnyx_webhook_token&select=value`))[0];
  return !!row && constantTimeEqual(row.value, k);
}
async function handle(req) {
  if (req.method !== "POST") return ok();
  const raw = await req.text();
  const pub = env("TELNYX_PUBLIC_KEY");
  const signed = pub ? await verifyTelnyx(raw, req.headers.get("telnyx-signature-ed25519"), req.headers.get("telnyx-timestamp")) : await tokenOk(new URL(req.url).searchParams.get("k")).catch(() => false);
  if (!signed) {
    console.warn("telnyx-hook: rejected an unsigned request");
    return new Response("not allowed", { status: 401 });
  }
  let ev;
  try {
    ev = JSON.parse(raw);
  } catch {
    return ok();
  }
  const type = ev.data?.event_type ?? "";
  const p = ev.data?.payload ?? {};
  try {
    if (type === "message.received") {
      const ours = (p.to ?? []).map((x) => e164(x.phone_number ?? "")).filter((x) => !!x);
      if (!ours.length) return ok();
      const owner = (await select(`sms_lines?from_number=in.(${encodeURIComponent(ours.map((n) => `"${n}"`).join(","))})&provider=eq.telnyx&select=user_id`))[0];
      if (!owner) {
        console.warn("telnyx-hook: text to a number no account owns", ours.map((n) => `\u2026${n.slice(-4)}`).join(","));
        return ok();
      }
      const media = (p.media ?? []).filter((m) => m.url).map((m) => ({ url: m.url, type: m.content_type ?? null }));
      await recordInbound(owner.user_id, p.from?.phone_number ?? "", String(p.text ?? ""), p.id ?? null, media.length ? media : null);
    } else if (type === "message.finalized" && p.id) {
      const e = p.errors?.[0];
      const campaign = await recordStatus(p.id, String(p.to?.[0]?.status ?? ""), e ? { code: e.code != null ? String(e.code) : null, detail: e.detail || e.title || null } : null);
      if (campaign) await recount(campaign);
    }
    return ok();
  } catch (err) {
    console.error("telnyx-hook failed", type, err instanceof Error ? err.message : String(err));
    return retry();
  }
}

// supabase/functions/telnyx-hook/entry.ts
globalThis.Deno.serve(handle);
