import { describe, expect, it } from "vitest";
import {
  SELL_FEATURES, SELL_MODELS, homeKind, ownerIsBusiness, sellChance, sellChanceWith, sellFactsFromParcel, sellFeatures, sellLine, sellReasons,
  yearsHeld, type SellFacts, type SellModel,
} from "../src/sellLikelihood";
import type { MarketParcelRow } from "../src/marketLeads";

const base: SellFacts = { outOfState: false, absentee: false, ownerIsBusiness: false, homesAtMailing: 1, yearsHeld: 12, kind: "house" };
const zero = Object.fromEntries(SELL_FEATURES.map((f) => [f, 0])) as SellModel["weights"];
// A made-up model for the tests: 4 in 100 houses sell; out-of-state owners at twice those odds.
const MODEL: SellModel = {
  market: "testville", source: "Test County records", trainedOnYear: 2025, houses: 1000, baseRate: 0.04,
  intercept: Math.log(0.04 / 0.96), weights: { ...zero, out_of_state: Math.log(2), held_25_plus: -0.5, held_under_2: 0.9 },
};
const on = (f: SellFacts) => SELL_FEATURES.filter((_, i) => sellFeatures(f)[i] === 1);

describe("sellFeatures", () => {
  it("the baseline house switches nothing on", () => {
    expect(on(base)).toEqual([]);
  });
  it("puts each house in exactly one years-held group, or none at 10 to 15", () => {
    const held = (y: number | null, noSaleOnFile = false) => on({ ...base, yearsHeld: y, noSaleOnFile }).filter((f) => f.startsWith("held_"));
    expect(held(0)).toEqual(["held_under_2"]);
    expect(held(2)).toEqual(["held_2_to_5"]);
    expect(held(9)).toEqual(["held_5_to_10"]);
    expect(held(10)).toEqual([]);
    expect(held(14)).toEqual([]);
    expect(held(15)).toEqual(["held_15_to_25"]);
    expect(held(25)).toEqual(["held_25_plus"]);
    expect(held(null)).toEqual(["held_unknown"]);
    // the county's records go back decades and show no sale: that is long held, not unknown
    expect(held(null, true)).toEqual(["held_25_plus"]);
  });
  it("never counts out of state and absentee together", () => {
    expect(on({ ...base, outOfState: true, absentee: true })).toEqual(["out_of_state"]);
    expect(on({ ...base, absentee: true })).toEqual(["absentee"]);
  });
  it("groups houses at one mailing address; unknown is one", () => {
    expect(on({ ...base, homesAtMailing: 2 })).toEqual(["homes_2_to_9"]);
    expect(on({ ...base, homesAtMailing: 9 })).toEqual(["homes_2_to_9"]);
    expect(on({ ...base, homesAtMailing: 10 })).toEqual(["homes_10_plus"]);
    expect(on({ ...base, homesAtMailing: null })).toEqual([]);
  });
  it("uses only the owner's and the property's record: no place, no people", () => {
    expect(SELL_FEATURES.join(" ")).not.toMatch(/zip|tract|block|neighbo|school|crime|race|income|age|ward|area/i);
  });
});

describe("sellChance", () => {
  it("is off until a model is shipped: no model, no number, no line", () => {
    expect(SELL_MODELS).toEqual({});
    expect(sellChance("chicago", base)).toBeNull();
    expect(sellLine("chicago", base)).toBeNull();
    expect(sellChance(null, base)).toBeNull();
  });
  it("gives the base rate for the baseline house and moves by the weights", () => {
    expect(sellChanceWith(MODEL, base)).toBeCloseTo(0.04, 6);
    const p = sellChanceWith(MODEL, { ...base, outOfState: true });
    expect(p / (1 - p)).toBeCloseTo(2 * (0.04 / 0.96), 6);
    expect(sellChanceWith(MODEL, { ...base, yearsHeld: 30 })).toBeLessThan(0.04);
  });
  it("only answers for the market the model was fitted on", () => {
    const models = { testville: MODEL };
    expect(sellChance("testville", base, models)).toBeCloseTo(0.04, 6);
    expect(sellChance("elsewhere", base, models)).toBeNull();
  });
  it("writes a line that states past counts and their source, never a promise", () => {
    const line = sellLine("testville", { ...base, outOfState: true }, { testville: MODEL })!;
    expect(line).toBe("About 7.7 in 100 houses with a record like this one sold within a year (all houses: 4 in 100). Test County records, sales in 2025.");
    expect(line).not.toMatch(/will sell|likely to sell|motivated|guarantee|\$/i);
  });
  it("names the facts behind the number, strongest first", () => {
    expect(sellReasons(MODEL, { ...base, outOfState: true, yearsHeld: 1 })).toEqual([
      { fact: "bought in the last 2 years", raises: true },
      { fact: "tax bill mailed out of state", raises: true },
    ]);
    expect(sellReasons(MODEL, { ...base, yearsHeld: 40 })).toEqual([{ fact: "held 25 years or more", raises: false }]);
    expect(sellReasons(MODEL, base)).toEqual([]);
  });
});

describe("facts from a parcel row", () => {
  const row: MarketParcelRow = {
    parcelId: "1", address: "12 SAMPLE ST", zip: "12345", owner: "SAMPLE HOLDINGS LLC", mailing: "900 EXAMPLE AVE, DEMO CITY, OH",
    ownerState: "OH", marketState: "IL", propertyClass: "RESIDENTIAL", lastSaleDate: "2001-06-30", lat: null, lng: null,
  };
  const today = new Date("2026-12-23T00:00:00Z");
  it("reads what the record shows", () => {
    expect(sellFactsFromParcel(row, today)).toEqual({ outOfState: true, absentee: false, ownerIsBusiness: true, homesAtMailing: null, yearsHeld: 25, kind: "house" });
  });
  it("an in-state owner mailed elsewhere is absentee; mailed to the house is neither", () => {
    expect(sellFactsFromParcel({ ...row, ownerState: "IL", owner: "PAT EXAMPLE" }, today)).toMatchObject({ outOfState: false, absentee: true, ownerIsBusiness: false });
    expect(sellFactsFromParcel({ ...row, ownerState: "IL", mailing: "12 SAMPLE ST, DEMO CITY, IL" }, today)).toMatchObject({ outOfState: false, absentee: false });
  });
  it("no sale date on file stays unknown, never a guess", () => {
    expect(sellFactsFromParcel({ ...row, lastSaleDate: null }, today).yearsHeld).toBeNull();
    expect(yearsHeld("2030-01-01", today)).toBeNull();
    expect(yearsHeld("not a date", today)).toBeNull();
    expect(yearsHeld("2024-12-24", today)).toBe(1);
  });
  it("tells companies and building kinds from the county's own words", () => {
    expect(ownerIsBusiness("Example Land Trust 123")).toBe(true);
    expect(ownerIsBusiness("PAT EXAMPLE")).toBe(false);
    expect(ownerIsBusiness(null)).toBe(false);
    expect(homeKind("CONDOMINIUM")).toBe("condo");
    expect(homeKind("MULTIFAMILY")).toBe("small_multi");
    expect(homeKind("2 Family Host")).toBe("small_multi");
    expect(homeKind("1 Fam W Inlaw")).toBe("house");
    expect(homeKind(null)).toBe("other");
  });
});
