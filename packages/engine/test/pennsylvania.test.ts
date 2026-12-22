import { describe, expect, it } from "vitest";
import {
  alleghenyParcel, alleghenyParcels, montgomeryPageUrl, montgomeryParcel, montgomeryParcels, nextCartoOffset,
  paCityStateZipState, phillyOpaPageUrl, phillyOpaSql, phillyParcel, phillyParcels, readAllPasda, ALLEGHENY_NO_NAME, PA_PAGE,
} from "../src/sources/pennsylvania";
import { ATLAS_LOADS } from "../src/atlasLoad";

// Synthetic fixtures: no real names, addresses or parcel ids.
const ph = (o: Record<string, any> = {}) => ({
  parcel_number: "000000001", location: "100 SAMPLE ST", unit: "", zip_code: "191000000", owner_1: "SAMPLE HOLDINGS LLC", owner_2: "",
  mailing_care_of: "ATTN TEST", mailing_street: "1 TEST WAY", mailing_address_1: "", mailing_address_2: "", mailing_city_state: "OTHERTOWN NJ",
  mailing_zip: "080000000", category_code: "1", category_code_description: "SINGLE FAMILY", building_code_description: "ROW 2 STY MASONRY",
  zoning: "RSA5", total_livable_area: 1100, total_area: 870, year_built: "1920", number_of_bedrooms: 3, number_of_bathrooms: 1,
  exterior_condition: "4", interior_condition: "5", market_value: 150000, taxable_land: 20000, taxable_building: 130000,
  exempt_land: 0, exempt_building: 0, homestead_exemption: 0, sale_date: "2019-06-01T00:00:00Z", sale_price: 60000, lat: 39.98, lng: -75.15, ...o,
});

describe("Pennsylvania: Philadelphia OPA", () => {
  it("maps owner, mailing, size, condition, county value and last sale", () => {
    expect(phillyParcel(ph())).toMatchObject({
      parcelId: "000000001", address: "100 SAMPLE ST", zip: "19100", owner: "SAMPLE HOLDINGS LLC", careOf: "ATTN TEST",
      mailing: "1 TEST WAY, OTHERTOWN NJ 08000", ownerState: "NJ", propertyClass: "RESIDENTIAL", improved: true,
      yearBuilt: 1920, livingSqft: 1100, beds: 3, baths: 1, condition: "interior 5, exterior 4", ownerOccupied: false,
      marketValue: 150000, taxable: true, lastSaleDate: "2019-06-01", lastSalePrice: 60000, lat: 39.98, lng: -75.15,
      market: "pa-philadelphia", marketState: "PA",
    });
  });
  it("homestead means owner-occupied; fully exempt is not taxable; two owners join", () => {
    const p = phillyParcel(ph({ homestead_exemption: 100000, exempt_land: 20000, exempt_building: 130000, owner_2: "SAMPLE TRUST" }))!;
    expect(p.ownerOccupied).toBe(true);
    expect(p.taxable).toBe(false);
    expect(p.owner).toBe("SAMPLE HOLDINGS LLC & SAMPLE TRUST");
  });
  it("drops rows with no owner, keeps residential, one per parcel", () => {
    expect(phillyParcel(ph({ owner_1: "" }))).toBeNull();
    const rows = [ph(), ph(), ph({ parcel_number: "000000002", category_code: "4" })];
    expect(phillyParcels(rows).map((p) => p.parcelId)).toEqual(["000000001"]);
    expect(phillyParcels(rows, false)).toHaveLength(2);
  });
  it("pages by cartodb_id and stops on a short page", () => {
    expect(phillyOpaSql(10, 20)).toMatch(/WHERE category_code = '1' ORDER BY cartodb_id LIMIT 10 OFFSET 20$/);
    expect(phillyOpaPageUrl(0)).toContain("phl.carto.com/api/v2/sql?q=");
    expect(nextCartoOffset(0, PA_PAGE.philly, PA_PAGE.philly)).toBe(PA_PAGE.philly);
    expect(nextCartoOffset(5000, 12, PA_PAGE.philly)).toBeNull();
    expect(nextCartoOffset(5000, 0, PA_PAGE.philly)).toBeNull();
  });
});

const mo = (o: Record<string, any> = {}) => ({
  attributes: {
    PARCEL: "000000000001", TAXPIN: "", OWN1: "SAMPLE PROPERTIES LP", OWN2: "", CAREOF: "", ADDR1: "PO BOX 1", ADDR2: "SAMPLETOWN DE", ADDR3: "",
    ZIP1_ZIP2: "19800-0001", CLASS: "R", LAND_USE: "1101", LOCATION1: "10 TEST RD", LOC_ZIP1_Z: "19400-1111", SFLA: 1600, YEAR_BUILT: 1955,
    CONDITION: "A", BEDROOMS: 3, BATHS: 1, HALF_BATHS: 1, TOTAL_APPR: 310000, TOTAL_ASSE: 155000, LAND_ACRES: 0.25,
    SALE_DATE: Date.UTC(2015, 2, 3), CONSIDERAT: 1, ...o,
  },
  centroid: { x: -75.3, y: 40.1 },
});

