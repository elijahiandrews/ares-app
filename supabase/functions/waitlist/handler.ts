// Waitlist join + welcome email. The marketing site calls this with the public anon key.
// Deploy with JWT verification OFF so a mail client's one-click unsubscribe (no Supabase token) can POST.
// The join still works if JWT verification stays on, because the site sends the anon key.
// RESEND_API_KEY is optional: without it the person is still added and emailed is false.
//   {"action":"join", email, role?, market?, source?}
//   POST ?action=unsubscribe&token=   (List-Unsubscribe one-click, or {"action":"unsubscribe","token"})
import { PRICES, dollars } from "../../../packages/engine/src/billing";
import { env, eq, rpc, select, update } from "../_shared/db";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });

const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function welcome(email: string, token: string): { subject: string; text: string; html: string } {
  const unsub = `https://acqdesk.app/unsubscribe?t=${token}`;
  const founder = dollars(PRICES.founder_monthly);
  const standard = dollars(PRICES.standard_monthly);
  const custom = dollars(PRICES.custom_annual);
  const subject = "You're on the Acq.Desk waitlist";
  const text = [
    "You're on the Acq.Desk waitlist.",
    "",
    "Waitlist members can create an account with this email, and can subscribe on January 1, 2027.",
    "Public signup and subscriptions open January 2, 2027.",
    "",
    `Founder pricing is ${founder} a month for the first 100 monthly subscribers, locked for life while that subscription stays active. It is monthly only.`,
    `Desk is ${standard} a month. Desk Pro is ${dollars(PRICES.desk_pro_monthly)} a month and adds priority agent runs, CSV export and 3 seats. Every plan starts with 30 days free.`,
    `Custom markets start from ${custom} a year. Reply to this email or write hello@acqdesk.app.`,
    "",
    "Nothing is sent, signed, or spent until you say yes.",
    "",
    `Unsubscribe: ${unsub}`,
    "Acq.Desk · hello@acqdesk.app",
  ].join("\n");
  const html = `<div style="font-family:Inter,system-ui,sans-serif;color:#121513;line-height:1.5;max-width:560px">
<p>You're on the Acq.Desk waitlist.</p>
<p>Waitlist members can create an account with this email, and can subscribe on January 1, 2027. Public signup and subscriptions open January 2, 2027.</p>
<p><b>Founder</b> is ${founder} a month for the first 100 monthly subscribers, locked for life while that subscription stays active. It is monthly only. <b>Desk</b> is ${standard} a month. <b>Desk Pro</b> is ${dollars(PRICES.desk_pro_monthly)} a month and adds priority agent runs, CSV export and 3 seats. Every plan starts with 30 days free. <b>Custom</b> markets start from ${custom} a year. Reply to this email or write <a href="mailto:hello@acqdesk.app">hello@acqdesk.app</a>.</p>
<p>Nothing is sent, signed, or spent until you say yes.</p>
<p style="color:#5C625F;font-size:14px">You're receiving this because ${email} joined the waitlist at acqdesk.app. <a href="${unsub}">Unsubscribe</a>.</p>
</div>`;
  return { subject, text, html };
}

async function sendWelcome(email: string, token: string): Promise<boolean> {
  const key = env("RESEND_API_KEY");
  if (!key) return false;
  const msg = welcome(email, token);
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
        "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
      },
    }),
    signal: AbortSignal.timeout(8000),
  });
  if (!r.ok) {
    console.error("waitlist email failed", r.status, (await r.text()).slice(0, 300));
    return false;
  }
  return true;
}

async function unsubscribe(token: string | null): Promise<Response> {
  if (!token || !UUID.test(token)) return json({ ok: false }, 400);
  const ok = await rpc<boolean>("unsubscribe_waitlist", { p_token: token });
  return json({ ok: !!ok });
}

const ATTR_KEYS = ["utm_source", "utm_medium", "utm_campaign", "utm_term", "utm_content", "gclid", "fbclid", "twclid"] as const;

function attributionOf(raw: unknown): Record<string, string> {
  if (!raw || typeof raw !== "object") return {};
  const out: Record<string, string> = {};
  for (const k of ATTR_KEYS) {
    const v = (raw as Record<string, unknown>)[k];
    if (typeof v === "string" && v.trim()) out[k] = v.trim().slice(0, 200);
  }
  return out;
}

async function turnstileOk(token: string | undefined, ip: string): Promise<boolean> {
  const secret = env("TURNSTILE_SECRET_KEY");
  if (!secret) return true;
  if (!token) return false;
  const r = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ secret, response: token, remoteip: ip }),
    signal: AbortSignal.timeout(8000),
  });
  const j = (await r.json().catch(() => null)) as { success?: boolean } | null;
  return !!j?.success;
}

async function join(b: { email?: string; role?: string | null; market?: string | null; source?: string | null; attribution?: unknown; turnstile?: string }, ip: string): Promise<Response> {
  const email = (b.email ?? "").trim().toLowerCase();
  if (!EMAIL.test(email) || email.length > 254) return json({ error: "Enter a valid email." }, 400);
  try {
    const allowed = await rpc<boolean>("rate_allow", { p_key: `waitlist:${ip || "unknown"}`, p_limit: 8, p_seconds: 3600 });
    if (!allowed) return json({ error: "Too many tries from this network. Please wait and try again." }, 429);
  } catch (e) {
    // rate_allow arrives with migration 0024. Until then, don't block the join.
    if (!/rate_allow|PGRST202|404/.test(String(e))) throw e;
  }
  if (!(await turnstileOk(b.turnstile, ip))) return json({ error: "Confirm you're a person, then try again." }, 400);
  const base = { p_email: email, p_role: b.role ?? null, p_market: b.market ?? null, p_source: b.source ?? null };
  try {
    await rpc("join_waitlist", { ...base, p_attribution: attributionOf(b.attribution) });
  } catch (e) {
    if (!/p_attribution|PGRST202/.test(String(e))) throw e;
    await rpc("join_waitlist", base);
  }
  const [row] = await select<{ unsub_token: string; welcome_sent_at: string | null; unsubscribed_at: string | null }>(
    `waitlist?email=${eq(email)}&select=unsub_token,welcome_sent_at,unsubscribed_at`,
  );
  if (!row?.unsub_token || row.unsubscribed_at || row.welcome_sent_at) return json({ ok: true, emailed: false });
  const emailed = await sendWelcome(email, row.unsub_token).catch((e) => {
    console.error("waitlist email error", e instanceof Error ? e.message : String(e));
    return false;
  });
  if (emailed) await update("waitlist", `email=${eq(email)}`, { welcome_sent_at: new Date().toISOString() });
  return json({ ok: true, emailed });
}

export async function handle(req: Request): Promise<Response> {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "POST only." }, 405);
  const url = new URL(req.url);
  const raw = await req.text();
  let body: { action?: string; email?: string; role?: string | null; market?: string | null; source?: string | null; token?: string; attribution?: unknown; turnstile?: string } = {};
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
    const ip = (req.headers.get("cf-connecting-ip") || req.headers.get("x-forwarded-for") || "").split(",")[0].trim();
    return await join(body, ip);
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    console.error("waitlist failed", action, msg);
    if (/invalid email|22023/.test(msg)) return json({ error: "Enter a valid email." }, 400);
    return json({ error: "Couldn't add you just now. Please try again." }, 500);
  }
}
