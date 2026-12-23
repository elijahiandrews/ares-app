// RE-Bench, sell backtest ("distress read", Hestia Spec §4): does Scout's lead score pick the houses that sell?
//
// A county's own past records are the test. Take every house as its tax-bill record stood in one year, score it,
// then count which ones show a recorded sale in the following calendar year. Nothing from after the snapshot is
// used to score (no look-ahead). Two things are graded on the same held-out year:
//   1. today's rule: Scout's fixed points per signal (`SIGNAL_POINTS`) and its "lead" cut-off;
//   2. a learned score: the engine's `sellLikelihood` model, fitted on the year before and never shown the test year.
// The learned score earns a place only if it ranks the held-out year better than the points (`verdict`).
//
// Inputs here are counts per kind of record (a `SellCell`), not houses: no address, owner or parcel number ever
// reaches this file or the report. `bench/sell-snapshot.ts` builds the counts from the county in GitHub Actions.
import { scoreSignals, type Signal } from "../../engine/src/sources/detroitLeads";
import { LEAD_MIN_SCORE } from "../../engine/src/marketLeads";
import {
  SELL_FEATURES, SELL_FEATURE_WORDS, sellChanceWith, sellFeatures, type HomeKind, type SellFacts, type SellFeature, type SellModel,
} from "../../engine/src/sellLikelihood";

/** Houses that share one kind of record, and how many of them sold the next year. */
export interface SellCell {
  kind: HomeKind;
  /** Tax bill mailed out of state. */
  oos: 0 | 1;
  /** Tax bill mailed in state, not to the house. */
  abs: 0 | 1;
  /** Name on the tax bill is a company or trust. */
  biz: 0 | 1;
  /** Houses at the same mailing address: 0 = just this one, 1 = 2 to 9, 2 = 10 or more. */
  homes: 0 | 1 | 2;
  /** Whole years since the last recorded sale on the snapshot day; -1 = none in the county's sale records. */
  tenure: number;
  n: number;
  /** Sold in the label year (any recorded sale of $10,000+ that the county doesn't flag as a non-sale deed). */
  sold: number;
  /** Of those, sold to a company or trust: the purchases investors make. */
  soldBiz: number;
}

/** How far the snapshot can be trusted to be older than the sales it is graded on. */
export interface LeakCheck {
  /** Houses sold in the label year whose sale names both parties and whose snapshot names the taxpayer. */
  checked: number;
  /** Snapshot taxpayer shares a name with the seller: the record is from before the sale, as it should be. */
  seller: number;
  /** Snapshot taxpayer shares a name with the buyer and not the seller: the record was rewritten after the sale. */
  buyerOnly: number;
}

export interface SellFold {
  labelYear: number;
  snapshotYear: number;
  cells: SellCell[];
  leak?: LeakCheck;
}

export interface SellSnapshot {
  market: string;
  source: string;
  fetchedAt: string;
  /** First year of the county's sale records (a house with no sale since then is "held at least that long"). */
  salesSince: number;
  folds: SellFold[];
  notes?: string[];
}

export type Label = "sold" | "soldBiz";
const HOMES = [1, 5, 10] as const;

/** The engine's facts for a cell (the middle of each bucket stands in for the count of houses at the address). */
export function cellFacts(c: SellCell): SellFacts {
  return {
    outOfState: c.oos === 1,
    absentee: c.abs === 1 && c.oos === 0,
    ownerIsBusiness: c.biz === 1,
    homesAtMailing: HOMES[c.homes],
    yearsHeld: c.tenure < 0 ? null : c.tenure,
    noSaleOnFile: c.tenure < 0,
    kind: c.kind,
  };
}

/**
 * Scout's points today for a named owner: out of state 3, else another mailing address 2; held 15+ years 2.
 * A house with no sale in the county's records counts as long held (the records go back further than 15 years).
 * Blight, vacancy and land bank are city files Cook doesn't publish, so they score nothing here.
 */
export function pointsSignals(c: SellCell): Signal[] {
  const out: Signal[] = [];
  if (c.oos) out.push("out_of_state");
  else if (c.abs) out.push("absentee");
  if (c.tenure < 0 || c.tenure >= 15) out.push("long_held");
  return out;
}
export const pointsScore = (c: SellCell) => scoreSignals(pointsSignals(c));
/** Scout's cut-off where the county shows sale dates: two signals. */
export const isLead = (c: SellCell) => pointsScore(c) >= LEAD_MIN_SCORE.withSaleDates;

