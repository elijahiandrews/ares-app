// What the background agents decide, as pure functions (the `agents` Edge Function does the I/O).
// Agents find, price, match, draft and remind. Nothing here sends, signs or spends.
import { estimateRehab, maxOffer } from "./offer";
import type { BuyBox, DealAnswer } from "./types";

const money = (n: number) => "$" + Math.round(n).toLocaleString("en-US");
const k = (n: number) => (n >= 1000 ? `$${Math.round(n / 1000)}k` : money(n));

export type AgentName = "scout" | "pricer" | "offer" | "matchmaker" | "envoy" | "logger" | "auditor" | "closer";

/** The numbers a buy-box check needs (from a fresh valuation, or saved on a lead). */
export interface LeadNumbers {
  maxOffer: number;
  comps: number;
  sqft: number;
  yearBuilt?: number | null;
}

/** Does a house fit the user's buy box? */
export function fitsBuyBox(n: LeadNumbers, box: BuyBox): { fits: boolean; why: string } {
  const max = n.maxOffer;
  if (max <= 0) return { fits: false, why: box.mode === "homebuyer" ? "Repairs eat the whole value" : "Repairs and your profit eat the whole margin" };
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
  return fitsBuyBox({ maxOffer: a.offer.maxOffer, comps: a.valuation.renovatedComps.length, sqft: a.subject.sqft, yearBuilt: a.subject.yearBuilt }, box);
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

/** One buy box from a profile: the agents, the search and the Buy box screen all use this. */
export function boxFromProfile(p: BuyBoxProfile, level: "light" | "medium" | "heavy" = "medium"): BuyBox {
  const rates = { light: p.rehab_light ?? 25, medium: p.rehab_medium ?? 40, heavy: p.rehab_heavy ?? 60 };
  const strategy = p.strategy === "wholesale" || p.strategy === "flip" || p.strategy === "rental" ? p.strategy : "flip";
  return {
    strategy,
    mode: p.mode === "homebuyer" ? "homebuyer" : "investor",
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
  const verdict = fitsBuyBox({ maxOffer: o.maxOffer, comps: v.comps, sqft: v.sqft, yearBuilt: v.yearBuilt }, box);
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
  if (d.stage === "under_contract" && !d.contractPath)
    t.push({ key: `contract:${d.id}`, agent: "closer", body: `Attach the signed contract for ${a} so buyers can see it`, dueInDays: 0 });
  if (d.stage === "under_contract" && age >= 2 && !d.hasCampaign)
    t.push({ key: `market:${d.id}`, agent: "matchmaker", body: `Start marketing ${a} to your buyers: it's been under contract ${age} days`, dueInDays: 0 });
  if (d.stage === "marketing" && age >= 5 && !d.assignedBuyer)
    t.push({ key: `buyer-push:${d.id}`, agent: "envoy", body: `No buyer yet on ${a} after ${age} days of marketing: follow up with interested buyers or widen the list`, dueInDays: 0 });
  if ((d.stage === "assigned" || d.stage === "at_title") && !d.partyRoles.includes("title"))
    t.push({ key: `title:${d.id}`, agent: "closer", body: `Add the title company for ${a} so the paperwork can go out`, dueInDays: 0 });
  if (d.stage === "at_title" && age >= 21)
    t.push({ key: `closing:${d.id}`, agent: "closer", body: `${a} has been at title ${age} days: confirm the closing date`, dueInDays: 0 });
  if (d.offerPrice != null && d.maxOffer != null && d.maxOffer > 0 && d.offerPrice > d.maxOffer)
    t.push({ key: `over-max:${d.id}`, agent: "auditor", body: `Your offer on ${a} (${money(d.offerPrice)}) is above the max offer (${money(d.maxOffer)})`, dueInDays: 0 });
  if (d.contractPrice != null && d.assignmentPrice != null && d.assignmentPrice <= d.contractPrice)
    t.push({ key: `no-fee:${d.id}`, agent: "auditor", body: `Your price to buyers on ${a} (${money(d.assignmentPrice)}) leaves no fee over the contract (${money(d.contractPrice)})`, dueInDays: 0 });
  return t;
}

/** Checks on the user's buyer list. */
export function networkTasks(contacts: { opted_in: boolean; phone: string | null; do_not_contact: boolean }[]): AgentTask[] {
  const noPhone = contacts.filter((c) => c.opted_in && !c.do_not_contact && !c.phone).length;
  return noPhone
    ? [{ key: "optin-nophone", agent: "auditor", body: `${noPhone} buyer${noPhone === 1 ? " is" : "s are"} marked "Texts OK" but ${noPhone === 1 ? "has" : "have"} no phone number`, dueInDays: 0 }]
    : [];
}

/** The text blast Matchmaker drafts for a deal (the user reviews it; "Reply STOP" is added on send). */
export function buyerBlast(d: { address: string; zip: string | null; sqft: number | null; arvLow: number | null; arvHigh: number | null; rehab: number | null; price: number; link: string | null }): string {
  return [
    "Off-market house you may want:",
    `${d.address}, Detroit${d.zip ? ` ${d.zip}` : ""}.${d.sqft ? ` ${d.sqft.toLocaleString("en-US")} sq ft.` : ""}`,
    d.arvLow != null && d.arvHigh != null ? `Fixed-up value ${money(d.arvLow)}–${money(d.arvHigh)}, based on recent county sales.` : "",
    d.rehab != null ? `Repairs: about ${money(d.rehab)}.` : "",
    `Your price: ${money(d.price)}.`,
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
