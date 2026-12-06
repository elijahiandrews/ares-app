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
    if (typeof j.c === "string" && /^[0-9a-f-]{36}$/.test(j.c) && typeof j.l === "string" && ["u", "p", "i", "f", "a"].includes(j.l)) return { c: j.c, l: j.l };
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
  if (g.ok_to_call_back === true && outcome !== "do_not_call") tPatch.call_ok_at = now2;
  if (g.ok_to_text === true && !t.opted_out) tPatch.text_ok_at = now2;
  if (Object.keys(tPatch).length) await update("sms_threads", `id=${eq(t.id)}`, tPatch);
  let dealId = c.deal_id ?? t.deal_id ?? null;
  const address = typeof g.property_address === "string" ? g.property_address.trim().slice(0, 160) : "";
  if (!dealId && address && g.reason === "selling") {
    const clean = address.split(",")[0].replace(/[%_*,()]/g, "").trim();
    const found = clean ? await select(`deals?user_id=${eq(c.user_id)}&address=ilike.${encodeURIComponent(`${clean}*`)}&select=id&order=created_at.desc&limit=1`).catch(() => []) : [];
    dealId = found[0]?.id ?? null;
    if (!dealId && clean) {
      const [d] = await insert("deals", { user_id: c.user_id, address: clean, stage: "lead", next_step: `${name ?? "A seller"} called in. Analyze it, then call back` }).catch(() => []);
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
  }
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
        if (s.l === "a" && (c.status === "voicemail" || c.gathered) || s.l === "i" && (c.gathered || c.status === "no_answer")) await hangup(ccid);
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
        if (text && t?.is_final !== false) await rpc("call_add_line", { p_call: c.id, p_who: t?.transcription_track === "outbound" ? "you" : "them", p_text: text });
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
