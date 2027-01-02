import { roundDown } from "@ares/engine/src/offer";
import type { NearBuyer } from "@ares/engine/src/nearBuyers";
import type { CloseoutReason, Ended } from "@ares/engine/src/closeout";
import { nice, niceRuns, timeoutSignal } from "./format";
import type { LiveAnswer } from "./api";
import { planLimitFrom } from "./limits";
import { supabase } from "./supabase";
import { SAMPLE_NOTE } from "./sample/backend";
import { askFloor, askPrice, askWhy, callGate, closingChecklist, dealUpside, focusHints, focusNumbers, needsBuyer, passedStep, phoneDigits, seeFirst, unseenRead, withPicks, type CloserPicks, type LetterLead, type TaxStatus } from "@ares/engine";

/** Investor and first-time homebuyer: the user is the buyer. */
export const STAGES = [
  { key: "lead", label: "Lead", next: "Analyze it" },
  { key: "analyzing", label: "Analyzing", next: "Make the seller an offer" },
  { key: "offer_sent", label: "Offer sent", next: "Get your offer accepted" },
  { key: "under_contract", label: "Offer accepted", next: "Work Closer's closing checklist" },
  { key: "at_title", label: "At title", next: "Close" },
  { key: "closed", label: "Closed", next: "" },
] as const;
/** Wholesaler: under contract with the seller, then market it to buyers, assign it, close. */
export const WHOLESALE_STAGES = [
  { key: "lead", label: "Lead", next: "Analyze it" },
  { key: "analyzing", label: "Analyzing", next: "Make the seller an offer" },
  { key: "offer_sent", label: "Offer sent", next: "Get it under contract" },
  { key: "under_contract", label: "Under contract", next: "Text your buyers" },
  { key: "marketing", label: "Marketing", next: "Find your buyer" },
  { key: "assigned", label: "Assigned", next: "Close at title" },
  { key: "closed", label: "Closed", next: "" },
] as const;
/** Homebuyer: the investor's stages, in a home buyer's words (Dec 23, the Homebuyer version of the app). */
export const HOME_STAGES = [
  { key: "lead", label: "Saved", next: "Look at the numbers" },
  { key: "analyzing", label: "Deciding", next: "Make an offer" },
  { key: "offer_sent", label: "Offer sent", next: "Get your offer accepted" },
  { key: "under_contract", label: "Offer accepted", next: "Work your closing checklist" },
  { key: "at_title", label: "At title", next: "Close" },
  { key: "closed", label: "Closed", next: "" },
] as const;
export type StageDef = { key: string; label: string; next: string };
export type Stage = (typeof STAGES)[number]["key"] | "marketing" | "assigned" | "dead";
export const stagesFor = (mode: Mode = "investor"): readonly StageDef[] => (mode === "wholesaler" ? WHOLESALE_STAGES : mode === "homebuyer" ? HOME_STAGES : STAGES);
/** Outside wholesaler mode, "marketing" and "assigned" read as Offer accepted; in it, "at_title" reads as Assigned. */
export const stageKey = (s: string, mode: Mode = "investor") =>
  mode === "wholesaler" ? (s === "at_title" ? "assigned" : s) : s === "marketing" || s === "assigned" ? "under_contract" : s;
export const stageLabel = (s: string, mode: Mode = "investor") => stagesFor(mode).find((x) => x.key === stageKey(s, mode))?.label ?? (s === "dead" ? (mode === "homebuyer" ? "Passed" : "Dead") : s);
export const nextStage = (s: string, mode: Mode = "investor") => {
  const list = stagesFor(mode);
  const i = list.findIndex((x) => x.key === stageKey(s, mode));
  return i >= 0 && i < list.length - 1 ? list[i + 1] : null;
};

export interface DealRow {
  id: string;
  /** The desk the deal belongs to (the account owner's id, also for teammates). */
  user_id?: string;
  address: string;
  zip: string | null;
  stage: Stage;
  lat: number | null;
  lng: number | null;
  sqft: number | null;
  year_built: number | null;
  arv_low: number | null;
  arv_high: number | null;
  rehab: number | null;
  rehab_level: "light" | "medium" | "heavy" | null;
  /** The contractor's bid, when the user typed one (0082). Missing until that migration is applied. */
  repair_bid?: number | null;
  max_offer: number | null;
  offer_price: number | null;
  contract_price: number | null;
  assignment_price: number | null;
  assigned_buyer: string | null;
  buyer_price: number | null;
  next_step: string | null;
  next_step_at: string | null;
  contract_path: string | null;
  photo_paths: string[];
  share_id: string;
  answer: LiveAnswer | null;
  notes: string | null;
  closed_at: string | null;
  created_at: string;
  updated_at: string;
  /** Back taxes and liens as the user found them (0051); null until checked. */
  tax_status?: TaxStatus | null;
  tax_owed?: number | null;
  tax_source?: string | null;
  tax_checked_at?: string | null;
}

export interface Party {
  id: string;
  deal_id: string;
  role: "seller" | "buyer" | "title" | "attorney" | "agent" | "lender" | "other";
  name: string;
  phone: string | null;
  email: string | null;
}

