import { cityForZip } from "./place";
import { wholesaleRuleLine } from "./wholesaleRules";
import { VALUE_DEFAULTS } from "./valuation";
// What the background agents decide, as pure functions (the `agents` Edge Function does the I/O).
// Agents find, price, match, draft and remind. Nothing here sends, signs or spends.
import { estimateRehab, maxOffer, roundDown } from "./offer";
import type { BuyBox, DealAnswer, Mode } from "./types";

const money = (n: number) => "$" + Math.round(n).toLocaleString("en-US");
const k = (n: number) => (n >= 1000 ? `$${Math.round(n / 1000)}k` : money(n));

export type AgentName = "scout" | "pricer" | "offer" | "matchmaker" | "envoy" | "logger" | "auditor" | "closer";

/** The numbers a buy-box check needs (from a fresh valuation, or saved on a lead). */
export interface LeadNumbers {
  maxOffer: number;
  comps: number;
  sqft: number;
  yearBuilt?: number | null;
  /** With these, a house at $0 only because it's priced as a full gut still fits when medium repairs would leave an offer. */
  lowArv?: number | null;
  rehab?: number | null;
}

/** Does a house fit the user's buy box? */
export function fitsBuyBox(n: LeadNumbers, box: BuyBox): { fits: boolean; why: string } {
  const max = n.maxOffer;
  if (max <= 0 && box.mediumPerSqft && box.rehabPerSqft && n.lowArv != null && n.rehab) {
    // nobody has seen it: at medium repairs there may be a deal, so it is one to go and see (Dec 30, unseen.ts)
    const mid = maxOffer(n.lowArv, roundDown((n.rehab * box.mediumPerSqft) / box.rehabPerSqft, 500), box).maxOffer;
    if (mid > 0) {
      const rest = fitsBuyBox({ maxOffer: mid, comps: n.comps, sqft: n.sqft, yearBuilt: n.yearBuilt }, box);
      return rest.fits ? { fits: true, why: `See it first: nothing left if it needs a full gut, about ${money(mid)} with medium repairs` } : rest;
    }
  }
  if (max <= 0) return { fits: false, why: box.mode === "homebuyer" ? "Repairs eat the whole value" : box.mode === "wholesaler" ? "Repairs and your fee eat the whole margin" : "Repairs eat the whole margin at your MAO %" };
  if (n.comps < 2) return { fits: false, why: "Too few renovated sales to trust the value" };
  if (n.sqft > 4000) return { fits: false, why: "Bigger than the single-family homes the value is based on" };
  if (box.sqftMin != null && n.sqft < box.sqftMin) return { fits: false, why: `${n.sqft.toLocaleString("en-US")} sq ft is under your ${box.sqftMin.toLocaleString("en-US")} sq ft minimum` };
  if (box.sqftMax != null && n.sqft > box.sqftMax) return { fits: false, why: `${n.sqft.toLocaleString("en-US")} sq ft is over your ${box.sqftMax.toLocaleString("en-US")} sq ft maximum` };
  if (box.yearBuiltMin != null && n.yearBuilt && n.yearBuilt < box.yearBuiltMin) return { fits: false, why: `Built in ${n.yearBuilt}, before ${box.yearBuiltMin}` };
  if (box.priceMin != null && max < box.priceMin) return { fits: false, why: `Max offer ${money(max)} is under your ${money(box.priceMin)} minimum` };
  if (box.priceMax != null && max > box.priceMax) return { fits: false, why: `Max offer ${money(max)} is over your ${money(box.priceMax)} limit` };
  return { fits: true, why: `Max offer ${money(max)} fits your buy box` };
}

/** Does a priced lead fit the user's buy box? */
export function leadVerdict(a: DealAnswer, box: BuyBox): { fits: boolean; why: string } {
  return fitsBuyBox({ maxOffer: a.offer.maxOffer, comps: a.valuation.renovatedComps.length, sqft: a.subject.sqft, yearBuilt: a.subject.yearBuilt, lowArv: a.valuation.lowArv, rehab: a.offer.rehab }, box);
}

