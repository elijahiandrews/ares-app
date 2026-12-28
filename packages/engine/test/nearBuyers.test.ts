import { describe, expect, it } from "vitest";
import { companyName, nearBuyers } from "../src/nearBuyers";
import type { Sale } from "../src/types";

const buy = (buyer: string, zip: string, price: number, day: string, n: number): Sale => ({ address: `${n} SAMPLE ST`, zip, saleDate: day, price, sqft: null, buyer, seller: "SAMPLE SELLER", armsLength: true, condition: "unknown" });
const today = new Date("2026-12-27T12:00:00Z");
const sales = [
  buy("FITS HOMES LLC", "61008", 120_000, "2026-10-01", 1), buy("FITS HOMES, LLC, AN ILLINOIS LIMITED LIABILITY COMPANY", "61008", 135_000, "2026-11-01", 2),
  buy("DEAR HOMES LLC", "61008", 900_000, "2026-10-01", 3), buy("DEAR HOMES LLC", "61008", 950_000, "2026-11-01", 4),
  buy("FAR HOMES LLC", "61065", 125_000, "2026-10-01", 5), buy("FAR HOMES LLC", "61065", 130_000, "2026-11-01", 6),
  buy("ONCE LLC", "61008", 125_000, "2026-11-01", 7),
  buy("PAT SAMPLE", "61008", 125_000, "2026-09-01", 8), buy("PAT SAMPLE", "61008", 126_000, "2026-10-01", 9), buy("PAT SAMPLE", "61008", 127_000, "2026-11-01", 10),
  buy("SAMPLE FAMILY TRUST", "61008", 125_000, "2026-10-01", 11), buy("SAMPLE FAMILY TRUST", "61008", 125_500, "2026-11-01", 12),
  buy("FIRST SAMPLE BANK INC", "61008", 125_000, "2026-10-01", 13), buy("FIRST SAMPLE BANK INC", "61008", 125_600, "2026-11-01", 14),
];
describe("buyers near a house", () => {
  const b = nearBuyers({ zip: "61008", price: 128_000 }, sales, today);
  it("puts the company buying here at this price first, and merges how its name is written", () => {
    expect(b[0]).toMatchObject({ name: "FITS HOMES LLC", inZip: 2, buys12m: 2, priceFits: true });
    expect(b.map((x) => x.name)).toEqual(expect.arrayContaining(["DEAR HOMES LLC", "FAR HOMES LLC"]));
    expect(b.find((x) => x.name === "DEAR HOMES LLC")!.priceFits).toBe(false);
  });
  it("lists companies only, and only ones that keep buying: no people, trusts, banks or one-time buyers", () => {
    expect(b).toHaveLength(3);
  });
  it("works without a price, and says it can't tell if the price fits", () => {
    expect(nearBuyers({ zip: "61008", price: null }, sales, today)[0].priceFits).toBeNull();
  });
  it("reads the company out of deed wording", () => {
    expect(companyName("X PROPERTIES LLC AN ILLINOIS LIMITED LIABILITY COMPANY")).toBe("X PROPERTIES LLC");
    expect(companyName("AN ACRE HOMES LLC")).toBe("AN ACRE HOMES LLC");
  });
});
