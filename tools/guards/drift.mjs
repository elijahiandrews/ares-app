#!/usr/bin/env node
// Guard: is what's live the same as this branch? (Operating Rules: "Everything live must be on foundations.")
//   SUPABASE_ACCESS_TOKEN=... node tools/guards/drift.mjs [--ref <project ref>]
//   node tools/guards/drift.mjs --live-migrations m.json --live-functions f.json   (offline, e.g. from the Supabase MCP)
// Checks, against the checked-out branch:
//   1. every migration file is applied live, and every live migration has a file (allow.json explains the exceptions);
//   2. every function folder is deployed, and every live function has a folder;
//   3. each live function's code equals the committed bundle (needs the Supabase CLI and the token; skipped offline).
// Exit 1 on any unexplained difference. Writes a table to $GITHUB_STEP_SUMMARY when it exists.
import { readFileSync, appendFileSync, mkdtempSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { execFileSync } from "node:child_process";
import { repoMigrations, repoFunctions, compareMigrations, loadAllow, normalizeBundle, FUNCTIONS_DIR } from "./lib.mjs";

const args = process.argv.slice(2);
const opt = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : null; };
const ref = opt("--ref") ?? process.env.SUPABASE_PROJECT_REF ?? "hnonwatsxxmhwypbjtzt";
const token = process.env.SUPABASE_ACCESS_TOKEN ?? "";
const migFile = opt("--live-migrations");
const fnFile = opt("--live-functions");

async function api(path) {
  const res = await fetch(`https://api.supabase.com/v1/projects/${ref}${path}`, { headers: { Authorization: `Bearer ${token}` } });
  if (!res.ok) throw new Error(`Supabase API ${path}: ${res.status} ${await res.text()}`);
  return res.json();
}
const readJson = (f) => { const j = JSON.parse(readFileSync(f, "utf8")); return j.migrations ?? j.functions ?? j; };

if (!token && !(migFile && fnFile)) {
  console.log("::notice::Drift check skipped: no SUPABASE_ACCESS_TOKEN secret (GitHub → Settings → Secrets → Actions). Nothing was compared.");
  process.exit(0);
}

const allow = loadAllow();
const liveMigrations = migFile ? readJson(migFile) : await api("/database/migrations");
const liveFunctions = fnFile ? readJson(fnFile) : await api("/functions");

const problems = [];
const notes = [];

// 1. Migrations
const mig = compareMigrations(repoMigrations(), liveMigrations, allow);
for (const m of mig.notApplied) problems.push(`Migration **${m.name}** is on this branch but not applied live.`);
for (const m of mig.appliedNotInRepo) problems.push(`Migration **${m.name}** (version ${m.version}) is applied live but has no file on this branch.`);
for (const m of mig.allowedNotApplied) notes.push(`Not applied, on purpose: ${m.name} (${m.reason})`);
for (const m of mig.allowedLiveOnly) notes.push(`Live only, on purpose: ${m.name} (${m.reason})`);

// 2. Function list
const repoFns = repoFunctions();
const liveSlugs = new Set(liveFunctions.map((f) => f.slug));
for (const fn of repoFns) {
  if (liveSlugs.has(fn)) continue;
  if (allow.functionsNotDeployed?.[fn]) notes.push(`Not deployed, on purpose: ${fn} (${allow.functionsNotDeployed[fn]})`);
  else problems.push(`Function **${fn}** is on this branch but not deployed.`);
}
for (const f of liveFunctions) {
  if (repoFns.includes(f.slug)) continue;
  if (allow.functionsNotInRepo?.[f.slug]) notes.push(`Live only, on purpose: function ${f.slug} (${allow.functionsNotInRepo[f.slug]})`);
  else problems.push(`Function **${f.slug}** (v${f.version}) is live but has no folder on this branch.`);
}