/** The buy-box settings saved on a profile (snake_case columns). */
export interface BuyBoxProfile {
  strategy?: string | null;
  mode?: string | null;
  buyer_percent_of_arv?: number | string | null;
  min_fee?: number | null;
  price_min?: number | null;
  price_max?: number | null;
  max_budget?: number | null;
  sqft_min?: number | null;
  sqft_max?: number | null;
  year_built_min?: number | null;
  rehab_light?: number | null;
  rehab_medium?: number | null;
  rehab_heavy?: number | null;
}

const opt = (v: number | null | undefined) => (v == null || !(Number(v) > 0) ? undefined : Number(v));

/**
 * Repairs are priced as a full gut until the user has walked the house or has photos (from the retired desk;
 * Elijah Dec 7). The user sets light or medium on the deal once they've seen it (engine rehabCondition.ts).
 */
export const DEFAULT_REPAIR_LEVEL = "heavy" as const;

/** One buy box from a profile: the agents, the search and the Buy box screen all use this. */
export function boxFromProfile(p: BuyBoxProfile, level: "light" | "medium" | "heavy" = DEFAULT_REPAIR_LEVEL): BuyBox {
  const rates = { light: p.rehab_light ?? 25, medium: p.rehab_medium ?? 40, heavy: p.rehab_heavy ?? 60 };
  const mode: Mode = p.mode === "homebuyer" || p.mode === "wholesaler" ? p.mode : "investor";
  const strategy = mode === "wholesaler" ? "wholesale" : p.strategy === "flip" || p.strategy === "rental" ? p.strategy : "flip";
  // Homebuyers (Elijah, Dec 22): the lightest level is a move-in ready home, so nothing comes off for repairs.
  if (mode === "homebuyer") rates.light = 0;
  return {
    strategy,
    mode,
    buyerPercentOfArv: Number(p.buyer_percent_of_arv) || 0.7,
    minFee: p.min_fee ?? 10000,
    priceMin: opt(p.price_min),
    priceMax: opt(p.price_max),
    maxBudget: opt(p.max_budget),
    sqftMin: opt(p.sqft_min),
    sqftMax: opt(p.sqft_max),
    yearBuiltMin: opt(p.year_built_min),
    rehabPerSqft: rates[level],
    rehabLevel: level,
    ...(level === "heavy" && mode !== "homebuyer" ? { mediumPerSqft: rates.medium } : {}),
  };
}

/** One line for the activity feed when Analyst values a lead. */
export function pricedLine(address: string, a: DealAnswer): string {
  return valuedLine(address, a.valuation.lowArv, a.valuation.highArv, a.valuation.renovatedComps.length, a.offer.rehab, a.offer.maxOffer);
}

function valuedLine(address: string, lowArv: number, highArv: number, n: number, rehab: number, max: number): string {
  return `Valued ${address}: fixed-up ${k(lowArv)}–${k(highArv)} from ${n} renovated county sale${n === 1 ? "" : "s"}, repairs about ${k(rehab)}, max offer ${money(max)}`;
}

/**
 * A house's value, worked out once from county sales and shared by every account (table `parcel_values`).
 * The value doesn't depend on anyone's buy box; repairs, MAO and fit do, so each account applies its own (offerFromShared).
 */
export interface SharedValue {
  address: string;
  zip: string;
  sqft: number;
  yearBuilt?: number | null;
  lowArv: number;
  highArv: number;
  comps: number;
  /** Market evidence only: recent nearby investor buyers and the most active one. */
  buyersNearby: number;
  topBuyer: string | null;
}

