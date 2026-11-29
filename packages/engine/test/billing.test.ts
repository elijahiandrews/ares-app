import { describe, expect, it } from "vitest";
import { PRICES, agentsAllowed, checkoutGate, earnedHeadStart, isFounderKey, lookupKey, seatChange } from "../src/billing";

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
  it("has founder 35% under standard, annual = 10 months", () => {
    expect(PRICES.founder_monthly).toBe(12900);
    expect(PRICES.standard_monthly).toBe(19900);
    expect(PRICES.founder_annual).toBe(PRICES.founder_monthly * 10);
    expect(PRICES.standard_annual).toBe(PRICES.standard_monthly * 10);
  });
  it("builds and recognizes lookup keys", () => {
    expect(lookupKey("founder", "annual")).toBe("founder_annual");
    expect(isFounderKey("founder_monthly")).toBe(true);
    expect(isFounderKey("standard_annual")).toBe(false);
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
});

describe("founder seats", () => {
  it("takes on checkout, releases on expiry, lapses when the subscription ends", () => {
    expect(seatChange("checkout.session.completed")).toBe("take");
    expect(seatChange("checkout.session.expired")).toBe("release");
    expect(seatChange("customer.subscription.deleted", "canceled")).toBe("lapse");
    expect(seatChange("customer.subscription.updated", "unpaid")).toBe("lapse");
  });
  it("keeps the seat through failed cards and plan switches", () => {
    expect(seatChange("customer.subscription.updated", "past_due")).toBe("keep");
    expect(seatChange("customer.subscription.updated", "active")).toBe("keep");
    expect(seatChange("invoice.payment_failed")).toBe("keep");
  });
});
