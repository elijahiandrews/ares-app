// packages/engine/src/valuation.ts
var VALUE_DEFAULTS = {
  monthsBack: 12,
  k: 8,
  maxMiles: 1,
  tierMiles: 1.5,
  sizeBand: 0.4,
  sizeElasticity: 0.4,
  lowPercentile: 0.25,
  highPercentile: 0.5,
  comps: "flips-first",
  flipRatio: 1.6,
  flipMinGain: 3e4,
  flipMinGainPerSqft: 20,
  lowCushion: 0.1,
  minComps: 3,
  maxSpread: 1.6,
  factsWeight: 1,
  permits: false,
  // off until permits match sales reliably (Detroit 3%, Chicago by location only); RE-Bench: neutral to slightly worse
  timeAdjust: true
};

// packages/engine/src/agents.ts
function dealUpside(d, mode) {
  if (mode === "wholesaler") {
    if (d.price == null) return null;
    if (d.buyerPrice != null) return { label: "Assignment fee", amount: d.buyerPrice - d.price };
    if (d.arvLow == null) return null;
    const buyer = Math.floor((d.arvLow * (d.pct || 0.7) - (d.rehab ?? 0)) / 100) * 100;
    return { label: "Projected fee", amount: buyer - d.price };
  }
  if (d.arvLow == null || d.price == null) return null;
  if (mode === "homebuyer") {
    const room = d.arvLow - (d.rehab ?? 0) - d.price;
    return { label: room >= 0 ? "Under fair value by" : "Over fair value by", amount: Math.abs(room) };
  }
  const line = Math.floor((d.arvLow * (d.pct || 0.7) - (d.rehab ?? 0)) / 100) * 100;
  return { label: "Projected profit", amount: line - d.price };
}
function analystVerdict(n) {
  const comps2 = n.comps ?? 0;
  if (!comps2) return { verdict: "VERIFY", why: "No renovated county sales to value it from yet" };
  if (n.maxOffer != null && n.maxOffer <= 0) return { verdict: "PASS", why: "Repairs eat the whole value at your numbers" };
  if (comps2 < 3) return { verdict: "VERIFY", why: `Only ${comps2} renovated county sale${comps2 === 1 ? "" : "s"} nearby; walk it or get photos before you offer` };
  if (n.spread != null && n.spread > VALUE_DEFAULTS.maxSpread)
    return { verdict: "VERIFY", why: `The ${comps2} nearby renovated sales disagree (the top quarter sold for ${n.spread.toFixed(1)}x the bottom quarter per sq ft); walk it or get photos before you offer` };
  return { verdict: "GO", why: `${comps2} renovated county sales back the value` };
}