/** The shareable part of a full answer. */
export function sharedFromAnswer(a: DealAnswer): SharedValue {
  const nearby = a.buyers.filter((b) => (b.purchasesWithinMile ?? b.purchasesNearby) > 0);
  return {
    address: a.subject.address,
    zip: a.subject.zip,
    sqft: a.subject.sqft,
    yearBuilt: a.subject.yearBuilt ?? null,
    lowArv: a.valuation.lowArv,
    highArv: a.valuation.highArv,
    comps: a.valuation.renovatedComps.length,
    buyersNearby: nearby.length,
    topBuyer: nearby[0]?.name ?? null,
  };
}

/** One account's numbers from a shared value: repairs at its own rate, its max offer, and its buy-box fit. Pure math, no county calls. */
export function offerFromShared(v: SharedValue, box: BuyBox): { rehab: number; maxOffer: number; fee: number; fits: boolean; why: string; line: string } {
  const rehab = estimateRehab({ address: v.address, zip: v.zip, sqft: v.sqft, yearBuilt: v.yearBuilt ?? undefined }, box.rehabPerSqft ?? 40);
  const o = maxOffer(v.lowArv, rehab, box);
  const verdict = fitsBuyBox({ maxOffer: o.maxOffer, comps: v.comps, sqft: v.sqft, yearBuilt: v.yearBuilt, lowArv: v.lowArv, rehab }, box);
  return { rehab, maxOffer: o.maxOffer, fee: o.fee, ...verdict, line: valuedLine(v.address, v.lowArv, v.highArv, v.comps, rehab, o.maxOffer) };
}

/** Facts about a deal that the Closer, Envoy, Matchmaker and Auditor checks need. */
export interface DealFacts {
  id: string;
  address: string;
  stage: string;
  /** When the deal entered its current stage (ISO). */
  stageAt: string;
  contractPath: string | null;
  maxOffer: number | null;
  offerPrice: number | null;
  contractPrice: number | null;
  assignmentPrice: number | null;
  assignedBuyer: string | null;
  partyRoles: string[];
  hasCampaign: boolean;
  /** The account's mode. Wholesalers get the buyer and assignment reminders; leave it out for investor behavior. */
  mode?: Mode;
}

/** A reminder an agent puts in "Due today". `key` keeps it from ever being added twice. */
export interface AgentTask {
  key: string;
  agent: AgentName;
  body: string;
  dueInDays: number;
}

const daysSince = (iso: string, now: Date) => Math.floor((now.getTime() - new Date(iso).getTime()) / 86_400_000);

/** The reminders a deal needs right now. */
export function dealTasks(d: DealFacts, now = new Date()): AgentTask[] {
  const t: AgentTask[] = [];
  const age = daysSince(d.stageAt, now);
  const a = d.address;
  if (d.stage === "offer_sent" && age >= 3)
    t.push({ key: `seller-followup:${d.id}`, agent: "envoy", body: `Follow up with the seller on ${a}: your offer went out ${age} days ago`, dueInDays: 0 });
  if (d.mode === "wholesaler") return [...t, ...wholesaleTasks(d, age), ...overMax(d)];
  // Investor and homebuyer (Agent Re-point Spec): no marketing to buyers, no assignment. "marketing" and "assigned" are wholesaler stages; here they read as accepted.
  const accepted = d.stage === "under_contract" || d.stage === "marketing" || d.stage === "assigned";
  if ((accepted || d.stage === "at_title") && !d.partyRoles.includes("title") && !d.partyRoles.includes("attorney"))
    t.push({ key: `title:${d.id}`, agent: "closer", body: `Add your title company or attorney for ${a} so they can prepare the purchase agreement`, dueInDays: 0 });
  if ((accepted && age >= 30) || (d.stage === "at_title" && age >= 21))
    t.push({ key: `closing:${d.id}`, agent: "closer", body: `${a} has been ${d.stage === "at_title" ? "at title" : "under contract"} ${age} days: confirm the closing date`, dueInDays: 0 });
  return [...t, ...overMax(d)];
}

