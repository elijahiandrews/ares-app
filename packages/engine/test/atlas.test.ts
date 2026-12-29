import { describe, expect, it } from "vitest";
import { coverageFor, stateForZip } from "../src/coverage";
import { alleghenyRowsToSales, cuyahogaToSales, featurePoint, franklinToSales, phillySaleDate, phillyToSales } from "../src/sources/atlasHomes";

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
    expect(coverageFor("43215").market?.id).toBe("oh-franklin");
    expect(coverageFor("15213").market?.id).toBe("pa-allegheny");
    expect(coverageFor("60614").market?.id).toBe("cook");
    expect(coverageFor("60126").market).toBeNull();
    expect(coverageFor("49503")).toMatchObject({ tier: "B", valuesHouses: false });
    expect(coverageFor("49503").why).toMatch(/no sale prices outside Detroit/);
    expect(coverageFor("75201").why).toMatch(/doesn't make sale prices public/);
    expect(coverageFor("80601")).toMatchObject({ tier: "C" });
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
  it("dates a deed by recording when the signing date is a typo or placeholder", () => {
    expect(phillySaleDate("2026-08-01", "2026-08-20")).toBe("2026-08-01");
    expect(phillySaleDate("1016-08-05", "2026-08-20")).toBe("2026-08-20");
    expect(phillySaleDate("1969-12-31T00:00:00Z", "2025-02-03")).toBe("2025-02-03");
    expect(phillySaleDate("2019-05-01", "2025-02-03")).toBe("2025-02-03");
    expect(phillySaleDate("2026-09-01", "2026-08-20")).toBe("2026-08-20");
    expect(phillySaleDate(null, "2026-08-20")).toBe("2026-08-20");
    expect(phillySaleDate("1969-12-31", null)).toBeNull();
    const [s] = phillyToSales([{ ...row, document_date: "1969-12-31T00:00:00Z", recording_date: "2025-04-02T00:00:00Z", zip_code: "", opa_zip: "191541234" }]);
    expect(s).toMatchObject({ saleDate: "2025-04-02", zip: "19154" });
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

import { cuyahogaStreet } from "../src/sources/atlasHomes";
import { boxAround, fromMarketRows, parcelFromSales, splitAddress, toMarketRows } from "../src/markets";

describe("live markets", () => {
  it("reads Cleveland street addresses", () => {
    expect(cuyahogaStreet({ PCL_ADDR_FULL: "11511 HARBORVIEW DR CLEVELAND, OH 44102", PAR_CITY: "CLEVELAND" })).toBe("11511 HARBORVIEW DR");
    expect(cuyahogaStreet({ PCL_ADDR_FULL: "2 OAK ST CLEVELAND HEIGHTS, OH 44118", PAR_CITY: "CLEVELAND HEIGHTS" })).toBe("2 OAK ST");
    expect(cuyahogaStreet({ PARCEL_ID: "001" })).toBe("001");
  });
  it("splits a typed address", () => {
    expect(splitAddress("123 N Main St, Philadelphia, PA 19103")).toEqual({ street: "123 N MAIN", zip: "19103" });
    expect(splitAddress("123 Main St").zip).toBeNull();
  });
  it("round-trips market rows without names", () => {
    const s = [{ address: "1 A ST", zip: "19103", saleDate: "2025-01-02", price: 200000.4, sqft: 1200, buyer: "ACME LLC", seller: "JANE DOE", armsLength: true, condition: "unknown" as const, lat: 40, lng: -75, parcelId: "9" }];
    const rows = toMarketRows("philadelphia", [...s, ...s]);
    expect(rows).toHaveLength(1);
    expect(JSON.stringify(rows)).not.toMatch(/ACME|JANE/);
    expect(fromMarketRows(rows)[0]).toMatchObject({ price: 200000, buyer: "BUSINESS LLC", seller: "PERSON", parcelId: "9" });
  });
  it("finds a house from its own sale and boxes comps", () => {
    const sales = fromMarketRows(toMarketRows("cuyahoga", [
      { address: "11511 HARBORVIEW DR", zip: "44102", saleDate: "2023-01-01", price: 1e5, sqft: 1000, buyer: "", seller: "", armsLength: true, condition: "unknown", lat: 41.4, lng: -81.7, parcelId: "p1" },
      { address: "11511 HARBORVIEW DR", zip: "44102", saleDate: "2025-01-01", price: 2e5, sqft: 1100, buyer: "", seller: "", armsLength: true, condition: "unknown", lat: 41.4, lng: -81.7, parcelId: "p1" },
    ]));
    expect(parcelFromSales(sales, "11511 Harborview Dr, Cleveland, OH 44102")).toMatchObject({ parcelId: "p1", sqft: 1100 });
    const b = boxAround(41.4, -81.7, 1);
    expect(b.maxLat - b.minLat).toBeCloseTo(2 / 69, 3);
  });
});
