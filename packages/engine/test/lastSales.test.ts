import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { indexAt, SALE_VALUE, saleValueState, valueFromSales, type RecordedSale } from "../src/lastSales";
import { STATE_INDEX } from "../src/stateIndex";

// made-up street: every home sold for about $250,000 in 2025 and 2026
const sale = (n: number, price: number, day: string, more: Partial<RecordedSale> = {}): RecordedSale => ({ address: `${n} SAMPLE ST`, zip: "61008", day, price, market: true, ...more });
const street = [sale(101, 245_000, "2025-06-01"), sale(105, 250_000, "2025-09-01"), sale(109, 255_000, "2026-01-10"), sale(113, 248_000, "2026-03-01"), sale(117, 252_000, "2026-05-01")];
const house = { address: "107 Sample Street", zip: "61008" }, asOf = "2026-12-27";
const run = (s: RecordedSale[], h = house, at = asOf) => valueFromSales("IL", h, s, at);

describe("value from recorded sales", () => {
  it("moves the house's own last sale to today with the state index", () => {
    const a = run([sale(107, 200_000, "2020-05-01")]), grown = (200_000 * indexAt("IL", asOf)!) / indexAt("IL", "2020-05-01")!;
    expect(a.value!.own!.price).toBe(200_000);
    expect(Math.abs(a.value!.mid / grown - 1)).toBeLessThan(0.02);
    expect(a.value!.low).toBeLessThan(a.value!.mid); expect(a.value!.high).toBeGreaterThan(a.value!.mid);
  });
  it("uses the street when the house has no sale of its own, and shows the sales", () => {
    const a = run(street);
    expect(a.value!.own).toBeNull(); expect(a.value!.street!.sales).toBe(5); expect(a.near).toHaveLength(5);
    expect(a.value!.mid).toBeGreaterThan(245_000); expect(a.value!.mid).toBeLessThan(290_000);
  });
  it("gives no number, and says why, when the street's prices don't agree", () => {
    const a = run([sale(101, 90_000, "2025-06-01"), sale(105, 250_000, "2025-09-01"), sale(109, 700_000, "2026-01-10"), sale(113, 150_000, "2026-03-01")]);
    expect(a.value).toBeNull(); expect(a.why).toMatch(/very different prices/); expect(a.near).toHaveLength(4);
  });
  it("gives no number on too few sales, a sale under a year old, or a price where anything goes", () => {
    expect(run(street.slice(0, 2)).value).toBeNull();
    const fresh = run([sale(107, 200_000, "2026-08-01")]);
    expect(fresh.value).toBeNull(); expect(fresh.last).toEqual({ day: "2026-08-01", price: 200_000 });
    expect(run(street.map((s) => ({ ...s, price: s.price / 4 }))).value).toBeNull();
  });
  it("never prices from a family deed, another ZIP, another street or a sale on or after the date", () => {
    const own = sale(107, 200_000, "2020-05-01");
    for (const bad of [{ market: false }, { zip: "61065" }, { address: "107 OTHER ST" }, { day: asOf }]) expect(run([{ ...own, ...bad }]).value).toBeNull();
    expect(valueFromSales("IL", house, [...street, sale(107, 900_000, "2026-02-01")], "2026-02-01", 2).last).toBeNull();
  });
  it("doesn't guess which flat sold", () => {
    const flats = [sale(107, 200_000, "2020-05-01", { parcel: "1" }), sale(107, 500_000, "2021-05-01", { parcel: "2" })];
    expect(run(flats).last).toBeNull();
    expect(run([sale(107, 200_000, "2020-05-01", { address: "107 SAMPLE ST UNIT 3" })]).last).toBeNull();
  });
  it("says when the house last sold cheap for its street", () => {
    const a = run([...street, sale(107, 130_000, "2022-06-01")]);
    if (a.value) expect(a.value.boughtUnder).toBeGreaterThanOrEqual(SALE_VALUE.cheap); else expect(a.why).toMatch(/very different/);
    expect(run([...street, sale(107, 215_000, "2022-06-01")]).value!.boughtUnder).toBeNull();
  });
  it("is open only where it was graded, holds the index for every state, and stays out of the engine index", () => {
    expect(saleValueState("IL")).toBe("IL"); expect(saleValueState("NV")).toBeNull(); expect(saleValueState(null)).toBeNull();
    expect(Object.keys(STATE_INDEX)).toHaveLength(51);
    expect(indexAt("IL", "2009-12-31")).toBeNull();
    expect(readFileSync(new URL("../src/index.ts", import.meta.url), "utf8")).not.toMatch(/lastSales|nearBuyers/);
  });
});
