import { describe, expect, it } from "vitest";
import { boxFromProfile, closingChecklist, dealTasks, dealUpside, fitsBuyBox, missReason, offerFromShared, roomForLeadDeal, sameCalendarMonth, type DealFacts } from "../src/agents";
import { maxOffer } from "../src/offer";

describe("Wholesaler mode", () => {
  const box = boxFromProfile({ mode: "wholesaler", strategy: "flip", buyer_percent_of_arv: 0.7, min_fee: 10000 });

  it("is its own mode and always uses the wholesale strategy", () => {
    expect(box.mode).toBe("wholesaler");
    expect(box.strategy).toBe("wholesale");
    expect(boxFromProfile({ mode: "investor", strategy: "wholesale" }).strategy).toBe("flip"); // investors don't wholesale
    expect(boxFromProfile({ mode: "nonsense" }).mode).toBe("investor");
  });

  it("max offer = fixed-up value x MAO % - repairs - assignment fee (same number as an investor with that profit)", () => {
    const w = maxOffer(150000, 30000, box);
    const i = maxOffer(150000, 30000, boxFromProfile({ mode: "investor", buyer_percent_of_arv: 0.7, min_fee: 10000 }));
    expect(w.maxOffer).toBe(65000);
    expect(w.maxOffer).toBe(i.maxOffer);
    expect(w.math).toContain("your assignment fee $10,000");
    expect(i.math).toContain("your profit $10,000");
  });

  it("says the fee, not profit, when repairs eat the margin", () => {
    expect(fitsBuyBox({ maxOffer: 0, comps: 5, sqft: 1200 }, box).why).toBe("Repairs and your fee eat the whole margin");
    expect(missReason("Repairs and your fee eat the whole margin")).toBe("Repairs leave no room for your fee");
    expect(missReason("Bigger than the single-family homes the value is based on")).toBe("Larger than a single-family house");
    expect(missReason("Too few renovated sales to trust the value")).toBe("Too few sales nearby to value");
  });

  it("shared values give wholesalers the same max offer as a full valuation", () => {
    const v = { address: "1 Sample St", zip: "48202", sqft: 1000, yearBuilt: 1960, lowArv: 150000, highArv: 170000, comps: 4 } as Parameters<typeof offerFromShared>[0];
    const o = offerFromShared(v, box);
    expect(o.maxOffer).toBe(maxOffer(150000, o.rehab, box).maxOffer);
  });

  it("shows the projected fee before a buyer, the real fee after", () => {
    expect(dealUpside({ arvLow: 150000, rehab: 30000, price: 65000, pct: 0.7 }, "wholesaler")).toEqual({ label: "Projected fee", amount: 10000 });
    expect(dealUpside({ arvLow: 150000, rehab: 30000, price: 65000, buyerPrice: 78000 }, "wholesaler")).toEqual({ label: "Assignment fee", amount: 13000 });
    expect(dealUpside({ arvLow: 150000, rehab: 30000, price: 65000 }, "investor")).toEqual({ label: "Projected profit", amount: 10000 });
  });

  it("stops auto-adding lead deals at the cap", () => {
    expect(roomForLeadDeal(199)).toBe(true);
    expect(roomForLeadDeal(200)).toBe(false);
  });

  it("counts a closing in this calendar month only, including the year", () => {
    const now = new Date("2026-12-15T18:00:00Z");
    expect(sameCalendarMonth("2026-12-02T15:00:00Z", now)).toBe(true);
    expect(sameCalendarMonth("2025-12-02T15:00:00Z", now)).toBe(false);
    expect(sameCalendarMonth("2026-11-20T15:00:00Z", now)).toBe(false);
    expect(sameCalendarMonth(null, now)).toBe(false);
  });

  it("Closer's wholesale checklist: title or an attorney, state rules, buyers, assignment; no contract drafting", () => {
    const list = closingChecklist("wholesaler", "MI");
    const text = list.map((i) => i.body).join(" ").toLowerCase();
    expect(text).toContain("title company or real estate attorney");
    expect(text).toContain("what mi requires to wholesale");
    expect(text).toContain("assignment");
    expect(text).toContain("you approve every text");
    expect(text).not.toMatch(/draft the contract|we draft|closer drafts/);
    expect(new Set(list.map((i) => i.key)).size).toBe(list.length);
    expect(list.every((i, n) => n === 0 || i.dueInDays >= list[n - 1].dueInDays)).toBe(true);
  });

  it("reminds wholesalers to market, find a buyer and close; investors don't get them", () => {
    const now = new Date("2026-12-10T12:00:00Z");
    const deal: DealFacts = {
      id: "d1", address: "1 Sample St", stage: "under_contract", stageAt: "2026-12-01T12:00:00Z", contractPath: null,
      maxOffer: 65000, offerPrice: 60000, contractPrice: 60000, assignmentPrice: null, assignedBuyer: null,
      partyRoles: ["title"], hasCampaign: false, mode: "wholesaler",
    };
    const keys = dealTasks(deal, now).map((t) => t.key);
    expect(keys).toEqual(["market:d1", "no-buyer:d1"]);
    expect(dealTasks({ ...deal, hasCampaign: true, stage: "marketing" }, now).map((t) => t.key)).toEqual(["no-buyer:d1"]);
    expect(dealTasks({ ...deal, stage: "assigned", assignedBuyer: "Sample Buyer LLC", stageAt: "2026-11-15T12:00:00Z" }, now).map((t) => t.key)).toEqual(["closing:d1"]);
    expect(dealTasks({ ...deal, partyRoles: [] }, now).map((t) => t.key)).toContain("title:d1");
    const investor = dealTasks({ ...deal, mode: undefined }, now).map((t) => t.key);
    expect(investor.some((k) => k.startsWith("market:") || k.startsWith("no-buyer:"))).toBe(false);
    expect(dealTasks({ ...deal, offerPrice: 70000 }, now).map((t) => t.key)).toContain("over-max:d1");
  });
});
