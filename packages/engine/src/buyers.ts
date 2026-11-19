import type { RankedBuyer, Sale, Subject } from "./types";
import { isBusiness } from "./valuation";

/** Names that are not private investors: governments, land banks, lenders, utilities, churches. */
const NOT_INVESTORS =
  /\b(CITY OF|COUNTY|STATE OF|LAND BANK|HUD|SECRETARY OF HOUSING|FANNIE|FREDDIE|FEDERAL NATIONAL|BANK|MORTGAGE|CREDIT UNION|CHURCH|MINISTR|DTE|AUTHORITY|TREASURER)\b/i;

/** Merge spelling variants such as "X LLC" and "X, L.L.C.". */
export const normalizeBuyer = (name: string): string =>
  name
    .toUpperCase()
    .replace(/[.,]/g, "")
    .replace(/\bL L C\b/g, "LLC")
    .replace(/\s+/g, " ")
    .trim();

/**
 * Rank the buyers most likely to want this house.
 * Points: each as-is buy in the same ZIP (3), a buy within +/-40% of the target price (2),
 * any arm's-length buy in the market (1), bought in the last 6 months (2).
 */
export function rankBuyers(
  subject: Subject,
  sales: Sale[],
  targetPrice: number,
  today = new Date(),
  limit = 3,
): RankedBuyer[] {
  const sixMonthsAgo = new Date(today);
  sixMonthsAgo.setMonth(sixMonthsAgo.getMonth() - 6);

  const byBuyer = new Map<string, Sale[]>();
  for (const s of sales) {
    if (!s.armsLength || s.price <= 1 || NOT_INVESTORS.test(s.buyer)) continue;
    const key = normalizeBuyer(s.buyer);
    byBuyer.set(key, [...(byBuyer.get(key) ?? []), s]);
  }

  const ranked: RankedBuyer[] = [];
  for (const [name, buys] of byBuyer) {
    const nearby = buys.filter((b) => b.zip === subject.zip);
    // investor purchases: any business buyer, or a fixer-up bought below the renovated tier.
    // People buying finished homes (or condos) to live in are not cash buyers.
    const investorBuys = buys.filter((b) => isBusiness(b.buyer) || b.condition === "as-is");
    if (investorBuys.length === 0) continue;
    // a person (not a company) counts as an investor only after 2+ fixer purchases;
    // one cheap purchase is usually someone buying a home to live in
    if (!isBusiness(name) && investorBuys.length < 2) continue;

    let score = 0;
    for (const b of investorBuys) {
      score += 1;
      if (b.zip === subject.zip) score += 3;
      if (Math.abs(b.price - targetPrice) <= targetPrice * 0.4) score += 2;
      if (new Date(b.saleDate) >= sixMonthsAgo) score += 2;
    }

    const closest =
      [...nearby].sort((a, b) => b.saleDate.localeCompare(a.saleDate))[0] ?? null;
    const why = closest
      ? `Bought ${closest.address} for $${closest.price.toLocaleString("en-US")} on ${closest.saleDate}; ${buys.length} purchase(s) on record`
      : `${buys.length} purchase(s) on record in this market`;

    ranked.push({
      name,
      purchasesNearby: nearby.length,
      purchasesTotal: buys.length,
      closestPurchase: closest,
      score,
      why,
    });
  }

  return ranked.sort((a, b) => b.score - a.score).slice(0, limit);
}
