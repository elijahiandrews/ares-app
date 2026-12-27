// RE-Bench, what investors pay: `npm run bench:investor -w @ares/rellm -- detroit=<file> cook=<file>...`
// (files from bench/snapshot.ts). Every house a company bought in the newest months is priced only from sales
// recorded 30+ days before it, never its own, and compared with what the company paid. The flat discount and
// nothing else is fitted, on the five months before the graded ones.
import { readFileSync } from "node:fs";
import { investorPrice, INVESTOR_PRICE } from "../../engine/src/investorPrice";
import { milesFrom } from "../../engine/src/buyers";
import { isBusiness, pricePerSqft, valueFromSales } from "../../engine/src/valuation";
import type { Sale, Subject } from "../../engine/src/types";
import { LocalPools } from "./arv";

const DAY = 86_400_000;
const iso = (t: number) => new Date(t).toISOString().slice(0, 10);
const med = (xs: number[]) => { const s = [...xs].sort((a, b) => a - b), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const pct = (x: number) => `${(100 * x).toFixed(1)}%`;

/** The same sum over every buyer's purchases: what leaving the filter out gives. */
function anyBuyer(sub: Subject, prior: Sale[], before: string): number | null {
  const from = iso(Date.parse(before) - 365 * DAY);
  const c = prior.filter((s) => s.armsLength && s.price >= INVESTOR_PRICE.floor && pricePerSqft(s) !== null && s.saleDate >= from && s.saleDate < before)
    .map((s) => ({ s, m: milesFrom(sub, s) })).filter((x) => x.m !== null && x.m <= INVESTOR_PRICE.maxMiles).sort((a, b) => a.m! - b.m!).slice(0, INVESTOR_PRICE.k);
  return c.length < INVESTOR_PRICE.min ? null : med(c.map((x) => pricePerSqft(x.s)!)) * sub.sqft;
}

console.log("| Market | Graded | Months | Any buyer | Flat discount | App today (as-is) | **Company purchases** | Lean | Within 20% any / company | Real price in the shown range | No number |");
console.log("| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |");
for (const arg of process.argv.slice(2)) {
  const [name, file] = arg.split("=");
  const sales = (JSON.parse(readFileSync(file, "utf8")) as Sale[]).filter((s) => s.saleDate > "2000");
  const last = sales.reduce((d, s) => (s.saleDate > d ? s.saleDate : d), "");
  const testFrom = iso(Date.parse(last) - 240 * DAY), fitFrom = iso(Date.parse(testFrom) - 150 * DAY);
  const deeds = new Map<string, number>();
  for (const s of sales) deeds.set(`${s.saleDate}|${s.price}`, (deeds.get(`${s.saleDate}|${s.price}`) ?? 0) + 1);
  const targets = sales.filter((s) => s.saleDate >= fitFrom && s.armsLength && isBusiness(s.buyer) && s.price >= INVESTOR_PRICE.floor && s.sqft && s.sqft >= 500 && s.sqft <= 5000 && s.lat != null && deeds.get(`${s.saleDate}|${s.price}`) === 1);
  const pools = new LocalPools(sales);
  const fit: number[] = [];
  const got: { p: number; any: number; asIs: number | null; inv: number; inRange: boolean }[] = [];
  let none = 0;
  for (const t of targets) {
    const before = iso(Date.parse(t.saleDate) - 30 * DAY);
    const sub: Subject = { address: t.address, zip: t.zip, sqft: t.sqft!, lat: t.lat, lng: t.lng, facts: t.facts };
    const prior = pools.prior(t);
    const any = anyBuyer(sub, prior, before);
    if (any === null) continue;
    if (t.saleDate < testFrom) { fit.push(t.price / any); continue; }
    const v = investorPrice(sub, prior, before);
    if (!v) { none++; continue; }
    let asIs: number | null = null;
    try { asIs = valueFromSales(sub, prior, { before, index: null }).asIsMedian; } catch { /* no renovated sales */ }
    got.push({ p: t.price, any, asIs, inv: v.price, inRange: t.price >= v.low && t.price <= v.high });
  }
  const err = (f: (g: (typeof got)[number]) => number) => pct(med(got.map((g) => Math.abs(f(g) / g.p - 1))));
  const near = (f: (g: (typeof got)[number]) => number) => pct(got.filter((g) => Math.abs(f(g) / g.p - 1) <= 0.2).length / got.length);
  if (!got.length) { console.log(`| ${name} | 0 | no company buyers in the file |`); continue; }
  const k = med(fit), withAsIs = got.filter((g) => g.asIs !== null);
  console.log(`| ${name} | ${got.length} | ${testFrom} to ${last} | ${err((g) => g.any)} | ${err((g) => g.any * k)} | ${pct(med(withAsIs.map((g) => Math.abs(g.asIs! / g.p - 1))))} (${withAsIs.length}) | **${err((g) => g.inv)}** | ${pct(med(got.map((g) => g.inv / g.p - 1)))} | ${near((g) => g.any)} / ${near((g) => g.inv)} | ${pct(got.filter((g) => g.inRange).length / got.length)} | ${none} |`);
}
