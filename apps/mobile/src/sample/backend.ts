/**
 * The sample desk (Dec 22, 2026): what a visitor to acqdesk.app sees before signing in. The real screens run on
 * made-up data: every street is "Sample", "Example", "Demo", "Mock", "Placeholder" or "Test", every owner and buyer
 * is invented, and the map points sit in a public park so no real house is pictured. Nothing here reaches the
 * database: while the sample desk is on, every data call the app makes is answered from `data.json` below, and
 * anything that would save is dropped (the visitor is told once). Sign-in calls are never touched.
 */
import type { AppMode } from "@ares/engine/src/appMode";
import raw from "./data.json";
import { sampleAnswer, sampleFor } from "./modes";

type Row = Record<string, any>;
const SAMPLE_USER_ID = "00000000-0000-4000-8000-000000000001";
export const SAMPLE_NOTE = "This is a sample desk, so nothing saves here.";

let on = false;
export const sampleOn = () => on;
export function setSample(v: boolean) {
  on = v;
}
export const isSampleUser = (id: string | null | undefined) => id === SAMPLE_USER_ID;

/** Called when the visitor tries something that would save or send on a real desk. */
let blocked: (() => void) | null = null;
export function onSampleBlocked(cb: (() => void) | null) {
  blocked = cb;
}

// Every saved time moves forward with the clock, so "12 minutes ago" stays 12 minutes ago.
const ISO = /^\d{4}-\d\d-\d\dT\d\d:\d\d/;
function shifted<T>(v: T, by: number): T {
  if (typeof v === "string") return (ISO.test(v) ? new Date(Date.parse(v) + by).toISOString() : v) as T;
  if (Array.isArray(v)) return v.map((x) => shifted(x, by)) as T;
  if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, shifted(x, by)])) as T;
  return v;
}
let cache: Row | null = null;
let version: AppMode = "investor";
/** Which version's sample desk to show; a change starts that desk fresh. */
export function setSampleMode(m: AppMode) {
  if (m === version) return;
  version = m;
  cache = null;
  live = 0;
}
function data(): Row {
  if (!cache) cache = sampleFor(shifted(raw as Row, Date.now() - Date.parse((raw as Row).builtAt)), version);
  return cache;
}

/** The sample desk's profile, for switching versions without a reload. */
export const sampleProfile = () => data().profile as Row;

// A session the app's own client accepts; it never leaves the browser and the server would refuse it.
const b64 = (o: unknown) => btoa(JSON.stringify(o)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
export function sampleSession() {
  const exp = Math.floor(Date.now() / 1000) + 86400 * 365;
  const access_token = `${b64({ alg: "HS256", typ: "JWT" })}.${b64({ sub: SAMPLE_USER_ID, role: "authenticated", aud: "authenticated", exp, email: "sample@acqdesk.app" })}.sample`;
  return { access_token, refresh_token: "sample" };
}

let live = 0; // how many of the "agents just ran" lines are showing (Run agents now reveals them)
function events(): Row[] {
  const d = data();
  const fresh = (d.live as Row[]).slice(0, live).map((e, j) => ({ ...e, created_at: new Date(Date.now() - (live - j) * 7000).toISOString() }));
  return [...fresh.reverse(), ...(d.base as Row[])];
}

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(status === 204 ? null : JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });
const counted = (n: number) => new Response(null, { status: 200, headers: { "content-range": `0-0/${n}` } });
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const refuse = () => {
  blocked?.();
  return json({ error: SAMPLE_NOTE, message: SAMPLE_NOTE }, 400);
};

/** Answers one of the app's data calls from the sample data, or returns null to let it go to the network. */
export function sampleFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> | null {
  if (!on) return null;
  const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  const at = url.indexOf("supabase.co");
  if (at < 0) return null;
  const u = url.slice(at + "supabase.co".length);
  const path = u.split("?")[0]!;
  const method = (init?.method ?? (typeof input === "object" && "method" in input ? input.method : "GET")).toUpperCase();
  const headers = new Headers(init?.headers ?? (typeof input === "object" && "headers" in input ? input.headers : undefined));
  const single = (headers.get("accept") ?? "").includes("vnd.pgrst.object");
  const body = typeof init?.body === "string" ? init.body : "";
  return answer(u, path, method, single, body);
}

