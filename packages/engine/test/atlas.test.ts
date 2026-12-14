import { describe, expect, it } from "vitest";
import { coverageFor, stateForZip } from "../src/coverage";
import { alleghenyRowsToSales, cuyahogaToSales, featurePoint, franklinToSales, phillyToSales } from "../src/sources/atlasHomes";

describe("coverage", () => {
  it("maps ZIPs to states", () => {
    expect(stateForZip("48224")).toBe("MI");
    expect(stateForZip("19103")).toBe("PA");
    expect(stateForZip("75201")).toBe("TX");
    expect(stateForZip("43215")).toBe("OH");
  });
  it("values Detroit live, grades the mapped markets, explains the rest", () => {
    expect(coverageFor("48224")).toMatchObject({ tier: "A", valuesHouses: true });
    expect(coverageFor("19103")).toMatchObject({ tier: "A", valuesHouses: false, market: { id: "philadelphia" } });
    expect(coverageFor("44113").market?.id).toBe("cuyahoga");
    expect(coverageFor("43215").market?.id).toBe("franklin");
    expect(coverageFor("15213").market?.id).toBe("allegheny");
    expect(coverageFor("60614").market?.id).toBe("cook");
    expect(coverageFor("49503")).toMatchObject({ tier: "B", valuesHouses: false });
    expect(coverageFor("49503").why).toMatch(/no sale prices outside Detroit/);
    expect(coverageFor("75201").why).toMatch(/doesn't make sale prices public/);
    expect(coverageFor("80202")).toMatchObject({ tier: "C" });
  });
});

describe("Philadelphia", () => {
  const row = { document_id: "1", opa_account_num: "662492500", document_date: "2025-03-01T00:00:00Z", total_consideration: 210000, fair_market_value: 200000, property_count: 1, zip_code: "19154-1234", total_livable_area: 1200, year_built: "1972", number_of_bedrooms: 3, number_of_bathrooms: 1, lat: 40.09, lng: -74.98, grantees: "A", grantors: "B" };
  it("keeps market deeds and drops nominal, bundled and duplicate ones", () => {
    const s = phillyToSales([row, row, { ...row, document_id: "2", total_consideration: 1 }, { ...row, document_id: "3", total_consideration: 50000 }, { ...row, document_id: "4", property_count: 3 }]);
    expect(s).toHaveLength(4);
    expect(s[0]).toMatchObject({ zip: "19154", price: 210000, sqft: 1200, armsLength: true, saleDate: "2025-03-01", parcelId: "662492500" });
    expect(s[0].facts?.yearBuilt).toBe(1972);
    expect(s.slice(1).every((x) => !x.armsLength)).toBe(true);
  });
});

describe("Cuyahoga", () => {
  const f = (o: any) => ({ attributes: { PARCEL_ID: "1", SALE_AMOUNT: 150000, SALE_DATE: Date.UTC(2025, 0, 5), DEED_TYPE: "WD", TAX_LUC: 5100, TOTAL_RES_LIV_AREA: 1400, MIN_AGE: 75, PCL_ADDR_FULL: "1 MAIN ST CLEVELAND OH 44113", ...o }, geometry: { rings: [[[-81.7, 41.4], [-81.6, 41.4], [-81.6, 41.5], [-81.7, 41.5], [-81.7, 41.4]]] } });
  it("keeps one-family warranty deeds with a point and ZIP", () => {
    const [s] = cuyahogaToSales([f({})]);
    expect(s).toMatchObject({ zip: "44113", armsLength: true, sqft: 1400 });
    expect(s.lat).toBeCloseTo(41.45);
    expect(s.facts?.yearBuilt).toBe(1950);
  });
  it("drops non-houses, quit claims and multi-parcel sales", () => {
    expect(cuyahogaToSales([f({ TAX_LUC: 4010, TAX_LUC_DESCRIPTION: "APARTMENTS" })])).toHaveLength(0);
    expect(cuyahogaToSales([f({ DEED_TYPE: "QC" })])[0].armsLength).toBe(false);
    expect(cuyahogaToSales([f({}), f({ PARCEL_ID: "2" })]).every((x) => !x.armsLength)).toBe(true);
  });
  it("finds a point from a centroid, a point or a ring", () => {
    expect(featurePoint({ attributes: {}, centroid: { x: 1, y: 2 } })).toEqual({ lat: 2, lng: 1 });
    expect(featurePoint({ attributes: {}, geometry: { x: 3, y: 4 } })).toEqual({ lat: 4, lng: 3 });
    expect(featurePoint({ attributes: {} })).toEqual({ lat: null, lng: null });
  });
});

describe("Franklin", () => {
  it("uses the auditor's valid-sale flag on one parcel", () => {
    const f = (o: any) => ({ attributes: { PARCELID: "010-1", ZIPCD: "43215", SALEDATE: Date.UTC(2024, 5, 1), SalePrice: 250000, ValidSale: "Y", ParcelCount: 1, RESFLRAREA: 1500, BATHS: 1, HBATHS: 1, ACRES: 0.1, ...o }, geometry: { x: -83, y: 40 } });
    const [a, b, c] = franklinToSales([f({}), f({ ValidSale: "N" }), f({ ParcelCount: 2 })]);
    expect(a).toMatchObject({ armsLength: true, zip: "43215", lat: 40, sqft: 1500 });
    expect(a.facts).toMatchObject({ baths: 1.5, lotSqft: 4356 });
    expect(b.armsLength || c.armsLength).toBe(false);
  });
});

describe("Allegheny", () => {
  it("keeps valid single-family sales since the date, with no names", () => {
    const r = (o: any) => ({ PARID: "0001", SALEDATE: "2024-04-02", PRICE: "180000", SALECODE: "0", PROPERTYZIP: "15213", USEDESC: "SINGLE FAMILY", FINISHEDLIVINGAREA: "1600", YEARBLT: "1920", lat: 40.44, lng: -79.95, ...o });
    const s = alleghenyRowsToSales([r({}), r({ PARID: "0002", SALECODE: "3" }), r({ PARID: "0003", SALEDATE: "2019-01-01" }), r({ PARID: "0004", USEDESC: "TWO FAMILY" })], "2023-01-01");
    expect(s).toHaveLength(2);
    expect(s[0]).toMatchObject({ armsLength: true, zip: "15213", buyer: "", seller: "", lat: 40.44 });
    expect(s[1].armsLength).toBe(false);
  });
});
