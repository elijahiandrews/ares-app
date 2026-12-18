#!/usr/bin/env node
// Run before any function deploy or migration apply from a chat session:
//   node tools/guards/predeploy.mjs <function|migration file> [...]
// Refuses (exit 1) when this checkout doesn't contain the newest foundations, or when a named function's bundle
// is stale. It can't see live code by itself: run tools/guards/drift.mjs (or compare with the live copy) as well.
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { ROOT, FUNCTIONS_DIR } from "./lib.mjs";

const git = (...a) => execFileSync("git", a, { cwd: ROOT, encoding: "utf8" }).trim();
const errors = [];

try {
  git("fetch", "--quiet", "--depth=200", "origin", "foundations");
  try { git("merge-base", "--is-ancestor", "FETCH_HEAD", "HEAD"); }
  catch { errors.push("This checkout doesn't contain the newest foundations. Rebase on origin/foundations first (Operating Rules: deploy only from a branch that contains everything live)."); }
} catch {
  errors.push("Couldn't fetch origin/foundations to check; don't deploy until this check passes.");
}
if (git("status", "--porcelain", "--untracked-files=no")) errors.push("Uncommitted changes: deploy only committed code, so the log can name the commit.");

const targets = process.argv.slice(2);
const fns = targets.filter((t) => existsSync(join(FUNCTIONS_DIR, t, "index.js")));
if (fns.length) {
  try { execFileSync("npm", ["run", "--silent", "build:functions"], { cwd: ROOT, stdio: "pipe" }); }
  catch (e) { console.log(String(e.stderr ?? e)); console.log("::error::npm run build:functions failed."); process.exit(1); }
  for (const fn of fns) {
    if (git("status", "--porcelain", "--", `supabase/functions/${fn}/index.js`)) errors.push(`${fn}: the committed bundle is stale. Commit the rebuilt bundle first.`);
  }
}

for (const e of errors) console.log(`REFUSED: ${e}`);
if (errors.length) process.exit(1);
console.log(`OK to deploy from ${git("rev-parse", "--short", "HEAD")}: ${targets.join(", ") || "(no targets named)"}. Log the function, new version and this commit.`);
