import { describe, expect, it } from "vitest";
import { closingChecklist, dealUpside } from "../src/agents";

describe("Closer checklist", () => {
  it("never drafts contracts; title or an attorney prepares the agreement", () => {
    for (const mode of ["investor", "homebuyer"] as const) {
      const list = closingChecklist(mode, "MI");
      const text = list.map((i) => i.body).join(" ").toLowerCase();
      expect(text).toContain("title company or real estate attorney");
      expect(text).not.toMatch(/assign|buyer list|blast|draft the contract/);
      expect(new Set(list.map((i) => i.key)).size).toBe(list.length);
      expect(list.every((i, n) => n === 0 || i.dueInDays >= list[n - 1].dueInDays)).toBe(true);
    }
  });
  it("homebuyers get the lender step and questions to ask; investors get funds", () => {
    const hb = closingChecklist("homebuyer", "MI").map((i) => i.key);
    const inv = closingChecklist("investor", "MI").map((i) => i.key);
    expect(hb).toContain("lender");
    expect(hb).toContain("ask");
    expect(hb).not.toContain("funds");
    expect(inv).toContain("funds");
    expect(inv).not.toContain("lender");
  });
  it("names the user's state, or says 'your state'", () => {
    expect(closingChecklist("investor", "mi").find((i) => i.key === "state")!.body).toContain("MI requires");
    expect(closingChecklist("investor", null).find((i) => i.key === "state")!.body).toContain("your state requires");
  });
});

describe("deal upside", () => {
  it("investor: fixed-up value minus price minus repairs", () => {
    expect(dealUpside({ arvLow: 100000, rehab: 30000, price: 40000 }, "investor")).toEqual({ label: "Projected profit", amount: 30000 });
  });
  it("homebuyer: distance from fair value", () => {
    expect(dealUpside({ arvLow: 100000, rehab: 20000, price: 75000 }, "homebuyer")).toEqual({ label: "Under fair value by", amount: 5000 });
    expect(dealUpside({ arvLow: 100000, rehab: 20000, price: 90000 }, "homebuyer")).toEqual({ label: "Over fair value by", amount: 10000 });
  });
  it("needs a value and a price", () => {
    expect(dealUpside({ arvLow: null, rehab: 1, price: 1 }, "investor")).toBeNull();
    expect(dealUpside({ arvLow: 1, rehab: 1, price: null }, "investor")).toBeNull();
  });
});
