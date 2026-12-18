import type { HouseFacts, RehabTier, Sale, Subject, Valuation } from "./types";
import { fitPriceIndex, indexFactor, type PriceIndex } from "./priceIndex";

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
 * Renovated = $/sqft at or above 70% of the area's top tier (90th percentile).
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

/** Straight-line miles (same formula as buyers.ts, kept here so valuation has no other imports). */
function miles(a: { lat?: number | null; lng?: number | null }, b: { lat?: number | null; lng?: number | null }): number | null {
  if (a.lat == null || a.lng == null || b.lat == null || b.lng == null) return null;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 3958.8 * 2 * Math.asin(Math.sqrt(h));
}

/** How the comps are picked and weighed. The defaults are what RE-Bench scored best (Hestia Spec §8). */
export interface ValueOptions {
  /** Only sales recorded before this ISO date count (backtests forbid look-ahead). Default: every sale given. */
  before?: string;
  /** Sales older than this many months before `before` (or the newest sale) are left out. */
  monthsBack: number;
  /** How many renovated comps price the house. */
  k: number;
  /** Renovated comps must be within this many miles when the house has coordinates (else its ZIP). */
  maxMiles: number;
  /** The renovated tier is set from sales within this many miles (else the ZIP). */
  tierMiles: number;
  /** Comps between (1 - sizeBand) and (1 + sizeBand) of the house's size are preferred. */
  sizeBand: number;
  /** Bigger houses sell for less per sq ft: comp $/sq ft x (comp size / house size) ^ sizeElasticity. */
  sizeElasticity: number;
  /** The low (conservative) value is this weighted percentile of the comps' adjusted $/sq ft. */
  lowPercentile: number;
  /** The high value is this weighted percentile (0.5 = the weighted median). */
  highPercentile: number;
  /**
   * Prefer proven flips as comps: houses that resold for `flipRatio` x or more what they last sold for, 60 days to
   * 2 years earlier. "flips-first" uses them when there are 3+ near the house, then fills with tier comps;
   * "tier" ignores them.
   */
  comps: "flips-first" | "tier";
  flipRatio: number;
  /** A proven flip must also gain at least this much (dollars, and dollars per sq ft): a real rehab, not a shell resold. */
  flipMinGain: number;
  flipMinGainPerSqft: number;
  /** The low value is always at least this far under the high value (0.1 = 10%), however tightly the comps agree. */
  lowCushion: number;
  /** County-verified needs at least this many comps within `maxMiles`... */
  minComps: number;
  /** ...and the comps' adjusted $/sq ft can't spread wider than this (75th / 25th weighted percentile). */
  maxSpread: number;
  /** How much house details (era, lot, beds, baths, stories, style, quality) count when picking comps; 0 = ignore. */
  factsWeight: number;
  /** Use building permits: a sale after a real permitted rehab counts as renovated, and comps with the same rehab tier as the house's plan rank first. */
  permits: boolean;
  /** Move each comp's price to the valuation date with a repeat-sales index of the area. */
  timeAdjust: boolean;
  /** A ready-made index for the market (fitted once a day for every house); when left out, one is fitted from the sales given. */
  index?: PriceIndex | null;
}

export const VALUE_DEFAULTS: ValueOptions = {
  monthsBack: 12,
  k: 8,
  maxMiles: 1,
  tierMiles: 1.5,
  sizeBand: 0.4,
  sizeElasticity: 0.4,
  lowPercentile: 0.25,
  highPercentile: 0.5,
  comps: "flips-first",
  flipRatio: 1.6,
  flipMinGain: 30000,
  flipMinGainPerSqft: 20,
  lowCushion: 0.1,
  minComps: 3,
  maxSpread: 1.6,
  factsWeight: 1,
  permits: false, // off until permits match sales reliably (Detroit 3%, Chicago by location only); RE-Bench: neutral to slightly worse
  timeAdjust: true,
};

/** Rehab tier from permit dollars per sq ft (null when there's no permit record to go on). */
export function rehabTier(s: { rehabSpend?: number | null; sqft: number | null }): RehabTier | null {
  if (s.rehabSpend == null || !s.sqft) return null;
  const per = s.rehabSpend / s.sqft;
  return per < 5 ? "none" : per < 20 ? "light" : per < 45 ? "medium" : "full";
}
const TIER_RANK: Record<RehabTier, number> = { none: 0, light: 1, medium: 2, full: 3 };

/** How unlike two houses are by their county details; only fields both have count. */
export function factsDistance(a?: HouseFacts, b?: HouseFacts): number {
  if (!a || !b) return 0;
  let d = 0;
  if (a.yearBuilt && b.yearBuilt) d += Math.min(1, Math.abs(a.yearBuilt - b.yearBuilt) / 40);
  if (a.lotSqft && b.lotSqft) d += 0.4 * Math.min(1.5, Math.abs(Math.log(a.lotSqft / b.lotSqft)));
  if (a.beds && b.beds) d += 0.15 * Math.min(3, Math.abs(a.beds - b.beds));
  if (a.baths && b.baths) d += 0.2 * Math.min(3, Math.abs(a.baths - b.baths));
  if (a.stories && b.stories && a.stories !== b.stories) d += 0.3;
  if (a.quality && b.quality) d += 0.3 * Math.abs(a.quality - b.quality);
  if (a.style && b.style && a.style !== b.style) d += 0.15;
  return d;
}