// 3. Function code (needs the CLI and the token)
const rows = [];
function findIndex(dir) {
  for (const e of readdirSync(dir)) {
    const p = join(dir, e);
    if (statSync(p).isDirectory()) { const r = findIndex(p); if (r) return r; }
    else if (e === "index.js") return p;
  }
  return null;
}
// `import "https://raw.githubusercontent.com/elijahiandrews/ares-app/<40-hex commit>/supabase/functions/<slug>/index.js";`
// and nothing else but comments: the live code is that commit's committed bundle for the same function.
const PINNED = /^(?:\s*\/\/[^\n]*\n)*\s*import\s+"(https:\/\/raw\.githubusercontent\.com\/elijahiandrews\/ares-app\/([0-9a-f]{40})\/supabase\/functions\/([a-z0-9-]+)\/index\.js)";?\s*$/;
async function resolvePinned(code, slug, fetchImpl = fetch) {
  const m = code.match(PINNED);
  if (!m || m[3] !== slug) return { code, pinned: null };
  const res = await fetchImpl(m[1]);
  if (!res.ok) throw new Error(`pinned bundle ${m[1]}: ${res.status}`);
  return { code: await res.text(), pinned: m[2].slice(0, 7) };
}

let cliOk = false;
if (token) { try { execFileSync("supabase", ["--version"], { stdio: "ignore" }); cliOk = true; } catch { /* no CLI */ } }
for (const f of liveFunctions.filter((x) => repoFns.includes(x.slug))) {
  if (!cliOk) { rows.push([f.slug, `v${f.version}`, "not compared (no CLI or token)"]); continue; }
  const work = mkdtempSync(join(tmpdir(), `drift-${f.slug}-`));
  try {
    execFileSync("supabase", ["functions", "download", f.slug, "--project-ref", ref, "--use-api"], { cwd: work, stdio: "ignore", env: { ...process.env, SUPABASE_ACCESS_TOKEN: token } });
    const live = findIndex(work);
    if (!live) { rows.push([f.slug, `v${f.version}`, "not compared (no index.js in the download)"]); continue; }
    // A deploy may be a one-line pinned import of this repo's own committed bundle (Dec 18: deploys made through the
    // Supabase MCP, which takes file contents inline). Compare the file it pins, not the one-line stub.
    const liveCode = await resolvePinned(readFileSync(live, "utf8"), f.slug);
    const same = normalizeBundle(liveCode.code) === normalizeBundle(readFileSync(join(FUNCTIONS_DIR, f.slug, "index.js"), "utf8"));
    rows.push([f.slug, `v${f.version}`, (same ? "same as this branch" : "**different**") + (liveCode.pinned ? ` (pinned import of ${liveCode.pinned})` : "")]);
    if (!same) problems.push(`Function **${f.slug}** v${f.version} live differs from this branch's bundle. Either the live code isn't on this branch (merge it) or this branch has changes not yet deployed (deploy under fn--${f.slug}).`);
  } catch (e) {
    rows.push([f.slug, `v${f.version}`, "not compared (download failed)"]);
  }
}
const uncompared = rows.filter((r) => r[2].startsWith("not compared")).length;

// Report
const lines = [];
lines.push(`## Live vs this branch (${ref})`);
lines.push(problems.length ? `**${problems.length} difference(s) to fix:**` : "**No unexplained differences.**");
for (const p of problems) lines.push(`- ${p}`);
if (rows.length) {
  lines.push("", "| Function | Live | Code |", "| --- | --- | --- |");
  for (const r of rows) lines.push(`| ${r.join(" | ")} |`);
}
if (uncompared) lines.push("", `${uncompared} function(s) not compared; the list checks above still ran.`);
if (notes.length) { lines.push("", "<details><summary>Known exceptions (tools/guards/allow.json)</summary>", ""); for (const n of notes) lines.push(`- ${n}`); lines.push("", "</details>"); }
const report = lines.join("\n");
console.log(report);
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, report + "\n");
for (const p of problems) console.log(`::error::${p.replace(/\*\*/g, "")}`);
process.exit(problems.length ? 1 : 0);
