import { describe, expect, it } from "vitest";
import { intervalOf, pauseProblem, planKey, activeMeansPaid, HOME_MIN_MONTHS, homeMinimumEnd, inHomeMinimum, CHECKOUT_KEYS, PRICES, trialDaysFor, agentsAllowed, checkoutGate, earnedHeadStart, isFounderKey, lookupKey, seatChange, signupAllowed } from "../src/billing";

const gate = { waitlistOpenAt: "2027-01-01T06:00:00Z", publicOpenAt: "2027-01-02T06:00:00Z" };
const at = (iso: string) => new Date(iso);

describe("checkout gate", () => {
  it("is closed to everyone before the head start", () => {
    expect(checkoutGate(gate, at("2026-12-31T23:00:00Z"), true)).toEqual({ open: false, reason: "not_open", opensAt: gate.waitlistOpenAt });
  });
  it("opens to waitlist members only during the head start", () => {
    expect(checkoutGate(gate, at("2027-01-01T06:00:00Z"), true)).toEqual({ open: true, phase: "waitlist" });
    expect(checkoutGate(gate, at("2027-01-01T12:00:00Z"), false)).toEqual({ open: false, reason: "waitlist_only", opensAt: gate.publicOpenAt });
  });
  it("opens to everyone at the public time", () => {
    expect(checkoutGate(gate, at("2027-01-02T06:00:00Z"), false)).toEqual({ open: true, phase: "public" });
  });
  it("stays closed when nothing is configured", () => {
    expect(checkoutGate({}, at("2030-01-01T00:00:00Z"), true).open).toBe(false);
  });
});

describe("head start", () => {
  it("needs a waitlist join before the head start opened", () => {
    expect(earnedHeadStart("2026-12-31T23:59:00Z", gate)).toBe(true);
    expect(earnedHeadStart("2027-01-01T06:00:00Z", gate)).toBe(false);
    expect(earnedHeadStart(null, gate)).toBe(false);
  });
});