const total = (cells: SellCell[], f: (c: SellCell) => number) => cells.reduce((a, c) => a + f(c), 0);

export interface Ranking {
  houses: number;
  sold: number;
  /** Share of all houses that sold. */
  base: number;
  /** Chance a sold house is scored above an unsold one (0.5 = no better than a coin). */
  auc: number;
  /** Sold rate in the top 5 / 10 / 20% by score, as a multiple of the base rate. */
  lift5: number;
  lift10: number;
  lift20: number;
}

/** How well a score orders houses by who sold. Ties are split evenly, so a coarse score isn't flattered. */
export function rank(cells: SellCell[], score: (c: SellCell) => number, label: Label = "sold"): Ranking {
  const groups = new Map<number, { n: number; pos: number }>();
  for (const c of cells) {
    const s = score(c);
    const g = groups.get(s) ?? { n: 0, pos: 0 };
    g.n += c.n;
    g.pos += c[label];
    groups.set(s, g);
  }
  const sorted = [...groups.entries()].sort((a, b) => a[0] - b[0]).map(([, g]) => g);
  const N = sorted.reduce((a, g) => a + g.n, 0), P = sorted.reduce((a, g) => a + g.pos, 0);
  let below = 0, wins = 0;
  for (const g of sorted) {
    const neg = g.n - g.pos;
    wins += g.pos * (below + neg / 2);
    below += neg;
  }
  const base = N ? P / N : 0;
  const liftAt = (share: number) => {
    const want = N * share;
    let got = 0, pos = 0;
    for (let i = sorted.length - 1; i >= 0 && got < want; i--) {
      const take = Math.min(sorted[i].n, want - got);
      pos += sorted[i].pos * (take / sorted[i].n);
      got += take;
    }
    return got && base ? pos / got / base : 0;
  };
  return { houses: N, sold: P, base, auc: P && N - P ? wins / (P * (N - P)) : 0.5, lift5: liftAt(0.05), lift10: liftAt(0.1), lift20: liftAt(0.2) };
}

export interface Band { name: string; houses: number; share: number; sold: number; rate: number; lift: number; ofAllSales: number }

/** Sold rates for groups of houses, each beside the base rate. */
export function bands(cells: SellCell[], key: (c: SellCell) => string | null, order: string[], label: Label = "sold"): Band[] {
  const N = total(cells, (c) => c.n), P = total(cells, (c) => c[label]);
  const base = N ? P / N : 0;
  return order.flatMap((name) => {
    const part = cells.filter((c) => key(c) === name);
    const n = total(part, (c) => c.n), sold = total(part, (c) => c[label]);
    if (!n) return [];
    const rate = sold / n;
    return [{ name, houses: n, share: n / N, sold, rate, lift: base ? rate / base : 0, ofAllSales: P ? sold / P : 0 }];
  });
}

export const TENURE_BANDS = ["under 2", "2 to 5", "5 to 10", "10 to 15", "15 to 25", "25 or more"];
export function tenureBand(c: SellCell): string {
  const y = c.tenure;
  if (y < 0 || y >= 25) return "25 or more";
  if (y < 2) return "under 2";
  if (y < 5) return "2 to 5";
  if (y < 10) return "5 to 10";
  if (y < 15) return "10 to 15";
  return "15 to 25";
}

/** Solve A x = b by elimination with pivoting (A is small: one row per model weight). */
function solve(A: number[][], b: number[]): number[] {
  const n = b.length, M = A.map((r, i) => [...r, b[i]]);
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
    [M[c], M[p]] = [M[p], M[c]];
    const d = M[c][c] || 1e-12;
    for (let r = 0; r < n; r++) {
      if (r === c) continue;
      const k = M[r][c] / d;
      if (k) for (let j = c; j <= n; j++) M[r][j] -= k * M[c][j];
    }
  }
  return M.map((r, i) => r[n] / (r[i] || 1e-12));
}

/**
 * Fit the engine's model on one year of counts: logistic regression, one weight per fact, by Newton's method.
 * `ridge` pulls weights toward 0 so a fact seen on few houses can't take a wild weight; the intercept is free.
 */
