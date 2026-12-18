// Shared helpers for the guards (Operating Rules, Part 1: "everything live must be on foundations").
import { readFileSync, readdirSync, existsSync, statSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
export const MIGRATIONS_DIR = join(ROOT, "supabase", "migrations");
export const FUNCTIONS_DIR = join(ROOT, "supabase", "functions");

export function loadAllow() {
  return JSON.parse(readFileSync(join(ROOT, "tools", "guards", "allow.json"), "utf8"));
}

const FILE_RE = /^(\d{4})([a-z]?)_([a-z0-9_]+)\.sql$/;

/** Repo migrations: { file, number, suffix, slug, key, superseded } */
export function repoMigrations(dir = MIGRATIONS_DIR) {
  return readdirSync(dir)
    .filter((f) => f.endsWith(".sql"))
    .sort()
    .map((file) => {
      const m = FILE_RE.exec(file);
      const first = readFileSync(join(dir, file), "utf8").split("\n", 1)[0];
      return {
        file,
        name: file.replace(/\.sql$/, ""),
        number: m ? m[1] : null,
        suffix: m ? m[2] : null,
        slug: m ? m[3] : null,
        valid: Boolean(m),
        superseded: /^--\s*SUPERSEDED/i.test(first),
      };
    });
}

/** Strip a leading migration number ("0015_", "0015b_") from a live migration name. */
export function liveSlug(name) {
  return name.replace(/^\d{4}[a-z]?_/, "");
}

/** Function folders that ship a built bundle (index.js); _shared is code, not a function. */
export function repoFunctions(dir = FUNCTIONS_DIR) {
  return readdirSync(dir)
    .filter((d) => !d.startsWith("_") && statSync(join(dir, d)).isDirectory() && existsSync(join(dir, d, "index.js")))
    .sort();
}

/**
 * Compare repo migrations with the live list ([{version, name}]).
 * Returns { notApplied, appliedNotInRepo } with allow-listed items split out.
 */
export function compareMigrations(repo, live, allow) {
  const liveBySlug = new Map();
  for (const m of live) liveBySlug.set(liveSlug(m.name), m);
  const repoSlugs = new Set(repo.filter((m) => m.valid).map((m) => m.slug));

  const notApplied = [];
  const allowedNotApplied = [];
  for (const m of repo) {
    if (!m.valid) continue;
    if (liveBySlug.has(m.slug)) continue;
    if (allow.notApplied?.[m.name] || m.superseded) allowedNotApplied.push({ ...m, reason: allow.notApplied?.[m.name] ?? "superseded" });
    else notApplied.push(m);
  }

  const appliedNotInRepo = [];
  const allowedLiveOnly = [];
  for (const m of live) {
    if (repoSlugs.has(liveSlug(m.name))) continue;
    if (allow.appliedNotInRepo?.[m.name]) allowedLiveOnly.push({ ...m, reason: allow.appliedNotInRepo[m.name] });
    else appliedNotInRepo.push(m);
  }
  return { notApplied, allowedNotApplied, appliedNotInRepo, allowedLiveOnly };
}

/** Normalize a bundle for comparison: line endings and trailing whitespace only. */
export function normalizeBundle(text) {
  return text.replace(/\r\n/g, "\n").replace(/[ \t]+$/gm, "").trimEnd();
}