export interface DealEvent {
  id: string;
  /** Null for agent work on a lead or the whole account (Scout scans, morning briefs). */
  deal_id: string | null;
  lead_id?: string | null;
  kind: "call" | "text" | "email" | "note" | "stage" | "doc" | "offer" | "followup" | "scan" | "price" | "match" | "draft" | "alert" | "brief";
  agent: string | null;
  party: string | null;
  body: string | null;
  due_at: string | null;
  done_at: string | null;
  created_at: string;
  /** Set on agent tasks so each is added once (e.g. `close:<deal>:<step>` for Closer's checklist). */
  task_key?: string | null;
}

export interface Lead {
  id: string;
  parcel_id: string;
  address: string;
  zip: string | null;
  /** Where the house is, when the county gave a location. */
  lat?: number | null;
  lng?: number | null;
  owner: string | null;
  owner_mailing: string | null;
  signals: string[];
  score: number;
  market: "off" | "on";
  list_price: number | null;
  status: "new" | "saved" | "dismissed" | "deal";
  found_at: string;
  /** Analyst's numbers, filled in by the background agents. */
  arv_low?: number | null;
  arv_high?: number | null;
  rehab?: number | null;
  max_offer?: number | null;
  comps?: number | null;
  buyers_nearby?: number | null;
  top_buyer?: string | null;
  fits_box?: boolean | null;
  priced_at?: string | null;
  price_note?: string | null;
}

export interface NetworkContact {
  id: string;
  name: string;
  phone: string | null;
  email: string | null;
  zips: string[];
  max_price: number | null;
  strategy: string | null;
  notes: string | null;
  do_not_contact: boolean;
  opted_in: boolean;
  source: string | null;
  last_contacted_at: string | null;
  /** The county-deed buyer this contact came from (Find buyers), for buyer intros. */
  market?: string | null;
  market_key?: string | null;
}

export type Mode = "investor" | "homebuyer" | "wholesaler";
export const modeOf = (p: { mode?: string | null } | null | undefined): Mode => (p?.mode === "homebuyer" || p?.mode === "wholesaler" ? p.mode : "investor");
/** What the upside is called in lists for each mode. */
export const upsideLabel = (mode: Mode) => (mode === "homebuyer" ? "Vs. fair value" : mode === "wholesaler" ? "Fee" : "Projected profit");

/**
 * What the deal is worth to you at the price you're paying (accepted, else offered, else your max offer).
 * Wholesaler: your assignment fee (the buyer's price once you have a buyer, else projected from your MAO %).
 */
export const upside = (d: Pick<DealRow, "arv_low" | "rehab" | "contract_price" | "offer_price" | "max_offer"> & { assignment_price?: number | null }, mode: Mode, pct?: number | null) =>
  // nothing to offer yet, so there's no fee or profit to project (it used to read as a negative one)
  d.contract_price == null && d.offer_price == null && (d.max_offer ?? 0) <= 0 ? null : dealUpside({ arvLow: d.arv_low, rehab: d.rehab, price: d.contract_price ?? d.offer_price ?? d.max_offer, buyerPrice: d.assignment_price ?? null, pct: pct ?? null }, mode);

/** A deal's max offer as lists show it: a house at $0 only because nobody has seen it says so. */
export const offerShown = (d: Pick<DealRow, "arv_low" | "rehab" | "rehab_level" | "max_offer" | "stage">, p: Parameters<typeof unseenRead>[1]): string =>
  (d.stage === "lead" || d.stage === "analyzing") && seeFirst(d.max_offer, unseenRead({ arvLow: d.arv_low, rehab: d.rehab, level: d.rehab_level }, p)) ? "See it first" : money(d.max_offer);

/** Calls, texts and emails of the last week and the open follow-ups: which deals are due today, and which can rest. */
export async function loadFocusHints(): Promise<ReturnType<typeof focusHints>> {
  const since = new Date(Date.now() - 7 * 86_400_000).toISOString();
  const cols = "deal_id,kind,created_at,due_at,done_at,task_key";
  const [tried, open] = await Promise.all([
    supabase.from("deal_events").select(cols).in("kind", ["call", "text", "email"]).gte("created_at", since).not("deal_id", "is", null).order("created_at", { ascending: false }).limit(1000),
    supabase.from("deal_events").select(cols).eq("kind", "followup").is("done_at", null).or("task_key.is.null,task_key.like.seller-followup:*").not("deal_id", "is", null).order("due_at").limit(1000),
  ]);
  return focusHints([...(tried.data ?? []), ...(open.data ?? [])] as Parameters<typeof focusHints>[0]);
}

/** A deal as today's list ranks it (engine pickFocus). */
export function focusCandidate(d: DealRow, mode: Mode, p: Parameters<typeof unseenRead>[1], hints?: ReturnType<typeof focusHints> | null) {
  const n = focusNumbers(
    { stage: d.stage, arvLow: d.arv_low, rehab: d.rehab, level: (d.photo_paths ?? []).length ? "seen" : d.rehab_level, maxOffer: d.max_offer, upside: upside(d, mode, p.buyer_percent_of_arv as number | null)?.amount ?? null },
    p,
  );
  return { ...d, ...n, updatedAt: d.updated_at, due: !!hints?.due.has(d.id), resting: !!hints?.resting.has(d.id), clock: needsBuyer(d.stage, mode) };
}

