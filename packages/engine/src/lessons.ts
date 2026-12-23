// The agents' lesson file (Elijah, 2026-12-23: "Update every agent run so they keep a lesson file …
// enforce this in the engine code as well so its in the app code"; "also add the reviewer pass and outcome labels").
//
// Every account run reads its lessons before it works, and writes them after:
//   1. LESSONS: when a step of a run fails, the run records which step and what kind of failure (never the
//      message: messages can carry an address). A failure that keeps coming back changes the next run:
//      the county-facing steps go gentler, then wait, instead of hitting the same wall every 15 minutes.
//      A clean run of a step clears its streak; a lesson not seen for 30 days is dropped.
//   2. OUTCOME LABEL: every run ends as done, partial, blocked or stalled.
//   3. REVIEW: a second check of the run's own report, written apart from the code that produced it.
// Pure functions; the `agents` Edge Function does the I/O (table `agent_lessons`, service role only).
// Lessons never touch a value, a max offer, a verdict or an approval: they only change how hard a step tries.
// Import from "@ares/engine/src/lessons", not the engine index, so other function bundles don't change.

/** The steps of one account run, in order. The `agents` function may run no step outside this list. */
export const RUN_STEPS = ["scout", "analyst", "deals", "envoy", "logger"] as const;
export type RunStep = (typeof RUN_STEPS)[number];

/** What kind of failure it was. Kinds, not messages, are what gets kept. */
export const FAILURE_KINDS = ["timeout", "county_error", "database", "out_of_time", "other"] as const;
export type FailureKind = (typeof FAILURE_KINDS)[number];

/** One line of an account's lesson file. */
export interface Lesson {
  step: RunStep;
  kind: FailureKind;
  /** How many runs have hit it, ever. */
  seen: number;
  /** How many runs in a row have hit it; 0 after a clean run of the step. */
  streak: number;
  firstSeen: string;
  lastSeen: string;
}

/** What one step did in this run. `ran` false = not due, gated by the plan, or held back by a lesson. */
export interface StepResult {
  step: RunStep;
  ran: boolean;
  error?: string | null;
  /** Held back by a lesson (`lessonPlan` said skip). */
  held?: boolean;
}

/** What a step should do differently this run. */
export interface StepPlan {
  /** Don't run the step this time. */
  skip: boolean;
  /** Run it, but ask for less at once. */
  gentle: boolean;
  why: string | null;
}

export type RunOutcome = "done" | "partial" | "blocked" | "stalled";

const MIN = 60_000;
const DAY = 24 * 60 * MIN;
/** Go gentler once a failure has hit this many runs in a row… */
export const GENTLE_AFTER = 2;
/** …and wait once it has hit this many. The wait doubles each time, up to WAIT_MAX_MS. */
export const WAIT_AFTER = 4;
export const WAIT_FIRST_MS = 30 * MIN;
export const WAIT_MAX_MS = 6 * 60 * MIN;
/** A lesson nobody has hit for this long is dropped. */
export const RETIRE_AFTER_MS = 30 * DAY;
/** A run is "stalled" when a failure has come back this many runs in a row. */
export const STALLED_AFTER = 3;

/**
 * Only steps that mostly wait on a county server may be slowed or held. Deal reminders, draft replies and the
 * morning brief are duties to the user: they are tried on every run, whatever the lesson file says.
 */
const MAY_HOLD: readonly RunStep[] = ["scout", "analyst"];

/** Sort a failure message into a kind. The message itself is never kept. */
export function failureKind(message: string | null | undefined): FailureKind {
  const m = String(message ?? "").toLowerCase();
  if (/\bdb (select|insert|update|delete|rpc)\b|postgrest|leads insert/.test(m)) return "database";
  const timedOut = /timeout|timed out|aborterror|aborted|signal/.test(m);
  const county = /county|arcgis|socrata|detroit|parcel|assessor|fetch failed|\b(429|5\d\d)\b/.test(m);
  if (timedOut) return /budget|deadline/.test(m) && !county ? "out_of_time" : "timeout";
  if (/budget|deadline|out of time/.test(m)) return "out_of_time";
  if (county) return "county_error";
  return "other";
}

