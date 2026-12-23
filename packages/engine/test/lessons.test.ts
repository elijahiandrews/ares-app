import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { PIPELINE_ADDS_PER_DAY } from "../src/agents";
import { failureKind, GENTLE_AFTER, learn, lessonFromRow, lessonLine, lessonPlan, lessonToRow, RETIRE_AFTER_MS, REVIEW_MAX_ADDS, reviewRun, runOutcome, RUN_STEPS, STALLED_AFTER, WAIT_AFTER, WAIT_FIRST_MS, WAIT_MAX_MS, waitMs, type Lesson, type StepResult } from "../src/lessons";

const T0 = new Date("2026-12-23T12:00:00Z");
const later = (ms: number) => new Date(T0.getTime() + ms);
const MIN = 60_000;
/** Run the same failing step n times, 15 minutes apart, and return the file. */
function failTimes(n: number, step: StepResult["step"] = "analyst", error = "TimeoutError: signal timed out"): Lesson[] {
  let file: Lesson[] = [];
  for (let i = 0; i < n; i++) file = learn(file, [{ step, ran: true, error }], later(i * 15 * MIN)).all;
  return file;
}

describe("the agents' lesson file", () => {
  it("sorts failures into kinds and never keeps the message", () => {
    expect(failureKind("TimeoutError: signal timed out")).toBe("timeout");
    expect(failureKind("county 503 for 123 Main St")).toBe("county_error");
    expect(failureKind("db select leads: 500 boom")).toBe("database");
    expect(failureKind("leads insert 409 duplicate")).toBe("database");
    expect(failureKind("something odd")).toBe("other");
    const [l] = learn([], [{ step: "analyst", ran: true, error: "county 503 for 123 Main St, owner Jane Roe" }], T0).all;
    expect(JSON.stringify(l)).not.toMatch(/Main|Jane|503/);
    expect(lessonLine(l)).not.toMatch(/Main|Jane/);
  });

  it("a first failure is written down and changes nothing yet", () => {
    const file = failTimes(1);
    expect(file).toEqual([{ step: "analyst", kind: "timeout", seen: 1, streak: 1, firstSeen: T0.toISOString(), lastSeen: T0.toISOString() }]);
    const plan = lessonPlan(file, later(15 * MIN));
    expect(plan.analyst).toEqual({ skip: false, gentle: false, why: null });
  });

  it("a failure that comes back makes the step gentler, then makes it wait, longer each time, up to 6 hours", () => {
    const twice = failTimes(GENTLE_AFTER);
    expect(lessonPlan(twice, later(60 * MIN)).analyst).toMatchObject({ skip: false, gentle: true });
    const four = failTimes(WAIT_AFTER);
    const last = new Date(four[0].lastSeen).getTime();
    expect(lessonPlan(four, new Date(last + WAIT_FIRST_MS - 1)).analyst.skip).toBe(true);
    expect(lessonPlan(four, new Date(last + WAIT_FIRST_MS)).analyst).toMatchObject({ skip: false, gentle: true }); // the wait is over: try again, gently
    expect(waitMs(WAIT_AFTER + 1)).toBe(2 * WAIT_FIRST_MS);
    expect(waitMs(50)).toBe(WAIT_MAX_MS);
    expect(waitMs(WAIT_AFTER - 1)).toBe(0);
  });

  it("a clean run clears the streak but keeps the count; a step that didn't run changes nothing", () => {
    const file = failTimes(3);
    const idle = learn(file, [{ step: "analyst", ran: false }], later(60 * MIN));
    expect(idle.save).toEqual([]);
    expect(idle.all).toEqual(file);
    const clean = learn(file, [{ step: "analyst", ran: true }], later(60 * MIN));
    expect(clean.all[0]).toMatchObject({ seen: 3, streak: 0 });
    expect(clean.save).toHaveLength(1);
    expect(lessonPlan(clean.all, later(61 * MIN)).analyst).toEqual({ skip: false, gentle: false, why: null });
  });

  it("deal reminders, draft replies and the morning brief are never held or slowed", () => {
    for (const step of ["deals", "envoy", "logger"] as const) {
      const plan = lessonPlan(failTimes(12, step, "db select deals: 500"), later(12 * 15 * MIN));
      expect(plan[step]).toEqual({ skip: false, gentle: false, why: null });
    }
  });

  it("a lesson nobody has hit for 30 days is dropped", () => {
    const file = failTimes(2);
    const out = learn(file, [], later(RETIRE_AFTER_MS + 16 * MIN + 1));
    expect(out.all).toEqual([]);
    expect(out.drop).toHaveLength(1);
    expect(learn(file, [], later(RETIRE_AFTER_MS)).drop).toEqual([]);
  });

  it("each kind of failure on a step is its own line", () => {
    let file = learn([], [{ step: "analyst", ran: true, error: "signal timed out" }], T0).all;
    file = learn(file, [{ step: "analyst", ran: true, error: "db select leads: 500" }], later(15 * MIN)).all;
    expect(file.map((l) => [l.kind, l.streak]).sort()).toEqual([["database", 1], ["timeout", 0]]);
  });

  it("rows round-trip, and a row with an unknown step or kind is ignored", () => {
    const [l] = failTimes(1);
    expect(lessonFromRow(lessonToRow("u1", l))).toEqual(l);
    expect(lessonFromRow({ ...lessonToRow("u1", l), step: "blast" })).toBeNull();
    expect(lessonFromRow({ ...lessonToRow("u1", l), kind: "vibes" })).toBeNull();
  });
});