/** Short upside line for lists and cards: "profit $12,000", "fee $9,500", "under fair value $8,000". */
export const upsideShort = (d: Parameters<typeof upside>[0], mode: Mode, pct?: number | null) => {
  const u = upside(d, mode, pct);
  if (!u || (u.amount === 0 && mode !== "wholesaler")) return ""; // at the max offer the extra room is $0 by design
  return mode === "homebuyer" ? `${u.label.replace(" by", "").toLowerCase()} ${money(u.amount)}` : `${mode === "wholesaler" ? "fee" : "projected"} ${money(u.amount)}`;
};

/** Closer's closing checklist, added as follow-ups when an offer is accepted. Each step is added once per deal. */
export async function addClosingChecklist(dealId: string, mode: Mode, state: string | null, deal?: Pick<DealRow, "tax_status" | "tax_owed"> | null) {
  const picks = await closerPicks().catch(() => ({}) as CloserPicks);
  const items = withPicks(closingChecklist(mode, state), { ...picks, taxStatus: deal?.tax_status ?? null, taxOwed: deal?.tax_owed ?? null });
  let added = 0;
  for (const i of items) {
    const due = new Date();
    due.setDate(due.getDate() + i.dueInDays);
    due.setHours(9, 0, 0, 0);
    const { error } = await supabase.from("deal_events").insert({ deal_id: dealId, kind: "followup", agent: "closer", body: i.body, due_at: due.toISOString(), task_key: `close:${dealId}:${i.key}` });
    if (!error) added++;
  }
  return added;
}

/** The desk's title company and lender (the owner's picks; teammates read them too). Before 0051 is applied: none. */
export async function closerPicks(): Promise<CloserPicks> {
  const { data, error } = await supabase.rpc("desk_closer_picks");
  const r = (Array.isArray(data) ? data[0] : data) as { title_company: string | null; title_contact: string | null; lender: string | null; lender_contact: string | null } | null;
  if (error || !r) return {};
  return { titleCompany: r.title_company, titleContact: r.title_contact, lender: r.lender, lenderContact: r.lender_contact };
}

const PAPERS_READY = "Pick a title company or attorney now and ask for their purchase agreement, so you can sign the day the owner says yes. Then save them in Settings.";
/** At the first offer, when the desk has no title company saved: one reminder for the whole desk while it's open. */
export async function remindPapers(dealId: string): Promise<void> {
  const [picks, open] = await Promise.all([closerPicks(), supabase.from("deal_events").select("id").eq("kind", "followup").eq("body", PAPERS_READY).is("done_at", null).limit(1)]);
  if (picks.titleCompany || open.error || open.data.length) return;
  await logEvent(dealId, { kind: "followup", agent: "closer", body: PAPERS_READY, due_at: new Date().toISOString() });
}

/** County data arrives in ALL CAPS; make it read like normal text before any screen or message uses it. */
export function niceAnswer<A extends DealRow["answer"]>(a: A): A {
  if (!a) return a;
  return {
    ...a,
    subject: { ...a.subject, address: nice(a.subject.address) },
    valuation: {
      ...a.valuation,
      renovatedComps: a.valuation.renovatedComps.map((c) => ({ ...c, address: nice(c.address) })),
      asIsComps: (a.valuation.asIsComps ?? []).map((c) => ({ ...c, address: nice(c.address) })),
    },
    buyers: (a.buyers ?? []).map((b) => ({ ...b, name: nice(b.name), why: niceRuns(b.why) })),
    investor: a.investor ? { ...a.investor, comps: a.investor.comps.map((c) => ({ ...c, address: nice(c.address) })) } : a.investor,
  };
}

function niceDeal<T extends DealRow | null>(d: T): T {
  if (!d) return d;
  return { ...d, address: nice(d.address), assigned_buyer: nice(d.assigned_buyer), answer: niceAnswer(d.answer) };
}
const niceEvent = <E extends DealEvent>(e: E): E => ({ ...e, party: nice(e.party), body: niceRuns(e.body) });

/** Every column a deal list shows. Never read into `answer` (the saved comps) here: on 5,000 deals that took 2.5 s, without it 7 ms. */
const DEAL_LIST_COLS =
  "id,address,zip,stage,lat,lng,sqft,year_built,arv_low,arv_high,rehab,rehab_level,max_offer,offer_price,contract_price,assignment_price,assigned_buyer,buyer_price,next_step,next_step_at,contract_path,photo_paths,share_id,notes,closed_at,created_at,updated_at";

