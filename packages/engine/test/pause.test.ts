import { describe, expect, it } from "vitest";
import { dunningEmail, PAUSE_MAX_MONTHS, pauseEnd, pauseProblem, pausedLine } from "../src/billing";

describe("pause instead of cancel", () => {
  const now = new Date("2027-01-31T15:00:00Z");
  it("pauses 1 to 3 months, clamped to the month's last day", () => {
    expect(pauseEnd(now, 1)!.toISOString().slice(0, 10)).toBe("2027-02-28");
    expect(pauseEnd(now, 3)!.toISOString().slice(0, 10)).toBe("2027-04-30");
    expect(pauseEnd(now, 0)).toBeNull();
    expect(pauseEnd(now, PAUSE_MAX_MONTHS + 1)).toBeNull();
    expect(pauseEnd(now, 1.5)).toBeNull();
  });
  it("only pauses a paid, active plan", () => {
    expect(pauseProblem("active", null, now)).toBeNull();
    expect(pauseProblem("trialing", null, now)).toMatch(/trial/);
    expect(pauseProblem("past_due", null, now)).toMatch(/card/);
    expect(pauseProblem("canceled", null, now)).toMatch(/no active plan/);
    expect(pauseProblem("active", "2027-03-01T00:00:00Z", now)).toMatch(/already paused/);
  });
  it("says the price and Founder seat are kept and the agents stop", () => {
    const l = pausedLine("2027-03-15T18:00:00Z", true);
    expect(l).toContain("March 15, 2027");
    expect(l).toContain("Founder price and seat are kept");
    expect(l).toContain("agents are stopped");
  });
});

describe("dunning notices", () => {
  it("says what failed, when the next try is and how to fix it, with no marketing", () => {
    const e = dunningEmail({ amountCents: 10000, attempt: 1, next: new Date("2027-02-05T18:00:00Z"), founder: true });
    expect(e.subject).toBe("Your Acq.Desk payment didn't go through");
    expect(e.text).toContain("$100.00");
    expect(e.text).toContain("February 5, 2027");
    expect(e.text).toContain("MANAGE BILLING");
    expect(e.text).toContain("billing notice");
    expect(e.text).not.toMatch(/upgrade|offer|deal of|discount/i);
  });
  it("gives a last notice when Stripe stops retrying", () => {
    const e = dunningEmail({ amountCents: 14900, attempt: 4, next: null, founder: false });
    expect(e.subject).toMatch(/^Last notice/);
    expect(e.text).toContain("(try 4)");
    expect(e.text).toContain("will end unless the card is updated");
    expect(e.text).not.toContain("Founder");
  });
});
