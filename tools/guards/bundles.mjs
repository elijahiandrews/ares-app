#!/usr/bin/env node
// Guard: every committed function bundle (supabase/functions/<fn>/index.js) must equal a fresh build of its source.
//   node tools/guards/bundles.mjs
// The bundle is what gets deployed, so a stale bundle means a deploy ships code nobody reviewed, or silently
// leaves out a reviewed change (Dec 17: an engine change reached brain's and lookup's source but not their bundles).
// Runs `npm run build:functions`, then fails if git sees any bundle change. Fix: run the build and commit the bundles.
import { execFileSync } from "node:child_process";
import { ROOT } from "./lib.mjs";

try { execFileSync("npm", ["run", "--silent", "build:functions"], { cwd: ROOT, stdio: "pipe" }); }
catch (e) { console.log(String(e.stderr ?? e)); console.log("::error::npm run build:functions failed."); process.exit(1); }
const stale = execFileSync("git", ["status", "--porcelain", "--", "supabase/functions"], { cwd: ROOT, encoding: "utf8" })
  .split("\n").filter((l) => /index\.js$/.test(l)).map((l) => l.slice(3));

if (stale.length) {
  for (const f of stale) console.log(`::error file=${f}::${f} is out of date with its source. Run \`npm run build:functions\` and commit the bundle.`);
  console.log(`Bundles: ${stale.length} stale.`);
  process.exit(1);
}
console.log("Bundles: every function bundle matches its source.");