const DAY_MS = 86_400_000;
const houseKey = (s: Sale) => s.parcelId ?? `${s.address.toUpperCase().replace(/\s+/g, " ").trim()}|${s.zip}`;

/**
 * Resales that followed a much cheaper purchase of the same house 60 days to 2 years before, gaining enough to have
 * paid for a real rehab (not a shell bought for $10,000 and resold unfixed for $30,000): proven fix-and-flips.
 * Any recorded purchase counts on the buy side (tax and bank sales included); the resale must be arm's length.
 */
export function provenFlips(sales: Sale[], ratio = 1.6, minGain = 30000, minGainPerSqft = 20): Set<Sale> {
  const byHouse = new Map<string, Sale[]>();
  for (const s of sales) {
    if (!(s.price > 0)) continue;
    const k = houseKey(s);
    const l = byHouse.get(k);
    if (l) l.push(s);
    else byHouse.set(k, [s]);
  }
  const out = new Set<Sale>();
  for (const list of byHouse.values()) {
    if (list.length < 2) continue;
    for (const s of list) {
      if (!s.armsLength) continue;
      const t = Date.parse(s.saleDate);
      const gainNeeded = Math.max(minGain, minGainPerSqft * (s.sqft ?? 0));
      if (list.some((b) => {
        const days = (t - Date.parse(b.saleDate)) / DAY_MS;
        return b !== s && b.price * ratio <= s.price && s.price - b.price >= gainNeeded && days >= 60 && days <= 730;
      })) out.add(s);
    }
  }
  return out;
}

/** Weighted percentile: the value where `p` of the total weight sits below. */
function weightedPercentile(pairs: { v: number; w: number }[], p: number): number {
  const s = [...pairs].sort((a, b) => a.v - b.v);
  const total = s.reduce((t, x) => t + x.w, 0);
  let run = 0;
  for (const x of s) {
    run += x.w;
    if (run >= p * total) return x.v;
  }
  return s[s.length - 1].v;
}

/**
 * Value a house from county sales: the nearest, most recent, most similar renovated sales, not one price for the
 * whole ZIP (RE-Bench showed a ZIP-wide $/sq ft was off by a median of 34% on real Detroit flips).
 * - Pool: arm's-length sales with a known size, in the last `monthsBack` months, in the house's ZIP or (with
 *   coordinates) within `maxMiles` of it, across ZIP lines.
 * - Renovated: at or above 70% of the local top tier (90th percentile of $/sq ft within `tierMiles`).
 * - Comps: the `k` renovated sales that are closest by distance, age and size; each one's $/sq ft is adjusted to
 *   the house's size, and weighted toward the closest.
 * - High value = weighted median x size. Low value (what the max offer uses) = weighted 25th percentile x size.
 * - County-verified needs 3+ comps; otherwise thin (VERIFY).
 */
