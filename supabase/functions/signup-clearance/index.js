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
async function rpc(fn, args) {
  const r = await fetch(`${base()}/rpc/${fn}`, { method: "POST", headers: headers(), body: JSON.stringify(args), signal: AbortSignal.timeout(8e3) });
  if (!r.ok) throw new Error(`db rpc ${fn}: ${r.status} ${await r.text()}`);
  const text = await r.text();
  return text ? JSON.parse(text) : null;
}

// supabase/functions/signup-clearance/handler.ts
var CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS"
};
var json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });
var EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
async function handle(req) {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "POST only." }, 405);
  let body = {};
  try {
    body = await req.json();
  } catch {
    return json({ error: "Send JSON." }, 400);
  }
  const email = (body.email ?? "").trim().toLowerCase();
  if (!EMAIL.test(email) || email.length > 254) return json({ error: "Enter a valid email." }, 400);
  const ip = (req.headers.get("cf-connecting-ip") || req.headers.get("x-forwarded-for") || "").split(",")[0].trim();
  const result = await verifyTurnstile(body.token, ip, "signup", env);
  if (result === "off") return json({ ok: true, enforced: false });
  if (result !== "ok") return json({ error: "Confirm you're a person, then try again." }, 400);
  await rpc("record_signup_clearance", { p_email: email, p_minutes: 20 });
  return json({ ok: true, enforced: true });
}

// supabase/functions/signup-clearance/entry.ts
globalThis.Deno.serve(handle);