async function answer(u: string, path: string, method: string, single: boolean, body: string): Promise<Response> {
  const d = data();
  // sign-in: only the sample session's own checks are answered here; real sign-in happens with the sample desk off
  if (path.startsWith("/auth/v1/user")) return json(d.user);
  if (path.startsWith("/auth/v1/logout")) return json(null, 204);
  if (path.startsWith("/auth/v1/")) return json({ error: "sample" }, 400);
  if (path.startsWith("/storage/v1/")) return method === "GET" ? json([]) : refuse();

  if (path.startsWith("/functions/v1/")) {
    const fn = path.slice("/functions/v1/".length);
    let action = "";
    let level: "light" | "medium" | "heavy" = "heavy";
    try {
      const sent = JSON.parse(body || "{}") as Row;
      action = String(sent.action ?? "");
      if (sent.rehabLevel === "light" || sent.rehabLevel === "medium") level = sent.rehabLevel;
    } catch {
      /* not JSON */
    }
    if (fn === "lookup") {
      if (action === "box_preview") return json(d.boxPreview);
      if (action === "box_rescore") return refuse();
      if (action === "suggest") return json({ results: [] });
      await wait(1800);
      return json(sampleAnswer(d, level)); // every search answers with the one sample house
    }
    if (fn === "agents") {
      await wait(1200);
      live = (d.live as Row[]).length;
      d.profile.agents_ran_at = new Date().toISOString();
      return json({ scout: 12, priced: 1, added: 1, tasks: 2 });
    }
    if (fn === "messages") {
      if (action && action !== "status") blocked?.();
      return json({ line: null, mode: "phone", canSend: true, note: null });
    }
    if (fn === "rentals") return action && action !== "list" ? refuse() : json(d.rentals);
    if (fn === "billing") return action && action !== "status" ? refuse() : json(d.billing);
    if (fn === "buyers") return json({ buyers: [], markets: [] });
    return refuse();
  }

  if (path === "/rest/v1/rpc/my_desk_plan") return json(d.deskPlan);
  if (path === "/rest/v1/rpc/save_closeout") return refuse(); // the visitor saving something, not the app reading
  if (path.startsWith("/rest/v1/rpc/")) return json(null);

  if (!path.startsWith("/rest/v1/")) return json({});
  const t = path.slice("/rest/v1/".length);
  if (method === "HEAD") {
    if (t === "deal_events") return counted((d.base as Row[]).length + live);
    if (t === "account_memory") return counted((d.memory as Row[]).length);
    if (t === "leads") return counted(u.includes("fits_box") ? 31 : u.includes("status=eq.saved") ? 9 : u.includes("market=eq.off") ? 186 : u.includes("market=eq.on") ? 28 : u.includes("priced_at") ? 96 : 214);
    if (t === "buyer_contacts") return counted((d.contacts as Row[]).filter((c) => c.strategy === "buyer").length);
    if (t === "deals") return counted((d.deals as Row[]).filter((x) => (u.includes("not.in") ? !["closed", "dead"].includes(x.stage) : u.includes(x.stage))).length);
    return counted(0);
  }
  if (method !== "GET") {
    // housekeeping the app does by itself (this browser's heartbeat) isn't the visitor trying to save something
    if (t !== "devices") blocked?.();
    return json(single ? {} : [], 201);
  }
  const one = (rows: Row[]) => json(single ? (rows[0] ?? {}) : rows);
  if (t === "profiles") return json(single ? d.profile : [d.profile]);
  if (t === "deals") return one(u.includes("id=eq.") ? (d.deals as Row[]).filter((x) => u.includes(x.id)) : d.deals);
  if (t === "deal_events") {
    if (u.includes("kind=eq.followup")) return json(d.tasks);
    let rows = events();
    if (u.includes("deal_id=eq.")) rows = rows.filter((e) => e.deal_id && u.includes(e.deal_id));
    if (u.includes("limit=1")) rows = rows.slice(0, 1);
    return one(rows);
  }
  if (t === "sms_threads") return json(d.threads);
  if (t === "sms_messages") return json(d.msgs);
  if (t === "buyer_contacts") return json(d.contacts);
  if (t === "bulk_runs") return json(single ? d.runs[0] : d.runs);
  if (t === "bulk_items") return json(d.items);
  if (t === "account_memory") return json(d.memory);
  if (t === "leads") return json(d.leads, 200, { "content-range": `0-${(d.leads as Row[]).length - 1}/214` });
  return json(single ? {} : []);
}
