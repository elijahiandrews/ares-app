import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { closeoutReasons, endedAs, REASON_LABEL, typedDollars } from "../src/closeout";

const sql = readFileSync(new URL("../../../supabase/migrations/0075_deal_closeouts.sql", import.meta.url), "utf8");

describe("deal closeout", () => {
  it("reads how a deal ended from its stage", () => {
    expect(endedAs({ stage: "closed" })).toBe("closed");
    expect(endedAs({ stage: "offer_sent", offer_price: 50000 })).toBe("refused");
    for (const stage of ["under_contract", "marketing", "assigned", "at_title"]) expect(endedAs({ stage })).toBe("fell_through");
    expect(endedAs({ stage: "dead", offer_price: 50000 })).toBe("refused");
    expect(endedAs({ stage: "dead", offer_price: 50000, contract_price: 52000 })).toBe("fell_through");
  });
  it("asks nothing when no offer was made", () => {
    for (const stage of ["lead", "analyzing", "dead"]) expect(endedAs({ stage, offer_price: null, contract_price: null })).toBeNull();
  });
  it("offers only answers that fit, and no buyer only to wholesalers", () => {
    expect(closeoutReasons("refused")).toContain("price");
    expect(closeoutReasons("fell_through", "investor")).not.toContain("no_buyer");
    expect(closeoutReasons("fell_through", "wholesaler")).toContain("no_buyer");
    expect(closeoutReasons("closed")).toEqual([]);
  });
  it("uses the reasons the database accepts, no more and no fewer", () => {
    const list = sql.match(/reason in \(([^)]+)\)/)![1].match(/'(\w+)'/g)!.map((x) => x.slice(1, -1));
    expect(list.sort()).toEqual(Object.keys(REASON_LABEL).sort());
  });
  it("reads typed dollars", () => {
    expect(typedDollars("$62,000")).toBe(62000);
    expect(typedDollars("0")).toBe(0);
    expect(typedDollars("")).toBeNull();
    expect(typedDollars("about 60k")).toBeNull();
  });
});
