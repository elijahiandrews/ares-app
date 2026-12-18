// Learned correction on top of the comp-based value (Hestia Spec §8, option 5): a small gradient-boosted tree model
// that learns, from real resales, how far the comps' estimate tends to be off for houses like this one, and moves
// the estimate by that much. Trained offline on county sales (packages/rellm/bench/train.ts), stored as JSON,
// run here in plain TypeScript: no model service, no cost per valuation.
import type { RehabTier, Subject, Valuation } from "./types";

export const FEATURES = [
  "logPpsf", "spread", "comps", "meanMiles", "flipShare", "yearBuilt", "logLot", "beds", "baths", "stories", "quality",
  "plan", "logSqft", "trend12", "asIsRatio",
] as const;
export type FeatureName = (typeof FEATURES)[number];

/** One split node: go left when x[f] <= t (or when x[f] is missing and `m` is true). Leaves have `v`. */
export interface TreeNode { f?: number; t?: number; m?: boolean; l?: number; r?: number; v?: number }
export interface ValueModel {
  market: string;
  trainedThrough: string;
  base: number;
  rate: number;
  trees: TreeNode[][];
  /** Largest correction allowed either way (log points); keeps one odd house from swinging far. */
  cap: number;
}

const TIER: Record<RehabTier, number> = { none: 0, light: 1, medium: 2, full: 3 };
const lg = (x: number | null | undefined) => (x && x > 0 ? Math.log(x) : NaN);

/** The model's inputs, from the house and its comp-based valuation. Missing details are NaN. */
export function valueFeatures(subject: Subject, v: Valuation): number[] {
  const comps = v.renovatedComps;
  const miles = comps.map((c) => c.miles).filter((m): m is number => m != null);
  const f = subject.facts ?? {};
  const x: Record<FeatureName, number> = {
    logPpsf: lg(v.highArv / subject.sqft),
    spread: v.spread ?? NaN,
    comps: comps.length,
    meanMiles: miles.length ? miles.reduce((a, b) => a + b, 0) / miles.length : NaN,
    flipShare: v.flipShare ?? NaN,
    yearBuilt: f.yearBuilt ?? subject.yearBuilt ?? NaN,
    logLot: lg(f.lotSqft),
    beds: f.beds ?? subject.beds ?? NaN,
    baths: f.baths ?? subject.baths ?? NaN,
    stories: f.stories ?? NaN,
    quality: f.quality ?? NaN,
    plan: subject.rehab ? TIER[subject.rehab] : NaN,
    logSqft: lg(subject.sqft),
    trend12: v.trend12 ?? NaN,
    asIsRatio: v.asIsMedian ? v.asIsMedian / v.highArv : NaN,
  };
  return FEATURES.map((k) => x[k]);
}

export function predictTree(tree: TreeNode[], x: number[]): number {
  let i = 0;
  for (let guard = 0; guard < 64; guard++) {
    const n = tree[i];
    if (n.v !== undefined) return n.v;
    const val = x[n.f!];
    i = Number.isNaN(val) ? (n.m ? n.l! : n.r!) : val <= n.t! ? n.l! : n.r!;
  }
  return 0;
}

/** log(actual / comp estimate) the model expects for this house, held within ±cap. */
export function predictCorrection(model: ValueModel, x: number[]): number {
  let y = model.base;
  for (const t of model.trees) y += model.rate * predictTree(t, x);
  return Math.max(-model.cap, Math.min(model.cap, y));
}

/** Apply a model to a valuation: both values move by the same factor, rounded to $1,000. */
export function applyModel(model: ValueModel, subject: Subject, v: Valuation, x?: number[]): Valuation {
  const k = Math.exp(predictCorrection(model, x ?? valueFeatures(subject, v)));
  const r = (n: number) => Math.round(n / 1000) * 1000;
  return { ...v, highArv: r(v.highArv * k), lowArv: r(v.lowArv * k), modelFactor: Math.round(k * 1000) / 1000 };
}
