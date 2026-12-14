// `npx tsx bench/train.ts <market>=<file.json> ... [--save]`: trains the learned value correction and grades it
// honestly. For each market: training rows are renovated sales (proven flips, permitted rehabs, business-to-person)
// dated before the split; the grade is on real flips after it. Also a national model (all markets pooled) and a
// transfer test (trained on the other markets only), which is what a brand-new market gets. --save writes the models
// to packages/engine/src/models/.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import type { Sale } from "../../engine/src/types";
import { valueFromSales, provenFlips, rehabTier, VALUE_DEFAULTS } from "../../engine/src/valuation";
import { isBusiness } from "../../engine/src/sources/detroit";
import { applyModel, valueFeatures, type ValueModel } from "../../engine/src/learnedValue";
import { LocalPools, targetsOf } from "./arv";
import { trainGbm } from "./gbm";

const args = process.argv.slice(2);
const save = args.includes("--save");
const markets = args.filter((a) => a.includes("=")).map((a) => {
  const [name, file] = a.split("=");
  const sales = (JSON.parse(readFileSync(file, "utf8")) as Sale[]).sort((x, y) => x.saleDate.localeCompare(y.saleDate));
  return { name, sales, pools: new LocalPools(sales) };
});

type Row = { x: number[]; y: number; date: string; sale: Sale; v: ReturnType<typeof valueFromSales>; flipTarget: boolean };

/** Value each candidate the way production would have that day, with its features and the true answer. */
function rows(m: (typeof markets)[number]): Row[] {
  const flips = provenFlips(m.sales, VALUE_DEFAULTS.flipRatio, VALUE_DEFAULTS.flipMinGain, VALUE_DEFAULTS.flipMinGainPerSqft);
  const graded = new Set(targetsOf(m.sales, "flips"));
  const first = m.sales[0]?.saleDate ?? "";
  const from = new Date(Date.parse(first) + 365 * 86_400_000).toISOString().slice(0, 10); // a year of history at least
  const out: Row[] = [];
  for (const t of m.sales) {
    if (t.saleDate < from || !t.armsLength || !t.sqft || t.price < 20000) continue;
    // real rehabs only: business-to-person sales include unrenovated shells, which taught the model to mark everything down
    const renovated = flips.has(t) || rehabTier(t) === "medium" || rehabTier(t) === "full";
    if (!renovated) continue;
    const subject = { address: t.address, zip: t.zip, sqft: t.sqft, lat: t.lat, lng: t.lng, yearBuilt: t.facts?.yearBuilt ?? undefined, facts: t.facts };
    try {
      const v = valueFromSales(subject, m.pools.prior(t), { before: t.saleDate, index: m.pools.index(t) });
      out.push({ x: valueFeatures(subject, v), y: Math.log(t.price / v.highArv), date: t.saleDate, sale: t, v, flipTarget: graded.has(t) });
    } catch {
      // no comps: nothing to correct
    }
  }
  return out;
}

const med = (xs: number[]) => { const s = [...xs].sort((a, b) => a - b); return s.length ? s[Math.floor(s.length / 2)] : NaN; };
const pct = (x: number) => `${(x * 100).toFixed(1)}%`.padStart(6);
function grade(test: Row[], model: ValueModel | null) {
  const errs: number[] = [], over: boolean[] = [];
  for (const r of test) {
    const v = model ? applyModel(model, { address: "", zip: "", sqft: r.sale.sqft! }, r.v, r.x) : r.v;
    errs.push(Math.abs(v.highArv - r.sale.price) / r.sale.price);
    over.push(v.lowArv > r.sale.price * 1.15);
  }
  return `err${pct(med(errs))} w10${pct(errs.filter((e) => e <= 0.1).length / errs.length)} w20${pct(errs.filter((e) => e <= 0.2).length / errs.length)} lowOver15${pct(over.filter(Boolean).length / over.length)} (n=${test.length})`;
}
const GBM = JSON.parse(process.env.GBM ?? "{}");
const CAP = Number(process.env.CAP ?? 0.25);
const fit = (train: Row[], market: string, through: string): ValueModel => {
  const g = trainGbm(train.map((r) => r.x), train.map((r) => r.y), GBM);
  return { market, trainedThrough: through, base: g.base, rate: GBM.rate ?? 0.05, trees: g.trees, cap: CAP };
};

const all = markets.map((m) => {
  const r = rows(m);
  const flipDates = r.filter((x) => x.flipTarget).map((x) => x.date).sort();
  const split = flipDates[Math.floor(flipDates.length / 2)] ?? "9999";
  console.log(`${m.name}: ${r.length} renovated sales valued (${r.filter((x) => x.flipTarget).length} graded flips); split ${split}`);
  return { ...m, rows: r, split, train: r.filter((x) => x.date < split), test: r.filter((x) => x.flipTarget && x.date >= split) };
});

const national = fit(all.flatMap((m) => m.train), "national", all.map((m) => m.split).sort()[0]);
for (const m of all) {
  const own = fit(m.train, m.name, m.split);
  const others = all.filter((o) => o !== m).flatMap((o) => o.train);
  const transfer = others.length ? fit(others, `not-${m.name}`, m.split) : null;
  console.log(`\n${m.name}: trained on ${m.train.length} sales before ${m.split}; graded on flips after it`);
  console.log(`  rules only              ${grade(m.test, null)}`);
  console.log(`  + own-market model      ${grade(m.test, own)}`);
  console.log(`  + national model        ${grade(m.test, national)}`);
  if (transfer) console.log(`  + other markets only    ${grade(m.test, transfer)}   <- a market the model never saw`);
}

if (save) {
  // the saved models train on everything up to the newest sale (the split was only for grading)
  const dir = new URL("../../engine/src/models/", import.meta.url);
  mkdirSync(dir, { recursive: true });
  const through = (m: (typeof all)[number]) => m.sales[m.sales.length - 1].saleDate;
  for (const m of all) writeFileSync(new URL(`${m.name}.json`, dir), JSON.stringify(fit(m.rows, m.name, through(m))));
  writeFileSync(new URL("national.json", dir), JSON.stringify(fit(all.flatMap((m) => m.rows), "national", all.map(through).sort().pop()!)));
  console.log("\nsaved models to packages/engine/src/models/");
}
