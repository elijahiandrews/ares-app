#!/usr/bin/env node
// So a release shows up without a hard refresh (Elijah, Dec 24, 2026). Run on the built site, after its pages exist:
//   node apps/site/src/stamp.mjs <dist>
//  1. Every link from a page to one of our own .js/.css files gets ?v=<hash of that file>. Cloudflare tells browsers to
//     keep those file types for 4 hours whatever _headers says, so a changed file needs a new address; an unchanged one
//     keeps its address and stays cached.
//  2. Pages that load embed.js carry the build they belong to, which embed.js compares with /version.json.
// Safe to run twice (build.sh, then build_markets.py for the pages it adds).
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export function stampPage(html, hashOf, build) {
  let out = html.replace(/\b(src|href)="(\/(?!\/|_expo\/)[^"?#]+\.(?:js|css))(?:\?v=[0-9a-f]+)?"/g, (all, attr, path) => {
    const h = hashOf(path);
    return h ? `${attr}="${path}?v=${h}"` : all;
  });
  if (build && /src="\/embed\.js/.test(out)) {
    out = out.replace(/\n?<meta name="acq-build"[^>]*>/, "").replace(/<head[^>]*>/, (h) => `${h}\n<meta name="acq-build" content="${build}">`);
  }
  return out;
}

function pages(dir) {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? pages(p) : p.endsWith(".html") ? [p] : [];
  });
}

if (process.argv[1] && import.meta.url.endsWith("/stamp.mjs") && process.argv[1].endsWith("stamp.mjs")) {
  const dist = process.argv[2];
  if (!dist || !existsSync(dist)) throw new Error("usage: stamp.mjs <dist>");
  const seen = new Map();
  const hashOf = (path) => {
    if (!seen.has(path)) {
      const f = join(dist, path);
      seen.set(path, existsSync(f) ? createHash("sha256").update(readFileSync(f)).digest("hex").slice(0, 10) : null);
    }
    return seen.get(path);
  };
  let build = "";
  try { build = JSON.parse(readFileSync(join(dist, "version.json"), "utf8")).build; } catch { /* local build */ }
  if (!/^[0-9a-f]*$/i.test(build)) build = "";
  let changed = 0;
  for (const p of pages(dist)) {
    const was = readFileSync(p, "utf8");
    const now = stampPage(was, hashOf, build);
    if (now !== was) { writeFileSync(p, now); changed++; }
  }
  console.log(`stamped ${changed} pages`);
}
