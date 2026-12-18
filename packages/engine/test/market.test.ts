import { describe, expect, it } from "vitest";
import { buyersNear, calculatorMaxOffer, calculatorRehab, rentalValue, rentalsCap, trendLine, zipPublicStats, zipTrend, marketTrend, RENTALS_FREE, type BuyerLite } from "../src";
import type { Sale } from "../src";

// Synthetic sales for checking the math. Not real records.
const today = new Date("2026-12-01T12:00:00Z");
const sale = (o: Partial<Sale>): Sale => ({
  address: "1 TEST ST",
  zip: "48202",
  saleDate: "2026-10-01",
  price: 100000,
  sqft: 1000,
  buyer: "A PERSON",
  seller: "FLIPPER LLC",
  armsLength: true,
  condition: "unknown",
  ...o,
});
const run = (n: number, o: Partial<Sale>) => Array.from({ length: n }, (_, i) => sale({ ...o, address: `${i + 1} TEST ST` }));

describe("zipTrend (repeat sales)", () => {
  // houses sold twice: once around Nov 2025 and again in the last 6 months, 3% higher; plus noise houses sold once
  const pair = (i: number, zip: string, rise: number, first = "2025-11-10", second = "2026-10-10") => [
    sale({ address: `${i} PAIR ST`, zip, parcelId: `${zip}-${i}`, saleDate: first, price: 100000 + i * 500 }),
    sale({ address: `${i} PAIR ST`, zip, parcelId: `${zip}-${i}`, saleDate: second, price: Math.round((100000 + i * 500) * rise) }),
  ];
  const pairs = (n: number, zip: string, rise: number) => Array.from({ length: n }, (_, i) => pair(i, zip, rise)).flat();

  it("reads the change from the same houses sold twice, not from which houses sold", () => {
    // the mix changes a lot (big cheap houses earlier, small dear houses lately) but prices don't
    const mix = [...run(30, { saleDate: "2026-02-01", price: 60000, sqft: 2000 }), ...run(30, { saleDate: "2026-10-01", price: 120000, sqft: 900 })];
    const t = zipTrend([...pairs(40, "48202", 1.0), ...mix], "48202", today)!;
    expect(t.scope).toBe("zip");
    expect(Math.abs(t.changePct)).toBeLessThan(1);
    expect(trendLine(t)).toMatch(/flat .*40 houses that sold twice/);
  });
  it("leaves out houses fixed up in between (over 25% a year)", () => {
    const flips = Array.from({ length: 40 }, (_, i) => pair(100 + i, "48202", 2.2)).flat();
    const t = zipTrend([...pairs(30, "48202", 1.0), ...flips], "48202", today)!;
    expect(t.pairs).toBe(30);
    expect(Math.abs(t.changePct)).toBeLessThan(1);
  });
  it("falls back to the market's trend only when the market's sales are passed, and says so", () => {
    const zipOnly = pairs(5, "48202", 1.05);
    expect(zipTrend(zipOnly, "48202", today)).toBeNull();
    const market = [...zipOnly, ...pairs(40, "48224", 1.05)];
    const t = zipTrend(market, "48202", today, market)!;
    expect(t.scope).toBe("market");
    expect(trendLine(t, "Detroit")).toMatch(/across Detroit \(this ZIP has too few repeat sales/);
    expect(marketTrend(market, today)!.scope).toBe("market");
  });
  it("needs 20 pairs ending in the last 12 months", () => {
    expect(zipTrend(pairs(19, "48202", 1.03), "48202", today)).toBeNull();
    expect(trendLine(null)).toMatch(/Not enough houses sold twice/);
  });
});

describe("buyersNear", () => {
  it("counts active buyers covering the ZIP by tier, never inactive ones", () => {
    const b: BuyerLite[] = [
      { active: true, zips: ["48202", "48203"], tier: "entry" },
      { active: true, zips: ["48202"], tier: "mid" },
      { active: false, zips: ["48202"], tier: "mid" },
      { active: true, zips: ["48204"], tier: "entry" },
    ];
    expect(buyersNear("48202", b)).toEqual({ active: 2, byTier: { entry: 1, mid: 1, upper: 0, luxury: 0 } });
  });
});

describe("rentalValue", () => {
  const subject = { address: "9 RENTAL ST", zip: "48202", sqft: 1200 };
  it("values from renovated county sales with the comps behind it, newest first", () => {
    const sales = [
      sale({ price: 120000, condition: "renovated", saleDate: "2026-05-01", address: "A" }),
      sale({ price: 130000, condition: "renovated", saleDate: "2026-09-01", address: "B" }),
      sale({ price: 150000, condition: "renovated", saleDate: "2026-07-01", address: "C" }),
      sale({ price: 30000, buyer: "HOMES LLC", seller: "A PERSON", condition: "as-is" }),
    ];
    const v = rentalValue(subject, sales);
    if ("note" in v) throw new Error(v.note);
    expect(v.compsCount).toBe(3);
    expect(v.comps.map((c) => c.address)).toEqual(["B", "C", "A"]);
    expect(v.lowArv).toBeLessThanOrEqual(v.highArv);
    // Inside what the comps support ($120–$150/sq ft x 1,200 sq ft), whichever value method is live.
    expect(v.highArv).toBeGreaterThanOrEqual(144000);
    expect(v.highArv).toBeLessThanOrEqual(180000);
    expect(v.confidence).toBe("county-verified");
  });
  it("says so plainly instead of inventing a number", () => {
    expect(rentalValue(subject, [])).toHaveProperty("note");
    expect(rentalValue({ ...subject, sqft: 0 }, [])).toHaveProperty("note");
  });
});

describe("rentalsCap", () => {
  it("is 20 on the free plan and uncapped on paid plans", () => {
    expect(RENTALS_FREE).toBe(20);
    expect(rentalsCap("explore")).toBe(20);
    expect(rentalsCap(null)).toBe(20);
    expect(rentalsCap("desk")).toBeNull();
    expect(rentalsCap("desk_pro")).toBeNull();
  });
});

describe("zipPublicStats", () => {
  const investor = (n: number, price: number) => run(n, { buyer: "CASH HOMES LLC", seller: "A PERSON", price, sqft: 1000 });
  it("gives rounded medians and ranges once 8 investor buys back them", () => {
    const sales = [
      ...investor(10, 31234),
      ...run(10, { price: 150000, condition: "renovated" }),
      sale({ zip: "48203", buyer: "CASH HOMES LLC", price: 5000 }),
    ];
    const buyers: BuyerLite[] = [
      { active: true, zips: ["48202"], tier: "entry", purchases: [
        { zip: "48202", saleDate: "2026-01-01", price: 30000, resoldAt: "2026-04-11" },
        { zip: "48202", saleDate: "2026-02-01", price: 30000, resoldAt: "2026-05-03" },
        { zip: "48202", saleDate: "2026-03-01", price: 30000, resoldAt: "2026-06-29" },
        { zip: "48202", saleDate: "2026-03-01", price: 90000, parcels: 4, resoldAt: "2026-04-01" },
      ] },
    ];
    const s = zipPublicStats("48202", sales, buyers, today);
    expect(s.investorBuys).toBe(10);
    expect(s.investorMedian).toBe(31000);
    expect(s.investorMedian! % 1000).toBe(0);
    expect(s.buyers.active).toBe(1);
    expect(s.medianDaysToResale).toBe(100);
    expect(s.resales).toBe(3); // the portfolio deed is left out
    expect(JSON.stringify(s)).not.toMatch(/TEST ST|CASH HOMES/); // no address or name ever leaves
  });
  it("withholds prices below 8 investor buys and keeps counts", () => {
    const s = zipPublicStats("48202", [...investor(5, 30000), ...run(10, { price: 150000 })], [], today);
    expect(s.investorBuys).toBe(5);
    expect(s.investorMedian).toBeNull();
    expect(s.investorLow).toBeNull();
    expect(s.medianDaysToResale).toBeNull();
  });
});

describe("calculators", () => {
  it("max offer = fixed-up value x MAO % - repairs (- assignment fee), no profit target", () => {
    expect(calculatorMaxOffer({ arv: 150000, maoPct: 70, repairs: 40000 })).toBe(65000);
    expect(calculatorMaxOffer({ arv: 150000, maoPct: 0.7, repairs: 40000, assignmentFee: 10000 })).toBe(55000);
    expect(calculatorMaxOffer({ arv: 50000, maoPct: 70, repairs: 60000 })).toBe(0);
  });
  it("rehab by condition", () => {
    expect(calculatorRehab(1000, "light")).toBe(25000);
    expect(calculatorRehab(1000, "heavy")).toBe(60000);
    expect(calculatorRehab(1000, "medium", 55)).toBe(55000);
  });
});

describe("toBuyerLite", () => {
  it("keeps only what the counts need", async () => {
    const { toBuyerLite } = await import("../src");
    const lite = toBuyerLite({ active: true, box: { zips: ["48202"], tier: "entry" }, purchases: [] });
    expect(lite).toEqual({ active: true, zips: ["48202"], tier: "entry", purchases: [] });
  });
});
