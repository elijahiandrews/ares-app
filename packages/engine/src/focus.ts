/**
 * "Your deals today": a short, stable list to work instead of a pipeline of thousands.
 *
 * Deals the user already worked today stay on the list (so progress reads "2 of 3 worked"),
 * then the rest is filled with the open deals worth the most to them. Early stages count, and a wholesaler's house
 * under contract with no buyer yet comes before all of them: that one has an end date (`needsBuyer`). Any other signed
 * deal has its own closing checklist.
 */
export interface FocusCandidate {
  id: string;
  stage: string;
  /** What the deal is worth to the user (profit, fee or under fair value), from dealUpside. */
  upside: number | null;
  updatedAt?: string | null;
  /** The approved-or-computed max offer: a bigger house is a bigger deal when profit is a flat target. */
  maxOffer?: number | null;
  /** Something on it is due today (a follow-up the user set): it comes first. */
  due?: boolean;
  /** It was tried in the last week and nothing is due yet: another house gets the place (focusHints). */
  resting?: boolean;
  /** Under contract with the days running and no buyer yet (needsBuyer): nothing on the list matters more. */
  clock?: boolean;
}

/** A wholesaler's signed house nobody has agreed to buy yet. */
export const needsBuyer = (stage: string, mode: string | null | undefined): boolean => mode === "wholesaler" && (stage === "under_contract" || stage === "marketing");

export const FOCUS_STAGES = ["lead", "analyzing", "offer_sent"] as const;

export function pickFocus<T extends FocusCandidate>(deals: T[], workedToday: ReadonlySet<string>, n = 3): { picks: T[]; worked: number } {
  if (n <= 0) return { picks: [], worked: 0 };
  const open = deals.filter((d) => d.stage !== "closed" && d.stage !== "dead");
  // Closest to money first (an offer out beats a lead), then the most it's worth to the user, then the bigger deal.
  // At the max offer, investor room under the line is $0 on every deal, so upside alone can't rank them.
  const stageRank = (s: string) => Math.max(0, (FOCUS_STAGES as readonly string[]).indexOf(s));
  const byValue = (a: T, b: T) =>
    Number(!!b.clock) - Number(!!a.clock) ||
    Number(!!b.due) - Number(!!a.due) ||
    stageRank(b.stage) - stageRank(a.stage) ||
    (b.upside ?? 0) - (a.upside ?? 0) ||
    (b.maxOffer ?? 0) - (a.maxOffer ?? 0) ||
    String(b.updatedAt ?? "").localeCompare(String(a.updatedAt ?? "")) ||
    a.id.localeCompare(b.id);
  // At its own max offer an investor's or homebuyer's deal shows $0 of extra room by design (dealUpside), and it is still
  // a deal: it counts as long as there is something to offer.
  const worth = (d: T) => (d.upside ?? 0) > 0 || (d.upside === 0 && (d.maxOffer ?? 0) > 0);
  const worked = open.filter((d) => workedToday.has(d.id)).sort(byValue).slice(0, n);
  const fill = open
    .filter((d) => !workedToday.has(d.id) && (d.clock || ((!d.resting || d.due) && (FOCUS_STAGES as readonly string[]).includes(d.stage) && worth(d))))
    .sort(byValue)
    .slice(0, n - worked.length);
  return { picks: [...worked, ...fill], worked: worked.length };
}

/**
 * Is this deal event something the user did (not agent background work)?
 * Calls and texts logged, follow-ups done, a max offer or offer range approved, or a stage move
 * past Analyzing (logging an offer moves the deal to Offer sent).
 */
export function isUserAction(e: { kind: string; body?: string | null; done_at?: string | null }): boolean {
  const body = e.body ?? "";
  if (e.kind === "call" || e.kind === "text") return true;
  if (e.kind === "followup") return !!e.done_at;
  if (e.kind === "offer") return /^(Max offer approved|Offer range approved)/.test(body);
  if (e.kind === "stage") return /^Moved to /.test(body) && !/^Moved to (Lead|Analyzing)$/.test(body);
  return false;
}

/** How long a house rests after a call, text or email with nothing to follow up. */
export const REST_DAYS = 7;
export interface TryEvent {
  deal_id: string | null;
  kind: string;
  created_at: string;
  due_at?: string | null;
  done_at?: string | null;
  /** Set on agents' reminders; a follow-up the user's own work made has none. */
  task_key?: string | null;
}

/**
 * Which deals have a follow-up due, and which can rest. The AI test user saw the same dead-end house on 17 of 20 days:
 * nothing took a tried house off today's list. Reads the last week's calls, texts and emails, and the open follow-ups.
 */
export function focusHints(events: TryEvent[], now = new Date()): { due: Set<string>; resting: Set<string> } {
  const due = new Set<string>(), resting = new Set<string>();
  const endOfDay = new Date(now);
  endOfDay.setHours(23, 59, 59, 999);
  const since = now.getTime() - REST_DAYS * 86_400_000;
  for (const e of events) {
    if (!e.deal_id) continue;
    if (e.kind === "followup") {
      if (e.done_at || !e.due_at || (e.task_key && !e.task_key.startsWith("seller-followup:"))) continue;
      if (Date.parse(e.due_at) <= endOfDay.getTime()) due.add(e.deal_id);
      else resting.add(e.deal_id); // the next move is set for another day
    } else if ((e.kind === "call" || e.kind === "text" || e.kind === "email") && Date.parse(e.created_at) >= since) resting.add(e.deal_id);
  }
  for (const id of due) resting.delete(id);
  return { due, resting };
}
