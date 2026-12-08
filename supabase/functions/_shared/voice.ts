// Telnyx Voice API (Call Control), on Acq.Desk's own Telnyx account. Docs: https://developers.telnyx.com/api-reference/call-commands
// One Call Control application ("Acq.Desk Voice") sends every call event to the `telnyx-voice` function.
import { env, insert, select } from "./db";
import { TelnyxError } from "./telnyx";

const API = "https://api.telnyx.com/v2";
export const APP_NAME = "Acq. Desk Voice"; // Telnyx object name: setup finds the existing profile and app by it, so it keeps the old spelling.

type ApiErrors = { errors?: { code?: string | number; title?: string; detail?: string }[] };

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  const key = env("TELNYX_API_KEY");
  if (!key) throw new TelnyxError(0, "Calling isn't set up on the server yet.");
  const r = await fetch(`${API}${path}`, {
    method,
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json", Accept: "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(15000),
  });
  const text = await r.text();
  if (!r.ok) {
    let msg = text, code: string | null = null;
    try {
      const j = JSON.parse(text) as ApiErrors;
      msg = j.errors?.map((e) => e.detail || e.title).filter(Boolean).join("; ") || text;
      code = j.errors?.[0]?.code != null ? String(j.errors[0].code) : null;
    } catch {
      // keep raw
    }
    throw new TelnyxError(r.status, msg.slice(0, 300), code);
  }
  return (text ? JSON.parse(text) : {}) as T;
}

/** The Call Control application id: TELNYX_CONNECTION_ID, or the one `setup` saved in app_config. */
let connCache: string | null = null;
export async function connectionId(): Promise<string | null> {
  if (env("TELNYX_CONNECTION_ID")) return env("TELNYX_CONNECTION_ID");
  if (connCache) return connCache;
  connCache = (await select<{ value: string }>(`app_config?key=eq.voice_connection_id&select=value`).catch(() => []))[0]?.value ?? null;
  return connCache;
}

export interface Dialed {
  call_control_id: string;
  call_session_id?: string;
  call_leg_id?: string;
}

/** Start an outbound leg. Events for it come to the application's webhook with this client_state. */
export async function dial(body: Record<string, unknown>): Promise<Dialed> {
  const conn = await connectionId();
  if (!conn) throw new TelnyxError(0, "Calling isn't switched on yet.");
  const r = await call<{ data: Dialed }>("POST", "/calls", { connection_id: conn, timeout_secs: 30, ...body });
  return r.data;
}

/** A command on a live leg. A leg that already hung up (Telnyx 90018 / 422) is not an error for us. */
export async function act(ccid: string, action: string, body: Record<string, unknown> = {}): Promise<boolean> {
  try {
    await call("POST", `/calls/${encodeURIComponent(ccid)}/actions/${action}`, body);
    return true;
  } catch (e) {
    if (e instanceof TelnyxError && (e.code === "90018" || e.status === 422 || e.status === 404)) return false;
    throw e;
  }
}

export const VOICE = () => env("TELNYX_TTS_VOICE") || "Telnyx.KokoroTTS.af";
export const speak = (ccid: string, text: string, clientState?: string) => act(ccid, "speak", { payload: text, voice: VOICE(), language: "en-US", ...(clientState ? { client_state: clientState } : {}) });
export const hangup = (ccid: string) => act(ccid, "hangup", {});

/** A fresh, short-lived download link for a recording (Telnyx links expire, so they're never stored). */
export async function recordingUrl(recordingId: string): Promise<string | null> {
  const r = await call<{ data?: { download_urls?: { mp3?: string; wav?: string } } }>("GET", `/recordings/${encodeURIComponent(recordingId)}`);
  return r.data?.download_urls?.mp3 ?? r.data?.download_urls?.wav ?? null;
}

/**
 * Server-only setup (cron key): find or create the outbound voice profile and the Call Control application,
 * point its webhooks at `telnyx-voice` (with the ?k= token as a backup to the signature), save the application id,
 * and put every Acq.Desk number on it. Safe to run again.
 */
