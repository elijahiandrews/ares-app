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

const BUSINESS = /\b(LLC|L L C|INC|CORP|CO|COMPANY|LTD|LP|TRUST|HOLDINGS|PROPERTIES|GROUP|INVESTMENTS?|CAPITAL|REALTY|VENTURES|ESTATES?)\b/i;
export const isBusiness = (name: string) => BUSINESS.test(name);

/**
 * Sort sales into renovated vs as-is by price tier, not by who is on the deed.
 * Renovated = $/sqft at or above 70% of the ZIP's top tier (90th percentile).
 * Below that tier, a business buyer (or a buyer from a business) is an as-is investor purchase.
 * This keeps cheap LLC-to-person sales of fixer-uppers out of the renovated comps.
 */
export function classifySales(sales: Sale[]): Sale[] {
  const ppsf = sales
    .filter((s) => s.armsLength)
    .map(pricePerSqft)
    .filter((v): v is number => v !== null)
    .sort((a, b) => a - b);
  if (ppsf.length === 0) return sales;
  const p90 = ppsf[Math.min(ppsf.length - 1, Math.ceil(0.9 * ppsf.length) - 1)];
  const tier = 0.7 * p90;
  return sales.map((s) => {
    const v = pricePerSqft(s);
    let condition: Sale["condition"];
    if (v !== null && v >= tier) condition = "renovated";
    else if (isBusiness(s.buyer) || isBusiness(s.seller)) condition = "as-is";
    else condition = v === null ? s.condition : "unknown";
    return condition === s.condition ? s : { ...s, condition };
  });
}

/**
 * Value a house from county sales.
 * Low ARV  = average $/sqft of the two cheapest renovated sales x subject sqft (conservative).
 * High ARV = median $/sqft of renovated sales x subject sqft.
 * Only arm's-length sales in the subject's ZIP with a known size count.
 */
export function valueFromSales(subject: Subject, sales: Sale[]): Valuation {
  const usable = classifySales(
    sales.filter((s) => s.armsLength && s.zip === subject.zip && pricePerSqft(s) !== null),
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