export function fitSellModel(cells: SellCell[], meta: { market: string; source: string; labelYear: number }, label: Label = "sold", ridge = 5): SellModel {
  const X = cells.map((c) => [1, ...sellFeatures(cellFacts(c))]);
  const k = SELL_FEATURES.length + 1;
  const N = total(cells, (c) => c.n), P = total(cells, (c) => c[label]);
  const w = new Array<number>(k).fill(0);
  w[0] = Math.log(Math.max(P, 0.5) / Math.max(N - P, 0.5));
  for (let iter = 0; iter < 40; iter++) {
    const g = new Array<number>(k).fill(0);
    const H = Array.from({ length: k }, () => new Array<number>(k).fill(0));
    cells.forEach((c, i) => {
      const x = X[i];
      let z = 0;
      for (let j = 0; j < k; j++) z += w[j] * x[j];
      const p = 1 / (1 + Math.exp(-z));
      const r = c[label] - c.n * p, v = c.n * p * (1 - p);
      for (let a = 0; a < k; a++) {
        if (!x[a]) continue;
        g[a] += r * x[a];
        for (let b = 0; b < k; b++) if (x[b]) H[a][b] += v * x[a] * x[b];
      }
    });
    for (let a = 1; a < k; a++) { g[a] -= ridge * w[a]; H[a][a] += ridge; }
    const step = solve(H, g);
    let moved = 0;
    for (let j = 0; j < k; j++) { w[j] += step[j]; moved = Math.max(moved, Math.abs(step[j])); }
    if (moved < 1e-9) break;
  }
  const round = (v: number) => Math.round(v * 1000) / 1000;
  return {
    market: meta.market,
    source: meta.source,
    trainedOnYear: meta.labelYear,
    houses: N,
    baseRate: N ? P / N : 0,
    intercept: round(w[0]),
    weights: Object.fromEntries(SELL_FEATURES.map((f, i) => [f, round(w[i + 1])])) as Record<SellFeature, number>,
  };
}

/** Predicted against actual sold rate in the model's top tenth and bottom half: is the number itself honest? */
export function calibration(cells: SellCell[], model: SellModel, label: Label = "sold") {
  const scored = cells.map((c) => ({ c, p: sellChanceWith(model, cellFacts(c)) })).sort((a, b) => b.p - a.p);
  const N = total(cells, (c) => c.n);
  const slice = (from: number, to: number) => {
    let seen = 0, n = 0, pred = 0, pos = 0;
    for (const { c, p } of scored) {
      const lo = Math.max(seen, from * N), hi = Math.min(seen + c.n, to * N);
      if (hi > lo) { const part = (hi - lo) / c.n; n += hi - lo; pred += p * (hi - lo); pos += c[label] * part; }
      seen += c.n;
    }
    return { predicted: n ? pred / n : 0, actual: n ? pos / n : 0 };
  };
  return { top10: slice(0, 0.1), bottom50: slice(0.5, 1) };
}

/** Largest share of rewritten records the backtest tolerates before it calls a fold untrusted. */
export const LEAK_LIMIT = 0.05;
export const leakShare = (l?: LeakCheck) => (l && l.checked ? l.buyerOnly / l.checked : null);

export interface SellVerdict { ships: boolean; reason: string }

/**
 * Does the learned score earn its place? Only on a trusted fold, and only if it beats the points on both the whole
 * ordering (AUC by at least 0.01) and the top tenth (lift), on a year it never saw.
 */
export function verdict(points: Ranking, model: Ranking, leak?: LeakCheck): SellVerdict {
  const share = leakShare(leak);
  if (share == null) return { ships: false, reason: "The snapshot's age couldn't be checked against the sales, so no model ships from this run." };
  if (share > LEAK_LIMIT) return { ships: false, reason: `${pct(share)} of sold houses already show the buyer in the snapshot, over the ${pct(LEAK_LIMIT)} limit: the snapshot was partly rewritten after the sales, so no model ships from this run.` };
  if (model.auc - points.auc < 0.01) return { ships: false, reason: `The learned score orders held-out houses no better than the points (AUC ${model.auc.toFixed(3)} vs ${points.auc.toFixed(3)}). It stays off.` };
  if (model.lift10 <= points.lift10) return { ships: false, reason: `The learned score's top tenth sold at ${model.lift10.toFixed(2)}x the base rate, not above the points' ${points.lift10.toFixed(2)}x. It stays off.` };
  return { ships: true, reason: `On a year it never saw, the learned score beat the points on the whole ordering (AUC ${model.auc.toFixed(3)} vs ${points.auc.toFixed(3)}) and in its top tenth (${model.lift10.toFixed(2)}x vs ${points.lift10.toFixed(2)}x the base rate).` };
}

