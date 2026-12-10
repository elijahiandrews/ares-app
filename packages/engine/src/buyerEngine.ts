// Buyer Engine, Phase 1 (claude/Buyer Engine Spec.md): find active cash buyers in county sales,
// infer each one's buy box from what they bought, and score how well they fit a user's buy box.
// Pure functions, tested. Nothing here contacts anyone.
import type { Sale } from "./types";
import { normalizeBuyer } from "./buyers";
import { isBusiness } from "./valuation";

/** Names that are not private investors: governments, land banks, lenders, utilities, churches. */
const NOT_INVESTORS =
  /\b(CITY OF|COUNTY|STATE OF|LAND BANK|HUD|SECRETARY OF HOUSING|FANNIE|FREDDIE|FEDERAL NATIONAL|BANK|MORTGAGE|CREDIT UNION|CHURCH|MINISTR|DTE|AUTHORITY|TREASURER|HABITAT FOR HUMANITY|CARTUS|NOMINEE|RELOCATION|SIRVA|LAND TRUST)\b/i;

export type BuyerKind = "llc" | "corp" | "trust" | "person";
export type BuyerTier = "entry" | "mid" | "upper" | "luxury";
export type BuyerStrategy = "flip" | "hold" | "unknown";

export interface BuyerPurchase {
  address: string;
  zip: string;
  saleDate: string;
  price: number;
  sqft: number | null;
  condition: Sale["condition"];
  /** Set when the same address sold again later with this buyer as the seller. */
  resoldAt: string | null;
  resoldPrice: number | null;
  /** Houses on one deed at one recorded price (a portfolio sale). 1 for a normal sale. Bundles are left out of price ranges. */
  parcels?: number;
}

export interface InferredBuyBox {
  /** Fewest ZIPs that cover 80% of their buys, most-bought first. */
  zips: string[];
  priceLow: number;
  priceHigh: number;
  medianPrice: number;
  tier: BuyerTier;
  /** Share of their buys that were as-is (investor-priced), 0..1. */
  asIsShare: number;
  condition: "as-is" | "renovated" | "mixed";
  /** False when no purchase's condition is known (Cook deeds don't say); the card then says nothing about condition. */
  conditionKnown?: boolean;
  strategy: BuyerStrategy;
  /** Buys per quarter over the last 12 months. */
  perQuarter: number;
  lastBuy: string;
  buys12m: number;
}

export interface BuyerProfile {
  name: string;
  /** Grouping key: normalized name. */
  key: string;
  kind: BuyerKind;
  purchases: BuyerPurchase[];
  buysTotal: number;
  buys12m: number;
  active: boolean;
  box: InferredBuyBox;
  card: string;
}

const DAY = 86_400_000;
const daysBetween = (a: string, b: string) => (new Date(b).getTime() - new Date(a).getTime()) / DAY;

export function buyerKind(name: string): BuyerKind {
  const n = name.toUpperCase();
  if (/\bTRUST\b/.test(n)) return "trust";
  if (/\b(LLC|L L C)\b/.test(n)) return "llc";
  if (isBusiness(n) || /\b(CORPORATION|INCORPORATED|PARTNERSHIP|LLP)\b/.test(n)) return "corp";
  return "person";
}

/** A buyer counts as active with 2+ market-rate buys in 12 months (a person needs 3+: one or two may be homes to live in). */
export function isActiveBuyer(kind: BuyerKind, buys12m: number): boolean {
  return kind === "person" ? buys12m >= 3 : buys12m >= 2;
}

export function tierFor(price: number): BuyerTier {
  if (price >= 1_000_000) return "luxury";
  if (price >= 500_000) return "upper";
  if (price >= 100_000) return "mid";
  return "entry";
}

const quantile = (sorted: number[], q: number) => {
  if (!sorted.length) return 0;
  const i = (sorted.length - 1) * q;
  const lo = Math.floor(i), hi = Math.ceil(i);
  return Math.round(sorted[lo] + (sorted[hi] - sorted[lo]) * (i - lo));
};

