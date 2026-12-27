import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { areaModel, COPIED_SALES, estimateFrom, FEDERAL, federalEstimate, federalRatio, gradeEstimates, MIN_AREA_SALES, usable, type PricedHome } from "../src/areaEstimate";

// made-up homes: the county values everything at 80%, area B sells 20% above area A
const homes = (n = 600): PricedHome[] => Array.from({ length: n }, (_, i) => {
  const value = 80_000 + ((i * 7919) % 300) * 1000, area = i % 2 ? "A" : "B", wobble = 1 + (((i * 31) % 21) - 10) / 100;
  return { area, value, price: Math.round((value / 0.8) * (area === "B" ? 1.2 : 1) * wobble), day: new Date(Date.UTC(2026, 0, 1) + (i % 300) * 864e5).toISOString().slice(0, 10) };
});

describe("area estimate", () => {
  const m = areaModel(homes(), "2026-10-31")!;
  it("corrects the county value by what the area sells for", () => {
    const a = estimateFrom(m, "A", 160_000)!, b = estimateFrom(m, "B", 160_000)!;
    expect(a.mid / 200_000).toBeGreaterThan(0.94); expect(a.mid / 200_000).toBeLessThan(1.08);
    expect(b.mid / a.mid).toBeGreaterThan(1.12);
    expect(a.low).toBeLessThanOrEqual(a.mid); expect(a.high).toBeGreaterThanOrEqual(a.mid);
  });
  it("says nothing where it can't know: few county sales, few area sales, no value, unknown area", () => {
    expect(areaModel(homes(100), "2026-10-31")).toBeNull();
    const few = areaModel([...homes(), ...homes(MIN_AREA_SALES - 1).map((h) => ({ ...h, area: "C" }))], "2026-10-31")!;
    expect(estimateFrom(few, "C", 160_000)).toBeNull();
    expect(estimateFrom(m, "A", 0)).toBeNull();
    expect(estimateFrom(m, "Z", 160_000)).toBeNull();
  });
  it("never reads a sale after its date", () => {
    const later = homes().map((h) => ({ ...h, day: "2026-12-01", price: h.price * 2 }));
    expect(areaModel([...homes(), ...later], "2026-10-31")).toEqual(m);
  });
  it("leaves out family deeds and several-lot sales", () => {
    const h = homes(20);
    expect(usable([...h, { ...h[0], price: 1 }, { ...h[1], price: h[1].price * 9 }])).toHaveLength(20);
  });
  it("passes only on enough homes, and calls a county that copies sales into its values unproven", () => {
    const row = (price: number, value: number) => ({ price, value, est: { low: price * 0.9, mid: price, high: price * 1.1, areaSales: 20 } });
    const good = Array.from({ length: 300 }, (_, i) => row(200_000 + i, 150_000));
    expect(gradeEstimates(good).verdict).toBe("pass");
    expect(gradeEstimates(good.slice(0, 100)).verdict).toBe("unproven");
    const copied = good.map((r, i) => (i / 300 < COPIED_SALES + 0.02 ? { ...r, value: r.price } : r));
    expect(gradeEstimates(copied).verdict).toBe("unproven");
    expect(gradeEstimates(good.map((r) => ({ ...r, est: { ...r.est, low: r.price * 1.3, mid: r.price * 1.4 } }))).verdict).toBe("fail");
  });
  it("is not part of the engine index, so nothing live can pick it up by accident", () => {
    expect(readFileSync(new URL("../src/index.ts", import.meta.url), "utf8")).not.toContain("areaEstimate");
  });
});

describe("hidden-price states", () => {
  const c = { loanMedian: 300_000, loans: 5000, valueMedian: 240_000, homes: 20_000 };
  it("moves the county value half way toward what mortgaged homes were worth, and says where it came from", () => {
    const e = federalEstimate(c, 200_000)!;
    expect(e).toEqual({ low: 192_000, mid: 233_000, high: 277_000, basis: "federal" });
  });
  it("gives no estimate where the county value and the mortgage value are too far apart", () => {
    expect(federalRatio({ ...c, loanMedian: 240_000 * FEDERAL.maxRatio })).toBe(1.5);
    expect(federalEstimate({ ...c, loanMedian: 490_000 }, 200_000)).toBeNull(); // 2.0: St. Louis City
    expect(federalEstimate({ ...c, loanMedian: 170_000 }, 200_000)).toBeNull();
  });
  it("gives no estimate on too few mortgages, too few houses, or a house with no county value", () => {
    expect(federalEstimate({ ...c, loans: 99 }, 200_000)).toBeNull();
    expect(federalEstimate({ ...c, homes: 99 }, 200_000)).toBeNull();
    expect(federalEstimate({ ...c, valueMedian: 0 }, 200_000)).toBeNull();
    expect(federalEstimate(c, 0)).toBeNull();
  });
});