function overMax(d: DealFacts): AgentTask[] {
  return d.offerPrice != null && d.maxOffer != null && d.maxOffer > 0 && d.offerPrice > d.maxOffer
    ? [{ key: `over-max:${d.id}`, agent: "auditor", body: `Your offer on ${d.address} (${money(d.offerPrice)}) is above the max offer (${money(d.maxOffer)})`, dueInDays: 0 }]
    : [];
}

/** Wholesaler deals: get it to buyers, find one, assign through title. Nothing here texts anyone; it reminds the user. */
function wholesaleTasks(d: DealFacts, age: number): AgentTask[] {
  const t: AgentTask[] = [];
  const a = d.address;
  const signed = d.stage === "under_contract" || d.stage === "marketing" || d.stage === "assigned";
  if (signed && !d.partyRoles.includes("title") && !d.partyRoles.includes("attorney"))
    t.push({ key: `title:${d.id}`, agent: "closer", body: `Add your title company or attorney for ${a} so they can handle the purchase agreement and the assignment`, dueInDays: 0 });
  if (d.stage === "under_contract" && !d.hasCampaign && age >= 1)
    t.push({ key: `market:${d.id}`, agent: "matchmaker", body: `Get ${a} in front of your buyers: open the deal and tap TEXT MY BUYERS (you approve every text)`, dueInDays: 0 });
  if ((d.stage === "under_contract" || d.stage === "marketing") && !d.assignedBuyer && age >= 7)
    t.push({ key: `no-buyer:${d.id}`, agent: "matchmaker", body: `No buyer yet on ${a} after ${age} days: call the investors who bought closest, or check your price`, dueInDays: 0 });
  if (d.stage === "assigned" && age >= 21)
    t.push({ key: `closing:${d.id}`, agent: "closer", body: `${a} was assigned ${age} days ago: confirm the closing date with title`, dueInDays: 0 });
  return t;
}

/** Checks on the user's contacts. */
export function networkTasks(contacts: { opted_in: boolean; phone: string | null; do_not_contact: boolean }[]): AgentTask[] {
  const noPhone = contacts.filter((c) => c.opted_in && !c.do_not_contact && !c.phone).length;
  return noPhone
    ? [{ key: "optin-nophone", agent: "auditor", body: `${noPhone} contact${noPhone === 1 ? " is" : "s are"} marked "Texts OK" but ${noPhone === 1 ? "has" : "have"} no phone number`, dueInDays: 0 }]
    : [];
}

/** The text blast Matchmaker drafts for a deal (the user reviews it; "Reply STOP" is added on send). */
export function buyerBlast(d: { address: string; zip: string | null; sqft: number | null; arvLow: number | null; arvHigh: number | null; rehab: number | null; price: number; link: string | null }): string {
  return [
    "Off-market house you may want:",
    `${[d.address, cityForZip(d.zip)].filter(Boolean).join(", ")}${d.zip ? ` ${d.zip}` : ""}.${d.sqft ? ` ${d.sqft.toLocaleString("en-US")} sq ft.` : ""}`,
    d.arvLow != null && d.arvHigh != null ? `Fixed-up value ${money(d.arvLow)}–${money(d.arvHigh)}, based on recent county sales.` : "",
    d.rehab != null ? `Repairs: about ${money(d.rehab)}.` : "",
    `Your price: ${money(d.price)}.`,
    "I don't own it: I have it under contract, and it closes through a title company.",
    d.link ? `Photos and details: ${d.link}` : "",
    "Want to walk it? Just reply here.",
  ]
    .filter(Boolean)
    .join("\n");
}