const STEP_NAME: Record<RunStep, string> = { scout: "Scout", analyst: "Analyst", deals: "The deal checks", envoy: "Envoy", logger: "Logger" };
const KIND_WORDS: Record<FailureKind, string> = {
  timeout: "a server (most often the county's) didn't answer in time",
  county_error: "the county answered with an error",
  database: "a database call failed",
  out_of_time: "the run ran out of time",
  other: "a step failed",
};

/** A lesson in plain words, for logs and for whoever reads the table. No address, name or id can be in it. */
export function lessonLine(l: Lesson): string {
  const n = `${l.seen} run${l.seen === 1 ? "" : "s"}`;
  const now = l.streak >= WAIT_AFTER && MAY_HOLD.includes(l.step) ? "waits before trying again" : l.streak >= GENTLE_AFTER && MAY_HOLD.includes(l.step) ? "asks for less at once" : l.streak > 0 ? "watching" : "cleared";
  return `${STEP_NAME[l.step]}: ${KIND_WORDS[l.kind]} (${n}, ${l.streak} in a row): ${now}`;
}

/** How long a step waits after a failure that has hit `streak` runs in a row. 0 below WAIT_AFTER. */
export function waitMs(streak: number): number {
  if (streak < WAIT_AFTER) return 0;
  return Math.min(WAIT_MAX_MS, WAIT_FIRST_MS * 2 ** Math.min(20, streak - WAIT_AFTER));
}

/** Read the lesson file before the run: what each step does differently this time. */
export function lessonPlan(lessons: readonly Lesson[], now: Date): Record<RunStep, StepPlan> {
  const plan = {} as Record<RunStep, StepPlan>;
  for (const step of RUN_STEPS) {
    plan[step] = { skip: false, gentle: false, why: null };
    if (!MAY_HOLD.includes(step)) continue;
    // the lesson with the longest live streak decides
    const worst = lessons.filter((l) => l.step === step && l.streak > 0).sort((a, b) => b.streak - a.streak)[0];
    if (!worst) continue;
    const until = new Date(worst.lastSeen).getTime() + waitMs(worst.streak);
    if (worst.streak >= WAIT_AFTER && now.getTime() < until) {
      plan[step] = { skip: true, gentle: true, why: `${KIND_WORDS[worst.kind]} ${worst.streak} runs in a row; trying again after ${new Date(until).toISOString()}` };
    } else if (worst.streak >= GENTLE_AFTER) {
      plan[step] = { skip: false, gentle: true, why: `${KIND_WORDS[worst.kind]} ${worst.streak} runs in a row; asking for less at once` };
    }
  }
  return plan;
}

/**
 * Write the lesson file after the run. A step that failed adds or bumps its lesson; a step that ran clean
 * clears its streaks; a step that didn't run changes nothing. Returns the rows to save and the rows to drop.
 */
export function learn(lessons: readonly Lesson[], results: readonly StepResult[], now: Date): { save: Lesson[]; drop: Lesson[]; all: Lesson[] } {
  const at = now.toISOString();
  const key = (l: { step: RunStep; kind: FailureKind }) => `${l.step}:${l.kind}`;
  const file = new Map(lessons.map((l) => [key(l), { ...l }]));
  const touched = new Set<string>();
  for (const r of results) {
    if (!RUN_STEPS.includes(r.step) || !r.ran) continue;
    const kind = r.error ? failureKind(r.error) : null;
    for (const l of file.values()) {
      // a clean run clears every streak of the step; a failure clears the streaks of the step's other kinds
      if (l.step === r.step && l.kind !== kind && l.streak !== 0) {
        l.streak = 0;
        touched.add(key(l));
      }
    }
    if (!kind) continue;
    const k = key({ step: r.step, kind });
    const had = file.get(k);
    if (had) {
      had.seen += 1;
      had.streak += 1;
      had.lastSeen = at;
    } else file.set(k, { step: r.step, kind, seen: 1, streak: 1, firstSeen: at, lastSeen: at });
    touched.add(k);
  }
  const drop: Lesson[] = [];
  for (const [k, l] of file) {
    if (now.getTime() - new Date(l.lastSeen).getTime() > RETIRE_AFTER_MS) {
      drop.push(l);
      file.delete(k);
      touched.delete(k);
    }
  }
  const all = [...file.values()];
  return { save: all.filter((l) => touched.has(key(l))), drop, all };
}

