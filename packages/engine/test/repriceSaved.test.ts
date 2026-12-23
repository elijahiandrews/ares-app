import { describe, expect, it } from "vitest";
import { pickFocus, dealUpside } from "../src/index";
import { repriceSaved, savedMath, savedOffer } from "../src/repriceSaved";

const p = (mode: string, more = {}) => ({ mode, strategy: "flip", buyer_percent_of_arv: 0.7, min_fee: 14000, ...more }) as any;
const deal = (max_offer: number | null, more = {}) => ({ id: "a", arv_low: 200000, rehab: 60000, max_offer, ...more });
const ev = (body: string, at: string, kind = "offer") => ({ deal_id: "a", kind, body, created_at: at });

describe("repriceSaved", () => {
  it("puts back the profit target an old investor max offer still had taken out", () => {
    expect(repriceSaved([deal(66000)], [], p("investor"))).toEqual([{ id: "a", max_offer: 80000, buyer_price: 80000 }]);
  });
  it("lowers a max offer left over from another mode, and keeps the wholesaler's fee off it", () => {
    expect(repriceSaved([deal(140000)], [], p("wholesaler"))).toEqual([{ id: "a", max_offer: 66000, buyer_price: 80000 }]);
  });
  it("leaves a right one, one with no value, and never goes below zero", () => {
    expect(repriceSaved([deal(80000), deal(5, { arv_low: null })], [], p("investor"))).toEqual([]);
    expect(repriceSaved([deal(900, { rehab: 190000 })], [], p("investor"))[0]!.max_offer).toBe(0);
  });
  it("never touches a max offer the user approved, until repairs change", () => {
    const ok = ev("Max offer approved: $66,000", "2026-12-20T10:00:00Z");
    expect(repriceSaved([deal(66000)], [ok], p("investor"))).toEqual([]);
    const later = ev("Repairs set to full gut (full gut until seen): $60,000.", "2026-12-21T10:00:00Z", "note");
    expect(repriceSaved([deal(66000)], [ok, later], p("investor"))).toHaveLength(1);
  });
  it("caps a homebuyer at the budget", () => {
    expect(savedOffer(deal(null), p("homebuyer", { max_budget: 100000 }))!.maxOffer).toBe(100000);
  });
  it("shows math only when it ends in the number on the deal", () => {
    expect(savedMath(deal(80000), p("investor"))).toContain("= $80,000");
    expect(savedMath(deal(80000), p("investor"))).not.toMatch(/profit/);
    expect(savedMath(deal(66000), p("investor"))).toBeNull();
  });
  it("a right-priced investor lead still makes today's list", () => {
    const d = deal(80000);
    const upside = dealUpside({ arvLow: d.arv_low, rehab: d.rehab, price: d.max_offer, pct: 0.7 }, "investor")!.amount;
    expect(upside).toBe(0);
    expect(pickFocus([{ id: "a", stage: "lead", upside, maxOffer: 80000 }], new Set()).picks).toHaveLength(1);
    expect(pickFocus([{ id: "a", stage: "lead", upside: 0, maxOffer: 0 }, { id: "b", stage: "lead", upside: -500, maxOffer: 9000 }], new Set()).picks).toHaveLength(0);
  });
});