export async function setupVoice(hookUrl: string) {
  const out: Record<string, unknown> = {};
  const ovps = await call<{ data?: { id: string; name: string }[] }>("GET", `/outbound_voice_profiles?page[size]=250`);
  let ovp = ovps.data?.find((p) => p.name === APP_NAME)?.id ?? null;
  if (!ovp) {
    ovp = (await call<{ data: { id: string } }>("POST", "/outbound_voice_profiles", { name: APP_NAME, traffic_type: "conversational", service_plan: "global", whitelisted_destinations: ["US", "CA"], enabled: true })).data.id;
    out.profile = "created";
  } else out.profile = "found";
  const apps = await call<{ data?: { id: string; application_name: string }[] }>("GET", `/call_control_applications?page[size]=250`);
  let app = apps.data?.find((a) => a.application_name === APP_NAME)?.id ?? null;
  const settings = { application_name: APP_NAME, webhook_event_url: hookUrl, webhook_event_failover_url: hookUrl, webhook_api_version: "2", active: true, anchorsite_override: "Latency", outbound: { outbound_voice_profile_id: ovp } };
  if (!app) {
    app = (await call<{ data: { id: string } }>("POST", "/call_control_applications", settings)).data.id;
    out.app = "created";
  } else {
    await call("PATCH", `/call_control_applications/${app}`, settings);
    out.app = "updated";
  }
  await insert("app_config", { key: "voice_connection_id", value: app }, { upsert: "key", returning: false });
  connCache = app;
  const lines = await select<{ user_id: string; from_number: string; provider_number_id: string | null }>(`sms_lines?provider=eq.telnyx&select=user_id,from_number,provider_number_id`);
  out.numbers = await Promise.all(lines.map((l) => attachNumber(l.from_number).then((ok) => `…${l.from_number.slice(-4)} ${ok ? "ok" : "not found"}`, (e) => `…${l.from_number.slice(-4)} ${e instanceof TelnyxError ? `${e.status} ${e.message}` : "unreachable"}`)));
  return out;
}

/** Put one Acq.Desk number on the voice application, and mark the line voice-ready. */
export async function attachNumber(phone: string): Promise<boolean> {
  const app = await connectionId();
  if (!app) return false;
  const q = new URLSearchParams({ "filter[phone_number]": phone });
  const n = (await call<{ data?: { id: string; phone_number: string }[] }>("GET", `/phone_numbers?${q}`)).data?.find((x) => x.phone_number === phone);
  if (!n) return false;
  await call("PATCH", `/phone_numbers/${n.id}/voice`, { connection_id: app }).catch(() => call("PATCH", `/phone_numbers/${n.id}`, { connection_id: app }));
  const key = env("SUPABASE_SERVICE_ROLE_KEY");
  await fetch(`${env("SUPABASE_URL")}/rest/v1/sms_lines?from_number=eq.${encodeURIComponent(phone)}`, {
    method: "PATCH",
    headers: { apikey: key, Authorization: `Bearer ${key}`, "Content-Type": "application/json", Prefer: "return=minimal" },
    body: JSON.stringify({ voice_ready: true }),
  });
  return true;
}

/** Yes/no view of the voice setup. Never returns keys. */
export async function voiceHealth() {
  const app = await connectionId();
  if (!app || !env("TELNYX_API_KEY")) return { apiKey: !!env("TELNYX_API_KEY"), app: !!app };
  const a = await call<{ data?: { active?: boolean; webhook_event_url?: string; outbound?: { outbound_voice_profile_id?: string | null } } }>("GET", `/call_control_applications/${app}`).catch((e) => ({ error: e instanceof TelnyxError ? `${e.status} ${e.message}` : "unreachable" }) as never);
  const d = (a as { data?: { active?: boolean; webhook_event_url?: string; outbound?: { outbound_voice_profile_id?: string | null } } }).data;
  return { apiKey: true, app: true, active: d?.active ?? null, webhookHasToken: (d?.webhook_event_url ?? "").includes("k="), outboundProfile: !!d?.outbound?.outbound_voice_profile_id, error: (a as { error?: string }).error ?? null };
}
