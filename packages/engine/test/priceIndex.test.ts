import { describe, expect, it } from "vitest";
import { fitPriceIndex, indexFactor, repeatSalesPairs, salesTrend, TREND_RULES } from "../src/priceIndex";
import type { Sale } from "../src/types";

const sale = (id: string, date: string, price: number, extra: Partial<Sale> = {}): Sale => ({
  address: id, zip: "48224", saleDate: date, price, sqft: 1000, buyer: "P", seller: "P", armsLength: true, condition: "unknown", parcelId: id, ...extra,
});

describe("repeat-sales price index", () => {
  // 60 houses, each sold in Jan 2025 and again in Jan 2026 for 10% more
  const sales = Array.from({ length: 60 }, (_, i) => [sale(`H${i}`, "2025-01-15", 100000 + i * 1000), sale(`H${i}`, "2026-01-15", (100000 + i * 1000) * 1.1)]).flat();

  it("recovers a 10% rise over a year", () => {
    const ix = fitPriceIndex(sales)!;
    expect(ix.pairs).toBe(60);
    expect(indexFactor(ix, "2025-01", "2026-01")).toBeCloseTo(1.1, 1);
  });

  it("leaves out rehabs, quick resales and non-market sales", () => {
    const bad = [
      sale("R", "2025-01-01", 30000), sale("R", "2026-01-01", 150000), // a flip
      sale("Q", "2025-01-01", 100000), sale("Q", "2025-03-01", 105000), // 2 months apart
      sale("P", "2025-01-01", 100000), sale("P", "2026-01-01", 110000, { rehabSpend: 40000 }), // permits in between
      sale("N", "2025-01-01", 100000, { armsLength: false }), sale("N", "2026-01-01", 110000),
    ];
    expect(repeatSalesPairs(bad)).toEqual([]);
  });

  it("returns no index on too few pairs, and a factor of 1 without one", () => {
    expect(fitPriceIndex(sales.slice(0, 20))).toBeNull();
    expect(indexFactor(null, "2025-01", "2026-01")).toBe(1);
  });

  it("never looks past `before`", () => {
    expect(fitPriceIndex(sales, { before: "2026-01-01" })).toBeNull();
  });

  it("keeps the valuation's 1.6x rule by default; the trend's rules drop anything past 25% a year either way", () => {
    const up = [sale("U", "2025-01-01", 100000), sale("U", "2026-01-01", 140000)];
    const down = [sale("D", "2025-01-01", 100000), sale("D", "2026-01-01", 70000)];
    expect(repeatSalesPairs([...up, ...down])).toHaveLength(2);
    expect(repeatSalesPairs([...up, ...down], TREND_RULES)).toHaveLength(0);
  });

  it("salesTrend: a steady rise shows up as a rise, and needs 20 recent pairs", () => {
    const today = new Date("2026-12-01T12:00:00Z");
    const rising = Array.from({ length: 40 }, (_, i) => [sale(`T${i}`, "2025-06-15", 100000), sale(`T${i}`, "2026-11-15", 108000)]).flat();
    const t = salesTrend(rising, today)!;
    expect(t.recentPairs).toBe(40);
    expect(t.changePct6).toBeGreaterThan(0.5);
    expect(t.changePct6).toBeLessThan(8);
    expect(salesTrend(rising.slice(0, 38), today)).toBeNull();
  });
});
