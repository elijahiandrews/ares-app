// RE-Bench, which nearby investor purchases price a house best: how far back, how close, and which condition.
// `tsx bench/investor-window.ts detroit=<file> ...`. Same targets and 30-day recording lag as bench/investor.ts.
import { readFileSync } from "node:fs";
import { NOT_INVESTORS, milesFrom } from "../../engine/src/buyers";
import { classifySales, isBusiness, pricePerSqft, valueFromSales } from "../../engine/src/valuation";
import { maxOffer, estimateRehab } from "../../engine/src/offer";
import type { Sale, Subject } from "../../engine/src/types";
import { nearbyPrice } from "../../engine/src/nearbyOffer";
import { LocalPools } from "./arv";
const DAY = 86_400_000, iso = (t: number) => new Date(t).toISOString().slice(0, 10);
const q = (xs: number[], p = 0.5) => { const s = [...xs].sort((a, b) => a - b); const i = p * (s.length - 1), l = Math.floor(i); return s[l] + (s[Math.min(l + 1, s.length - 1)] - s[l]) * (i - l); };
const pct = (x: number) => `${(100 * x).toFixed(1)}%`;
const LAG = Number(process.env.LAG ?? 30);
type C = { ppsf: number; miles: number; age: number; tier: string };
type Row = { p: number; sq: number; c: C[]; all: C[]; eng: number | null; hid: number | null; arv: number | null; med: number | null; gut: number | null; resale: number | null };
const ladder = (steps: [number, number][], min: number, k: number, asIs: boolean) => (r: Row): number | null => {
  for (const [mo, mi] of steps) {
    const c = r.c.filter((x) => x.age <= mo * 30.44 && x.miles <= mi && (!asIs || x.tier !== "renovated")).slice(0, k);
    if (c.length >= min) return q(c.map((x) => x.ppsf)) * r.sq;
  }
  return null;
};
/** No buyer names: a low slice of what everyone paid nearby stands in for the houses investors buy. */
const slice = (p: number, steps: [number, number][], min: number) => (r: Row): number | null => {
  for (const [mo, mi] of steps) { const c = r.all.filter((x) => x.age <= mo * 30.44 && x.miles <= mi).slice(0, 25); if (c.length >= min) return q(c.map((x) => x.ppsf), p) * r.sq; }
  return null;
};
const Y = 12.01;
const WIDEN: [number, number][] = [[1, 0.5], [3, 0.5], [6, 0.5], [6, 1], [Y, 1]];
const M: Record<string, (r: Row) => number | null> = {
  "12 mo, 1 mi, min 5 (live line)": ladder([[Y, 1]], 5, 8, false),
  "12 mo, 1 mi, as-is priced": ladder([[Y, 1]], 5, 8, true),
  "1 mo, 0.5 mi, min 1": ladder([[1, 0.5]], 1, 8, true),
  "1 mo, 0.5 mi, min 3": ladder([[1, 0.5]], 3, 8, true),
  "1 mo, 1 mi, min 3": ladder([[1, 1]], 3, 8, true),
  "3 mo, 1 mi, min 3": ladder([[3, 1]], 3, 8, true),
  "ladder 1-2-3-6-12 mo, 1 mi, min 3": ladder([[1, 1], [2, 1], [3, 1], [6, 1], [Y, 1]], 3, 8, true),
  "ladder 1-2-3-6-12 mo, 1 mi, min 5": ladder([[1, 1], [2, 1], [3, 1], [6, 1], [Y, 1]], 5, 8, true),
  "ladder 1-3-6-12 mo, 0.5 then 1 mi, min 5": ladder([[1, 0.5], [3, 0.5], [6, 0.5], [6, 1], [Y, 1]], 5, 8, true),
  "ladder min 5, any condition": ladder([[1, 1], [2, 1], [3, 1], [6, 1], [Y, 1]], 5, 8, false),
  ...Object.fromEntries([0.2, 0.25, 0.3, 0.35, 0.4].map((p) => [`no names: lowest ${p * 100}% of all nearby sales, widening`, slice(p, WIDEN, 10)])),
  "nearby, never over value less medium repairs and 10%": (r) => { const v = ladder(WIDEN, 5, 8, true)(r); return v === null || r.arv === null ? null : Math.max(0, Math.min(v, r.arv * 0.9 - 40 * r.sq)); },
  "nearby, never over value less full gut and 10%": (r) => { const v = ladder(WIDEN, 5, 8, true)(r); return v === null || r.arv === null ? null : Math.max(0, Math.min(v, r.arv * 0.9 - 60 * r.sq)); },
  "**engine nearbyPrice**": (r) => r.eng,
  "**engine nearbyPrice, names hidden**": (r) => r.hid,
  "formula, full gut (today)": (r) => r.gut,
  "formula, medium": (r) => r.med,
};
for (const arg of process.argv.slice(2)) {
  const [name, file] = arg.split("=");
  const sales = (JSON.parse(readFileSync(file, "utf8")) as Sale[]).filter((s) => s.saleDate > "2000");
  const last = sales.reduce((d, s) => (s.saleDate > d ? s.saleDate : d), "");
  const testFrom = iso(Date.parse(last) - 240 * DAY);
  const key = (s: Sale) => s.parcelId ?? `${s.address}|${s.zip}`, deed = (s: Sale) => `${s.saleDate}|${s.price}`;
  const deeds = new Map<string, Set<string>>(), by = new Map<string, Sale[]>();
  for (const s of sales) { (deeds.get(deed(s)) ?? deeds.set(deed(s), new Set()).get(deed(s))!).add(key(s)); (by.get(key(s)) ?? by.set(key(s), []).get(key(s))!).push(s); }
  const ok = (s: Sale) => s.armsLength && isBusiness(s.buyer) && !NOT_INVESTORS.test(s.buyer) && s.price >= 10000 && pricePerSqft(s) !== null && deeds.get(deed(s))!.size === 1;
  const targets = sales.filter((s) => s.saleDate >= testFrom && ok(s) && s.sqft! >= 500 && s.sqft! <= 5000 && s.lat != null);
  const pools = new LocalPools(sales), rows: Row[] = [];
  for (const t of targets) {
    const before = iso(Date.parse(t.saleDate) - LAG * DAY);
    const sub: Subject = { address: t.address, zip: t.zip, sqft: t.sqft!, lat: t.lat, lng: t.lng, facts: t.facts };
    const prior = pools.prior(t).filter((s) => s.saleDate < before && key(s) !== key(t));
    const upTo = iso(Date.parse(before) - DAY);
    const year = iso(Date.parse(before) - 366 * DAY);
    const local = classifySales(prior.filter((s) => s.saleDate >= year).map((s) => ({ ...s, miles: milesFrom(sub, s) })).filter((s) => s.miles !== null && s.miles <= 1.5));
    const c = local.filter((s) => ok(s) && s.miles! <= 1).map((s) => ({ ppsf: pricePerSqft(s)! * (s.sqft! / t.sqft!) ** 0.4, miles: s.miles!, age: (Date.parse(before) - Date.parse(s.saleDate)) / DAY, tier: s.condition })).sort((a, b) => a.miles - b.miles);
    const all = local.filter((s) => s.armsLength && s.price >= 10000 && pricePerSqft(s) !== null && s.miles! <= 1 && deeds.get(deed(s))!.size === 1).map((s) => ({ ppsf: pricePerSqft(s)! * (s.sqft! / t.sqft!) ** 0.4, miles: s.miles!, age: (Date.parse(before) - Date.parse(s.saleDate)) / DAY, tier: s.condition })).sort((a, b) => a.miles - b.miles);
    let arv: number | null = null, med = null as number | null, gut = null as number | null;
    try { arv = valueFromSales(sub, prior, { before, index: null }).lowArv; const f = (r: number) => maxOffer(arv!, estimateRehab(sub, r), { strategy: "flip", mode: "investor", buyerPercentOfArv: 0.7, minFee: 0 }).maxOffer; med = f(40); gut = f(60); } catch { /* none */ }
    const re = by.get(key(t))!.filter((s) => s.armsLength && Date.parse(s.saleDate) - Date.parse(t.saleDate) >= 60 * DAY).sort((a, b) => a.saleDate.localeCompare(b.saleDate))[0];
    rows.push({ p: t.price, sq: t.sqft!, c, all, eng: nearbyPrice(sub, prior, upTo)?.price ?? null, hid: nearbyPrice(sub, prior.map((s) => ({ ...s, buyer: "" })), upTo)?.price ?? null, arv, med, gut, resale: re?.price ?? null });
  }
  console.log(`\n### ${name}: ${rows.length} company purchases, ${testFrom} to ${last}; ${rows.filter((r) => r.resale).length} resold\n| Method | Gets a number | Median error | Lean | Within 20% | 20%+ too high | At or above what was paid | Over 70% of value less medium repairs |\n|---|---|---|---|---|---|---|---|`);
  const sameSet = rows.filter((r) => M["12 mo, 1 mi, as-is priced"](r) !== null && r.arv !== null);
  for (const [n, f] of Object.entries(M)) {
    const g = rows.map((r) => ({ r, v: f(r) })).filter((x): x is { r: Row; v: number } => x.v !== null);
    if (!g.length) { console.log(`| ${n} | 0 |`); continue; }
    const e = g.map((x) => x.v / x.r.p - 1), sh = (xs: boolean[]) => pct(xs.filter(Boolean).length / xs.length);
    const a = g.filter((x) => x.r.med !== null);
    const same = sameSet.map((r) => ({ r, v: f(r) })).filter((x) => x.v !== null);
    console.log(`| ${n} | ${pct(g.length / rows.length)} | ${pct(q(e.map(Math.abs)))} (shared houses ${same.length}: ${pct(q(same.map((x) => Math.abs(x.v! / x.r.p - 1))))}) | ${pct(q(e))} | ${sh(e.map((x) => Math.abs(x) <= 0.2))} | ${sh(e.map((x) => x > 0.2))} | ${sh(e.map((x) => x >= 0))} | ${sh(a.map((x) => x.v > x.r.med!))} |`);
  }
  const one = M["1 mo, 1 mi, min 3"], yr = M["12 mo, 1 mi, as-is priced"], both = rows.filter((r) => one(r) !== null && yr(r) !== null);
  console.log(`Same ${both.length} houses: one month ${pct(q(both.map((r) => Math.abs(one(r)! / r.p - 1))))}, twelve months ${pct(q(both.map((r) => Math.abs(yr(r)! / r.p - 1))))}`);
  const rs = rows.filter((r) => r.resale && yr(r) !== null);
  if (rs.length) for (const rate of [25, 40, 60]) console.log(`Resold (${rs.length}), paying the nearby price, $${rate}/sq ft repairs, 10% costs: ${pct(rs.filter((r) => r.resale! * 0.9 - yr(r)! - rate * r.sq > 0).length / rs.length)} make money, middle $${Math.round(q(rs.map((r) => r.resale! * 0.9 - yr(r)! - rate * r.sq)))}; at the price really paid ${pct(rs.filter((r) => r.resale! * 0.9 - r.p - rate * r.sq > 0).length / rs.length)}`);
}
