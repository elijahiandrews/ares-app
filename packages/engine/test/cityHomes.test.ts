import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ATLAS_LOADS, advance } from "../src/atlasLoad";
import { MARKETS } from "../src/coverage";
import { AUTO_MARKETS, autoMarketById, autoMarketFor, searchOnlyFor } from "../src/autoValues";
import { CITY_HOMES, cityHomes, csvRows, dcParcel } from "../src/sources/cityHomes";
import { CITY_ZIPS } from "../src/sources/cityZips";
import { coverageLines, zipLevel } from "../src/setup";
import { houseSizes } from "../../../supabase/functions/_shared/autoValues";
import { findTypedHouse } from "../../../supabase/functions/_shared/findHouse";

const at = new Date("2026-12-28T12:00:00Z"), SINCE = "2024-12-01";
const src = (id: string) => ATLAS_LOADS.find((s) => s.id === `${id}-sales`)!;
/** Answers each layer or file by a piece of its address; keeps every question asked. */
function net(answers: Record<string, unknown>) {
  const asked: string[] = [];
  const f = (async (u: string, o?: RequestInit) => {
    const url = decodeURIComponent(String(u)).replace(/\+/g, " ");
    asked.push(`${url} ${decodeURIComponent(String(o?.body ?? "")).replace(/\+/g, " ")}`);
    const k = Object.keys(answers).find((x) => url.includes(x));
    const a = k ? answers[k] : { features: [] };
    return new Response(typeof a === "string" ? a : JSON.stringify(Array.isArray(a) && !k!.includes("datacatalog") ? { features: a.map((attributes) => ({ attributes })) } : a));
  }) as typeof fetch;
  return { f, asked };
}

describe("the places graded together", () => {
  it("each has a market, its own ZIPs and a loader; no ZIP belongs to two", () => {
    const seen = new Set<string>();
    for (const c of CITY_HOMES) {
      expect(autoMarketById(c.id, at)?.size.from, c.id).toBe("records");
      for (const z of CITY_ZIPS[c.id]) { expect(autoMarketFor(z, at)?.id, z).toBe(c.id); expect(seen.has(z), z).toBe(false); seen.add(z); }
      expect(src(c.id), c.id).toMatchObject({ table: "market_sales", pagesPerRun: 6 });
    }
    expect(Object.keys(CITY_ZIPS).sort()).toEqual(CITY_HOMES.map((c) => c.id).sort());
    expect(AUTO_MARKETS.filter((m) => m.size.from === "records")).toHaveLength(CITY_HOMES.length);
  });
  it("the database files its values under the same ZIPs", () => {
    const sql = readFileSync(resolve(__dirname, "../../../supabase/migrations/0078_city_markets.sql"), "utf8");
    for (const [id, zips] of Object.entries(CITY_ZIPS)) expect(sql.match(new RegExp(`p_zip in \\(([^)]*)\\) then '${id}'`))![1].match(/\d{5}/g), id).toEqual(zips);
    for (const id of ["ny-nyc", "pa-allegheny"]) expect(sql.match(new RegExp(`p_zip[^\\n]*then '${id}'`))![0].match(/\d{5}|\d{3}/g), id).toEqual(MARKETS.find((m) => m.id === id)!.zips);
  });
  it("Columbus closes once its sales are older than was tested", () => {
    expect(autoMarketFor("43206", new Date("2027-07-05"))).toBeNull();
    expect(src("oh-franklin").months).toBeGreaterThanOrEqual(36); // two years before its last day, not before today
  });
  it("never asks for a name", async () => {
    for (const c of CITY_HOMES) {
      const { f, asked } = net({ "datacatalog": [], "wprdc": { result: { records: [] } }, "package_show": { result: { resources: [{ name: "2026", url: "https://x/file.csv" }] } }, "file.csv": "PropType,Units,taxkey\nResidential,1,5\n" });
      await c.page(0, SINCE, f); await c.houses({ ids: ["0000000000"] }, f); await c.houses({ number: "12", zip: "00000" }, f);
      expect(asked.join(" "), c.id).not.toMatch(/owner|grantee|grantor|seller|buyer/i);
    }
  });
  it("nothing but digits reaches a query from what someone typed", async () => {
    for (const c of CITY_HOMES) { const { f, asked } = net({}); expect(await c.houses({ number: "1' OR '1'='1", zip: "00000" }, f)).toEqual([]); expect(await c.houses({ number: "1", zip: "0' --" }, f)).toEqual([]); expect(asked).toEqual([]); }
  });
});

