import { describe, expect, it } from "vitest";
import { searchedDealLine, searchJoinsDeals } from "../src/searchedDeals";

describe("a searched house joins Deals", () => {
  it("for investors and wholesalers, whenever there is a max offer", () => {
    expect(searchJoinsDeals({ mode: "investor", maxOffer: 1 })).toBe(true);
    expect(searchJoinsDeals({ mode: "wholesaler", maxOffer: 90000 })).toBe(true);
    expect(searchJoinsDeals({ mode: "investor", maxOffer: 0 })).toBe(false);
  });
  it("never for homebuyers, view-only teammates or the sample desk", () => {
    expect(searchJoinsDeals({ mode: "homebuyer", maxOffer: 90000 })).toBe(false);
    expect(searchJoinsDeals({ mode: "investor", maxOffer: 90000, viewer: true })).toBe(false);
    expect(searchJoinsDeals({ mode: "investor", maxOffer: 90000, sample: true })).toBe(false);
  });
  it("says where the house went", () => {
    expect(searchedDealLine("added", 5)).toBe("Added to your deals.");
    expect(searchedDealLine("off", 0)).toMatch(/^Not added/);
    expect(searchedDealLine("off", 5)).toBeNull();
  });
});
