import { describe, expect, it } from "vitest";
import { dealEdge, pickByEdge, type EdgeCandidate } from "../src/dealEdge";

const h = (id: string, over: Partial<EdgeCandidate> = {}): EdgeCandidate => ({ id, market: "cook", sqft: 1000, value: 200000, spread: 1.3, comps: 20, price: 60000, companyBuys: 20, provenFlips: 5, ...over });

describe("deal edge", () => {
  it("is return on cost times the nearby flip rate", () => {
    const e = dealEdge(h("a"))!;
    expect(e.room).toBe(100000);
    expect(e.returnOnCost).toBeCloseTo(1);
    expect(e.flipRate).toBeCloseTo(6 / 30);
    expect(e.score).toBeCloseTo(0.2);
  });
  it("doesn't let an expensive house win on size alone", () => {
    expect(pickByEdge([h("big", { value: 900000, price: 600000 }), h("small")])[0].id).toBe("small");
  });
  it("prefers the place where flips have sold", () => {
    expect(pickByEdge([h("a", { provenFlips: 0 }), h("b")])[0].id).toBe("b");
  });
  it("says nothing when the sales are thin, disagree, have no price, or leave no room", () => {
    for (const bad of [{ comps: 7 }, { spread: 1.7 }, { price: null }, { value: null }, { value: NaN }, { price: 170000 }]) expect(dealEdge(h("x", bad))).toBeNull();
    expect(pickByEdge([h("x", { comps: 2 }), h("ok")])).toHaveLength(1);
  });
  it("uses Detroit's own spread limit and a real repair number", () => {
    expect(dealEdge(h("d", { market: "detroit", spread: 2.1 }))).not.toBeNull();
    expect(dealEdge(h("r", { rehab: 20000 }))!.room).toBe(120000);
  });
});
