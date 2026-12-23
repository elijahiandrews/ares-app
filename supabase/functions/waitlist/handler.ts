// Waitlist join + welcome email. The marketing site calls this with the public anon key.
// Deploy with JWT verification OFF so a mail client's one-click unsubscribe (no Supabase token) can POST.
// The join still works if JWT verification stays on, because the site sends the anon key.
// RESEND_API_KEY is optional: without it the person is still added and emailed is false.
//   {"action":"join", email, role?, market?, source?}
//   POST ?action=unsubscribe&token=   (List-Unsubscribe one-click, or {"action":"unsubscribe","token"})
//   {"action":"spot_notes"} with the x-cron-key header: one-time "your spot" email to members who joined before
//   spots existed (welcome sent, no note yet). Each person gets it once (spot_note_sent_at).
// Spots (migration 0043): every real sign-up gets the next number in join order; the welcome email and the
// join answer carry it. Test rows (example domains, is_test) have no spot.
import { PRICES, dollars } from "../../../packages/engine/src/billing";
import { verifyTurnstile } from "../_shared/turnstile";
import { env, eq, rpc, select, update } from "../_shared/db";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });

const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const spotLine = (spot: number | null) => (spot ? `You're #${spot} on the Acq.Desk waitlist.` : "You're on the Acq.Desk waitlist.");
// Migration 0044: the first 100 spots each hold a Founder seat until public signup opens (Jan 2, 2027, 12:00 AM Central).
const seatLine = () => `Your spot holds a Founder seat at ${dollars(PRICES.founder_monthly)} a month until public signup opens on January 2, 2027. Subscribe by then to keep it.`;

/** The share link carries the member's spot number only (no email or name); the site records it as the join source. */
const referUrl = (spot: number) => `https://acqdesk.app/?ref=${spot}`;
const referLine = (spot: number) => `Know a wholesaler or investor who'd want this? Send them ${referUrl(spot)} so we know you sent them.`;

function welcome(email: string, token: string, spot: number | null = null, reserved = false): { subject: string; text: string; html: string } {
  const unsub = `https://acqdesk.app/unsubscribe?t=${token}`;
  const founder = dollars(PRICES.founder_monthly);
  const standard = dollars(PRICES.standard_monthly);
  const custom = dollars(PRICES.custom_annual);
  const subject = spot ? `You're #${spot} on the Acq.Desk waitlist` : "You're on the Acq.Desk waitlist";
  const text = [
    spotLine(spot),
    ...(reserved ? [seatLine()] : []),
    "",
    "Waitlist members can create an account with this email, and can subscribe on January 1, 2027.",
    "Public signup and subscriptions open January 2, 2027.",
    "",
    `Founder pricing is ${founder} a month for the first 100 monthly subscribers, locked for life while that subscription stays active. It is monthly only.`,
    `Acq.Desk is ${standard} a month. Acq.Desk Pro is ${dollars(PRICES.desk_pro_monthly)} a month and adds priority agent runs, CSV export, bulk analyze and 5 seats. Both start with 7 days free, then billed monthly. Homebuyer, for buying a home to live in, is ${dollars(PRICES.home_monthly)} a month with a 3-month minimum and no free trial.`,
    `Custom markets start from ${custom} a year. Reply to this email or write hello@acqdesk.app.`,
    "",
    "Nothing is sent, signed, or spent until you say yes.",
    ...(spot ? ["", referLine(spot)] : []),
    "",
    `Unsubscribe: ${unsub}`,
    "Acq.Desk · hello@acqdesk.app",
  ].join("\n");
  const html = `<div style="font-family:Inter,system-ui,sans-serif;color:#121513;line-height:1.5;max-width:560px">
<p>${spotLine(spot)}${reserved ? ` ${seatLine()}` : ""}</p>
<p>Waitlist members can create an account with this email, and can subscribe on January 1, 2027. Public signup and subscriptions open January 2, 2027.</p>
<p><b>Founder</b> is ${founder} a month for the first 100 monthly subscribers, locked for life while that subscription stays active. It is monthly only. <b>Acq.Desk</b> is ${standard} a month. <b>Acq.Desk Pro</b> is ${dollars(PRICES.desk_pro_monthly)} a month and adds priority agent runs, CSV export, bulk analyze and 5 seats. Both start with 7 days free, then billed monthly. Homebuyer, for buying a home to live in, is ${dollars(PRICES.home_monthly)} a month with a 3-month minimum and no free trial. <b>Custom</b> markets start from ${custom} a year. Reply to this email or write <a href="mailto:hello@acqdesk.app">hello@acqdesk.app</a>.</p>
<p>Nothing is sent, signed, or spent until you say yes.</p>${spot ? `\n<p>${referLine(spot).replace(referUrl(spot), `<a href="${referUrl(spot)}">${referUrl(spot).replace("https://", "")}</a>`)}</p>` : ""}
<p style="color:#5C625F;font-size:14px">You're receiving this because ${email} joined the waitlist at acqdesk.app. <a href="${unsub}">Unsubscribe</a>.</p>
</div>`;
  return { subject, text, html };
}

