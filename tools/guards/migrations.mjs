#!/usr/bin/env node
// Guard: migration files (no secrets needed; runs on every pull request and push).
//   node tools/guards/migrations.mjs [--base <git ref>]
// Fails when a file name is malformed, when two files share a number (outside allow.json), or, with --base,
// when a new file's number isn't higher than every number already on the base branch (Operating Rules:
// "Never reuse a number"). Edits to migrations that already exist on the base are reported as warnings:
// an applied migration should only change to match what is live.
import { execFileSync } from "node:child_process";
import { repoMigrations, loadAllow, ROOT } from "./lib.mjs";

const args = process.argv.slice(2);
const baseIdx = args.indexOf("--base");
const base = baseIdx >= 0 ? args[baseIdx + 1] : null;

const allow = loadAllow();
const migs = repoMigrations();
const errors = [];
const warnings = [];

for (const m of migs) if (!m.valid) errors.push(`${m.file}: name must look like 0042_some_name.sql (4 digits, optional letter, lowercase).`);

const byNumber = new Map();
for (const m of migs.filter((x) => x.valid)) {
  const k = m.number + m.suffix;
  byNumber.set(k, [...(byNumber.get(k) ?? []), m.file]);
}
for (const [num, files] of byNumber) {
  if (files.length > 1 && !allow.duplicateNumbers?.[num]) errors.push(`Number ${num} is used by ${files.join(" and ")}. Take a new number under db--migrations.`);
}

if (base) {
  const git = (...a) => execFileSync("git", a, { cwd: ROOT, encoding: "utf8" });
  const baseFiles = git("ls-tree", "--name-only", `${base}`, "supabase/migrations/")
    .split("\n").filter(Boolean).map((p) => p.split("/").pop());
  const baseMax = baseFiles.map((f) => /^(\d{4})/.exec(f)?.[1]).filter(Boolean).sort().pop() ?? "0000";
  const changed = git("diff", "--name-status", `${base}...HEAD`, "--", "supabase/migrations/")
    .split("\n").filter(Boolean).map((l) => l.split("\t"));
  for (const [status, path, renamed] of changed) {
    const file = (renamed ?? path).split("/").pop();
    if (status.startsWith("A")) {
      const n = /^(\d{4})/.exec(file)?.[1];
      if (n && n <= baseMax) errors.push(`${file} is new but its number isn't above ${baseMax} (the highest on ${base}). Rebase and take the next number under db--migrations.`);
    } else if (status.startsWith("M")) {
      warnings.push(`${file} already exists on ${base} and is edited here. Only do this to make the repo match what is live, and say so in the PR.`);
    } else if (status.startsWith("D") || status.startsWith("R")) {
      errors.push(`${path} is deleted or renamed. Migrations are history: keep the file (mark it SUPERSEDED on its first line if it should never run).`);
    }
  }
}

for (const w of warnings) console.log(`::warning::${w}`);
for (const e of errors) console.log(`::error::${e}`);
console.log(`Migrations: ${migs.length} files, ${errors.length} problem(s), ${warnings.length} warning(s).`);
process.exit(errors.length ? 1 : 0);