describe("outcome labels", () => {
  const ok = (step: StepResult["step"]): StepResult => ({ step, ran: true });
  it("done: every step that ran finished clean, or nothing was due", () => {
    expect(runOutcome([ok("analyst"), ok("deals"), { step: "scout", ran: false }], [])).toBe("done");
    expect(runOutcome([], [])).toBe("done");
  });
  it("partial: a step failed or was held while others finished", () => {
    const results: StepResult[] = [ok("deals"), { step: "analyst", ran: true, error: "signal timed out" }];
    expect(runOutcome(results, learn([], results, T0).all)).toBe("partial");
    expect(runOutcome([ok("deals"), { step: "analyst", ran: false, held: true }], [])).toBe("partial");
  });
  it("blocked: the plan has no agents, or everything due was held", () => {
    expect(runOutcome([], [], false)).toBe("blocked");
    expect(runOutcome([{ step: "analyst", ran: false, held: true }], [])).toBe("blocked");
  });
  it("stalled: the same failure has come back three runs in a row", () => {
    const results: StepResult[] = [ok("deals"), { step: "analyst", ran: true, error: "signal timed out" }];
    expect(runOutcome(results, failTimes(STALLED_AFTER - 1))).toBe("partial");
    expect(runOutcome(results, failTimes(STALLED_AFTER))).toBe("stalled");
  });
});

describe("the reviewer pass", () => {
  const all: StepResult[] = RUN_STEPS.map((step) => ({ step, ran: true }));
  it("passes an ordinary report", () => {
    expect(reviewRun({ scout: 12, priced: 30, reused: 20, fits: 4, added: 2, repriced: 1, tasks: 3, drafts: 1, brief: 1 }, all)).toEqual([]);
    expect(reviewRun({}, RUN_STEPS.map((step) => ({ step, ran: false })))).toEqual([]);
  });
  it("catches a report that can't be right", () => {
    expect(reviewRun({ priced: 2, fits: 3 }, all)).toEqual(["more leads marked as fitting than were valued"]);
    expect(reviewRun({ priced: 9, fits: 9, added: REVIEW_MAX_ADDS + 1 }, all)[0]).toMatch(/limit is 5 a day/);
    expect(reviewRun({ priced: -1 }, all)[0]).toMatch(/priced is not a whole number/);
    expect(reviewRun({ drafts: 2 }, all.filter((r) => r.step !== "envoy"))).toEqual(["replies were drafted but the Envoy step didn't run"]);
    expect(reviewRun({}, [{ step: "deals", ran: true, error: "boom" }])).toEqual(['step "deals" failed but the report doesn\'t say so']);
    expect(reviewRun({ dealsError: "boom" }, [{ step: "deals", ran: true, error: "boom" }])).toEqual([]);
  });
  it("uses the same daily limit as Offer", () => {
    expect(REVIEW_MAX_ADDS).toBe(PIPELINE_ADDS_PER_DAY);
  });
});

describe("every step keeps the lesson file (the agents function)", () => {
  const src = readFileSync(new URL("../../../supabase/functions/agents/handler.ts", import.meta.url), "utf8");
  it("every step of a run goes through phase(), and only the steps the engine names", () => {
    const steps = [...src.matchAll(/await phase\(run, "([a-z]+)"/g)].map((m) => m[1]);
    expect([...steps].sort()).toEqual([...RUN_STEPS].sort());
    expect(src).not.toMatch(/await phase\(s,/);
  });
  it("a run reads the lesson file before its first step and closes with the review, the label and the file", () => {
    const body = src.slice(src.indexOf("async function runUser("), src.indexOf("const PROFILE_COLS"));
    expect(body.indexOf("loadLessons(p.id)")).toBeGreaterThan(0);
    expect(body.indexOf("loadLessons(p.id)")).toBeLessThan(body.indexOf("await phase(run,"));
    // every way out of a run closes it
    expect((body.match(/return s;/g) ?? []).length).toBe((body.match(/await closeRun\(/g) ?? []).length);
    const close = src.slice(src.indexOf("async function closeRun("), src.indexOf("type PlanGate"));
    for (const call of ["reviewRun(", "runOutcome(", "learn(", 'insert("agent_lessons"']) expect(close).toContain(call);
  });
});
