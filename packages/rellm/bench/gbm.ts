// Small gradient-boosted regression trees (squared loss on clipped residuals, histogram splits, missing values
// routed to whichever side fits better). Enough for a few thousand to a few hundred thousand rows; output is the
// engine's `ValueModel` tree format.
import type { TreeNode } from "../../engine/src/learnedValue";

export interface GbmOptions { trees: number; depth: number; rate: number; minLeaf: number; bins: number; clip: number; lambda: number }
export const GBM_DEFAULTS: GbmOptions = { trees: 150, depth: 3, rate: 0.05, minLeaf: 40, bins: 32, clip: 0.6, lambda: 20 };

export function trainGbm(X: number[][], y: number[], opts: Partial<GbmOptions> = {}): { base: number; trees: TreeNode[][] } {
  const o = { ...GBM_DEFAULTS, ...opts };
  const n = y.length, F = X[0]?.length ?? 0;
  const sorted = [...y].sort((a, b) => a - b);
  const base = sorted[Math.floor(n / 2)] ?? 0; // median start: robust to a few wild resales
  // quantile bin edges per feature; bin -1 = missing
  const edges: number[][] = [];
  const bin: Int16Array[] = [];
  for (let f = 0; f < F; f++) {
    const vals = X.map((r) => r[f]).filter((v) => !Number.isNaN(v)).sort((a, b) => a - b);
    const e: number[] = [];
    for (let k = 1; k < o.bins; k++) {
      const v = vals[Math.floor((k / o.bins) * vals.length)];
      if (v !== undefined && (e.length === 0 || v > e[e.length - 1])) e.push(v);
    }
    edges.push(e);
    const b = new Int16Array(n);
    for (let i = 0; i < n; i++) {
      const v = X[i][f];
      if (Number.isNaN(v)) { b[i] = -1; continue; }
      let lo = 0, hi = e.length;
      while (lo < hi) { const mid = (lo + hi) >> 1; if (v <= e[mid]) hi = mid; else lo = mid + 1; }
      b[i] = lo;
    }
    bin.push(b);
  }
  const pred = new Float64Array(n).fill(base);
  const trees: TreeNode[][] = [];
  for (let t = 0; t < o.trees; t++) {
    const r = new Float64Array(n);
    for (let i = 0; i < n; i++) r[i] = Math.max(-o.clip, Math.min(o.clip, y[i] - pred[i]));
    const nodes: TreeNode[] = [];
    const grow = (idx: number[], depth: number): number => {
      const id = nodes.length;
      nodes.push({});
      let sum = 0;
      for (const i of idx) sum += r[i];
      const leaf = sum / (idx.length + o.lambda);
      if (depth >= o.depth || idx.length < 2 * o.minLeaf) { nodes[id] = { v: leaf }; return id; }
      let best = { gain: 0, f: -1, k: -1, miss: false };
      const parent = (sum * sum) / (idx.length + o.lambda);
      for (let f = 0; f < F; f++) {
        const nb = edges[f].length + 1;
        const gs = new Float64Array(nb), cs = new Int32Array(nb);
        let gm = 0, cm = 0;
        for (const i of idx) {
          const b = bin[f][i];
          if (b < 0) { gm += r[i]; cm++; } else { gs[b] += r[i]; cs[b]++; }
        }
        let gl = 0, cl = 0;
        for (let k = 0; k < nb - 1; k++) {
          gl += gs[k]; cl += cs[k];
          for (const miss of [true, false]) {
            const L = gl + (miss ? gm : 0), cL = cl + (miss ? cm : 0);
            const R = sum - L, cR = idx.length - cL;
            if (cL < o.minLeaf || cR < o.minLeaf) continue;
            const gain = (L * L) / (cL + o.lambda) + (R * R) / (cR + o.lambda) - parent;
            if (gain > best.gain) best = { gain, f, k, miss };
            if (cm === 0) break; // no missing values: one direction is enough
          }
        }
      }
      if (best.f < 0) { nodes[id] = { v: leaf }; return id; }
      const left: number[] = [], right: number[] = [];
      for (const i of idx) {
        const b = bin[best.f][i];
        if (b < 0 ? best.miss : b <= best.k) left.push(i); else right.push(i);
      }
      const l = grow(left, depth + 1), rr = grow(right, depth + 1);
      nodes[id] = { f: best.f, t: edges[best.f][best.k], m: best.miss, l, r: rr };
      return id;
    };
    grow(Array.from({ length: n }, (_, i) => i), 0);
    trees.push(nodes);
    // update predictions
    for (let i = 0; i < n; i++) {
      let j = 0;
      for (let g = 0; g < 64; g++) {
        const nd = nodes[j];
        if (nd.v !== undefined) { pred[i] += o.rate * nd.v; break; }
        const v = X[i][nd.f!];
        j = Number.isNaN(v) ? (nd.m ? nd.l! : nd.r!) : v <= nd.t! ? nd.l! : nd.r!;
      }
    }
  }
  return { base, trees };
}
