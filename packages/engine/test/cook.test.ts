import { describe, expect, it } from "vitest";
import { cookClassDescription, cookDeals, cookHighValueUrl, cookLevel, cookParcel, cookSalesUrl } from "../src/sources/cook";
import { buildLandLeads, rankDevelopers } from "../src/land";
import { cookBuyerSales } from "../src/sources/cook";
import { buildBuyerProfiles } from "../src/buyerEngine";
import type { LandDeal } from "../src/land";

const value = { pin: "17093140110000", year: "2026", class: "590", mailed_tot: "600000", mailed_land: "400000" };
const address = {
  pin: "17093140110000", prop_address_full: "500 W ERIE ST", prop_address_city_name: "CHICAGO", prop_address_zipcode_1: "60654",
  owner_address_name: "ERIE LOTS LLC", mail_address_name: "C/O JANE ROE", mail_address_full: "1 PARK AVE",
  mail_address_city_name: "NEW YORK", mail_address_state: "NY", mail_address_zipcode_1: "10016",
};
const universe = { pin: "17093140110000", class: "590", lat: "41.8939", lon: "-87.6422", zip_code: "60654" };

describe("Cook County source", () => {
  it("values a parcel from the county's assessment and its level (25% class 5, 10% others, none for exempt or class 4)", () => {
    expect(cookLevel("590")).toBe(0.25);
    expect(cookLevel("206")).toBe(0.1);
    expect(cookLevel("EX")).toBeNull();
    expect(cookLevel("497")).toBeNull();
    const p = cookParcel(value, address, universe)!;
    expect(p).toMatchObject({
      market: "cook", marketValue: 2_400_000, owner: "ERIE LOTS LLC", careOf: "C/O JANE ROE", ownerState: "NY",
      mailing: "1 PARK AVE, NEW YORK, NY, 10016", address: "500 W ERIE ST", zip: "60654", propertyClass: "INDUSTRIAL-IMPROVED", lat: 41.8939,
    });
    expect(p.marketValueSource).toBe("Cook County assessed $600,000 ÷ 25% level (class 590), 2026");
    expect(cookParcel({ ...value, class: "EX" }, address, universe)).toBeNull();
  });

  it("names property kinds from class codes", () => {
    expect(cookClassDescription("100")).toBe("VACANT LAND");
    expect(cookClassDescription("299")).toBe("CONDOMINIUM");
    expect(cookClassDescription("278")).toBe("RESIDENTIAL-IMPROVED");
    expect(cookClassDescription("517")).toBe("COMMERCIAL-IMPROVED");
  });

  it("asks for assessed values that imply $2M+ and $1M+ sales since a date", () => {
    expect(decodeURIComponent(cookHighValueUrl(2_000_000, 2026))).toContain("(class like '5%' AND mailed_tot>=500000) OR (class not like '5%' AND class not like '4%' AND class!='EX' AND mailed_tot>=200000)");
    expect(decodeURIComponent(cookSalesUrl("2023-12-07"))).toContain("sale_price>=1000000 AND sale_date>='2023-12-07'");
  });

  it("counts one deed once, at its price, and drops non-market deed types", () => {
    const rows = [
      { pin: "A", sale_date: "2026-03-01T00:00:00.000", sale_price: "5000000", doc_no: "D1", buyer_name: "Builder One, LLC", seller_name: "Old Co", is_multisale: true, num_parcels_sale: "2.0", class: "100" },
      { pin: "B", sale_date: "2026-03-01T00:00:00.000", sale_price: "5000000", doc_no: "D1", buyer_name: "Builder One, LLC", seller_name: "Old Co", is_multisale: true, num_parcels_sale: "2.0", class: "100" },
      { pin: "C", sale_date: "2026-04-01T00:00:00.000", sale_price: "3000000", doc_no: "D2", buyer_name: "Quit Claim Co", sale_filter_deed_type: true },
    ];
    const deals = cookDeals(rows, new Map([["A", { lat: 41.894, lng: -87.643 }]]));
    expect(deals).toHaveLength(1);
    expect(deals[0]).toMatchObject({ price: 5_000_000, buyer: "BUILDER ONE LLC", parcels: ["A", "B"], multiParcel: true, propertyClass: "VACANT LAND", lat: 41.894 });
  });

  it("feeds the same ranking, developers and leads as Detroit", () => {
    const p = cookParcel(value, address, universe)!;
    const deals = cookDeals([{ pin: "A", sale_date: "2026-03-01T00:00:00.000", sale_price: "2500000", doc_no: "D1", buyer_name: "Builder One LLC", class: "590" }],
      new Map([["A", { lat: 41.894, lng: -87.643 }]]));
    const devs = rankDevelopers(p, deals, new Date("2026-12-07"));
    expect(devs[0].name).toBe("BUILDER ONE LLC");
    const leads = buildLandLeads([p], deals, 2_000_000, new Date("2026-12-07"));
    expect(leads[0].site.value).toBe(2_400_000);
    expect(leads[0].signals).toContain("out_of_state");
    expect(leads[0].signals).toContain("developers_nearby");
  });
});

