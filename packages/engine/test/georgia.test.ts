import { describe, expect, it } from "vitest";
import { coverageFor } from "../src/coverage";
import { augustaSalesUrl, augustaToSales, dekalbPageUrl, dekalbParcel, dekalbParcels, nextOffset } from "../src/sources/georgia";

// Synthetic fixtures: no real names, addresses or parcel ids.
const dk = (o: Record<string, any> = {}) => ({
  attributes: {
    PARCELID: "15 000 00 001", SITEADDRESS: "100 SAMPLE ST", ZIP: "30032-1111", CLASSCD: "R3", CLASSDSCRP: "RESIDENTIAL",
    USEDSCRP: "SINGLE FAMILY", OWNERNME1: "SAMPLE HOLDINGS LLC", OWNERNME2: "", PSTLADDRESS: "1 TEST WAY STE 2",
    PSTLCITY: "TESTVILLE", PSTLSTATE: "fl", PSTLZIP5: "33101", RESFLRAREA: 1320, RESYRBLT: 1958, LNDVALUE: 30000,
    CNTASSDVAL: 56000, TOTAPR1: 140000, ACREAGE: 0.2, ZONING: "R-75", ...o,
  },
  centroid: { x: -84.25, y: 33.74 },
});

describe("Georgia: DeKalb parcels", () => {
  it("maps owner, mailing, size and the county appraisal", () => {
    const p = dekalbParcel(dk())!;
    expect(p).toMatchObject({
      parcelId: "15 000 00 001", zip: "30032", owner: "SAMPLE HOLDINGS LLC", ownerState: "FL", propertyClass: "RESIDENTIAL",
      mailing: "1 TEST WAY STE 2, TESTVILLE, FL, 33101", yearBuilt: 1958, improved: true, market: "ga-dekalb", marketState: "GA",
      lat: 33.74, lng: -84.25, marketValue: 140000,
    });
    expect(p.marketValueSource).toMatch(/DeKalb County appraisal \$140,000/);
  });
  it("reads the class code from CLASSDSCRP (as DeKalb publishes it) and finds a point from the ring", () => {
    const f = { attributes: { ...dk().attributes, CLASSCD: null, CLASSDSCRP: "R3" }, geometry: { rings: [[[-84.3, 33.7], [-84.2, 33.7], [-84.2, 33.8], [-84.3, 33.8], [-84.3, 33.7]]] } };
    const p = dekalbParcel(f)!;
    expect(p.propertyClass).toBe("RESIDENTIAL");
    expect(p.lat).toBeCloseTo(33.75);
    expect(dekalbParcels([{ attributes: { ...dk().attributes, CLASSCD: null, CLASSDSCRP: "C3" } }])).toHaveLength(0);
    expect(new URL(dekalbPageUrl(0)).searchParams.get("where")).toBe("CLASSDSCRP LIKE 'R%'");
  });
  it("skips rows with no owner, keeps residential only and counts condo footprints once", () => {
    expect(dekalbParcel(dk({ OWNERNME1: "" }))).toBeNull();
    const out = dekalbParcels([dk(), dk(), dk({ PARCELID: "2", CLASSCD: "C5", CLASSDSCRP: "COMMERCIAL" })]);
    expect(out).toHaveLength(1);
    expect(dekalbParcels([dk({ PARCELID: "2", CLASSCD: "C5", CLASSDSCRP: "COMMERCIAL" })], false)).toHaveLength(1);
  });
  it("builds page URLs and pages by rows returned", () => {
    expect(dekalbPageUrl(4000)).toContain("resultOffset=4000");
    expect(nextOffset(0, 1000, true, 1000)).toBe(1000);
    expect(nextOffset(2000, 1000, true, 2000)).toBe(3000); // capped page, not done
    expect(nextOffset(3000, 500, false, 2000)).toBeNull(); // short page, server says no more
    expect(nextOffset(3500, 0)).toBeNull();
  });
});

