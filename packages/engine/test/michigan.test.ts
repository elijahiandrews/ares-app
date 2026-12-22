import { describe, expect, it } from "vitest";
import { coverageFor } from "../src/coverage";
import {
  mailingState, michiganParcels, michiganResidential, oaklandPageUrl, oaklandParcel, ottawaPageUrl, ottawaParcel, readAllMichigan,
} from "../src/sources/michigan";

// Synthetic fixtures: no real names, addresses or parcel ids.
const oak = (o: Record<string, any> = {}) => ({
  attributes: {
    KEYPIN: "K0001", PIN: "0000000001", CLASSCODE: "401", NAME1: "SAMPLE HOLDINGS LLC", NAME2: "", SITEADDRESS: "100 SAMPLE ST",
    SITECITY: "TESTVILLE", SITEZIP5: "48000", POSTALADDRESS: "1 TEST WAY, OTHERTOWN OH 44000-1234", ASSESSEDVALUE: 60000,
    TAXABLEVALUE: 48000, NUM_BEDS: 3, NUM_BATHS: 1.5, STRUCTURE_DESC: "RANCH", LIVING_AREA_SQFT: 1150, ...o,
  },
  centroid: { x: -83.2, y: 42.6 },
});
const ott = (o: Record<string, any> = {}) => ({
  attributes: {
    FinalPIN: "70-00-00-000-001", ParentPIN: "70-00-00-000-001", IsCondo: "N", OwnerName: "SAMPLE OWNER A",
    PropertyAddress: "200 EXAMPLE AVE", PropertyCity: "TESTVILLE", PropertyZip: "49400", MailingAddress: "200 EXAMPLE AVE",
    MailingCity: "TESTVILLE", MailingState: "mi", MailingZip: "49400-0000", PropertyClass: "401",
    PropertyClassDescription: "Residential Improved", AssessedValue: 110000, SEVValue: 110000, TaxableValue: 80000,
    PrincipalResidenceExemption: 100, Acreage: 0.3, ...o,
  },
  centroid: { x: -86.1, y: 42.9 },
});

describe("Michigan: Oakland parcels", () => {
  it("maps owner, one-field mailing, size and class", () => {
    const p = oaklandParcel(oak())!;
    expect(p).toMatchObject({
      parcelId: "0000000001", zip: "48000", owner: "SAMPLE HOLDINGS LLC", ownerState: "OH", propertyClass: "RESIDENTIAL",
      mailing: "1 TEST WAY, OTHERTOWN OH 44000-1234", improved: true, livingSqft: 1150, beds: 3, baths: 1.5,
      market: "mi-oakland", marketState: "MI", lat: 42.6, lng: -83.2, ownerOccupied: null, lastSalePrice: null,
    });
    expect(p.marketValue).toBeUndefined(); // assessed value is never shown as a market value
  });
  it("keeps a house whose owner name the county left blank, skips one with no mailing, and marks vacant residential lots unimproved", () => {
    expect(oaklandParcel(oak({ NAME1: "", NAME2: "" }))?.owner).toBe("Owner name not published by the county");
    expect(oaklandParcel(oak({ POSTALADDRESS: "" }))).toBeNull();
    expect(oaklandParcel(oak({ CLASSCODE: "402", LIVING_AREA_SQFT: null }))!.improved).toBe(false);
  });
});

describe("Michigan: Ottawa parcels", () => {
  it("maps split mailing and the Principal Residence Exemption", () => {
    const p = ottawaParcel(ott())!;
    expect(p).toMatchObject({
      parcelId: "70-00-00-000-001", zip: "49400", ownerState: "MI", mailing: "200 EXAMPLE AVE, TESTVILLE, MI, 49400",
      propertyClass: "RESIDENTIAL", ownerOccupied: true, acres: 0.3, market: "mi-ottawa", relatedParcelId: null,
    });
    expect(ottawaParcel(ott({ PrincipalResidenceExemption: 0 }))!.ownerOccupied).toBe(false);
    expect(ottawaParcel(ott({ PrincipalResidenceExemption: null }))!.ownerOccupied).toBeNull();
  });
  it("keeps the parent PIN for condo units", () => {
    expect(ottawaParcel(ott({ FinalPIN: "70-00-00-000-002", ParentPIN: "70-00-00-000-001", IsCondo: "Y" }))!.relatedParcelId).toBe("70-00-00-000-001");
  });
});

describe("Michigan: shared rules", () => {
  it("residential by state class 4xx or the description", () => {
    expect(michiganResidential("401")).toBe(true);
    expect(michiganResidential("201")).toBe(false);
    expect(michiganResidential("", "Residential Vacant")).toBe(true);
  });
  it("reads the state off a one-field mailing address", () => {
    expect(mailingState("1 TEST WAY, OTHERTOWN OH 44000")).toBe("OH");
    expect(mailingState("1 TEST WAY OTHERTOWN, MI 48000-0001")).toBe("MI");
    expect(mailingState("PO BOX 1")).toBeNull();
  });
  it("residential only and each parcel once", () => {
    const out = michiganParcels("oakland", [oak(), oak(), oak({ PIN: "2", CLASSCODE: "201" })]);
    expect(out).toHaveLength(1);
    expect(michiganParcels("oakland", [oak({ PIN: "2", CLASSCODE: "201" })], false)).toHaveLength(1);
  });
  it("builds page URLs", () => {
    expect(new URL(oaklandPageUrl(4000)).searchParams.get("resultOffset")).toBe("4000");
    expect(new URL(ottawaPageUrl(0)).searchParams.get("resultRecordCount")).toBe("2000");
  });
  it("pages by rows returned past a capped page and stops on a short one", async () => {
    const seen: number[] = [];
    const sizes = [2000, 1000, 300]; // second page capped below what was asked; third is the short last page
    const feats = await readAllMichigan("ottawa", async (url) => {
      seen.push(Number(new URL(url).searchParams.get("resultOffset")));
      const n = sizes[seen.length - 1] ?? 0;
      return { features: Array.from({ length: n }, () => ott()), exceededTransferLimit: seen.length < 3 };
    });
    expect(seen).toEqual([0, 2000, 3000]);
    expect(feats).toHaveLength(3300);
  });
});

describe("Michigan coverage", () => {
  it("still says prices outside Detroit are VERIFY", () => {
    expect(coverageFor("49424")).toMatchObject({ tier: "B", valuesHouses: false });
  });
});