/** Logger's morning brief. `counts` is events per agent in the last 24 hours. */
export function morningBrief(counts: Partial<Record<AgentName, number>>, newLeads: number, fits: number, dueToday: number, drafts: number): string {
  const parts: string[] = [];
  if (newLeads) parts.push(`Scout found ${newLeads} new lead${newLeads === 1 ? "" : "s"}`);
  if (counts.pricer) parts.push(`Analyst valued ${counts.pricer}${fits ? ` (${fits} fit your buy box)` : ""}`);
  if (counts.matchmaker) parts.push(`Matchmaker made ${counts.matchmaker} buyer match${counts.matchmaker === 1 ? "" : "es"}`);
  if (drafts) parts.push(`${drafts} draft${drafts === 1 ? "" : "s"} waiting for your OK`);
  if (dueToday) parts.push(`${dueToday} task${dueToday === 1 ? "" : "s"} due today`);
  return parts.length ? `Morning brief: ${parts.join(", ")}.` : "Morning brief: a quiet night. Your agents are watching your markets.";
}

/** One step on Closer's closing checklist. Closer never drafts contracts: the title company or attorney does. */
export interface ChecklistItem {
  /** Stable id, so a step is never added twice to the same deal. */
  key: string;
  body: string;
  /** Days after the offer is accepted. */
  dueInDays: number;
}

/**
 * Closer's handoff checklist, made when the user marks an offer accepted (Agent Re-point Spec: checklist only,
 * both modes). General steps only: no legal, tax or lending advice, and every state-specific question goes to
 * the user's title company or attorney.
 */
export function closingChecklist(mode: Mode, state: string | null | undefined): ChecklistItem[] {
  const st = (state ?? "").trim().toUpperCase();
  const where = /^[A-Z]{2}$/.test(st) ? st : "your state";
  const common: ChecklistItem[] = [
    { key: "title", body: "Send the accepted offer to your title company or real estate attorney and ask them to prepare the purchase agreement", dueInDays: 0 },
    { key: "earnest", body: "Deliver the earnest money the way the purchase agreement says, and keep the receipt", dueInDays: 2 },
    { key: "inspect", body: "Book the inspection or walkthrough inside the inspection period in your agreement", dueInDays: 3 },
    { key: "liens", body: "Ask title for the title commitment: back taxes, liens, water bills and anything else that must be paid at closing", dueInDays: 7 },
    { key: "insure", body: "Get a homeowners insurance quote that starts on the closing date", dueInDays: 10 },
    { key: "state", body: `Ask your title company or attorney what ${where} requires before closing (disclosures, certificates, transfer taxes)`, dueInDays: 10 },
    { key: "date", body: "Confirm the closing date, time and the exact funds to bring with title", dueInDays: 14 },
    { key: "walk", body: "Do a final walkthrough the day before closing", dueInDays: 21 },
  ];
  const byDay = (l: ChecklistItem[]) => l.map((x, n) => ({ x, n })).sort((p, q) => p.x.dueInDays - q.x.dueInDays || p.n - q.n).map((p) => p.x);
  if (mode === "wholesaler")
    return byDay([
      { key: "title", body: "Send the signed contract to your title company or real estate attorney and ask whether it lets you assign it or needs a double close", dueInDays: 0 },
      common[1],
      { key: "state", body: `Ask your title company or attorney what ${where} requires to wholesale (license, disclosures to the seller and the buyer)${wholesaleRuleLine(st) ? `. What we know: ${wholesaleRuleLine(st)}` : ""}`, dueInDays: 1 },
      { key: "market", body: "Text the deal to your opted-in buyers from the deal screen (TEXT MY BUYERS); you approve every text", dueInDays: 1 },
      { key: "show", body: "Set walkthroughs for interested buyers inside your inspection period", dueInDays: 3 },
      { key: "buyer", body: "Pick your buyer, collect their deposit and have title prepare the assignment", dueInDays: 7 },
      common[3],
      { key: "date", body: "Confirm the closing date with title, the seller and your buyer, and your assignment fee on the settlement statement", dueInDays: 14 },
    ]);
  if (mode === "homebuyer")
    return byDay([
      ...common.slice(0, 2),
      { key: "lender", body: "Send the accepted offer to your lender so they can start the appraisal and your loan file", dueInDays: 1 },
      ...common.slice(2),
      { key: "rep", body: "Buying without an agent? Ask a real estate attorney or your title company to go through the purchase agreement with you before you sign anything", dueInDays: 0 },
      { key: "ask", body: "Questions to ask your agent or attorney: what can I still back out of, what does my inspection cover, and what happens if the appraisal comes in low?", dueInDays: 3 },
    ]);
  return byDay([
    ...common.slice(0, 3),
    { key: "funds", body: "Line up your cash or lender for closing and your repair budget", dueInDays: 5 },
    ...common.slice(3),
  ]);
}

