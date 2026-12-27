import { describe, expect, it } from "vitest";
import { ATLAS_LOADS } from "../src/atlasLoad";
import { ARC_COUNTIES, arcCountyLeads, arcCountyPageUrl, arcCountyParcel } from "../src/sources/arcCounties";

const at = new Date("2026-12-27T12:00:00Z");
const by = (id: string) => ARC_COUNTIES.find((c) => c.id === id)!;
const NEW = ["ms-west", "ms-east", "ak-anchorage", "id-statewide", "la-east-baton-rouge", "ks-butler", "ky-campbell", "ky-kenton", "ar-fayetteville", "de-kent", "me-portland", "me-bangor", "ri-cranston", "ut-millcreek", "ut-tooele", "nh-keene", "ca-murrieta"];

describe("leads in the states that had none (Dec 27, 2026)", () => {
  it("every market key is used once and is registered to load", () => {
    const ids = ARC_COUNTIES.map((c) => c.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of NEW) expect(ATLAS_LOADS.find((s) => s.id === id)).toMatchObject({ table: "market_parcels", state: id.slice(0, 2).toUpperCase() });
  });
  it("leaves Hawaii and Washington as the only states with no parcel source", () => {
    const all = "AL AK AZ AR CA CO CT DE FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY".split(" ");
    const have = new Set(ATLAS_LOADS.filter((s) => s.table === "market_parcels").map((s) => s.state));
    expect(all.filter((s) => !have.has(s))).toEqual(["HI", "WA"]);
  });
  it("Mississippi's older server refuses a page size, so none is sent; every other layer still sends one", () => {
    expect(new URL(arcCountyPageUrl(by("ms-west"), 0)).searchParams.has("resultRecordCount")).toBe(false);
    expect(new URL(arcCountyPageUrl(by("ak-anchorage"), 0)).searchParams.get("resultRecordCount")).toBe("2000");
  });
  it("Mississippi: the same parcel number in two counties is two houses", () => {
    const r = (o: Record<string, unknown>) => ({ FID: 1, PARNO: "001 01 001.00", CNTYNAME: "TEST A", SITEADD: "100 TEST RD", SZIP: "38901", OWNNAME: "TEST OWNER", MAILADD1: "9 PALM AVE", MCITY1: "TAMPA", MSTATE1: "FL", MZIP1: "336011234", TOTVAL: 90000, ...o });
    const out = arcCountyLeads(by("ms-west"), [r({}), r({ FID: 2, CNTYNAME: "TEST B", SITEADD: "200 TEST RD" }), r({ FID: 3, PARNO: "9", SITEADD: "300 TEST RD", MCITY1: "GRENADA", MSTATE1: "MS", MZIP1: "38901" })], at);
    expect(out.map((p) => p.parcelId)).toEqual(["TEST A|001 01 001.00", "TEST B|001 01 001.00"]);
    expect(out[0]).toMatchObject({ zip: "38901", ownerState: "FL", marketState: "MS", propertyClass: "" });
    expect(new URL(arcCountyPageUrl(by("ms-west"), 0)).searchParams.get("outFields")).toContain("CNTYNAME");
  });
  it("a zero-padded house number reads as the house is addressed, and an address of zeros is left alone", () => {
    const r = { FID: 1, PropertyNu: "1", Situs_No: "01132", Situs_Dir: "W", Situs_St: "TEST", Situs_Type: "ST", Situs_Sfx: "", Situs_Zip: "67002", Owner: "TEST OWNER", Mail_Add1: "1132 W TEST ST", Mail_City: "ANDOVER", Mail_St: "KS", Mail_Zip: "67002", Class: "R" };
    expect(arcCountyParcel(by("ks-butler"), r)?.address).toBe("1132 W TEST ST");
    expect(arcCountyParcel(by("ks-butler"), { ...r, Situs_No: "00000" })?.address).toBe("00000 W TEST ST");
  });
  it("Tooele asks the server to leave out the rows the county marks confidential", () => {
    expect(new URL(arcCountyPageUrl(by("ut-tooele"), 0)).searchParams.get("where")).toContain("CONFIDENTIAL=0");
  });
});