describe("reading a page of sales", () => {
  it("Denver: a warranty deed on one house is a market price; a quitclaim or a deed on two houses isn't", async () => {
    const r = (o: object) => ({ OBJECTID: 7, SCHEDNUM: "0000000000001", SITUS_ADDRESS_LINE1: "1 N TEST ST", SITUS_ZIP: "80205-0000", RES_ABOVE_GRADE_AREA: 1200, RES_ORIG_YEAR_BUILT: 1920, SALE_YEAR: 2026, SALE_MONTHDAY: 305, SALE_PRICE: 500000, ASAL_INSTR: "WD: WARRANTY", RECEPTION_NUM: "A", ...o });
    const { f } = net({ "/245/query": [r({}), r({ RECEPTION_NUM: "B", ASAL_INSTR: "QC: QUIT CLAIM" }), r({ RECEPTION_NUM: "C", SCHEDNUM: "2" }), r({ RECEPTION_NUM: "C", SCHEDNUM: "3" }), r({ RECEPTION_NUM: "D", SALE_YEAR: 2024, SALE_MONTHDAY: 101, OBJECTID: 9 })] });
    const p = await cityHomes("co-denver")!.page(0, SINCE, f);
    expect(p).toMatchObject({ returned: 5, next: 9 });
    expect(p.sales.map((s) => [s.saleDate, s.zip, s.sqft, s.armsLength])).toEqual([["2026-03-05", "80205", 1200, true], ["2026-03-05", "80205", 1200, false], ["2026-03-05", "80205", 1200, false], ["2026-03-05", "80205", 1200, false]]);
    // the two houses on deed C land on one row
    expect(new Set(src("co-denver").read(p, "2026-12-28").rows.map((x) => x.sale_key)).size).toBe(3);
  });
  it("DC: only the tax office's qualified sales are market prices, under the parcel number our tables keep", async () => {
    const { f, asked } = net({ "/57/query": [{ OBJECTID: 3, SSL: "0001    0002", SALE_DATE: Date.UTC(2026, 1, 3), SALE_PRICE: 700000, QUALIFIED: "Q" }, { OBJECTID: 4, SSL: "0001    0002", SALE_DATE: Date.UTC(2026, 5, 3), SALE_PRICE: 90000, QUALIFIED: "U" }], "/40/query": [{ SSL: "0001    0002", PREMISEADD: "1 TEST ST NW WASHINGTON DC 20011" }], "/25/query": [{ SSL: "0001    0002", GBA: 1500, AYB: 1925, BLDG_NUM: 1 }] });
    const p = await cityHomes("dc-washington")!.page(0, SINCE, f);
    expect(p.sales).toMatchObject([{ parcelId: "0001 0002", address: "1 TEST ST NW", zip: "20011", sqft: 1500, armsLength: true }, { armsLength: false }]);
    expect(asked.some((x) => x.includes("'0001    0002'"))).toBe(true);
    for (const id of ["0001    0002", "0001E   0002", "PAR 00010002"]) expect(dcParcel(id.replace(/ +/g, " "))).toBe(id);
  });
  it("DC: an empty size file is the city not answering, so a reload never saves blanks over good sizes", async () => {
    const lots = { "/57/query": [{ OBJECTID: 3, SSL: "0001    0002", SALE_DATE: Date.UTC(2026, 1, 3), SALE_PRICE: 700000, QUALIFIED: "Q" }], "/40/query": [{ SSL: "0001    0002", PREMISEADD: "1 TEST ST NW WASHINGTON DC 20011" }] };
    await expect(cityHomes("dc-washington")!.page(0, SINCE, net({ ...lots, "/25/query": [] }).f)).rejects.toThrow("size file is empty");
    // one house with no size, in a file that has others, is still just that
    const f = net({ ...lots, "/25/query": [] }).f;
    const some = (async (u: string, o?: RequestInit) => (String(u).includes("/25/") && String(o?.body).includes("GBA%3E0") ? new Response(JSON.stringify({ features: [{ attributes: { SSL: "x" } }] })) : f(u, o))) as typeof fetch;
    expect((await cityHomes("dc-washington")!.houses({ number: "1", zip: "20011" }, some))[0]).toMatchObject({ address: "1 TEST ST NW", sqft: null });
  });
  it("DC: while the city's file is empty, a house among our loaded sales keeps its saved size; any other says try again", async () => {
    const city = net({ "/40/query": [{ SSL: "0001    0002", PREMISEADD: "1 TEST ST NW WASHINGTON DC 20011" }], "/25/query": [] }).f;
    const row = { market: "dc-washington", address: "1 TEST ST NW", zip: "20011", sale_date: "2026-02-03", price: 700000, sqft: 1500, lat: null, lng: null, arms_length: true, buyer_business: false, seller_business: false, parcel_id: "0001 0002", facts: { yearBuilt: 1925 } };
    vi.stubGlobal("Deno", { env: { get: (k: string) => (k === "SUPABASE_URL" ? "http://db" : "k") } });
    vi.stubGlobal("fetch", async () => new Response(JSON.stringify([row])));
    const dc = autoMarketById("dc-washington", at)!;
    expect(await findTypedHouse(dc, "1 Test St NW, Washington, DC 20011", "20011", city)).toMatchObject({ parcelId: "0001 0002", sqft: 1500 });
    vi.stubGlobal("fetch", async () => new Response("[]"));
    await expect(findTypedHouse(dc, "1 Test St NW, Washington, DC 20011", "20011", city)).rejects.toThrow("size file is empty");
    vi.unstubAllGlobals();
  });
  it("Milwaukee: a file a year, oldest first, under the state's parcel number", async () => {
    const { f } = net({ "package_show": { result: { resources: [{ name: "2026", url: "https://x/b.csv" }, { name: "2024", url: "https://x/a.csv" }, { name: "2025 ", url: "https://x/c.csv" }, { name: "2002-2018 Master File", url: "https://x/m.csv" }] } }, "/a.csv": 'PropType,Units,taxkey,Address,FinishedSqft,Year_Built,Sale_date,Sale_price\nResidential,1,10000000,"1 N TEST ST, REAR",1100,1950,12/5/2024,"200,000"\nResidential,2,10000000,x,1100,1950,12/5/2024,1\nResidential,1,10000000,x,1100,1950,1/5/2024,150000\n', "/2/query": [{ TAXKEY: "0010000000", HOUSE_NR_LO: 1, SDIR: "N", STREET: "TEST", STTYPE: "ST", GEO_ZIP_CODE: "53218", BLDG_AREA: 1300 }] });
    const p = await cityHomes("wi-milwaukee")!.page(0, SINCE, f);
    expect(p).toMatchObject({ returned: 2, next: 2025 });
    expect(p.sales).toEqual([expect.objectContaining({ parcelId: "0790010000000", address: "1 N TEST ST, REAR", sqft: 1100, price: 200000, saleDate: "2024-12-05", armsLength: true })]);
    expect(csvRows('a,b,c\n1,"x ""y"", z",\n')).toEqual([{ a: "1", b: 'x "y", z', c: "" }]);
  });
  it("Columbus: every row is the Auditor's valid sale; a parcel that isn't a house is left out", async () => {
    const { f } = net({ "ValidSalePoints": [{ OBJECTID: 1, PARCELID: "010-000001", SALE_DATE: Date.UTC(2025, 11, 31), SALE_PRICE: 250000 }, { OBJECTID: 2, PARCELID: "010-000002", SALE_DATE: Date.UTC(2025, 1, 1), SALE_PRICE: 250000 }], "Parcel_Features": [{ PARCELID: "010-000001", SITEADDRESS: "1 TEST AVE", ZIPCD: "43206", RESFLRAREA_AG: 1400, RESYRBLT: 1910 }] });
    expect((await cityHomes("oh-franklin")!.page(0, "2023-11-01", f)).sales).toEqual([expect.objectContaining({ parcelId: "010-000001", saleDate: "2025-12-31", sqft: 1400, armsLength: true })]);
  });
  it("Chicago's suburbs: a file that doesn't answer is a failed page, not houses without sizes", async () => {
    const f = (async (u: string) => (String(u).includes("wvhk-k5uv") ? new Response(JSON.stringify([{ pin: "1", sale_date: "2026-01-02", sale_price: "300000", class: "203" }])) : new Response("", { status: 500 }))) as typeof fetch;
    await expect(cityHomes("cook-suburbs")!.page(0, SINCE, f)).rejects.toThrow("county service failed");
  });
  it("an empty page ends the pass, and progress moves by the source's own place", () => {
    const s = src("co-denver");
    expect(advance(undefined, s, 5, 5, undefined, at, 900)).toMatchObject({ offset: 900 });
    expect(advance(undefined, s, 0, 0, undefined, at, undefined).finished).toBeTruthy();
  });
});

