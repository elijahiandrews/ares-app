// The Hestia market loop (Elijah, 2026-12-18: "build the loop, all 4 stages, as its own app called Hestia").
// Four pieces, all pure and tested. Nothing here contacts anyone, signs anything or changes a max offer.
//   1. Standing bid: what active cash buyers have been paying for houses like this one, from county deeds,
//      plus the buyers who confirmed their own buy box. Evidence, never a commitment to buy.
//   2. Seller requests: an owner asks to hear from local investors; the consent is recorded word for word and the
//      request goes to the few desks whose buy box covers that ZIP.
//   3. Deal file: one cited package (value, deal twins, standing bid, repairs, taxes, title) that says what is
//      ready and what is missing, with a fingerprint so a lender or title company can tell it wasn't edited.
//   4. Track records: what the county's deeds show a buyer has actually closed.
// Deal twins (the nearest finished flips) feed the deal file and the bid.
// The MAO gate is untouched: these are lines of evidence beside the max offer, and the user still approves it.
import type { Sale, Subject } from "./types";
import { milesFrom } from "./buyers";
import type { BuyerKind, BuyerPurchase } from "./buyerEngine";

const DAY = 86_400_000;
const isoDay = (d: Date) => d.toISOString().slice(0, 10);
const round = (n: number, to = 1000) => Math.round(n / to) * to;
const money = (n: number) => `$${Math.round(n).toLocaleString("en-US")}`;
const monthYear = (iso: string) =>
  iso ? new Date(`${iso.slice(0, 10)}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", year: "numeric", timeZone: "UTC" }) : "";
const quantile = (values: number[], q: number): number => {
  const s = [...values].sort((a, b) => a - b);
  if (!s.length) return 0;
  const i = (s.length - 1) * q;
  const lo = Math.floor(i), hi = Math.ceil(i);
  return s[lo] + (s[hi] - s[lo]) * (i - lo);
};
const norm = (a: string) => a.toUpperCase().replace(/\s+/g, " ").trim();
const houseKey = (s: Sale) => s.parcelId ?? `${s.address.toUpperCase().replace(/\s+/g, " ").trim()}|${s.zip}`;

// ---------------------------------------------------------------------------------------------------------------
// Deal twins: finished flips near the house
// ---------------------------------------------------------------------------------------------------------------

export interface FlipPair {
  buy: Sale;
  resale: Sale;
}

/**
 * Every proven fix-and-flip in the sales: a purchase and the same house's arm's-length resale 60 days to 2 years
 * later, for 1.6x or more and a gain big enough to have paid for a real rehab (the same rule as valuation
 * `provenFlips`, so a shell resold unfixed doesn't count). When a resale has several earlier purchases, the latest
 * one that qualifies is its buy.
 */
export function flipPairs(sales: Sale[], ratio = 1.6, minGain = 30000, minGainPerSqft = 20): FlipPair[] {
  const byHouse = new Map<string, Sale[]>();
  for (const s of sales) {
    if (!(s.price > 0)) continue;
    const k = houseKey(s);
    const l = byHouse.get(k);
    if (l) l.push(s);
    else byHouse.set(k, [s]);
  }
  const out: FlipPair[] = [];
  for (const list of byHouse.values()) {
    if (list.length < 2) continue;
    for (const resale of list) {
      if (!resale.armsLength) continue;
      const t = Date.parse(resale.saleDate);
      const need = Math.max(minGain, minGainPerSqft * (resale.sqft ?? 0));
      const buys = list
        .filter((b) => {
          const days = (t - Date.parse(b.saleDate)) / DAY;
          return b !== resale && b.price * ratio <= resale.price && resale.price - b.price >= need && days >= 60 && days <= 730;
        })
        .sort((a, b) => b.saleDate.localeCompare(a.saleDate));
      if (buys[0]) out.push({ buy: buys[0], resale });
    }
  }
  return out;
}

export interface DealTwin {
  address: string;
  zip: string;
  boughtDate: string;
  boughtPrice: number;
  resoldDate: string;
  resoldPrice: number;
  daysHeld: number;
  /** Resale minus purchase. Not profit: repairs, holding and closing costs aren't in deed records. */
  spread: number;
  sqft: number | null;
  /** Miles from the house, when both have coordinates. */
  miles: number | null;
  line: string;
}

const months = (days: number) => {
  const m = Math.max(1, Math.round(days / 30.4));
  return `${m} month${m === 1 ? "" : "s"}`;
};

/**
 * The finished flips most like this house: nearest first (within `maxMiles`, or the same ZIP when a sale has no
 * coordinates), then most recent, then closest in size. Only resales in the last `monthsBack` months.
 */
export function dealTwins(subject: Subject, sales: Sale[], today = new Date(), n = 3, maxMiles = 1, monthsBack = 24): DealTwin[] {
  const since = today.getTime() - monthsBack * 30.4 * DAY;
  const scored = flipPairs(sales)
    .filter(({ resale }) => {
      const t = Date.parse(resale.saleDate);
      // the house itself is never its own twin
      return t >= since && t <= today.getTime() && !(norm(resale.address) === norm(subject.address) && resale.zip === subject.zip);
    })
    .map((p) => {
      const miles = milesFrom(subject, p.resale);
      const near = miles === null ? p.resale.zip === subject.zip : miles <= maxMiles;
      const ageYears = (today.getTime() - Date.parse(p.resale.saleDate)) / (365 * DAY);
      const sizeGap = p.resale.sqft && subject.sqft ? Math.abs(Math.log(p.resale.sqft / subject.sqft)) : 0.5;
      // a mile, a year of age and a 2x size gap each cost about the same
      const distance = (miles ?? 0.75) + ageYears + sizeGap / Math.log(2);
      return { p, miles, near, distance };
    })
    .filter((x) => x.near)
    .sort((a, b) => a.distance - b.distance || b.p.resale.saleDate.localeCompare(a.p.resale.saleDate));
  return scored.slice(0, n).map(({ p, miles }) => {
    const daysHeld = Math.round((Date.parse(p.resale.saleDate) - Date.parse(p.buy.saleDate)) / DAY);
    const twin = {
      address: p.resale.address,
      zip: p.resale.zip,
      boughtDate: p.buy.saleDate,
      boughtPrice: p.buy.price,
      resoldDate: p.resale.saleDate,
      resoldPrice: p.resale.price,
      daysHeld,
      spread: p.resale.price - p.buy.price,
      sqft: p.resale.sqft,
      miles: miles === null ? null : Math.round(miles * 10) / 10,
    };
    return { ...twin, line: twinLine(twin) };
  });
}

/** "Bought $38,000 in Mar 2025, resold $112,000 in Oct 2025 (7 months later), 0.3 miles away." */
export function twinLine(t: Omit<DealTwin, "line">): string {
  const where = t.miles === null ? `in ${t.zip}` : `${t.miles.toFixed(1)} miles away`;
  return `Bought ${money(t.boughtPrice)} in ${monthYear(t.boughtDate)}, resold ${money(t.resoldPrice)} in ${monthYear(t.resoldDate)} (${months(t.daysHeld)} later), ${where}.`;
}

export const TWINS_NOTE = "From county deed records. The gap between the two prices isn't profit: repairs, holding and closing costs aren't recorded.";

// ---------------------------------------------------------------------------------------------------------------
// 1. Standing bid
// ---------------------------------------------------------------------------------------------------------------

/** A buyer as the bid sees them: from county deeds (`market_buyers`) and, when they confirmed it, their own buy box. */
export interface BidBuyer {
  key: string;
  active: boolean;
  /** ZIPs they buy in: inferred from deeds, or the ones they confirmed. */
  zips: string[];
  /** True when the buyer set this buy box themselves in Hestia. */
  confirmed?: boolean;
  /** What a confirmed buyer says they pay, per house. */
  priceMin?: number | null;
  priceMax?: number | null;
  purchases?: Pick<BuyerPurchase, "zip" | "saleDate" | "price" | "sqft" | "condition" | "parcels">[];
}

/** Fewest buyers and purchases before a bid is stated; under either, the bid is "unknown" and says why. */
export const BID_MIN_BUYERS = 3;
export const BID_MIN_BUYS = 5;

export interface StandingBid {
  status: "bid" | "unknown";
  zip: string;
  /** Active buyers with this ZIP in their buy box. */
  buyers: number;
  /** How many of them confirmed their buy box themselves. */
  confirmed: number;
  /** 25th to 75th percentile of what those buyers paid for as-is houses in the ZIP, last 12 months. */
  low: number | null;
  high: number | null;
  /** Purchases behind the range, and the newest one's date. */
  basis: number;
  newest: string | null;
  /** True when the range was scaled to the house's size ($/sq ft x sq ft); false when it is whole-house prices. */
  sized: boolean;
  line: string;
  /** Why there is no bid, when status is "unknown". */
  why?: string;
  source: string;
}

export const BID_NOTE = "What active buyers have been paying, from county deeds. Evidence of demand, not an offer or a promise to buy.";

/**
 * The standing bid on a house: the buyers who buy in its ZIP and the range they've paid for as-is houses there.
 * Only single-house, as-is purchases in the last 12 months count (a portfolio deed says nothing per house, and a
 * fixed-up purchase isn't what an investor pays). With the house's size and enough sized purchases, the range is
 * $/sq ft x the house's size; otherwise whole-house prices. A confirmed buyer's own range never widens the bid;
 * it only counts them as a buyer. Fewer than BID_MIN_BUYERS buyers or BID_MIN_BUYS purchases means "unknown".
 */
export function standingBid(house: { zip: string; sqft?: number | null }, buyers: BidBuyer[], today = new Date(), source = "county deed records"): StandingBid {
  const zip = house.zip;
  const since = today.getTime() - 366 * DAY;
  const fits = buyers.filter((b) => (b.active || b.confirmed) && b.zips.includes(zip));
  const buys = fits.flatMap((b) =>
    (b.purchases ?? []).filter((p) => {
      const t = Date.parse(p.saleDate);
      return p.zip === zip && p.price > 0 && (p.parcels ?? 1) === 1 && p.condition === "as-is" && t >= since && t <= today.getTime();
    }),
  );
  const confirmed = fits.filter((b) => b.confirmed).length;
  const base = { zip, buyers: fits.length, confirmed, basis: buys.length, newest: buys.map((p) => p.saleDate).sort().at(-1) ?? null, source };
  const none = (why: string): StandingBid => ({ ...base, status: "unknown", low: null, high: null, sized: false, why, line: why });
  if (fits.length === 0) return none(`No active cash buyers have ${zip} in their buy box yet.`);
  if (fits.length < BID_MIN_BUYERS) return none(`Only ${fits.length} active buyer${fits.length === 1 ? " buys" : "s buy"} in ${zip}: too few to state a bid.`);
  if (buys.length < BID_MIN_BUYS) return none(`${fits.length} active buyers buy in ${zip}, but only ${buys.length} recent as-is purchase${buys.length === 1 ? "" : "s"} to price from.`);

  const sizedBuys = buys.filter((p) => (p.sqft ?? 0) > 0);
  const sized = !!house.sqft && house.sqft > 0 && sizedBuys.length >= BID_MIN_BUYS;
  const values = sized ? sizedBuys.map((p) => (p.price / (p.sqft as number)) * (house.sqft as number)) : buys.map((p) => p.price);
  const low = round(quantile(values, 0.25));
  const high = Math.max(low, round(quantile(values, 0.75)));
  const range = low === high ? money(low) : `${money(low)} to ${money(high)}`;
  const who = `${fits.length} active cash buyers buy in ${zip}${confirmed ? ` (${confirmed} confirmed their buy box)` : ""}`;
  const basis = sized ? sizedBuys.length : buys.length;
  return {
    ...base,
    basis,
    status: "bid",
    low,
    high,
    sized,
    line: `${who}. They paid ${range} for as-is houses${sized ? " this size" : ""} there (${basis} purchases, newest ${monthYear(base.newest ?? "")}).`,
  };
}

/** Fewest purchases before a public page shows a ZIP's range (the same floor as the public market pages). */
export const BID_PUBLIC_MIN = 8;

export interface ZipBidPublic {
  zip: string;
  buyers: number;
  low: number | null;
  high: number | null;
  basis: number;
  newest: string | null;
  line: string;
}

/**
 * The ZIP-level version for public pages: counts and a range only, never a name, an address or a per-house
 * number (numbers go to sellers by phone only, after an approved max offer). The range is withheld under
 * BID_PUBLIC_MIN purchases so no single sale can be read back out of the page.
 */
export function zipBidPublic(zip: string, buyers: BidBuyer[], today = new Date()): ZipBidPublic {
  const b = standingBid({ zip }, buyers, today);
  const show = b.status === "bid" && b.basis >= BID_PUBLIC_MIN;
  const line = show
    ? `${b.buyers} active cash buyers bought as-is houses in ${zip} for ${money(b.low as number)} to ${money(b.high as number)} over the last 12 months (${b.basis} purchases).`
    : b.buyers > 0
      ? `${b.buyers} active cash buyer${b.buyers === 1 ? " buys" : "s buy"} in ${zip}. Not enough recent purchases to show a price range.`
      : `No active cash buyers found in ${zip} in county records yet.`;
  return { zip, buyers: b.buyers, low: show ? b.low : null, high: show ? b.high : null, basis: b.basis, newest: show ? b.newest : null, line };
}

/** What a buyer may save as their own buy box. Returns the cleaned box or the problem, in plain words. */
export interface ConfirmedBox {
  zips: string[];
  priceMin: number | null;
  priceMax: number | null;
  /** True: as-is houses. False: fixed up only. */
  asIs: boolean;
  /** How they close. */
  funds: "cash" | "hard_money" | "either";
}
export function cleanBox(input: { zips?: unknown; priceMin?: unknown; priceMax?: unknown; asIs?: unknown; funds?: unknown }): ConfirmedBox | { problem: string } {
  const raw = Array.isArray(input.zips) ? input.zips : String(input.zips ?? "").split(/[\s,;]+/);
  const zips = [...new Set(raw.map((z) => String(z).trim()).filter((z) => /^\d{5}$/.test(z)))];
  if (!zips.length) return { problem: "Add at least one 5-digit ZIP you buy in." };
  if (zips.length > 60) return { problem: "That's more than 60 ZIPs. Keep it to the ones you really buy in." };
  const num = (v: unknown) => (v === null || v === undefined || v === "" ? null : Math.round(Number(String(v).replace(/[$,\s]/g, ""))));
  const priceMin = num(input.priceMin), priceMax = num(input.priceMax);
  if ((priceMin !== null && !(priceMin >= 0)) || (priceMax !== null && !(priceMax > 0))) return { problem: "Prices need to be dollar amounts." };
  if (priceMin !== null && priceMax !== null && priceMin > priceMax) return { problem: "The lowest price is above the highest." };
  const funds = input.funds === "hard_money" || input.funds === "either" ? input.funds : "cash";
  return { zips, priceMin, priceMax, asIs: input.asIs !== false, funds };
}

// ---------------------------------------------------------------------------------------------------------------
// 2. Seller requests
// ---------------------------------------------------------------------------------------------------------------

/** Shown beside the box an owner ticks, and saved word for word with the request. Version it when it changes. */
export const SELLER_CONSENT_VERSION = "2026-12-18";
export const SELLER_CONSENT =
  "I own this house or have authority to sell it. I'm asking to be contacted about it by up to 3 local investors who use Acq.Desk, by the phone or email I gave, including by call or text. This is not a listing, an appraisal or an offer, and I'm not agreeing to sell. I can stop at any time by replying STOP or asking them to stop.";

export interface SellerRequestInput {
  name?: unknown;
  address?: unknown;
  zip?: unknown;
  email?: unknown;
  phone?: unknown;
  /** The owner ticked the consent box. */
  consent?: unknown;
  /** The consent version the page showed. */
  consentVersion?: unknown;
  note?: unknown;
}
export interface SellerRequestClean {
  name: string;
  address: string;
  zip: string;
  email: string | null;
  phone: string | null;
  note: string | null;
  consentText: string;
  consentVersion: string;
}

/** One "@", no spaces, a dot inside the domain. Written without a backtracking pattern, since the input is whatever a stranger typed. */
function isEmail(e: string): boolean {
  if (e.length > 160 || e.includes(" ") || e.includes("\t") || e.includes("\n") || e.includes("\r")) return false;
  const at = e.indexOf("@");
  if (at < 1 || at !== e.lastIndexOf("@")) return false;
  const domain = e.slice(at + 1);
  const dot = domain.lastIndexOf(".");
  return dot > 0 && dot < domain.length - 1;
}

/** Checks an owner's request. A request without the ticked, current consent is refused, never saved. */
export function cleanSellerRequest(input: SellerRequestInput): SellerRequestClean | { problem: string } {
  const name = String(input.name ?? "").trim().slice(0, 80);
  const address = String(input.address ?? "").trim().slice(0, 120);
  const zip = String(input.zip ?? "").trim();
  const email = String(input.email ?? "").trim().toLowerCase().slice(0, 160);
  const digits = String(input.phone ?? "").replace(/\D/g, "").replace(/^1(?=\d{10}$)/, "");
  if (name.length < 2) return { problem: "Tell us your name." };
  if (!/^\d+\s+\S/.test(address)) return { problem: "Type the house number and street, like 123 Main St." };
  if (!/^\d{5}$/.test(zip)) return { problem: "Type the 5-digit ZIP." };
  if (email && !isEmail(email)) return { problem: "That email doesn't look right." };
  if (digits && digits.length !== 10) return { problem: "Type a 10-digit phone number." };
  if (!email && !digits) return { problem: "Add an email or a phone number so an investor can reach you." };
  if (input.consent !== true) return { problem: "Tick the box to say you want local investors to contact you." };
  if (String(input.consentVersion ?? "") !== SELLER_CONSENT_VERSION) return { problem: "This page is out of date. Reload it and try again." };
  const note = String(input.note ?? "").trim().slice(0, 500) || null;
  return { name, address, zip, email: email || null, phone: digits ? `+1${digits}` : null, note, consentText: SELLER_CONSENT, consentVersion: SELLER_CONSENT_VERSION };
}

/** Most desks one owner's request goes to. The consent wording says "up to 3". */
export const SELLER_ROUTE_MAX = 3;

export interface RouteDesk {
  id: string;
  zips: string[];
  /** Paid, trialing or comped: only desks with working agents get requests. */
  hasAccess: boolean;
  /** When this desk last received a request (ISO), or null for never. */
  lastRoutedAt?: string | null;
}

/**
 * Which desks get an owner's request: those whose buy box covers the ZIP, the one that has waited longest first
 * (never-routed first, ties by id so it's stable), at most SELLER_ROUTE_MAX. No ranking by plan or price paid.
 */
export function routeSellerRequest(zip: string, desks: RouteDesk[], max = SELLER_ROUTE_MAX): string[] {
  return desks
    .filter((d) => d.hasAccess && d.zips.includes(zip))
    .sort((a, b) => (a.lastRoutedAt ?? "").localeCompare(b.lastRoutedAt ?? "") || a.id.localeCompare(b.id))
    .slice(0, Math.max(0, max))
    .map((d) => d.id);
}

// ---------------------------------------------------------------------------------------------------------------
// 3. Deal file
// ---------------------------------------------------------------------------------------------------------------

export interface DealFileLine {
  text: string;
  source?: string;
  date?: string;
}
export interface DealFileSection {
  key: "house" | "value" | "twins" | "bid" | "repairs" | "price" | "taxes" | "closing";
  title: string;
  ready: boolean;
  /** What's needed to make this section ready, when it isn't. */
  missing?: string;
  lines: DealFileLine[];
}
export interface DealFile {
  version: 1;
  madeOn: string;
  mode: "investor" | "wholesaler";
  sections: DealFileSection[];
  ready: number;
  total: number;
  missing: string[];
  /** Changes if any line changes: a lender can check the file they were sent is the one that was made. */
  fingerprint: string;
  note: string;
}

export interface DealFileInput {
  mode: "investor" | "wholesaler";
  address: string;
  zip: string;
  sqft?: number | null;
  yearBuilt?: number | null;
  value?: {
    low: number;
    high: number;
    confidence: "county-verified" | "thin";
    comps: { address: string; saleDate: string; price: number; sqft: number | null; miles?: number | null }[];
    source: string;
  } | null;
  twins?: DealTwin[];
  bid?: StandingBid | null;
  repairs?: { amount: number; level: "light" | "medium" | "heavy"; seen: boolean; math?: string } | null;
  /** The price the seller accepted (the deal is under contract). */
  contractPrice?: number | null;
  /** Wholesaler: whether the contract is assigned or double closed. */
  exit?: "assignment" | "double_close" | null;
  taxes?: { status: "current" | "behind" | "forfeited" | "unknown"; owed?: number | null; source?: string | null; checkedAt?: string | null } | null;
  titleCompany?: string | null;
  lender?: string | null;
  madeOn?: string;
}

const LEVEL = { light: "Light", medium: "Medium", heavy: "Full gut" } as const;

/** FNV-1a over the text, twice with different seeds: a short, stable fingerprint (a tamper check, not encryption). */
export function fingerprint(text: string): string {
  const run = (seed: number) => {
    let h = seed >>> 0;
    for (let i = 0; i < text.length; i++) {
      h ^= text.charCodeAt(i);
      h = Math.imul(h, 16777619) >>> 0;
    }
    return h.toString(16).padStart(8, "0");
  };
  return `${run(2166136261)}${run(1315423911)}`;
}

export const DEAL_FILE_NOTE =
  "Made by Hestia from public county records and what the user recorded. Not an appraisal, a title report, a contract or legal advice. Every number names its source; check them before you rely on them.";

/**
 * Builds the deal file. A section is ready only when the facts behind it exist: a value needs county-verified
 * comps, repairs need the house seen, the price needs an accepted contract, taxes need a recorded check, closing
 * needs a title company. Missing sections say what to do. No contract wording and no seller-facing number: the
 * file is for lenders, title companies and buyers, and only once the deal is under contract.
 */
export function buildDealFile(input: DealFileInput): DealFile {
  const madeOn = input.madeOn ?? isoDay(new Date());
  const sections: DealFileSection[] = [];
  const add = (s: DealFileSection) => sections.push(s);

  const facts = [input.sqft ? `${input.sqft.toLocaleString("en-US")} sq ft` : null, input.yearBuilt ? `built ${input.yearBuilt}` : null].filter(Boolean).join(", ");
  add({ key: "house", title: "The house", ready: !!input.sqft, missing: input.sqft ? undefined : "The county has no size on file for this house.", lines: [{ text: `${input.address}, ${input.zip}${facts ? ` (${facts})` : ""}`, source: input.value?.source ?? "county records" }] });

  const v = input.value;
  add({
    key: "value",
    title: "Fixed-up value",
    ready: !!v && v.confidence === "county-verified",
    missing: !v ? "No value yet: analyze the house first." : v.confidence === "thin" ? "The nearby sales are too few or disagree. Walk it or get photos, then re-check." : undefined,
    lines: v
      ? [
          { text: `${money(v.low)} to ${money(v.high)} fixed up, from ${v.comps.length} renovated county sale${v.comps.length === 1 ? "" : "s"} nearby.`, source: v.source },
          ...v.comps.slice(0, 6).map((c) => ({
            text: `${c.address}: sold ${money(c.price)}${c.sqft ? `, ${c.sqft.toLocaleString("en-US")} sq ft` : ""}${c.miles != null ? `, ${c.miles.toFixed(1)} mi` : ""}`,
            source: v.source,
            date: c.saleDate,
          })),
        ]
      : [],
  });

  const twins = input.twins ?? [];
  add({
    key: "twins",
    title: "Finished flips nearby",
    ready: twins.length > 0,
    missing: twins.length ? undefined : "No finished flips within a mile in the last 24 months.",
    lines: twins.length ? [...twins.map((t) => ({ text: `${t.address}: ${t.line}`, source: "county deed records", date: t.resoldDate })), { text: TWINS_NOTE }] : [],
  });

  const bid = input.bid;
  add({
    key: "bid",
    title: "Who buys here",
    ready: !!bid && bid.status === "bid",
    missing: !bid ? "Buyers haven't been profiled in this market yet." : bid.status === "unknown" ? bid.why : undefined,
    lines: bid ? [{ text: bid.line, source: bid.source, date: bid.newest ?? undefined }, { text: BID_NOTE }] : [],
  });

  const r = input.repairs;
  add({
    key: "repairs",
    title: "Repairs",
    ready: !!r && r.seen,
    missing: !r ? "No repair estimate yet." : r.seen ? undefined : "Priced as a full gut until someone has walked the house or has photos.",
    lines: r ? [{ text: `${money(r.amount)} (${LEVEL[r.level]}${r.math ? `: ${r.math}` : ""}). ${r.seen ? "The user has walked it or has photos." : "Not seen yet."}`, source: "the user's repair prices" }] : [],
  });

  const price = input.contractPrice ?? null;
  const exitLine = input.mode === "wholesaler" ? (input.exit === "double_close" ? " The wholesaler will double close." : input.exit === "assignment" ? " The contract will be assigned." : "") : "";
  add({
    key: "price",
    title: "Contract",
    ready: !!price && (input.mode === "investor" || !!input.exit),
    missing: !price ? "Not under contract yet: there's no accepted price." : input.mode === "wholesaler" && !input.exit ? "Say whether this is an assignment or a double close." : undefined,
    lines: price ? [{ text: `Seller accepted ${money(price)}.${exitLine}`, source: "recorded by the user" }] : [],
  });

  const t = input.taxes;
  const taxText = !t
    ? ""
    : t.status === "current"
      ? "Property taxes are current."
      : t.status === "behind"
        ? `Property taxes are behind${t.owed ? `: ${money(t.owed)} owed` : ""}.`
        : t.status === "forfeited"
          ? `The house is tax-forfeited${t.owed ? `: ${money(t.owed)} owed` : ""}.`
          : "The tax status couldn't be told from the county's site.";
  add({
    key: "taxes",
    title: "Taxes and liens",
    ready: !!t && t.status !== "unknown",
    missing: !t ? "Look the house up at the county treasurer and record what it shows." : t.status === "unknown" ? "The tax status is still unknown: ask the title company." : undefined,
    lines: t ? [{ text: taxText, source: t.source ?? "county treasurer", date: t.checkedAt ?? undefined }] : [],
  });

  add({
    key: "closing",
    title: "Closing",
    ready: !!input.titleCompany,
    missing: input.titleCompany ? undefined : "Pick the title company or attorney who will close it.",
    lines: [
      ...(input.titleCompany ? [{ text: `Title: ${input.titleCompany}.`, source: "recorded by the user" }] : []),
      ...(input.lender ? [{ text: `Lender: ${input.lender}.`, source: "recorded by the user" }] : []),
    ],
  });

  const missing = sections.filter((s) => !s.ready).map((s) => `${s.title}: ${s.missing}`);
  const canonical = JSON.stringify({ mode: input.mode, madeOn, sections: sections.map((s) => [s.key, s.ready, s.lines.map((l) => [l.text, l.source ?? "", l.date ?? ""])]) });
  return { version: 1, madeOn, mode: input.mode, sections, ready: sections.length - missing.length, total: sections.length, missing, fingerprint: fingerprint(canonical), note: DEAL_FILE_NOTE };
}

/** True when the lines of a file still match its fingerprint. */
export function dealFileIntact(file: DealFile): boolean {
  const canonical = JSON.stringify({ mode: file.mode, madeOn: file.madeOn, sections: file.sections.map((s) => [s.key, s.ready, s.lines.map((l) => [l.text, l.source ?? "", l.date ?? ""])]) });
  return fingerprint(canonical) === file.fingerprint;
}

/** A deal file can be shared only once the deal is under contract (the Buyer Engine's rule for anything that leaves the desk). */
export const DEAL_FILE_STAGES = ["under_contract", "marketing", "assigned", "at_title", "closed"] as const;
export const dealFileStageOk = (stage: string | null | undefined) => (DEAL_FILE_STAGES as readonly string[]).includes(String(stage ?? ""));

/** What a lender or title company may send back on a deal file. Terms only: Hestia never accepts or signs. */
export interface QuoteInput {
  kind?: unknown;
  company?: unknown;
  name?: unknown;
  email?: unknown;
  /** Lender: loan amount, rate %, points, months. Title: the closing fee. */
  amount?: unknown;
  rate?: unknown;
  points?: unknown;
  months?: unknown;
  fee?: unknown;
  note?: unknown;
}
export interface QuoteClean {
  kind: "lender" | "title";
  company: string;
  name: string;
  email: string;
  amount: number | null;
  rate: number | null;
  points: number | null;
  months: number | null;
  fee: number | null;
  note: string | null;
}
export function cleanQuote(input: QuoteInput): QuoteClean | { problem: string } {
  const kind = input.kind === "title" ? "title" : input.kind === "lender" ? "lender" : null;
  if (!kind) return { problem: "Say whether you're a lender or a title company." };
  const company = String(input.company ?? "").trim().slice(0, 100);
  const name = String(input.name ?? "").trim().slice(0, 80);
  const email = String(input.email ?? "").trim().toLowerCase().slice(0, 160);
  if (company.length < 2) return { problem: "Add your company's name." };
  if (name.length < 2) return { problem: "Add your name." };
  if (!isEmail(email)) return { problem: "Add a work email so they can answer you." };
  const num = (v: unknown) => (v === null || v === undefined || v === "" ? null : Number(String(v).replace(/[$,%\s]/g, "")));
  const amount = num(input.amount), rate = num(input.rate), points = num(input.points), months = num(input.months), fee = num(input.fee);
  for (const [label, n] of [["amount", amount], ["rate", rate], ["points", points], ["months", months], ["fee", fee]] as const) {
    if (n !== null && !(Number.isFinite(n) && n >= 0)) return { problem: `The ${label} needs to be a number.` };
  }
  if (kind === "lender") {
    if (!(amount && amount >= 1000)) return { problem: "Add the loan amount." };
    if (!(rate !== null && rate > 0 && rate <= 40)) return { problem: "Add the interest rate as a percent." };
    if (points !== null && points > 20) return { problem: "Points look too high. Check the number." };
    if (months !== null && (months < 1 || months > 480)) return { problem: "Add the term in months." };
  } else if (!(fee && fee > 0)) return { problem: "Add your closing fee." };
  return { kind, company, name, email, amount: amount ? Math.round(amount) : null, rate, points, months: months ? Math.round(months) : null, fee: fee ? Math.round(fee) : null, note: String(input.note ?? "").trim().slice(0, 600) || null };
}

/** Lender quotes side by side, cheapest first by first-year cost (interest for the shorter of the term or 12 months, plus points). */
export function quoteCost(q: Pick<QuoteClean, "kind" | "amount" | "rate" | "points" | "months" | "fee">): number | null {
  if (q.kind === "title") return q.fee;
  if (!q.amount || q.rate === null) return null;
  const m = Math.min(12, q.months ?? 12);
  return Math.round(q.amount * (q.rate / 100) * (m / 12) + q.amount * ((q.points ?? 0) / 100));
}
export function sortQuotes<T extends Pick<QuoteClean, "kind" | "amount" | "rate" | "points" | "months" | "fee">>(quotes: T[]): T[] {
  return [...quotes].sort((a, b) => a.kind.localeCompare(b.kind) || (quoteCost(a) ?? Infinity) - (quoteCost(b) ?? Infinity));
}

// ---------------------------------------------------------------------------------------------------------------
// 4. Track records
// ---------------------------------------------------------------------------------------------------------------

export interface TrackRecordInput {
  name: string;
  kind: BuyerKind;
  purchases: Pick<BuyerPurchase, "zip" | "saleDate" | "price" | "resoldAt" | "resoldPrice" | "parcels">[];
  /** All-time buys the scan counted (the purchases list holds only the newest). */
  buysTotal?: number;
  buys12m?: number;
}
export interface TrackRecord {
  name: string;
  /** Recorded purchases the county shows. */
  buys: number;
  buys12m: number;
  /** Houses bought and sold again. */
  resales: number;
  medianHoldDays: number | null;
  firstBuy: string | null;
  lastBuy: string | null;
  zips: string[];
  /** "Closes", "Closes often" or "New": words, not a score. */
  standing: "new" | "closes" | "closes_often";
  lines: string[];
  source: string;
  asOf: string;
}

export const TRACK_RECORD_NOTE = "From recorded deeds only. It shows what closed, not what fell through, and a company can buy under more than one name.";

/**
 * What the county's deeds show a buyer has closed. People with fewer than 3 purchases get no record (they may
 * simply have bought a home), matching the Buyer Engine's rule.
 */
export function trackRecord(b: TrackRecordInput, today = new Date(), source = "county deed records"): TrackRecord | null {
  const list = b.purchases.filter((p) => p.price > 0 && !Number.isNaN(Date.parse(p.saleDate)));
  const buys = Math.max(b.buysTotal ?? 0, list.length);
  if (b.kind === "person" && buys < 3) return null;
  if (!buys) return null;
  const since = today.getTime() - 366 * DAY;
  const buys12m = Math.max(b.buys12m ?? 0, list.filter((p) => Date.parse(p.saleDate) >= since).length);
  const holds = list
    .filter((p) => p.resoldAt && (p.parcels ?? 1) === 1)
    .map((p) => (Date.parse(p.resoldAt as string) - Date.parse(p.saleDate)) / DAY)
    .filter((d) => d > 0 && d < 5 * 365);
  const dates = list.map((p) => p.saleDate).sort();
  const zipCount = new Map<string, number>();
  for (const p of list) if (p.zip) zipCount.set(p.zip, (zipCount.get(p.zip) ?? 0) + 1);
  const zips = [...zipCount].sort((a, c) => c[1] - a[1] || a[0].localeCompare(c[0])).slice(0, 5).map(([z]) => z);
  const medianHoldDays = holds.length >= 2 ? Math.round(quantile(holds, 0.5)) : null;
  const standing: TrackRecord["standing"] = buys12m >= 6 ? "closes_often" : buys12m >= 2 ? "closes" : "new";
  const lines = [
    `${buys} recorded purchase${buys === 1 ? "" : "s"}${dates[0] ? ` since ${monthYear(dates[0])}` : ""}; ${buys12m} in the last 12 months.`,
    holds.length ? `${holds.length} bought and sold again${medianHoldDays ? `, typically after ${months(medianHoldDays)}` : ""}.` : "No resales recorded yet.",
    ...(zips.length ? [`Buys mostly in ${zips.slice(0, 3).join(", ")}.`] : []),
    ...(dates.length ? [`Last purchase recorded ${monthYear(dates.at(-1) as string)}.`] : []),
  ];
  return { name: b.name, buys, buys12m, resales: holds.length, medianHoldDays, firstBuy: dates[0] ?? null, lastBuy: dates.at(-1) ?? null, zips, standing, lines, source, asOf: isoDay(today) };
}

export const STANDING_LABEL: Record<TrackRecord["standing"], string> = { new: "New here", closes: "Closes", closes_often: "Closes often" };

/**
 * A desk's own record: deals it marked closed in Acq.Desk. Recorded by the user, so it's labeled that way and
 * never called county-verified. Wholesale assignments usually leave no deed in the wholesaler's name.
 */
export function deskRecord(closed: { closedAt: string | null }[], today = new Date()): { closed: number; closed12m: number; line: string; source: string } {
  const dated = closed.filter((d) => d.closedAt && !Number.isNaN(Date.parse(d.closedAt)));
  const since = today.getTime() - 366 * DAY;
  const closed12m = dated.filter((d) => Date.parse(d.closedAt as string) >= since).length;
  const n = dated.length;
  return {
    closed: n,
    closed12m,
    line: n ? `${n} deal${n === 1 ? "" : "s"} marked closed on Acq.Desk; ${closed12m} in the last 12 months.` : "No deals marked closed on Acq.Desk yet.",
    source: "recorded by the user on Acq.Desk",
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Buyers and lenders without an Acq.Desk account
// ---------------------------------------------------------------------------------------------------------------

/** An email address worth sending one confirmation to, lowercased; null when it isn't one. */
export function cleanEmail(v: unknown): string | null {
  const e = String(v ?? "").trim().toLowerCase();
  return isEmail(e) ? e : null;
}

/**
 * The one email Hestia sends to someone without an account: a link that proves the address is theirs. Sent only to
 * the address typed into the form, once per request. Nothing else is ever emailed to a buyer or a lender from here.
 */
export function confirmEmail(kind: "buyer" | "lender", link: string): { subject: string; text: string } {
  const what = kind === "buyer" ? "your buy box" : "your listing as a lender or title company";
  const then = kind === "buyer"
    ? "Once you confirm, you count as a cash buyer in the ZIPs you chose. You're counted, never listed, and nobody is given your name or email."
    : "Once you confirm, your listing waits for a person at Acq.Desk to check it. After that you can see the deals investors have opened to lenders in your states.";
  return {
    subject: kind === "buyer" ? "Confirm your buy box on Hestia" : "Confirm your Hestia listing",
    text: `Someone, hopefully you, asked to save ${what} on Hestia, the market behind Acq.Desk.\n\nConfirm it here:\n${link}\n\n${then}\n\nKeep this email: the link is also how you change or remove it later. If you didn't ask for this, ignore it and nothing is saved.\n\nAcq.Desk · hello@acqdesk.app`,
  };
}