export interface FoldGrade {
  labelYear: number;
  snapshotYear: number;
  leak?: LeakCheck;
  points: Ranking;
  pointsBiz: Ranking;
  byPoints: Band[];
  leads: Band[];
  leadsBiz: Band[];
  byTenure: Band[];
  bySignal: Band[];
}

export function gradeFold(f: SellFold): FoldGrade {
  const lead = (c: SellCell) => (isLead(c) ? "Scout lead (4+ points)" : "not a lead");
  const sig: [string, (c: SellCell) => boolean][] = [
    ["tax bill out of state", (c) => c.oos === 1],
    ["tax bill at another address, in state", (c) => c.abs === 1 && c.oos === 0],
    ["tax bill at the house", (c) => c.abs === 0 && c.oos === 0],
    ["owned by a company or trust", (c) => c.biz === 1],
    ["mailing address shared by 2 to 9 houses", (c) => c.homes === 1],
    ["mailing address shared by 10 or more", (c) => c.homes === 2],
  ];
  const N = total(f.cells, (c) => c.n), P = total(f.cells, (c) => c.sold);
  const base = N ? P / N : 0;
  return {
    labelYear: f.labelYear,
    snapshotYear: f.snapshotYear,
    leak: f.leak,
    points: rank(f.cells, pointsScore),
    pointsBiz: rank(f.cells, pointsScore, "soldBiz"),
    byPoints: bands(f.cells, (c) => `${pointsScore(c)} points`, ["0 points", "2 points", "3 points", "4 points", "5 points"]),
    leads: bands(f.cells, lead, ["Scout lead (4+ points)", "not a lead"]),
    leadsBiz: bands(f.cells, lead, ["Scout lead (4+ points)", "not a lead"], "soldBiz"),
    byTenure: bands(f.cells, tenureBand, TENURE_BANDS),
    bySignal: sig.flatMap(([name, test]) => {
      const part = f.cells.filter(test);
      const n = total(part, (c) => c.n), sold = total(part, (c) => c.sold);
      return n ? [{ name, houses: n, share: n / N, sold, rate: sold / n, lift: base ? sold / n / base : 0, ofAllSales: P ? sold / P : 0 }] : [];
    }),
  };
}

export interface SellReport {
  market: string;
  source: string;
  fetchedAt: string;
  salesSince: number;
  /** The held-out year, graded. */
  test: FoldGrade;
  /** The year the model was fitted on, graded with the points (for a year-to-year check). */
  train?: FoldGrade;
  model?: SellModel;
  modelRank?: Ranking;
  modelRankBiz?: Ranking;
  modelCalibration?: ReturnType<typeof calibration>;
  verdict?: SellVerdict;
  /** Other folds in the file (an older snapshot for the same sales), graded with the points only. */
  others: FoldGrade[];
  notes: string[];
}

const trusted = (f: SellFold) => { const s = leakShare(f.leak); return s != null && s <= LEAK_LIMIT; };

/**
 * Grade a snapshot. The folds are grouped by how old the record is when the label year starts (one year, two
 * years...). The freshest age whose records all pass the age check is used: fit on its earliest label year, test on
 * its latest. A county that keeps editing a tax year's file after the year ends fails the check at one year and
 * passes at two, and the report says which was used and why.
 */