/** Every deal, for lists, boards and counts (light: no saved comps). The server hands out 1,000 rows at a time. */
export async function listDeals(): Promise<DealRow[]> {
  const rows = new Map<string, DealRow>();
  for (let from = 0; from < 100000; from += 1000) {
    const { data, error } = await supabase.from("deals").select(DEAL_LIST_COLS).order("updated_at", { ascending: false }).order("id").range(from, from + 999);
    if (error) throw new Error("Couldn't load your deals.");
    // a deal that changes while the pages load can come up twice
    for (const d of (data ?? []) as unknown as DealRow[]) if (!rows.has(d.id)) rows.set(d.id, niceDeal({ ...d, answer: null }));
    if (!data || data.length < 1000) break;
  }
  return [...rows.values()];
}

/** How many deals are open and under contract, without downloading them. */
export async function dealCounts(): Promise<{ active: number; underContract: number }> {
  const head = { count: "exact" as const, head: true };
  const [a, b] = await Promise.all([
    supabase.from("deals").select("id", head).not("stage", "in", "(closed,dead)"),
    supabase.from("deals").select("id", head).in("stage", ["under_contract", "marketing", "assigned", "at_title"]),
  ]);
  return { active: a.count ?? 0, underContract: b.count ?? 0 };
}

/** The newest deal that has its county sales: what houses go for as they stand, and fixed up. */
export async function latestDealValue(): Promise<{ asIs: number | null; fixedUp: number | null }> {
  const { data } = await supabase.from("deals").select("id").not("answer", "is", null).order("updated_at", { ascending: false }).limit(1);
  const id = (data as { id: string }[] | null)?.[0]?.id;
  const d = id ? await getDealRow(id) : null;
  return { asIs: d?.answer?.valuation.asIsMedian ?? null, fixedUp: d?.arv_low ?? null };
}

export async function getDealRow(id: string): Promise<DealRow | null> {
  const { data } = await supabase.from("deals").select("*").eq("id", id).maybeSingle();
  return niceDeal((data as DealRow | null) ?? null);
}

/** The county sales behind a deal the agents just added, saved to it by the server. False when there was nothing to add. */
export async function attachSales(id: string): Promise<boolean> {
  const { data } = await supabase.functions.invoke<{ attached?: boolean }>("lookup", { body: { action: "deal_sales", id }, signal: timeoutSignal(30000) }).catch(() => ({ data: null }));
  return !!data?.attached;
}

/** What buyers are asked for this house (engine buyerAsk.ts), and the lowest price that still pays the desk's fee. */
const askFacts = (d: DealRow, fee: number) => ({ assignment: d.assignment_price, contract: d.contract_price, maxOffer: d.max_offer, saved: d.buyer_price, fee });
export const dealAsk = (d: DealRow, fee: number) => askPrice(askFacts(d, fee));
export const dealAskFloor = (d: DealRow, fee: number) => askFloor(askFacts(d, fee));
export const dealAskWhy = (d: DealRow, fee: number) => askWhy(askFacts(d, fee), d.answer?.investor);

export async function findDealByAddress(address: string, zip?: string | null): Promise<DealRow | null> {
  // addresses were stored in county caps before display formatting, so match either way
  const safe = address.replace(/[%_\\]/g, "");
  // the same street address exists in many towns, so the ZIP has to agree when both are known
  let q = supabase.from("deals").select("*").ilike("address", safe);
  if (zip && /^\d{5}$/.test(zip)) q = q.or(`zip.eq.${zip},zip.is.null`);
  const { data, error } = await q.limit(1).maybeSingle();
  if (error) throw new Error("Couldn't check your deals. Try again.");
  return niceDeal((data as DealRow | null) ?? null);
}

/** Turn a search into a deal (or refresh the numbers on the existing one). */
export async function startDeal(r: LiveAnswer, level: "light" | "medium" | "heavy"): Promise<DealRow> {
  const snapshot = {
    address: r.subject.address,
    zip: r.subject.zip,
    lat: r.location?.lat ?? null,
    lng: r.location?.lng ?? null,
    sqft: r.subject.sqft,
    year_built: r.subject.yearBuilt ?? null,
    arv_low: r.valuation.lowArv,
    arv_high: r.valuation.highArv,
    rehab: r.offer.rehab,
    rehab_level: level,
    max_offer: r.offer.maxOffer,
    buyer_price: r.offer.maxOffer + r.offer.fee,
    answer: r,
    updated_at: new Date().toISOString(),
  };
  const existing = await findDealByAddress(r.subject.address, r.subject.zip);
  if (existing) {
    // a contractor's bid stays through a refresh: only the value moves
    if (existing.repair_bid != null) {
      const max = roundDown(Math.max(0, r.offer.buyerMaxPrice - existing.repair_bid - r.offer.fee));
      Object.assign(snapshot, { rehab: existing.repair_bid, rehab_level: existing.rehab_level, max_offer: max, buyer_price: max + r.offer.fee });
    }
    const { data, error } = await supabase.from("deals").update(snapshot).eq("id", existing.id).select("*").single();
    if (error || !data) throw new Error("Couldn't update the deal.");
    await logEvent(existing.id, { kind: "note", agent: "pricer", body: `Numbers refreshed from county sales: ${money(r.valuation.lowArv)}–${money(r.valuation.highArv)}, max offer ${money(snapshot.max_offer)}` });
    return data as DealRow;
  }
  const { data, error } = await supabase
    .from("deals")
    .insert({ ...snapshot, stage: "analyzing", next_step: "Make the seller an offer" })
    .select("*")
    .single();
  if (error || !data) {
    const capped = planLimitFrom(error?.message) ?? planLimitFrom(error?.details);
    if (capped) throw capped;
    throw new Error("Couldn't start the deal. Try again.");
  }
  await logEvent(data.id, {
    kind: "stage",
    agent: "pricer",
    body: `Deal started. Worth ${money(r.valuation.lowArv)}–${money(r.valuation.highArv)} fixed up, from ${r.valuation.renovatedComps.length} county sales. Max offer ${money(r.offer.maxOffer)}.`,
  });
  return data as DealRow;
}

