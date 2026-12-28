import { describe, expect, it } from "vitest";
import { AREA_MODELS } from "../src/areaModelData";
import { recordFromParcel } from "../src/countyRecord";
import { estimated } from "../../../supabase/functions/_shared/estimate";

const rec = (market: string, id: string, value: number | null) => recordFromParcel({
  market, parcel_id: id, owner: "TEST OWNER", zip: "30318", use_kind: "RESIDENTIAL", year_built: null, data: { address: "1 Test Way", marketValue: value, marketState: "GA" }, source_as_of: null,
});
/** Answers the two digests; keeps what was asked. */
const county = (base: number | null, newest: number | null, asked: string[] = []) => (async (u: string) => {
  asked.push(decodeURIComponent(u).replace(/\+/g, " "));
  const v = u.includes("Tax_Parcels_2025") ? base : newest;
  return new Response(JSON.stringify({ features: v ? [{ attributes: { TotAppr: v } }] : [] }));
}) as unknown as typeof fetch;

describe("Fulton's county values, one house at a time", () => {
  it("asks for the year the model was fitted on, and finds the parcel however it's spaced", async () => {
    const asked: string[] = [], r = await estimated(rec("ga-fulton-digest", "17 0000 LL0000", 420_000), county(400_000, null, asked));
    expect(asked).toHaveLength(1);
    expect(asked[0]).toContain(`Tax_Parcels_${AREA_MODELS["ga-fulton"].valueYear}/`);
    expect(asked[0]).toContain("'17 0000 LL0000','17 0000  LL0000'");
    expect(r.estimate?.valueYear).toBe(2025);
    expect(r.countyValue).toBe(420_000);
  });
  it("reads a saved lead's newest value too, so a rebuilt house gets no estimate", async () => {
    const ok = await estimated(rec("ga-fulton", "17 0000  LL0000", null), county(400_000, 420_000));
    expect(ok.countyValue).toBe(420_000);
    expect(ok.estimate).toBeTruthy();
    expect((await estimated(rec("ga-fulton", "17 0000  LL0000", null), county(400_000, 900_000))).estimate).toBeUndefined();
  });
  it("leaves the record as it was when the county doesn't answer or doesn't have the house", async () => {
    const r = rec("ga-fulton", "17 0000  LL0000", null);
    expect(await estimated(r, (async () => { throw new Error("down"); }) as unknown as typeof fetch)).toEqual(r);
    expect(await estimated(r, county(null, null))).toEqual(r);
    const odd = rec("ga-fulton", "1' OR '1'='1", null), asked: string[] = [];
    expect(await estimated(odd, county(1, 1, asked))).toEqual(odd);
    expect(asked).toEqual([]);
  });
  it("asks nothing for any other place", async () => {
    const asked: string[] = [];
    await estimated(rec("ga-dekalb", "00 000 00 001", 250_000), county(1, 1, asked));
    expect(asked).toEqual([]);
  });
});
