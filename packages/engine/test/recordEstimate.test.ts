import { describe, expect, it } from "vitest";
import { ESTIMATE_BAR } from "../src/areaEstimate";
import { AREA_MODELS } from "../src/areaModelData";
import { recordFromParcel } from "../src/countyRecord";
import { STALE_DAYS, withEstimate } from "../src/recordEstimate";

const m = AREA_MODELS["ga-dekalb"], day = new Date(Date.parse(m.asOf) + 10 * 864e5);
const rec = (o: { market?: string; zip?: string; value?: number; kind?: string } = {}) => recordFromParcel({
  market: o.market ?? "ga-dekalb", parcel_id: "00 000 00 001", owner: "TEST OWNER", zip: o.zip ?? "30032", use_kind: o.kind ?? "RESIDENTIAL", year_built: null,
  data: { address: "1 Test Way", marketValue: o.value ?? 250_000, marketState: "GA" }, source_as_of: "2026-12-20",
}, day);

describe("the Estimate on a county record", () => {
  it("only holds places that passed the bar on enough sales", () => {
    for (const [id, x] of Object.entries(AREA_MODELS)) {
      expect(x.grade.tests, id).toBeGreaterThanOrEqual(ESTIMATE_BAR.minTests);
      expect(x.grade.medianError, id).toBeLessThanOrEqual(ESTIMATE_BAR.medianError);
      expect(x.grade.lowOver15, id).toBeLessThanOrEqual(ESTIMATE_BAR.lowOver15);
    }
  });
  it("puts a range on a DeKalb house, with the sales behind it", () => {
    const e = withEstimate(rec(), day).estimate!;
    expect(e.low).toBeLessThan(e.mid);
    expect(e.high).toBeGreaterThan(e.mid);
    expect(Math.abs(e.mid / 250_000 - 1)).toBeLessThan(0.25);
    expect(e.areaSales).toBe(m.areas["30032"].sales);
    expect(e.asOf).toBe(m.asOf);
  });
  it("gives none where it wasn't tested", () => {
    for (const o of [{ market: "ga-cobb" }, { zip: "30339" /* one sale */ }, { zip: "" }, { value: m.minValue - 1 }, { value: m.maxValue + 1 }, { value: 0 }, { kind: "COMMERCIAL" }]) expect(withEstimate(rec(o), day).estimate, JSON.stringify(o)).toBeUndefined();
  });
  it("stops when the sales behind it are old", () => {
    expect(withEstimate(rec(), new Date(Date.parse(m.asOf) + (STALE_DAYS + 1) * 864e5)).estimate).toBeUndefined();
  });
  it("changes nothing else on the record, and still says there's no fixed-up value", () => {
    const r = rec(), { estimate, ...rest } = withEstimate(r, day);
    expect(estimate).toBeTruthy();
    expect(rest).toEqual(r);
    expect(r.why).toBeTruthy();
  });
  it("starts a Fulton house from the county value of the year it was fitted on, never the newest one", () => {
    const f = AREA_MODELS["ga-fulton"], d = new Date("2027-01-05"), none = undefined;
    const r = (market: string, value?: number) => ({ ...rec({ market, zip: "30318", value }), countyValue: value ?? null });
    const e = withEstimate(r("ga-fulton-digest", 420_000), d, AREA_MODELS, 400_000).estimate!;
    expect(e.valueYear).toBe(2025);
    // the lead file is the same parcels with no value on them; the county's newer value changes nothing
    expect(withEstimate(r("ga-fulton"), d, AREA_MODELS, 400_000).estimate).toEqual(e);
    expect(withEstimate(r("ga-fulton-digest", 460_000), d, AREA_MODELS, 400_000).estimate).toEqual(e);
    // no value from that year, or one that no longer describes the house
    expect(withEstimate(r("ga-fulton-digest", 420_000), d).estimate).toBe(none);
    expect(withEstimate(r("ga-fulton-digest", 700_000), d, AREA_MODELS, 400_000).estimate).toBe(none);
    expect(withEstimate(r("ga-fulton-digest", 200_000), d, AREA_MODELS, 400_000).estimate).toBe(none);
    // tested up to two years after its last sale, shown for less
    expect(f.goodFor).toBeLessThan(730);
    expect(withEstimate(r("ga-fulton"), new Date(Date.parse(f.asOf) + (f.goodFor! + 1) * 864e5), AREA_MODELS, 400_000).estimate).toBe(none);
  });
});