export function runSell(s: SellSnapshot): SellReport {
  const lagOf = (f: SellFold) => f.labelYear - f.snapshotYear;
  const lags = [...new Set(s.folds.map(lagOf))].sort((a, b) => a - b);
  const lag = lags.find((l) => s.folds.filter((f) => lagOf(f) === l).every(trusted)) ?? lags[0];
  const picked = s.folds.filter((f) => lagOf(f) === lag).sort((a, b) => a.labelYear - b.labelYear);
  const all = [...s.folds].sort((a, b) => a.labelYear - b.labelYear || b.snapshotYear - a.snapshotYear);
  const testFold = picked[picked.length - 1];
  if (!testFold) throw new Error("sell backtest: the snapshot has no folds");
  const trainFold = picked.length > 1 ? picked[0] : undefined;
  const setAside = s.folds.filter((f) => lagOf(f) < lag && !trusted(f));
  const why = setAside.length
    ? [`Records ${lag === 2 ? "two years" : `${lag} years`} older than the sales are used. The fresher ones (${setAside.map((f) => `${f.snapshotYear} for ${f.labelYear} sales`).join(", ")}) were set aside by the age check: the county had already written the buyer onto ${setAside.map((f) => pct(leakShare(f.leak) ?? 0)).join(" and ")} of the houses that sold. Their rows below are shown only to make that visible.`]
    : [];
  const report: SellReport = {
    market: s.market, source: s.source, fetchedAt: s.fetchedAt, salesSince: s.salesSince,
    test: gradeFold(testFold),
    train: trainFold ? gradeFold(trainFold) : undefined,
    others: all.filter((f) => f !== testFold && f !== trainFold).map(gradeFold),
    notes: [...why, ...(s.notes ?? [])],
  };
  if (trainFold) {
    const model = fitSellModel(trainFold.cells, { market: s.market, source: s.source, labelYear: trainFold.labelYear });
    const score = (c: SellCell) => sellChanceWith(model, cellFacts(c));
    report.model = model;
    report.modelRank = rank(testFold.cells, score);
    report.modelRankBiz = rank(testFold.cells, score, "soldBiz");
    report.modelCalibration = calibration(testFold.cells, model);
    report.verdict = verdict(report.test.points, report.modelRank, testFold.leak);
  }
  return report;
}

const pct = (v: number, d = 1) => `${(v * 100).toFixed(d)}%`;
const num = (v: number) => Math.round(v).toLocaleString("en-US");
const x = (v: number) => `${v.toFixed(2)}x`;

function bandTable(title: string, rows: Band[], first = "Group"): string {
  if (!rows.length) return "";
  return [
    `**${title}**`, "",
    `| ${first} | Houses | Share of houses | Sold next year | vs all houses | Share of all sales |`,
    "| --- | ---: | ---: | ---: | ---: | ---: |",
    ...rows.map((r) => `| ${r.name} | ${num(r.houses)} | ${pct(r.share)} | ${pct(r.rate, 2)} | ${x(r.lift)} | ${pct(r.ofAllSales)} |`),
    "",
  ].join("\n");
}

function leakLine(l?: LeakCheck): string {
  const share = leakShare(l);
  if (share == null || !l) return "Snapshot age: not checked (no named sales to compare).";
  return `Snapshot age check: of ${num(l.checked)} sold houses with names on both records, the snapshot's taxpayer matches the seller on ${pct(l.seller / l.checked)} and the buyer only on ${pct(share)} (limit ${pct(LEAK_LIMIT)}). A buyer-only match means that record was rewritten after the sale.`;
}