export async function updateDeal(id: string, patch: Partial<DealRow>): Promise<DealRow> {
  const { data, error } = await supabase
    .from("deals")
    .update({ ...patch, updated_at: new Date().toISOString() })
    .eq("id", id)
    .select("*")
    .single();
  if (error || !data) throw new Error("Couldn't save. Try again.");
  return data as DealRow;
}

export async function setStage(d: DealRow, stage: Stage, extra: Partial<DealRow> = {}, agent = "closer", mode: Mode = "investor") {
  const next = stagesFor(mode).find((x) => x.key === stage)?.next ?? "";
  const row = await updateDeal(d.id, { stage, next_step: next || null, ...(stage === "closed" ? { closed_at: new Date().toISOString() } : {}), ...extra });
  await logEvent(d.id, { kind: "stage", agent, body: `Moved to ${stageLabel(stage, mode === "wholesaler" ? mode : "investor")}` });
  // follow-ups the deal has moved past are done (the agents do the same on their next run, so a miss here is fine)
  const passed = (await upcomingFollowups(d.id).catch(() => [])).filter((e) => passedStep(stage, e)).map((e) => e.id);
  if (passed.length) await supabase.from("deal_events").update({ done_at: new Date().toISOString() }).in("id", passed);
  return row;
}

export async function listEvents(dealId: string): Promise<DealEvent[]> {
  const { data } = await supabase.from("deal_events").select("*").eq("deal_id", dealId).order("created_at", { ascending: false }).limit(100);
  return ((data ?? []) as DealEvent[]).map(niceEvent);
}

export async function logEvent(dealId: string, e: Partial<DealEvent>) {
  await supabase.from("deal_events").insert({ deal_id: dealId, ...e });
}

/**
 * Everything the desk has on a phone number, from every deal: where it was found and its Do Not Call checks. One owner can
 * have several houses, so a check on one deal counts on all of them. Throws when it can't be read: then nobody calls.
 */
export async function numberNotes(phones: (string | null | undefined)[]): Promise<{ body: string | null; created_at: string }[]> {
  const digits = [...new Set(phones.map(phoneDigits).filter((d): d is string => !!d))].slice(0, 20);
  if (!digits.length) return [];
  const { data, error } = await supabase
    .from("deal_events")
    .select("body,created_at")
    .eq("kind", "note")
    .or("body.like.Owner number found*,body.like.Do Not Call checked*")
    .or(digits.map((d) => `body.like.*${d}*`).join(","))
    .order("created_at", { ascending: false })
    .limit(200);
  if (error) throw new Error("Couldn't check this number against your Do Not Call notes. Try again.");
  return (data ?? []) as { body: string | null; created_at: string }[];
}

/** May this number be called from here? The deal's own log plus what every other deal on the desk says about it. */
export async function callCheck(phone: string | null | undefined, events: { body: string | null; created_at: string }[]): Promise<ReturnType<typeof callGate>> {
  try {
    return callGate(phone, [...events, ...(await numberNotes([phone]))]);
  } catch (e) {
    return { ok: false, why: e instanceof Error ? e.message : "Couldn't check this number", found: false };
  }
}

/** Follow-ups due by the end of today (or overdue), across all deals. */
export async function dueFollowups(): Promise<(DealEvent & { deals: { address: string } | null })[]> {
  const end = new Date();
  end.setHours(23, 59, 59, 999);
  const { data } = await supabase
    .from("deal_events")
    .select("*, deals(address)")
    .eq("kind", "followup")
    .is("done_at", null)
    .lte("due_at", end.toISOString())
    .order("due_at");
  return ((data ?? []) as (DealEvent & { deals: { address: string } | null })[]).map((e) => ({ ...niceEvent(e), deals: e.deals ? { address: nice(e.deals.address) } : null }));
}

export async function upcomingFollowups(dealId: string): Promise<DealEvent[]> {
  const { data } = await supabase.from("deal_events").select("*").eq("deal_id", dealId).eq("kind", "followup").is("done_at", null).order("due_at");
  return ((data ?? []) as DealEvent[]).map(niceEvent);
}

export async function addFollowup(dealId: string, party: string | null, body: string, days: number, agent = "envoy") {
  const due = new Date();
  due.setDate(due.getDate() + days);
  due.setHours(9, 0, 0, 0);
  await logEvent(dealId, { kind: "followup", agent, party, body, due_at: due.toISOString() });
}

