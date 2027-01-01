// packages/engine/src/access.ts
function signedInUserId(claims) {
  if (!claims) return null;
  if (claims.role !== "authenticated") return null;
  const sub = (claims.sub ?? "").trim();
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(sub)) return null;
  return sub;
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

// supabase/functions/_shared/auth.ts
function userIdFrom(req) {
  const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
  const part = token.split(".")[1];
  if (!part) return null;
  try {
    const json2 = atob(part.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(part.length / 4) * 4, "="));
    return signedInUserId(JSON.parse(json2));
  } catch {
    return null;
  }
}
async function deskIdFrom(req) {
  const userId = userIdFrom(req);
  if (!userId) return null;
  let deskId = userId;
  try {
    const owner = await rpc("desk_owner_of", { p_user: userId });
    deskId = owner || userId;
  } catch (e) {
    if (!/desk_owner_of|PGRST202|404/.test(String(e))) console.error("desk_owner_of failed", String(e));
  }
  let role = deskId === userId ? "owner" : "acquisitions";
  if (deskId !== userId) {
    try {
      const r = await rpc("desk_role_of", { p_user: userId });
      if (r === "viewer" || r === "acquisitions") role = r;
    } catch (e) {
      if (!/desk_role_of|PGRST202|404/.test(String(e))) console.error("desk_role_of failed", String(e));
    }
  }
  return { userId, deskId, role };
}
function viewerRefusal(who) {
  if (who?.role !== "viewer") return null;
  return new Response(JSON.stringify({ error: "You have view-only access to this desk. Ask the owner to make you Acquisitions." }), {
    status: 403,
    headers: {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
      "Access-Control-Allow-Methods": "POST, OPTIONS",
      "Content-Type": "application/json"
    }
  });
}

