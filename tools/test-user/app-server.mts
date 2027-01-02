// A private copy of AcqDesk's server for the AI test user (README, "Through the real app"): the app's own files, the real
// function bundles and the real migrations on a throwaway Postgres, with the made-up town (world.ts) in place of the
// county's records. Everything stays on 127.0.0.1: any call to the outside is refused and written to the log.
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { appendFileSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { extname, join, normalize } from "node:path";
import { pathToFileURL } from "node:url";
import { makeWorld, roll } from "./world";

const DIR = process.env.TEST_USER_DIR ?? "/tmp/sim", PORT = Number(process.env.PORT ?? 5600), SITE = process.env.SITE ?? "/tmp/dist";
const REPO = process.env.REPO ?? join(import.meta.dirname, "../.."), LIVE = "https://hnonwatsxxmhwypbjtzt.supabase.co";
const BASE = `http://127.0.0.1:${PORT}/supabase.co`; // the app looks for "supabase.co" in its sample desk
const pg = (await import(pathToFileURL(process.env.PG_MODULE ?? "/tmp/sim/node_modules/pg/lib/index.js").href)).default;
const log = (kind: string, x: unknown) => appendFileSync(join(DIR, "server.log"), `${new RealDate().toISOString()} ${kind} ${typeof x === "string" ? x : JSON.stringify(x)}\n`);

// ---- the made-up clock: real time plus an offset, shared with Postgres (libfaketime reads the same file) and the browser
const RealDate = Date, CLOCK = process.env.CLOCK_FILE ?? "/tmp/simpg/clock";
let offset = Number(readFileSync(CLOCK, "utf8")) * 1000 || 0;
class SimDate extends RealDate { constructor(...a: []) { if (a.length) super(...a); else super(RealDate.now() + offset); } static now() { return RealDate.now() + offset; } }
globalThis.Date = SimDate as DateConstructor;
function setClock(to: number) { offset = Math.round((to - RealDate.now()) / 1000) * 1000; writeFileSync(CLOCK, `${offset < 0 ? "-" : "+"}${Math.abs(offset / 1000)}\n`); }

const jwt = (c: object) => ["{\"alg\":\"none\"}", JSON.stringify(c), "local"].map((x) => Buffer.from(x).toString("base64url")).join(".");
const SERVICE = jwt({ role: "service_role" }), ANON = jwt({ role: "anon" });
const claimsOf = (t: string): { role: string; sub?: string; email?: string } => { try { const c = JSON.parse(Buffer.from(t.split(".")[1], "base64url").toString()); return ["service_role", "authenticated"].includes(c.role) && !(c.ref) ? c : { role: "anon" }; } catch { return { role: "anon" }; } };

// ---- a small PostgREST: the subset the app and the functions use. Anything else fails loudly.
const pool = new pg.Pool({ host: "127.0.0.1", port: 5499, user: "postgres", database: "app", max: 12 });
pool.on("error", (e: Error) => log("pool", e.message));
const id = (s: string) => { if (!/^[a-z_][a-z0-9_]*$/i.test(s)) throw Object.assign(new Error(`unsupported name ${s}`), { code: "PGRST100" }); return `"${s}"`; };
const lit = (s: string) => (s.includes("\\") ? "E" : "") + `'${s.replace(/\\/g, "\\\\").replace(/'/g, "''")}'`;
function split(s: string): string[] { const out: string[] = []; let d = 0, q = false, cur = ""; for (let i = 0; i < s.length; i++) { const c = s[i]; if (q && c === "\\") { cur += c + (s[++i] ?? ""); continue; } if (c === '"') q = !q; if (!q && (c === "(" || c === "{")) d++; if (!q && (c === ")" || c === "}")) d--; if (c === "," && !d && !q) { out.push(cur); cur = ""; } else cur += c; } if (cur) out.push(cur); return out; }
const unq = (s: string) => (s.startsWith('"') && s.endsWith('"') ? s.slice(1, -1).replace(/\\(.)/g, "$1") : s);
const OPS: Record<string, string> = { eq: "=", neq: "<>", gt: ">", gte: ">=", lt: "<", lte: "<=", like: "like", ilike: "ilike", cs: "@>", cd: "<@", ov: "&&" };
const path = (c: string, t = "t") => { const m = c.split(/(->>?)/); return `${t}.${id(m[0])}` + m.slice(1).map((x, i) => (i % 2 ? lit(x) : x)).join(""); };
function cond(col: string, expr: string): string {
  if (expr.startsWith("not.")) return `not coalesce((${cond(col, expr.slice(4))}), false)`.replace("not coalesce", /^not\.is\./.test(expr) ? "not coalesce" : "not coalesce");
  const dot = expr.indexOf("."), op = expr.slice(0, dot), v = expr.slice(dot + 1), c = path(col);
  if (op === "is") return `${c} is ${({ null: "null", true: "true", false: "false" } as Record<string, string>)[v] ?? "null"}`;
  if (op === "in") { const l = split(v.replace(/^\(|\)$/g, "")).map(unq); return l.length ? `${c} in (${l.map(lit).join(",")})` : "false"; }
  if (!OPS[op]) throw Object.assign(new Error(`unsupported filter ${col}=${expr}`), { code: "PGRST100" });
  return `${c} ${OPS[op]} ${lit(/like/.test(op) ? unq(v).replace(/\*/g, "%") : unq(v))}`;
}
// "not" in SQL keeps nulls out, as PostgREST does
const cond2 = (col: string, expr: string): string => (expr.startsWith("not.") ? `not (${cond2(col, expr.slice(4))})` : cond(col, expr));
function logic(kind: string, body: string): string { return "(" + split(body.replace(/^\(|\)$/g, "")).map((x) => { const m = /^(not\.)?(or|and)(\(.*\))$/s.exec(x); if (m) return (m[1] ? "not " : "") + logic(m[2], m[3]); const i = x.indexOf("."); return cond2(x.slice(0, i), x.slice(i + 1)); }).join(` ${kind} `) + ")"; }
let fks: { t: string; c: string; ft: string; fc: string }[] = [];
function columns(sel: string | null, table: string): string {
  if (!sel || sel === "*") return "t.*";
  return split(sel).map((raw) => { const s = raw.trim(); if (s === "*") return "t.*"; if (s === "count") return "count(*) as count";
    const e = /^(?:([a-z_]+):)?([a-z_]+)(?:!\w+)?\((.*)\)$/s.exec(s);
    if (e) { const fk = fks.find((f) => f.t === table && f.ft === e[2]); if (!fk) throw Object.assign(new Error(`no relation ${table} -> ${e[2]}`), { code: "PGRST200" }); return `(select to_jsonb(e) from (select ${split(e[3]).map((x) => (x === "*" ? "r.*" : `r.${id(x)}`)).join(",")} from public.${id(e[2])} r where r.${id(fk.fc)} = t.${id(fk.c)}) e) as ${id(e[1] ?? e[2])}`; }
    const a = /^(?:([a-z_0-9]+):)?([^:]+)(?:::(\w+))?$/i.exec(s)!; const last = a[2].split(/->>?/).pop()!; return `${path(a[2])}${a[3] ? `::${a[3]}` : ""} as ${id(a[1] ?? last)}`; }).join(", ");
}
const SKIP = new Set(["select", "order", "limit", "offset", "on_conflict", "columns", "or", "and"]);
const where = (q: URLSearchParams, args = new Set<string>()) => { const w = [...q].filter(([k]) => !SKIP.has(k) && !args.has(k)).map(([k, v]) => cond2(k, v)); for (const k of ["or", "and"]) for (const v of q.getAll(k)) w.push(logic(k, v)); return w.length ? ` where ${w.join(" and ")}` : ""; };
const order = (q: URLSearchParams) => { const o = q.get("order"); return o ? " order by " + o.split(",").map((x) => { const [c, ...m] = x.split("."); return `${path(c)}${m.includes("desc") ? " desc" : ""}${m.includes("nullsfirst") ? " nulls first" : m.includes("nullslast") ? " nulls last" : ""}`; }).join(", ") : ""; };
const MAX_ROWS = 1000; // the hosted API's default cap
const page = (q: URLSearchParams) => ` limit ${Math.min(MAX_ROWS, Number(q.get("limit") ?? MAX_ROWS))} offset ${Number(q.get("offset") ?? 0)}`;
interface Fn { args: string[]; types: string[]; set: boolean; ret: string; kind: string; vol: string; modes: string[] | null }
const fnCache = new Map<string, Fn[]>();
async function fnOf(name: string): Promise<Fn[]> {
  if (!fnCache.has(name)) fnCache.set(name, (await pool.query(`select coalesce(p.proargnames,'{}') args, array(select format_type(x,null) from unnest(p.proargtypes) x) types, p.proretset as set, format_type(p.prorettype,null) ret, t.typtype kind, p.provolatile vol, p.proargmodes::text[] modes from pg_proc p join pg_type t on t.oid=p.prorettype where p.pronamespace='public'::regnamespace and proname=$1`, [name])).rows);
  return fnCache.get(name)!;
}
async function rest(req: IncomingMessage, res: ServerResponse, url: URL, body: string, token: string) {
  const what = url.pathname.replace(/.*\/rest\/v1\//, ""), q = url.searchParams, prefer = String(req.headers.prefer ?? ""), c = claimsOf(token), one = String(req.headers.accept ?? "").includes("pgrst.object");
  let sql = "", params: unknown[] = [], count = "", isVoid = false, scalar = false;
  const min = prefer.includes("return=minimal") || (req.method !== "GET" && req.method !== "HEAD" && !prefer.includes("return=representation"));
  if (what.startsWith("rpc/")) {
    const name = what.slice(4), args = (body ? JSON.parse(body) : Object.fromEntries(q)) as Record<string, unknown>, f = (await fnOf(name)).find((x) => Object.keys(args).every((k) => x.args.includes(k)));
    if (!f) return send(res, 404, { code: "PGRST202", message: `Could not find the function public.${name}` });
    const call = `public.${id(name)}(${Object.entries(args).map(([k, v]) => { const ty = f.types[f.args.indexOf(k)]; const val = v == null ? null : /^jsonb?$/.test(ty) ? JSON.stringify(v) : Array.isArray(v) ? JSON.stringify(v) : String(v); params.push(val); return `${id(k)} := ${Array.isArray(v) && ty.endsWith("[]") ? `array(select jsonb_array_elements_text($${params.length}::jsonb))::${ty}` : `$${params.length}::${ty}`}`; }).join(", ")})`;
    isVoid = f.ret === "void"; scalar = !f.set && f.kind !== "c" && f.ret !== "record";
    if (isVoid) sql = `select ${call}, null as j`; else if (scalar) sql = `select to_json(${call}) as j`; else if (!f.set) sql = `select to_json(t) as j from ${call} t`;
    else if (f.kind !== "c" && f.ret !== "record") sql = `select coalesce(json_agg(t),'[]') as j from ${call} t`;
    else sql = `select coalesce(json_agg(x),'[]') as j from (select ${columns(q.get("select"), "")} from ${call} t${req.method === "POST" ? where(q) : ""}${order(q)}${page(q)}) x`;
    scalar ||= !f.set;
  } else {
    const t = id(what);
    if (req.method === "GET" || req.method === "HEAD") { sql = `select coalesce(json_agg(x),'[]') as j from (select ${columns(q.get("select"), what)} from public.${t} t${where(q)}${order(q)}${q.get("select") === "count" ? "" : page(q)}) x`; if (prefer.includes("count=exact")) count = `select count(*)::int n from public.${t} t${where(q)}`; }
    else {
      let run = "";
      if (req.method === "POST") {
        const d = JSON.parse(body), rows = Array.isArray(d) ? d : [d], cols = [...new Set(rows.flatMap((r: object) => Object.keys(r)))];
        const pk = q.get("on_conflict")?.split(",") ?? (await pool.query("select a.attname c from pg_index i join pg_attribute a on a.attrelid=i.indrelid and a.attnum=any(i.indkey) where i.indrelid=$1::regclass and i.indisprimary", [`public.${what}`])).rows.map((r: { c: string }) => r.c);
        params = [JSON.stringify(rows)];
        const con = prefer.includes("merge-duplicates") ? ` on conflict (${pk.map(id).join(",")}) do update set ${cols.map((x) => `${id(x)}=excluded.${id(x)}`).join(",")}` : prefer.includes("ignore-duplicates") ? ` on conflict (${pk.map(id).join(",")}) do nothing` : "";
        run = `insert into public.${t} as t (${cols.map(id).join(",")}) select ${cols.map(id).join(",")} from jsonb_populate_recordset(null::public.${t}, $1::jsonb)${con}`;
      } else if (req.method === "PATCH") { const d = JSON.parse(body); params = [JSON.stringify(d)]; run = `update public.${t} t set ${Object.keys(d).map((k) => `${id(k)}=v.${id(k)}`).join(",")} from jsonb_populate_record(null::public.${t}, $1::jsonb) v${where(q)}`; }
      else if (req.method === "DELETE") run = `delete from public.${t} t${where(q)}`;
      else return send(res, 405, {});
      sql = min ? run : `with t as (${run} returning t.*) select coalesce(json_agg(x),'[]') as j from (select ${columns(q.get("select"), what)} from t) x`;
    }
  }
  const db = await pool.connect();
  try {
    await db.query("begin"); await db.query(`set local role ${c.role}`); await db.query("select set_config('request.jwt.claims',$1,true)", [JSON.stringify(c)]);
    const r = await db.query(sql, params); const n = count ? (await db.query(count)).rows[0].n : null; await db.query("commit");
    let j = r.rows[0]?.j ?? null;
    const head: Record<string, string> = Array.isArray(j) ? { "Content-Range": `${j.length ? `0-${j.length - 1}` : "*"}/${n ?? "*"}` } : {};
    if (isVoid || (min && !what.startsWith("rpc/"))) return send(res, req.method === "POST" && !isVoid ? 201 : 204, null);
    if (one && Array.isArray(j)) { if (j.length !== 1) return send(res, 406, { code: "PGRST116", message: "JSON object requested, multiple (or no) rows returned", details: `The result contains ${j.length} rows` }); j = j[0]; }
    send(res, 200, req.method === "HEAD" ? null : j, head);
  } catch (e) {
    await db.query("rollback").catch(() => null);
    const x = e as { code?: string; message: string; detail?: string; hint?: string };
    log("DBERR", { m: req.method, what, q: url.search.slice(0, 400), code: x.code, msg: x.message, role: c.role, body: body.slice(0, 300), sql: /^(42(?!501)|PGRST)/.test(x.code ?? "") ? sql.slice(0, 500) : undefined });
    send(res, x.code === "42501" ? 403 : x.code === "23505" ? 409 : 400, { code: x.code, message: x.message, details: x.detail ?? null, hint: x.hint ?? null });
  } finally { db.release(); }
}
const CORS = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "*", "Access-Control-Allow-Methods": "*", "Access-Control-Expose-Headers": "*" };
function send(res: ServerResponse, status: number, body: unknown, head: Record<string, string> = {}) { res.writeHead(status, { "Content-Type": "application/json", ...CORS, ...head }); res.end(body === null && status !== 200 ? undefined : JSON.stringify(body)); }

// ---- sign-in, for made-up accounts only
const userOf = (u: { id: string; email: string; created_at: string }) => ({ id: u.id, aud: "authenticated", role: "authenticated", email: u.email, email_confirmed_at: u.created_at, app_metadata: { provider: "email" }, user_metadata: {}, identities: [], created_at: u.created_at });
async function auth(req: IncomingMessage, res: ServerResponse, url: URL, body: string, token: string) {
  const p = url.pathname.replace(/.*\/auth\/v1\//, ""), session = (u: Parameters<typeof userOf>[0]) => { const s = 9 * 365 * 86400; return { access_token: jwt({ sub: u.id, email: u.email, role: "authenticated", aud: "authenticated", exp: Math.floor(Date.now() / 1000) + s }), token_type: "bearer", expires_in: s, expires_at: Math.floor(Date.now() / 1000) + s, refresh_token: u.id, user: userOf(u) }; };
  if (p === "settings") return send(res, 200, { external: { email: true, google: false }, disable_signup: false });
  if (p === "token") { const b = JSON.parse(body || "{}"); const r = url.searchParams.get("grant_type") === "password" ? await pool.query("select * from auth.users where email=lower($1) and encrypted_password=$2", [b.email, b.password]) : await pool.query("select * from auth.users where id::text=$1", [b.refresh_token]); return r.rows[0] ? send(res, 200, session(r.rows[0])) : send(res, 400, { error_code: "invalid_credentials", msg: "Invalid login credentials" }); }
  if (p === "user") { const r = await pool.query("select * from auth.users where id::text=$1", [claimsOf(token).sub ?? ""]); return r.rows[0] ? send(res, 200, userOf(r.rows[0])) : send(res, 401, { msg: "no user" }); }
  if (p === "logout") return send(res, 204, null);
  send(res, 404, { msg: `not in the local copy: ${p}` });
}

// ---- the city's open data, answered from the town
const world = makeWorld(Number(process.env.SEED ?? 7));
const DAY0 = Date.parse("2027-01-04T00:00:00Z");
function city(url: URL): unknown {
  const layer = /services\/([^/]+)\//.exec(url.pathname)?.[1] ?? "", w = url.searchParams.get("where") ?? "", zips = new Set(w.match(/\b48\d{3}\b/g) ?? []), from = Number(url.searchParams.get("resultOffset") ?? 0), size = 2000;
  const day = Math.floor((Date.now() - DAY0) / 86_400_000) + 1, ids = /parcel_id IN \(([^)]*)\)/.exec(w)?.[1].split(",").map((x) => x.replace(/'/g, ""));
  // a few houses only start to qualify later, as in the first run
  const here = world.houses.filter((h) => zips.has(h.zip) && !(roll(world.seed, "g", h.id, "late") < 0.06 && roll(world.seed, "g", h.id, "late2") * 60 > day));
  let rows: Record<string, unknown>[];
  if (layer === "parcel_file_current") rows = here.filter((h) => (ids ? ids.includes(h.id) : h.signals.some((s) => s === "out_of_state" || s === "long_held"))).map((h) => {
    const m = h.owner.mailing.split(", "), home = m[0] === h.address, out = h.signals.includes("out_of_state");
    return { parcel_id: h.id, address: h.address, zip_code: h.zip, taxpayer_1: h.owner.name, taxpayer_address: m[0].toUpperCase(), taxpayer_city: home ? "PORT ELLERY" : m[1].toUpperCase(), taxpayer_state: out ? m[2] : "MI", taxpayer_zip_code: out ? "30301" : h.zip, sale_date: h.signals.includes("long_held") ? Date.parse("1998-05-01") : Date.parse("2019-05-01"), property_class_description: "RESIDENTIAL-IMPROVED", tax_status_description: "TAXABLE" };
  });
  else if (layer === "blight_tickets") rows = here.filter((h) => h.signals.includes("blight")).map((h) => ({ parcel_id: h.id }));
  else if (layer === "bseed_vacant_property_registrations") rows = here.filter((h) => h.signals.includes("vacant")).map((h) => ({ parcel_id: h.id }));
  else if (layer === "DLBA_For_Sale") rows = [];
  else { log("CITY?", url.href.slice(0, 300)); throw new TypeError("fetch failed"); }
  return { features: rows.slice(from, from + size).map((attributes) => ({ attributes })), exceededTransferLimit: rows.length > from + size };
}
const realFetch = globalThis.fetch;
globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
  const href = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  if (href.startsWith(BASE)) return realFetch(input, init);
  const u = new URL(href);
  if (u.hostname === "services2.arcgis.com") return new Response(JSON.stringify(city(u)), { headers: { "Content-Type": "application/json" } });
  log("BLOCKED", `${u.hostname}${u.pathname}`.slice(0, 200));
  throw new TypeError("fetch failed");
}) as typeof fetch;

// ---- the real functions (tel:, sms: and mailto: links are handed to the test user's phone by browser.py)
const handlers: Record<string, (r: Request) => Response | Promise<Response>> = {}, fresh: Record<string, () => void> = {};
Object.assign(globalThis, { EdgeRuntime: { waitUntil: (p: Promise<unknown>) => void p.catch((e) => log("WAIT", String(e))) }, Deno: { env: { get: (k: string) => ({ SUPABASE_URL: BASE, SUPABASE_ANON_KEY: ANON, SUPABASE_SERVICE_ROLE_KEY: SERVICE, SITE_URL: `http://127.0.0.1:${PORT}` } as Record<string, string>)[k] }, serve: () => null } });
async function load(name: string) {
  mkdirSync(join(DIR, "fn"), { recursive: true });
  let src = readFileSync(join(REPO, "supabase/functions", name, "index.js"), "utf8").replaceAll(LIVE, BASE);
  if (/^var used = 0;/m.test(src)) src += `\nglobalThis.__fresh = () => { used = 0; };\n`; // each call here is a new worker
  const file = join(DIR, "fn", `${name}.mjs`); writeFileSync(file, src);
  const g = globalThis as unknown as { Deno: { serve: (h: (r: Request) => Response) => void }; __fresh?: () => void };
  g.__fresh = undefined; g.Deno.serve = (h) => { handlers[name] = h; };
  await import(pathToFileURL(file).href);
  if (g.__fresh) fresh[name] = g.__fresh;
}
for (const f of ["lookup", "agents", "messages", "scout", "check", "buyers", "rentals", "billing", "brain", "desk-command", "voice", "share"]) await load(f).catch((e) => log("LOADERR", `${f} ${e}`));
async function callFn(name: string, headers: Record<string, string>, body: string, method = "POST", search = ""): Promise<Response> {
  if (!handlers[name]) { log("NOFN", name); return new Response("{\"error\":\"not in the local copy\"}", { status: 404 }); }
  fresh[name]?.();
  const t = performance.now(), r = await handlers[name](new Request(`${BASE}/functions/v1/${name}${search}`, { method, headers, body: method === "GET" ? undefined : body }));
  log("fn", { name, body: body.slice(0, 160), status: r.status, ms: Math.round(performance.now() - t), ...(r.status >= 400 ? { answer: (await r.clone().text()).slice(0, 300) } : {}) });
  return r;
}
/** Runs a scheduled job's own SQL, then makes the calls it asked the database to make. */
async function job(name: string): Promise<{ calls: number; answers: string[] }> {
  const j = (await pool.query("select command from cron.job where jobname=$1", [name])).rows[0];
  if (j) await pool.query(j.command);
  const out = (await pool.query("update net.outgoing set sent=true where not sent returning *")).rows as { url: string; headers: Record<string, string>; body: unknown }[], answers: string[] = [];
  await Promise.all(out.map(async (o) => { const f = /functions\/v1\/([a-z-]+)/.exec(o.url)?.[1] ?? ""; const r = await callFn(f, { ...o.headers, Authorization: `Bearer ${ANON}` }, JSON.stringify(o.body)); answers.push((await r.text()).slice(0, 400)); }));
  return { calls: out.length, answers };
}
/** Work the agents' queue at the present time until nothing is ready. */
async function work(max = 60): Promise<number> { let n = 0; for (; n < max; n++) if (!(await job("agent-jobs")).calls) break; return n; }

/** From now to the morning: the queue at the times it asked for, and the nightly jobs at theirs. */
async function night(to: number) {
  let runs = await work();
  const start = Date.now(), nightly: [number, string[]][] = [[8 * 60 + 17, ["purge-old-rows"]], [9 * 60 + 5, ["buyer-scan"]], [10 * 60 + 55, ["buyer-scan-final"]]];
  const day = Math.floor(to / 86_400_000) * 86_400_000, at = nightly.map(([m, j]) => ({ t: day + m * 60_000, j })).filter((x) => x.t > start && x.t < to);
  for (let guard = 0; guard < 300; guard++) {
    const next = (await pool.query("select min(run_at) t from agent_jobs where state='waiting'")).rows[0].t, q = next ? Math.max(next.getTime() + 1500, Date.now() + 1000) : Infinity, n = at[0]?.t ?? Infinity, t = Math.min(q, n, to);
    if (t >= to) break;
    setClock(t);
    if (t === n) { for (const j of at.shift()!.j) for (let k = 0; k < (j === "buyer-scan" ? 6 : 1); k++) { const r = await job(j); if (!r.answers.some((x) => /"(partial|waiting|more)":true/.test(x))) break; } await pool.query("update detroit_copy set finished_at=now(), started_at=now()"); }
    runs += await work(20);
  }
  setClock(to); await work(5);
  return { runs };
}
// while the user works, the queue is looked at as the live timer does
setInterval(async () => { if (busy) return; busy = true; try { await work(3); } catch (e) { log("TICK", String(e)); } finally { busy = false; } }, 15_000);

const TYPES: Record<string, string> = { ".js": "text/javascript", ".html": "text/html; charset=utf-8", ".css": "text/css", ".json": "application/json", ".png": "image/png", ".ico": "image/x-icon", ".svg": "image/svg+xml", ".ttf": "font/ttf", ".woff2": "font/woff2" };
function site(res: ServerResponse, p: string) {
  let f = join(SITE, normalize(decodeURIComponent(p)));
  if (p === "/" || p.startsWith("/app")) f = join(SITE, "index.html"); else if (!existsSync(f) || statSync(f).isDirectory()) f = existsSync(`${f}.html`) ? `${f}.html` : join(f, "index.html");
  if (!f.startsWith(SITE) || !existsSync(f)) { res.writeHead(404); return res.end("not found"); }
  const e = extname(f), raw = readFileSync(f); res.writeHead(200, { "Content-Type": TYPES[e] ?? "application/octet-stream", "Cache-Control": "no-store" });
  res.end(/js|html/.test(e) ? raw.toString().replaceAll(LIVE, BASE).replaceAll("return window.location.href=e,!0", "return window.open(e),!0") : raw);
}
let busy = false;
createServer(async (req, res) => {
  const url = new URL(req.url ?? "/", `http://127.0.0.1:${PORT}`), chunks: Buffer[] = []; for await (const c of req) chunks.push(c as Buffer);
  const raw = Buffer.concat(chunks), body = raw.toString(), token = String(req.headers.authorization ?? "").replace(/^Bearer\s+/i, "");
  try {
    if (req.method === "OPTIONS") return send(res, 200, {});
    if (url.pathname === "/__sim/now") return send(res, 200, { now: Date.now(), offset });
    if (url.pathname === "/__sim/clock") { const { to } = JSON.parse(body); setClock(to); return send(res, 200, { now: new Date().toISOString() }); }
    if (url.pathname === "/__sim/night") { while (busy) await new Promise((r) => setTimeout(r, 200)); busy = true; try { return send(res, 200, await night(JSON.parse(body).to)); } finally { busy = false; } }
    if (url.pathname === "/__sim/job") return send(res, 200, await job(JSON.parse(body).name));
    if (url.pathname === "/__sim/work") { if (busy) return send(res, 200, { busy }); busy = true; try { return send(res, 200, { runs: await work(JSON.parse(body || "{}").max) }); } finally { busy = false; } }
    if (url.pathname.includes("/rest/v1/")) return await rest(req, res, url, body, token || String(req.headers.apikey ?? ""));
    if (url.pathname.includes("/auth/v1/")) return await auth(req, res, url, body, token);
    if (url.pathname.includes("/functions/v1/")) { const n = url.pathname.split("/functions/v1/")[1].split("/")[0]; const h = Object.fromEntries(Object.entries(req.headers).filter(([k]) => !["host", "connection", "content-length"].includes(k)).map(([k, v]) => [k, String(v)])); const r = await callFn(n, h, body, req.method, url.search); res.writeHead(r.status, { ...Object.fromEntries(r.headers), ...CORS }); return res.end(Buffer.from(await r.arrayBuffer())); }
    if (url.pathname.includes("/storage/v1/object/") && req.method === "POST" && !url.pathname.includes("/sign/")) { const k = decodeURIComponent(url.pathname.split("/object/")[1]); log("upload", { k, bytes: raw.length }); return send(res, 200, { Key: k, Id: k, path: k }); }
    if (url.pathname.includes("/supabase.co/")) { if (!url.pathname.includes("realtime")) log("NOTHERE", req.url ?? ""); return send(res, 404, {}); }
    return site(res, url.pathname);
  } catch (e) { log("ERR", `${req.method} ${req.url?.slice(0, 200)} ${e instanceof Error ? e.stack?.slice(0, 500) : e}`); send(res, 500, { message: String(e) }); }
}).listen(PORT, "127.0.0.1", async () => { fks = (await pool.query("select c.conrelid::regclass::text t, a.attname c, c.confrelid::regclass::text ft, b.attname fc from pg_constraint c join pg_attribute a on a.attrelid=c.conrelid and a.attnum=c.conkey[1] join pg_attribute b on b.attrelid=c.confrelid and b.attnum=c.confkey[1] where contype='f' and connamespace='public'::regnamespace")).rows; log("up", `${PORT}, functions ${Object.keys(handlers).join(" ")}, clock ${new Date().toISOString()}`); console.log("up", Object.keys(handlers).length, "functions", new Date().toISOString()); });