describe("prices", () => {
  it("is Founder $100/mo, Pro $150/mo, Ultra $450/mo, Starter $50/mo, Custom from $6,000/yr", () => {
    expect(PRICES.founder_monthly).toBe(10000);
    expect(PRICES.standard_monthly).toBe(15000);
    expect(PRICES.home_monthly).toBe(5000);
    expect(PRICES.starter_monthly).toBe(4900);
    expect(PRICES.desk_pro_monthly).toBe(45000);
    expect(PRICES.custom_annual).toBe(600000);
    expect(CHECKOUT_KEYS).toEqual(["founder_monthly", "standard_monthly", "desk_pro_monthly", "home_monthly", "founder_annual", "standard_annual", "desk_pro_annual", "home_annual"]);
    expect(PRICES.home_monthly).toBe(5000);
    expect(trialDaysFor(false)).toBe(7);
    expect(trialDaysFor(false, 30)).toBe(30);
    expect(trialDaysFor(true)).toBeNull();
  });
  it("yearly is twelve months at the same rate, for every plan sold", () => {
    expect([PRICES.home_annual, PRICES.standard_annual, PRICES.founder_annual, PRICES.desk_pro_annual]).toEqual([60000, 180000, 120000, 540000]);
    for (const k of ["home", "standard", "founder", "desk_pro"] as const) expect(PRICES[`${k}_annual`]).toBe(PRICES[`${k}_monthly`] * 12);
  });
  it("finds the price for a plan, a tier and how it's billed", () => {
    expect(planKey("home", "standard", "annual")).toBe("home_annual");
    expect(planKey("desk", "founder", "annual")).toBe("founder_annual");
    expect(planKey("desk", "standard", "monthly")).toBe("standard_monthly");
    expect(planKey("desk_pro", "standard", "annual")).toBe("desk_pro_annual");
    expect([intervalOf("home_annual"), intervalOf("home_monthly"), intervalOf(null)]).toEqual(["annual", "monthly", "monthly"]);
  });
  it("a yearly plan never pauses, or a pause over its renewal would void a whole year", () => {
    const now = at("2027-12-20T00:00:00Z");
    expect(pauseProblem("active", null, now)).toBeNull();
    expect(pauseProblem("active", null, now, "annual")).toMatch(/Yearly plans can't be paused/);
  });
  it("builds and recognizes lookup keys", () => {
    expect(lookupKey("founder")).toBe("founder_monthly");
    expect(lookupKey("standard")).toBe("standard_monthly");
    expect(isFounderKey("founder_monthly")).toBe(true);
    expect(isFounderKey("founder_annual")).toBe(true);
    expect(isFounderKey("standard_annual")).toBe(false);
    expect(isFounderKey("custom_annual")).toBe(false);
    expect(isFounderKey("standard_monthly")).toBe(false);
  });
});

describe("Homebuyer's 3-month minimum", () => {
  it("ends on the third monthly renewal date, to the second", () => {
    expect(HOME_MIN_MONTHS).toBe(3);
    expect(homeMinimumEnd(at("2027-01-05T14:03:09Z")).toISOString()).toBe("2027-04-05T14:03:09.000Z");
    expect(homeMinimumEnd(at("2027-11-30T01:00:00Z")).toISOString()).toBe("2028-02-29T01:00:00.000Z");
  });
  it("is over exactly at that date", () => {
    const start = at("2027-01-05T14:03:09Z");
    expect(inHomeMinimum(start, at("2027-04-05T14:03:08Z"))).toBe(true);
    expect(inHomeMinimum(start, at("2027-04-05T14:03:09Z"))).toBe(false);
  });
});

describe("signup gate", () => {
  const open = "2027-01-02T06:00:00Z";
  it("requires the waitlist or an invite before public signup, and the flag defaults on", () => {
    const now = at("2026-12-02T00:00:00Z");
    expect(signupAllowed({ publicOpenAt: open, now, onWaitlist: false, invited: false })).toBe(false);
    expect(signupAllowed({ requiresWaitlist: null, publicOpenAt: open, now, onWaitlist: true, invited: false })).toBe(true);
    expect(signupAllowed({ publicOpenAt: open, now, onWaitlist: false, invited: true })).toBe(true);
  });
  it("opens to everyone at the public time, and the flag can turn the gate off", () => {
    expect(signupAllowed({ publicOpenAt: open, now: at("2027-01-02T06:00:00Z"), onWaitlist: false, invited: false })).toBe(true);
    expect(signupAllowed({ requiresWaitlist: false, publicOpenAt: open, now: at("2026-12-02T00:00:00Z"), onWaitlist: false, invited: false })).toBe(true);
  });
  it("stays closed when no public date is set", () => {
    expect(signupAllowed({ now: at("2030-01-01T00:00:00Z"), onWaitlist: false, invited: false })).toBe(false);
  });
});

describe("agents entitlement", () => {
  const enforceAt = "2027-01-01T06:00:00Z";
  it("lets every account run before enforcement", () => {
    expect(agentsAllowed({ enforceAt, status: null }, at("2026-12-15T00:00:00Z"))).toBe(true);
    expect(agentsAllowed({ status: null }, at("2030-01-01T00:00:00Z"))).toBe(true);
  });
  it("after enforcement, needs a live subscription or a comp", () => {
    const now = at("2027-01-05T00:00:00Z");
    expect(agentsAllowed({ enforceAt, status: null }, now)).toBe(false);
    expect(agentsAllowed({ enforceAt, status: "active" }, now)).toBe(true);
    expect(agentsAllowed({ enforceAt, status: "past_due" }, now)).toBe(true);
    expect(agentsAllowed({ enforceAt, status: "canceled" }, now)).toBe(false);
    expect(agentsAllowed({ enforceAt, comped: true }, now)).toBe(true);
  });
  it("the billing_enforced switch turns it on early", () => {
    expect(agentsAllowed({ enforced: true, enforceAt, status: null }, at("2026-12-15T00:00:00Z"))).toBe(false);
  });
  it("when plans are enforced, Explore has no agents, Home keeps its scan, and a comp stays on Desk", () => {
    const now = at("2027-01-05T00:00:00Z");
    expect(agentsAllowed({ plansMode: "enforce", plan: "explore" }, now)).toBe(false);
    expect(agentsAllowed({ plansMode: "enforce", plan: "home", status: "active" }, now)).toBe(true);
    expect(agentsAllowed({ plansMode: "enforce", plan: "home", status: null }, now)).toBe(false);
    expect(agentsAllowed({ plansMode: "enforce", plan: "explore", comped: true }, now)).toBe(true);
    expect(agentsAllowed({ plansMode: "shadow", plan: "explore", status: null }, now)).toBe(true);
  });
});

describe("founder seats", () => {
  it("takes on checkout, releases on expiry, lapses when the subscription ends", () => {
    expect(seatChange("checkout.session.completed")).toBe("take");
    expect(seatChange("checkout.session.expired")).toBe("release");
    expect(seatChange("customer.subscription.deleted", "canceled")).toBe("lapse");
    expect(seatChange("customer.subscription.updated", "unpaid")).toBe("lapse");
  });
  it("gives the seat back when a free trial ends without a payment", () => {
    expect(seatChange("customer.subscription.deleted", "canceled", false)).toBe("release");
    expect(seatChange("customer.subscription.updated", "incomplete_expired", false)).toBe("release");
    expect(seatChange("customer.subscription.updated", "trialing", false)).toBe("keep");
    expect(seatChange("customer.subscription.deleted", "canceled", true)).toBe("lapse");
  });
  it("keeps the seat through failed cards and plan switches", () => {
    expect(seatChange("customer.subscription.updated", "past_due")).toBe("keep");
    expect(seatChange("customer.subscription.updated", "active")).toBe("keep");
    expect(seatChange("invoice.payment_failed")).toBe("keep");
  });
});

describe("activeMeansPaid", () => {
  it("counts an active plan as paid only when there was no trial", () => {
    expect(activeMeansPaid("active", null)).toBe(true);
    expect(activeMeansPaid("active", 1798783200)).toBe(false); // the trial just ended; the card hasn't been charged yet
    expect(activeMeansPaid("trialing", 1798783200)).toBe(false);
    expect(activeMeansPaid("past_due", null)).toBe(false);
  });
});
