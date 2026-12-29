// packages/engine/src/billing.ts
var PRICES = {
  // Dec 24 (Elijah): Starter $50 with a 3-month minimum, Pro $150, Founder $100 for the first 100, Ultra $450.
  founder_monthly: 1e4,
  standard_monthly: 15e3,
  home_monthly: 5e3,
  starter_monthly: 4900,
  desk_pro_monthly: 45e3,
  // Dec 28 (Elijah): yearly is the same rate as monthly, twelve months paid at once. No discount, so never call it a saving.
  founder_annual: 12e4,
  standard_annual: 18e4,
  home_annual: 6e4,
  desk_pro_annual: 54e4,
  custom_annual: 6e5
};
var dollars = (cents) => `$${(cents / 100).toLocaleString("en-US", { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;

// supabase/functions/_shared/turnstile.ts
var VERIFY_URL = "https://challenges.cloudflare.com/turnstile/v0/siteverify";
var MAX_TOKEN = 2048;
var PROD_HOSTS = ["acqdesk.app", "www.acqdesk.app"];
function allowedHosts(env2) {
  const extra = (env2("TURNSTILE_EXTRA_HOSTNAMES") ?? "").split(",").map((h) => h.trim().toLowerCase()).filter((h) => h && h !== "localhost" && h !== "127.0.0.1" && h !== "[::1]");
  return /* @__PURE__ */ new Set([...PROD_HOSTS, ...extra]);
}
function judge(answer, action, hosts) {
  if (!answer || typeof answer !== "object") return false;
  const a = answer;
  if (a.success !== true) return false;
  if (a.action !== action) return false;
  if (typeof a.hostname !== "string" || !hosts.has(a.hostname.toLowerCase())) return false;
  return true;
}
async function verifyTurnstile(token, ip, action, env2, fetchImpl = fetch) {
  const secret = env2("TURNSTILE_SECRET_KEY");
  if (!secret) return "off";
  if (typeof token !== "string" || !token || token.length > MAX_TOKEN) return "fail";
  try {
    const body = new URLSearchParams({ secret, response: token });
    if (ip) body.set("remoteip", ip);
    const r = await fetchImpl(VERIFY_URL, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body,
      signal: AbortSignal.timeout(8e3)
    });
    if (!r.ok) return "fail";
    const answer = await r.json().catch(() => null);
    return judge(answer, action, allowedHosts(env2)) ? "ok" : "fail";
  } catch {
    return "fail";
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
var eq = (v) => `eq.${encodeURIComponent(v)}`;

// supabase/functions/waitlist/handler.ts
var CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS"
};
var json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });
var EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
var UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
var spotLine = (spot) => spot ? `You're #${spot} on the Acq.Desk waitlist.` : "You're on the Acq.Desk waitlist.";
var seatLine = () => `Your spot holds a Founder seat at ${dollars(PRICES.founder_monthly)} a month until public signup opens on January 2, 2027. Subscribe by then to keep it.`;
var referUrl = (spot) => `https://acqdesk.app/?ref=${spot}`;
var referLine = (spot) => `Know a wholesaler or investor who'd want this? Send them ${referUrl(spot)} so we know you sent them.`;
function welcome(email, token, spot = null, reserved = false) {
  const unsub = `https://acqdesk.app/unsubscribe?t=${token}`;
  const founder = dollars(PRICES.founder_monthly);
  const standard = dollars(PRICES.standard_monthly);
  const custom = dollars(PRICES.custom_annual);
  const subject = spot ? `You're #${spot} on the Acq.Desk waitlist` : "You're on the Acq.Desk waitlist";
  const text = [
    spotLine(spot),
    ...reserved ? [seatLine()] : [],
    "",
    "Waitlist members can create an account with this email, and can subscribe on January 1, 2027.",
    "Public signup and subscriptions open January 2, 2027.",
    "",
    `Founder pricing is the Pro plan at ${founder} a month for the first 100 subscribers, locked for life while that subscription stays active.`,
    `Pro is ${standard} a month. Ultra is ${dollars(PRICES.desk_pro_monthly)} a month and adds priority agent runs, CSV export, bulk analyze and 5 seats. Starter, for buying a home to live in, is ${dollars(PRICES.home_monthly)} a month with a 3-month minimum. Every plan starts with 7 days free, then billed monthly, or yearly at the same rate.`,
    `Custom markets start from ${custom} a year. Reply to this email or write hello@acqdesk.app.`,
    "",
    "Nothing is sent, signed, or spent until you say yes.",
    ...spot ? ["", referLine(spot)] : [],
    "",
    `Unsubscribe: ${unsub}`,
    "Acq.Desk \xB7 hello@acqdesk.app"
  ].join("\n");
  const html = `<div style="font-family:Inter,system-ui,sans-serif;color:#121513;line-height:1.5;max-width:560px">
<p>${spotLine(spot)}${reserved ? ` ${seatLine()}` : ""}</p>
<p>Waitlist members can create an account with this email, and can subscribe on January 1, 2027. Public signup and subscriptions open January 2, 2027.</p>
<p><b>Founder</b> is the Pro plan at ${founder} a month for the first 100 subscribers, locked for life while that subscription stays active. <b>Pro</b> is ${standard} a month. <b>Ultra</b> is ${dollars(PRICES.desk_pro_monthly)} a month and adds priority agent runs, CSV export, bulk analyze and 5 seats. Starter, for buying a home to live in, is ${dollars(PRICES.home_monthly)} a month with a 3-month minimum. Every plan starts with 7 days free, then billed monthly, or yearly at the same rate. <b>Custom</b> markets start from ${custom} a year. Reply to this email or write <a href="mailto:hello@acqdesk.app">hello@acqdesk.app</a>.</p>
<p>Nothing is sent, signed, or spent until you say yes.</p>${spot ? `
<p>${referLine(spot).replace(referUrl(spot), `<a href="${referUrl(spot)}">${referUrl(spot).replace("https://", "")}</a>`)}</p>` : ""}
<p style="color:#5C625F;font-size:14px">You're receiving this because ${email} joined the waitlist at acqdesk.app. <a href="${unsub}">Unsubscribe</a>.</p>
</div>`;
  return { subject, text, html };
}
function spotNote(email, token, spot) {
  const unsub = `https://acqdesk.app/unsubscribe?t=${token}`;
  const subject = `You're #${spot} on the Acq.Desk waitlist`;
  const text = [
    `You're #${spot} on the Acq.Desk waitlist.`,
    "",
    "Waitlist spots now have numbers, given in the order people joined. Yours is saved to this email, and nothing else about your place changes.",
    "",
    "Waitlist members can create an account with this email now, and can subscribe on January 1, 2027.",
    "",
    "Questions? Reply to this email or write hello@acqdesk.app.",
    "",
    `Unsubscribe: ${unsub}`,
    "Acq.Desk \xB7 hello@acqdesk.app"
  ].join("\n");
  const html = `<div style="font-family:Inter,system-ui,sans-serif;color:#121513;line-height:1.5;max-width:560px">
<p style="font-size:20px;font-weight:700">You're #${spot} on the Acq.Desk waitlist.</p>
<p>Waitlist spots now have numbers, given in the order people joined. Yours is saved to this email, and nothing else about your place changes.</p>
<p>Waitlist members can create an account with this email now, and can subscribe on January 1, 2027.</p>
<p>Questions? Reply to this email or write <a href="mailto:hello@acqdesk.app">hello@acqdesk.app</a>.</p>
<p style="color:#5C625F;font-size:14px">You're receiving this because ${email} joined the waitlist at acqdesk.app. <a href="${unsub}">Unsubscribe</a>.</p>
</div>`;
  return { subject, text, html };
}
async function sendWelcome(email, token, spot = null, reserved = false) {
  return await sendMail(email, token, welcome(email, token, spot, reserved));
}
async function sendMail(email, token, msg) {
  const key = env("RESEND_API_KEY");
  if (!key) return false;
  const oneClick = `https://hnonwatsxxmhwypbjtzt.supabase.co/functions/v1/waitlist?action=unsubscribe&token=${token}`;
  const r = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      from: "Acq.Desk <hello@acqdesk.app>",
      to: [email],
      reply_to: "hello@acqdesk.app",
      subject: msg.subject,
      text: msg.text,
      html: msg.html,
      headers: {
        "List-Unsubscribe": `<${oneClick}>, <mailto:hello@acqdesk.app?subject=Unsubscribe%20${encodeURIComponent(email)}>`,
        "List-Unsubscribe-Post": "List-Unsubscribe=One-Click"
      }
    }),
    signal: AbortSignal.timeout(8e3)
  });
  if (!r.ok) {
    console.error("waitlist email failed", r.status, (await r.text()).slice(0, 300));
    return false;
  }
  return true;
}
async function unsubscribe(token) {
  if (!token || !UUID.test(token)) return json({ ok: false }, 400);
  const ok = await rpc("unsubscribe_waitlist", { p_token: token });
  return json({ ok: !!ok });
}
var ATTR_KEYS = ["utm_source", "utm_medium", "utm_campaign", "utm_term", "utm_content", "gclid", "fbclid", "twclid"];
function attributionOf(raw) {
  if (!raw || typeof raw !== "object") return {};
  const out = {};
  for (const k of ATTR_KEYS) {
    const v = raw[k];
    if (typeof v === "string" && v.trim()) out[k] = v.trim().slice(0, 200);
  }
  return out;
}
async function turnstileOk(token, ip) {
  return await verifyTurnstile(token, ip, "waitlist", env) !== "fail";
}
async function join(b, ip) {
  const email = (b.email ?? "").trim().toLowerCase();
  if (!EMAIL.test(email) || email.length > 254) return json({ error: "Enter a valid email." }, 400);
  try {
    const allowed = await rpc("rate_allow", { p_key: `waitlist:${ip || "unknown"}`, p_limit: 8, p_seconds: 3600 });
    if (!allowed) return json({ error: "Too many tries from this network. Please wait and try again." }, 429);
  } catch (e) {
    if (!/rate_allow|PGRST202|404/.test(String(e))) throw e;
  }
  if (!await turnstileOk(b.turnstile, ip)) return json({ error: "Confirm you're a person, then try again." }, 400);
  const base2 = { p_email: email, p_role: b.role ?? null, p_market: b.market ?? null, p_source: b.source ?? null };
  try {
    await rpc("join_waitlist", { ...base2, p_attribution: attributionOf(b.attribution) });
  } catch (e) {
    if (!/p_attribution|PGRST202/.test(String(e))) throw e;
    await rpc("join_waitlist", base2);
  }
  const rows = await select(
    `waitlist?email=${eq(email)}&select=unsub_token,welcome_sent_at,unsubscribed_at,spot`
  ).catch(() => select(
    `waitlist?email=${eq(email)}&select=unsub_token,welcome_sent_at,unsubscribed_at`
  ));
  const row = rows[0];
  const spot = typeof row?.spot === "number" ? row.spot : null;
  if (!row?.unsub_token || row.unsubscribed_at || row.welcome_sent_at) return json({ ok: true, emailed: false, spot });
  const reserved = spot ? !!await rpc("founder_seat_reserved", { p_email: email }).catch(() => false) : false;
  const emailed = await sendWelcome(email, row.unsub_token, spot, reserved).catch((e) => {
    console.error("waitlist email error", e instanceof Error ? e.message : String(e));
    return false;
  });
  if (emailed) {
    const now = (/* @__PURE__ */ new Date()).toISOString();
    await update("waitlist", `email=${eq(email)}`, spot ? { welcome_sent_at: now, spot_note_sent_at: now } : { welcome_sent_at: now });
  }
  return json({ ok: true, emailed, spot });
}
async function cronOk(req) {
  const k = req.headers.get("x-cron-key") ?? "";
  if (k.length < 16) return false;
  const row = (await select(`app_config?key=eq.cron_token&select=value`))[0];
  return !!row && row.value === k;
}
async function spotNotes() {
  const due = await select(
    `waitlist?is_test=eq.false&spot=not.is.null&welcome_sent_at=not.is.null&unsubscribed_at=is.null&spot_note_sent_at=is.null&select=email,unsub_token,spot&order=spot.asc&limit=50`
  );
  const sent = [];
  const failed = [];
  for (const r of due) {
    const ok = await sendMail(r.email, r.unsub_token, spotNote(r.email, r.unsub_token, r.spot)).catch(() => false);
    if (ok) {
      await update("waitlist", `email=${eq(r.email)}`, { spot_note_sent_at: (/* @__PURE__ */ new Date()).toISOString() });
      sent.push(r.spot);
    } else failed.push(r.spot);
  }
  return json({ ok: true, sent, failed });
}
async function handle(req) {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "POST only." }, 405);
  const url = new URL(req.url);
  const raw = await req.text();
  let body = {};
  if (raw && raw.trim().startsWith("{")) {
    try {
      body = JSON.parse(raw);
    } catch {
      return json({ error: "Send JSON." }, 400);
    }
  }
  const action = body.action || url.searchParams.get("action") || (raw.includes("List-Unsubscribe=One-Click") ? "unsubscribe" : "join");
  try {
    if (action === "unsubscribe") return await unsubscribe(body.token || url.searchParams.get("token"));
    if (action === "spot_notes") {
      if (!await cronOk(req)) return json({ error: "Not allowed." }, 403);
      return await spotNotes();
    }
    const ip = (req.headers.get("cf-connecting-ip") || req.headers.get("x-forwarded-for") || "").split(",")[0].trim();
    return await join(body, ip);
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    console.error("waitlist failed", action, msg);
    if (/invalid email|22023/.test(msg)) return json({ error: "Enter a valid email." }, 400);
    return json({ error: "Couldn't add you just now. Please try again." }, 500);
  }
}

// supabase/functions/waitlist/entry.ts
globalThis.Deno.serve(handle);