/**
 * What a deal is worth to the user at the price they're paying.
 * Investor: projected profit: what's left of the MAO % cushion at this price (fixed-up value x MAO % − repairs − price).
 * At the max offer it is $0 by design; the profit is in the cushion the MAO % leaves for selling and holding costs.
 * Homebuyer: how far under fair value (fixed-up value − repairs) the price is.
 * Wholesaler: the assignment fee = the buyer's price − the contract price. Before a buyer is found, the buyer's price is
 * what a cash buyer pays (fixed-up value x MAO % − repairs), so the fee shown is projected.
 */
export function dealUpside(
  d: { arvLow: number | null; rehab: number | null; price: number | null; buyerPrice?: number | null; pct?: number | null },
  mode: Mode,
): { label: string; amount: number } | null {
  if (mode === "wholesaler") {
    if (d.price == null) return null;
    if (d.buyerPrice != null) return { label: "Assignment fee", amount: d.buyerPrice - d.price };
    if (d.arvLow == null) return null;
    const buyer = roundDown(d.arvLow * (d.pct || 0.7) - (d.rehab ?? 0));
    return { label: "Projected fee", amount: buyer - d.price };
  }
  if (d.arvLow == null || d.price == null) return null;
  if (mode === "homebuyer") {
    const room = d.arvLow - (d.rehab ?? 0) - d.price;
    return { label: room >= 0 ? "Under fair value by" : "Over fair value by", amount: Math.abs(room) };
  }
  // investor: room under the MAO % line (which already leaves a cushion for selling, holding and financing costs)
  const line = roundDown(d.arvLow * (d.pct || 0.7) - (d.rehab ?? 0));
  return { label: "Projected profit", amount: line - d.price };
}

/** Same calendar month in the timezone of `now` (the viewer's clock). Year is part of the check. */
export function sameCalendarMonth(iso: string | null | undefined, now: Date): boolean {
  if (!iso) return false;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return false;
  return d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth();
}

export type Verdict = "GO" | "VERIFY" | "PASS";

/**
 * Analyst's verdict (Agent Re-point Spec). VERIFY when the county data is too thin to trust (under 3 renovated
 * sales, or none at all): no offer number goes out until the user has checked the house. PASS when repairs
 eat the whole value at the user's MAO %.
 */
export function analystVerdict(n: { comps: number | null | undefined; maxOffer: number | null | undefined; spread?: number | null; /** An unseen house's max offer with medium repairs (unseen.ts). */ ifMedium?: number | null }): { verdict: Verdict; why: string } {
  if (n.comps == null && n.maxOffer != null) return { verdict: "VERIFY", why: "The county sales behind this value aren't attached yet" };
  const comps = n.comps ?? 0;
  if (!comps) return { verdict: "VERIFY", why: "No renovated county sales to value it from yet" };
  if (n.maxOffer != null && n.maxOffer <= 0 && (n.ifMedium ?? 0) > 0)
    return { verdict: "VERIFY", why: `Nothing left to offer if it needs a full gut, about ${money(n.ifMedium!)} with medium repairs` };
  if (n.maxOffer != null && n.maxOffer <= 0) return { verdict: "PASS", why: "Repairs eat the whole value at your numbers" };
  if (comps < 3) return { verdict: "VERIFY", why: `Only ${comps} renovated county sale${comps === 1 ? "" : "s"} nearby; walk it or get photos before you offer` };
  // the nearby flips disagree too much to trust one number (RE-Bench: error doubles past this spread)
  if (n.spread != null && n.spread > VALUE_DEFAULTS.maxSpread)
    return { verdict: "VERIFY", why: `The ${comps} nearby renovated sales disagree (the top quarter sold for ${n.spread.toFixed(1)}x the bottom quarter per sq ft); walk it or get photos before you offer` };
  return { verdict: "GO", why: `${comps} renovated county sales back the value` };
}

