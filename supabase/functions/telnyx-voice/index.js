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

// packages/engine/src/voice.ts
var RECORDED = "This call is recorded.";
var b64e = (s) => btoa(String.fromCharCode(...new TextEncoder().encode(s)));
var b64d = (s) => new TextDecoder().decode(Uint8Array.from(atob(s), (ch) => ch.charCodeAt(0)));
var encodeState = (s) => b64e(JSON.stringify(s));
function decodeState(raw) {
  if (!raw) return null;
  try {
    const j = JSON.parse(b64d(raw));
    if (typeof j.c === "string" && /^[0-9a-f-]{36}$/.test(j.c) && typeof j.l === "string" && ["u", "p", "i", "f", "a", "d"].includes(j.l)) return { c: j.c, l: j.l };
  } catch {
  }
  return null;
}
var firstName = (n) => n ? n.trim().split(/\s+/)[0] : "";
var sayNumber = (p) => {
  const d = p.replace(/\D/g, "").replace(/^1(?=\d{10}$)/, "");
  return d.length === 10 ? `${d.slice(0, 3)} ${d.slice(3, 6)} ${d.slice(6)}` : d.split("").join(" ");
};
var bridgePrompt = (name) => `Acq. Desk. Press 1 to call ${firstName(name) || "your contact"} now. ${RECORDED}`;
var inboundPrompt = (callerName, callerPhone, about) => `Call for you from ${callerName || sayNumber(callerPhone)}${about ? `, about ${about}` : ""}. Press 1 to answer. ${RECORDED}`;
var holdLine = (ownerName2) => `Thanks for calling${firstName(ownerName2) ? ` ${firstName(ownerName2)}` : ""}. ${RECORDED} One moment while I connect you.`;
var partyNotice = RECORDED;
var ASSISTANT_RULES = [
  "You are a polite phone assistant for a real estate buyer. Speak in short, natural sentences.",
  "Never state, suggest or agree to a price, offer, value or number of dollars, even if asked. Say the buyer will go over numbers personally on a call.",
  "Never promise anything, never give legal, tax or financial advice, never pressure.",
  "If they ask not to be called again, apologize, confirm they won't be called again, and end the call.",
  "If they ask whether you are a person, say you're an automated assistant."
].join(" ");
function gatherSchema(purpose) {
  const base2 = {
    caller_name: { type: "string", description: "The person's name." },
    do_not_call: { type: "boolean", description: "True if they asked not to be called again." },
    ok_to_call_back: { type: "boolean", description: "True if they want a call back or agreed to be called again." },
    ok_to_text: { type: "boolean", description: "True if they said it's OK to text them." },
    best_time: { type: "string", description: "The best day and time to call them back." }
  };
  if (purpose === "intake")
    return {
      type: "object",
      properties: {
        ...base2,
        reason: { type: "string", enum: ["selling", "buying", "returning_call", "other"], description: "Why they called." },
        property_address: { type: "string", description: "Street address of the property, with city if given." },
        condition: { type: "string", description: "Condition of the property in their words (repairs needed, vacant, rented)." },
        timeline: { type: "string", description: "How soon they want to sell or move." },
        motivation: { type: "string", description: "Why they want to sell, in their words." },
        their_price: { type: "string", description: "A price THEY mentioned wanting, if any. Never suggest one." },
        message: { type: "string", description: "Anything else they want passed on." }
      },
      required: ["caller_name", "reason", "ok_to_call_back"]
    };
  if (purpose === "schedule")
    return {
      type: "object",
      properties: { ...base2, walkthrough_time: { type: "string", description: "A day and time that works for them to show the property." }, access_notes: { type: "string", description: "How to get in (lockbox, tenant, they'll be there)." } },
      required: ["walkthrough_time"]
    };
  return {
    type: "object",
    properties: {
      ...base2,
      still_interested: { type: "boolean", description: "True if they are still interested in selling." },
      update: { type: "string", description: "Any change since the last conversation (condition, timing, other offers)." }
    },
    required: ["still_interested"]
  };
}
function assistantGreeting(purpose, owner, them, address) {
  const who = firstName(owner) ? `${firstName(owner)}'s` : "the buyer's";
  const hi = firstName(them) ? `Hi ${firstName(them)}, this` : "Hi, this";
  const place = address ? ` about ${address}` : "";
  if (purpose === "intake") return `Hi, you've reached ${who} office. I'm an automated assistant and ${RECORDED.toLowerCase()} ${firstName(owner) || "They"} can't pick up right now. Can I get your name and what you're calling about?`;
  if (purpose === "schedule") return `${hi} is ${who} automated assistant calling${place}. ${RECORDED} I'd like to set up a time to see the house. What day and time works for you?`;
  return `${hi} is ${who} automated assistant following up${place}. ${RECORDED} Are you still thinking about selling?`;
}
function assistantClosing(purpose, owner) {
  const o = firstName(owner) || "They";
  if (purpose === "schedule") return `Thank you. ${o} will confirm the time with you. Goodbye.`;
  return `Thank you. I'll pass this along and ${o} will get back to you soon. Goodbye.`;
}
var voicemailFor = (owner, callback, address) => `Hi, this is ${firstName(owner) ? `${firstName(owner)}'s` : "a"} automated assistant${address ? ` calling about ${address}` : ""}. Please call back at ${sayNumber(callback)} when you have a minute. Thank you.`;
function assistantInstructions(purpose, owner, address) {
  const job = purpose === "intake" ? "Someone called and the owner couldn't pick up. Find out who they are, why they called, and if it's about a property: the address, condition, timeline, why they want to sell, and the best time for a call back. Ask one question at a time." : purpose === "schedule" ? `Set up a time to see the property${address ? ` at ${address}` : ""}, and ask how to get in.` : `Check in about the property${address ? ` at ${address}` : ""}: are they still interested in selling, has anything changed, and when is a good time for ${firstName(owner) || "the buyer"} to call.`;
  return `${ASSISTANT_RULES} ${job}`;
}
var DNC_RE = /\b(stop calling|don'?t call( me)?( again| anymore)?|do not call|take me off|remove (me|my number)|quit calling|lose my number)\b/i;
var askedNotToCall = (text) => DNC_RE.test(text);
function classifyCall(status, lines, gathered) {
  if (status === "no_answer" || status === "busy" || status === "canceled" || status === "failed") return "no_answer";
  if (status === "voicemail") return "voicemail";
  const them = lines.filter((l) => l.who === "them").map((l) => l.text).join(" ");
  if (gathered?.do_not_call === true || askedNotToCall(them)) return "do_not_call";
  if (/\b(wrong number|you have the wrong|no one by that name|nobody here by that name)\b/i.test(them)) return "wrong_number";
  if (/\b(not interested|no thanks|not selling|already sold|it'?s sold|not for sale)\b/i.test(them) || gathered?.still_interested === false) return "not_interested";
  if (/\b(we have a deal|you('ve)? got a deal|i accept|i'?ll (take|accept) (it|that|your offer)|let'?s do it|sounds good,? let'?s (do|go))\b/i.test(them)) return "accepted";
  if (/\b(call (me )?back|call later|try me (later|tomorrow)|busy right now|not a good time)\b/i.test(them) || gathered?.best_time && !gathered?.still_interested) return "callback";
  if (gathered?.still_interested === true || gathered?.reason === "selling" || /\b(interested|want to sell|looking to sell|thinking about selling|how much|what would you (pay|offer))\b/i.test(them)) return "interested";
  if (gathered?.ok_to_call_back === true) return "callback";
  return "unclear";
}
var minutes = (s) => s == null ? "" : s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, "0")}s`;
var clip = (s, n) => s.length > n ? `${s.slice(0, n - 1).trimEnd()}\u2026` : s;
function gatheredLines(g) {
  if (!g) return [];
  const labels = {
    caller_name: "Name",
    reason: "Calling about",
    property_address: "Property",
    condition: "Condition",
    timeline: "Timeline",
    motivation: "Why selling",
    their_price: "Price they mentioned",
    best_time: "Best time to call",
    walkthrough_time: "Walkthrough",
    access_notes: "Access",
    update: "Update",
    message: "Message"
  };
  const out = [];
  for (const [k, label] of Object.entries(labels)) {
    const v = g[k];
    if (typeof v === "string" && v.trim()) out.push(`${label}: ${clip(v.trim().replace(/_/g, " "), 160)}`);
  }
  if (g.still_interested === true) out.push("Still interested in selling");
  if (g.still_interested === false) out.push("Not interested anymore");
  if (g.ok_to_text === true) out.push("OK to text");
  return out;
}
var OUTCOME_WORDS = {
  do_not_call: "They asked not to be called again (added to your do-not-call list).",
  wrong_number: "Wrong number.",
  accepted: "They sounded ready to accept. Confirm the price, then tap OFFER ACCEPTED on the deal.",
  not_interested: "Not interested.",
  callback: "They want a call back.",
  interested: "Interested.",
  voicemail: "Went to voicemail.",
  no_answer: "No answer.",
  unclear: ""
};
function callSummary(c) {
  const who = c.name || "them";
  const head = c.kind === "inbound" ? c.status === "assistant" || c.gathered ? `${who} called; your assistant took the call${c.durationS ? ` (${minutes(c.durationS)})` : ""}.` : c.status === "completed" || c.status === "in_progress" ? `${who} called; you talked${c.durationS ? ` for ${minutes(c.durationS)}` : ""}.` : `Missed call from ${who}.` : c.kind === "ai" ? `Your assistant called ${who}${c.durationS ? ` (${minutes(c.durationS)})` : ""}.` : c.status === "completed" ? `Called ${who}${c.durationS ? ` (${minutes(c.durationS)})` : ""}.` : `Called ${who}: ${c.status === "busy" ? "busy" : c.status === "voicemail" ? "voicemail" : c.status === "canceled" ? "you didn't connect" : c.status === "failed" ? "the call didn't go through" : "no answer"}.`;
  const facts = gatheredLines(c.gathered);
  const said = c.lines.filter((l) => l.who === "them").map((l) => l.text.trim()).filter(Boolean);
  const gist = !facts.length && said.length ? `They said: "${clip(said.slice(0, 3).join(" "), 220)}"` : "";
  return [head, ...facts, gist, OUTCOME_WORDS[c.outcome]].filter(Boolean).join("\n");
}
function callFollowup(outcome, name, kind) {
  const who = name || "them";
  switch (outcome) {
    case "accepted":
      return { body: `${who} sounded ready to accept. Confirm the price and tap OFFER ACCEPTED`, inHours: 0 };
    case "callback":
    case "interested":
      return { body: kind === "bridge" ? `Follow up with ${who}` : `Call ${who} back`, inHours: kind === "bridge" ? 48 : 2 };
    case "no_answer":
    case "voicemail":
      return kind === "inbound" ? { body: `Call ${who} back (missed call)`, inHours: 1 } : { body: `Try ${who} again`, inHours: 48 };
    case "unclear":
      return kind === "inbound" ? { body: `Call ${who} back`, inHours: 2 } : null;
    default:
      return null;
  }
}
function hangupStatus(cause, answered) {
  if (answered) return "completed";
  const c = String(cause ?? "").toLowerCase();
  if (c.includes("busy")) return "busy";
  if (c === "originator_cancel") return "canceled";
  if (c.includes("unallocated") || c === "not_found" || c.includes("invalid")) return "failed";
  return "no_answer";
}
function linesFromHistory(history) {
  if (!Array.isArray(history)) return [];
  return history.map((m) => m).filter((m) => (m.role === "user" || m.role === "assistant") && typeof m.content === "string" && m.content.trim()).map((m) => ({ who: m.role === "user" ? "them" : "assistant", text: String(m.content).trim() }));
}
function gatheredFrom(result) {
  if (result && typeof result === "object" && !Array.isArray(result)) return result;
  if (typeof result === "string") {
    try {
      const j = JSON.parse(result);
      return j && typeof j === "object" && !Array.isArray(j) ? j : null;
    } catch {
      return null;
    }
  }
  return null;
}
var deskGreeting = (name) => `Hi${firstName(name) ? " " + firstName(name) : ""}, your agents are listening. Your words are transcribed. Say what you need, like: what are my deals today, run my agents, or approve 1185 Seward. Say goodbye when you're done.`;
function consentWordsFromCall(lines) {
  const said = lines.filter((l) => l.who === "them").map((l) => l.text.trim()).filter(Boolean);
  const words = said.slice(-3).join(" / ").slice(0, 400).trim();
  return words.length >= 12 ? words : null;
}
var callingBusiness = (senderName, ownerName2) => (senderName ?? "").trim() || (ownerName2 ?? "").trim();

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

// supabase/functions/_shared/inbound.ts
function later(p) {
  const rt = globalThis.EdgeRuntime;
  const safe = p.catch((e) => console.error("background job failed", e instanceof Error ? e.message : String(e)));
  if (rt?.waitUntil) rt.waitUntil(safe);
  return safe;
}

// supabase/functions/_shared/telnyx.ts
var TelnyxError = class extends Error {
  constructor(status, message, code = null) {
    super(message);
    this.status = status;
    this.code = code;
  }
};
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

// supabase/functions/_shared/voice.ts
var API = "https://api.telnyx.com/v2";
async function call(method, path, body) {
  const key = env("TELNYX_API_KEY");
  if (!key) throw new TelnyxError(0, "Calling isn't set up on the server yet.");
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
async function dial(body) {
  const conn = await connectionId();
  if (!conn) throw new TelnyxError(0, "Calling isn't switched on yet.");
  const r = await call("POST", "/calls", { connection_id: conn, timeout_secs: 30, ...body });
  return r.data;
}
async function act(ccid, action, body = {}) {
  try {
    await call("POST", `/calls/${encodeURIComponent(ccid)}/actions/${action}`, body);
    return true;
  } catch (e) {
    if (e instanceof TelnyxError && (e.code === "90018" || e.status === 422 || e.status === 404)) return false;
    throw e;
  }
}
var VOICE = () => env("TELNYX_TTS_VOICE") || "Telnyx.KokoroTTS.af";
var speak = (ccid, text, clientState) => act(ccid, "speak", { payload: text, voice: VOICE(), language: "en-US", ...clientState ? { client_state: clientState } : {} });
var hangup = (ccid) => act(ccid, "hangup", {});

// supabase/functions/_shared/calls.ts
var getCall = async (id) => (await select(`calls?id=${eq(id)}&select=*`))[0] ?? null;
var patchCall = (id, patch) => update("calls", `id=${eq(id)}`, patch);
async function userPhone(l) {
  if (l.forward_to) return e164(l.forward_to);
  const p = (await select(`profiles?id=${eq(l.user_id)}&select=phone`))[0];
  return e164(p?.phone ?? null);
}
async function ownerName(userId) {
  return (await select(`profiles?id=${eq(userId)}&select=full_name`).catch(() => []))[0]?.full_name ?? null;
}
async function dealAddress(dealId) {
  if (!dealId) return null;
  return (await select(`deals?id=${eq(dealId)}&select=address`).catch(() => []))[0]?.address ?? null;
}
async function runAssistant(c, ccid, purpose, clientState) {
  const owner = await ownerName(c.user_id);
  const address = await dealAddress(c.deal_id);
  const them = purpose === "intake" ? null : c.name;
  await patchCall(c.id, { status: "assistant", purpose });
  await act(ccid, "gather_using_ai", {
    parameters: gatherSchema(purpose),
    greeting: assistantGreeting(purpose, owner, them, address),
    voice: VOICE(),
    assistant: { instructions: assistantInstructions(purpose, owner, address) },
    user_response_timeout_ms: 12e3,
    client_state: clientState,
    command_id: `g-${c.id}-${ccid.slice(-8)}`
  });
}
async function assistantGoodbye(c, ccid, clientState) {
  const owner = await ownerName(c.user_id);
  await act(ccid, "speak", { payload: assistantClosing(c.purpose ?? "intake", owner), voice: VOICE(), language: "en-US", client_state: clientState });
}
function finalizeSoon(callId, ms = 12e3) {
  later(new Promise((r) => setTimeout(r, ms)).then(() => finalize(callId)));
}
var host = () => env("SUPABASE_URL");
async function claim(callId) {
  const key = env("SUPABASE_SERVICE_ROLE_KEY");
  const r = await fetch(`${host()}/rest/v1/calls?id=eq.${callId}&summarized_at=is.null&ended_at=not.is.null`, {
    method: "PATCH",
    headers: { apikey: key, Authorization: `Bearer ${key}`, "Content-Type": "application/json", Prefer: "return=representation" },
    body: JSON.stringify({ summarized_at: (/* @__PURE__ */ new Date()).toISOString() })
  });
  if (!r.ok) throw new Error(`claim call: ${r.status}`);
  return (await r.json())[0] ?? null;
}
async function aiGist(lines, userId) {
  const key = env("ANTHROPIC_API_KEY");
  if (!key || lines.length < 2) return null;
  if (!await useQuota(userId, "ai_drafts").catch(() => false)) return null;
  const convo = lines.slice(-80).map((l) => `${l.who === "you" ? "ME" : l.who === "assistant" ? "ASSISTANT" : "THEM"}: ${l.text}`).join("\n");
  try {
    const r = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: { "x-api-key": key, "anthropic-version": "2023-06-01", "content-type": "application/json" },
      body: JSON.stringify({
        model: env("ENVOY_MODEL") || "claude-haiku-5-5",
        max_tokens: 220,
        system: "Summarize this real estate phone call for the buyer's deal log in 2 to 4 short plain sentences: what the other person wants, the property's condition and timing if mentioned, any price THEY named, and what was agreed as the next step. Only use what was said. No headings, no bullet points.",
        messages: [{ role: "user", content: convo }]
      }),
      signal: AbortSignal.timeout(2e4)
    });
    if (!r.ok) return null;
    const j = await r.json();
    const t = (j.content ?? []).filter((c) => c.type === "text").map((c) => c.text ?? "").join("").trim();
    return t ? t.slice(0, 700) : null;
  } catch {
    return null;
  }
}
async function finalize(callId) {
  const c = await claim(callId);
  if (!c) return;
  const lines = Array.isArray(c.transcript) ? c.transcript : [];
  const assistantHandled = c.kind === "ai" || c.kind === "inbound" && !!c.purpose;
  const status = c.kind === "inbound" && c.purpose ? "assistant" : c.status;
  const outcome = classifyCall(status, lines, c.gathered);
  const g = c.gathered ?? {};
  const name = c.name || (typeof g.caller_name === "string" && g.caller_name.trim() ? g.caller_name.trim().slice(0, 80) : null);
  let summary = callSummary({ kind: c.kind, status, name, durationS: c.duration_s, lines, gathered: c.gathered, outcome });
  const gist = !assistantHandled && c.status === "completed" ? await aiGist(lines, c.user_id) : null;
  if (gist) summary = summary.split("\n").slice(0, 1).concat(gist, summary.split("\n").slice(1).filter((l) => !l.startsWith("They said:"))).join("\n");
  const t = await upsertThread(c.user_id, c.phone, name, null, c.deal_id);
  const now2 = (/* @__PURE__ */ new Date()).toISOString();
  const tPatch = {};
  if (outcome === "do_not_call") tPatch.do_not_call_at = now2;
  const words = consentWordsFromCall(lines);
  if (g.ok_to_call_back === true && outcome !== "do_not_call" && assistantHandled && words) {
    const p = (await select(`profiles?id=${eq(c.user_id)}&select=sender_name,full_name`).catch(() => []))[0];
    const business = callingBusiness(p?.sender_name, p?.full_name);
    if (business) {
      await insert("call_consents", { user_id: c.user_id, thread_id: t.id, phone: c.phone, how: "recorded_call", words, business, call_id: c.id }).catch((e) => console.error("consent record failed", e instanceof Error ? e.message : e));
      tPatch.call_ok_at = now2;
    }
  }
  if (outcome === "do_not_call") await update("call_consents", `thread_id=${eq(t.id)}&revoked_at=is.null`, { revoked_at: now2 }).catch(() => null);
  if (g.ok_to_text === true && !t.opted_out) tPatch.text_ok_at = now2;
  if (Object.keys(tPatch).length) await update("sms_threads", `id=${eq(t.id)}`, tPatch);
  let dealId = c.deal_id ?? t.deal_id ?? null;
  const address = typeof g.property_address === "string" ? g.property_address.trim().slice(0, 160) : "";
  if (!dealId && address && g.reason === "selling") {
    const clean2 = address.split(",")[0].replace(/[%_*,()]/g, "").trim();
    const found = clean2 ? await select(`deals?user_id=${eq(c.user_id)}&address=ilike.${encodeURIComponent(`${clean2}*`)}&select=id&order=created_at.desc&limit=1`).catch(() => []) : [];
    dealId = found[0]?.id ?? null;
    if (!dealId && clean2) {
      const [d] = await insert("deals", { user_id: c.user_id, address: clean2, stage: "lead", next_step: `${name ?? "A seller"} called in. Analyze it, then call back` }).catch(() => []);
      dealId = d?.id ?? null;
    }
  }
  if (dealId && t.deal_id !== dealId) await update("sms_threads", `id=${eq(t.id)}`, { deal_id: dealId }).catch(() => null);
  if (dealId) {
    const humanTalked = c.kind === "bridge" || c.kind === "inbound" && !c.purpose && c.status === "completed";
    await insert("deal_events", { user_id: c.user_id, deal_id: dealId, kind: humanTalked ? "call" : "note", agent: humanTalked ? "logger" : "envoy", party: name, body: summary.slice(0, 1500) }, { returning: false });
    const f = callFollowup(outcome, name, c.kind);
    if (f) {
      await insert(
        "deal_events",
        { user_id: c.user_id, deal_id: dealId, kind: "followup", agent: "envoy", party: name, body: f.body, due_at: new Date(Date.now() + f.inHours * 36e5).toISOString(), task_key: `call:${c.id}` },
        { returning: false }
      ).catch(() => null);
    }
  }
  await patchCall(c.id, { outcome, summary, name, deal_id: dealId, thread_id: t.id });
}
async function lineByNumber(to) {
  return (await select(`sms_lines?from_number=${eq(to)}&provider=eq.telnyx&select=user_id,provider,from_number,voice_ready,forward_to,ring_me,ai_answer`))[0] ?? null;
}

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
function samePhone2(a, b) {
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

// supabase/functions/telnyx-voice/handler.ts
var ok = () => new Response("ok", { status: 200 });
async function tokenOk(k) {
  if (!k || k.length < 32) return false;
  const row = (await select(`app_config?key=eq.telnyx_webhook_token&select=value`))[0];
  return !!row && constantTimeEqual(row.value, k);
}
var now = () => (/* @__PURE__ */ new Date()).toISOString();
var secondsSince = (iso) => iso ? Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 1e3)) : null;
var FINAL = /* @__PURE__ */ new Set(["completed", "no_answer", "busy", "voicemail", "canceled", "failed"]);
async function incoming(p) {
  const ccid = p.call_control_id;
  const to = e164(p.to ?? ""), from = e164(p.from ?? "") ?? (p.from ?? "unknown");
  const l = to ? await lineByNumber(to) : null;
  if (!l) {
    await act(ccid, "reject", { cause: "CALL_REJECTED" }).catch(() => hangup(ccid));
    return;
  }
  const own = await userPhone(l);
  if (own && samePhone2(from, own)) {
    const [d] = await insert("calls", { user_id: l.user_id, kind: "desk", phone: from, from_number: l.from_number, user_phone: own, status: "assistant", party_leg: ccid, session_id: p.call_session_id ?? null });
    await act(ccid, "answer", { client_state: encodeState({ c: d.id, l: "d" }), command_id: `ans-${d.id}` });
    return;
  }
  const t = from.startsWith("+") ? await upsertThread(l.user_id, from, null, null, null).catch(() => null) : null;
  if (t) await update("sms_threads", `id=${eq(t.id)}`, { called_in_at: now() }).catch(() => null);
  const mine = l.ring_me ? await userPhone(l) : null;
  const [row] = await insert("calls", {
    user_id: l.user_id,
    kind: "inbound",
    phone: from,
    name: t?.name ?? null,
    deal_id: t?.deal_id ?? null,
    thread_id: t?.id ?? null,
    from_number: l.from_number,
    user_phone: mine,
    status: mine ? "ringing_you" : "assistant",
    party_leg: ccid,
    session_id: p.call_session_id ?? null
  });
  await act(ccid, "answer", { client_state: encodeState({ c: row.id, l: "i" }), command_id: `ans-${row.id}` });
}
async function onAnswered(s, c, ccid) {
  const cs = encodeState(s);
  if (s.l === "u") {
    await act(ccid, "gather_using_speak", { payload: bridgePrompt(c.name), voice: VOICE(), language: "en-US", valid_digits: "1", minimum_digits: 1, maximum_digits: 1, timeout_millis: 12e3, client_state: cs });
  } else if (s.l === "p") {
    await patchCall(c.id, { status: "in_progress", answered_at: now() });
    await speak(ccid, partyNotice, cs);
  } else if (s.l === "i") {
    await patchCall(c.id, { answered_at: now() });
    const owner = await ownerName(c.user_id);
    if (c.user_phone) {
      await speak(ccid, holdLine(owner), cs);
      const d = await dial({ to: c.user_phone, from: c.from_number, timeout_secs: 20, client_state: encodeState({ c: c.id, l: "f" }), command_id: `f-${c.id}` });
      await patchCall(c.id, { user_leg: d.call_control_id });
    } else {
      await startIntake(c, ccid);
    }
  } else if (s.l === "f") {
    const about = c.deal_id ? (await select(`deals?id=${eq(c.deal_id)}&select=address`).catch(() => []))[0]?.address ?? null : null;
    await act(ccid, "gather_using_speak", { payload: inboundPrompt(c.name, c.phone, about), voice: VOICE(), language: "en-US", valid_digits: "1", minimum_digits: 1, maximum_digits: 1, timeout_millis: 1e4, client_state: encodeState(s) });
  } else if (s.l === "a") {
    await patchCall(c.id, { answered_at: now() });
  } else if (s.l === "d") {
    await patchCall(c.id, { answered_at: now() });
    await speak(ccid, deskGreeting(await ownerName(c.user_id)), cs);
    await act(ccid, "transcription_start", { transcription_engine: "B", transcription_tracks: "inbound", language: "en", client_state: cs });
  }
}
async function onDeskLine(s, c, ccid, text) {
  if (FINAL.has(c.status)) return;
  await rpc("call_add_line", { p_call: c.id, p_who: "you", p_text: text });
  const r = await runCommand(c.user_id, "voice", text);
  await rpc("call_add_line", { p_call: c.id, p_who: "assistant", p_text: r.reply });
  if (r.bye) await patchCall(c.id, { status: "completed" });
  await speak(ccid, r.reply, encodeState(s));
}
async function startIntake(c, callerLeg) {
  const l = await lineByNumber(c.from_number);
  if (l && !l.ai_answer) {
    await speak(callerLeg, "Sorry, no one can take your call right now. Please try again later. Goodbye.", encodeState({ c: c.id, l: "i" }));
    await patchCall(c.id, { status: "no_answer" });
    later(new Promise((r) => setTimeout(r, 7e3)).then(() => hangup(callerLeg)));
    return;
  }
  await runAssistant(c, callerLeg, "intake", encodeState({ c: c.id, l: "i" }));
}
async function onGatherEnded(s, c, ccid, digits) {
  if (s.l === "u") {
    if (digits !== "1" || FINAL.has(c.status)) {
      await patchCall(c.id, { status: "canceled", ended_at: now() });
      await hangup(ccid);
      finalizeSoon(c.id, 1e3);
      return;
    }
    await patchCall(c.id, { status: "ringing_them" });
    const d = await dial({
      to: c.phone,
      from: c.from_number,
      link_to: ccid,
      bridge_intent: true,
      bridge_on_answer: true,
      timeout_secs: 35,
      record: "record-from-answer",
      record_format: "mp3",
      record_channels: "dual",
      transcription: true,
      transcription_config: { transcription_engine: "B", transcription_tracks: "both" },
      client_state: encodeState({ c: c.id, l: "p" }),
      command_id: `p-${c.id}`
    });
    await patchCall(c.id, { party_leg: d.call_control_id });
  } else if (s.l === "f") {
    if (digits === "1" && c.status === "ringing_you" && c.party_leg) {
      await act(c.party_leg, "bridge", { call_control_id: ccid });
      await patchCall(c.id, { status: "in_progress", answered_at: now() });
      await act(c.party_leg, "record_start", { format: "mp3", channels: "dual" });
      await act(c.party_leg, "transcription_start", { transcription_engine: "B", transcription_tracks: "both", language: "en", client_state: encodeState({ c: c.id, l: "i" }) });
    } else {
      await hangup(ccid);
    }
  }
}
async function onHangup(s, c, ccid, cause) {
  const ended = { ended_at: now(), duration_s: secondsSince(c.answered_at) };
  if (s.l === "u") {
    if (c.status === "ringing_you") {
      await patchCall(c.id, { status: cause === "timeout" || cause === "call_rejected" ? "failed" : "canceled", error: cause === "timeout" ? "Your phone didn't pick up." : null, ...ended });
      finalizeSoon(c.id, 1e3);
    } else if (c.party_leg) await hangup(c.party_leg);
    if (c.status === "ringing_them" && c.party_leg) await patchCall(c.id, { status: "canceled", ...ended });
  } else if (s.l === "p") {
    const status = hangupStatus(cause, !!c.answered_at);
    if (!FINAL.has(c.status)) await patchCall(c.id, { status, ...ended });
    if (c.user_leg) await hangup(c.user_leg);
    finalizeSoon(c.id, c.answered_at ? 12e3 : 1e3);
  } else if (s.l === "f") {
    if (c.status === "ringing_you" && c.party_leg) await startIntake(c, c.party_leg);
    else if (c.status === "in_progress" && c.party_leg) await hangup(c.party_leg);
  } else if (s.l === "i") {
    if (c.status === "ringing_you" && c.user_leg) await hangup(c.user_leg);
    const status = c.status === "ringing_you" ? "no_answer" : c.status === "in_progress" || c.status === "assistant" ? "completed" : c.status;
    if (!FINAL.has(c.status) || c.status !== status) await patchCall(c.id, { status, ...ended });
    if (c.status === "in_progress" && c.user_leg) await hangup(c.user_leg);
    finalizeSoon(c.id, c.answered_at ? 1e4 : 1e3);
  } else if (s.l === "d") {
    await patchCall(c.id, { status: "completed", ...ended });
  } else if (s.l === "a") {
    const status = c.status === "voicemail" ? "voicemail" : c.status === "assistant" ? "completed" : hangupStatus(cause, !!c.answered_at);
    await patchCall(c.id, { status, ...ended });
    finalizeSoon(c.id, c.answered_at ? 4e3 : 1e3);
  }
}
async function handle(req) {
  if (req.method !== "POST") return ok();
  const raw = await req.text();
  const signed = env("TELNYX_PUBLIC_KEY") ? await verifyTelnyx(raw, req.headers.get("telnyx-signature-ed25519"), req.headers.get("telnyx-timestamp")) : await tokenOk(new URL(req.url).searchParams.get("k")).catch(() => false);
  if (!signed) return new Response("not allowed", { status: 401 });
  let ev;
  try {
    ev = JSON.parse(raw);
  } catch {
    return ok();
  }
  const type = ev.data?.event_type ?? "";
  const p = ev.data?.payload ?? {};
  const ccid = p.call_control_id ?? "";
  try {
    const s = decodeState(p.client_state);
    if (type === "call.initiated" && p.direction === "incoming" && !s) {
      await incoming(p);
      return ok();
    }
    if (!s || !ccid) return ok();
    const c = await getCall(s.c);
    if (!c) return ok();
    switch (type) {
      case "call.answered":
        await onAnswered(s, c, ccid);
        break;
      case "call.gather.ended":
        await onGatherEnded(s, c, ccid, String(p.digits ?? ""));
        break;
      case "call.machine.detection.ended":
        if (s.l === "a") {
          if (String(p.result) === "machine") await patchCall(c.id, { status: "voicemail" });
          else await runAssistant(c, ccid, c.purpose ?? "followup", encodeState(s));
        }
        break;
      case "call.machine.greeting.ended":
        if (s.l === "a" && c.status === "voicemail") {
          const owner = await ownerName(c.user_id);
          const address = c.deal_id ? (await select(`deals?id=${eq(c.deal_id)}&select=address`).catch(() => []))[0]?.address ?? null : null;
          await speak(ccid, voicemailFor(owner, c.from_number, address), encodeState(s));
        }
        break;
      case "call.speak.ended":
        if (s.l === "a" && (c.status === "voicemail" || c.gathered) || s.l === "i" && (c.gathered || c.status === "no_answer") || s.l === "d" && c.status === "completed") await hangup(ccid);
        break;
      case "call.ai_gather.ended": {
        const gathered = gatheredFrom(p.result);
        const lines = linesFromHistory(p.message_history);
        await patchCall(c.id, { gathered: gathered ?? {}, ...lines.length ? { transcript: lines } : {} });
        await assistantGoodbye({ ...c, gathered: gathered ?? {} }, ccid, encodeState(s));
        break;
      }
      case "call.transcription": {
        const t = p.transcription_data;
        const text = t?.transcript?.trim();
        if (text && t?.is_final !== false && s.l === "d") later(onDeskLine(s, c, ccid, text).catch((e) => console.error("desk line failed", e instanceof Error ? e.message : String(e))));
        else if (text && t?.is_final !== false) await rpc("call_add_line", { p_call: c.id, p_who: t?.transcription_track === "outbound" ? "you" : "them", p_text: text });
        break;
      }
      case "call.recording.saved":
        await patchCall(c.id, { recording_id: p.recording_id ?? p.id ?? c.recording_id ?? null, session_id: c.session_id ?? p.call_session_id ?? null });
        if (c.ended_at) finalizeSoon(c.id, 3e3);
        break;
      case "call.hangup":
        await onHangup(s, c, ccid, p.hangup_cause);
        break;
    }
    return ok();
  } catch (err) {
    console.error("telnyx-voice failed", type, err instanceof Error ? err.message : String(err));
    return new Response("try again", { status: 500 });
  }
}

// supabase/functions/telnyx-voice/entry.ts
globalThis.Deno.serve(handle);
