// Simplification (Elijah, Dec 18: "begin working on the simplification"). Every feature stays; each one shows up
// where it's needed. A deal screen shows what this stage of this deal needs; the rest waits behind
// "More on this deal". The sidebar shows Bulk analyze and My rentals to the people who use them.
import { introStageOk } from "./intros";
import type { ZipLevel } from "./setup";

/** Where a deal-screen panel goes: on the screen, behind "More on this deal", or nowhere (not relevant at all). */
export type Placement = "show" | "more" | "hide";

export type DealPanel = "owner" | "taxes" | "documents" | "intros";

export interface PanelInput {
  /** The deal's stored stage (lead, analyzing, offer_sent, under_contract, marketing, assigned, at_title, closed, dead). */
  stage: string;
  mode: "investor" | "wholesaler" | "homebuyer";
  /** The deal has a tax status recorded (migration 0051). */
  taxRecorded: boolean;
  /** The taxes columns exist (migration 0051 applied). */
  taxColumns: boolean;
  /** Contract file plus photos on the deal. */
  fileCount: number;
}

const EARLY = ["lead", "analyzing"];
const OUTREACH = ["lead", "analyzing", "offer_sent"];
// accepted and on its way to closing: liens and payoffs matter now
const CLOSING = ["under_contract", "marketing", "assigned", "at_title"];
const DONE = ["closed", "dead"];

/** Which deal-screen panels show, which wait behind "More on this deal", and which are hidden. */
export function dealPanels(p: PanelInput): Record<DealPanel, Placement> {
  const owner: Placement = p.mode !== "homebuyer" && OUTREACH.includes(p.stage) ? "show" : "hide";

  let taxes: Placement = "hide";
  if (p.taxColumns && !DONE.includes(p.stage)) taxes = p.taxRecorded || CLOSING.includes(p.stage) ? "show" : "more";

  // the contract and photos: once an offer is out, or as soon as there's a file on the deal
  const documents: Placement = p.fileCount > 0 || !EARLY.includes(p.stage) ? "show" : "more";

  const intros: Placement = p.mode === "wholesaler" && introStageOk(p.stage) ? "show" : "hide";

  return { owner, taxes, documents, intros };
}

/** Plain names for what "More on this deal" holds, in the order the panels appear. */
export const PANEL_NAME: Record<DealPanel, string> = {
  owner: "Reach the owner",
  taxes: "Taxes and liens",
  documents: "Documents and photos",
  intros: "Buyer intros",
};

/** The panels behind "More on this deal", in screen order. */
export const morePanels = (placed: Record<DealPanel, Placement>): DealPanel[] =>
  (["owner", "taxes", "documents", "intros"] as const).filter((k) => placed[k] === "more");

export interface ExtraTabsInput {
  /** Rows a bulk list may hold on this desk's plan (0 = no Bulk analyze). Null while unknown. */
  bulkRows: number | null;
  /** Rentals saved on this account. Null while unknown. */
  rentals: number | null;
}

/** The web sidebar's extra tabs: shown only to desks that can use them. Settings always links to both. */
export function extraTabs(p: ExtraTabsInput): { bulk: boolean; rentals: boolean } {
  return { bulk: (p.bulkRows ?? 0) > 0, rentals: (p.rentals ?? 0) > 0 };
}

export interface QuietInput {
  /** ZIPs in the buy box. */
  zips: string[];
  /** Open deals (not closed or dead). */
  openDeals: number;
  /** What the agents can do in those ZIPs (setup.ts bestLevel). */
  level?: ZipLevel | null;
}

/**
 * What the command center says when no deal needs the user today. Honest, no busywork: nothing invented, and it
 * says what the agents are doing about it.
 */
export function quietLine(p: QuietInput): { title: string; body: string } {
  const where = p.zips.length === 0 ? "" : p.zips.length <= 3 ? ` in ${p.zips.join(", ")}` : ` in your ${p.zips.length} ZIPs`;
  if (p.zips.length === 0)
    return { title: "Nothing needs you right now", body: "Add the ZIPs you buy in to your buy box and your agents start looking for deals there." };
  // where the agents can't value houses on their own, no deal ever lands by itself: say so instead of "looking"
  const level = p.level ?? "auto";
  if (p.openDeals === 0 && level === "check")
    return { title: "Pick a house to value", body: `Your agents look for owners${where}. Open your leads, pick a house, and Acq.Desk values it and works out your max offer.` };
  if (p.openDeals === 0 && level === "leads")
    return { title: "Start from your leads", body: `Your agents look for owners${where} where county records are loaded. Acq.Desk can't value houses there yet, so no deals land here on their own.` };
  if (p.openDeals === 0)
    return { title: "Nothing needs you right now", body: `Your agents are looking for deals${where}. New ones land here as soon as one fits your buy box.` };
  return { title: "Nothing needs you right now", body: `None of your open deals needs a move today. Your agents are still watching${where}.` };
}
