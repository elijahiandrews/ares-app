// A fetch for Detroit county URLs that never leaves the app hanging.
// - Fresh saved copy?  Use it (no wait on the county at all).
// - Otherwise ask the county, with a short time limit, and save what comes back.
// - County slow or down?  Use the last good copy, however old, and say how old (`staleSince`).
// - After one county failure in a request, stop waiting on it for the rest of that request.
// Copies live in public.county_cache (service role only). They're public records, shared by all users.

import { timed } from "./workBudget";

declare const Deno: { env: { get(k: string): string | undefined } };
const env = (k: string) => (typeof Deno !== "undefined" ? Deno.env.get(k) : undefined) ?? "";

const HOUR = 3600_000;

/** How long a copy counts as fresh, by what it is. */
function freshFor(url: string): number {
  if (/sale_date|sales/i.test(url)) return 6 * HOUR; // sales move daily
  return 30 * 24 * HOUR; // parcels, floor areas, blight lists change slowly
}

/** Same query on a different day should share a copy: drop the dates from the key. */
const keyOf = (url: string) => url.replace(/\d{4}-\d{2}-\d{2}/g, "D").slice(0, 2000);

export type CountyFetch = typeof fetch & { staleSince: () => string | null; countyDown: () => boolean };

/** Answers shared by every house in a ZIP (its sales pages and house facts), kept for one run so each is read once. */
export type Kept = Map<string, unknown>;
const KEEP_AT_MOST = 300; // about 8 ZIPs
const oneHouseOnly = (url: string) => /[?&]geometry=/.test(url);

/** What our readers use of a Response, without writing the body out as text only to parse it again. */
const answer = (body: unknown) => ({ ok: true, status: 200, json: async () => body }) as unknown as Response;

export function countyFetch(timeoutMs = 9000, kept?: Kept): CountyFetch {
  const url = env("SUPABASE_URL"), key = env("SUPABASE_SERVICE_ROLE_KEY");
  const db = key ? { apikey: key, Authorization: `Bearer ${key}` } : null;
  let down = false;
  let oldest: string | null = null;

  async function read(k: string): Promise<{ body: unknown; fetched_at: string } | null> {
    if (!db) return null;
    try {
      const r = await fetch(`${url}/rest/v1/county_cache?key=eq.${encodeURIComponent(k)}&select=body,fetched_at`, { headers: db, signal: AbortSignal.timeout(3000) });
      if (!r.ok) return null;
      const text = await r.text();
      return timed(() => JSON.parse(text) as { body: unknown; fetched_at: string }[])[0] ?? null;
    } catch {
      return null;
    }
  }

  async function save(k: string, body: unknown) {
    if (!db) return;
    try {
      await fetch(`${url}/rest/v1/county_cache?on_conflict=key`, {
        method: "POST",
        headers: { ...db, "Content-Type": "application/json", Prefer: "resolution=merge-duplicates,return=minimal" },
        body: timed(() => JSON.stringify({ key: k, body, fetched_at: new Date().toISOString() })),
        signal: AbortSignal.timeout(4000),
      });
    } catch {
      // a missed save only costs speed next time
    }
  }


  const ask = async (input: RequestInfo | URL): Promise<Response> => {
    const target = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    const k = keyOf(target);
    const saved = await read(k);
    if (saved && Date.now() - new Date(saved.fetched_at).getTime() < freshFor(target)) return answer(saved.body);

    const useSaved = () => {
      if (!saved) return null;
      if (!oldest || saved.fetched_at < oldest) oldest = saved.fetched_at;
      return answer(saved.body);
    };

    if (down) {
      const s = useSaved();
      if (s) return s;
      throw new Error("county unavailable");
    }
    try {
      const r = await fetch(target, { signal: AbortSignal.timeout(timeoutMs) });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const text = await r.text();
      const body = timed(() => JSON.parse(text)) as { error?: unknown };
      if (body && body.error) throw new Error("service error");
      await save(k, body);
      return answer(body);
    } catch (e) {
      down = true;
      const s = useSaved();
      if (s) return s;
      throw e;
    }
  };
  const f = (async (input: RequestInfo | URL) => {
    if (!kept) return ask(input);
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    if (oneHouseOnly(url)) return ask(input);
    if (kept.has(url)) return answer(kept.get(url));
    const r = await ask(input);
    const body = await r.json();
    if (kept.size < KEEP_AT_MOST) kept.set(url, body);
    return answer(body);
  }) as CountyFetch;
  f.staleSince = () => oldest;
  f.countyDown = () => down;
  return f;
}
