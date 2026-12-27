import { describe, expect, it } from "vitest";
import { predictHomes, type PredictionWork, type WorkSale } from "../src/predictions";

// made-up parcels and prices
const sale = (i: number, over: Partial<WorkSale> = {}): WorkSale => ({ p: `P${i}`, d: `2026-${String(1 + (i % 11)).padStart(2, "0")}-10`, pr: 200_000 + (i % 10) * 4_000, s: 1_200 + (i % 6) * 20, lat: null, lng: null, a: true, b: false, v: false, f: null, ...over });
const work = (over: Partial<PredictionWork> = {}): PredictionWork => {
  const sales = Array.from({ length: 40 }, (_, i) => sale(i));
  return { market: "ma-statewide", area: "02301", same_kind: false, houses: [sale(3)], sales, ...over };
};

describe("nationwide predictions", () => {
  it("predicts a house from its area's sales, in a place with no accuracy grade yet", () => {
    const [p] = predictHomes(work());
    expect(p.parcel_id).toBe("P3");
    expect(p.bought).toBe(sale(3).d);
    expect(p.low).toBeLessThanOrEqual(p.mid);
    expect(p.mid).toBeGreaterThan(150_000);
    expect(p.mid).toBeLessThan(280_000);
    expect(p.basis.comps).toBeGreaterThanOrEqual(3);
  });
  it("never uses the house's own sale", () => {
    const w = work();
    const plain = predictHomes(w)[0].mid;
    const own = sale(3, { pr: 2_000_000 });
    expect(predictHomes({ ...w, houses: [own], sales: w.sales.map((s) => (s.p === "P3" ? own : s)) })[0].mid).toBe(plain);
  });
  it("saves nothing when there is too little to compare to, or no size", () => {
    expect(predictHomes(work({ sales: [sale(3), sale(4)] }))).toEqual([]);
    expect(predictHomes(work({ sales: [] }))).toEqual([]);
    expect(predictHomes(work({ houses: [sale(3, { s: null })] }))).toEqual([]);
  });
  it("compares only the same kind of house where the county names the kind", () => {
    const f = (style: string) => ({ f: { style } as WorkSale["f"] });
    const houses = [sale(3, f("SINGLE FAMILY"))];
    const singles = Array.from({ length: 40 }, (_, i) => sale(i, f("SINGLE FAMILY")));
    const condos = Array.from({ length: 40 }, (_, i) => sale(100 + i, { ...f("CONDOMINIUM"), pr: 900_000 }));
    const base = { market: "fl-statewide", area: "33601", houses };
    const alone = predictHomes(work({ ...base, same_kind: true, sales: singles }))[0];
    expect(predictHomes(work({ ...base, same_kind: true, sales: [...singles, ...condos] }))[0]).toEqual(alone);
    expect(predictHomes(work({ ...base, same_kind: true, sales: condos }))).toEqual([]);
  });
  it("uses distance where sales have a location", () => {
    const at = (lat: number) => ({ lat, lng: -87.7 });
    const near = Array.from({ length: 30 }, (_, i) => sale(i, at(41.8 + (i % 5) * 0.001)));
    const far = Array.from({ length: 30 }, (_, i) => sale(200 + i, { ...at(42.0), pr: 900_000 }));
    const w = { market: "cook", area: "60620", houses: [sale(3, at(41.801))] };
    expect(predictHomes(work({ ...w, sales: [...near, ...far] }))).toEqual(predictHomes(work({ ...w, sales: near })));
  });
});
