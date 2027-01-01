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

// packages/engine/src/numbers.ts
function numberStale(createdAt, ordered, now = Date.now()) {
  return now - new Date(createdAt).getTime() > (ordered ? 10 : 2) * 6e4;
}

// packages/engine/src/voice.ts
var b64e = (s) => btoa(String.fromCharCode(...new TextEncoder().encode(s)));
var encodeState = (s) => b64e(JSON.stringify(s));
function localTime(now, tz) {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: tz, hour: "numeric", minute: "numeric", weekday: "short", hourCycle: "h23" }).formatToParts(now);
  const get = (t) => parts.find((p) => p.type === t)?.value ?? "";
  const days = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  return { hour: Number(get("hour")) % 24, minute: Number(get("minute")), day: days.indexOf(get("weekday")) };
}
var AREA_TZ = {
  // Central
  "205": "America/Chicago",
  "251": "America/Chicago",
  "256": "America/Chicago",
  "334": "America/Chicago",
  "479": "America/Chicago",
  "501": "America/Chicago",
  "870": "America/Chicago",
  "217": "America/Chicago",
  "224": "America/Chicago",
  "309": "America/Chicago",
  "312": "America/Chicago",
  "331": "America/Chicago",
  "618": "America/Chicago",
  "630": "America/Chicago",
  "708": "America/Chicago",
  "773": "America/Chicago",
  "779": "America/Chicago",
  "815": "America/Chicago",
  "847": "America/Chicago",
  "872": "America/Chicago",
  "319": "America/Chicago",
  "515": "America/Chicago",
  "563": "America/Chicago",
  "641": "America/Chicago",
  "712": "America/Chicago",
  "225": "America/Chicago",
  "318": "America/Chicago",
  "337": "America/Chicago",
  "504": "America/Chicago",
  "985": "America/Chicago",
  "218": "America/Chicago",
  "320": "America/Chicago",
  "507": "America/Chicago",
  "612": "America/Chicago",
  "651": "America/Chicago",
  "763": "America/Chicago",
  "952": "America/Chicago",
  "228": "America/Chicago",
  "601": "America/Chicago",
  "662": "America/Chicago",
  "769": "America/Chicago",
  "314": "America/Chicago",
  "417": "America/Chicago",
  "573": "America/Chicago",
  "636": "America/Chicago",
  "660": "America/Chicago",
  "816": "America/Chicago",
  "405": "America/Chicago",
  "539": "America/Chicago",
  "580": "America/Chicago",
  "918": "America/Chicago",
  "210": "America/Chicago",
  "214": "America/Chicago",
  "254": "America/Chicago",
  "281": "America/Chicago",
  "361": "America/Chicago",
  "409": "America/Chicago",
  "430": "America/Chicago",
  "432": "America/Chicago",
  "469": "America/Chicago",
  "512": "America/Chicago",
  "682": "America/Chicago",
  "713": "America/Chicago",
  "737": "America/Chicago",
  "806": "America/Chicago",
  "817": "America/Chicago",
  "830": "America/Chicago",
  "832": "America/Chicago",
  "903": "America/Chicago",
  "936": "America/Chicago",
  "940": "America/Chicago",
  "956": "America/Chicago",
  "972": "America/Chicago",
  "979": "America/Chicago",
  "262": "America/Chicago",
  "414": "America/Chicago",
  "608": "America/Chicago",
  "715": "America/Chicago",
  "920": "America/Chicago",
  "316": "America/Chicago",
  "620": "America/Chicago",
  "785": "America/Chicago",
  "913": "America/Chicago",
  "402": "America/Chicago",
  "531": "America/Chicago",
  "308": "America/Chicago",
  "615": "America/Chicago",
  "629": "America/Chicago",
  "731": "America/Chicago",
  "901": "America/Chicago",
  "931": "America/Chicago",
  // Mountain / Arizona / Pacific
  "303": "America/Denver",
  "719": "America/Denver",
  "720": "America/Denver",
  "970": "America/Denver",
  "385": "America/Denver",
  "435": "America/Denver",
  "801": "America/Denver",
  "505": "America/Denver",
  "575": "America/Denver",
  "406": "America/Denver",
  "307": "America/Denver",
  "208": "America/Boise",
  "480": "America/Phoenix",
  "520": "America/Phoenix",
  "602": "America/Phoenix",
  "623": "America/Phoenix",
  "928": "America/Phoenix",
  "209": "America/Los_Angeles",
  "213": "America/Los_Angeles",
  "310": "America/Los_Angeles",
  "323": "America/Los_Angeles",
  "408": "America/Los_Angeles",
  "415": "America/Los_Angeles",
  "510": "America/Los_Angeles",
  "559": "America/Los_Angeles",
  "562": "America/Los_Angeles",
  "619": "America/Los_Angeles",
  "626": "America/Los_Angeles",
  "650": "America/Los_Angeles",
  "661": "America/Los_Angeles",
  "707": "America/Los_Angeles",
  "714": "America/Los_Angeles",
  "747": "America/Los_Angeles",
  "760": "America/Los_Angeles",
  "805": "America/Los_Angeles",
  "818": "America/Los_Angeles",
  "831": "America/Los_Angeles",
  "858": "America/Los_Angeles",
  "909": "America/Los_Angeles",
  "916": "America/Los_Angeles",
  "925": "America/Los_Angeles",
  "949": "America/Los_Angeles",
  "951": "America/Los_Angeles",
  "206": "America/Los_Angeles",
  "253": "America/Los_Angeles",
  "360": "America/Los_Angeles",
  "425": "America/Los_Angeles",
  "509": "America/Los_Angeles",
  "503": "America/Los_Angeles",
  "541": "America/Los_Angeles",
  "971": "America/Los_Angeles",
  "702": "America/Los_Angeles",
  "725": "America/Los_Angeles",
  "775": "America/Los_Angeles",
  "907": "America/Anchorage",
  "808": "Pacific/Honolulu"
};
function phoneTimeZone(e1642) {
  const d = e1642.replace(/\D/g, "");
  const area = d.length === 11 && d.startsWith("1") ? d.slice(1, 4) : d.length === 10 ? d.slice(0, 3) : "";
  return AREA_TZ[area] ?? "America/New_York";
}
var CALL_HOURS = { start: 9, end: 20 };
function inCallHours(to, now = /* @__PURE__ */ new Date()) {
  const { hour } = localTime(now, phoneTimeZone(to));
  return hour >= CALL_HOURS.start && hour < CALL_HOURS.end;
}
var CONSENT_HOW_LABEL = {
  written: "In writing (a signed form, letter or email)",
  text: "By text, in their own words",
  web_form: "On a web form",
  recorded_call: "On a recorded call"
};
var RECORDED_CONSENT_DAYS = 30;
var norm = (v) => v.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
function consentProblem(r) {
  if (!r.how || !(r.how in CONSENT_HOW_LABEL)) return "Say how they agreed.";
  if (!r.words || r.words.trim().length < 12) return "Paste or type their exact words agreeing to calls.";
  if (!r.business || r.business.trim().length < 2) return "Name the business they agreed to hear from.";
  if (r.how === "recorded_call" && !r.recordingUrl && !r.callId) return "A consent on a call needs the call's recording.";
  if (r.recordingUrl && !/^https:\/\//.test(r.recordingUrl)) return "The recording link must start with https://.";
  return null;
}
function consentCovers(r, business2, now = /* @__PURE__ */ new Date()) {
  if (r.revokedAt || consentProblem(r)) return false;
  const named = norm(business2);
  if (!named || norm(r.business) !== named) return false;
  if (r.how === "recorded_call" && now.getTime() - Date.parse(r.at) > RECORDED_CONSENT_DAYS * 864e5) return false;
  return true;
}
function assistantCallBlock(to, f, now = /* @__PURE__ */ new Date()) {
  if (f.doNotCall) return "They asked not to be called. Only you can call them, and only if they ask you to.";
  if (!f.consents.some((r) => consentCovers(r, f.business, now)))
    return f.consents.some((r) => !r.revokedAt && norm(r.business) !== norm(f.business)) ? `Their consent names a different business than ${f.business}. Record a new consent, or call them yourself.` : "The assistant only calls people with a consent record: when and how they agreed, their exact words and your business name. Record it, or call them yourself.";
  if (!inCallHours(to, now)) return `It's outside calling hours where they are (${CALL_HOURS.start} AM to ${CALL_HOURS.end - 12} PM their time). Try again then.`;
  return null;
}
function userCallBlock(f) {
  return f.doNotCall ? "They asked not to be called. Call only if they've asked you to since." : null;
}
var ASSISTANT_RULES = [
  "You are a polite phone assistant for a real estate buyer. Speak in short, natural sentences.",
  "Never state, suggest or agree to a price, offer, value or number of dollars, even if asked. Say the buyer will go over numbers personally on a call.",
  "Never promise anything, never give legal, tax or financial advice, never pressure.",
  "If they ask not to be called again, apologize, confirm they won't be called again, and end the call.",
  "If they ask whether you are a person, say you're an automated assistant."
].join(" ");
var callingBusiness = (senderName, ownerName) => (senderName ?? "").trim() || (ownerName ?? "").trim();

// supabase/functions/_shared/telnyx.ts
var TelnyxError = class extends Error {
  constructor(status, message, code = null) {
    super(message);
    this.status = status;
    this.code = code;
  }
};
var telnyxReady = () => !!env("TELNYX_API_KEY");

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
var APP_NAME = "Acq. Desk Voice";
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
var hangup = (ccid) => act(ccid, "hangup", {});
async function recordingUrl(recordingId) {
  const r = await call("GET", `/recordings/${encodeURIComponent(recordingId)}`);
  return r.data?.download_urls?.mp3 ?? r.data?.download_urls?.wav ?? null;
}
async function setupVoice(hookUrl) {
  const out = {};
  const ovps = await call("GET", `/outbound_voice_profiles?page[size]=250`);
  let ovp = ovps.data?.find((p) => p.name === APP_NAME)?.id ?? null;
  if (!ovp) {
    ovp = (await call("POST", "/outbound_voice_profiles", { name: APP_NAME, traffic_type: "conversational", service_plan: "global", whitelisted_destinations: ["US", "CA"], enabled: true })).data.id;
    out.profile = "created";
  } else out.profile = "found";
  const apps = await call("GET", `/call_control_applications?page[size]=250`);
  let app = apps.data?.find((a) => a.application_name === APP_NAME)?.id ?? null;
  const settings = { application_name: APP_NAME, webhook_event_url: hookUrl, webhook_event_failover_url: hookUrl, webhook_api_version: "2", active: true, anchorsite_override: "Latency", outbound: { outbound_voice_profile_id: ovp } };
  if (!app) {
    app = (await call("POST", "/call_control_applications", settings)).data.id;
    out.app = "created";
  } else {
    await call("PATCH", `/call_control_applications/${app}`, settings);
    out.app = "updated";
  }
  await insert("app_config", { key: "voice_connection_id", value: app }, { upsert: "key", returning: false });
  connCache = app;
  const lines = await select(`sms_lines?provider=eq.telnyx&select=user_id,from_number,provider_number_id`);
  out.numbers = await Promise.all(lines.map((l) => attachNumber(l.from_number).then((ok) => `\u2026${l.from_number.slice(-4)} ${ok ? "ok" : "not found"}`, (e) => `\u2026${l.from_number.slice(-4)} ${e instanceof TelnyxError ? `${e.status} ${e.message}` : "unreachable"}`)));
  return out;
}
async function attachNumber(phone) {
  const app = await connectionId();
  if (!app) return false;
  const q = new URLSearchParams({ "filter[phone_number]": phone });
  const n = (await call("GET", `/phone_numbers?${q}`)).data?.find((x) => x.phone_number === phone);
  if (!n) return false;
  await call("PATCH", `/phone_numbers/${n.id}/voice`, { connection_id: app }).catch(() => call("PATCH", `/phone_numbers/${n.id}`, { connection_id: app }));
  const key = env("SUPABASE_SERVICE_ROLE_KEY");
  await fetch(`${env("SUPABASE_URL")}/rest/v1/sms_lines?from_number=eq.${encodeURIComponent(phone)}`, {
    method: "PATCH",
    headers: { apikey: key, Authorization: `Bearer ${key}`, "Content-Type": "application/json", Prefer: "return=minimal" },
    body: JSON.stringify({ voice_ready: true })
  });
  return true;
}
async function voiceHealth() {
  const app = await connectionId();
  if (!app || !env("TELNYX_API_KEY")) return { apiKey: !!env("TELNYX_API_KEY"), app: !!app };
  const a = await call("GET", `/call_control_applications/${app}`).catch((e) => ({ error: e instanceof TelnyxError ? `${e.status} ${e.message}` : "unreachable" }));
  const d = a.data;
  return { apiKey: true, app: true, active: d?.active ?? null, webhookHasToken: (d?.webhook_event_url ?? "").includes("k="), outboundProfile: !!d?.outbound?.outbound_voice_profile_id, error: a.error ?? null };
}

// supabase/functions/_shared/calls.ts
var getCall = async (id) => (await select(`calls?id=${eq(id)}&select=*`))[0] ?? null;
var patchCall = (id, patch) => update("calls", `id=${eq(id)}`, patch);
async function voiceLine(userId) {
  return (await select(`sms_lines?user_id=${eq(userId)}&select=user_id,provider,from_number,voice_ready,forward_to,ring_me,ai_answer`))[0] ?? null;
}
async function userPhone(l) {
  if (l.forward_to) return e164(l.forward_to);
  const p = (await select(`profiles?id=${eq(l.user_id)}&select=phone`))[0];
  return e164(p?.phone ?? null);
}
async function startBridge(l, mine, to, name, dealId, threadId) {
  const [row] = await insert("calls", { user_id: l.user_id, kind: "bridge", phone: to, name, deal_id: dealId, thread_id: threadId, from_number: l.from_number, user_phone: mine, status: "ringing_you" });
  try {
    const d = await dial({ to: mine, from: l.from_number, client_state: encodeState({ c: row.id, l: "u" }), timeout_secs: 25, command_id: `u-${row.id}` });
    await patchCall(row.id, { user_leg: d.call_control_id, session_id: d.call_session_id ?? null });
  } catch (e) {
    await patchCall(row.id, { status: "failed", error: e instanceof Error ? e.message.slice(0, 200) : "dial failed", ended_at: (/* @__PURE__ */ new Date()).toISOString() });
    throw e;
  }
  return row.id;
}
async function startAssistantCall(l, to, name, dealId, threadId, purpose) {
  const [row] = await insert("calls", { user_id: l.user_id, kind: "ai", purpose, phone: to, name, deal_id: dealId, thread_id: threadId, from_number: l.from_number, status: "ringing_them" });
  try {
    const d = await dial({
      to,
      from: l.from_number,
      client_state: encodeState({ c: row.id, l: "a" }),
      timeout_secs: 30,
      answering_machine_detection: "detect_beep",
      record: "record-from-answer",
      record_format: "mp3",
      record_channels: "dual",
      command_id: `a-${row.id}`
    });
    await patchCall(row.id, { party_leg: d.call_control_id, session_id: d.call_session_id ?? null });
  } catch (e) {
    await patchCall(row.id, { status: "failed", error: e instanceof Error ? e.message.slice(0, 200) : "dial failed", ended_at: (/* @__PURE__ */ new Date()).toISOString() });
    throw e;
  }
  return row.id;
}

// supabase/functions/voice/handler.ts
var CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info, x-cron-key",
  "Access-Control-Allow-Methods": "POST, OPTIONS"
};
var json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });
var uuid = (v) => typeof v === "string" && /^[0-9a-f-]{36}$/.test(v) ? v : null;
var one = (s, n = 80) => s == null ? null : String(s).trim().slice(0, n) || null;
async function cronOk(req) {
  const k = req.headers.get("x-cron-key") ?? "";
  if (k.length < 16) return false;
  const row = (await select(`app_config?key=eq.cron_token&select=value`))[0];
  return !!row && row.value === k;
}
async function person(userId, b) {
  if (uuid(b.threadId)) return (await select(`sms_threads?id=${eq(String(b.threadId))}&user_id=${eq(userId)}&select=*`))[0] ?? null;
  const phone = e164(String(b.phone ?? ""));
  if (!phone) return null;
  return await upsertThread(userId, phone, one(b.name), uuid(b.contactId), uuid(b.dealId));
}
async function doNotCall(t) {
  if (t.do_not_call_at) return true;
  if (!t.contact_id) return false;
  const c = (await select(`buyer_contacts?id=${eq(t.contact_id)}&select=do_not_contact`))[0];
  return !!c?.do_not_contact;
}
async function consents(t) {
  const rows = await select(`call_consents?thread_id=${eq(t.id)}&select=created_at,how,words,business,recording_url,call_id,revoked_at`).catch(() => []);
  return rows.map((r) => ({ at: r.created_at, how: r.how, words: r.words, business: r.business, recordingUrl: r.recording_url, callId: r.call_id, revokedAt: r.revoked_at }));
}
async function business(userId) {
  const p = (await select(`profiles?id=${eq(userId)}&select=sender_name,full_name`).catch(() => []))[0];
  return callingBusiness(p?.sender_name, p?.full_name);
}
var revokeConsents = (threadId) => update("call_consents", `thread_id=${eq(threadId)}&revoked_at=is.null`, { revoked_at: (/* @__PURE__ */ new Date()).toISOString() });
var NOT_READY = "Calling through your AcqDesk number isn't switched on yet. Call from your phone for now.";
var live = (c) => ["ringing_you", "ringing_them", "in_progress", "assistant"].includes(c.status);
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
    if (action === "health") {
      const out = { apiKey: telnyxReady(), app: !!await connectionId() };
      if (await cronOk(req)) Object.assign(out, await voiceHealth());
      return json(out);
    }
    if (action === "setup") {
      if (!await cronOk(req)) return json({ error: "Not allowed." }, 403);
      if (!telnyxReady()) return json({ error: "TELNYX_API_KEY isn't set." }, 503);
      const token = (await select(`app_config?key=eq.telnyx_webhook_token&select=value`))[0]?.value;
      if (!token) return json({ error: "app_config.telnyx_webhook_token is missing." }, 503);
      return json(await setupVoice(`${env("SUPABASE_URL")}/functions/v1/telnyx-voice?k=${token}`));
    }
    const who = await deskIdFrom(req);
    if (!who) return json({ error: "Sign in again to make calls." }, 401);
    if (who.deskId !== who.userId) {
      if (action === "status") return json({ ready: false, teammate: true, note: "Calls ring the account owner's phone, so the owner places them." });
      return json({ error: "Calls ring the account owner's phone, so only the owner can place them." }, 403);
    }
    const userId = who.userId;
    if (action === "status") {
      let l = await voiceLine(userId);
      const app = await connectionId();
      if (l && l.provider === "telnyx" && !l.voice_ready && app && telnyxReady()) {
        const on = await attachNumber(l.from_number).catch(() => null);
        l.voice_ready = on === true;
        if (on === false) {
          const row = (await select(`sms_lines?user_id=${eq(userId)}&select=provider_number_id,created_at`))[0];
          if (row && numberStale(row.created_at, !!row.provider_number_id)) {
            await remove("sms_lines", `user_id=${eq(userId)}&from_number=${eq(l.from_number)}&voice_ready=is.false`);
            l = null;
          }
        }
      }
      const ready = !!(l && l.provider === "telnyx" && l.voice_ready && app && telnyxReady());
      const mine = l ? await userPhone(l) : null;
      const current = (await select(`calls?user_id=${eq(userId)}&status=in.(ringing_you,ringing_them,in_progress,assistant)&created_at=gt.${new Date(Date.now() - 2 * 36e5).toISOString()}&select=id,kind,status,phone,name,deal_id&order=created_at.desc&limit=1`))[0] ?? null;
      return json({
        ready,
        note: ready ? null : !l ? "Get your AcqDesk number first." : app && telnyxReady() ? "Your number is being switched on. This can take a few minutes. Call from your phone for now." : NOT_READY,
        line: l ? { from_number: l.from_number, ring_me: l.ring_me, ai_answer: l.ai_answer, my_phone: mine } : null,
        live: current
      });
    }
    if (action === "settings") {
      const l = await voiceLine(userId);
      if (!l) return json({ error: "Get your AcqDesk number in Messages first." }, 400);
      const patch = {};
      if (typeof b.ringMe === "boolean") patch.ring_me = b.ringMe;
      if (typeof b.aiAnswer === "boolean") patch.ai_answer = b.aiAnswer;
      if (b.myPhone !== void 0) {
        const p = b.myPhone ? e164(String(b.myPhone)) : null;
        if (b.myPhone && !p) return json({ error: "That phone number doesn't look right." }, 400);
        if (p && p === l.from_number) return json({ error: "Use your own cell phone, not your AcqDesk number." }, 400);
        patch.forward_to = p;
      }
      if (Object.keys(patch).length) await update("sms_lines", `user_id=${eq(userId)}`, patch);
      return json({ ok: true });
    }
    if (action === "call" || action === "assistant_call") {
      if (!await hasAccess(userId)) return json({ error: NO_ACCESS }, 402);
      const l = await voiceLine(userId);
      if (!l || l.provider !== "telnyx" || !l.voice_ready || !await connectionId()) return json({ error: NOT_READY, notReady: true }, 409);
      const t = await person(userId, b);
      if (!t) return json({ error: "That phone number doesn't look right." }, 400);
      if (t.phone === l.from_number) return json({ error: "That's your own AcqDesk number." }, 400);
      const dnc = await doNotCall(t);
      const dealId = uuid(b.dealId) ?? t.deal_id ?? null;
      const name = one(b.name) ?? t.name;
      const busy = (await select(`calls?user_id=${eq(userId)}&status=in.(ringing_you,ringing_them,in_progress)&created_at=gt.${new Date(Date.now() - 36e5).toISOString()}&select=id&limit=1`))[0];
      if (busy && action === "call") return json({ error: "You're already on a call. Hang up first.", callId: busy.id }, 409);
      if (action === "call") {
        const why2 = userCallBlock({ doNotCall: dnc });
        if (why2 && !b.override) return json({ error: why2, canOverride: true, threadId: t.id }, 400);
        const mine = await userPhone(l);
        if (!mine) return json({ error: "Add your cell phone number in Settings \u2192 Calls so AcqDesk can ring you first.", needsPhone: true }, 400);
        if (!await useQuota(userId, "calls_out")) return json({ error: "You've hit today's call limit. It resets at midnight." }, 429);
        const callId2 = await startBridge(l, mine, t.phone, name, dealId, t.id);
        return json({ ok: true, callId: callId2, threadId: t.id, note: `Calling your phone now. Answer and press 1 to connect to ${name ?? "them"}.` });
      }
      const purpose = b.purpose === "schedule" ? "schedule" : b.purpose === "intake" ? "intake" : "followup";
      const biz = await business(userId);
      if (!biz) return json({ error: "Add your name or business name in Settings first. The assistant only calls for a business the person agreed to.", needsSender: true }, 400);
      const why = assistantCallBlock(t.phone, { doNotCall: dnc, consents: await consents(t), business: biz });
      if (why) return json({ error: why, needsConsent: !dnc && !why.startsWith("It's outside"), business: biz, threadId: t.id }, 400);
      if (!await useQuota(userId, "ai_calls")) return json({ error: "Your assistant has made today's limit of calls. It resets at midnight." }, 429);
      const callId = await startAssistantCall(l, t.phone, name, dealId, t.id, purpose);
      return json({ ok: true, callId, threadId: t.id, note: `Your assistant is calling ${name ?? "them"}. The summary lands on the deal when it's done.` });
    }
    if (action === "hangup") {
      const c = uuid(b.callId) ? await getCall(String(b.callId)) : null;
      if (!c || c.user_id !== userId) return json({ error: "Call not found." }, 404);
      if (live(c)) {
        for (const leg of [c.party_leg, c.user_leg]) if (leg) await hangup(leg).catch(() => false);
        if (!c.user_leg && !c.party_leg) await update("calls", `id=${eq(c.id)}`, { status: "canceled", ended_at: (/* @__PURE__ */ new Date()).toISOString() });
      }
      return json({ ok: true });
    }
    if (action === "recording") {
      const c = uuid(b.callId) ? await getCall(String(b.callId)) : null;
      if (!c || c.user_id !== userId) return json({ error: "Call not found." }, 404);
      let id = c.recording_id;
      if (!id && c.session_id) {
        const key = env("TELNYX_API_KEY");
        const r = await fetch(`https://api.telnyx.com/v2/recordings?filter[call_session_id]=${encodeURIComponent(c.session_id)}`, { headers: { Authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(1e4) }).catch(() => null);
        id = r?.ok ? (await r.json()).data?.[0]?.id ?? null : null;
        if (id) await update("calls", `id=${eq(c.id)}`, { recording_id: id });
      }
      if (!id) return json({ error: "No recording for this call." }, 404);
      const url = await recordingUrl(id);
      return url ? json({ url }) : json({ error: "The recording isn't ready yet." }, 404);
    }
    if (action === "call_ok" || action === "dnc") {
      const t = await person(userId, b);
      if (!t) return json({ error: "Conversation not found." }, 404);
      const on = b.on !== false;
      if (action === "dnc") {
        await update("sms_threads", `id=${eq(t.id)}`, { do_not_call_at: on ? (/* @__PURE__ */ new Date()).toISOString() : null });
        if (on) await revokeConsents(t.id);
        return json({ ok: true, threadId: t.id });
      }
      if (!on) {
        await revokeConsents(t.id);
        await update("sms_threads", `id=${eq(t.id)}`, { call_ok_at: null });
        return json({ ok: true, threadId: t.id });
      }
      const how = String(b.how ?? "");
      const rec = { how, words: one(b.words, 1e3) ?? "", business: one(b.business, 120) ?? await business(userId), recordingUrl: one(b.recordingUrl, 500), callId: uuid(b.callId) };
      const problem = consentProblem(rec);
      if (problem) return json({ error: problem, needsConsent: true }, 400);
      if (rec.callId) {
        const c = await getCall(rec.callId);
        if (!c || c.user_id !== userId) return json({ error: "Call not found." }, 404);
      }
      await insert("call_consents", { user_id: userId, thread_id: t.id, phone: t.phone, how, words: rec.words, business: rec.business, recording_url: rec.recordingUrl, call_id: rec.callId, recorded_by: userId });
      await update("sms_threads", `id=${eq(t.id)}`, { call_ok_at: (/* @__PURE__ */ new Date()).toISOString() });
      return json({ ok: true, threadId: t.id });
    }
    return json({ error: "Unknown action." }, 400);
  } catch (e) {
    console.error("voice failed", action, e instanceof Error ? e.message : String(e));
    if (e instanceof TelnyxError) return json({ error: e.code === "10010" || e.status === 403 ? "Telnyx refused the call (account level). Calling needs the Telnyx account verified." : "The call couldn't be placed. Try again in a minute." }, 502);
    return json({ error: "Calls hit a snag. Try again." }, 500);
  }
}

// supabase/functions/voice/entry.ts
globalThis.Deno.serve(handle);