/** The one-time note for people who joined before spots existed: their number, nothing else new. */
function spotNote(email: string, token: string, spot: number): { subject: string; text: string; html: string } {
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
    "Acq.Desk · hello@acqdesk.app",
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

async function sendWelcome(email: string, token: string, spot: number | null = null, reserved = false): Promise<boolean> {
  return await sendMail(email, token, welcome(email, token, spot, reserved));
}

async function sendMail(email: string, token: string, msg: { subject: string; text: string; html: string }): Promise<boolean> {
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
  return (await verifyTurnstile(token, ip, "waitlist", env)) !== "fail";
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
  // spot arrives with migration 0043; before that the select falls back to the old columns
  const rows = await select<{ unsub_token: string; welcome_sent_at: string | null; unsubscribed_at: string | null; spot?: number | null }>(
    `waitlist?email=${eq(email)}&select=unsub_token,welcome_sent_at,unsubscribed_at,spot`,
  ).catch(() => select<{ unsub_token: string; welcome_sent_at: string | null; unsubscribed_at: string | null; spot?: number | null }>(
    `waitlist?email=${eq(email)}&select=unsub_token,welcome_sent_at,unsubscribed_at`,
  ));
  const row = rows[0];
  const spot = typeof row?.spot === "number" ? row.spot : null;
  if (!row?.unsub_token || row.unsubscribed_at || row.welcome_sent_at) return json({ ok: true, emailed: false, spot });
  // before 0044 the rpc doesn't exist; then no seat line
  const reserved = spot ? !!(await rpc("founder_seat_reserved", { p_email: email }).catch(() => false)) : false;
  const emailed = await sendWelcome(email, row.unsub_token, spot, reserved).catch((e) => {
    console.error("waitlist email error", e instanceof Error ? e.message : String(e));
    return false;
  });
  if (emailed) {
    const now = new Date().toISOString();
    // the welcome already carries the spot, so this person never needs the separate spot note
    await update("waitlist", `email=${eq(email)}`, spot ? { welcome_sent_at: now, spot_note_sent_at: now } : { welcome_sent_at: now });
  }
  return json({ ok: true, emailed, spot });
}

async function cronOk(req: Request): Promise<boolean> {
  const k = req.headers.get("x-cron-key") ?? "";
  if (k.length < 16) return false;
  const row = (await select<{ value: string }>(`app_config?key=eq.cron_token&select=value`))[0];
  return !!row && row.value === k;
}

/** One-time spot note for members welcomed before spots existed. At most 50 per call; each person once. */
async function spotNotes(): Promise<Response> {
  const due = await select<{ email: string; unsub_token: string; spot: number }>(
    `waitlist?is_test=eq.false&spot=not.is.null&welcome_sent_at=not.is.null&unsubscribed_at=is.null&spot_note_sent_at=is.null&select=email,unsub_token,spot&order=spot.asc&limit=50`,
  );
  const sent: number[] = [];
  const failed: number[] = [];
  for (const r of due) {
    const ok = await sendMail(r.email, r.unsub_token, spotNote(r.email, r.unsub_token, r.spot)).catch(() => false);
    if (ok) {
      await update("waitlist", `email=${eq(r.email)}`, { spot_note_sent_at: new Date().toISOString() });
      sent.push(r.spot);
    } else failed.push(r.spot);
  }
  return json({ ok: true, sent, failed });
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
    if (action === "spot_notes") {
      if (!(await cronOk(req))) return json({ error: "Not allowed." }, 403);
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
