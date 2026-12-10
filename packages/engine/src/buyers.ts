import type { NetworkBuyer, NetworkMatch, RankedBuyer, Sale, Subject } from "./types";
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
    .trim()
    // spaced initials are one name: "D R HORTON" = "DR HORTON"
    .replace(/\b([A-Z]) (?=[A-Z]\b)/g, "$1");

/** Straight-line miles between two points. */
export function milesBetween(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const R = 3958.8;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

/** Miles from the subject to a sale, or null when either has no coordinates. */
export function milesFrom(subject: Subject, s: Sale): number | null {
  if (subject.lat == null || subject.lng == null || s.lat == null || s.lng == null) return null;
  return milesBetween({ lat: subject.lat, lng: subject.lng }, { lat: s.lat, lng: s.lng });
}

const near = (subject: Subject, s: Sale) => {
  const m = milesFrom(subject, s);
  return m === null ? s.zip === subject.zip : m <= 1;
};

/**
 * Rank the buyers most likely to want this house.
 * Points: each investor buy within 1 mile (3; same ZIP when there are no coordinates), a buy within +/-40% of the target price (2),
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
    const nearby = buys.filter((b) => near(subject, b));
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
      if (near(subject, b)) score += 3;
      if (Math.abs(b.price - targetPrice) <= targetPrice * 0.4) score += 2;
      if (new Date(b.saleDate) >= sixMonthsAgo) score += 2;
    }

    const closest =
      [...nearby].sort((a, b) => b.saleDate.localeCompare(a.saleDate))[0] ?? null;
    const mi = closest ? milesFrom(subject, closest) : null;
    const where = mi === null ? "" : ` (${mi < 0.1 ? "under 0.1 mi away" : `${mi.toFixed(1)} mi away`})`;
    const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;
    const why = closest
      ? `Bought ${closest.address}${where} for $${closest.price.toLocaleString("en-US")} on ${closest.saleDate} · ${plural(nearby.length, "buy")} within 1 mile`
      : `${buys.length} purchase(s) on record in this market`;

    ranked.push({
      name,
      purchasesNearby: nearby.length,
      purchasesTotal: buys.length,
      closestPurchase: closest ? { ...closest, miles: mi } : null,
      purchasesWithinMile: nearby.length,
      score,
      why,
    });
  }

  return ranked.sort((a, b) => b.score - a.score).slice(0, limit);
}

/**
 * Buyers from the user's own list whose buy box fits: the ZIP is in their ZIPs (or they gave none)
 * and the price is at or under their max (or they gave none). People who asked not to be contacted are left out.
 */
export function matchNetwork(network: NetworkBuyer[], subject: Subject, price: number): NetworkMatch[] {
  return network
    .filter((b) => !b.doNotContact && (b.phone || b.email))
    .filter((b) => b.zips.length === 0 || b.zips.includes(subject.zip))
    .filter((b) => b.maxPrice == null || price <= b.maxPrice)
    .map((b) => ({
      id: b.id,
      name: b.name,
      phone: b.phone,
      email: b.email,
      why: [
        b.zips.length ? `buys in ${subject.zip}` : "buys anywhere in your markets",
        b.maxPrice != null ? `up to $${b.maxPrice.toLocaleString("en-US")}` : null,
      ]
        .filter(Boolean)
        .join(", "),
    }));
}