export async function completeFollowup(id: string) {
  await supabase.from("deal_events").update({ done_at: new Date().toISOString() }).eq("id", id);
}

export async function listParties(dealId: string): Promise<Party[]> {
  const { data } = await supabase.from("deal_parties").select("*").eq("deal_id", dealId).order("created_at");
  return ((data ?? []) as Party[]).map((p) => ({ ...p, name: nice(p.name) }));
}

export async function addParty(dealId: string, p: Omit<Party, "id" | "deal_id">) {
  const { error } = await supabase.from("deal_parties").insert({ deal_id: dealId, ...p });
  if (error) throw new Error("Couldn't save that contact.");
}

export async function removeParty(id: string) {
  await supabase.from("deal_parties").delete().eq("id", id);
}

/** Owners due a letter (migration 0084), the best houses first. Null before the migration is applied, or on trouble. */
export async function lettersDue(owners: number): Promise<{ owners: number; rows: LetterLead[] } | null> {
  const { data, error } = await supabase.rpc("letters_due", { p_owners: owners });
  return error || !data ? null : (data as { owners: number; rows: LetterLead[] });
}
/** The user says these went in the mail. Returns how many houses were marked. */
export async function lettersMailed(ids: string[]): Promise<number> {
  const { data, error } = await supabase.rpc("letters_mailed", { p_ids: ids });
  if (error) throw new Error("Couldn't save that. Try again.");
  return Number(data) || 0;
}
/** The owner asked not to be written to: all their houses come off the letter list. */
export async function stopLetters(address: string): Promise<void> {
  await supabase.rpc("stop_letters", { p_address: address });
}

/** The Scout lead behind a deal (same address), for its owner and public-record signals. Null for searched-in deals. */
export async function leadForDeal(address: string): Promise<Pick<Lead, "id" | "owner" | "owner_mailing" | "signals" | "parcel_id"> | null> {
  const safe = address.replace(/[%_\\]/g, "");
  const { data } = await supabase.from("leads").select("id,owner,owner_mailing,signals,parcel_id").ilike("address", safe).limit(1).maybeSingle();
  return (data as Pick<Lead, "id" | "owner" | "owner_mailing" | "signals" | "parcel_id"> | null) ?? null;
}

export interface LeadSort { by: "address" | "owner" | "score" | "max_offer"; dir: 1 | -1 }
export type LeadFilter = "all" | "off" | "on" | "saved" | "fits";

/** One page of leads, best first, with the filter applied on the server. */
export async function listLeadsPage(filter: LeadFilter, from: number, size = 100, sort: LeadSort | null = null): Promise<{ rows: Lead[]; total: number }> {
  let q = supabase.from("leads").select("*", { count: "exact" }).neq("status", "dismissed");
  if (filter === "off" || filter === "on") q = q.eq("market", filter);
  if (filter === "saved") q = q.eq("status", "saved");
  if (filter === "fits") q = q.eq("fits_box", true);
  // sorted by the server, so a sorted list starts with the best of every lead and not of the page on screen
  if (sort) q = q.order(sort.by, { ascending: sort.dir === 1, nullsFirst: false });
  const { data, count } = await q.order("score", { ascending: false }).order("id").range(from, from + size - 1);
  return { rows: ((data ?? []) as Lead[]).map((l) => ({ ...l, address: nice(l.address), owner: nice(l.owner), owner_mailing: nice(l.owner_mailing) })), total: count ?? 0 };
}

/** Lead counts for the funnel and the agent video, without downloading the leads. */
export async function leadCounts(): Promise<{ total: number; priced: number; fits: number }> {
  const head = { count: "exact" as const, head: true };
  const [a, b, c] = await Promise.all([
    supabase.from("leads").select("id", head).neq("status", "dismissed"),
    supabase.from("leads").select("id", head).neq("status", "dismissed").not("priced_at", "is", null).not("max_offer", "is", null),
    supabase.from("leads").select("id", head).neq("status", "dismissed").eq("fits_box", true),
  ]);
  return { total: a.count ?? 0, priced: b.count ?? 0, fits: c.count ?? 0 };
}

/** How many leads each Leads filter holds, without downloading the leads. */
export async function leadFilterCounts(): Promise<Record<LeadFilter, number>> {
  const head = { count: "exact" as const, head: true };
  const base = () => supabase.from("leads").select("id", head).neq("status", "dismissed");
  const [all, off, on, saved, fits] = await Promise.all([base(), base().eq("market", "off"), base().eq("market", "on"), base().eq("status", "saved"), base().eq("fits_box", true)]);
  return { all: all.count ?? 0, off: off.count ?? 0, on: on.count ?? 0, saved: saved.count ?? 0, fits: fits.count ?? 0 };
}

/** Every lead (avoid on screens: use listLeadsPage or leadCounts). */
export async function listLeads(): Promise<Lead[]> {
  // every lead, 1,000 at a time (no cap)
  const data: Lead[] = [];
  for (let from = 0; from < 100000; from += 1000) {
    const { data: page } = await supabase.from("leads").select("*").neq("status", "dismissed").order("score", { ascending: false }).order("id").range(from, from + 999);
    data.push(...((page ?? []) as Lead[]));
    if (!page || page.length < 1000) break;
  }
  return data.map((l) => ({ ...l, address: nice(l.address), owner: nice(l.owner), owner_mailing: nice(l.owner_mailing) }));
}

