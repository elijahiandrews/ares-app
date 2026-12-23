import { describe, expect, it } from "vitest";
import { shareCard } from "../src/shareCard";
import { VERSIONS } from "../src/appMode";

const deal = (more = {}) => ({ zip: "12345", arv_low: 200000, arv_high: 224000, rehab: 60000, max_offer: 80000, ...more });
const go = { verdict: "GO" as const, comps: 6 };

describe("shareCard", () => {
  it("shows the max offer, the value and the repairs, and the parts add up to the value", () => {
    const c = shareCard(deal(), go)!;
    expect(c.amount).toBe("$80,000");
    expect(c.value).toBe("$200,000 – $224,000");
    expect(c.parts.map((p) => [p.key, p.amount])).toEqual([["offer", "$80,000"], ["repairs", "$60,000"], ["held", "$60,000"]]);
    expect(c.parts.reduce((s, p) => s + p.value, 0)).toBe(200000);
    expect(c.basis).toBe("Fixed-up value from 6 renovated county sales in 12345, last 12 months.");
    expect(c.caption).toContain("acqdesk.app");
  });

  it("is only made for a GO deal with 3 or more county sales", () => {
    expect(shareCard(deal(), { verdict: "VERIFY", comps: 6 })).toBeNull();
    expect(shareCard(deal(), { verdict: "PASS", comps: 6 })).toBeNull();
    expect(shareCard(deal(), { verdict: "GO", comps: 2 })).toBeNull();
    expect(shareCard(deal(), { verdict: "GO", comps: null })).toBeNull();
  });

  it("is not made from figures that are missing or don't add up", () => {
    expect(shareCard(deal({ arv_low: null }), go)).toBeNull();
    expect(shareCard(deal({ rehab: null }), go)).toBeNull();
    expect(shareCard(deal({ max_offer: null }), go)).toBeNull();
    expect(shareCard(deal({ max_offer: 0 }), go)).toBeNull();
    expect(shareCard(deal({ max_offer: 150000 }), go)).toBeNull(); // more than value minus repairs
  });

  it("can't carry an address, an owner or a price: it is never given them", () => {
    const leaky = { ...deal(), address: "123 Sample St", owner: "Pat Example", offer_price: 71000, contract_price: 73000, assignment_price: 90000, min_fee: 14000 };
    const text = JSON.stringify(shareCard(leaky, go));
    for (const secret of ["Sample St", "Pat Example", "71,000", "73,000", "90,000", "14,000"]) expect(text).not.toContain(secret);
  });

  it("leaves the place out when the ZIP isn't a ZIP, and shows one value when there's no range", () => {
    const c = shareCard(deal({ zip: "Detroit", arv_high: null }), go)!;
    expect(c.basis).toBe("Fixed-up value from 6 renovated county sales, last 12 months.");
    expect(c.value).toBe("$200,000");
    expect(c.caption.startsWith("Max offer $80,000 on a house. ")).toBe(true);
  });

  it("drops a part that is zero", () => {
    expect(shareCard(deal({ rehab: 0, max_offer: 140000 }), go)!.parts.map((p) => p.key)).toEqual(["offer", "held"]);
  });

  it("is an investor's and wholesaler's tool, not a homebuyer's", () => {
    expect(VERSIONS.investor.tools.share).toBe(true);
    expect(VERSIONS.wholesaler.tools.share).toBe(true);
    expect(VERSIONS.homebuyer.tools.share).toBe(false);
  });
});
