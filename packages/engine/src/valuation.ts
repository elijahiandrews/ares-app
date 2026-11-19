import type { Sale, Subject, Valuation } from "./types";

const median = (xs: number[]): number => {
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

const roundTo = (n: number, step = 1000) => Math.round(n / step) * step;

/** Price per square foot of a sale, or null when the sale can't be compared. */
export const pricePerSqft = (s: Sale): number | null =>
  s.sqft && s.sqft > 0 && s.price > 0 ? s.price / s.sqft : null;

/**
 * Value a house from county sales.
 * Low ARV  = average $/sqft of the two cheapest renovated sales x subject sqft (conservative).
 * High ARV = median $/sqft of renovated sales x subject sqft.
 * Only arm's-length sales in the subject's ZIP with a known size count.
 */
export function valueFromSales(subject: Subject, sales: Sale[]): Valuation {
  const usable = sales.filter(
    (s) => s.armsLength && s.zip === subject.zip && pricePerSqft(s) !== null,
  );
  const renovated = usable
    .filter((s) => s.condition === "renovated")
    .sort((a, b) => pricePerSqft(a)! - pricePerSqft(b)!);
  const asIs = usable.filter((s) => s.condition === "as-is");

  if (renovated.length === 0) {
    throw new Error(`No renovated county sales with a known size in ${subject.zip}`);
  }

  const ppsf = renovated.map((s) => pricePerSqft(s)!);
  const lowPpsf = ppsf.length >= 2 ? (ppsf[0] + ppsf[1]) / 2 : ppsf[0];

  return {
    lowArv: roundTo(lowPpsf * subject.sqft),
    highArv: roundTo(median(ppsf) * subject.sqft),
    asIsMedian: asIs.length ? roundTo(median(asIs.map((s) => s.price))) : null,
    renovatedComps: renovated,
    asIsComps: asIs,
    confidence: renovated.length >= 3 ? "county-verified" : "thin",
  };
}
