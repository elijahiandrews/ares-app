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
  it("investor: fixed-up value x MAO % minus repairs minus price (equals the profit target at the max offer)", () => {
    expect(dealUpside({ arvLow: 100000, rehab: 30000, price: 40000 }, "investor")).toEqual({ label: "Projected profit", amount: 0 });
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

import { analystVerdict, offerRange } from "../src/agents";

describe("MAO gate inputs", () => {
  it("verdict: VERIFY on thin or missing data, PASS when nothing is left, GO otherwise", () => {
    expect(analystVerdict({ comps: 0, maxOffer: 30000 }).verdict).toBe("VERIFY");
    expect(analystVerdict({ comps: null, maxOffer: null }).verdict).toBe("VERIFY");
    expect(analystVerdict({ comps: 2, maxOffer: 30000 }).verdict).toBe("VERIFY");
    expect(analystVerdict({ comps: 5, maxOffer: 0 }).verdict).toBe("PASS");
    expect(analystVerdict({ comps: 3, maxOffer: 30000 }).verdict).toBe("GO");
  });
  it("homebuyer range sits inside fair value and under budget", () => {
    expect(offerRange(100000)).toEqual({ low: 90000, high: 100000 });
    expect(offerRange(100000, 95000)).toEqual({ low: 90000, high: 95000 });
    expect(offerRange(100000, 80000)).toEqual({ low: 80000, high: 80000 });
    expect(offerRange(0)).toBeNull();
  });
});

import { scoreBuyBox } from "../src/index";

describe("Buy box scoring (server-side preview and save)", () => {
  const lead = (id: string, arv: number, rehab: number, sqft = 1200, comps = 4) => ({ id, arv_low: arv, rehab, sqft, comps, max_offer: null, fits_box: null, price_note: null });
  const p = { strategy: "flip", mode: "investor", buyer_percent_of_arv: 0.7, min_fee: 10000, price_min: null, price_max: 60000, max_budget: null, sqft_min: null, sqft_max: null, year_built_min: null, rehab_light: 25, rehab_medium: 40, rehab_heavy: 60 };
  it("counts fits, the typical max offer, and why the rest miss", () => {
    // no profit target (Dec 7): 70% of 120k = 84k - 30k = 54k (fits); 70% of 200k = 140k - 20k = 120k (over 60k); 70% of 50k = 35k - 40k -> 0 at a full gut, 8.5k with medium repairs (one to see first);
    // 70% of 30k = 21k - 60k -> 0 whatever the repairs
    const r = scoreBuyBox([lead("a", 120000, 30000), lead("b", 200000, 20000), lead("c", 50000, 40000), lead("d", 30000, 60000)], p as never);
    expect(r.total).toBe(4);
    expect(r.fit).toBe(2);
    expect(r.changed.find((x) => x.id === "c")).toMatchObject({ max_offer: 0, fits_box: true });
    expect(r.changed.find((x) => x.id === "c")!.price_note).toMatch(/^See it first/);
    expect(r.typical).toBe(54000);
    expect(r.misses.map((m) => m[0]).sort()).toEqual(["Max offer over your highest price", "Repairs leave no room at your MAO %"]);
    expect(r.changed).toHaveLength(4);
  });
  it("only returns rows whose numbers changed", () => {
    const first = scoreBuyBox([lead("a", 120000, 30000)], p as never).changed[0];
    const again = scoreBuyBox([{ ...lead("a", 120000, 30000), ...first }], p as never);
    expect(again.changed).toEqual([]);
  });
});