/** Infer a buyer's buy box from their purchases. */
export function inferBuyBox(purchases: BuyerPurchase[], today = new Date()): InferredBuyBox {
  const todayIso = today.toISOString().slice(0, 10);
  // A portfolio deed records one price for many houses, so it says nothing about what they pay per house.
  const priced = purchases.filter((p) => (p.parcels ?? 1) === 1);
  const prices = (priced.length ? priced : purchases).map((p) => p.price).sort((a, b) => a - b);

  const byZip = new Map<string, number>();
  // Buys with no recorded ZIP still count toward pace and price, but never show as a ZIP.
  const zipped = purchases.filter((p) => p.zip);
  for (const p of zipped) byZip.set(p.zip, (byZip.get(p.zip) ?? 0) + 1);
  const ranked = [...byZip].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  const zips: string[] = [];
  let covered = 0;
  for (const [z, n] of ranked) {
    zips.push(z);
    covered += n;
    if (covered >= zipped.length * 0.8) break;
  }

  const known = purchases.filter((p) => p.condition !== "unknown");
  const asIsShare = known.length ? known.filter((p) => p.condition === "as-is").length / known.length : 0;
  const condition = known.length === 0 ? "mixed" : asIsShare >= 0.7 ? "as-is" : asIsShare <= 0.3 ? "renovated" : "mixed";

  // Flip: anything resold within 12 months of buying. Hold: buys older than a year, none resold.
  const flipped = purchases.some((p) => p.resoldAt && daysBetween(p.saleDate, p.resoldAt) <= 366);
  const aged = purchases.filter((p) => daysBetween(p.saleDate, todayIso) > 366);
  const strategy: BuyerStrategy = flipped ? "flip" : aged.length > 0 && aged.every((p) => !p.resoldAt) ? "hold" : "unknown";

  const buys12m = purchases.filter((p) => daysBetween(p.saleDate, todayIso) <= 366).length;
  const lastBuy = purchases.map((p) => p.saleDate).sort().at(-1) ?? "";
  const medianPrice = quantile(prices, 0.5);

  return {
    zips,
    priceLow: quantile(prices, 0.1),
    priceHigh: quantile(prices, 0.9),
    medianPrice,
    tier: tierFor(medianPrice),
    asIsShare: Math.round(asIsShare * 100) / 100,
    conditionKnown: known.length > 0,
    condition,
    strategy,
    perQuarter: Math.round((buys12m / 4) * 10) / 10,
    lastBuy,
    buys12m,
  };
}

const short = (n: number) =>
  n >= 1_000_000 ? `$${(n / 1_000_000).toFixed(n % 1_000_000 === 0 ? 0 : 1)}M` : n >= 1000 ? `$${Math.round(n / 1000)}k` : `$${n}`;

const monthYear = (iso: string) =>
  iso ? new Date(`${iso}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", year: "numeric", timeZone: "UTC" }) : "";

/** "Buys about 4 a year in 48230, $1.2M-$2.5M, as-is, holds. Last buy Oct 2026." */
export function buyBoxCard(box: InferredBuyBox): string {
  const perYear = Math.round(box.perQuarter * 4);
  const pace = perYear >= 1 ? `Buys about ${perYear} a year` : "Bought";
  const where = !box.zips.length ? "" : box.zips.length <= 3 ? ` in ${box.zips.join(", ")}` : ` in ${box.zips.slice(0, 3).join(", ")} and ${box.zips.length - 3} more ZIPs`;
  const range = box.priceLow === box.priceHigh ? short(box.priceLow) : `${short(box.priceLow)}-${short(box.priceHigh)}`;
  const cond = box.conditionKnown === false ? "" : box.condition === "mixed" ? ", as-is and fixed up" : box.condition === "as-is" ? ", as-is" : ", fixed up";
  const strat = box.strategy === "flip" ? ", flips" : box.strategy === "hold" ? ", holds" : "";
  return `${pace}${where}, ${range}${cond}${strat}. Last buy ${monthYear(box.lastBuy)}.`;
}

/**
 * Group county sales into buyer profiles. Needs ~24 months of sales so resales (flips) show.
 * Only arm's-length, market-priced sales count; governments, land banks, lenders and churches are left out.
 */
export function buildBuyerProfiles(sales: Sale[], today = new Date()): BuyerProfile[] {
  const usable = sales.filter((s) => s.armsLength && s.price > 1000 && s.buyer && !NOT_INVESTORS.test(s.buyer));

  // Resales: a later sale of the same address where the seller is the earlier buyer.
  const byAddress = new Map<string, Sale[]>();
  for (const s of sales) {
    const k = `${s.address.toUpperCase()}|${s.zip}`;
    byAddress.set(k, [...(byAddress.get(k) ?? []), s]);
  }
  const resaleOf = (s: Sale) => {
    const key = normalizeBuyer(s.buyer);
    return (byAddress.get(`${s.address.toUpperCase()}|${s.zip}`) ?? [])
      .filter((o) => o.saleDate > s.saleDate && normalizeBuyer(o.seller) === key && o.price > 1000)
      .sort((a, b) => a.saleDate.localeCompare(b.saleDate))[0];
  };

  // Portfolio deeds: the same buyer, date and price on several houses is one purchase, not many.
  const bundleSize = new Map<string, number>();
  const bundleKey = (s: Sale) => `${normalizeBuyer(s.buyer)}|${s.saleDate}|${s.price}`;
  for (const s of usable) bundleSize.set(bundleKey(s), (bundleSize.get(bundleKey(s)) ?? 0) + 1);
  const seenBundle = new Set<string>();

  const groups = new Map<string, { name: string; buys: BuyerPurchase[] }>();
  for (const s of usable) {
    const key = normalizeBuyer(s.buyer);
    const bk = bundleKey(s);
    const parcels = bundleSize.get(bk) ?? 1;
    if (parcels > 1) {
      if (seenBundle.has(bk)) continue;
      seenBundle.add(bk);
    }
    const resale = parcels > 1 ? undefined : resaleOf(s);
    const g = groups.get(key) ?? { name: s.buyer.trim(), buys: [] };
    g.buys.push({
      address: s.address,
      zip: s.zip,
      saleDate: s.saleDate,
      price: s.price,
      sqft: s.sqft,
      condition: s.condition,
      resoldAt: resale?.saleDate ?? null,
      resoldPrice: resale?.price ?? null,
      parcels,
    });
    groups.set(key, g);
  }

  const out: BuyerProfile[] = [];
  for (const [key, g] of groups) {
    const kind = buyerKind(g.name);
    const box = inferBuyBox(g.buys, today);
    out.push({
      name: g.name,
      key,
      kind,
      purchases: g.buys.sort((a, b) => b.saleDate.localeCompare(a.saleDate)),
      buysTotal: g.buys.length,
      buys12m: box.buys12m,
      active: isActiveBuyer(kind, box.buys12m),
      box,
      card: buyBoxCard(box),
    });
  }
  return out.sort((a, b) => b.buys12m - a.buys12m || a.key.localeCompare(b.key));
}

/** What the user is looking for, from their own buy box. */
export interface FitTarget {
  zips: string[];
  priceMin?: number | null;
  priceMax?: number | null;
}

/**
 * How well a buyer fits the user's buy box, 0..100, with plain-English reasons.
 * ZIP overlap 40, price overlap 30, recent activity 20, pace 10.
 */
export function buyerFit(box: InferredBuyBox, target: FitTarget, today = new Date()): { score: number; why: string[] } {
  const why: string[] = [];
  let score = 0;

  const shared = target.zips.length ? box.zips.filter((z) => target.zips.includes(z)) : box.zips;
  if (target.zips.length === 0) score += 20;
  else if (shared.length) {
    score += 40;
    why.push(`buys in ${shared.slice(0, 3).join(", ")}`);
  }

  const lo = target.priceMin ?? 0, hi = target.priceMax ?? Number.POSITIVE_INFINITY;
  if (box.priceHigh >= lo && box.priceLow <= hi) {
    score += 30;
    why.push(`pays ${short(box.priceLow)}-${short(box.priceHigh)}`);
  }

  const days = box.lastBuy ? daysBetween(box.lastBuy, today.toISOString().slice(0, 10)) : 9999;
  if (days <= 90) {
    score += 20;
    why.push("bought in the last 3 months");
  } else if (days <= 180) {
    score += 10;
    why.push("bought in the last 6 months");
  }

  score += Math.min(10, Math.round(box.perQuarter * 2.5));
  return { score: Math.min(100, score), why };
}

/** One-tap research links for a buyer: the state's business registry and a web search. Nothing is scraped. */
export function traceLinks(name: string, state = "MI"): { label: string; url: string }[] {
  const links = [{ label: "Web search", url: `https://www.google.com/search?q=${encodeURIComponent(`"${name.trim()}" real estate`)}` }];
  // LARA's MiBusiness Registry Portal (since June 2025); the state keeps this short link pointed at the current search.
  if (state === "MI") links.unshift({ label: "Michigan business registry", url: "https://www.michigan.gov/corpentitysearch" });
  if (state === "IL") links.unshift({ label: "Illinois business registry", url: "https://apps.ilsos.gov/businessentitysearch/" });
  return links;
}

