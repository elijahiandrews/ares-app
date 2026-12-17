import { describe, expect, it } from "vitest";
import { PRO_SEATS, canWrite, inviteEmail, roleLabel, seatLine, seatsLeft } from "../src/team";
import { ENTITLEMENTS } from "../src/plans";

describe("Desk Pro seats", () => {
  it("counts the owner as one seat", () => {
    expect(seatsLeft(3, [])).toBe(2);
    expect(seatsLeft(3, [{ status: "invited" }])).toBe(1);
    expect(seatsLeft(3, [{ status: "active" }, { status: "invited" }])).toBe(0);
    expect(seatsLeft(3, [{ status: "active" }, { status: "active" }, { status: "active" }])).toBe(0);
  });
  it("a one-seat plan has no room", () => {
    expect(seatsLeft(1, [])).toBe(0);
    expect(seatLine(1, [])).toMatch(/one seat/);
    expect(seatLine(1, [])).toMatch(/4 teammates \(5 seats\)/);
  });
  it("says how many are used", () => {
    expect(seatLine(3, [])).toBe("1 of 3 seats used · 2 free");
    expect(seatLine(3, [{ status: "active" }, { status: "invited" }])).toBe("3 of 3 seats used");
  });
  it("checks invite emails", () => {
    expect(inviteEmail("  Pat@Example.com ")).toBe("pat@example.com");
    expect(inviteEmail("pat@example")).toBeNull();
    expect(inviteEmail("")).toBeNull();
  });
  it("Acq.Desk Pro has 5 seats: the owner plus 4 teammates", () => {
    expect(PRO_SEATS).toBe(5);
    expect(ENTITLEMENTS.desk_pro.seats).toBe(PRO_SEATS);
    expect(seatsLeft(PRO_SEATS, [])).toBe(4);
    expect(seatLine(PRO_SEATS, [{ status: "active", role: "viewer" }])).toBe("2 of 5 seats used · 3 free");
  });
  it("roles: owners and Acquisitions change the desk, Viewers only look", () => {
    expect(canWrite("owner")).toBe(true);
    expect(canWrite("acquisitions")).toBe(true);
    expect(canWrite(undefined)).toBe(true);
    expect(canWrite("viewer")).toBe(false);
    expect(roleLabel("viewer").name).toBe("Viewer");
    expect(roleLabel("acquisitions").line).toMatch(/approves max offers/);
    expect(roleLabel("owner").line).toMatch(/billing/);
  });
});
