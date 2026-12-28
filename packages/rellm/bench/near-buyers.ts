// Grades `nearBuyers.ts` on Illinois: for company purchases after a cut-off, was the real buyer on the list made from the
// 24 months before it? Prints counts only.   npx tsx packages/rellm/bench/near-buyers.ts <mydec.csv> [cut-off]
import { createReadStream } from "node:fs";
import { createInterface } from "node:readline";
import { companyName, ENOUGH_BUYERS, nearBuyers } from "../../engine/src/nearBuyers";
import { isBusiness } from "../../engine/src/valuation";
import { NOT_INVESTORS, normalizeBuyer } from "../../engine/src/buyers";
import type { Sale } from "../../engine/src/types";

const [file, cut = "2026-06-30"] = process.argv.slice(2), from = new Date(Date.parse(cut) - 730 * 864e5).toISOString().slice(0, 10);
const cells = (l: string) => { const o: string[] = []; let c = "", q = false; for (const ch of l) { if (ch === '"') q = !q; else if (ch === "," && !q) { o.push(c); c = ""; } else c += ch; } o.push(c); return o; };
const before = new Map<string, Sale[]>(), after: { zip: string; price: number; key: string }[] = [], seen = new Set<string>();
let head: string[] = [], buf = "";
for await (const part of createInterface({ input: createReadStream(file) })) {
  buf = buf ? `${buf} ${part}` : part;
  if ((buf.match(/"/g)?.length ?? 0) % 2) continue;
  const line = buf; buf = "";
  if (!head.length) { head = cells(line); continue; }
  if (!/"202[456]-/.test(line)) continue;
  const c = cells(line), g = (k: string) => c[head.indexOf(k)] ?? "", day = g("d").slice(0, 10), price = Number(g("price")), zip = g("zip").slice(0, 5), id = `${g("county")}|${g("doc")}|${g("pin")}`;
  if (day < from || !(price >= 10_000) || Number(g("parcels") || 1) > 1 || !zip || seen.has(id) || !isBusiness(companyName(g("buyer")))) continue;
  seen.add(id);
  const s: Sale = { address: g("street"), zip, saleDate: day, price, sqft: null, buyer: g("buyer"), seller: g("seller"), armsLength: true, condition: "unknown" };
  if (day <= cut) (before.get(zip.slice(0, 3)) ?? before.set(zip.slice(0, 3), []).get(zip.slice(0, 3))!).push(s);
  else if (!NOT_INVESTORS.test(s.buyer) && !/\btrust\b/i.test(companyName(s.buyer))) after.push({ zip, price, key: normalizeBuyer(companyName(s.buyer)) });
}
const today = new Date(`${cut}T12:00:00Z`), known = new Map<string, Set<string>>();
for (const [z3, s] of before) known.set(z3, new Set(nearBuyers({ zip: `${z3}00`, price: null }, s, today, 1e6).map((b) => b.key)));
const mass = new Map<string, number>(); for (const a of after) mass.set(a.key, (mass.get(a.key) ?? 0) + 1);
const active = after.filter((a) => known.get(a.zip.slice(0, 3))?.has(a.key)), small = active.filter((a) => mass.get(a.key)! < 25);
console.log(`cut-off ${cut}: ${after.length} company purchases after it; the buyer was already active nearby in ${active.length}; ${small.length} without buyers of 25+ homes in the period`);
const rank = (a: (typeof after)[number], sorted: "fit" | "busiest") => {
  const all = before.get(a.zip.slice(0, 3)) ?? [], own = all.filter((s) => s.zip === a.zip);
  let list = nearBuyers({ zip: a.zip, price: a.price }, own, today, 1e6);
  if (list.length < ENOUGH_BUYERS) list = nearBuyers({ zip: a.zip, price: a.price }, all, today, 1e6);
  if (sorted === "busiest") list.sort((x, y) => y.buys12m - x.buys12m);
  return list.findIndex((b) => b.key === a.key) + 1 || Infinity;
};
for (const [name, r] of [["all", active], ["without the mass buyers", small]] as const) for (const how of ["busiest", "fit"] as const) {
  const at = r.map((a) => rank(a, how)), p = (n: number) => `${((100 * at.filter((x) => x <= n).length) / at.length).toFixed(1)}%`;
  console.log(`${name.padEnd(24)} ${how.padEnd(8)} n=${at.length}  in top 3 ${p(3)}  top 5 ${p(5)}  top 10 ${p(10)}`);
}
