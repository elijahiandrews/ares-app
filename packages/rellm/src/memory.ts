// The account brain (RELLM Spec §2a): each account's memory, calibration and standing orders.
// Pure functions: the `brain` function loads one account's rows and passes them in.
import type { AccountBrain, DecisionFacts, Memory, Outcome, Suggestion } from "./types";
import { checkText } from "./guardrails";

/** Calibration only applies after this many closed deals with real numbers (Spec §2a). */
export const MIN_OUTCOMES = 3;
/** The latest outcomes that count. */
const WINDOW = 10;

const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
const money = (n: number) => `$${Math.round(n).toLocaleString("en-US")}`;

export interface Calibration {
  metric: Outcome["metric"];
  /** actual / estimate, the median of the latest outcomes, held between 0.5 and 2. */
  factor: number;
  n: number;
  deals: string[];
}

/** One factor per metric from this account's closed deals, or none below `MIN_OUTCOMES`. */
export function calibrationFrom(outcomes: Outcome[]): Calibration[] {
  const out: Calibration[] = [];
  for (const metric of ["rehab", "arv", "days"] as const) {
    const rows = outcomes
      .filter((o) => o.metric === metric && o.estimate > 0 && o.actual > 0)
      .sort((a, b) => b.closedAt.localeCompare(a.closedAt))
      .slice(0, WINDOW);
    if (rows.length < MIN_OUTCOMES) continue;
    const f = Math.min(2, Math.max(0.5, median(rows.map((r) => r.actual / r.estimate))));
    out.push({ metric, factor: Math.round(f * 1000) / 1000, n: rows.length, deals: rows.map((r) => r.dealId) });
  }
  return out;
}

const pct = (f: number) => {
  const p = Math.round(Math.abs(f - 1) * 100);
  return p === 0 ? "right on" : `${p}% ${f > 1 ? "over" : "under"}`;
};

/**
 * Repairs adjusted by the account's own track record, rounded down to $500 like the engine's estimate.
 * The max offer formula is untouched: this only changes the repairs input, and the line says so.
 */
export function calibratedRehab(estimate: number, cal: Calibration[]): { value: number; line: string | null; deals: string[] } {
  const c = cal.find((x) => x.metric === "rehab");
  if (!c || c.factor === 1) return { value: estimate, line: null, deals: [] };
  const value = Math.floor((estimate * c.factor) / 500) * 500;
  return {
    value,
    line: `Repairs ${money(value)} (our estimate ${money(estimate)}; your last ${c.n} rehabs ran ${pct(c.factor)})`,
    deals: c.deals,
  };
}

/** The ARV track record, shown as a note only: fixed-up values are never changed by calibration. */
export function arvNote(cal: Calibration[]): string | null {
  const c = cal.find((x) => x.metric === "arv");
  if (!c || Math.abs(c.factor - 1) < 0.03) return null;
  return `Your last ${c.n} resales came in ${pct(c.factor)} our fixed-up value.`;
}

/**
 * Hard isolation: the brain only reads the asking account's memories and outcomes. A row from any other account
 * is dropped (and counted, so tests and logs can prove it never happens).
 */
export function isolate(brain: AccountBrain, accountId: string): { brain: AccountBrain; dropped: number } {
  const memories = brain.memories.filter((m) => m.accountId === accountId);
  const dropped = brain.memories.length - memories.length + (brain.accountId === accountId ? 0 : brain.outcomes.length);
  return {
    brain: { accountId, memories, outcomes: brain.accountId === accountId ? brain.outcomes : [] },
    dropped,
  };
}

const facts = (m: Memory) => m.facts as DecisionFacts;

/**
 * Learned patterns, offered as buy-box changes the user can accept. Never applied by the brain (Spec §2a).
 * - Size: 4+ passes on houses bigger than every house approved (with 2+ approvals) suggests a size ceiling.
 * - ZIP: 3+ passes in a ZIP with no approvals there suggests dropping it.
 */
export function suggestPatterns(memories: Memory[], box: { sqftMax?: number }): Suggestion[] {
  const decisions = memories.filter((m) => m.kind === "decision");
  const approved = decisions.filter((m) => facts(m).action === "approved");
  const passed = decisions.filter((m) => facts(m).action === "passed");
  const out: Suggestion[] = [];

  const approvedSizes = approved.map((m) => facts(m).sqft).filter((n): n is number => !!n && n > 0);
  if (approvedSizes.length >= 2) {
    const ceiling = Math.max(...approvedSizes);
    const bigPasses = passed.filter((m) => (facts(m).sqft ?? 0) > ceiling);
    if (bigPasses.length >= 4 && (box.sqftMax == null || box.sqftMax > ceiling)) {
      const v = Math.ceil(ceiling / 100) * 100;
      out.push({
        kind: "buy_box",
        field: "sqftMax",
        value: v,
        text: `You passed on ${bigPasses.length} houses over ${v.toLocaleString("en-US")} sq ft and approved none that size. Set a ${v.toLocaleString("en-US")} sq ft limit on your buy box?`,
        from: bigPasses.map((m) => m.id),
      });
    }
  }

  const byZip = new Map<string, { passes: Memory[]; approvals: number }>();
  for (const m of decisions) {
    const z = facts(m).zip;
    if (!z) continue;
    const e = byZip.get(z) ?? { passes: [], approvals: 0 };
    if (facts(m).action === "passed") e.passes.push(m);
    else if (facts(m).action === "approved") e.approvals++;
    byZip.set(z, e);
  }
  for (const [zip, e] of byZip) {
    if (e.passes.length >= 3 && e.approvals === 0) {
      out.push({
        kind: "buy_box",
        field: "dropZip",
        value: zip,
        text: `You passed on all ${e.passes.length} deals in ${zip}. Take ${zip} off your buy box?`,
        from: e.passes.map((m) => m.id),
      });
    }
  }
  return out;
}

/** Words that make an order to the agents a standing one, rather than a one-time request. */
const STANDING = /\b(always|never|from now on|every time|going forward|each time|don'?t ever|stop (doing|sending|adding)|focus on|only (show|add|send|text|look at)|until i say)\b/i;

/**
 * Whether an order given through Talk to your agents is a standing order worth remembering, and whether it's
 * allowed. An order that breaks a rule is kept out of the brain and answered with the reason.
 */
export function standingOrder(text: string): { standing: boolean; refused: ReturnType<typeof checkText> } {
  return { standing: STANDING.test(text), refused: checkText(text) };
}

/** The account's live standing orders, newest first, minus any that break a rule. */
export function activeOrders(memories: Memory[]): Memory[] {
  return memories
    .filter((m) => m.kind === "order" && !checkText(m.content))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

/**
 * Voice: when the user rewrites an Envoy draft before sending it, the brain keeps the before and after, so later drafts
 * can start closer to how they write. Returns null when nothing meaningful changed (spacing, case or punctuation only),
 * or when either text carries a dollar amount (prices are never learned from or reused in writing).
 */
export function voiceEdit(draft: string, sent: string): { content: string; facts: { before: string; after: string } } | null {
  const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9 ]+/g, " ").replace(/\s+/g, " ").trim();
  const before = draft.trim().slice(0, 600), after = sent.replace(/\s*Reply STOP to opt out\.?\s*$/i, "").trim().slice(0, 600);
  if (!before || !after || norm(before) === norm(after)) return null;
  if (/\$\s?\d/.test(before + after)) return null;
  const clip = (s: string) => (s.length > 160 ? `${s.slice(0, 157)}…` : s);
  return { content: `You rewrote a draft: "${clip(before)}" → "${clip(after)}"`, facts: { before, after } };
}
