import { afterEach, describe, expect, it, vi } from "vitest";
import { AUTO_MARKETS, autoMarketFor, DETROIT_GRADE, HOUSE_NOTES, noValueWhy, NOT_HERE, valuesOnTheirOwn } from "../src/autoValues";
import { boxFromProfile } from "../src/agents";
import { ARC_COUNTIES, arcCountyParcel } from "../src/sources/arcCounties";
import { coverageLines, searchAddress } from "../src/setup";
import { valueHouses } from "../../../supabase/functions/_shared/autoValues";

describe("where the agents value houses", () => {
  it("every place listed did no worse than Detroit on real flips", () => {
    for (const m of AUTO_MARKETS) {
      expect(m.grade.flips, m.id).toBeGreaterThanOrEqual(90);
      expect(m.grade.medianError, m.id).toBeLessThanOrEqual(DETROIT_GRADE.medianError);
      expect(m.grade.lowOver15, m.id).toBeLessThanOrEqual(DETROIT_GRADE.lowOver15);
    }
  });
  it("a ZIP goes to its own market, never a neighbour's", () => {
    expect(autoMarketFor("33610")?.id).toBe("fl-statewide");
    expect(autoMarketFor("60629")?.id).toBe("cook");
    expect(autoMarketFor("60126")).toBeNull(); // Elmhurst is DuPage County's
    expect(autoMarketFor("60453")?.id).toBe("cook-suburbs");
    expect(autoMarketFor("43206", new Date("2026-12-28"))?.id).toBe("oh-franklin");
    expect(autoMarketFor("48202")).toBeNull();
    expect(autoMarketFor("")).toBeNull();
    expect(valuesOnTheirOwn("48202")).toBe(true);
  });
  it("says the real reason elsewhere", () => {
    expect(noValueWhy("77002")).toMatch(/TX doesn't make sale prices public/);
    expect(noValueWhy("30303")).toMatch(/GA's free records/);
    for (const z of ["77002", "30303", null]) expect(noValueWhy(z).startsWith(NOT_HERE)).toBe(true);
  });
  it("setup tells New Jersey what it gets, and an address outside Detroit keeps its ZIP", () => {
    expect(coverageLines(["08753"])).toEqual([expect.stringMatching(/sold in the last two years/)]);
    expect(searchAddress("1 MAIN ST", "33610")).toBe("1 MAIN ST, 33610");
  });
  it("the loader keeps a house's size, and 0 when the county shows none", () => {
    const c = ARC_COUNTIES.find((x) => x.id === "fl-statewide")!;
    const row = { STATE_PAR_: "C1", PHY_ADDR1: "1 TEST ST", PHY_ZIPCD: 33999, OWN_NAME: "A B", OWN_STATE: "NY", TOT_LVG_AR: 1200, ACT_YR_BLT: 1960 };
    expect(arcCountyParcel(c, row)?.livingSqft).toBe(1200);
    expect(arcCountyParcel(c, { ...row, TOT_LVG_AR: null })?.livingSqft).toBe(0);
  });
});

describe("valuing a ZIP's waiting houses", () => {
  afterEach(() => vi.unstubAllGlobals());
  const sale = (i: number, price: number, extra = {}) => ({
    market: "x", sale_key: `s${i}`, parcel_id: `sold${i}`, address: `${i} TEST ST`, street: `${i} TEST`, zip: "33999", sale_date: `2026-0${1 + (i % 6)}-01`, price, sqft: 1000,
    lat: null, lng: null, arms_length: true, buyer_business: true, seller_business: false, facts: { style: "SINGLE FAMILY" }, ...extra,
  });
  const db = (tables: Record<string, (q: URLSearchParams) => unknown[]>) => {
    const asked: string[] = [];
    vi.stubGlobal("fetch", async (u: string) => {
      const url = new URL(String(u), "http://db");
      asked.push(url.pathname + url.search);
      const t = url.pathname.split("/").pop()!;
      return new Response(JSON.stringify(tables[t]?.(url.searchParams) ?? []));
    });
    vi.stubGlobal("Deno", { env: { get: (k: string) => (k === "SUPABASE_URL" ? "http://db" : "k") } });
    return asked;
  };
  const fl = autoMarketFor("33610")!;
  const now = new Date("2026-12-26T00:00:00Z");
  const h = (id: string) => ({ parcel_id: id, address: `${id} TEST ST`, zip: "33999" });
  const twenty = Array.from({ length: 20 }, (_, i) => sale(i, 200_000 + (i % 5) * 4_000));

  it("reads the ZIP's sales once for every house, and leaves a house whose size isn't loaded in line", async () => {
    const asked = db({
      market_parcels: () => [{ parcel_id: "A", year_built: 1960, sqft: 1000 }, { parcel_id: "B", year_built: 1960, sqft: 1100 }, { parcel_id: "none", year_built: 1960, sqft: 0 }, { parcel_id: "old", year_built: 1960, sqft: null }],
      // a condo sale at five times the price must not count
      market_sales: (q) => (q.get("parcel_id") ? [] : [...twenty, ...twenty.map((s) => ({ ...s, sale_key: `c${s.sale_key}`, price: s.price * 5, facts: { style: "CONDOMINIUM" } }))]),
    });
    const r = await valueHouses(fl, [h("A"), h("B"), h("none"), h("old")], boxFromProfile({}), [], Infinity, fetch, now);
    const a = r.get("A") as { a: { valuation: { lowArv: number; highArv: number }; buyers: unknown[]; subject: { zip: string } } };
    expect(a.a.valuation.highArv).toBeGreaterThan(195_000);
    expect(a.a.valuation.highArv).toBeLessThan(220_000);
    expect(a.a.valuation.lowArv).toBeLessThanOrEqual(a.a.valuation.highArv * 0.86);
    expect(a.a.buyers).toEqual([]); // never "BUSINESS LLC"
    expect(r.get("none")).toEqual({ note: HOUSE_NOTES.noSize });
    expect(r.has("old")).toBe(false);
    expect(asked.filter((x) => x.includes("zip=eq.33999"))).toHaveLength(1);
  });
  it("no sales and sales that disagree get a note, not a number", async () => {
    const parcels = () => [{ parcel_id: "A", year_built: 1960, sqft: 1000 }];
    db({ market_parcels: parcels, market_sales: () => [] });
    expect((await valueHouses(fl, [h("A")], boxFromProfile({}), [], Infinity, fetch, now)).get("A")).toEqual({ note: HOUSE_NOTES.noSales });
    db({ market_parcels: parcels, market_sales: (q) => (q.get("parcel_id") ? [] : [sale(1, 200_000), sale(2, 210_000)]) });
    expect((await valueHouses(fl, [h("A")], boxFromProfile({}), [], Infinity, fetch, now)).get("A")).toEqual({ note: HOUSE_NOTES.thin });
  });
  it("New Jersey compares by town, and the house's own sale gives its size but isn't its own comp", async () => {
    const nj = autoMarketFor("08753")!;
    const own = sale(99, 900_000, { parcel_id: "1508_1_2", zip: "" });
    const asked = db({ market_sales: (q) => (q.get("parcel_id")?.startsWith("in.") ? [own] : [own, ...twenty.map((s) => ({ ...s, zip: "", parcel_id: `1508_9_${s.sale_key}` }))]) });
    const r = (await valueHouses(nj, [{ parcel_id: "1508_1_2", address: "1 TEST CT", zip: "08753" }], boxFromProfile({}), [], Infinity, fetch, now)).get("1508_1_2") as { a: { valuation: { highArv: number }; subject: { zip: string } } };
    expect(r.a.valuation.highArv).toBeLessThan(230_000);
    expect(r.a.subject.zip).toBe("08753");
    expect(asked.some((x) => x.includes("parcel_id=like.1508_*"))).toBe(true);
  });
});