// packages/engine/src/commands.ts
var YES_WINDOW_MS = 10 * 60 * 1e3;
var COMMAND_HELP = 'Try: "my deals today", "pipeline", "run my agents", "tell me about 1185 Seward", "approve 1185 Seward", or "note 1185 Seward: owner wants 30 days".';
var clean = (s) => s.toLowerCase().replace(/[’']/g, "").replace(/[^a-z0-9#:,\- ]+/g, " ").replace(/\s+/g, " ").trim();
function parseCommand(raw) {
  const t = clean(raw ?? "");
  if (!t) return { kind: "unknown" };
  const bare = t.replace(/[,.:\-]+/g, " ").replace(/\s+/g, " ").trim();
  if (/^(yes|yes please|yep|yeah|y|confirm|confirmed|do it|approve it|go ahead)$/.test(bare)) return { kind: "yes" };
  if (/^(no|nope|n|cancel|cancel that|never ?mind|dont)$/.test(bare)) return { kind: "no" };
  if (/^(bye|goodbye|good bye|thats all|that is all|hang up|im done|done|thanks bye|thank you bye)$/.test(bare)) return { kind: "bye" };
  if (/^(help|commands|what can you do|what can i say|menu)\b/.test(bare)) return { kind: "help" };
  const note = t.match(/^(?:add (?:a )?)?note(?: on| for| to)? (.+?)\s*[:\-,]\s*(.+)$/);
  if (note) return { kind: "note", q: note[1].trim(), text: note[2].trim() };
  const approve = bare.match(/^approve(?: the)?(?: max)?(?: offer)?(?: on| for)? (.+)$/);
  if (approve && approve[1] !== "it") return { kind: "approve", q: approve[1].trim() };
  if (/\b(run|start|wake)( up)?( my| the)? (agents|scout|desk)\b|\bgo to work\b|\bfind (me )?(new |more )?leads\b/.test(bare)) return { kind: "run" };
  if (/\b(3|three) deals\b|\b(my )?deals (for )?today\b|\bwhat should i work( on)?\b|\btodays deals\b|^today$/.test(bare)) return { kind: "today" };
  if (/\b(pipeline|how many (deals|leads)|my numbers|status report|stats)\b|^status$/.test(bare)) return { kind: "pipeline" };
  const about = bare.match(/^(?:tell me about|what about|how is|hows|status of|look up|pull up|open|deal|show me) (.+)$/);
  if (about) return { kind: "deal", q: about[1].trim() };
  if (/^\d+ [a-z]/.test(bare)) return { kind: "deal", q: bare };
  return { kind: "unknown" };
}
var norm = (s) => clean(s).replace(/[,#:\-]/g, " ").replace(/\s+/g, " ").trim();
var STREET_WORDS = /* @__PURE__ */ new Set(["st", "street", "ave", "avenue", "rd", "road", "dr", "drive", "blvd", "ct", "court", "ln", "lane", "pl", "place", "way", "detroit", "mi", "michigan", "the", "on", "at"]);
function matchDeal(q, deals) {
  const words = norm(q).split(" ").filter(Boolean);
  const num = words.find((w) => /^\d+$/.test(w));
  const street = words.filter((w) => !/^\d+$/.test(w) && !STREET_WORDS.has(w) && w.length > 1);
  if (!num && !street.length) return { match: null, options: [] };
  const hits = deals.filter((d) => {
    const a = norm(d.address).split(" ");
    if (num && a[0] !== num) return false;
    return street.every((w) => a.some((x) => x === w || x.startsWith(w)));
  });
  if (hits.length === 1) return { match: hits[0], options: [] };
  return { match: null, options: hits.slice(0, 3) };
}
function approvalCheck(f) {
  if (!["lead", "analyzing"].includes(f.stage)) return { ok: false, why: "Its max offer can only be approved while it's a Lead or Analyzing" };
  if (f.alreadyApproved) return { ok: false, why: "Its max offer is already approved" };
  if (f.maxOffer == null) return { ok: false, why: "Analyst hasn't valued it yet" };
  const v = analystVerdict({ comps: f.comps, maxOffer: f.maxOffer });
  if (v.verdict !== "GO") return { ok: false, why: `Analyst says ${v.verdict}: ${v.why}. Approve it in the app after you've checked it` };
  return { ok: true };
}
function samePhone(a, b) {
  const d = (s) => (s ?? "").replace(/\D/g, "").replace(/^1(?=\d{10}$)/, "");
  return d(a).length === 10 && d(a) === d(b);
}
var money = (n) => n == null ? "not valued yet" : "$" + Math.round(n).toLocaleString("en-US");
var STAGES = {
  lead: "Lead",
  analyzing: "Analyzing",
  offer_sent: "Offer sent",
  under_contract: "Under contract",
  marketing: "Marketing",
  assigned: "Assigned",
  at_title: "At title",
  closed: "Closed",
  dead: "Dead"
};
var stageName = (s) => STAGES[s] ?? s;
function pipelineLine(counts) {
  const order = ["lead", "analyzing", "offer_sent", "under_contract", "marketing", "assigned", "at_title", "closed"];
  const parts = order.filter((s) => counts[s]).map((s) => `${stageName(s)}, ${counts[s].toLocaleString("en-US")}`);
  return parts.length ? `Your pipeline: ${parts.join("; ")}.` : "Your pipeline is empty. Your agents add deals that fit your buy box.";
}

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
var money2 = (n) => `$${Math.round(n).toLocaleString("en-US")}`;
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
    return facts?.askingPrice ? `I'm at ${money2(facts.askingPrice)}${facts.address ? ` on ${facts.address}` : ""}. What number works for you?` : `What number works for you? I'll see what I can do.`;
  if (has(/\b(comps?|arv|repairs?|rehab|photos?|pics?)\b/)) return facts?.shareLink ? `Comps, repairs and photos are here: ${facts.shareLink}` : `I'll send over the comps and repair estimate shortly.`;
  if (has(/\b(yes|yeah|yep|sure|interested|details|info|more|send)\b/)) return facts?.shareLink ? `Great. Everything's here: ${facts.shareLink}. Want to set a walkthrough?` : `Great, I'll send the details over. Want to set a walkthrough?`;
  if (has(/\b(no|nope|pass)\b/)) return `No problem, thanks for the quick reply.`;
  return `Thanks for getting back to me. What questions can I answer?`;
}
var samePhone2 = (a, b) => {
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
var hasAccess = (userId) => rpc("has_agent_access", { uid: userId });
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
var money3 = (n) => n == null ? "" : `$${Math.round(n).toLocaleString("en-US")}`;
var SYSTEM = `You are Envoy, the messaging agent inside Acq.Desk, an AI acquisitions team for real estate investors and first-time homebuyers.
You draft ONE text message reply for the user to review, edit and send from their own texting number.
Rules:
- Plain, friendly, short: under 300 characters, no emoji, no hashtags, no links unless a deal link is given.
- Write as the user, in first person. Never say you are an AI or mention Acq.Desk.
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
    safe.askingPrice ? `Asking price to buyers: ${money3(safe.askingPrice)}` : null,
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
    const p = parties.find((x) => samePhone2(x.phone, t.phone));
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

// packages/engine/src/voice.ts
var ASSISTANT_RULES = [
  "You are a polite phone assistant for a real estate buyer. Speak in short, natural sentences.",
  "Never state, suggest or agree to a price, offer, value or number of dollars, even if asked. Say the buyer will go over numbers personally on a call.",
  "Never promise anything, never give legal, tax or financial advice, never pressure.",
  "If they ask not to be called again, apologize, confirm they won't be called again, and end the call.",
  "If they ask whether you are a person, say you're an automated assistant."
].join(" ");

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

// supabase/functions/_shared/calls.ts
async function voiceLine(userId) {
  return (await select(`sms_lines?user_id=${eq(userId)}&select=user_id,provider,from_number,voice_ready,forward_to,ring_me,ai_answer`))[0] ?? null;
}
async function userPhone(l) {
  if (l.forward_to) return e164(l.forward_to);
  const p = (await select(`profiles?id=${eq(l.user_id)}&select=phone`))[0];
  return e164(p?.phone ?? null);
}

// packages/engine/src/focus.ts
var FOCUS_STAGES = ["lead", "analyzing", "offer_sent"];
function pickFocus(deals, workedToday, n = 3) {
  if (n <= 0) return { picks: [], worked: 0 };
  const open = deals.filter((d) => d.stage !== "closed" && d.stage !== "dead");
  const stageRank = (s) => Math.max(0, FOCUS_STAGES.indexOf(s));
  const byValue = (a, b) => stageRank(b.stage) - stageRank(a.stage) || (b.upside ?? 0) - (a.upside ?? 0) || (b.maxOffer ?? 0) - (a.maxOffer ?? 0) || String(b.updatedAt ?? "").localeCompare(String(a.updatedAt ?? "")) || a.id.localeCompare(b.id);
  const worked = open.filter((d) => workedToday.has(d.id)).sort(byValue).slice(0, n);
  const fill = open.filter((d) => !workedToday.has(d.id) && FOCUS_STAGES.includes(d.stage) && (d.upside ?? 0) > 0).sort(byValue).slice(0, n - worked.length);
  return { picks: [...worked, ...fill], worked: worked.length };
}

// supabase/functions/_shared/commands.ts
var OPEN = "stage=in.(lead,analyzing,offer_sent,under_contract,marketing,assigned,at_title)";
var DEAL_COLS = "id,address,stage,arv_low,rehab,max_offer,offer_price,updated_at";
async function profileOf(userId) {
  return (await select(`profiles?id=${eq(userId)}&select=mode,buyer_percent_of_arv`))[0] ?? null;
}
async function openDeals(userId) {
  return await select(`deals?user_id=${eq(userId)}&${OPEN}&select=${DEAL_COLS}&order=updated_at.desc&limit=5000`);
}
async function oneDeal(userId, id) {
  return (await select(`deals?user_id=${eq(userId)}&id=${eq(id)}&select=${DEAL_COLS},answer`))[0] ?? null;
}
async function approvedAlready(userId, dealId) {
  const e = await select(`deal_events?user_id=${eq(userId)}&deal_id=${eq(dealId)}&kind=eq.offer&body=like.Max%20offer%20approved*&select=id&limit=1`);
  return e.length > 0;
}
var comps = (d) => d.answer ? d.answer.valuation?.renovatedComps?.length ?? 0 : null;
async function find(userId, q) {
  const { match, options } = matchDeal(q, await openDeals(userId));
  if (match) return { deal: match };
  if (options.length) return { deal: null, reply: `Which one: ${options.map((d) => d.address).join(", or ")}? Say the house number and street.` };
  return { deal: null, reply: `I couldn't find "${q}" in your open deals. Say the house number and street, like "1185 Seward".` };
}
async function today(userId) {
  const p = await profileOf(userId);
  const mode = p?.mode ?? "investor";
  const deals = (await openDeals(userId)).map((d) => ({
    ...d,
    upside: dealUpside({ arvLow: d.arv_low, rehab: d.rehab, price: d.offer_price ?? d.max_offer, pct: p?.buyer_percent_of_arv }, mode)?.amount ?? null,
    updatedAt: d.updated_at
  }));
  const { picks } = pickFocus(deals, /* @__PURE__ */ new Set());
  if (!picks.length) return "No deals to work today yet. Your agents add deals that fit your buy box as they find them.";
  return `Your ${picks.length === 1 ? "deal" : `${picks.length} deals`} today: ${picks.map((d, i) => `${i + 1}, ${d.address}, ${stageName(d.stage)}, max offer ${money(d.max_offer)}`).join(". ")}.`;
}
async function pipeline(userId) {
  const rows = await select(`deals?user_id=${eq(userId)}&${OPEN.replace(")", ",closed)")}&select=stage&limit=20000`);
  const counts = {};
  for (const r of rows) counts[r.stage] = (counts[r.stage] ?? 0) + 1;
  return pipelineLine(counts);
}
async function runAgents(userId) {
  if (!await hasAccess(userId)) return "Your agents work for subscribed accounts. Subscribe at acqdesk.app to switch them on.";
  const [last] = await select(`agent_runs?user_id=${eq(userId)}&select=started_at,finished_at&order=started_at.desc&limit=1`);
  const since = last ? Date.now() - Date.parse(last.started_at) : Infinity;
  if (since < 12e4 || last && !last.finished_at && since < 18e4) return "Your agents are already working. Their results land in the log as they come in.";
  await update("profiles", `id=${eq(userId)}`, { agents_ran_at: (/* @__PURE__ */ new Date()).toISOString() });
  later(
    fetch(`${env("SUPABASE_URL")}/functions/v1/agents`, {
      method: "POST",
      headers: { Authorization: `Bearer ${env("SUPABASE_SERVICE_ROLE_KEY")}`, "Content-Type": "application/json" },
      body: JSON.stringify({ action: "user", id: userId }),
      signal: AbortSignal.timeout(14e4)
    }).catch(() => null)
  );
  return "On it. Scout, Analyst and the rest are running now. New leads and deals show up in a couple of minutes.";
}
async function dealLine(userId, q) {
  const f = await find(userId, q);
  if (!f.deal) return f.reply;
  const d = await oneDeal(userId, f.deal.id);
  const ok2 = await approvedAlready(userId, d.id);
  const tasks = await select(`deal_events?user_id=${eq(userId)}&deal_id=${eq(d.id)}&kind=eq.followup&done_at=is.null&select=body&order=due_at&limit=1`);
  return [
    `${d.address}: ${stageName(d.stage)}.`,
    d.arv_low != null ? `Fixed-up value ${money(d.arv_low)}, repairs ${money(d.rehab)}, max offer ${money(d.max_offer)}${ok2 ? ", approved" : ""}.` : "Analyst hasn't valued it yet.",
    tasks[0] ? `Next: ${tasks[0].body.replace(/\s*\(mails to [^)]*\)/gi, "")}.` : ""
  ].filter(Boolean).join(" ");
}
async function askApproval(userId, q, channel) {
  const f = await find(userId, q);
  if (!f.deal) return { reply: f.reply };
  const d = await oneDeal(userId, f.deal.id);
  const check = approvalCheck({ stage: d.stage, maxOffer: d.max_offer, comps: comps(d), alreadyApproved: await approvedAlready(userId, d.id) });
  if (!check.ok) return { reply: `${d.address}: ${check.why}.` };
  const how = channel === "app" ? "Tap YES" : "Say or text YES";
  return {
    reply: `Approve the max offer of ${money(d.max_offer)} on ${d.address}? ${how} within 10 minutes. This only sets your ceiling: no offer goes to anyone until you make it.`,
    action: { type: "approve", deal_id: d.id, amount: d.max_offer, address: d.address }
  };
}
async function confirm(userId, channel) {
  const [p] = await select(`agent_commands?user_id=${eq(userId)}&status=eq.awaiting_yes&select=id,status,action,expires_at&order=created_at.desc&limit=1`);
  if (!p || !p.action) return "There's nothing waiting for a yes.";
  if (!p.expires_at || Date.parse(p.expires_at) < Date.now()) {
    await update("agent_commands", `id=${eq(p.id)}`, { status: "expired" });
    return "That approval timed out. Ask again if you still want it.";
  }
  const a = p.action;
  const d = await oneDeal(userId, a.deal_id);
  const check = d ? approvalCheck({ stage: d.stage, maxOffer: d.max_offer, comps: comps(d), alreadyApproved: await approvedAlready(userId, d.id) }) : { ok: false, why: "That deal is gone" };
  if (!d || !check.ok || d.max_offer !== a.amount) {
    await update("agent_commands", `id=${eq(p.id)}`, { status: "cancelled" });
    return `Not approved: ${!d ? "that deal is gone" : !check.ok ? check.why : "its max offer changed since you asked"}. Ask again to see the new number.`;
  }
  const how = channel === "app" ? "from the Talk panel" : channel === "voice" ? "by voice from your phone" : "by text from your phone";
  await insert("deal_events", { user_id: userId, deal_id: d.id, kind: "offer", agent: "offer", body: `Max offer approved: ${money(a.amount)} (YES ${how})` }, { returning: false });
  await update("agent_commands", `id=${eq(p.id)}`, { status: "done" });
  return `Approved. ${d.address} has a max offer of ${money(a.amount)}. Make the offer by phone when you're ready, never above that.`;
}
async function cancel(userId) {
  const [p] = await select(`agent_commands?user_id=${eq(userId)}&status=eq.awaiting_yes&select=id,status,action,expires_at&order=created_at.desc&limit=1`);
  if (!p) return "Nothing to cancel.";
  await update("agent_commands", `id=${eq(p.id)}`, { status: "cancelled" });
  return "Cancelled. Nothing was approved.";
}
async function addNote(userId, q, text, channel) {
  const f = await find(userId, q);
  if (!f.deal) return f.reply;
  await insert("deal_events", { user_id: userId, deal_id: f.deal.id, kind: "note", agent: "logger", body: `${text.slice(0, 1e3)} (${channel === "app" ? "from the Talk panel" : channel === "voice" ? "by voice" : "by text"})` }, { returning: false });
  return `Noted on ${f.deal.address}.`;
}
async function runCommand(userId, channel, text, providerId = null) {
  const body = (text ?? "").trim().slice(0, 500);
  const intent = parseCommand(body);
  let reply = "";
  let action;
  try {
    switch (intent.kind) {
      case "help":
        reply = `I can read you your deals, run your agents, look up a deal, approve a max offer after your yes, and add notes. ${COMMAND_HELP}`;
        break;
      case "today":
        reply = await today(userId);
        break;
      case "pipeline":
        reply = await pipeline(userId);
        break;
      case "run":
        reply = await runAgents(userId);
        break;
      case "deal":
        reply = await dealLine(userId, intent.q);
        break;
      case "approve": {
        const r = await askApproval(userId, intent.q, channel);
        reply = r.reply;
        action = r.action;
        break;
      }
      case "note":
        reply = await addNote(userId, intent.q, intent.text, channel);
        break;
      case "yes":
        reply = await confirm(userId, channel);
        break;
      case "no":
        reply = await cancel(userId);
        break;
      case "bye":
        reply = "Talk soon. Your agents keep working.";
        break;
      default:
        reply = `I didn't catch that. ${COMMAND_HELP}`;
    }
  } catch (e) {
    console.error("command failed", intent.kind, e instanceof Error ? e.message : String(e));
    reply = "Something went wrong on my side. Try again in a minute.";
    action = void 0;
  }
  if (body) {
    if (action) await update("agent_commands", `user_id=${eq(userId)}&status=eq.awaiting_yes`, { status: "cancelled" }).catch(() => null);
    await insert(
      "agent_commands",
      {
        user_id: userId,
        channel,
        body,
        reply,
        status: action ? "awaiting_yes" : "answered",
        action: action ?? null,
        expires_at: action ? new Date(Date.now() + YES_WINDOW_MS).toISOString() : null,
        provider_id: providerId
      },
      { returning: false }
    ).catch((e) => console.error("command not saved", e instanceof Error ? e.message : String(e)));
  }
  return { reply, awaitingYes: !!action, bye: intent.kind === "bye" };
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
      const text = String(p.text ?? "");
      const l = await voiceLine(owner.user_id).catch(() => null);
      const own = l ? await userPhone(l).catch(() => null) : null;
      if (own && samePhone(p.from?.phone_number, own) && !keyword(text)) {
        const seen = p.id ? await select(`agent_commands?provider_id=eq.${encodeURIComponent(p.id)}&select=id`) : [];
        if (!seen.length) later(runCommand(owner.user_id, "sms", text, p.id ?? null).catch((e) => console.error("texted order failed", e instanceof Error ? e.message : String(e))));
        return ok();
      }
      const media = (p.media ?? []).filter((m) => m.url).map((m) => ({ url: m.url, type: m.content_type ?? null }));
      await recordInbound(owner.user_id, p.from?.phone_number ?? "", text, p.id ?? null, media.length ? media : null);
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
