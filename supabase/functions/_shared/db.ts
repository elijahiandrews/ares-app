// Tiny PostgREST client for edge functions, as the server (service role).
declare const Deno: { env: { get(k: string): string | undefined } };
export const env = (k: string) => (typeof Deno !== "undefined" ? Deno.env.get(k) : undefined) ?? "";

const base = () => `${env("SUPABASE_URL")}/rest/v1`;
const headers = (extra: Record<string, string> = {}) => {
  const key = env("SUPABASE_SERVICE_ROLE_KEY");
  return { apikey: key, Authorization: `Bearer ${key}`, "Content-Type": "application/json", ...extra };
};

export async function select<T>(path: string): Promise<T[]> {
  const r = await fetch(`${base()}/${path}`, { headers: headers(), signal: AbortSignal.timeout(8000) });
  if (!r.ok) throw new Error(`db select ${path.split("?")[0]}: ${r.status} ${await r.text()}`);
  return (await r.json()) as T[];
}

/** How many rows match, counted by the database: a page never holds more than 1,000, so counting rows read stops there. */
export async function countOf(path: string): Promise<number> {
  const r = await fetch(`${base()}/${path}`, { method: "HEAD", headers: headers({ Prefer: "count=exact" }), signal: AbortSignal.timeout(8000) });
  if (!r.ok) throw new Error(`db count ${path.split("?")[0]}: ${r.status}`);
  return Number(r.headers.get("content-range")?.split("/")[1]) || 0;
}

export async function insert<T>(table: string, rows: unknown, opts: { upsert?: string; returning?: boolean } = {}): Promise<T[]> {
  const prefer = [opts.returning === false ? "return=minimal" : "return=representation"];
  if (opts.upsert) prefer.push("resolution=merge-duplicates");
  const q = opts.upsert ? `?on_conflict=${opts.upsert}` : "";
  const r = await fetch(`${base()}/${table}${q}`, { method: "POST", headers: headers({ Prefer: prefer.join(",") }), body: JSON.stringify(rows), signal: AbortSignal.timeout(8000) });
  if (!r.ok) throw new Error(`db insert ${table}: ${r.status} ${await r.text()}`);
  return opts.returning === false ? [] : ((await r.json()) as T[]);
}

export async function update(table: string, filter: string, patch: unknown): Promise<void> {
  const r = await fetch(`${base()}/${table}?${filter}`, { method: "PATCH", headers: headers({ Prefer: "return=minimal" }), body: JSON.stringify(patch), signal: AbortSignal.timeout(8000) });
  if (!r.ok) throw new Error(`db update ${table}: ${r.status} ${await r.text()}`);
}

export async function remove(table: string, filter: string): Promise<void> {
  const r = await fetch(`${base()}/${table}?${filter}`, { method: "DELETE", headers: headers({ Prefer: "return=minimal" }), signal: AbortSignal.timeout(8000) });
  if (!r.ok) throw new Error(`db delete ${table}: ${r.status} ${await r.text()}`);
}

/** Call a database function (server-only RPCs such as agents_due, has_agent_access, use_quota). */
export async function rpc<T>(fn: string, args: Record<string, unknown>): Promise<T> {
  const r = await fetch(`${base()}/rpc/${fn}`, { method: "POST", headers: headers(), body: JSON.stringify(args), signal: AbortSignal.timeout(8000) });
  if (!r.ok) throw new Error(`db rpc ${fn}: ${r.status} ${await r.text()}`);
  const text = await r.text(); // functions that return void send an empty body
  return (text ? JSON.parse(text) : null) as T;
}

/** Agents, Scout and texting numbers are for paid or comped accounts (open to everyone until billing is enforced). */
export const hasAccess = (userId: string) => rpc<boolean>("has_agent_access", { uid: userId });

/** The cash buyer list comes with Pro and Ultra (open to everyone until billing is enforced; migration 0069). */
export const seesBuyers = (deskId: string) => rpc<boolean>("desk_sees_buyers", { p_desk: deskId });
export const NO_BUYERS = "The cash buyer list comes with Pro and Ultra. Start a plan in Settings, Plan & billing.";

/** One unit of today's allowance ("ai_drafts" or "texts_out"). False once the account hits its daily cap. */
export const useQuota = (userId: string, what: "ai_drafts" | "texts_out" | "calls_out" | "ai_calls") => rpc<boolean>("use_quota", { uid: userId, what });

export const NO_ACCESS = "Your agents work for subscribed accounts. Subscribe at acqdesk.app to switch them on.";

export const eq = (v: string) => `eq.${encodeURIComponent(v)}`;

/** US-first E.164: "(313) 555-0111" -> "+13135550111". Returns null when it can't be a phone number. */
export function e164(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const t = raw.trim();
  const d = t.replace(/\D/g, "");
  if (t.startsWith("+") && d.length >= 10 && d.length <= 15) return `+${d}`;
  if (d.length === 10) return `+1${d}`;
  if (d.length === 11 && d.startsWith("1")) return `+${d}`;
  return null;
}