describe("one house's record", () => {
  afterEach(() => vi.unstubAllGlobals());
  it("a typed address finds its house, and the agents get the same size under the lead's own number", async () => {
    const m = autoMarketById("wi-milwaukee")!;
    const { f } = net({ "/2/query": [{ TAXKEY: "0010000000", HOUSE_NR_LO: 12, SDIR: "N", STREET: "TEST", STTYPE: "ST", GEO_ZIP_CODE: "53218", BLDG_AREA: 1300, YR_BUILT: 1950 }, { TAXKEY: "0010000001", HOUSE_NR_LO: 12, SDIR: "S", STREET: "TEST", STTYPE: "ST", GEO_ZIP_CODE: "53218", BLDG_AREA: 900, YR_BUILT: 1950 }] });
    expect(await findTypedHouse(m, "12 N Test St, Milwaukee, WI 53218", "53218", f)).toMatchObject({ parcelId: "0790010000000", sqft: 1300 });
    expect(await findTypedHouse(m, "12 Oak St, Milwaukee, WI 53218", "53218", f)).toBeNull();
    const z = await houseSizes(m, ["0790010000000", "0790099999999"], f);
    expect([...z.entries()]).toEqual([["0790010000000", expect.objectContaining({ sqft: 1300, yearBuilt: 1950 })]]);
  });
  it("where no owner leads are loaded, setup says you pick a house, and Manhattan isn't valued", () => {
    for (const z of ["11432", "15213"]) { expect(zipLevel(z)).toBe("check"); expect(coverageLines([z])).toEqual([expect.stringMatching(/aren't loaded here yet. You pick a house/)]); expect(searchOnlyFor(z)).not.toBeNull(); }
    expect(zipLevel("43206")).toBe("auto");
    for (const z of ["10003", "10027", "10128"]) expect(searchOnlyFor(z)).toBeNull();
  });
  it("a size no house has is no size", async () => {
    const { f } = net({ "Parcel_Features": [{ PARCELID: "1", SITEADDRESS: "1 TEST AVE", ZIPCD: "43206", RESFLRAREA_AG: 12 }] });
    expect((await cityHomes("oh-franklin")!.houses({ ids: ["1"] }, f))[0].sqft).toBeNull();
  });
});