describe("Pennsylvania: Montgomery (PASDA)", () => {
  it("reads the state when the last mailing line already ends in the ZIP", () => {
    expect(montgomeryParcel(mo({ ADDR2: "TAMPA FL 33601", ZIP1_ZIP2: "33601" }))).toMatchObject({ mailing: "PO BOX 1, TAMPA FL 33601", ownerState: "FL" });
  });
  it("maps owner, mailing lines, out-of-state owner, size and point", () => {
    expect(montgomeryParcel(mo())).toMatchObject({
      parcelId: "000000000001", owner: "SAMPLE PROPERTIES LP", mailing: "PO BOX 1, SAMPLETOWN DE, 19800-0001", ownerState: "DE",
      address: "10 TEST RD", zip: "19400", propertyClass: "RESIDENTIAL", livingSqft: 1600, yearBuilt: 1955, baths: 1.5,
      marketValue: 310000, assessed: 155000, lat: 40.1, lng: -75.3, market: "pa-montgomery",
    });
  });
  it("keeps a $1 family transfer as last sale context only (no comp), filters class and repeats", () => {
    expect(montgomeryParcel(mo())!.lastSalePrice).toBe(1);
    const rows = [mo(), mo(), mo({ PARCEL: "000000000002", CLASS: "C" }), mo({ PARCEL: "000000000003", OWN1: "" })];
    expect(montgomeryParcels(rows).map((p) => p.parcelId)).toEqual(["000000000001"]);
  });
  it("reads every page by rows returned, past a server cap below the ask", async () => {
    const pages = [Array(1000).fill(mo()), Array(1000).fill(mo()), Array(3).fill(mo())];
    const urls: string[] = [];
    const all = await readAllPasda((o) => montgomeryPageUrl(o), PA_PAGE.montgomery, async (u) => {
      urls.push(u);
      const i = urls.length - 1;
      return { features: pages[i] ?? [], exceededTransferLimit: i < 2 };
    });
    expect(all).toHaveLength(2003);
    expect(urls[1]).toContain("resultOffset=1000");
    expect(urls[2]).toContain("resultOffset=2000");
    expect(urls).toHaveLength(3);
  });
});

const al = (o: Record<string, any> = {}) => ({
  PARID: "0000A00000000000", PROPERTYHOUSENUM: "12", PROPERTYFRACTION: "", PROPERTYADDRESS: "SAMPLE AVE", PROPERTYZIP: "15200",
  CLASS: "R", CLASSDESC: "RESIDENTIAL", USEDESC: "SINGLE FAMILY", HOMESTEADFLAG: "", FAIRMARKETTOTAL: "90000", FAIRMARKETLAND: "15000",
  SALEDATE: "04-15-2021", SALEPRICE: "70000", SALECODE: "0", CHANGENOTICEADDRESS1: "5 TEST LN", CHANGENOTICEADDRESS2: "",
  CHANGENOTICEADDRESS3: "OTHERCITY OH 44000", CHANGENOTICEADDRESS4: "", YEARBLT: "1910", FINISHEDLIVINGAREA: "1300", BEDROOMS: "3",
  FULLBATHS: "1", HALFBATHS: "0", CONDITIONDESC: "AVERAGE", LOTAREA: "4356", TAXDESC: "20 - Taxable", ...o,
});

describe("Pennsylvania: Allegheny assessments (no names)", () => {
  it("maps the notice address and never an owner name", () => {
    expect(alleghenyParcel(al())).toMatchObject({
      parcelId: "0000A00000000000", address: "12 SAMPLE AVE", zip: "15200", owner: ALLEGHENY_NO_NAME,
      mailing: "5 TEST LN, OTHERCITY OH 44000", ownerState: "OH", ownerOccupied: false, yearBuilt: 1910, livingSqft: 1300,
      acres: 0.1, lastSaleDate: "2021-04-15", lastSalePrice: 70000, market: "pa-allegheny",
    });
  });
  it("homestead flag, invalid sale codes dropped, residential only", () => {
    expect(alleghenyParcel(al({ HOMESTEADFLAG: "HOM" }))!.ownerOccupied).toBe(true);
    const bad = alleghenyParcel(al({ SALECODE: "AA" }))!;
    expect(bad.lastSaleDate).toBeNull();
    expect(bad.lastSalePrice).toBeNull();
    expect(alleghenyParcels([al(), al(), al({ PARID: "0000B00000000000", CLASS: "C", CLASSDESC: "COMMERCIAL" })])).toHaveLength(1);
  });
});

describe("Pennsylvania: loaders", () => {
  it("Philadelphia and Montgomery are atlas_refresh parcel sources; Allegheny is not (monthly file job)", () => {
    const ids = ATLAS_LOADS.map((s) => s.id);
    expect(ids).toContain("pa-philadelphia");
    expect(ids).toContain("pa-montgomery");
    expect(ids).not.toContain("pa-allegheny");
    const p = ATLAS_LOADS.find((s) => s.id === "pa-philadelphia")!;
    const out = p.read({ rows: [ph(), ph({ parcel_number: "000000002", category_code: "4" })] }, "2026-12-21");
    expect(out.returned).toBe(2);
    expect(out.rows).toHaveLength(1);
    expect(out.rows[0]).toMatchObject({ market: "pa-philadelphia", parcel_id: "000000001", owner: "SAMPLE HOLDINGS LLC", value: 150000 });
    expect(p.next(0, PA_PAGE.philly)).toBe(PA_PAGE.philly);
    expect(paCityStateZipState("WAYNE, PA 19087-1234")).toBe("PA");
  });
});
