// Web signup asks Turnstile to confirm a person, then records a short clearance for that email.
// The database trigger enforce_signup_gate only requires the clearance when app_config.signup_turnstile = 'true'.
// Without TURNSTILE_SECRET_KEY this returns enforced: false and writes nothing, so signup is unchanged.
//   {"email","token"}
import { env, rpc } from "../_shared/db";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });
const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

export async function handle(req: Request): Promise<Response> {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "POST only." }, 405);
  let body: { email?: string; token?: string } = {};
  try {
    body = await req.json();
  } catch {
    return json({ error: "Send JSON." }, 400);
  }
  const email = (body.email ?? "").trim().toLowerCase();
  if (!EMAIL.test(email) || email.length > 254) return json({ error: "Enter a valid email." }, 400);
  const secret = env("TURNSTILE_SECRET_KEY");
  if (!secret) return json({ ok: true, enforced: false });
  if (!body.token) return json({ error: "Confirm you're a person, then try again." }, 400);
  const ip = (req.headers.get("cf-connecting-ip") || req.headers.get("x-forwarded-for") || "").split(",")[0].trim();
  const r = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ secret, response: body.token, remoteip: ip }),
    signal: AbortSignal.timeout(8000),
  });
  const verdict = (await r.json().catch(() => null)) as { success?: boolean } | null;
  if (!verdict?.success) return json({ error: "Confirm you're a person, then try again." }, 400);
  await rpc("record_signup_clearance", { p_email: email, p_minutes: 20 });
  return json({ ok: true, enforced: true });
}