/** Homebuyer offer range: from 90% of fair value up to fair value, never above the budget. Rounded to $500. */
export function offerRange(fairValue: number, budget?: number | null): { low: number; high: number } | null {
  if (!(fairValue > 0)) return null;
  const r = (x: number) => roundDown(x, 500);
  const high = r(budget != null && budget > 0 ? Math.min(fairValue, budget) : fairValue);
  const low = Math.min(high, r(fairValue * 0.9));
  return high > 0 ? { low, high } : null;
}

/** A valued lead as the Buy box needs it. */
export interface BoxLead {
  id: string;
  /** From the shared house values; needed when the buy box has "Built in or after". Unknown never rules a house out. */
  year_built?: number | null;
  arv_low: number;
  rehab: number | null;
  sqft: number | null;
  comps: number | null;
  max_offer: number | null;
  fits_box: boolean | null;
  price_note: string | null;
}

/** Group a "why it misses" sentence into the few reasons the Buy box shows. */
export function missReason(why: string): string {
  if (/under your .* minimum/.test(why) && /Max offer/.test(why)) return "Max offer under your lowest price";
  if (/over your .* limit/.test(why)) return "Max offer over your highest price";
  if (/sq ft is under/.test(why)) return "Smaller than your minimum size";
  if (/sq ft is over/.test(why)) return "Bigger than your maximum size";
  if (/^Built in/.test(why)) return "Older than your oldest year";
  if (/your fee eat the whole/.test(why)) return "Repairs leave no room for your fee";
  if (/eat the whole margin/.test(why)) return "Repairs leave no room at your MAO %";
  if (/Too few/.test(why)) return "Too few sales nearby to value";
  if (/single-family/.test(why)) return "Larger than a single-family house";
  if (/Repairs eat the whole value/.test(why)) return "Repairs eat the whole value";
  if (!why) return "Not enough information";
  return why.length > 120 ? "Other" : why;
}

/**
 * A house's repairs at the desk's price per sq ft today, or null when they can't be worked out: then the saved figure
 * stays. Changing a repair price used to leave every saved lead and deal at the old one (AI test user, Dec 30).
 */
export function repairsAt(h: { sqft?: number | null; year_built?: number | null }, box: BuyBox): number | null {
  if (!h.sqft || !h.year_built || !box.rehabPerSqft) return null;
  return estimateRehab({ address: "", zip: "", sqft: h.sqft, yearBuilt: h.year_built }, box.rehabPerSqft);
}

/** Leads whose saved repairs aren't today's price for any age of house: their year built is needed to price them again. */
export function staleRepairs<T extends { sqft: number | null; rehab: number | null }>(rows: T[], p: BuyBoxProfile): T[] {
  const box = boxFromProfile(p);
  return rows.filter((l) => l.sqft && l.rehab != null && ![1900, 2000].some((y) => repairsAt({ sqft: l.sqft, year_built: y }, box) === l.rehab));
}

/**
 * Score every valued lead against a buy box: how many fit, the typical max offer, the top reasons the rest miss,
 * and which rows changed (to save). Same math as the agents (`boxFromProfile` + `maxOffer` + `fitsBuyBox`).
 */