// a plain string, so bundles that never list a lender don't carry it (a top-level Set can't be tree-shaken)
const STATES = " AL AK AZ AR CA CO CT DE DC FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY ";
const isState = (x: string) => /^[A-Z]{2}$/.test(x) && STATES.includes(` ${x} `);

export interface FunderInput {
  kind?: unknown;
  company?: unknown;
  name?: unknown;
  email?: unknown;
  states?: unknown;
  loanMin?: unknown;
  loanMax?: unknown;
  note?: unknown;
}
export interface FunderClean {
  kind: "lender" | "title";
  company: string;
  name: string;
  email: string;
  /** Two-letter states they lend or close in. */
  states: string[];
  loanMin: number | null;
  loanMax: number | null;
  note: string | null;
}

/** Checks a lender's or title company's listing. */
export function cleanFunder(input: FunderInput): FunderClean | { problem: string } {
  const kind = input.kind === "title" ? "title" : input.kind === "lender" ? "lender" : null;
  if (!kind) return { problem: "Say whether you're a lender or a title company." };
  const company = String(input.company ?? "").trim().slice(0, 100);
  const name = String(input.name ?? "").trim().slice(0, 80);
  const email = cleanEmail(input.email);
  if (company.length < 2) return { problem: "Add your company's name." };
  if (name.length < 2) return { problem: "Add your name." };
  if (!email) return { problem: "Add a work email." };
  const raw = Array.isArray(input.states) ? input.states : String(input.states ?? "").split(/[\s,;]+/);
  const states = [...new Set(raw.map((x) => String(x).trim().toUpperCase()).filter(isState))];
  if (!states.length) return { problem: "Add at least one state you work in, like MI or OH." };
  const num = (v: unknown) => (v === null || v === undefined || v === "" ? null : Math.round(Number(String(v).replace(/[$,\s]/g, ""))));
  const loanMin = kind === "lender" ? num(input.loanMin) : null;
  const loanMax = kind === "lender" ? num(input.loanMax) : null;
  if ((loanMin !== null && !(loanMin >= 0)) || (loanMax !== null && !(loanMax > 0))) return { problem: "Loan sizes need to be dollar amounts." };
  if (loanMin !== null && loanMax !== null && loanMin > loanMax) return { problem: "The smallest loan is above the largest." };
  return { kind, company, name, email, states, loanMin, loanMax, note: String(input.note ?? "").trim().slice(0, 600) || null };
}

