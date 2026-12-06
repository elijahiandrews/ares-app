/**
 * "Your deals today": a short, stable list to work instead of a pipeline of thousands.
 *
 * Deals the user already worked today stay on the list (so progress reads "2 of 3 worked"),
 * then the rest is filled with the open deals worth the most to them. Only early stages count:
 * a deal under contract has its own closing checklist.
 */
export interface FocusCandidate {
  id: string;
  stage: string;
  /** What the deal is worth to the user (profit, fee or under fair value), from dealUpside. */
  upside: number | null;
  updatedAt?: string | null;
  /** The approved-or-computed max offer: a bigger house is a bigger deal when profit is a flat target. */
  maxOffer?: number | null;
}

export const FOCUS_STAGES = ["lead", "analyzing", "offer_sent"] as const;

export function pickFocus<T extends FocusCandidate>(deals: T[], workedToday: ReadonlySet<string>, n = 3): { picks: T[]; worked: number } {
  if (n <= 0) return { picks: [], worked: 0 };
  const open = deals.filter((d) => d.stage !== "closed" && d.stage !== "dead");
  // Closest to money first (an offer out beats a lead), then the most it's worth to the user, then the bigger deal.
  // At the max offer, investor profit equals the flat profit target on every deal, so upside alone can't rank them.
  const stageRank = (s: string) => Math.max(0, (FOCUS_STAGES as readonly string[]).indexOf(s));
  const byValue = (a: T, b: T) =>
    stageRank(b.stage) - stageRank(a.stage) ||
    (b.upside ?? 0) - (a.upside ?? 0) ||
    (b.maxOffer ?? 0) - (a.maxOffer ?? 0) ||
    String(b.updatedAt ?? "").localeCompare(String(a.updatedAt ?? "")) ||
    a.id.localeCompare(b.id);
  const worked = open.filter((d) => workedToday.has(d.id)).sort(byValue).slice(0, n);
  const fill = open
    .filter((d) => !workedToday.has(d.id) && (FOCUS_STAGES as readonly string[]).includes(d.stage) && (d.upside ?? 0) > 0)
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

/** A local calendar day as "YYYY-MM-DD", for streaks. */
export function dayKey(d: Date): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/**
 * Days in a row the user worked at least one deal. The streak stays alive through today
 * until midnight: it counts back from today if they worked today, else from yesterday.
 * Missing a day starts over; there's no penalty beyond that.
 */
export function workStreak(days: ReadonlySet<string>, today: Date): { days: number; today: boolean } {
  const d = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  const workedToday = days.has(dayKey(d));
  if (!workedToday) d.setDate(d.getDate() - 1);
  let n = 0;
  while (days.has(dayKey(d))) {
    n++;
    d.setDate(d.getDate() - 1);
  }
  return { days: n, today: workedToday };
}