export function scoreBuyBox(rows: BoxLead[], p: BuyBoxProfile) {
  const box = boxFromProfile(p);
  const scored = rows.map((l) => {
    const rehab = repairsAt(l, box) ?? l.rehab;
    const mo = maxOffer(l.arv_low, rehab ?? 0, box).maxOffer;
    const v = fitsBuyBox({ maxOffer: mo, comps: l.comps ?? 0, sqft: l.sqft ?? 0, yearBuilt: l.year_built, lowArv: l.arv_low, rehab }, box);
    return { id: l.id, rehab, max_offer: mo, fits_box: v.fits, price_note: v.why, before: l };
  });
  const fit = scored.filter((x) => x.fits_box);
  const offers = fit.map((x) => x.max_offer).filter((x) => x > 0).sort((a, b) => a - b);
  const m = new Map<string, number>();
  for (const x of scored) if (!x.fits_box) m.set(missReason(x.price_note), (m.get(missReason(x.price_note)) ?? 0) + 1);
  return {
    total: scored.length,
    fit: fit.length,
    typical: offers.length ? offers[Math.floor(offers.length / 2)] : null,
    misses: [...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3) as [string, number][],
    changed: scored
      .filter((x) => x.rehab !== x.before.rehab || x.max_offer !== x.before.max_offer || x.fits_box !== x.before.fits_box || x.price_note !== x.before.price_note)
      .map(({ id, rehab, max_offer, fits_box, price_note }) => ({ id, rehab, max_offer, fits_box, price_note })),
  };
}

// ---------- every fitting lead becomes a deal (Elijah, Dec 28, 2026; before that at most 5 a day) ----------

/** Homebuyers weigh up a few homes at a time: at most this many join "My homes" in a day. */
export const HOMES_PER_DAY = 5;
/** Most deals one run adds, best first, so a run stays short. The next run follows at once while more are waiting. */
export const DEALS_PER_BATCH = 100;

/** How many fitting leads this run may turn into deals. Investors and wholesalers have no daily limit. */
export const pipelineRoom = (mode: string | null | undefined, addedToday: number): number =>
  mode === "homebuyer" ? Math.max(0, HOMES_PER_DAY - Math.max(0, addedToday)) : DEALS_PER_BATCH;

export interface PipelineCandidate {
  id: string;
  arv_low: number | null;
  arv_high: number | null;
  rehab: number | null;
  max_offer: number | null;
  score?: number | null;
  /** It fits the buy box only once someone has seen it (max offer $0 at a full gut). */
  see_first?: boolean;
}
/** Projected room in a fitting lead: low fixed-up value - repairs - max offer (what the deal leaves after buying and fixing). */
export const candidateUpside = (c: PipelineCandidate) => Math.max(0, (c.arv_low ?? 0) - (c.rehab ?? 0) - (c.max_offer ?? 0));

/** Which fitting leads join the pipeline now: best upside first (then lead score), no more than `room`. */
export function pickForPipeline<T extends PipelineCandidate>(fitting: T[], room: number): T[] {
  return fitting
    .filter((c) => (c.max_offer ?? 0) > 0 || (c.see_first && c.max_offer != null))
    .map((c, n) => ({ c, n }))
    .sort((a, b) => candidateUpside(b.c) - candidateUpside(a.c) || (b.c.score ?? 0) - (a.c.score ?? 0) || a.n - b.n)
    .slice(0, Math.max(0, room))
    .map((p) => p.c);
}

/** The one rolling task per account for Lead-stage deals (no addresses or mailing details in the text). */
export const OWNERS_TASK_KEY = "reach-owners";
export function ownersTaskBody(leadDeals: number): string | null {
  if (leadDeals <= 0) return null;
  return leadDeals === 1
    ? "Reach the owner of the deal in Lead: open it for the call script and the owner's details"
    : `Reach the owners of ${leadDeals} deals in Lead: start with the top one in your pipeline`;
}