/**
 * Whether a listed lender or title company sees a deal file in their inbox: their email is confirmed, a person at
 * Acq.Desk approved the listing, they aren't paused, the desk opened this file to lenders, and the house is in one
 * of their states. A lender's loan range, when given, must cover the contract price.
 */
export function funderSees(
  f: { kind: "lender" | "title"; states: string[]; confirmed: boolean; approved: boolean; paused?: boolean; loanMin?: number | null; loanMax?: number | null },
  file: { open: boolean; state: string | null; contractPrice?: number | null },
): boolean {
  if (!f.confirmed || !f.approved || f.paused || !file.open || !file.state || !f.states.includes(file.state)) return false;
  if (f.kind === "lender" && file.contractPrice) {
    if (f.loanMin != null && file.contractPrice < f.loanMin) return false;
    if (f.loanMax != null && file.contractPrice > f.loanMax) return false;
  }
  return true;
}

/** What a desk agrees to when it opens a deal file to listed lenders. Shown beside the switch. */
export const OPEN_TO_LENDERS_NOTE =
  "Opening this file lets lenders and title companies that Acq.Desk has checked, in this house's state, see the whole file: the address, the accepted price and every number in it. They can send terms. Nothing is agreed until you choose one and sign with them. You can close it again at any time.";

/**
 * When a buyer who confirmed their own buy box is the same company as a buyer found in the deeds (their claim was
 * checked by a person), count them once: the deed buyer is marked confirmed instead of adding a second buyer.
 */
