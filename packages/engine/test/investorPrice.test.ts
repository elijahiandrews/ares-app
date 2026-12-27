import { describe, expect, it } from "vitest";
import { answer, classifySales, maxOffer, valueFromSales, type Sale, type Subject } from "../src/index";
import { investorPrice, investorPurchases } from "../src/investorPrice";

const house: Subject = { address: "1 Sample St", zip: "12345", sqft: 1000, lat: 40, lng: -80 };
let n = 0;
/** A made-up company purchase `i` steps north of the house. */
const buy = (i: number, over: Partial<Sale> = {}): Sale => ({
  address: `${100 + ++n} Example Ave`, parcelId: `p${n}`, zip: "12345", saleDate: `2026-06-${String(1 + i).padStart(2, "0")}`, price: 50000 + i * 1000, sqft: 1000,
  buyer: "SAMPLE HOMES LLC", seller: "PERSON", armsLength: true, condition: "unknown", lat: 40 + i * 0.001, lng: -80, ...over,
});
const five = () => [0, 1, 2, 3, 4].map((i) => buy(i));

describe("what investors pay", () => {
  it("is the middle company purchase, with the lowest and highest as the range", () => {
    expect(investorPrice(house, five())).toMatchObject({ price: 52000, low: 50000, high: 54000 });
  });
  it("isn't moved by what people pay for homes to live in", () => {
    const homes = [0, 1, 2, 3, 4, 5, 6, 7].map((i) => buy(i, { buyer: "PERSON", price: 300000 }));
    expect(investorPrice(house, [...homes, ...five()])!.price).toBe(52000);
  });
  it("says nothing with fewer than five, or when the county doesn't name buyers", () => {
    expect(investorPrice(house, five().slice(1))).toBeNull();
    expect(investorPrice(house, five().map((s) => ({ ...s, buyer: "" })))).toBeNull();
    expect(investorPrice(house, [])).toBeNull();
    expect(investorPrice({ ...house, lat: null, lng: null }, five())).toBeNull();
  });
  it("leaves out banks and governments, token prices, family deeds, far and old sales", () => {
    const bad = [{ buyer: "SAMPLE BANK TRUST CO" }, { buyer: "CITY OF SAMPLE LAND BANK INC" }, { price: 500 }, { armsLength: false }, { lat: 40.05 }, { saleDate: "2025-01-01" }, { sqft: null }];
    expect(investorPurchases(house, [...bad.map((b) => buy(9, b)), ...five()])).toHaveLength(5);
  });
  it("leaves out one deed for several houses, and counts a sale recorded twice once", () => {
    const deed = [buy(0, { price: 90000, saleDate: "2026-06-20" }), buy(1, { price: 90000, saleDate: "2026-06-20" })];
    const s = five();
    expect(investorPurchases(house, [...deed, ...s, { ...s[0] }])).toHaveLength(5);
  });
  it("uses the eight closest, and never a sale on or after the day it is graded", () => {
    const s = Array.from({ length: 12 }, (_, i) => buy(i));
    expect(investorPurchases(house, s).map((x) => x.saleDate).sort().at(-1)).toBe("2026-06-08");
    expect(investorPurchases(house, s, "2026-06-04")).toHaveLength(3);
  });
  it("sizes a bigger house's price down per square foot, as the value method does", () => {
    const p = investorPrice(house, five().map((s) => ({ ...s, sqft: 2000, price: 100000 + Number(s.saleDate.slice(-2)) })))!.price;
    expect(p).toBe(Math.round((50 * 2 ** 0.4 * 1000) / 1000) * 1000);
  });
  it("never changes the value or the max offer", () => {
    const sales = [...[0, 1, 2, 3].map((i) => buy(i, { buyer: "PERSON", price: 200000 })), ...five()];
    const box = { strategy: "flip" as const, mode: "investor" as const, buyerPercentOfArv: 0.7, minFee: 0 };
    const a = answer(house, sales, box);
    const v = valueFromSales(house, classifySales(sales));
    expect(a.investor?.comps).toHaveLength(5);
    expect([a.valuation.lowArv, a.valuation.highArv]).toEqual([v.lowArv, v.highArv]);
    expect(a.offer.maxOffer).toBe(maxOffer(v.lowArv, a.offer.rehab, box).maxOffer);
  });
});