describe("Cook deeds for the Buyer Engine", () => {
  const deal = (buyer: string, date: string, price: number, extra: Partial<LandDeal> = {}): LandDeal => ({
    date, price, buyer, seller: "SELLER LLC", parcels: ["1"], addresses: [`${date} MAIN ST`], propertyClass: "RESIDENTIAL-IMPROVED",
    multiParcel: false, lat: null, lng: null, zip: "60614", ...extra,
  });

  it("turns each deed into one arm's-length sale with unknown condition", () => {
    const s = cookBuyerSales([deal("LAKE HOLDINGS LLC", "2026-05-01", 2_400_000)]);
    expect(s).toHaveLength(1);
    expect(s[0]).toMatchObject({ zip: "60614", price: 2_400_000, armsLength: true, condition: "unknown", buyer: "LAKE HOLDINGS LLC" });
  });

  it("keeps a condo and its parking space as one sale, and splits a 3+ property portfolio", () => {
    const condo = deal("A B", "2026-04-01", 1_100_000, { parcels: ["1", "2"], addresses: ["211 N HARBOR DR 2509", "211 N HARBOR DR P-12"], multiParcel: true });
    const portfolio = deal("BIG FUND LLC", "2026-03-01", 9_000_000, { parcels: ["1", "2", "3"], addresses: ["1 A ST", "2 A ST", "3 A ST"], multiParcel: true });
    expect(cookBuyerSales([condo])).toHaveLength(1);
    expect(cookBuyerSales([portfolio])).toHaveLength(3);
  });

  it("keeps homes and leaves out industrial, commercial and land deeds", () => {
    const s = cookBuyerSales([
      deal("A LLC", "2026-01-01", 2_000_000, { propertyClass: "CONDOMINIUM" }),
      deal("B LLC", "2026-01-01", 2_000_000, { propertyClass: "MULTIFAMILY" }),
      deal("C LLC", "2026-01-01", 9_000_000, { propertyClass: "INDUSTRIAL-IMPROVED" }),
      deal("D LLC", "2026-01-01", 3_000_000, { propertyClass: "COMMERCIAL-IMPROVED" }),
      deal("E LLC", "2026-01-01", 3_000_000, { propertyClass: "VACANT LAND" }),
    ]);
    expect(s.map((x) => x.buyer)).toEqual(["A LLC", "B LLC"]);
  });

  it("profiles repeat $1M+ buyers as luxury, with a portfolio deed counted once and kept out of the price range", () => {
    const today = new Date("2026-12-09T12:00:00Z");
    const deals = [
      deal("LAKE HOLDINGS LLC", "2026-02-01", 1_500_000),
      deal("LAKE HOLDINGS LLC", "2026-08-01", 2_500_000),
      deal("LAKE HOLDINGS LLC", "2026-09-01", 12_000_000, { parcels: ["7", "8", "9"], addresses: ["7 B ST", "8 B ST", "9 B ST"], multiParcel: true }),
    ];
    const [p] = buildBuyerProfiles(cookBuyerSales(deals), today);
    expect(p.buysTotal).toBe(3);
    expect(p.active).toBe(true);
    expect(p.box.tier).toBe("luxury");
    expect(p.box.priceHigh).toBeLessThanOrEqual(2_500_000);
    expect(p.card).not.toMatch(/as-is|fixed up/);
  });
});
