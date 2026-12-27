import { describe, expect, it } from "vitest";
import { ATLAS_LOADS, advance } from "../src/atlasLoad";
import { LIVE_MARKETS } from "../src/markets";
import { NYC_PAGE, NYC_ROLLING, NYC_YEARLY, nycHomeSales, nycPageUrl, nycWhole, type NycRow } from "../src/sources/newYorkCity";

const today = new Date("2026-12-27T12:00:00Z");
const yearly = ATLAS_LOADS.find((s) => s.id === "ny-nyc-yearly-sales")!;
const rolling = ATLAS_LOADS.find((s) => s.id === "ny-nyc-rolling-sales")!;

/** A made-up row, typed as the API sends it (numbers as text). */
const row = (o: NycRow = {}): NycRow => ({
  borough: "4", block: "123", lot: "45", address: "1 TEST STREET", zip_code: "11111", building_class_category: "01 ONE FAMILY DWELLINGS",
  gross_square_feet: "1500", year_built: "1950", sale_price: "650000", sale_date: "2026-05-01T00:00:00.000", ...o,
});
const read = (...rows: NycRow[]) => nycHomeSales(rows, "2024-12-01", today);

describe("New York City home sales", () => {
  it("reads a house", () => {
    expect(read(row({ gross_square_feet: "1,500", latitude: "40.7", longitude: "-73.9" }))).toEqual([{
      deedKey: "deed:4-123|2026-05-01|650000", address: "1 TEST STREET", zip: "11111", saleDate: "2026-05-01", price: 650000, sqft: 1500,
      buyer: "", seller: "", condition: "unknown", armsLength: true, parcelId: "4001230045", facts: { yearBuilt: 1950, style: "ONE FAMILY DWELLINGS" }, lat: 40.7, lng: -73.9,
    }]);
  });

  it("keeps homes at every price from $10,000, and leaves out nominal, old, future, undated and other property", () => {
    for (const c of ["02 TWO FAMILY DWELLINGS", "03 THREE FAMILY DWELLINGS", "04 TAX CLASS 1 CONDOS", "09 COOPS - WALKUP APARTMENTS", "10 COOPS - ELEVATOR APARTMENTS", "12 CONDOS - WALKUP APARTMENTS", "13 CONDOS - ELEVATOR APARTMENTS", "15 CONDOS - 2-10 UNIT RESIDENTIAL", "17 CONDO COOPS"]) expect(read(row({ building_class_category: c })), c).toHaveLength(1);
    for (const c of ["05 TAX CLASS 1 VACANT LAND", "07 RENTALS - WALKUP APARTMENTS", "22 STORE BUILDINGS", "44 CONDO PARKING", "47 CONDO NON-BUSINESS STORAGE", undefined]) expect(read(row({ building_class_category: c })), String(c)).toEqual([]);
    expect(read(row({ sale_price: "10000" }))).toHaveLength(1);
    expect(read(row({ sale_price: "45000000" }))[0].price).toBe(45000000);
    for (const p of ["0", "10", "9999", "", undefined, "-"]) expect(read(row({ sale_price: p })), String(p)).toEqual([]);
    for (const d of ["2024-11-30", "2026-12-28", "2026-02-31", "", undefined]) expect(read(row({ sale_date: d })), String(d)).toEqual([]);
    expect(read(row({ address: " " }), row({ block: "", sale_price: "1000" }))).toEqual([]);
  });

  it("blanks what can't be right, and gives apartments no size", () => {
    for (const s of ["0", "12", "43504", "-", undefined]) expect(read(row({ gross_square_feet: s }))[0].sqft, String(s)).toBeNull();
    for (const y of ["0", "35", "2091", undefined]) expect(read(row({ year_built: y }))[0].facts?.yearBuilt, String(y)).toBeNull();
    for (const z of ["0", "", undefined]) expect(read(row({ zip_code: z }))[0].zip, String(z)).toBe("");
    expect(read(row({ building_class_category: "13 CONDOS - ELEVATOR APARTMENTS", gross_square_feet: "1500" }))[0].sqft).toBeNull();
    expect(read(row({ latitude: "0", longitude: "0" }))[0]).toMatchObject({ lat: null, lng: null });
  });

  it("counts one deed over several properties once, never as a market price", () => {
    const parking = row({ lot: "1201", building_class_category: "44 CONDO PARKING", address: "1 TEST STREET, P1" });
    const flat = row({ lot: "1202", building_class_category: "13 CONDOS - ELEVATOR APARTMENTS", address: "1 TEST STREET, 2A" });
    const withParking = read(parking, flat);
    expect(withParking).toHaveLength(1);
    expect(withParking[0]).toMatchObject({ address: "1 TEST STREET, 2A", armsLength: false, parcelId: "4001231202" });
    expect(read(row(), row({ lot: "46" }))).toMatchObject([{ armsLength: false, sqft: null }]);
    // apartments of one co-op building share its lot
    expect(read(row({ address: "1 TEST STREET, 1A", building_class_category: "10 COOPS - ELEVATOR APARTMENTS" }), row({ address: "1 TEST STREET, 1B", building_class_category: "10 COOPS - ELEVATOR APARTMENTS" }))).toHaveLength(1);
  });

  it("joins different blocks only at an odd price or $10 million and up", () => {
    const pair = (sale_price: string, o: NycRow = {}) => read(row({ sale_price }), row({ sale_price, block: "999", ...o }));
    expect(pair("650000").map((s) => s.armsLength)).toEqual([true, true]);
    expect(pair("650500")).toMatchObject([{ armsLength: false, deedKey: "deed:4|2026-05-01|650500" }]);
    expect(pair("9999000")).toHaveLength(2);
    expect(pair("10000000")).toHaveLength(1);
    expect(pair("650500", { borough: "3" })).toHaveLength(2);
    expect(pair("650500", { sale_date: "2026-05-02T00:00:00.000" })).toHaveLength(2);
  });

  it("counts a home written up twice on one day once, at the higher price, never as a market price", () => {
    for (const rows of [["600000", "650000"], ["650000", "600000"]]) {
      expect(read(...rows.map((sale_price) => row({ sale_price })))).toMatchObject([{ price: 650000, armsLength: false, sqft: 1500 }]);
    }
    expect(read(row(), row({ sale_price: "600000", address: "1 TEST STREET, 2A" }))).toHaveLength(2); // another apartment
    expect(read(row(), row({ sale_price: "700000", sale_date: "2026-06-01" }))).toHaveLength(2); // could be a resale
    const three = read(row({ sale_price: "600000" }), row({ sale_price: "650000" }), row({ sale_price: "700000" }));
    expect(three).toMatchObject([{ price: 700000, armsLength: false }]);
  });

  it("leaves a deed cut by the end of a full page for the next page", () => {
    const full = Array.from({ length: NYC_PAGE }, (_, i) => row({ block: String(i + 1), sale_date: i >= NYC_PAGE - 3 ? "2026-05-02" : "2026-05-01", sale_price: String(20000 + i * 1000) }));
    expect(nycWhole(full)).toHaveLength(NYC_PAGE - 3);
    expect(nycWhole(full.slice(1))).toHaveLength(NYC_PAGE - 1);
    expect(nycWhole(full.map(() => row()))).toHaveLength(NYC_PAGE); // never stuck on one page
    const out = yearly.read(full, "2026-12-27");
    expect(out).toMatchObject({ returned: NYC_PAGE - 3, exceeded: true });
    expect(yearly.next(5000, out.returned, out.exceeded)).toBe(5000 + NYC_PAGE - 3);
    expect(yearly.next(5000, 12, false)).toBeNull();
    expect(yearly.next(5000, 0, false)).toBeNull();
    expect(advance(undefined, yearly, out.returned, out.rows.length, out.exceeded).offset).toBe(NYC_PAGE - 3);
  });

  it("asks both files for the same rows in the same order; only the yearly one has a location", () => {
    for (const [res, src] of [[NYC_YEARLY, yearly], [NYC_ROLLING, rolling]] as const) {
      const u = src.pageUrl(5000, "2024-12-01");
      expect(u).toBe(nycPageUrl(res, "2024-12-01", 5000));
      const q = new URL(u).searchParams;
      expect(u.startsWith(`${res}?`)).toBe(true);
      expect(q.get("$where")).toBe("sale_date >= '2024-12-01T00:00:00' AND sale_price >= 10000");
      expect(q.get("$order")).toBe("borough,sale_date,sale_price,block,lot,address,:id");
      expect([q.get("$limit"), q.get("$offset")]).toEqual([String(NYC_PAGE), "5000"]);
      expect(q.get("$select")!.includes("latitude")).toBe(res === NYC_YEARLY);
    }
  });

  it("puts a sale in both files on one row, and the rolling file never clears a location", () => {
    const a = yearly.read([row({ latitude: "40.7", longitude: "-73.9" })], "2026-12-27").rows[0];
    const b = rolling.read([row()], "2026-12-27").rows[0];
    expect(a).toMatchObject({ market: "ny-nyc", sale_key: "deed:4-123|2026-05-01|650000", parcel_id: "4001230045", lat: 40.7, lng: -73.9, arms_length: true, buyer_business: false });
    expect(b.sale_key).toBe(a.sale_key);
    expect("lat" in b || "lng" in b).toBe(false);
    expect(rolling.read([row({ zip_code: "07001" })], "2026-12-27").rows).toEqual([]);
    expect(rolling.read({}, "2026-12-27")).toMatchObject({ returned: 0, rows: [] });
  });

  it("reads one page a run, the yearly file before the rolling one", () => {
    expect([yearly.onePagePerRun, rolling.onePagePerRun]).toEqual([true, true]);
    expect(ATLAS_LOADS.indexOf(yearly)).toBeLessThan(ATLAS_LOADS.indexOf(rolling));
  });

  it("isn't a live market", () => {
    expect(Object.keys(LIVE_MARKETS).join() + JSON.stringify(LIVE_MARKETS)).not.toContain("ny-nyc");
  });
});
