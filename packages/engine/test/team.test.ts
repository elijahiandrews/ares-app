import { describe, expect, it } from "vitest";
import { inviteEmail, seatLine, seatsLeft } from "../src/team";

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
});