export function valueFromSales(subject: Subject, sales: Sale[], opts: Partial<ValueOptions> = {}): Valuation {
  const o = { ...VALUE_DEFAULTS, ...opts };
  const usableAll = sales.filter((s) => s.armsLength && pricePerSqft(s) !== null && (!o.before || s.saleDate < o.before));
  const newest = o.before ?? usableAll.reduce((d, s) => (s.saleDate > d ? s.saleDate : d), "");
  const from = newest ? isoMonthsBefore(newest, o.monthsBack) : "";
  const hasXY = subject.lat != null && subject.lng != null;

  const withMiles = usableAll
    .filter((s) => !from || s.saleDate >= from)
    .map((s) => ({ ...s, miles: miles(subject, s) }));
  const near = (s: Sale, r: number) => (hasXY && s.miles != null ? s.miles <= r : s.zip === subject.zip);

  // the renovated tier from the area around the house (falls back to its ZIP without coordinates)
  const tierPool = withMiles.filter((s) => near(s, o.tierMiles));
  const classified = classifySales(tierPool.length >= 10 ? tierPool : withMiles.filter((s) => s.zip === subject.zip));
  const flips = o.comps === "flips-first" ? provenFlips(sales.filter((s) => !o.before || s.saleDate < o.before), o.flipRatio, o.flipMinGain, o.flipMinGainPerSqft) : new Set<Sale>();
  const flipKeys = new Set([...flips].map((s) => `${houseKey(s)}|${s.saleDate}|${s.price}`));
  const isFlip = (s: Sale) => flipKeys.has(`${houseKey(s)}|${s.saleDate}|${s.price}`);
  const nearFlips = withMiles.filter((s) => isFlip(s) && near(s, o.maxMiles)).map((s) => ({ ...s, condition: "renovated" as const }));
  // a sale right after a real permitted rehab (medium or full) is a renovated comp, whatever its price tier
  const permitted = (s: Sale) => o.permits && (rehabTier(s) === "medium" || rehabTier(s) === "full");
  const tierRenovated = classified.filter((s) => (s.condition === "renovated" || permitted(s)) && near(s, o.maxMiles) && !isFlip(s));
  const renovatedAll = nearFlips.length >= 3 ? [...nearFlips, ...tierRenovated.map((s) => ({ ...s, flipPenalty: true }))] : [...nearFlips, ...tierRenovated];
  const asIs = classified.filter((s) => s.condition === "as-is" && near(s, o.maxMiles));

  // fall back to the whole ZIP when nothing renovated sold close by
  const renovated = renovatedAll.length
    ? renovatedAll
    : classifySales(withMiles.filter((s) => s.zip === subject.zip)).filter((s) => s.condition === "renovated");
  if (renovated.length === 0) {
    throw new Error(`No renovated county sales with a known size in ${subject.zip}`);
  }

  const ageMonths = (d: string) => newest ? (Date.parse(newest) - Date.parse(d)) / (30.44 * 86_400_000) : 0;
  // the area's repeat-sales index moves every comp to the valuation date
  const ix = !o.timeAdjust || !newest ? null : o.index !== undefined ? o.index : fitPriceIndex(sales.filter((s) => !o.before || s.saleDate < o.before), { before: o.before });
  const plan = subject.rehab ?? null;
  const subjectFacts: HouseFacts = { yearBuilt: subject.yearBuilt, beds: subject.beds, baths: subject.baths, ...subject.facts };
  const scored = renovated.map((s) => {
    const ratio = s.sqft! / subject.sqft;
    const inBand = ratio >= 1 - o.sizeBand && ratio <= 1 + o.sizeBand;
    const dist = s.miles ?? (s.zip === subject.zip ? 0.75 : 2);
    // with 3+ proven flips nearby, plain tier comps rank behind them
    const penalty = (s as { flipPenalty?: boolean }).flipPenalty ? 0.75 : 0;
    const t = o.permits && plan ? rehabTier(s) : null;
    const tierGap = t ? Math.abs(TIER_RANK[t] - TIER_RANK[plan!]) * 0.4 : 0;
    const score = dist + 0.05 * ageMonths(s.saleDate) + 0.5 * Math.abs(Math.log(ratio)) + (inBand ? 0 : 1) + penalty
      + o.factsWeight * factsDistance(subjectFacts, s.facts) + tierGap;
    const timeF = newest ? indexFactor(ix, s.saleDate.slice(0, 7), newest.slice(0, 7)) : 1;
    return { s, score, adj: pricePerSqft(s)! * Math.pow(ratio, o.sizeElasticity) * timeF };
  });
  scored.sort((a, b) => a.score - b.score);
  const picked = scored.slice(0, Math.max(1, o.k));
  const pairs = picked.map((p) => ({ v: p.adj, w: 1 / (p.score + 0.25) }));

  const high = weightedPercentile(pairs, o.highPercentile) * subject.sqft;
  const low = Math.min(high * (1 - o.lowCushion), weightedPercentile(pairs, o.lowPercentile) * subject.sqft);
  const spread = weightedPercentile(pairs, 0.75) / weightedPercentile(pairs, 0.25);
  const closeComps = picked.filter((p) => p.s.miles == null || p.s.miles <= o.maxMiles).length;
  const nearAsIs = asIs
    .map((s) => ({ s, d: s.miles ?? 0.75 }))
    .sort((a, b) => a.d - b.d)
    .slice(0, 10)
    .map((x) => x.s);

  return {
    lowArv: roundTo(low),
    highArv: roundTo(high),
    asIsMedian: nearAsIs.length ? roundTo(median(nearAsIs.map((s) => s.price))) : null,
    renovatedComps: picked.map((p) => { const { flipPenalty: _f, ...c } = p.s as Sale & { flipPenalty?: boolean }; return c; }),
    asIsComps: nearAsIs,
    confidence: closeComps >= o.minComps && spread <= o.maxSpread ? "county-verified" : "thin",
    spread: Math.round(spread * 100) / 100,
    flipShare: picked.length ? Math.round((picked.filter((p) => isFlip(p.s)).length / picked.length) * 100) / 100 : 0,
    trend12: ix && newest ? Math.round(indexFactor(ix, isoMonthsBefore(newest, 12).slice(0, 7), newest.slice(0, 7)) * 1000) / 1000 : undefined,
  };
}

function isoMonthsBefore(iso: string, months: number): string {
  const d = new Date(`${iso.slice(0, 10)}T00:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() - months);
  return d.toISOString().slice(0, 10);
}
