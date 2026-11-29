// Scheduled jobs (pg_cron) send `x-cron-key`, matched against app_config.cron_token (service role only).
// The anon key in the cron command is public, so it can't be what lets someone start a tick or the send worker.
import { env, select } from "./db";

let token: string | null = null;

export async function fromCron(req: Request): Promise<boolean> {
  if ((req.headers.get("Authorization") ?? "") === `Bearer ${env("SUPABASE_SERVICE_ROLE_KEY")}`) return true;
  const got = req.headers.get("x-cron-key") ?? "";
  if (!got) return false;
  if (!token) token = (await select<{ value: string }>("app_config?key=eq.cron_token&select=value"))[0]?.value ?? null;
  if (!token || got.length !== token.length) return false;
  let diff = 0;
  for (let i = 0; i < got.length; i++) diff |= got.charCodeAt(i) ^ token.charCodeAt(i);
  return diff === 0;
}
