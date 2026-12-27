import { describe, expect, it } from "vitest";
import type { Sale } from "../../engine/src/types";
import { currentValuer, LocalPools } from "../bench/arv";
import { addDays, daysTest, fitBand, fitPaid, predictAt, purchases, score, type Predicted } from "../bench/resale";

// made-up parcels and prices
const sale = (p: string, saleDate: string, price: number, over: Partial<Sale> = {}): Sale => ({ parcelId: p, address: `${p} SAMPLE`, zip: "00001", saleDate, price, sqft: 1000, buyer: "PERSON", seller: "PERSON", armsLength: true, condition: "unknown", lat: null, lng: null, ...over });

describe("resale backtest", () => {
  it("follows a purchase to its first market resale 60 days to 2 years later", () => {
    const rows = purchases([
      sale("A", "2025-01-01", 50_000, { buyer: "X LLC", armsLength: false }), sale("A", "2025-02-01", 55_000), sale("A", "2025-06-01", 90_000, { armsLength: false }), sale("A", "2025-07-01", 140_000), sale("A", "2026-01-01", 200_000),
      sale("B", "2023-01-01", 50_000), sale("B", "2025-06-01", 150_000),
    ]);
    const a = rows.find((r) => r.buy.parcelId === "A")!;
    expect([a.resale!.price, a.days, a.flip, a.company]).toEqual([140_000, 181, true, true]);
    expect(rows.find((r) => r.buy.parcelId === "B")!.resale).toBeNull();
  });
  it("leaves out one deed over several houses, the same deed listed twice, and houses with no size", () => {
    const rows = purchases([...["A", "B", "C"].map((p) => sale(p, "2025-01-01", 300_000)), sale("D", "2025-01-01", 80_000), sale("D", "2025-04-01", 80_000), sale("E", "2025-01-01", 80_000, { sqft: null })]);
    expect(rows.map((r) => r.buy.parcelId)).toEqual(["D", "D"]);
    expect(rows.every((r) => !r.resale)).toBe(true);
  });
  it("predicts only from sales before the purchase: later sales, the resale included, change nothing", () => {
    const past = Array.from({ length: 40 }, (_, i) => sale(`P${i}`, addDays("2024-06-01", i * 5), 150_000 + (i % 8) * 3_000));
    const own = [sale("T", "2025-03-01", 70_000), sale("T", "2025-09-01", 170_000)];
    const later = Array.from({ length: 40 }, (_, i) => sale(`L${i}`, addDays("2025-03-01", i), 900_000));
    const at = (all: Sale[]) => predictAt(purchases(all).find((b) => b.buy.parcelId === "T" && b.resale)!, new LocalPools(all), currentValuer({}))!;
    const plain = at([...past, ...own]);
    expect(plain.mid).toBeGreaterThan(140_000);
    expect([at([...past, ...own, ...later]).mid, at([...past, ...own, ...later]).low]).toEqual([plain.mid, plain.low]);
  });
  it("fits a band that holds 8 in 10 and scores against it", () => {
    const p = (price: number): Predicted => ({ buy: sale("A", "2025-01-01", 1), resale: sale("A", "2025-06-01", price), days: 151, company: null, flip: true, mid: 100_000, low: 90_000, spread: 1.2 });
    const all = Array.from({ length: 401 }, (_, i) => p(80_000 + i * 100));
    const b = fitBand(all), s = score(all, b);
    expect(s.inRange).toBeGreaterThan(0.79);
    expect(s.inRange).toBeLessThan(0.82);
    expect(score([p(100_000), p(50_000)], b)).toMatchObject({ n: 2, in10: 0.5, lowOver15: 0.5, inRange: 0.5 });
  });
  it("the price-paid challenger learns only from what it is given, and needs enough of it", () => {
    const p = (i: number): Predicted => { const paid = 20_000 + (i % 50) * 800; return { buy: sale("A", "2025-01-01", paid), resale: sale("A", "2025-06-01", 40_000 + paid), days: 151, company: null, flip: true, mid: 100_000, low: 90_000, spread: 1 + (i % 7) / 10 }; };
    const learned = fitPaid(Array.from({ length: 200 }, (_, i) => p(i)))!;
    expect(Math.abs(learned(p(10)).mid / 68_000 - 1)).toBeLessThan(0.05);
    expect(learned(p(45)).mid).toBeGreaterThan(learned(p(2)).mid);
    expect(fitPaid(Array.from({ length: 50 }, (_, i) => p(i)))).toBeNull();
  });
  it("counts a house still unsold, and learns only from years that had ended", () => {
    const rows: Sale[] = [];
    for (let i = 0; i < 1200; i++) rows.push(sale(`N${i}`, addDays("2022-12-01", i), 200_000)); // the ZIP's ordinary sales
    const flip = (p: string, on: string, days: number | null) => { rows.push(sale(p, on, 60_000)); if (days) rows.push(sale(p, addDays(on, days), 180_000)); };
    for (let i = 0; i < 160; i++) flip(`F${i}`, addDays("2023-06-01", i), i % 2 ? 200 : null);
    const last = "2026-06-01"; // graded purchases: Dec 2024 to Jun 2025; learned from: before Dec 2023
    for (let i = 0; i < 160; i++) flip(`G${i}`, addDays("2024-12-10", i), i % 4 ? null : 300);
    for (let i = 0; i < 100; i++) flip(`X${i}`, addDays("2024-02-01", i), 700); // in between: used for neither
    const d = daysTest(purchases(rows), last)!;
    expect([d.fit, d.bought, d.sold, d.market, d.missMarket]).toEqual([80, 160, 40, 200, 100]);
    expect(d.chanceFit).toBeCloseTo(0.5, 2);
    expect(d.chanceReal).toBeCloseTo(0.25, 2);
  });
});