export function sellMarkdown(r: SellReport): string {
  const t = r.test;
  const out: string[] = [
    `## RE-Bench: sell backtest, ${r.market}`, "",
    `Does Scout's lead score pick the houses that sell? Every house is scored from its ${t.snapshotYear} tax-bill record, then checked against recorded sales in ${t.labelYear}. Source: ${r.source}; read ${r.fetchedAt.slice(0, 10)}; sale records since ${r.salesSince}.`, "",
    `- Houses: **${num(t.points.houses)}**; sold in ${t.labelYear}: **${num(t.points.sold)}** (${pct(t.points.base, 2)} of all houses).`,
    `- ${leakLine(t.leak)}`, "",
    "| Score, graded on the held-out year | AUC | Top 5% | Top 10% | Top 20% |",
    "| --- | ---: | ---: | ---: | ---: |",
    `| Scout's points today, any sale | ${t.points.auc.toFixed(3)} | ${x(t.points.lift5)} | ${x(t.points.lift10)} | ${x(t.points.lift20)} |`,
  ];
  if (r.modelRank) out.push(`| Learned score (fitted on ${r.model!.trainedOnYear} sales), any sale | ${r.modelRank.auc.toFixed(3)} | ${x(r.modelRank.lift5)} | ${x(r.modelRank.lift10)} | ${x(r.modelRank.lift20)} |`);
  out.push(`| Scout's points today, sales to a company | ${t.pointsBiz.auc.toFixed(3)} | ${x(t.pointsBiz.lift5)} | ${x(t.pointsBiz.lift10)} | ${x(t.pointsBiz.lift20)} |`);
  if (r.modelRankBiz) out.push(`| Learned score, sales to a company | ${r.modelRankBiz.auc.toFixed(3)} | ${x(r.modelRankBiz.lift5)} | ${x(r.modelRankBiz.lift10)} | ${x(r.modelRankBiz.lift20)} |`);
  out.push(
    "",
    "AUC is the chance a house that sold was scored above one that didn't (0.500 is a coin flip). Top 5% is how often the highest-scored 5% of houses sold, as a multiple of all houses; ties are split evenly.", "",
  );
  if (r.verdict) out.push(`**Verdict: ${r.verdict.ships ? "the learned score earns a place" : "the learned score stays off"}.** ${r.verdict.reason}`, "");
  out.push(
    bandTable("Scout's leads against everything else", t.leads),
    bandTable("The same, counting only sales to a company or trust", t.leadsBiz),
    bandTable("By Scout's points", t.byPoints, "Points"),
    bandTable("By signal (a house can be in more than one row)", t.bySignal, "Signal"),
    bandTable("By years since the last recorded sale", t.byTenure, "Years held"),
  );
  if (r.model) {
    const m = r.model;
    const rows = SELL_FEATURES.map((f) => ({ f, w: m.weights[f] })).sort((a, b) => b.w - a.w);
    out.push(
      `**The learned score's weights** (fitted on ${num(m.houses)} houses, sales in ${m.trainedOnYear}; base rate ${pct(m.baseRate, 2)}). Each is measured against a house whose tax bill goes to the house, held 10 to 15 years. Times the odds = e^weight.`, "",
      "| Fact on the record | Weight | Times the odds of a sale |", "| --- | ---: | ---: |",
      ...rows.map((r2) => `| ${SELL_FEATURE_WORDS[r2.f]} | ${r2.w.toFixed(3)} | ${Math.exp(r2.w).toFixed(2)}x |`), "",
    );
    if (r.modelCalibration) {
      const c = r.modelCalibration;
      out.push(`Is the number itself honest? In the held-out year the model's top tenth was predicted to sell ${pct(c.top10.predicted, 2)} of the time and did ${pct(c.top10.actual, 2)}; its bottom half was predicted ${pct(c.bottom50.predicted, 2)} and did ${pct(c.bottom50.actual, 2)}.`, "");
    }
    out.push("<details><summary>Model as JSON (goes into engine SELL_MODELS only on Elijah's merge)</summary>", "", "```json", JSON.stringify(m, null, 2), "```", "", "</details>", "");
  }
  for (const o of [r.train, ...r.others]) {
    if (!o) continue;
    const ok = leakShare(o.leak) != null && (leakShare(o.leak) ?? 1) <= LEAK_LIMIT;
    out.push(`**Also graded${ok ? "" : ", not trusted"}: ${o.snapshotYear} records against ${o.labelYear} sales** (points only). ${num(o.points.houses)} houses, ${pct(o.points.base, 2)} sold; AUC ${o.points.auc.toFixed(3)}, top 10% ${x(o.points.lift10)}; Scout's leads sold at ${x(o.leads[0]?.lift ?? 0)} the base rate, and to companies at ${x(o.leadsBiz[0]?.lift ?? 0)}. ${leakLine(o.leak)}`, "");
  }
  out.push(
    "**What this does and doesn't say.** A recorded sale is the outcome, whoever bought and however it sold; it isn't a count of owners who would take an investor's offer. Only what the county's tax-bill and sale records show is scored: no blight, vacancy or tax-delinquency files, and nothing about who lives in a house or what neighborhood it is in. One county; other markets need their own row before any score from here is used there.",
    ...r.notes.map((n) => `- ${n}`), "",
  );
  return out.join("\n").replace(/\n{3,}/g, "\n\n").trim() + "\n";
}
