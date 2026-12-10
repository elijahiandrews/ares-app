import { describe, expect, it } from "vitest";
import { FL_COUNTIES, floridaDeals, floridaParcel, flUse, type FlParcelRow } from "../src/sources/florida";
import { buildLandLeads, rankDevelopers } from "../src/land";

const row = (o: Partial<FlParcelRow> = {}): FlParcelRow => ({
  county_no: "23", parcel_id: "0141390000010", address: "100 OCEAN DR", city: "MIAMI BEACH", zip: "33139-1234", use_code: "010",
  just_value: "4200000", land_value: "4000000", year_built: "", living_sqft: "", land_sqft: "87120",
  owner: "OCEAN LOTS LLC", owner_addr1: "1 PARK AVE", owner_city: "NEW YORK", owner_state: "NY", owner_zip: "10016",
  last_sale_price: "", last_sale_year: "2004", last_sale_month: "6", roll_year: "2026", ...o,
});

describe("Florida source", () => {
  it("reads the owner's mailing state: codes, full names, and foreign addresses as out of state", async () => {
    const { flOwnerState } = await import("../src/sources/florida");
    expect(flOwnerState("ny")).toBe("NY");
    expect(flOwnerState("New York")).toBe("NY");
    expect(flOwnerState("QUEBEC")).toBe("XX");
    expect(flOwnerState("")).toBeNull();
    expect(floridaParcel(row({ owner_state: "ONTARIO" }))!.ownerState).toBe("XX");
  });

  it("names counties by their DOR number", () => {
    expect(FL_COUNTIES["23"]).toBe("Miami-Dade");
    expect(FL_COUNTIES["16"]).toBe("Broward");
    expect(FL_COUNTIES["60"]).toBe("Palm Beach");
  });

  it("maps use codes and leaves out government, institutional and utility land", () => {
    expect(flUse("010")).toEqual({ kind: "COMMERCIAL-VACANT", vacant: true });
    expect(flUse("001")).toEqual({ kind: "RESIDENTIAL-IMPROVED", vacant: false });
    expect(flUse("004")?.kind).toBe("CONDOMINIUM");
    expect(flUse("086")).toBeNull();
    expect(flUse("071")).toBeNull();
  });

  it("reads a roll row: just value, owner, mailing, acres, last sale", () => {
    const p = floridaParcel(row())!;
    expect(p).toMatchObject({
      parcelId: "23-0141390000010", address: "100 OCEAN DR, MIAMI BEACH", zip: "33139", owner: "OCEAN LOTS LLC",
      mailing: "1 PARK AVE, NEW YORK, NY, 10016", ownerState: "NY", marketState: "FL", market: "florida:23",
      marketValue: 4_200_000, acres: 2, improved: false, lastSaleDate: "2004-06-01",
    });
    expect(p.marketValueSource).toBe("Miami-Dade County just value $4,200,000 (Florida 2026 roll)");
    expect(floridaParcel(row({ use_code: "086" }))).toBeNull();
  });

  it("names the buyer of a sale only when it's the parcel's latest sale on the roll", () => {
    const bought = row({ parcel_id: "B", owner: "Gulf Builders, LLC", last_sale_price: "3000000", last_sale_year: "2026", last_sale_month: "3", use_code: "010", zip: "33139" });
    const parcels = new Map([["23-B", bought], ["23-C", row({ parcel_id: "C", last_sale_year: "2020" })]]);
    const deals = floridaDeals([
      { county_no: "23", parcel_id: "B", sale_price: "3000000", sale_year: "2026", sale_month: "3", qual_code: "01", clerk_no: "X1" },
      { county_no: "23", parcel_id: "C", sale_price: "2000000", sale_year: "2025", sale_month: "1", qual_code: "01" },
      { county_no: "23", parcel_id: "B", sale_price: "900000", sale_year: "2026", sale_month: "3", qual_code: "01" },
    ], parcels);
    expect(deals).toHaveLength(1);
    expect(deals[0]).toMatchObject({ buyer: "GULF BUILDERS LLC", price: 3_000_000, date: "2026-03-01", zip: "33139", propertyClass: "COMMERCIAL-VACANT" });
  });

  it("ranks same-ZIP buyers and leads with no coordinates", () => {
    const p = floridaParcel(row())!;
    const deals = floridaDeals([{ county_no: "23", parcel_id: "B", sale_price: "3000000", sale_year: "2026", sale_month: "3", qual_code: "01" }],
      new Map([["23-B", row({ parcel_id: "B", owner: "Gulf Builders LLC", last_sale_price: "3000000", last_sale_year: "2026", last_sale_month: "3", zip: "33139" })]]));
    const devs = rankDevelopers(p, deals, new Date("2026-12-07"));
    expect(devs[0].why).toContain("(same ZIP 33139)");
    const lead = buildLandLeads([p], deals, 2_000_000, new Date("2026-12-07"))[0];
    expect(lead.signals).toEqual(expect.arrayContaining(["vacant_land", "long_held", "out_of_state", "big_site", "developers_nearby"]));
  });
});