export function mergeConfirmed(deed: BidBuyer[], confirmed: (BidBuyer & { claimKey?: string | null; claimVerified?: boolean })[]): BidBuyer[] {
  const out = deed.map((b) => ({ ...b }));
  for (const c of confirmed) {
    const same = c.claimVerified && c.claimKey ? out.find((b) => b.key === c.claimKey) : undefined;
    if (same) {
      same.confirmed = true;
      same.zips = [...new Set([...same.zips, ...c.zips])];
    } else out.push({ key: c.key, active: c.active, zips: c.zips, confirmed: true, priceMin: c.priceMin, priceMax: c.priceMax });
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------------------
// The switches
// ---------------------------------------------------------------------------------------------------------------

/** Parts of Hestia that reach the public or outside parties. Each stays off until Elijah switches it on (`app_config.hestia_live`). */
export const HESTIA_PARTS = ["bids", "sellers", "files", "quotes", "records", "buyers", "lenders"] as const;
export type HestiaPart = (typeof HESTIA_PARTS)[number];

/** Reads `app_config.hestia_live` ("bids,files"). Unknown words are ignored; empty means everything is off. */
export function hestiaLive(value: string | null | undefined): Set<HestiaPart> {
  const on = new Set<HestiaPart>();
  for (const w of String(value ?? "").split(/[\s,]+/)) if ((HESTIA_PARTS as readonly string[]).includes(w)) on.add(w as HestiaPart);
  // quotes and the lender inbox both work through deal files, so neither can be on without files
  if (!on.has("files")) {
    on.delete("quotes");
    on.delete("lenders");
  }
  return on;
}
