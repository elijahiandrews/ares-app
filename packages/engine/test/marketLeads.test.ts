import { describe, expect, it } from "vitest";
import { mailsToHouse, marketLeads, NO_OWNER_NAME, type MarketParcelRow } from "../src/marketLeads";

const row = (o: Partial<MarketParcelRow>): MarketParcelRow => ({
  parcelId: "1", address: "2925 Aspen Woods Entry Doraville, GA 30360", zip: "30360", owner: "SMITH JANE",
  mailing: "2925 ASPEN WOODS ENT, DORAVILLE, GA, 30360", ownerState: "GA", propertyClass: "RESIDENTIAL", marketState: "GA",
  lastSaleDate: null, lat: 33.9, lng: -84.2, ...o,
});
const today = new Date("2026-12-20");

describe("mailsToHouse", () => {
  it("matches across suffix and city spellings", () => {
    expect(mailsToHouse("2925 ASPEN WOODS ENT, DORAVILLE, GA, 30360", "2925 Aspen Woods Entry Doraville, GA 30360")).toBe(true);
  });
  it("a different street or a PO box is not the house", () => {
    expect(mailsToHouse("9620 HAVERHILL LN, ATLANTA, GA", "2929 Aspen Woods Entry")).toBe(false);
    expect(mailsToHouse("PO BOX 12, ATLANTA, GA", "2929 Aspen Woods Entry")).toBe(false);
  });
});

describe("counties that hide owner names", () => {
  const u = (parcelId: string, address: string, mailing: string, o: Partial<MarketParcelRow> = {}) =>
    row({ parcelId, address, mailing, owner: NO_OWNER_NAME, ownerState: null, marketState: "MI", improved: true, ...o });
  it("a house qualifies when its mail goes to an address that gets mail for 2 to 9 houses in the ZIP", () => {
    const leads = marketLeads([
      u("a", "1 TEST ST", "9 OTHER RD"), u("b", "2 TEST ST", "9 OTHER RD"),
      u("c", "3 TEST ST", "8 SINGLE LN"), u("d", "4 TEST ST", "4 TEST ST"),
    ], today);
    expect(leads.map((l) => l.parcel_id).sort()).toEqual(["a", "b"]);
    expect(leads[0].signals).toEqual(["absentee", "several_homes"]);
    expect(leads[0].score).toBe(4);
  });
  it("leaves out empty lots, public offices, and addresses with 10 or more houses; a repeated parcel counts once", () => {
    const many = Array.from({ length: 10 }, (_, i) => u(`m${i}`, `${i + 1} TEST ST`, "100 BUILDER PKWY"));
    expect(marketLeads(many, today)).toEqual([]);
    expect(marketLeads(many.slice(0, 9), today)).toHaveLength(9);
    expect(marketLeads([u("a", "1 TEST ST", "9 OTHER RD"), u("b", "2 TEST ST", "9 OTHER RD", { improved: false })], today)).toEqual([]);
    expect(marketLeads([u("a", "1 TEST ST", "1 PUBLIC WORKS DR"), u("b", "2 TEST ST", "1 PUBLIC WORKS DR")], today)).toEqual([]);
    expect(marketLeads([u("a", "1 TEST ST", "9 OTHER RD"), u("a", "1 TEST ST", "9 OTHER RD")], today)).toEqual([]);
  });
  it("changes nothing where the owner is named", () => {
    const n = { ownerState: "GA", marketState: "GA", mailing: "9 OTHER RD, ATLANTA, GA" };
    expect(marketLeads([row({ parcelId: "a", ...n }), row({ parcelId: "b", address: "2 TEST ST", ...n })], today)).toEqual([]);
  });
});

describe("marketLeads", () => {
  it("without published sale dates: an out-of-state owner qualifies, long held is never assumed", () => {
    const leads = marketLeads([row({ parcelId: "a", ownerState: "NY", mailing: "1 PARK AVE, NEW YORK, NY" }), row({ parcelId: "b" })], today);
    expect(leads.map((l) => l.parcel_id)).toEqual(["a"]);
    expect(leads[0].signals).toEqual(["out_of_state"]);
    expect(leads[0].score).toBe(3);
  });
  it("without published sale dates: an in-state absentee owner alone isn't enough", () => {
    expect(marketLeads([row({ mailing: "9620 HAVERHILL LN, ATLANTA, GA" })], today)).toEqual([]);
  });
  it("with published sale dates: Detroit's two-signal rule", () => {
    const leads = marketLeads([
      row({ parcelId: "a", mailing: "9 OTHER ST, MIAMI, FL", ownerState: "FL", marketState: "FL", lastSaleDate: "2001-05-01" }),
      row({ parcelId: "b", mailing: "9 OTHER ST, MIAMI, FL", ownerState: "FL", marketState: "FL", lastSaleDate: "2024-05-01" }),
      row({ parcelId: "c", ownerState: "NY", mailing: "1 PARK AVE, NEW YORK, NY", marketState: "FL", lastSaleDate: "2023-01-01" }),
    ], today);
    expect(leads.map((l) => l.parcel_id)).toEqual(["a"]);
    expect(leads[0].signals).toEqual(["absentee", "long_held"]);
  });
  it("a house with no sale date on file is judged on its owner alone, even beside houses with dates", () => {
    const leads = marketLeads([
      row({ parcelId: "a", ownerState: "NY", mailing: "1 PARK AVE, NEW YORK, NY", marketState: "FL" }),
      row({ parcelId: "b", mailing: "9 OTHER ST, MIAMI, FL", ownerState: "FL", marketState: "FL" }),
      row({ parcelId: "c", mailing: "9 OTHER ST, MIAMI, FL", ownerState: "FL", marketState: "FL", lastSaleDate: "2024-01-01" }),
    ], today);
    expect(leads.map((l) => l.parcel_id)).toEqual(["a"]);
    expect(leads[0].signals).toEqual(["out_of_state"]);
  });
  it("skips public owners, non-residential parcels and repeats", () => {
    const oos = { ownerState: "NY", mailing: "1 PARK AVE, NEW YORK, NY" };
    expect(marketLeads([
      row({ parcelId: "a", ...oos, owner: "DEKALB COUNTY" }),
      row({ parcelId: "b", ...oos, propertyClass: "COMMERCIAL" }),
      row({ parcelId: "c", ...oos }),
      row({ parcelId: "c", ...oos }),
    ], today).map((l) => l.parcel_id)).toEqual(["c"]);
  });
});