export async function setLeadStatus(id: string, status: Lead["status"]) {
  await supabase.from("leads").update({ status }).eq("id", id);
}

export async function runScout(): Promise<{ found: number; error?: string; countyAsOf?: string | null }> {
  await freshSession();
  const { data, error } = await supabase.functions.invoke<{ found: number; error?: string; countyAsOf?: string | null }>("scout", { body: {}, signal: timeoutSignal(60000) });
  if (error) {
    let msg = "The county's records aren't answering right now. Your saved leads are still here. Try Scout again in a few minutes.";
    try {
      const b = await (error as { context?: Response }).context?.json();
      if (b?.error) msg = b.error;
    } catch {
      // keep default
    }
    return { found: 0, error: msg };
  }
  return data ?? { found: 0 };
}

/** Wholesaler mode: a contact on the buyer list (gets deal texts once they agreed to texts). */
export const isBuyer = (c: Pick<NetworkContact, "strategy">) => c.strategy === "buyer";
/** Does this buyer's box fit the deal? Blank ZIPs or max price means any. */
export const buyerFits = (c: Pick<NetworkContact, "zips" | "max_price">, d: { zip: string | null; price: number | null }) =>
  (c.zips.length === 0 || !d.zip || c.zips.includes(d.zip)) && (c.max_price == null || d.price == null || d.price <= c.max_price);

export async function listNetwork(): Promise<NetworkContact[]> {
  const { data } = await supabase.from("buyer_contacts").select("*").order("name");
  return ((data ?? []) as NetworkContact[]).map((c) => ({ ...c, name: nice(c.name) }));
}

export async function saveNetworkContact(c: Partial<NetworkContact> & { name: string }) {
  const row = {
    name: c.name,
    phone: c.phone || null,
    email: c.email || null,
    zips: c.zips ?? [],
    max_price: c.max_price ?? null,
    strategy: c.strategy ?? null,
    notes: c.notes ?? null,
    do_not_contact: c.do_not_contact ?? false,
    opted_in: c.opted_in ?? false,
    source: c.source ?? "added by user",
    ...(c.market_key ? { market: c.market ?? "detroit", market_key: c.market_key } : {}),
  };
  const q = c.id ? supabase.from("buyer_contacts").update(row).eq("id", c.id) : supabase.from("buyer_contacts").insert(row);
  const { error } = await q;
  if (error) throw new Error("Couldn't save that buyer.");
}

export async function deleteNetworkContact(id: string) {
  await supabase.from("buyer_contacts").delete().eq("id", id);
}

/**
 * Keep the sign-in fresh before a server call. Never signs anyone out: if the server has ended the
 * session, the app shows a sign-in box over the current screen (see App.tsx) and keeps the user's place.
 */
export async function freshSession() {
  try {
    const { data } = await supabase.auth.getSession();
    const exp = data.session?.expires_at;
    if (exp && exp * 1000 - Date.now() < 120000) await supabase.auth.refreshSession();
  } catch {
    // offline or slow: the call itself will say so
  }
}

export const money = (n: number | null | undefined) => (n == null ? "—" : "$" + Math.round(n).toLocaleString("en-US"));
export const shortDate = (iso: string) => new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric" });
export const ago = (iso: string) => {
  const m = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  if (m < 1) return "just now";
  if (m < 60) return `${m}m ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h}h ago`;
  return shortDate(iso);
};

/** Buyer Engine (Phase 1): an active cash buyer found in county deed records, ranked by fit to the user's buy box. */
export interface FoundBuyer {
  key: string;
  name: string;
  kind: "llc" | "corp" | "trust" | "person";
  tier: "entry" | "mid" | "upper" | "luxury";
  card: string;
  fit: number;
  why: string[];
  buys12m: number;
  purchases: { address: string; zip: string; saleDate: string; price: number; parcels?: number; resoldAt: string | null; resoldPrice: number | null }[];
  research: { label: string; url: string }[];
  asOf: string;
}

export interface FoundBuyers {
  buyers: FoundBuyer[];
  note?: string;
  source?: string;
  /** The market shown, and the markets there are buyer lists for. */
  market?: string;
  markets?: { key: string; label: string }[];
}

export async function findBuyers(tier?: FoundBuyer["tier"], market?: string): Promise<FoundBuyers> {
  const { data, error } = await supabase.functions.invoke<FoundBuyers & { error?: string }>("buyers", { body: { action: "list", tier, market } });
  if (error || !data || data.error) throw new Error(data?.error ?? "Buyers didn't load. Try again in a moment.");
  return data;
}

