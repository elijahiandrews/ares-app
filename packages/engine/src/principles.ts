/**
 * Hestia's three deal principles (Hestia Spec §3a): one measured line each, written the same way on the deal screen
 * and in Hestia's answers. Lines, never filters: the max offer formula, the verdict and the user's approval don't
 * change. Each line states only what the data measures and says "unknown" otherwise (Elijah's standing rule).
 */
import { VALUE_DEFAULTS } from "./valuation";

export type PrincipleKey = "value" | "buy" | "crowd";

export interface Principle {
  key: PrincipleKey;
  title: string;
  /** One plain line stating only what the data measures. */
  line: string;
  /** good: the data backs the deal on this point; watch: it doesn't yet; fact: a count, neither good nor bad; unknown: no data. For the dot on screen. */
  tone: "good" | "watch" | "fact" | "unknown";
}

export interface PrinciplesInput {
  zip: string | null;
  /** Renovated county sales behind the value. */
  comps: number;
  /** 75th / 25th percentile of the comps' adjusted $/sq ft. */
  spread?: number | null;
  maxOffer: number | null;
  /** Median price of the closest unrenovated sales, and how many. */
  asIsMedian?: number | null;
  asIsCount?: number;
  /** Active cash buyers whose buy box covers the ZIP (deed records); null when unknown. */
  buyersActive?: number | null;
}

const money = (n: number) => `$${Math.round(n).toLocaleString("en-US")}`;

/** The three lines, in order: know the value, the deal is made when you buy, look where others aren't. */
export function dealPrinciples(i: PrinciplesInput): Principle[] {
  const out: Principle[] = [];

  // 1. Know what it's worth
  const disagree = i.spread != null && i.spread > VALUE_DEFAULTS.maxSpread;
  const agree = i.spread == null ? "" : disagree ? `; they disagree (spread ${i.spread.toFixed(1)}x), so see it before you offer` : `; they agree (spread ${i.spread.toFixed(1)}x)`;
  out.push({
    key: "value",
    title: "Know what it's worth",
    line: i.comps
      ? `${i.comps} renovated county sale${i.comps === 1 ? "" : "s"} nearby back the value${agree}. The value uses past sales only; no future price rise is counted.`
      : "No renovated county sales back a value yet.",
    tone: !i.comps ? "unknown" : i.comps >= 3 && !disagree ? "good" : "watch",
  });

  // 2. The deal is made when you buy
  if (i.maxOffer != null && i.maxOffer > 0 && i.asIsMedian && i.asIsMedian > 0 && (i.asIsCount ?? 0) >= 3) {
    const pct = Math.round((i.maxOffer / i.asIsMedian) * 100);
    out.push({
      key: "buy",
      title: "The deal is made when you buy",
      line: `Your max offer ${money(i.maxOffer)} is ${pct}% of what the ${i.asIsCount} closest unrenovated houses sold for (median ${money(i.asIsMedian)}). Your margin is set at this price, not by the market rising later.`,
      tone: pct <= 100 ? "good" : "watch",
    });
  } else {
    const none = i.maxOffer != null && i.maxOffer <= 0;
    out.push({
      key: "buy",
      title: "The deal is made when you buy",
      line: none ? "At your numbers there's no price that leaves room: repairs take the whole value." : "Too few unrenovated sales nearby to compare your max offer with: unknown.",
      tone: none ? "watch" : "unknown",
    });
  }

  // 3. Look where others aren't
  if (i.zip && i.buyersActive != null) {
    out.push({
      key: "crowd",
      title: "Look where others aren't",
      line: `${i.buyersActive} active cash buyer${i.buyersActive === 1 ? "" : "s"} already buy in ${i.zip}, from deed records. That's how many compete for houses here, and how many could buy it from you.`,
      // a count is a fact, not good or bad on its own: competition and exit move together
      tone: "fact",
    });
  } else {
    out.push({ key: "crowd", title: "Look where others aren't", line: `No cash-buyer data for ${i.zip ?? "this ZIP"} yet: unknown.`, tone: "unknown" });
  }
  return out;
}