/**
 * The run's label.
 * - blocked: nothing could run for a reason outside the run (the plan doesn't include agents, or every step due was held).
 * - stalled: a failure has now come back STALLED_AFTER runs in a row.
 * - partial: at least one step failed or was held, and at least one finished.
 * - done: every step that ran finished clean (a run with nothing due is done).
 */
export function runOutcome(results: readonly StepResult[], lessonsAfter: readonly Lesson[], gateAllowed = true): RunOutcome {
  if (!gateAllowed) return "blocked";
  const ran = results.filter((r) => r.ran);
  const failed = ran.filter((r) => r.error);
  const held = results.filter((r) => r.held);
  if (failed.some((r) => lessonsAfter.some((l) => l.step === r.step && l.kind === failureKind(r.error) && l.streak >= STALLED_AFTER))) return "stalled";
  if (!ran.length && held.length) return "blocked";
  if (failed.length || held.length) return "partial";
  return "done";
}

/** The most a single run may add to a pipeline (the day's allowance; engine `PIPELINE_ADDS_PER_DAY`). */
export const REVIEW_MAX_ADDS = 5;

/**
 * The reviewer pass: a second look at the run's own report before it is saved, written apart from the code
 * that produced the numbers. Returns what's wrong, or nothing. A failed review is saved on the run
 * (`review`), logged, and makes the run "partial" at best; it never changes a deal.
 */
export function reviewRun(summary: Readonly<Record<string, unknown>>, results: readonly StepResult[]): string[] {
  const problems: string[] = [];
  const n = (k: string) => (summary[k] == null ? 0 : Number(summary[k]));
  for (const k of ["scout", "priced", "reused", "fits", "added", "repriced", "tasks", "drafts", "brief"]) {
    if (summary[k] != null && !(Number.isInteger(n(k)) && n(k) >= 0)) problems.push(`${k} is not a whole number of zero or more`);
  }
  if (n("fits") > n("priced")) problems.push("more leads marked as fitting than were valued");
  if (n("added") > REVIEW_MAX_ADDS) problems.push(`added ${n("added")} deals in one run; the limit is ${REVIEW_MAX_ADDS} a day`);
  if (n("brief") > 1) problems.push("more than one morning brief in one run");
  const did = (step: RunStep) => results.some((r) => r.step === step && r.ran);
  if ((n("priced") > 0 || n("added") > 0) && !did("analyst")) problems.push("leads were valued or added but the Analyst step didn't run");
  if (n("scout") > 0 && !did("scout")) problems.push("leads were found but the Scout step didn't run");
  if (n("drafts") > 0 && !did("envoy")) problems.push("replies were drafted but the Envoy step didn't run");
  if (n("brief") > 0 && !did("logger")) problems.push("a brief was written but the Logger step didn't run");
  const seen = new Set<string>();
  for (const r of results) {
    if (!RUN_STEPS.includes(r.step)) problems.push(`unknown step "${String(r.step)}"`);
    if (seen.has(r.step)) problems.push(`step "${r.step}" was recorded twice`);
    seen.add(r.step);
    if (r.error && summary[`${r.step}Error`] == null && summary.pricerError == null) problems.push(`step "${r.step}" failed but the report doesn't say so`);
  }
  return problems;
}

/** A row of table `agent_lessons` (snake_case columns). */
export interface LessonRow { user_id: string; step: string; kind: string; seen: number; streak: number; first_seen: string; last_seen: string }

export const lessonFromRow = (r: LessonRow): Lesson | null =>
  (RUN_STEPS as readonly string[]).includes(r.step) && (FAILURE_KINDS as readonly string[]).includes(r.kind)
    ? { step: r.step as RunStep, kind: r.kind as FailureKind, seen: Number(r.seen) || 1, streak: Number(r.streak) || 0, firstSeen: r.first_seen, lastSeen: r.last_seen }
    : null;

export const lessonToRow = (userId: string, l: Lesson): LessonRow => ({ user_id: userId, step: l.step, kind: l.kind, seen: l.seen, streak: l.streak, first_seen: l.firstSeen, last_seen: l.lastSeen });