/** Scan windows: calendar quarters from `sinceIso` through today: [start, end) pairs plus a tag like "2025Q1". */
export function quarters(sinceIso: string, today = new Date()) {
  const out: { from: string; to: string; tag: string }[] = [];
  const s = new Date(`${sinceIso}T00:00:00Z`);
  let y = s.getUTCFullYear(), q = Math.floor(s.getUTCMonth() / 3);
  const iso = (yy: number, m: number) => `${yy + Math.floor(m / 12)}-${String((m % 12) + 1).padStart(2, "0")}-01`;
  while (iso(y, q * 3) <= today.toISOString().slice(0, 10)) {
    out.push({ from: out.length ? iso(y, q * 3) : sinceIso, to: iso(y, q * 3 + 3), tag: `${y}Q${q + 1}` });
    if (++q === 4) { q = 0; y++; }
  }
  return out;
}

/**
 * Markets the Buyer Engine has deed records for. `zip` picks the default market for an account from its ZIPs
 * (Cook's pattern also matches some neighboring Illinois counties; those simply find no Cook buyers).
 */
export const BUYER_MARKETS = [
  { key: "detroit", label: "Detroit", state: "MI", zip: /^482\d{2}$/, source: "City of Detroit sales records, last 24 months", minPrice: 0 },
  { key: "cook", label: "Chicago (Cook County)", state: "IL", zip: /^60[0-8]\d{2}$/, source: "Cook County Assessor sales of $1M+, last 24 months", minPrice: 1_000_000 },
] as const;
export type BuyerMarketKey = (typeof BUYER_MARKETS)[number]["key"];

/** The market an account's ZIPs point to, or null when none of them is in a market we cover. */
export function buyerMarketFor(zips: string[]): BuyerMarketKey | null {
  for (const m of BUYER_MARKETS) if (zips.some((z) => m.zip.test(z))) return m.key;
  return null;
}
