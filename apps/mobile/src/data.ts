import { nice, niceRuns, timeoutSignal } from "./format";
import type { LiveAnswer } from "./api";
import { supabase } from "./supabase";
import { closingChecklist, dealUpside } from "@ares/engine";

export const STAGES = [
  { key: "lead", label: "Lead", next: "Analyze it" },
  { key: "analyzing", label: "Analyzing", next: "Make the seller an offer" },
  { key: "offer_sent", label: "Offer sent", next: "Get your offer accepted" },
  { key: "under_contract", label: "Offer accepted", next: "Work Closer's closing checklist" },
  { key: "at_title", label: "At title", next: "Close" },
  { key: "closed", label: "Closed", next: "" },
] as const;
/** "marketing" and "assigned" are wholesaling stages from before the re-point; old deals in them read as Offer accepted. */
export type Stage = (typeof STAGES)[number]["key"] | "marketing" | "assigned" | "dead";
const LEGACY: Record<string, string> = { marketing: "under_contract", assigned: "under_contract" };
export const stageKey = (s: string) => LEGACY[s] ?? s;
export const stageLabel = (s: string) => STAGES.find((x) => x.key === stageKey(s))?.label ?? (s === "dead" ? "Dead" : s);
export const nextStage = (s: string) => {
  const i = STAGES.findIndex((x) => x.key === stageKey(s));
  return i >= 0 && i < STAGES.length - 1 ? STAGES[i + 1] : null;
};

export interface DealRow {
  id: string;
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
}

/** Fee if the deal closes: what the buyer pays minus what the seller gets. */
export type Mode = "investor" | "homebuyer";
export const modeOf = (p: { mode?: string | null } | null | undefined): Mode => (p?.mode === "homebuyer" ? "homebuyer" : "investor");

/** What the deal is worth to you at the price you're paying (accepted, else offered, else your max offer). */
export const upside = (d: Pick<DealRow, "arv_low" | "rehab" | "contract_price" | "offer_price" | "max_offer">, mode: Mode) =>
  dealUpside({ arvLow: d.arv_low, rehab: d.rehab, price: d.contract_price ?? d.offer_price ?? d.max_offer }, mode);

/** Closer's closing checklist, added as follow-ups when an offer is accepted. Each step is added once per deal. */
export async function addClosingChecklist(dealId: string, mode: Mode, state: string | null) {
  const items = closingChecklist(mode, state);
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
  };
}

function niceDeal<T extends DealRow | null>(d: T): T {
  if (!d) return d;
  return { ...d, address: nice(d.address), assigned_buyer: nice(d.assigned_buyer), answer: niceAnswer(d.answer) };
}
const niceEvent = <E extends DealEvent>(e: E): E => ({ ...e, party: nice(e.party), body: niceRuns(e.body) });

/** Every column a deal list shows. The saved comps (`answer`) stay on the server; open one deal (getDealRow) to get them. */
const DEAL_LIST_COLS =
  "id,address,zip,stage,lat,lng,sqft,year_built,arv_low,arv_high,rehab,rehab_level,max_offer,offer_price,contract_price,assignment_price,assigned_buyer,buyer_price,next_step,next_step_at,contract_path,photo_paths,share_id,notes,closed_at,created_at,updated_at,top_buyer:answer->buyers->0->>name,as_is:answer->valuation->>asIsMedian";

export type DealListRow = DealRow & { top_buyer?: string | null; as_is?: string | number | null };

/** Your deals for lists, boards and counts (light: no saved comps). */
export async function listDeals(): Promise<DealListRow[]> {
  const { data, error } = await supabase.from("deals").select(DEAL_LIST_COLS).order("updated_at", { ascending: false });
  if (error) throw new Error("Couldn't load your deals.");
  return ((data ?? []) as unknown as DealListRow[]).map((d) => niceDeal({ ...d, answer: null }) as DealListRow);
}

export async function getDealRow(id: string): Promise<DealRow | null> {
  const { data } = await supabase.from("deals").select("*").eq("id", id).maybeSingle();
  return niceDeal((data as DealRow | null) ?? null);
}

export async function findDealByAddress(address: string): Promise<DealRow | null> {
  // addresses were stored in county caps before display formatting, so match either way
  const safe = address.replace(/[%_\\]/g, "");
  const { data } = await supabase.from("deals").select("*").ilike("address", safe).limit(1).maybeSingle();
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
  const existing = await findDealByAddress(r.subject.address);
  if (existing) {
    const { data, error } = await supabase.from("deals").update(snapshot).eq("id", existing.id).select("*").single();
    if (error || !data) throw new Error("Couldn't update the deal.");
    await logEvent(existing.id, { kind: "note", agent: "pricer", body: `Numbers refreshed from county sales: ${money(r.valuation.lowArv)}–${money(r.valuation.highArv)}, max offer ${money(r.offer.maxOffer)}` });
    return data as DealRow;
  }
  const { data, error } = await supabase
    .from("deals")
    .insert({ ...snapshot, stage: "analyzing", next_step: "Make the seller an offer" })
    .select("*")
    .single();
  if (error || !data) throw new Error("Couldn't start the deal. Try again.");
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

export async function setStage(d: DealRow, stage: Stage, extra: Partial<DealRow> = {}, agent = "closer") {
  const next = STAGES.find((x) => x.key === stage)?.next ?? "";
  const row = await updateDeal(d.id, { stage, next_step: next || null, ...(stage === "closed" ? { closed_at: new Date().toISOString() } : {}), ...extra });
  await logEvent(d.id, { kind: "stage", agent, body: `Moved to ${stageLabel(stage)}` });
  return row;
}

export async function listEvents(dealId: string): Promise<DealEvent[]> {
  const { data } = await supabase.from("deal_events").select("*").eq("deal_id", dealId).order("created_at", { ascending: false }).limit(100);
  return ((data ?? []) as DealEvent[]).map(niceEvent);
}

export async function logEvent(dealId: string, e: Partial<DealEvent>) {
  await supabase.from("deal_events").insert({ deal_id: dealId, ...e });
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

export type LeadFilter = "all" | "off" | "on" | "saved" | "fits";

/** One page of leads, best first, with the filter applied on the server. */
export async function listLeadsPage(filter: LeadFilter, from: number, size = 100): Promise<{ rows: Lead[]; total: number }> {
  let q = supabase.from("leads").select("*", { count: "exact" }).neq("status", "dismissed");
  if (filter === "off" || filter === "on") q = q.eq("market", filter);
  if (filter === "saved") q = q.eq("status", "saved");
  if (filter === "fits") q = q.eq("fits_box", true);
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
    let msg = "Detroit's county records aren't answering right now. Your saved leads are still here. Try Scout again in a few minutes.";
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
