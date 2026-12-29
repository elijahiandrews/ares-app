// packages/engine/src/intros.ts
var STOP = /\b(stop|unsubscribe|remove me|take me off|opt[\s-]?out|quit|end|revoke|cancel|do not (contact|email|send)|don'?t (contact|email|send))\b/i;
var TEXT = /\b(text me|send (me )?a text|txt me|text (is|works) (better|best)|my cell is|you can text)\b/i;
var NOT = /\b(not interested|no thanks|no thank you|pass(ing)?\b|i'?ll pass|not for me|too (far|high|much|expensive|rough)|out of my area|not my area|no interest)\b/i;
var YES = /\b(interested|i'?ll take it|i want it|send (me )?(the )?(address|details|photos|pics|numbers)|can i (see|walk)|when can i|let'?s (walk|see|do)|still available|is it available|what'?s the lockbox|book a walk|walk ?through)\b/i;
var MORE = /\b(send (me )?(more )?deals|keep me (posted|in mind)|add me|put me on your list|what else (do you have|you got)|anything else)\b/i;
var BOX = /\b(i (only )?buy (in|around|under|over|between)|looking for|my (buy box|criteria|range)|only (in|under|over)|budget (is|of)|max (is|of)|up to \$?\d)/i;
function buyerReplyKind(text) {
  const t = String(text ?? "").trim();
  if (!t) return "unclear";
  if (STOP.test(t)) return "stop";
  if (TEXT.test(t)) return "text_me";
  if (NOT.test(t)) return "not_interested";
  if (YES.test(t)) return "interested";
  if (BOX.test(t)) return "change_buy_box";
  if (MORE.test(t)) return "send_me_deals";
  return "unclear";
}

// packages/engine/src/gmail.ts
var GMAIL_SEND_GAP_MS = 1e4;
var GMAIL_SCOPES = ["https://www.googleapis.com/auth/gmail.send", "https://www.googleapis.com/auth/gmail.readonly", "openid", "email"];
var utf8 = (s) => new TextEncoder().encode(s);
function b64(bytes) {
  let bin = "";
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin);
}
var base64url = (s) => b64(utf8(s)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
function headerValue(v) {
  const clean2 = v.replace(/[\r\n]+/g, " ").trim();
  return /^[\x20-\x7e]*$/.test(clean2) ? clean2 : `=?UTF-8?B?${b64(utf8(clean2))}?=`;
}
function mailbox(name, email) {
  const e = email.trim();
  if (!/^[^@\s<>",;]+@[^@\s<>",;]+\.[^@\s<>",;]+$/.test(e)) throw new Error("That email address doesn't look right.");
  if (!name?.trim()) return e;
  const n = name.replace(/[\r\n"<>]+/g, " ").replace(/\s+/g, " ").trim();
  return `${/^[\x20-\x7e]*$/.test(n) ? `"${n}"` : headerValue(n)} <${e}>`;
}
function rawEmail(m) {
  const lines = [
    `From: ${mailbox(m.fromName, m.fromEmail)}`,
    `To: ${mailbox(m.toName ?? null, m.to)}`,
    `Subject: ${headerValue(m.subject)}`,
    "MIME-Version: 1.0",
    'Content-Type: text/plain; charset="UTF-8"',
    "Content-Transfer-Encoding: base64"
  ];
  if (m.messageId) lines.push(`Message-ID: <${m.messageId}>`);
  if (m.unsubscribeUrl) {
    lines.push(`List-Unsubscribe: <${m.unsubscribeUrl}>, <mailto:${m.fromEmail.trim()}?subject=STOP>`);
    lines.push("List-Unsubscribe-Post: List-Unsubscribe=One-Click");
  }
  const body = b64(utf8(m.body.replace(/\r?\n/g, "\r\n"))).replace(/(.{76})/g, "$1\r\n");
  return base64url(`${lines.join("\r\n")}\r
\r
${body}`);
}
function gmailPlan(sentLast24h, dailyCap, windowMs, lastSentAt, now) {
  const left = Math.max(0, dailyCap - sentLast24h);
  const firstDelayMs = lastSentAt ? Math.max(0, lastSentAt + GMAIL_SEND_GAP_MS - now) : 0;
  if (!left || firstDelayMs >= windowMs) return { count: 0, firstDelayMs };
  const fit = 1 + Math.floor((windowMs - firstDelayMs - 1) / GMAIL_SEND_GAP_MS);
  return { count: Math.min(left, Math.max(0, fit)), firstDelayMs };
}
var addressOf = (from) => (from.match(/<([^>]+)>/)?.[1] ?? from).trim().toLowerCase();
function findReply(messages, ourMessageId, ourEmail) {
  const ours = messages.find((m) => m.id === ourMessageId);
  const after = ours ? ours.internalDate : 0;
  const me = ourEmail.trim().toLowerCase();
  const reply = messages.filter((m) => m.id !== ourMessageId && m.internalDate > after && addressOf(m.from) !== me).sort((a, b) => a.internalDate - b.internalDate)[0];
  return reply ? { ...reply, text: stripQuoted(reply.text) } : null;
}
function stripQuoted(text) {
  const out = [];
  for (const line of text.replace(/\r\n/g, "\n").split("\n")) {
    if (/^On .{4,120} wrote:\s*$/.test(line.trim()) || /^-{2,}\s*Original Message/i.test(line.trim())) break;
    if (line.trim().startsWith(">")) continue;
    out.push(line);
  }
  return out.join("\n").trim();
}
function payloadText(payload) {
  if (!payload) return "";
  if (payload.mimeType === "text/plain" && payload.body?.data) {
    const s = payload.body.data.replace(/-/g, "+").replace(/_/g, "/");
    const bin = atob(s + "===".slice((s.length + 3) % 4));
    return new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)));
  }
  for (const p of payload.parts ?? []) {
    const t = payloadText(p);
    if (t) return t;
  }
  return "";
}

// packages/engine/src/sources/cook.ts
var HOST = "https://datacatalog.cookcountyil.gov/resource";
var COOK = {
  values: `${HOST}/uzyt-m557.json`,
  addresses: `${HOST}/3723-97qp.json`,
  universe: `${HOST}/nj4t-kc8j.json`,
  sales: `${HOST}/wvhk-k5uv.json`
};

// packages/engine/src/sources/detroitLeads.ts
var BASE = "https://services2.arcgis.com/qvkbeam7Wirps6zC/ArcGIS/rest/services";
var LEAD_SOURCES = {
  parcels: `${BASE}/parcel_file_current/FeatureServer/0/query`,
  blight: `${BASE}/blight_tickets/FeatureServer/0/query`,
  vacant: `${BASE}/bseed_vacant_property_registrations/FeatureServer/0/query`,
  landBank: `${BASE}/DLBA_For_Sale/FeatureServer/0/query`
};

// packages/engine/src/addressSearch.ts
var STATE_CODES = new Set("AL AK AZ AR CA CO CT DE DC FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY".split(" "));

// packages/engine/src/sources/fulton.ts
var FULTON_ZIPS = ["30004", "30005", "30009", "30022", "30075", "30076", "30097", "30213", "30268", "30291", "30296", "30305", "30308", "30309", "30310", "30311", "30312", "30314", "30315", "30318", "30327", "30328", "30331", "30337", "30342", "30344", "30349", "30350", "30354"];

// packages/engine/src/sources/cityZips.ts
var zips = (s) => s.split(" ");
var CITY_ZIPS = {
  "cook-suburbs": zips("60004 60005 60007 60008 60010 60016 60018 60022 60025 60026 60043 60053 60056 60062 60067 60068 60070 60074 60076 60077 60090 60091 60093 60104 60107 60120 60130 60131 60153 60154 60155 60160 60162 60163 60164 60165 60169 60171 60173 60176 60192 60193 60194 60195 60201 60202 60203 60302 60304 60305 60402 60406 60409 60411 60415 60418 60419 60422 60425 60426 60428 60429 60430 60438 60439 60443 60445 60452 60453 60455 60456 60457 60458 60459 60461 60462 60463 60464 60465 60466 60467 60469 60471 60472 60473 60475 60476 60477 60478 60480 60482 60487 60501 60513 60525 60526 60534 60546 60558 60706 60707 60712 60714 60803 60804 60805 60827"),
  "ny-nyc": zips("10003 10011 10014 10016 10021 10024 10025 10027 10028 10030 10031 10035 10065 10075 10128 10301 10302 10303 10304 10305 10306 10307 10308 10309 10310 10312 10314 10451 10452 10453 10454 10455 10456 10457 10458 10459 10460 10461 10462 10463 10464 10465 10466 10467 10468 10469 10470 10471 10472 10473 10474 10475 11004 11101 11102 11103 11104 11105 11106 11201 11203 11204 11205 11206 11207 11208 11209 11210 11211 11212 11213 11214 11215 11216 11217 11218 11219 11220 11221 11222 11223 11224 11225 11226 11228 11229 11230 11231 11232 11233 11234 11235 11236 11237 11238 11249 11354 11355 11356 11357 11358 11360 11361 11362 11363 11364 11365 11366 11367 11368 11369 11370 11372 11373 11374 11375 11377 11378 11379 11385 11411 11412 11413 11414 11415 11416 11417 11418 11419 11420 11421 11422 11423 11426 11427 11428 11429 11432 11433 11434 11435 11436 11691 11692 11693 11694"),
  "co-denver": zips("80202 80203 80204 80205 80206 80207 80209 80210 80211 80212 80216 80218 80219 80220 80222 80223 80224 80230 80231 80236 80237 80238 80239 80246 80247 80249"),
  "oh-franklin": zips("43004 43016 43017 43026 43054 43081 43085 43119 43123 43125 43201 43202 43203 43204 43205 43206 43207 43209 43211 43212 43213 43214 43215 43219 43220 43221 43222 43223 43224 43227 43228 43229 43230 43231 43232 43235"),
  "pa-allegheny": zips("15014 15015 15017 15018 15024 15025 15030 15031 15034 15035 15037 15044 15045 15046 15049 15051 15056 15064 15065 15071 15076 15084 15086 15088 15090 15101 15102 15104 15106 15108 15110 15112 15116 15120 15122 15126 15129 15131 15132 15133 15135 15136 15137 15139 15140 15142 15143 15144 15145 15146 15147 15148 15201 15202 15203 15204 15205 15206 15207 15208 15209 15210 15211 15212 15213 15214 15215 15216 15217 15218 15219 15220 15221 15222 15223 15224 15225 15226 15227 15228 15229 15232 15233 15234 15235 15236 15237 15238 15239 15241 15243"),
  "wi-milwaukee": zips("53202 53204 53205 53206 53207 53208 53209 53210 53211 53212 53213 53214 53215 53216 53218 53219 53220 53221 53222 53223 53224 53225 53226 53227 53228"),
  "dc-washington": zips("20001 20002 20003 20005 20007 20008 20009 20010 20011 20012 20015 20016 20017 20018 20019 20020 20024 20032 20036 20037")
};

// packages/engine/src/coverage.ts
var MARKETS = [
  { id: "detroit", name: "Detroit", state: "MI", zips: ["482"], tier: "A", status: "live", prices: "City of Detroit sales records", sizes: true },
  { id: "cook", name: "Chicago", state: "IL", zips: ["606"], tier: "A", status: "bench", prices: "Cook County Assessor sales", sizes: true, note: "Graded on the City of Chicago townships", value: { lowCushion: 0.15 } },
  { id: "philadelphia", name: "Philadelphia", state: "PA", zips: ["191"], tier: "A", status: "bench", prices: "Philadelphia Department of Records transfers", sizes: true, note: "No county validity code: non-market deeds dropped by rule", value: { lowCushion: 0.15 } },
  { id: "pa-allegheny", name: "Pittsburgh and Allegheny County", state: "PA", zips: CITY_ZIPS["pa-allegheny"], tier: "A", status: "bench", prices: "Allegheny County sales (WPRDC)", sizes: true, note: "No owner names (county ordinance)", value: { lowCushion: 0.2 } },
  { id: "cuyahoga", name: "Cleveland and Cuyahoga County", state: "OH", zips: ["440", "441"], tier: "A", status: "bench", prices: "Cuyahoga County Fiscal Office sales", sizes: true, note: "No validity flag or buyer names" },
  { id: "va-york", name: "York County", state: "VA", zips: ["23690", "23692", "23693", "23696", "23185", "23188"], tier: "A", status: "bench", prices: "York County property records", sizes: true, note: "Williamsburg ZIPs 23185 and 23188 are shared with James City County, whose houses aren't on York's records", value: { lowCushion: 0.15 } },
  { id: "ga-fulton", name: "Fulton County", state: "GA", zips: FULTON_ZIPS, tier: "A", status: "bench", prices: "Fulton County assessor's yearly sales reports", sizes: true, note: "Sales are published once a year; ZIPs shared with DeKalb are left out", value: { lowCushion: 0.15 } },
  { id: "oh-franklin", name: "Columbus and Franklin County", state: "OH", zips: CITY_ZIPS["oh-franklin"], tier: "A", status: "bench", prices: "Franklin County Auditor validated sales", sizes: true, note: "Valid sales are published by whole years" },
  { id: "cook-suburbs", name: "Chicago's suburbs (Cook County)", state: "IL", zips: CITY_ZIPS["cook-suburbs"], tier: "A", status: "bench", prices: "Cook County Assessor sales", sizes: true },
  { id: "ny-nyc", name: "New York City", state: "NY", zips: CITY_ZIPS["ny-nyc"], tier: "A", status: "bench", prices: "NYC Department of Finance sales", sizes: true, note: "One to three family houses only" },
  { id: "co-denver", name: "Denver", state: "CO", zips: CITY_ZIPS["co-denver"], tier: "A", status: "bench", prices: "City and County of Denver property transfers", sizes: true },
  { id: "wi-milwaukee", name: "Milwaukee", state: "WI", zips: CITY_ZIPS["wi-milwaukee"], tier: "A", status: "bench", prices: "City of Milwaukee Assessor sales", sizes: true },
  { id: "dc-washington", name: "Washington", state: "DC", zips: CITY_ZIPS["dc-washington"], tier: "A", status: "bench", prices: "DC Office of Tax and Revenue sales", sizes: true }
];

// supabase/functions/_shared/db.ts
var env = (k) => (typeof Deno !== "undefined" ? Deno.env.get(k) : void 0) ?? "";
var base = () => `${env("SUPABASE_URL")}/rest/v1`;
var headers = (extra = {}) => {
  const key2 = env("SUPABASE_SERVICE_ROLE_KEY");
  return { apikey: key2, Authorization: `Bearer ${key2}`, "Content-Type": "application/json", ...extra };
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
var eq = (v) => `eq.${encodeURIComponent(v)}`;

// supabase/functions/_shared/cron.ts
var token = null;
async function fromCron(req) {
  if ((req.headers.get("Authorization") ?? "") === `Bearer ${env("SUPABASE_SERVICE_ROLE_KEY")}`) return true;
  const got = req.headers.get("x-cron-key") ?? "";
  if (!got) return false;
  if (!token) token = (await select("app_config?key=eq.cron_token&select=value"))[0]?.value ?? null;
  if (!token || got.length !== token.length) return false;
  let diff = 0;
  for (let i = 0; i < got.length; i++) diff |= got.charCodeAt(i) ^ token.charCodeAt(i);
  return diff === 0;
}

// supabase/functions/gmail/handler.ts
var CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS"
};
var json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });
var site = () => env("SITE_URL") || "https://acqdesk.app";
var redirectUri = () => env("GMAIL_REDIRECT_URI") || `${site()}/gmail`;
var back = (result) => new Response(null, { status: 302, headers: { Location: `${site()}/app?gmail=${encodeURIComponent(result)}` } });
var sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function signedIn(req) {
  const auth = req.headers.get("Authorization") ?? "";
  if (!/^Bearer\s+\S+/.test(auth)) return null;
  try {
    const r = await fetch(`${env("SUPABASE_URL")}/auth/v1/user`, { headers: { Authorization: auth, apikey: env("SUPABASE_ANON_KEY") }, signal: AbortSignal.timeout(5e3) });
    if (!r.ok) return null;
    const u = await r.json();
    return u.id ?? null;
  } catch {
    return null;
  }
}
var keyP = null;
function key() {
  if (!keyP) {
    const raw = Uint8Array.from(atob(env("GMAIL_TOKEN_KEY")), (c) => c.charCodeAt(0));
    if (raw.length !== 32) throw new Error("GMAIL_TOKEN_KEY must be 32 bytes, base64");
    keyP = crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["encrypt", "decrypt"]);
  }
  return keyP;
}
async function seal(text) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await key(), new TextEncoder().encode(text)));
  const all = new Uint8Array(iv.length + ct.length);
  all.set(iv);
  all.set(ct, iv.length);
  let bin = "";
  all.forEach((b) => bin += String.fromCharCode(b));
  return btoa(bin);
}
async function open(sealed) {
  const all = Uint8Array.from(atob(sealed), (c) => c.charCodeAt(0));
  const pt = await crypto.subtle.decrypt({ name: "AES-GCM", iv: all.slice(0, 12) }, await key(), all.slice(12));
  return new TextDecoder().decode(pt);
}
async function tokenCall(params) {
  const r = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: env("GOOGLE_CLIENT_ID"), client_secret: env("GOOGLE_CLIENT_SECRET"), ...params }),
    signal: AbortSignal.timeout(1e4)
  });
  const body = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(body.error || `token ${r.status}`);
  return body;
}
async function accessToken(a, force = false) {
  if (!force && a.access_token_enc && a.access_expires_at && new Date(a.access_expires_at).getTime() > Date.now() + 6e4) return open(a.access_token_enc);
  const t = await tokenCall({ grant_type: "refresh_token", refresh_token: await open(a.refresh_token_enc) });
  const expires = new Date(Date.now() + (t.expires_in ?? 3600) * 1e3).toISOString();
  const enc = await seal(t.access_token);
  await update("gmail_accounts", `user_id=${eq(a.user_id)}`, { access_token_enc: enc, access_expires_at: expires, last_error: null });
  a.access_token_enc = enc;
  a.access_expires_at = expires;
  return t.access_token;
}
async function gmail(a, path, init = {}) {
  const call = async (force) => fetch(`https://gmail.googleapis.com/gmail/v1/users/me/${path}`, {
    ...init,
    headers: { ...init.headers ?? {}, Authorization: `Bearer ${await accessToken(a, force)}`, "Content-Type": "application/json" },
    signal: AbortSignal.timeout(15e3)
  });
  const r = await call(false);
  return r.status === 401 ? call(true) : r;
}
async function connect(userId) {
  if (!env("GOOGLE_CLIENT_ID") || !env("GOOGLE_CLIENT_SECRET") || !env("GMAIL_TOKEN_KEY")) return json({ error: "Gmail isn't switched on yet." }, 503);
  await remove("gmail_oauth_states", `created_at=lt.${new Date(Date.now() - 36e5).toISOString()}`).catch(() => {
  });
  const [s] = await insert("gmail_oauth_states", { user_id: userId });
  const url = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  url.search = new URLSearchParams({
    client_id: env("GOOGLE_CLIENT_ID"),
    redirect_uri: redirectUri(),
    response_type: "code",
    scope: GMAIL_SCOPES.join(" "),
    access_type: "offline",
    prompt: "consent",
    include_granted_scopes: "true",
    state: s.state
  }).toString();
  return json({ url: url.toString() });
}
async function callback(u) {
  const state = u.searchParams.get("state") ?? "";
  const code = u.searchParams.get("code") ?? "";
  if (u.searchParams.get("error")) return back("cancelled");
  if (!/^[0-9a-f-]{36}$/.test(state) || !code) return back("failed");
  const [s] = await select(`gmail_oauth_states?state=${eq(state)}&select=user_id,created_at`);
  await remove("gmail_oauth_states", `state=${eq(state)}`).catch(() => {
  });
  if (!s || Date.now() - new Date(s.created_at).getTime() > 15 * 6e4) return back("expired");
  try {
    const t = await tokenCall({ grant_type: "authorization_code", code, redirect_uri: redirectUri() });
    if (!t.refresh_token || !t.access_token) return back("failed");
    const claims = JSON.parse(atob((t.id_token ?? "..").split(".")[1].replace(/-/g, "+").replace(/_/g, "/")));
    if (!claims.email) return back("failed");
    await insert(
      "gmail_accounts",
      {
        user_id: s.user_id,
        email: claims.email.toLowerCase(),
        refresh_token_enc: await seal(t.refresh_token),
        access_token_enc: await seal(t.access_token),
        access_expires_at: new Date(Date.now() + (t.expires_in ?? 3600) * 1e3).toISOString(),
        connected_at: (/* @__PURE__ */ new Date()).toISOString(),
        last_error: null
      },
      { upsert: "user_id", returning: false }
    );
    return back("connected");
  } catch (e) {
    console.error("gmail callback failed", e instanceof Error ? e.message : String(e));
    return back("failed");
  }
}
async function disconnect(userId) {
  const [a] = await select(`gmail_accounts?user_id=${eq(userId)}&select=*`);
  if (a) {
    try {
      await fetch(`https://oauth2.googleapis.com/revoke?token=${encodeURIComponent(await open(a.refresh_token_enc))}`, { method: "POST", signal: AbortSignal.timeout(8e3) });
    } catch {
    }
    await remove("gmail_accounts", `user_id=${eq(userId)}`);
  }
  await update("buyer_intros", `sent_by=${eq(userId)}&status=eq.queued`, { status: "approved", via: "mail_app" });
  return json({ connected: false });
}
async function sendFor(senderId, rows, deadline) {
  let sent = 0, failed = 0;
  const [a] = await select(`gmail_accounts?user_id=${eq(senderId)}&select=*`);
  if (!a) {
    for (const r of rows) await update("buyer_intros", `id=${eq(r.id)}`, { status: "approved", via: "mail_app", send_error: "Gmail isn't connected" });
    return { sent, failed: rows.length };
  }
  const cap = Number((await select(`app_config?key=eq.intros_daily&select=value`))[0]?.value ?? 100) || 100;
  const since = new Date(Date.now() - 864e5).toISOString();
  const last24 = (await select(`buyer_intros?sent_by=${eq(senderId)}&via=eq.gmail&sent_at=gt.${since}&select=id&limit=1000`)).length;
  const plan = gmailPlan(last24, cap, deadline - Date.now(), a.last_sent_at ? new Date(a.last_sent_at).getTime() : null, Date.now());
  if (plan.firstDelayMs) await sleep(plan.firstDelayMs);
  const [desk] = await select(`profiles?id=${eq(rows[0].user_id)}&select=sender_name`);
  for (const r of rows.slice(0, plan.count)) {
    if (Date.now() > deadline) break;
    if (!r.contact_id) {
      await update("buyer_intros", `id=${eq(r.id)}`, { status: "cancelled" });
      continue;
    }
    {
      const [c] = await select(`buyer_contacts?id=${eq(r.contact_id)}&select=do_not_contact,unsub_token`);
      if (c?.do_not_contact) {
        await update("buyer_intros", `id=${eq(r.id)}`, { status: "cancelled" });
        continue;
      }
      try {
        const raw = rawEmail({ fromName: desk?.sender_name ?? null, fromEmail: a.email, to: r.email, toName: r.name, subject: r.subject, body: r.body, unsubscribeUrl: c ? `${site()}/stop?u=${c.unsub_token}` : null });
        const res = await gmail(a, "messages/send", { method: "POST", body: JSON.stringify({ raw }) });
        if (res.ok) {
          const m = await res.json();
          const now = (/* @__PURE__ */ new Date()).toISOString();
          await update("buyer_intros", `id=${eq(r.id)}`, { status: "sent", sent_at: now, gmail_message_id: m.id, gmail_thread_id: m.threadId, send_error: null });
          await update("buyer_contacts", `id=${eq(r.contact_id)}`, { last_contacted_at: now });
          await update("gmail_accounts", `user_id=${eq(senderId)}`, { last_sent_at: now });
          sent++;
        } else {
          const text = (await res.text()).slice(0, 300);
          const fatal = res.status === 400 || res.status === 403;
          await update("buyer_intros", `id=${eq(r.id)}`, {
            send_tries: r.send_tries + 1,
            send_error: res.status === 403 ? "Gmail refused the send (check the connection in Settings)" : `Gmail answered ${res.status}`,
            ...fatal || r.send_tries + 1 >= 3 ? { status: "failed" } : {}
          });
          if (res.status === 403) await update("gmail_accounts", `user_id=${eq(senderId)}`, { last_error: text });
          failed++;
        }
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        if (/invalid_grant/.test(msg)) {
          await update("gmail_accounts", `user_id=${eq(senderId)}`, { last_error: "Google ended the connection. Reconnect Gmail in Settings." });
          await update("buyer_intros", `sent_by=${eq(senderId)}&status=eq.queued`, { status: "failed", send_error: "Reconnect Gmail" });
          return { sent, failed: failed + 1 };
        }
        await update("buyer_intros", `id=${eq(r.id)}`, { send_tries: r.send_tries + 1, send_error: "Couldn't reach Gmail", ...r.send_tries + 1 >= 3 ? { status: "failed" } : {} });
        failed++;
      }
      await sleep(GMAIL_SEND_GAP_MS);
    }
  }
  return { sent, failed };
}
async function syncReplies(deadline) {
  const since = new Date(Date.now() - 30 * 864e5).toISOString();
  const rows = await select(
    `buyer_intros?via=eq.gmail&status=eq.sent&sent_at=gt.${since}&gmail_thread_id=not.is.null&select=id,sent_by,gmail_thread_id,gmail_message_id&order=reply_checked_at.asc.nullsfirst&limit=40`
  );
  const accounts = /* @__PURE__ */ new Map();
  let found = 0;
  for (const r of rows) {
    if (Date.now() > deadline) break;
    if (!accounts.has(r.sent_by)) accounts.set(r.sent_by, (await select(`gmail_accounts?user_id=${eq(r.sent_by)}&select=*`))[0] ?? null);
    const a = accounts.get(r.sent_by);
    if (!a) continue;
    try {
      const res = await gmail(a, `threads/${encodeURIComponent(r.gmail_thread_id)}?format=full`);
      if (res.ok) {
        const t = await res.json();
        const msgs = (t.messages ?? []).map((m) => ({
          id: m.id,
          internalDate: Number(m.internalDate),
          from: m.payload?.headers?.find((h) => h.name.toLowerCase() === "from")?.value ?? "",
          text: payloadText(m.payload)
        }));
        const reply = findReply(msgs, r.gmail_message_id, a.email);
        if (reply && reply.text) {
          await rpc("apply_intro_reply", { p_id: r.id, p_text: reply.text, p_kind: buyerReplyKind(reply.text) });
          found++;
        }
      }
    } catch (e) {
      console.error("gmail reply check failed", e instanceof Error ? e.message : String(e));
    }
    await update("buyer_intros", `id=${eq(r.id)}`, { reply_checked_at: (/* @__PURE__ */ new Date()).toISOString() });
  }
  return found;
}
async function work() {
  const deadline = Date.now() + 75e3;
  const queued = await select(`buyer_intros?status=eq.queued&select=id,user_id,contact_id,email,name,subject,body,sent_by,send_tries&order=approved_at.asc&limit=300`);
  const bySender = /* @__PURE__ */ new Map();
  for (const q of queued) bySender.set(q.sent_by, [...bySender.get(q.sent_by) ?? [], q]);
  const results = await Promise.all([...bySender].map(([s, rows]) => sendFor(s, rows, deadline)));
  const replies = (/* @__PURE__ */ new Date()).getUTCMinutes() % 10 === 3 ? await syncReplies(deadline) : 0;
  return json({ sent: results.reduce((n, r) => n + r.sent, 0), failed: results.reduce((n, r) => n + r.failed, 0), replies });
}
async function handle(req) {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  const u = new URL(req.url);
  if (req.method === "GET") return u.searchParams.has("state") || u.searchParams.has("error") ? callback(u) : json({ ok: true });
  let b = {};
  try {
    b = await req.json();
  } catch {
    return json({ error: "Send JSON." }, 400);
  }
  try {
    if (b.action === "work") {
      if (!await fromCron(req)) return json({ error: "Not allowed." }, 403);
      return await work();
    }
    const userId = await signedIn(req);
    if (!userId) return json({ error: "Sign in again." }, 401);
    if (b.action === "connect") return await connect(userId);
    if (b.action === "disconnect") return await disconnect(userId);
    return json({ error: "Unknown action." }, 400);
  } catch (e) {
    console.error("gmail failed", e instanceof Error ? e.message : String(e));
    return json({ error: "Gmail didn't answer. Try again in a minute." }, 500);
  }
}

// supabase/functions/gmail/entry.ts
globalThis.Deno.serve(handle);
