import { afterEach, describe, expect, it, vi } from "vitest";
import { AUTO_MARKETS, autoMarketById, autoMarketFor, noValueWhy, NOT_HERE, searchOnlyFor, valuesOnTheirOwn } from "../src/autoValues";
import { coverageLines, zipLevel } from "../src/setup";
import { ROLLS } from "../src/sources/rolls";
import { findTypedHouse } from "../../../supabase/functions/_shared/findHouse";
import { marketIdForZip } from "../../../supabase/functions/_shared/markets";

// made-up houses only
const ny = autoMarketById("ny-nyc")!, pa = autoMarketById("pa-allegheny")!;
const lot = (address: string, extra = {}) => ({ bbl: "4000010001.00000000", address, zipcode: "11499", bldgclass: "A1", bldgarea: "1200", yearbuilt: "1930", latitude: "40.7", longitude: "-73.8", ...extra });
const home = (street: string, extra = {}) => ({ PARID: "0000A00001000000", PROPERTYHOUSENUM: 12, PROPERTYFRACTION: " ", PROPERTYADDRESS: street, PROPERTYUNIT: " ", PROPERTYZIP: 15299, FINISHEDLIVINGAREA: 1100, YEARBLT: 1950, FULLBATHS: 1, HALFBATHS: 1, STYLEDESC: "RANCH", ...extra });
const answers = (read: (u: URL) => unknown, status = 200) => vi.fn(async (u: string) => new Response(JSON.stringify(read(new URL(String(u)))), { status })) as unknown as typeof fetch;

describe("New York City and Pittsburgh: typed addresses only", () => {
  afterEach(() => vi.unstubAllGlobals());
  it("their ZIPs lead to them, Manhattan's and Nassau's don't, and the agents stay out", () => {
    expect(["10301", "10451", "11207", "11433", "11004", "15210", "15030"].map(marketIdForZip)).toEqual(["ny-nyc", "ny-nyc", "ny-nyc", "ny-nyc", "ny-nyc", "pa-allegheny", "pa-allegheny"]);
    for (const z of ["10027", "11040", "11001", "14201"]) expect(marketIdForZip(z), z).toBeNull();
    for (const z of ["11433", "15210"]) {
      expect(autoMarketFor(z)).toBeNull();
      expect(valuesOnTheirOwn(z)).toBe(false);
      expect(searchOnlyFor(z)).not.toBeNull();
      expect(zipLevel(z)).toBe("check");
      expect(coverageLines([z])[0]).toMatch(/You pick a house, and Acq.Desk values it/);
      expect(noValueWhy(z)).toBe(`${NOT_HERE}: search the address to value this house.`);
    }
    for (const m of AUTO_MARKETS.filter((x) => x.find?.by === "roll")) expect(ROLLS[m.find!.layer], m.id).toBeTruthy();
  });
  it("New York: the house typed, with its size, whatever way the street number is written", async () => {
    const f = answers(() => [lot("111-19 169 STREET"), lot("111-19 169 PLACE", { bbl: "4000010002" })]);
    expect(await findTypedHouse(ny, "111-19 169th St, Queens, NY 11499", "11499", f)).toMatchObject({ parcelId: "4000010001", sqft: 1200, yearBuilt: 1930, location: { lat: 40.7, lng: -73.8 } });
    const dashed = answers((u) => (u.searchParams.get("$where")!.includes("'111-19 '") ? [lot("111-19 169 STREET")] : []));
    expect((await findTypedHouse(ny, "11119 169th St, NY 11499", "11499", dashed))?.parcelId).toBe("4000010001");
  });
  it("an apartment house or a neighbour is not the house", async () => {
    expect(await findTypedHouse(ny, "12 Test St, NY 11499", "11499", answers(() => [lot("12 TEST STREET", { bldgclass: "C1", bldgarea: "12000" })]))).toBeNull();
    expect(await findTypedHouse(pa, "12 Test St, PA 15299", "15299", answers(() => ({ result: { records: [home("OTHER ST")] } })))).toBeNull();
  });
  it("Pittsburgh: only the kinds of house that were graded are asked for, and no names", async () => {
    let sql = "";
    const h = await findTypedHouse(pa, "12 Test St, Pittsburgh, PA 15299", "15299", answers((u) => { sql = u.searchParams.get("sql")!; return { result: { records: [home("TEST ST")] } }; }));
    expect(h).toMatchObject({ parcelId: "0000A00001000000", sqft: 1100, zip: "15299", facts: { baths: 1.5, style: "RANCH" } });
    expect(sql).not.toMatch(/CONDO|FAMILY'.*TWO|TWO FAMILY|OWNER/);
  });
  it("a file that's down or answers nonsense is an error, never a missing house; a size of 0 is unknown", async () => {
    await expect(findTypedHouse(ny, "12 Test St, NY 11499", "11499", answers(() => ({}), 503))).rejects.toThrow(/HTTP 503/);
    await expect(findTypedHouse(pa, "12 Test St, PA 15299", "15299", answers(() => ({ error: "x" })))).rejects.toThrow(/county service/);
    expect((await findTypedHouse(ny, "12 Test St, NY 11499", "11499", answers(() => [lot("12 TEST STREET", { bldgarea: "0" })])))?.sqft).toBeNull();
  });
  it("nothing but a house number and a ZIP reaches a query", () => {
    for (const r of Object.values(ROLLS)) for (const [n, z] of [["1' OR '1", "11499"], ["12", "1149"], ["", "11499"]]) expect(() => r.url(n, z)).toThrow();
  });
});
