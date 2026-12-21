// Saves the homepage numbers (public.site_stats(), totals only) as a static file, so visitors never reach the
// database. Run by the deploy job on every push and nightly. Usage: node tools/site-stats.mjs <out.json>
// Uses the public anon key the site already ships (apps/site/topbar.js); it can only call public functions.
import { readFileSync, writeFileSync } from "node:fs";

const out = process.argv[2];
if (!out) throw new Error("usage: node tools/site-stats.mjs <out.json>");
const src = readFileSync(new URL("../apps/site/topbar.js", import.meta.url), "utf8");
const key = src.match(/var KEY = "([^"]+)"/)?.[1];
const host = src.match(/https:\/\/([a-z0-9]+)\.supabase\.co/)?.[1];
if (!key || !host) throw new Error("public key or project not found in topbar.js");

const r = await fetch(`https://${host}.supabase.co/rest/v1/rpc/site_stats`, {
  method: "POST",
  headers: { apikey: key, Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
  body: "{}",
  signal: AbortSignal.timeout(30000),
});
if (!r.ok) throw new Error(`site_stats ${r.status} ${await r.text()}`);
const s = await r.json();
for (const k of ["states", "counties", "properties", "sales24"]) {
  if (!Number.isFinite(Number(s[k]))) throw new Error(`site_stats: ${k} missing`);
}
writeFileSync(out, JSON.stringify(s));
console.log("homepage numbers:", JSON.stringify(s));