/** Companies that keep buying homes around one house, best fit first (`buyers` near). It contacts no one. */
export interface NearBuyers { buyers: NearBuyer[]; area?: "zip" | "around"; note?: string; source?: string; needsPlan?: boolean }
export async function buyersNear(zip: string, price: number | null): Promise<NearBuyers> {
  const { data, error } = await supabase.functions.invoke<NearBuyers & { error?: string }>("buyers", { body: { action: "near", zip, price } });
  if (error || !data || data.error) throw new Error(data?.error ?? "Buyers didn't load. Try again in a moment.");
  return data;
}

// ---- My rentals (Scale Plan 10M §7.1): a landlord's rentals, each valued from county sales ----
export interface RentalComp {
  saleDate: string;
  price: number;
  sqft: number | null;
  address: string;
}
export interface Rental {
  id: string;
  address: string;
  zip: string;
  note: string | null;
  sqft: number | null;
  yearBuilt: number | null;
  /** false while the county isn't loaded yet: saved, valued later */
  covered: boolean;
  value:
    | { lowArv: number; highArv: number; asIsMedian: number | null; comps: RentalComp[]; compsCount: number; confidence: "county-verified" | "thin" }
    | { note: string };
  trend: { changePct: number; recentPpsf: number; priorPpsf: number; recentSales: number; priorSales: number; from: string; to: string } | null;
  trendLine: string | null;
  buyers: { active: number; byTier: Record<"entry" | "mid" | "upper" | "luxury", number> };
  source: string | null;
}
export interface Rentals {
  rentals: Rental[];
  limit: { count: number; cap: number | null };
  countyAsOf: string | null;
  checkedAt: string;
}

/** The function's own error message (409 "already in your rentals", the 20-rental cap, ...) instead of a generic one. */
async function rentalsCall<T>(body: Record<string, unknown>, fallback: string): Promise<T> {
  const { data, error } = await supabase.functions.invoke<T & { error?: string }>("rentals", { body, signal: timeoutSignal(45000) });
  if (error) {
    let msg: string | undefined;
    try {
      msg = ((await (error as { context?: Response }).context?.json()) as { error?: string } | undefined)?.error;
    } catch {
      // no JSON body
    }
    throw new Error(msg ?? fallback);
  }
  if (!data || data.error) throw new Error(data?.error ?? fallback);
  return data;
}
export const listRentals = () => rentalsCall<Rentals>({ action: "list" }, "Your rentals didn't load. Try again in a moment.");
export const addRental = (address: string, zip?: string, note?: string) =>
  rentalsCall<{ rental: { id: string } }>({ action: "add", address, zip: zip || undefined, note: note || undefined }, "That rental didn't save. Try again in a moment.");
export const removeRental = (id: string) => rentalsCall<{ removed: string }>({ action: "remove", id }, "That rental wasn't removed. Try again.");

// ---------- Hestia phase 1b: outcomes and the account's track record ----------
export interface Closeout {
  ended: Ended;
  reason: CloseoutReason | null;
  condition: "light" | "medium" | "heavy" | null;
  seller_price: number | null;
  paid: number | null;
  repairs: number | null;
  resale: number | null;
}

/** What the desk already recorded about how this deal ended, or null. */
export async function getCloseout(dealId: string, ended: Ended): Promise<Closeout | null> {
  const { data } = await supabase.from("deal_closeouts").select("ended,reason,condition,seller_price,paid,repairs,resale").eq("deal_id", dealId).eq("ended", ended).limit(1);
  return ((data ?? []) as Closeout[])[0] ?? null;
}

/** How a deal ended. The server reads which way from the stage and moves a deal that fell apart to dead (0075). */
export async function saveCloseout(
  dealId: string,
  o: { reason?: CloseoutReason | null; condition?: Closeout["condition"]; sellerPrice?: number | null; paid?: number | null; repairs?: number | null; resale?: number | null; closedOn?: string },
): Promise<void> {
  const { error } = await supabase.rpc("save_closeout", {
    p_deal: dealId, p_reason: o.reason ?? null, p_condition: o.condition ?? null, p_seller_price: o.sellerPrice ?? null,
    p_paid: o.paid ?? null, p_repairs: o.repairs ?? null, p_resale: o.resale ?? null, ...(o.closedOn ? { p_closed: o.closedOn } : {}),
  });
  if (error)
    throw new Error(
      error.message === SAMPLE_NOTE ? SAMPLE_NOTE
      : /not your deal/.test(error.message) ? "This deal belongs to another desk."
      : /Viewers/.test(error.message) ? "Viewers can't change the desk."
      : /future/.test(error.message) ? "The closing date can't be in the future."
      : /check constraint/.test(error.message) ? "One of those amounts doesn't look right."
      : "Couldn't save. Try again.",
    );
}

/** This desk's closed-deal estimates vs actuals (row-level security keeps it to the caller's desk). */
export async function trackRecord() {
  const { data } = await supabase.from("account_calibration").select("deal_id,metric,estimate,actual,closed_at").order("closed_at", { ascending: false }).limit(100);
  return (data ?? []).map((c: { deal_id: string | null; metric: "rehab" | "arv" | "days"; estimate: number; actual: number; closed_at: string }) => ({
    dealId: c.deal_id ?? "", metric: c.metric, estimate: Number(c.estimate), actual: Number(c.actual), closedAt: String(c.closed_at),
  }));
}