// packages/engine/src/sms.ts
function keyword(text) {
  const t = text.trim().replace(/[.!\s]+$/g, "").trim().toLowerCase();
  if (/^(stop|stopall|stop all|unsubscribe|cancel|end|quit|opt out|optout|opt-out|remove me|revoke)$/.test(t)) return "stop";
  if (/^(start|unstop|subscribe|opt in|optin|opt-in)$/.test(t)) return "start";
  if (/^(help|info)$/.test(t)) return "help";
  return null;
}
var STOP_LINE = "Reply STOP to opt out.";
var MAX_TEXT = 1600;
var hasOptOut = (body) => /\bstop\b/i.test(body);
function withOptOut(body, firstInThread) {
  const b = body.trim();
  if (!firstInThread || hasOptOut(b)) return b;
  return `${b}
${STOP_LINE}`;
}
var helpReply = (sender) => `${sender ? `This is ${sender}` : "You're getting texts from a real estate investor"} about a property. Reply STOP to opt out. Msg & data rates may apply.`;
function sendProblem(status, detail, code) {
  const d = `${code ?? ""} ${detail}`.toLowerCase();
  if (status === 0 || status >= 500) return { message: "The texting service didn't answer. It will try again in a minute.", retry: true };
  if (status === 429 || /too many|rate limit|throttl|exceeded.*limit|limit.*exceeded/.test(d)) return { message: "Sending limit reached. It will try again in a minute.", retry: true };
  if (String(code) === "40300" || /opted.?out|stop message|unsubscribed|blocked due to stop/.test(d)) return { message: "They replied STOP to this number, so carriers block texts to them.", retry: false, optedOut: true };
  if (String(code) === "10039" || /account level|not permitted at this account|verified (destination|number)|unverified/.test(d))
    return { message: "Texting isn't fully switched on for your number yet (carrier account verification pending). Tap Retry once it's on.", retry: false, lineProblem: true };
  if (/10dlc|campaign|not registered|unregistered|registration|brand/.test(d))
    return { message: "Your texting number isn't approved for business texting (10DLC) yet. Carriers block texts until it is.", retry: false, lineProblem: true };
  if (status === 401 || status === 403 || /unauthori[sz]ed|forbidden|api key/.test(d)) return { message: `The texting account needs attention${detail ? ` (${detail.slice(0, 100)})` : ""}. Tap Retry once it's fixed.`, retry: false, lineProblem: true };
  if (/landline|not sms.?capable|not.*mobile|invalid.*(destination|to number|phone)|unreachable|not in service|not routable|unallocated/.test(d))
    return { message: "That number can't get texts (a landline, or not in service). Try calling instead.", retry: false };
  if (/spam|filtered|content|blocked/.test(d)) return { message: "The carrier blocked this text as possible spam. Try shorter, plainer wording without links.", retry: false };
  return { message: `The carrier didn't take it${detail ? `: ${detail.slice(0, 140)}` : "."}`, retry: false };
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

// packages/engine/src/place.ts
function cityForZip(zip) {
  const z = String(zip ?? "").trim().slice(0, 5);
  if (!/^\d{5}$/.test(z)) return null;
  const n = Number(z);
  if (n >= 48201 && n <= 48243 || n === 48288) return "Detroit";
  if (n >= 19102 && n <= 19154) return "Philadelphia";
  return null;
}

// supabase/functions/_shared/envoy.ts
var money2 = (n) => n == null ? "" : `$${Math.round(n).toLocaleString("en-US")}`;
var SYSTEM = `You are Envoy, the messaging agent inside AcqDesk, an AI acquisitions team for real estate investors and first-time homebuyers.
You draft ONE text message reply for the user to review, edit and send from their own texting number.
Rules:
- Plain, friendly, short: under 300 characters, no emoji, no hashtags, no links unless a deal link is given.
- Write as the user, in first person. Never say you are an AI or mention AcqDesk.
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
    safe.address ? `Property: ${safe.address}${facts.zip ? `, ${[cityForZip(facts.zip), facts.zip].filter(Boolean).join(" ")}` : ""}` : null,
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

// packages/engine/src/numbers.ts
function numberSearches(area, state) {
  const a = /^[2-9]\d\d$/.test(area ?? "") ? area : null;
  const s = /^[A-Za-z]{2}$/.test(state ?? "") ? state.toUpperCase() : null;
  return [...a ? [{ area: a, state: null }] : [], ...s ? [{ area: null, state: s }] : [], { area: null, state: null }];
}
var NUMBER_MAX_MONTHLY = 2;
var NUMBER_MAX_UPFRONT = 2;
var ordinaryNumber = (n) => (n.monthly ?? 0) <= NUMBER_MAX_MONTHLY && (n.upfront ?? 0) <= NUMBER_MAX_UPFRONT;
function orderProblem(status, message = "") {
  if (!status || status >= 500 || status === 408) return "unsure";
  if ([401, 402, 403, 429].includes(status)) return "blocked";
  return /balance|credit|insufficient|limit|permitted|not allowed|account level|verif|upgrade|exceed/i.test(message) ? "blocked" : "gone";
}
function numberStale(createdAt, ordered, now = Date.now()) {
  return now - new Date(createdAt).getTime() > (ordered ? 10 : 2) * 6e4;
}
async function giveNumber(d, area, state, now = Date.now()) {
  const have = await d.line();
  if (have) {
    if (have.voice_ready || !numberStale(have.created_at, !!have.provider_number_id, now) || await d.owned(have.from_number)) return { ok: true, phone: have.from_number, fresh: false };
    await d.drop(have.from_number);
  }
  const tried = /* @__PURE__ */ new Set();
  for (const s of numberSearches(area, state)) {
    for (const n of (await d.find(s)).filter(ordinaryNumber)) {
      if (tried.has(n.phone)) continue;
      if (tried.size >= 6) return { ok: false, why: "none" };
      tried.add(n.phone);
      if (!await d.claim(n.phone)) {
        const mine = await d.line();
        if (mine) return { ok: true, phone: mine.from_number, fresh: false };
        continue;
      }
      let orderId;
      try {
        orderId = await d.order(n.phone);
      } catch (e) {
        const x = e;
        const p = orderProblem(x.status ?? null, x.message);
        if (p === "unsure") return { ok: true, phone: n.phone, fresh: true };
        await d.drop(n.phone);
        if (p === "blocked") return { ok: false, why: "blocked", detail: `${x.status} ${x.message ?? ""}`.trim() };
        continue;
      }
      if (orderId) await d.ordered(n.phone, orderId);
      return { ok: true, phone: n.phone, fresh: true };
    }
  }
  return { ok: false, why: "none" };
}

// supabase/functions/_shared/telnyx.ts
var API = "https://api.telnyx.com/v2";
var TelnyxError = class extends Error {
  constructor(status, message, code = null) {
    super(message);
    this.status = status;
    this.code = code;
  }
};
var firstCode = (j) => j.errors?.[0]?.code != null ? String(j.errors[0].code) : null;
async function call(method, path, body) {
  const key = env("TELNYX_API_KEY");
  if (!key) throw new TelnyxError(0, "Texting isn't set up on the server yet.");
  const r = await fetch(`${API}${path}`, {
    method,
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json", Accept: "application/json" },
    body: body === void 0 ? void 0 : JSON.stringify(body),
    signal: AbortSignal.timeout(15e3)
  });
  const text = await r.text();
  if (!r.ok) {
    let msg = text, code = null;
    try {
      const j = JSON.parse(text);
      msg = j.errors?.map((e) => e.detail || e.title).filter(Boolean).join("; ") || text;
      code = firstCode(j);
    } catch {
    }
    throw new TelnyxError(r.status, msg.slice(0, 300), code);
  }
  return text ? JSON.parse(text) : {};
}
var telnyxReady = () => !!env("TELNYX_API_KEY");
var profileId = null;
async function messagingProfileId() {
  if (env("TELNYX_MESSAGING_PROFILE_ID")) return env("TELNYX_MESSAGING_PROFILE_ID");
  if (profileId) return profileId;
  const r = await call("GET", `/messaging_profiles?page[size]=250`);
  profileId = r.data?.find((p) => p.name.trim().toLowerCase() === "acqdesk")?.id ?? r.data?.[0]?.id ?? null;
  return profileId;
}
async function sendTelnyx(from, to, text, idempotencyKey) {
  const key = env("TELNYX_API_KEY");
  if (!key) throw new TelnyxError(401, "Texting isn't set up on the server yet.");
  const r = await fetch(`${API}/messages`, {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json", "Idempotency-Key": idempotencyKey },
    body: JSON.stringify({ from, to, text }),
    signal: AbortSignal.timeout(15e3)
  });
  const body = await r.json().catch(() => ({}));
  if (!r.ok) throw new TelnyxError(r.status, (body.errors ?? []).map((e) => e.detail || e.title).join("; ") || `HTTP ${r.status}`, firstCode(body));
  return { id: body.data?.id ?? null };
}
async function findNumbers(s) {
  const q = new URLSearchParams({ "filter[country_code]": "US", "filter[phone_number_type]": "local", "filter[limit]": "10" });
  for (const f of ["sms", "voice"]) q.append("filter[features][]", f);
  if (s.area) q.set("filter[national_destination_code]", s.area);
  if (s.state) q.set("filter[administrative_area]", s.state);
  const r = await call("GET", `/available_phone_numbers?${q}`);
  const cost = (v) => v == null || Number.isNaN(Number(v)) ? null : Number(v);
  return (r.data ?? []).map((n) => ({ phone: n.phone_number, monthly: cost(n.cost_information?.monthly_cost), upfront: cost(n.cost_information?.upfront_cost) }));
}
var numberSupply = () => settle(async () => {
  const b = await call("GET", "/balance");
  const n = await call("GET", "/phone_numbers?page[size]=1");
  return { balance: b.data?.balance ?? null, availableCredit: b.data?.available_credit ?? null, currency: b.data?.currency ?? null, numbersOwned: n.meta?.total_results ?? null };
});
async function orderNumber(phone) {
  const r = await call("POST", "/number_orders", { phone_numbers: [{ phone_number: phone }], messaging_profile_id: await messagingProfileId() });
  const campaign = env("TELNYX_CAMPAIGN_ID");
  if (campaign) await assignCampaign(phone).catch((e) => console.error("10DLC assignment failed", e instanceof Error ? e.message : String(e)));
  return { orderId: r.data?.id ?? null };
}
async function assignCampaign(phone) {
  const campaign = env("TELNYX_CAMPAIGN_ID");
  if (!campaign) throw new TelnyxError(0, "No 10DLC campaign is set (TELNYX_CAMPAIGN_ID).");
  return call("POST", "/10dlc/phone_number_campaigns", { phoneNumber: phone, campaignId: campaign });
}
async function repairWebhook(profile, hookUrl) {
  return call("PATCH", `/messaging_profiles/${profile}`, { webhook_url: hookUrl, webhook_failover_url: hookUrl, webhook_api_version: "2", enabled: true });
}
async function ownedNumber(phone) {
  const q = new URLSearchParams({ "filter[phone_number]": phone });
  const r = await call("GET", `/phone_numbers?${q}`);
  return r.data?.find((n) => n.phone_number === phone) ?? null;
}
async function releaseNumber(id) {
  await call("DELETE", `/phone_numbers/${encodeURIComponent(id)}`);
}
async function numberHealth(phone) {
  const line2 = await select(`sms_lines?from_number=${eq(phone)}&select=provider_number_id`);
  const orderId = line2[0]?.provider_number_id ?? null;
  const order = orderId ? await call("GET", `/number_orders/${orderId}`).catch(() => null) : null;
  const q = new URLSearchParams({ "filter[phone_number]": phone });
  const n = (await call("GET", `/phone_numbers?${q}`)).data?.find((x) => x.phone_number === phone);
  const msg = await call("GET", `/phone_numbers/${encodeURIComponent(phone)}/messaging`).catch(() => null);
  const pid = msg?.data?.messaging_profile_id ?? n?.messaging_profile_id ?? null;
  const prof = pid ? await call("GET", `/messaging_profiles/${pid}`).catch(() => null) : null;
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
var last4 = (p) => p ? `\u2026${String(p).slice(-4)}` : null;
var settle = async (f) => {
  try {
    return await f();
  } catch (e) {
    return { error: e instanceof TelnyxError ? `${e.status} ${e.message}`.slice(0, 200) : "unreachable" };
  }
};
var campaignAssignment = (phone) => settle(async () => {
  const r = await call("GET", `/10dlc/phone_number_campaigns/${encodeURIComponent(phone)}`);
  return { campaignId: r.campaignId ?? null, status: r.assignmentStatus ?? r.status ?? null, failure: r.failureReasons ?? null };
});
async function doctor(phone) {
  const campaignSecret = env("TELNYX_CAMPAIGN_ID");
  const assignment = await campaignAssignment(phone);
  const brands = await settle(async () => {
    const r = await call("GET", `/10dlc/brand?page=1&recordsPerPage=10`);
    return (r.records ?? []).map((b) => ({ brandId: b.brandId, name: b.displayName ?? b.companyName, entity: b.entityType, identity: b.identityStatus, status: b.status }));
  });
  const campaigns = await settle(async () => {
    const r = await call("GET", `/10dlc/campaign?page=1&recordsPerPage=10`);
    return (r.records ?? []).map((c) => ({ campaignId: c.campaignId, brandId: c.brandId, usecase: c.usecase, status: c.campaignStatus ?? c.status, submitted: c.submissionStatus ?? null, failure: c.failureReasons ?? null }));
  });
  const messaging = await settle(async () => {
    const r = await call("GET", `/phone_numbers/${encodeURIComponent(phone)}/messaging`);
    const d = r.data ?? {};
    return { product: d.messaging_product ?? null, traffic: d.traffic_type ?? null, features: d.features ?? null, eligible: d.eligible_messaging_products ?? null, health: d.health ?? null, type: d.type ?? null };
  });
  const records = await settle(async () => {
    const q = new URLSearchParams({ "filter[record_type]": "messaging", "page[size]": "10" });
    const r = await call("GET", `/detail_records?${q}`);
    return (r.data ?? []).map((m) => ({ at: m.created_at ?? m.sent_at, direction: m.direction, status: m.status, from: last4(m.cli), to: last4(m.cld), errors: m.errors ?? m.error_code ?? null }));
  });
  return { campaignSecretSet: !!campaignSecret, campaignSecretMatches: campaignSecret ? assignment.campaignId === campaignSecret : null, assignment, brands, campaigns, messaging, records };
}

// supabase/functions/_shared/voice.ts
var API2 = "https://api.telnyx.com/v2";
async function call2(method, path, body) {
  const key = env("TELNYX_API_KEY");
  if (!key) throw new TelnyxError(0, "Calling isn't set up on the server yet.");
  const r = await fetch(`${API2}${path}`, {
    method,
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json", Accept: "application/json" },
    body: body === void 0 ? void 0 : JSON.stringify(body),
    signal: AbortSignal.timeout(15e3)
  });
  const text = await r.text();
  if (!r.ok) {
    let msg = text, code = null;
    try {
      const j = JSON.parse(text);
      msg = j.errors?.map((e) => e.detail || e.title).filter(Boolean).join("; ") || text;
      code = j.errors?.[0]?.code != null ? String(j.errors[0].code) : null;
    } catch {
    }
    throw new TelnyxError(r.status, msg.slice(0, 300), code);
  }
  return text ? JSON.parse(text) : {};
}
var connCache = null;
async function connectionId() {
  if (env("TELNYX_CONNECTION_ID")) return env("TELNYX_CONNECTION_ID");
  if (connCache) return connCache;
  connCache = (await select(`app_config?key=eq.voice_connection_id&select=value`).catch(() => []))[0]?.value ?? null;
  return connCache;
}
async function attachNumber(phone) {
  const app = await connectionId();
  if (!app) return false;
  const q = new URLSearchParams({ "filter[phone_number]": phone });
  const n = (await call2("GET", `/phone_numbers?${q}`)).data?.find((x) => x.phone_number === phone);
  if (!n) return false;
  await call2("PATCH", `/phone_numbers/${n.id}/voice`, { connection_id: app }).catch(() => call2("PATCH", `/phone_numbers/${n.id}`, { connection_id: app }));
  const key = env("SUPABASE_SERVICE_ROLE_KEY");
  await fetch(`${env("SUPABASE_URL")}/rest/v1/sms_lines?from_number=eq.${encodeURIComponent(phone)}`, {
    method: "PATCH",
    headers: { apikey: key, Authorization: `Bearer ${key}`, "Content-Type": "application/json", Prefer: "return=minimal" },
    body: JSON.stringify({ voice_ready: true })
  });
  return true;
}

// packages/rellm/src/memory.ts
function voiceEdit(draft, sent) {
  const norm = (s) => s.toLowerCase().replace(/[^a-z0-9 ]+/g, " ").replace(/\s+/g, " ").trim();
  const before = draft.trim().slice(0, 600), after = sent.replace(/\s*Reply STOP to opt out\.?\s*$/i, "").trim().slice(0, 600);
  if (!before || !after || norm(before) === norm(after)) return null;
  if (/\$\s?\d/.test(before + after)) return null;
  const clip = (s) => s.length > 160 ? `${s.slice(0, 157)}\u2026` : s;
  return { content: `You rewrote a draft: "${clip(before)}" \u2192 "${clip(after)}"`, facts: { before, after } };
}

// supabase/functions/_shared/outbound.ts
var MAX_ATTEMPTS = 4;
var STUCK_MS = 5 * 6e4;
async function line(userId) {
  return (await select(`sms_lines?user_id=${eq(userId)}&select=user_id,provider,from_number`))[0] ?? null;
}
async function sendVia(l, to, text, msgId) {
  return (await sendTelnyx(l.from_number, to, text, msgId)).id;
}
async function upsertThread(userId, phone, name, contactId, dealId, textOk = false) {
  const existing = (await select(`sms_threads?user_id=${eq(userId)}&phone=${eq(phone)}&select=*`))[0];
  if (existing) {
    const patch = {};
    if (name && !existing.name) patch.name = name;
    if (contactId && !existing.contact_id) patch.contact_id = contactId;
    if (dealId && existing.deal_id !== dealId) patch.deal_id = dealId;
    if (textOk && !existing.text_ok_at) patch.text_ok_at = (/* @__PURE__ */ new Date()).toISOString();
    if (Object.keys(patch).length) await update("sms_threads", `id=${eq(existing.id)}`, patch);
    return { ...existing, ...patch };
  }
  const row = { user_id: userId, phone, name, contact_id: contactId, deal_id: dealId, text_ok_at: textOk ? (/* @__PURE__ */ new Date()).toISOString() : null };
  try {
    return (await insert("sms_threads", row))[0];
  } catch {
    return (await select(`sms_threads?user_id=${eq(userId)}&phone=${eq(phone)}&select=*`))[0];
  }
}
async function allowed(t) {
  if (t.opted_out) return "They replied STOP. You can't text this number unless they text START.";
  if (t.contact_id) {
    const c = (await select(`buyer_contacts?id=${eq(t.contact_id)}&select=opted_in,do_not_contact`))[0];
    if (c?.do_not_contact) return "This contact is marked do not contact.";
    if (c?.opted_in) return null;
  }
  if (t.text_ok_at) return null;
  const inbound = await select(`sms_messages?thread_id=${eq(t.id)}&direction=eq.in&select=id&limit=1`);
  return inbound.length ? null : "They haven't agreed to texts yet. Confirm they agreed (Text OK), or wait for them to text you first.";
}
async function firstOut(threadId) {
  return !(await select(`sms_messages?thread_id=${eq(threadId)}&direction=eq.out&status=in.(queued,sending,sent,delivered)&select=id&limit=1`)).length;
}
function nextMorning(now = /* @__PURE__ */ new Date()) {
  const local = new Date(now.toLocaleString("en-US", { timeZone: "America/Detroit" }));
  const offsetMs = now.getTime() - local.getTime();
  const t = new Date(local);
  t.setDate(t.getDate() + 1);
  t.setHours(6, 0, 0, 0);
  return new Date(t.getTime() + offsetMs).toISOString();
}
async function patchWhere(filter, patch) {
  const r = await fetch(`${env("SUPABASE_URL")}/rest/v1/sms_messages?${filter}`, {
    method: "PATCH",
    headers: { apikey: env("SUPABASE_SERVICE_ROLE_KEY"), Authorization: `Bearer ${env("SUPABASE_SERVICE_ROLE_KEY")}`, "Content-Type": "application/json", Prefer: "return=representation" },
    body: JSON.stringify(patch),
    signal: AbortSignal.timeout(8e3)
  }).catch(() => null);
  if (!r || !r.ok) return [];
  return await r.json().catch(() => []);
}
async function unstick() {
  const before = new Date(Date.now() - STUCK_MS).toISOString();
  const stuck = await select(`sms_messages?status=eq.sending&sent_at=lt.${before}&dialpad_id=is.null&select=id,user_id,attempts&limit=100`);
  const lines = /* @__PURE__ */ new Map();
  for (const m of stuck) {
    if (!lines.has(m.user_id)) lines.set(m.user_id, await line(m.user_id));
    const telnyx = lines.get(m.user_id)?.provider === "telnyx";
    if (telnyx && m.attempts < MAX_ATTEMPTS) await patchWhere(`id=${eq(m.id)}&status=eq.sending`, { status: "queued" });
    else await patchWhere(`id=${eq(m.id)}&status=eq.sending`, { status: "failed", error: "Sending didn't confirm. Check with them before you resend." });
  }
}
async function work(onlyUser, limit = 50) {
  await unstick().catch((e) => console.error("unstick failed", String(e)));
  const filter = onlyUser ? `&user_id=${eq(onlyUser)}` : "";
  const now = (/* @__PURE__ */ new Date()).toISOString();
  const queued = await select(`sms_messages?status=eq.queued&direction=eq.out${filter}&or=(hold_until.is.null,hold_until.lt.${now})&select=id,user_id,thread_id,campaign_id,body,attempts&order=created_at.asc&limit=${limit}`);
  const capped = /* @__PURE__ */ new Set();
  const lines = /* @__PURE__ */ new Map();
  const broken = /* @__PURE__ */ new Map();
  const campaigns = /* @__PURE__ */ new Set();
  let sent = 0, failed = 0, retrying = 0;
  const started = Date.now();
  for (const m of queued) {
    if (Date.now() - started > 1e5) break;
    if (broken.has(m.user_id)) continue;
    const claimed = await patchWhere(`id=${eq(m.id)}&status=eq.queued`, { status: "sending", sent_at: (/* @__PURE__ */ new Date()).toISOString(), attempts: (m.attempts ?? 0) + 1 });
    if (!claimed.length) continue;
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
    if (capped.has(m.user_id) || !await useQuota(m.user_id, "texts_out").catch(() => false)) {
      capped.add(m.user_id);
      await update("sms_messages", `id=${eq(m.id)}`, { status: "queued", sent_at: null, attempts: m.attempts ?? 0, hold_until: nextMorning(), error: "Daily text limit reached. It goes out tomorrow morning." });
      retrying++;
      continue;
    }
    try {
      const pid = await sendVia(l, t.phone, m.body, m.id);
      await update("sms_messages", `id=${eq(m.id)}`, { status: "sent", dialpad_id: pid, error: null, error_code: null, hold_until: null });
      await update("sms_threads", `id=${eq(t.id)}`, { last_at: (/* @__PURE__ */ new Date()).toISOString(), last_preview: m.body.slice(0, 140) });
      sent++;
    } catch (e) {
      const status = e instanceof TelnyxError ? e.status : 0;
      const code = e instanceof TelnyxError ? e.code : null;
      const p = sendProblem(status, e instanceof Error ? e.message : "", code);
      console.warn("send failed", l.provider, status, code ?? "", (e instanceof Error ? e.message : String(e)).slice(0, 200));
      const canRetry = p.retry && (m.attempts ?? 0) + 1 < MAX_ATTEMPTS;
      if (canRetry) {
        await update("sms_messages", `id=${eq(m.id)}`, { status: "queued", error: p.message });
        retrying++;
      } else {
        await update("sms_messages", `id=${eq(m.id)}`, { status: "failed", error: !p.retry ? p.message : status === 0 ? "Sending didn't confirm. Check with them before you resend." : "The texting service kept failing. Tap Retry to try again.", error_code: code });
        if (p.optedOut) await update("sms_threads", `id=${eq(t.id)}`, { opted_out: true });
        if (p.lineProblem) broken.set(m.user_id, p.message);
        failed++;
      }
    }
    await new Promise((r) => setTimeout(r, 700));
  }
  for (const id of campaigns) await recount(id);
  return { sent, failed, retrying };
}
async function recount(campaignId) {
  const rows = await select(`sms_messages?campaign_id=${eq(campaignId)}&direction=eq.out&select=status`);
  const sentN = rows.filter((r) => r.status === "sent" || r.status === "delivered").length;
  const failedN = rows.filter((r) => r.status === "failed").length;
  const left = rows.filter((r) => r.status === "queued" || r.status === "sending").length;
  await update("sms_campaigns", `id=${eq(campaignId)}`, { sent: sentN, failed: failedN, ...left === 0 ? { status: "done" } : {} });
}
async function queueText(userId, threadId, body, opts = {}) {
  await insert("sms_messages", { user_id: userId, thread_id: threadId, campaign_id: opts.campaignId ?? null, direction: "out", body, status: "queued", agent: opts.agent ?? null }, { returning: false });
}

// supabase/functions/messages/handler.ts
var CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS"
};
var json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });
async function cronOk(req) {
  const k = req.headers.get("x-cron-key") ?? "";
  if (k.length < 16) return false;
  const row = (await select(`app_config?key=eq.cron_token&select=value`))[0];
  return !!row && row.value === k;
}
async function textingMode() {
  const row = (await select(`app_config?key=eq.texting_mode&select=value`).catch(() => []))[0];
  return row?.value === "line" ? "line" : "phone";
}
var NO_PLAN_NUMBER = "Your number comes with your plan. Start one in Settings, Plan & billing, then come back for it.";
var PHONE_MODE = "Texts go from your own phone right now. Use the Text button, and your phone sends it from your number.";
async function readiness(l) {
  if (!telnyxReady()) return { canSend: false, note: "Texting is being switched on. Your texts are saved and go out as soon as it is." };
  if (!env("TELNYX_CAMPAIGN_ID")) return { canSend: false, note: "Your number is waiting on carrier approval for business texting (10DLC). Until then carriers may block texts." };
  const a = await campaignAssignment(l.from_number).catch(() => null);
  const st = String(a?.status ?? "").toUpperCase();
  if (!a || a.error) return { canSend: false, note: "Your number isn't attached to the approved texting campaign yet. Carriers may block texts until it is." };
  if (/FAIL|REJECT/.test(st)) return { canSend: false, note: "Carrier approval for your number failed. AcqDesk support has to fix it before texts can go out." };
  if (st && !/ASSIGNED|ACTIVE|SUCCESS|COMPLETE/.test(st)) return { canSend: false, note: "Your number is being approved by the carriers (usually a few hours). Texts may be blocked until then." };
  return { canSend: true, note: null };
}
var one = (s, n = 80) => s == null ? null : String(s).trim().slice(0, n) || null;
async function rememberVoice(deskId, threadId, sent, fromDraft) {
  if (!fromDraft) return;
  try {
    const draft = (await select(`sms_messages?thread_id=${eq(threadId)}&status=eq.draft&agent=eq.envoy&select=id,body&order=created_at.desc&limit=1`))[0];
    const v = draft ? voiceEdit(draft.body, sent) : null;
    if (v) await insert("account_memory", { user_id: deskId, kind: "voice", content: v.content, facts: v.facts, source_table: "sms_messages", source_id: draft.id }, { returning: false });
  } catch {
  }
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
    if (action === "work") {
      if (await cronOk(req)) return json(await work(null));
      const uid = (await deskIdFrom(req))?.deskId;
      return uid ? json(await work(uid, 20)) : json({ error: "Not allowed." }, 403);
    }
    if (action === "health") {
      let profile = false, carrier = "";
      if (telnyxReady()) {
        try {
          profile = !!await messagingProfileId();
        } catch (e) {
          carrier = e instanceof TelnyxError ? `${e.status}` : "unreachable";
        }
      }
      const out = { apiKey: telnyxReady(), publicKey: !!env("TELNYX_PUBLIC_KEY"), campaignSet: !!env("TELNYX_CAMPAIGN_ID"), anthropic: !!env("ANTHROPIC_API_KEY"), profile, carrier };
      const phone = e164(String(b.phone ?? ""));
      if (phone && telnyxReady()) out.number = await numberHealth(phone).catch((e) => ({ error: e instanceof TelnyxError ? `${e.status} ${e.message}` : "unreachable" }));
      if (telnyxReady() && b.deep && await cronOk(req)) out.supply = await numberSupply();
      if (phone && telnyxReady() && b.deep && await cronOk(req)) out.deep = await doctor(phone);
      return json(out);
    }
    if (action === "release_numbers") {
      if (!await cronOk(req)) return json({ error: "Not allowed." }, 403);
      const on = (await select(`app_config?key=eq.release_lapsed_numbers&select=value`))[0]?.value === "true";
      if (!on || !telnyxReady()) return json({ released: 0, off: true });
      const due = await rpc("numbers_to_release", { p_limit: 50 });
      const out = [];
      for (const l of due ?? []) {
        try {
          const id = (await ownedNumber(l.from_number))?.id ?? null;
          if (id) await releaseNumber(id);
          await remove("sms_lines", `user_id=${eq(l.user_id)}&from_number=${eq(l.from_number)}`);
          out.push(`\u2026${l.from_number.slice(-4)} ${id ? "released" : "not at Telnyx; line removed"}`);
        } catch (e) {
          out.push(`\u2026${l.from_number.slice(-4)} ${e instanceof TelnyxError ? `${e.status} ${e.message}` : "failed"}`);
        }
      }
      return json({ released: out.filter((x) => x.endsWith("released")).length, results: out });
    }
    if (action === "repair") {
      if (!await cronOk(req)) return json({ error: "Not allowed." }, 403);
      const out = {};
      const pid = await messagingProfileId();
      const token = (await select(`app_config?key=eq.telnyx_webhook_token&select=value`))[0]?.value;
      if (pid && token) {
        out.webhook = await repairWebhook(pid, `${env("SUPABASE_URL")}/functions/v1/telnyx-hook?k=${token}`).then(() => "ok", (e) => e instanceof TelnyxError ? `${e.status} ${e.message}` : "unreachable");
      }
      if (env("TELNYX_CAMPAIGN_ID")) {
        const lines = await select(`sms_lines?provider=eq.telnyx&select=from_number`);
        out.assigned = await Promise.all(lines.map((l) => assignCampaign(l.from_number).then(() => `\u2026${l.from_number.slice(-4)} ok`, (e) => `\u2026${l.from_number.slice(-4)} ${e instanceof TelnyxError ? `${e.status} ${e.message}` : "unreachable"}`)));
      }
      return json(out);
    }
    const who = await deskIdFrom(req);
    if (!who) return json({ error: "Sign in again to use Messages." }, 401);
    const userId = who.deskId;
    if (who.deskId !== who.userId && ["get_number", "claim_number", "connect", "disconnect"].includes(action)) {
      return json({ error: "Only the account owner sets up the texting line." }, 403);
    }
    if (action !== "status") {
      const viewOnly = viewerRefusal(who);
      if (viewOnly) return viewOnly;
    }
    if (action === "status") {
      const l = await line(userId);
      const mode = await textingMode();
      if (!l) return json({ line: null, mode });
      if (mode === "phone") return json({ line: { provider: l.provider, from_number: l.from_number }, mode, canSend: false, note: null });
      const r = await readiness(l);
      const stuck = (await select(`sms_messages?user_id=${eq(userId)}&status=eq.failed&error_code=not.is.null&select=id&limit=50`)).length;
      return json({ line: { provider: l.provider, from_number: l.from_number }, mode, ...r, failedRecently: stuck });
    }
    if (action === "get_number") {
      if (!await hasAccess(userId)) return json({ error: NO_PLAN_NUMBER }, 402);
      const had = await line(userId);
      if (had && had.provider !== "telnyx") return json({ ok: true, provider: had.provider, fromNumber: had.from_number });
      if (!telnyxReady()) return json({ error: "Phone numbers aren't switched on yet. Try again soon." }, 503);
      const area = String(b.areaCode ?? "").replace(/\D/g, "").slice(0, 3) || null;
      const p = (await select(`profiles?id=${eq(userId)}&select=home_state,mode`))[0];
      const mine = `user_id=${eq(userId)}`;
      const r = await giveNumber(
        {
          line: async () => (await select(`sms_lines?${mine}&select=from_number,provider_number_id,voice_ready,created_at`))[0] ?? null,
          owned: async (n) => !!await ownedNumber(n),
          find: findNumbers,
          // the table holds one row per account and one per number, so a clash means it's already taken
          claim: (n) => insert("sms_lines", { user_id: userId, provider: "telnyx", from_number: n, ai_answer: p?.mode !== "homebuyer" }, { returning: false }).then(
            () => true,
            (e) => {
              if (e instanceof Error && e.message.includes(" 409 ")) return false;
              throw e;
            }
          ),
          drop: (n) => remove("sms_lines", `${mine}&from_number=${eq(n)}`),
          order: async (n) => (await orderNumber(n)).orderId,
          ordered: (n, id) => update("sms_lines", `${mine}&from_number=${eq(n)}`, { provider_number_id: id })
        },
        area,
        p?.home_state ?? null
      );
      if (!r.ok) {
        if (r.why === "blocked") console.error("number order blocked", r.detail);
        return r.why === "blocked" ? json({ error: "We can't hand out new numbers right now. Nothing was charged. Please try again later." }, 503) : json({ error: "No numbers available right now. Try another area code." }, 404);
      }
      if (r.fresh) await attachNumber(r.phone).catch(() => false);
      return json({ ok: true, provider: "telnyx", fromNumber: r.phone });
    }
    if (action === "claim_number") {
      if (!await hasAccess(userId)) return json({ error: NO_ACCESS }, 402);
      const phone = e164(String(b.phone ?? ""));
      if (!phone) return json({ error: "That phone number doesn't look right." }, 400);
      if (!telnyxReady()) return json({ error: "Texting numbers aren't switched on yet." }, 503);
      const taken = await select(`sms_lines?from_number=${eq(phone)}&select=user_id`);
      if (taken.length && taken[0].user_id !== userId) return json({ error: "That number is already in use." }, 409);
      const n = await ownedNumber(phone);
      if (!n) return json({ error: "That number isn't in AcqDesk's Telnyx account." }, 404);
      await remove("sms_lines", `user_id=${eq(userId)}`);
      await insert("sms_lines", { user_id: userId, provider: "telnyx", from_number: phone, provider_number_id: n.id }, { returning: false });
      if (env("TELNYX_CAMPAIGN_ID")) await assignCampaign(phone).catch(() => null);
      return json({ ok: true, provider: "telnyx", fromNumber: phone });
    }
    if (action === "send") {
      if (await textingMode() === "phone") return json({ error: PHONE_MODE, mode: "phone" }, 409);
      const raw = String(b.body ?? "").trim();
      if (!raw) return json({ error: "Write a message first." }, 400);
      if (raw.length > MAX_TEXT) return json({ error: `That's too long for a text (${raw.length} of ${MAX_TEXT} characters).` }, 400);
      let thread;
      if (b.threadId) {
        thread = (await select(`sms_threads?id=${eq(String(b.threadId))}&user_id=${eq(userId)}&select=*`))[0];
        if (thread && b.textOk && !thread.text_ok_at) {
          await update("sms_threads", `id=${eq(thread.id)}`, { text_ok_at: (/* @__PURE__ */ new Date()).toISOString() });
          thread.text_ok_at = (/* @__PURE__ */ new Date()).toISOString();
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
      if (!await line(userId)) return json({ error: "Get your texting number first, in Messages." }, 400);
      const body = withOptOut(raw, await firstOut(thread.id));
      await rememberVoice(userId, thread.id, raw, !!b.fromDraft);
      await remove("sms_messages", `thread_id=${eq(thread.id)}&status=eq.draft`).catch(() => null);
      await queueText(userId, thread.id, body, { agent: b.fromDraft ? "envoy" : null });
      const r = await work(userId, 5);
      const last = (await select(`sms_messages?thread_id=${eq(thread.id)}&direction=eq.out&status=neq.draft&select=id,status,error&order=created_at.desc&limit=1`))[0];
      return json({ ok: last?.status !== "failed", threadId: thread.id, status: last?.status ?? "queued", error: last?.status === "failed" ? last.error : null, addedOptOut: body !== raw, ...r });
    }
    if (action === "log_out") {
      const raw = String(b.body ?? "").trim();
      if (!raw) return json({ error: "Nothing to save." }, 400);
      if (raw.length > MAX_TEXT) return json({ error: "That's too long for a text." }, 400);
      let thread;
      if (b.threadId) thread = (await select(`sms_threads?id=${eq(String(b.threadId))}&user_id=${eq(userId)}&select=*`))[0];
      else {
        const phone = e164(String(b.phone ?? ""));
        if (!phone) return json({ error: "That phone number doesn't look right." }, 400);
        const contactId = typeof b.contactId === "string" && /^[0-9a-f-]{36}$/.test(b.contactId) ? b.contactId : null;
        const dealId = typeof b.dealId === "string" && /^[0-9a-f-]{36}$/.test(b.dealId) ? b.dealId : null;
        thread = await upsertThread(userId, phone, one(b.name), contactId, dealId, !!b.textOk);
      }
      if (!thread) return json({ error: "Conversation not found." }, 404);
      const now = (/* @__PURE__ */ new Date()).toISOString();
      await rememberVoice(userId, thread.id, raw, !!b.fromDraft);
      await remove("sms_messages", `thread_id=${eq(thread.id)}&status=eq.draft`).catch(() => null);
      await insert("sms_messages", { user_id: userId, thread_id: thread.id, direction: "out", body: raw, status: "sent", sent_at: now, agent: b.fromDraft ? "envoy" : null }, { returning: false });
      await update("sms_threads", `id=${eq(thread.id)}`, { last_at: now, last_preview: raw.slice(0, 140) });
      return json({ ok: true, threadId: thread.id });
    }
    if (action === "log_in") {
      const t = (await select(`sms_threads?id=${eq(String(b.threadId ?? ""))}&user_id=${eq(userId)}&select=*`))[0];
      if (!t) return json({ error: "Conversation not found." }, 404);
      const raw = String(b.body ?? "").trim();
      if (!raw) return json({ error: "Paste their reply first." }, 400);
      if (raw.length > MAX_TEXT) return json({ error: "That's longer than a text. Paste just their message." }, 400);
      const saved = await rpc("sms_record_inbound", { p_user: userId, p_from: t.phone, p_body: raw, p_provider_id: null, p_media: null, p_keyword: keyword(raw) });
      await update("sms_threads", `id=${eq(t.id)}`, { unread: 0 });
      if (saved.opted_out) return json({ ok: true, optedOut: true });
      const d = await makeDraft(t);
      return json({ ok: true, draft: d.draft, ai: d.ai });
    }
    if (action === "retry") {
      const m = (await select(`sms_messages?id=${eq(String(b.messageId ?? ""))}&user_id=${eq(userId)}&select=id,thread_id,status,direction`))[0];
      if (!m || m.direction !== "out") return json({ error: "Text not found." }, 404);
      if (m.status !== "failed") return json({ error: "That text isn't stuck." }, 400);
      const t = (await select(`sms_threads?id=${eq(m.thread_id)}&select=*`))[0];
      const why = t ? await allowed(t) : "Conversation not found.";
      if (why) return json({ error: why }, 400);
      await update("sms_messages", `id=${eq(m.id)}`, { status: "queued", error: null, error_code: null, attempts: 0, dialpad_id: null });
      const r = await work(userId, 5);
      const now = (await select(`sms_messages?id=${eq(m.id)}&select=status,error`))[0];
      return json({ ok: now?.status !== "failed", status: now?.status, error: now?.status === "failed" ? now.error : null, ...r });
    }
    if (action === "text_ok") {
      const t = (await select(`sms_threads?id=${eq(String(b.threadId ?? ""))}&user_id=${eq(userId)}&select=*`))[0];
      if (!t) return json({ error: "Conversation not found." }, 404);
      if (t.opted_out) return json({ error: "They replied STOP. Only they can turn texts back on, by texting START." }, 400);
      await update("sms_threads", `id=${eq(t.id)}`, { text_ok_at: b.on === false ? null : (/* @__PURE__ */ new Date()).toISOString() });
      return json({ ok: true });
    }
    if (action === "approve") {
      if (await textingMode() === "phone") return json({ error: PHONE_MODE, mode: "phone" }, 409);
      const campaign = (await select(`sms_campaigns?id=${eq(String(b.campaignId ?? ""))}&user_id=${eq(userId)}&select=id,body,deal_id,status`))[0];
      if (!campaign) return json({ error: "Blast not found." }, 404);
      if (campaign.status !== "draft") return json({ error: "This blast was already sent." }, 400);
      if (!await line(userId)) return json({ error: "Get your texting number first, in Messages." }, 400);
      const ids = (Array.isArray(b.contactIds) ? b.contactIds : []).map(String).filter((x) => /^[0-9a-f-]{36}$/.test(x)).slice(0, 2e3);
      if (!ids.length) return json({ error: "Pick who gets it." }, 400);
      const contacts = await select(`buyer_contacts?user_id=${eq(userId)}&id=in.(${ids.join(",")})&select=id,name,phone,opted_in,do_not_contact`);
      if (campaign.body.length > MAX_TEXT - 30) return json({ error: "That blast is too long for a text. Trim it a little." }, 400);
      const text = hasOptOut(campaign.body) ? campaign.body : `${campaign.body}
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
        await queueText(userId, t.id, text, { campaignId: campaign.id, agent: "envoy" });
        queued++;
      }
      await update("sms_campaigns", `id=${eq(campaign.id)}`, { status: queued ? "sending" : "done", recipients: queued, approved_at: (/* @__PURE__ */ new Date()).toISOString() });
      const r = queued ? await work(userId, 20) : { sent: 0, failed: 0, retrying: 0 };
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
