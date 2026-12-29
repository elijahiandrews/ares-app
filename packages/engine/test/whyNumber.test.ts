import { describe, expect, it } from "vitest";
import { estimateRehab, maxOffer, type RankedBuyer, type Sale } from "../src/index";
import { boxFromProfile, type BuyBoxProfile } from "../src/agents";
import { buyersPublished, namedBuyers, whyNumber, type WhyInput } from "../src/whyNumber";

const desk = (over: Partial<BuyBoxProfile> = {}) => ({ mode: "wholesaler", buyer_percent_of_arv: 0.7, min_fee: 10000, rehab_light: 25, rehab_medium: 40, rehab_heavy: 60, ...over }) as BuyBoxProfile;
const input = (lowArv: number, sqft: number, p: BuyBoxProfile, level: "light" | "medium" | "heavy" = "heavy", over: Partial<WhyInput> = {}): WhyInput => {
  const box = boxFromProfile(p, level), rehab = estimateRehab({ address: "", zip: "", sqft }, box.rehabPerSqft);
  return { subject: { sqft }, lowArv, rehab, maxOffer: maxOffer(lowArv, rehab, box).maxOffer, comps: 8, spread: 1.2, buyersNamed: true, ...over };
};
const text = (d: WhyInput, p: BuyBoxProfile) => Object.fromEntries(whyNumber(d, p).map((l) => [l.key, `${l.title}: ${l.text}`]));

describe("why this number", () => {
  it("says what used up the margin, and what lighter repairs would make it", () => {
    const t = text(input(145000, 1600, desk()), desk());
    expect(t.sum).toBe("Why it's $0: 70% of the $145,000 fixed-up value is $101,500. Full gut repairs ($96,000) and your $10,000 fee come to $106,000, which uses up all of it.");
    expect(t.walk).toContain("$27,500 with medium repairs, or $51,500 with light repairs");
    expect(t.repairs).toBeUndefined(); // it can't drop below $0
  });
  it("shows how much a higher local repair price takes off", () => {
    const t = text(input(693000, 1300, desk()), desk());
    expect(t.sum).toContain("Full gut repairs take $78,000 and your fee takes $10,000, which leaves $397,100.");
    expect(t.repairs).toContain("$60 per sq ft from your settings");
    expect(t.repairs).toContain("drops by $13,000");
  });
  it("says so when even light repairs leave nothing", () => {
    expect(text(input(30000, 1500, desk()), desk()).walk).toContain("even with light repairs ($37,500) it comes to $0");
  });
  it("never mentions a fee to an investor", () => {
    const p = desk({ mode: "investor" });
    for (const v of [80000, 300000]) expect(JSON.stringify(whyNumber(input(v, 1500, p), p))).not.toMatch(/fee/);
  });
  it("warns the other way once a lighter level is picked", () => {
    const p = desk({ mode: "investor" });
    expect(text(input(300000, 1500, p, "light"), p).walk).toContain("If it turns out to need a full gut, the max offer drops to $120,000.");
  });
  it("speaks to a homebuyer about the budget, and never about investors", () => {
    const p = desk({ mode: "homebuyer", max_budget: 200000 });
    const t = text(input(400000, 1500, p, "heavy", { buyersNamed: false }), p);
    expect(t.sum).toContain("Your $200,000 budget is lower");
    expect(t.buyers).toBeUndefined();
    const u = desk({ mode: "homebuyer" });
    expect(text(input(243000, 1500, u), u).walk).toContain("$183,000 if it needs some work, or $243,000 if it's move-in ready.");
    expect(text(input(150000, 1500, p, "light"), p).sum).toContain("no repairs to take off");
  });
  it("leaves the sum out when the saved numbers aren't today's, and keeps what it still knows", () => {
    const keys = whyNumber(input(300000, 1500, desk(), "heavy", { maxOffer: 99900, buyersNamed: false, salesThrough: "2025-12-31" }), desk());
    expect(keys.map((l) => l.key)).toEqual(["dated", "buyers"]);
    expect(keys[0].text).toContain("Dec 31, 2025");
  });
  it("flags few or disagreeing sales", () => {
    expect(text(input(300000, 1500, desk(), "heavy", { comps: 1 }), desk()).value).toContain("Only 1 fixed-up sale nearby backs");
    expect(text(input(300000, 1500, desk(), "heavy", { spread: 2 }), desk()).value).toContain("don't agree");
  });
  it("says nothing without a value", () => expect(whyNumber({ ...input(300000, 1500, desk()), lowArv: null }, desk())).toEqual([]));
});

describe("whether a place's sales name the buyers", () => {
  const sale = (buyer: string) => ({ buyer }) as Sale;
  const a = (buyers: string[], comps: string[]) => ({ buyers: buyers.map((name) => ({ name, closestPurchase: sale(name) }) as RankedBuyer), valuation: { renovatedComps: comps.map(sale), asIsComps: [] } }) as never;
  it("isn't fooled by the stand-ins for a hidden name", () => {
    expect(buyersPublished(a([], ["PERSON", "", "BUSINESS LLC"]))).toBe(false);
    expect(namedBuyers(a(["BUSINESS LLC"], []))).toEqual([]);
    expect(buyersPublished(a([], ["SAMPLE HOMES LLC"]))).toBe(true);
  });
});