describe("Georgia: Augusta-Richmond sales", () => {
  const r = (o: Record<string, any> = {}) => ({ PIN: "001-0-001-00-0", SALEDATE: Date.UTC(2026, 2, 3), SALEPRICE: 95000, GRANTEE: "BUYER ONE LLC", GRANTOR: "SELLER A", SALECLASS: "R", REASON: "", DEEDPAGE: "1", ...o });
  it("keeps market sales with buyer and seller", () => {
    const [s] = augustaToSales([r()]);
    expect(s).toMatchObject({ saleDate: "2026-03-03", price: 95000, buyer: "BUYER ONE LLC", armsLength: true, parcelId: "001-0-001-00-0", sqft: null });
  });
  it("drops $0, marks nominal, non-market reasons and bundled deeds, and de-duplicates", () => {
    expect(augustaToSales([r({ SALEPRICE: 0 })])).toHaveLength(0);
    expect(augustaToSales([r({ SALEPRICE: 500 })])[0].armsLength).toBe(false);
    expect(augustaToSales([r({ REASON: "FAMILY SALE" })])[0].armsLength).toBe(false);
    expect(augustaToSales([r({ REASON: "FORECLOSURE" })])[0].armsLength).toBe(false);
    const bundled = augustaToSales([r(), r({ PIN: "001-0-002-00-0" })]);
    expect(bundled).toHaveLength(2);
    expect(bundled.every((x) => !x.armsLength)).toBe(true);
    expect(augustaToSales([r(), r()])).toHaveLength(1);
  });
  it("asks for sales since a date, paged", () => {
    const u = augustaSalesUrl("2025-01-01", 1000);
    expect(new URL(u).searchParams.get("where")).toBe("SALEDATE >= DATE '2025-01-01'");
    expect(u).toContain("resultOffset=1000");
    expect(new URL(augustaSalesUrl(null, 0)).searchParams.get("where")).toBe("1=1");
  });
});

describe("Georgia coverage", () => {
  it("explains why Georgia prices are VERIFY", () => {
    expect(coverageFor("30303")).toMatchObject({ tier: "B", valuesHouses: false });
    expect(coverageFor("30303").why).toMatch(/PT-61/);
  });
});

describe("Georgia fetchers (mocked county servers)", () => {
  const ok = (body: unknown) => Promise.resolve(new Response(JSON.stringify(body), { status: 200 }));
  it("pages DeKalb by rows returned", async () => {
    const { fetchDekalbPage } = await import("../src/sources/georgia");
    const feats = Array.from({ length: 3 }, (_, i) => ({ attributes: { PARCELID: `P${i}`, OWNERNME1: "SAMPLE LLC", CLASSCD: "R3" } }));
    const page = await fetchDekalbPage(0, (() => ok({ features: feats, exceededTransferLimit: true })) as typeof fetch);
    expect(page).toMatchObject({ rows: 3, next: 3 });
    expect(page.parcels).toHaveLength(3);
    const last = await fetchDekalbPage(3, (() => ok({ features: [] })) as typeof fetch);
    expect(last.next).toBeNull();
  });
  it("keeps only Augusta sales on or after the date when paging the whole table", async () => {
    const { fetchAugustaSalesPage } = await import("../src/sources/georgia");
    const rows = [
      { attributes: { PIN: "A", SALEDATE: Date.UTC(2026, 0, 2), SALEPRICE: 90000, GRANTEE: "X LLC" } },
      { attributes: { PIN: "B", SALEDATE: Date.UTC(2019, 0, 2), SALEPRICE: 50000, GRANTEE: "Y LLC" } },
    ];
    let asked = "";
    const page = await fetchAugustaSalesPage("2025-01-01", 0, false, ((u: string) => { asked = u; return ok({ features: rows }); }) as unknown as typeof fetch);
    expect(new URL(asked).searchParams.get("where")).toBe("1=1");
    expect(page.sales.map((s) => s.parcelId)).toEqual(["A"]);
    expect(page.next).toBeNull();
  });
});
