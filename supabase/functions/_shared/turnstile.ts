// Cloudflare Turnstile server check, shared by `waitlist`, `check` and `signup-clearance`.
// Site key 0x4AAAAAAGfCsmXTlUsW8Yoi (apps/site/config.js, apps/mobile/src/screens/Auth.tsx).
//
// Rules (Cloudflare's server-side requirements):
// - token must be present and at most 2048 characters;
// - siteverify is called server-side with a timeout, and any error fails closed;
// - the answer must have success === true, the action the page rendered with, and a hostname we serve.
// Production hostnames are acqdesk.app and www.acqdesk.app. Extra hosts (for example a staging host)
// can be added with the comma-separated secret TURNSTILE_EXTRA_HOSTNAMES; never add localhost to production.
// Without TURNSTILE_SECRET_KEY the check is not enforced (returns "off"), so forms keep working until the
// secret is set. Once it is set, every request needs a valid token.

export type TurnstileAction = "waitlist" | "check" | "signup";
export type TurnstileResult = "ok" | "off" | "fail";

const VERIFY_URL = "https://challenges.cloudflare.com/turnstile/v0/siteverify";
const MAX_TOKEN = 2048;
const PROD_HOSTS = ["acqdesk.app", "www.acqdesk.app"];

type Env = (name: string) => string | undefined;

export function allowedHosts(env: Env): Set<string> {
  const extra = (env("TURNSTILE_EXTRA_HOSTNAMES") ?? "")
    .split(",")
    .map((h) => h.trim().toLowerCase())
    .filter((h) => h && h !== "localhost" && h !== "127.0.0.1" && h !== "[::1]");
  return new Set([...PROD_HOSTS, ...extra]);
}

/** Pure decision on a siteverify answer (tested). */
export function judge(answer: unknown, action: TurnstileAction, hosts: Set<string>): boolean {
  if (!answer || typeof answer !== "object") return false;
  const a = answer as { success?: unknown; action?: unknown; hostname?: unknown };
  if (a.success !== true) return false;
  if (a.action !== action) return false;
  if (typeof a.hostname !== "string" || !hosts.has(a.hostname.toLowerCase())) return false;
  return true;
}

export async function verifyTurnstile(
  token: unknown,
  ip: string,
  action: TurnstileAction,
  env: Env,
  fetchImpl: typeof fetch = fetch,
): Promise<TurnstileResult> {
  const secret = env("TURNSTILE_SECRET_KEY");
  if (!secret) return "off";
  if (typeof token !== "string" || !token || token.length > MAX_TOKEN) return "fail";
  try {
    const body = new URLSearchParams({ secret, response: token });
    if (ip) body.set("remoteip", ip);
    const r = await fetchImpl(VERIFY_URL, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body,
      signal: AbortSignal.timeout(8000),
    });
    if (!r.ok) return "fail";
    const answer = await r.json().catch(() => null);
    return judge(answer, action, allowedHosts(env)) ? "ok" : "fail";
  } catch {
    return "fail";
  }
}
