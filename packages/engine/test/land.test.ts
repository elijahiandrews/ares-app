import { describe, expect, it } from "vitest";
import {
  buildLandLeads, countyMarketValue, sitesOf, groupDeals, holdingsOf, isAnchorOwner, isOffLimitsUse, landOffer, landSignals, rankDevelopers, relationshipMap, toLandParcel,
  type LandParcel,
} from "../src/land";
import { callable, normalizePhone, skipTrace, textableFromTrace } from "../src/skiptrace";
import { bigSalesQueryUrl, landParcelsQueryUrl } from "../src/sources/detroitLand";

const today = new Date("2026-12-07T12:00:00Z");

const parcel = (over: Partial<LandParcel> = {}): LandParcel => ({
  parcelId: "02000370.001", address: "1 TEST", zip: "48226", owner: "RIVER LOTS LLC", careOf: "C/O JANE DOE", mailing: "100 MAIN ST, CHICAGO, IL, 60601",
  ownerState: "IL", propertyClass: "COMMERCIAL-VACANT", use: "PARKING LOT-PAVED", zoning: "B5", improved: false, acres: 1, assessed: 1_100_000,
  landValue: 1_500_000, taxable: true, lastSaleDate: "2005-03-01", lastSalePrice: null, floodZone: null, historicDistrict: null, nez: null, relatedParcelId: null,
  lat: 42.33, lng: -83.05, ...over,
});

const row = (o: Record<string, unknown>) => ({
  parcel_id: "A", address: "10 A", sale_date: "2026-06-01", amt_sale_price: 3_000_000, grantee: "BUILDER ONE LLC", grantor: "SELLER LLC",
  term_of_sale: "03-ARM'S LENGTH", property_class_description: "COMMERCIAL VACANT", latitude: 42.331, longitude: -83.051, ...o,
});

describe("county market value", () => {
  it("is 2x assessed (Michigan assesses at 50%), or the county land value when that is higher", () => {
    expect(countyMarketValue({ assessed: 1_100_000, landValue: 1_500_000 })).toEqual({ value: 2_200_000, source: "2 x county assessed $1,100,000 (Michigan assesses at 50%)" });
    expect(countyMarketValue({ assessed: 1_634_000, landValue: 3_009_777 }).value).toBe(3_268_000);
    expect(countyMarketValue({ assessed: 1_000_000, landValue: 3_009_777 })).toEqual({ value: 3_010_000, source: "county land value $3,009,777" });
  });
});

describe("parcel rows", () => {
  it("reads the county's fields, including care-of and the mailing address", () => {
    const p = toLandParcel({ parcel_id: "X", address: "5 B", zip_code: "48216", taxpayer_1: "402310 HOLDINGS LLC", taxpayer_2: "C/O SAM", taxpayer_address: "9 C",
      taxpayer_city: "DETROIT", taxpayer_state: "MI", is_improved: 0, total_acreage: 3.196, amt_assessed_value: 1804800, amt_land_value: 3453493,
      sale_date: "2024-06-21", amt_sale_price: 1, property_class_description: "COMMERCIAL-VACANT", zoning_district: "B4", tax_status_description: "TAXABLE" });
    expect(toLandParcel({ parcel_id: "Y", amt_assessed_value: 0, amt_land_value: 9e7, tax_status_description: "TAXABLE" }).taxable).toBe(false);
    expect(p).toMatchObject({ taxable: true, owner: "402310 HOLDINGS LLC", careOf: "C/O SAM", mailing: "9 C, DETROIT, MI", improved: false, acres: 3.196, lastSaleDate: "2024-06-21", lastSalePrice: null });
  });
});

describe("deals from deeds", () => {
  it("counts a multi-parcel sale once at its price, never summing the repeated rows", () => {
    const deals = groupDeals([
      row({ parcel_id: "A", address: "10 A", term_of_sale: "20-MULTI PARCEL SALE REF" }),
      row({ parcel_id: "B", address: "12 A", term_of_sale: "20-MULTI PARCEL SALE REF" }),
      row({ parcel_id: "B", address: "12 A", term_of_sale: "20-MULTI PARCEL SALE REF" }),
    ]);
    expect(deals).toHaveLength(1);
    expect(deals[0]).toMatchObject({ price: 3_000_000, parcels: ["A", "B"], multiParcel: true });
  });
  it("drops small sales and non-market terms (foreclosure, land contract payoff)", () => {
    expect(groupDeals([row({ amt_sale_price: 400_000 }), row({ term_of_sale: "10-FORECLOSURE" }), row({ term_of_sale: "16-LC PAYOFF" })])).toHaveLength(0);
  });
});

describe("developers", () => {
  const deals = groupDeals([
    row({}),
    row({ grantee: "BUILDER ONE LLC", sale_date: "2024-01-01", amt_sale_price: 5_000_000, parcel_id: "C", latitude: 42.36, longitude: -83.07 }),
    row({ grantee: "FAR AWAY LLC", latitude: 42.43, longitude: -83.2, property_class_description: "INDUSTRIAL" }),
    row({ grantee: "MICHIGAN FIRST CREDIT UNION" }),
    row({ grantee: "RIVER LOTS LLC" }),
  ]);
  it("ranks nearby, recent, same-kind buyers first and leaves out lenders, the owner and buyers only far away", () => {
    const devs = rankDevelopers(parcel(), deals, today);
    expect(devs.map((d) => d.name)).toEqual(["BUILDER ONE LLC"]); // FAR AWAY LLC bought ~11 mi off
    expect(devs[0].why).toMatch(/^Bought 10 A \(under 0\.1 mi away\) for \$3,000,000 on 2026-06-01 · 2 purchases/);
    expect(devs[0].spent).toBe(8_000_000);
  });

  it("flags anchor owners who don't sell to wholesalers", () => {
    expect(isAnchorOwner("DTE ELECTRIC COMPANY")).toBe(true);
    expect(isAnchorOwner("FCA US LLC")).toBe(true);
    expect(isAnchorOwner("ST JUAN DIEGO PARISH DETROIT")).toBe(true);
    expect(isAnchorOwner("RIVER LOTS LLC")).toBe(false);
    expect(isOffLimitsUse("PARK -  RIVERFRONT LAND")).toBe(true);
    expect(isOffLimitsUse("PARKING LOT-PAVED")).toBe(false);
  });

  it("puts one purchase next door ahead of several across town", () => {
    const far = (d: string, p: number) => row({ grantee: "REPEAT LLC", sale_date: d, amt_sale_price: p, parcel_id: d, latitude: 42.37, longitude: -83.09 });
    const devs = rankDevelopers(parcel(), groupDeals([far("2026-01-01", 2.1e6), far("2026-02-01", 2.2e6), far("2026-03-01", 2.3e6), row({ grantee: "NEXT DOOR LLC" })]), today);
    expect(devs.map((d) => d.name)).toEqual(["NEXT DOOR LLC", "REPEAT LLC"]);
  });
});

describe("signals, holdings and relationships", () => {
  const me = parcel();
  const next = parcel({ parcelId: "N", address: "3 TEST", owner: "River Lots, L.L.C.", acres: 1.5, lat: 42.332, lng: -83.052 });
  const devs = rankDevelopers(me, groupDeals([row({})]), today);

  it("finds the owner's other parcels across spelling variants", () => {
    expect(holdingsOf(me, [me, next, parcel({ parcelId: "Z", owner: "SOMEONE ELSE LLC" })]).map((p) => p.parcelId)).toEqual(["N"]);
  });

  it("reads land signals from the county record", () => {
    expect(landSignals({ ...me, acres: 2.5 }, [next], devs, today)).toEqual(["vacant_land", "long_held", "out_of_state", "assemblage", "dense_zoning", "big_site", "developers_nearby"]);
    const built = parcel({ improved: true, propertyClass: "COMMERCIAL-IMPROVED", use: "OFFICE", assessed: 1_000_000, landValue: 1_200_000, lastSaleDate: "2024-01-01", ownerState: "MI", zoning: "M4" });
    expect(landSignals(built, [], [], today)).toEqual(["underbuilt"]);
  });

  it("judges out-of-state and long-held by the parcel's own market", () => {
    const chicago = parcel({ market: "cook", marketState: "IL", ownerState: "IL", lastSaleDate: null, marketValue: 3e6 });
    expect(landSignals(chicago, [], [], today)).not.toContain("out_of_state");
    expect(landSignals(chicago, [], [], today)).not.toContain("long_held"); // no date on file isn't "held 15 years" outside Detroit
    expect(landSignals({ ...chicago, ownerState: "NY" }, [], [], today)).toContain("out_of_state");
    expect(landSignals(parcel({ lastSaleDate: null }), [], [], today)).toContain("long_held"); // Detroit: no sale on record
    expect(countyMarketValue(chicago)).toEqual({ value: 3_000_000, source: "county market value" });
  });

  it("maps owner, care-of, mailing, LARA lookup, holdings and nearby developers", () => {
    const rel = relationshipMap(me, [next], devs);
    expect(rel.map((r) => r.role)).toEqual(["owner", "registered_agent", "care_of", "mailing", "holdings", "developer"]);
    expect(rel[1].lookup).toBe("https://www.michigan.gov/corpentitysearch");
    expect(rel[3].detail).toBe("Tax bill mails out of state");
  });
});

describe("max offer for land", () => {
  const box = { buyerPercentOfArv: 0.8, minFee: 100_000 };
  it("uses the county value when nearby comps are thin", () => {
    const site = (acres: number) => ({ ...countyMarketValue(parcel()), valueSource: countyMarketValue(parcel()).source, acres });
    const o = landOffer(site(1), [{ price: 3e6, acres: 1 }], box);
    expect(o).toMatchObject({ developerPrice: 2_200_000, compPerAcre: null, maxOffer: 1_660_000 });
    expect(o.math).toBe("80% of $2,200,000 (2 x county assessed $1,100,000 (Michigan assesses at 50%)) - your assignment fee $100,000 = $1,660,000");
  });
  it("uses $/acre comps when 3+ exist and they come in lower, never higher", () => {
    const site = (acres: number) => ({ value: 2_200_000, valueSource: "county", acres });
    const low = landOffer(site(2), [{ price: 1e6, acres: 1 }, { price: 1.2e6, acres: 1 }, { price: 3e6, acres: 2 }], box);
    expect(low).toMatchObject({ compPerAcre: 1_200_000, developerPrice: 2_200_000 }); // 2.4M from comps > 2.2M county: county wins
    const lower = landOffer(site(1), [{ price: 1e6, acres: 1 }, { price: 1.2e6, acres: 1 }, { price: 3e6, acres: 2 }], box);
    expect(lower.developerPrice).toBe(1_200_000);
    expect(lower.math).toContain("3 nearby deals at $1,200,000/acre x 1 acres");
  });
});

describe("land leads", () => {
  it("keeps $2M+ sites (single parcels or an owner's neighboring parcels together) and drops anchor owners", () => {
    const small1 = parcel({ parcelId: "S1", owner: "TWO LOTS LLC", assessed: 600_000, landValue: 0 });
    const small2 = parcel({ parcelId: "S2", owner: "TWO LOTS LLC", assessed: 500_000, landValue: 0, lat: 42.331, lng: -83.051 });
    const lone = parcel({ parcelId: "L", owner: "LONE LLC", assessed: 400_000, landValue: 0 });
    const dte = parcel({ parcelId: "D", owner: "DTE ELECTRIC COMPANY", assessed: 5_000_000 });
    const exempt = parcel({ parcelId: "E", owner: "EXEMPT SITE LLC", assessed: 0, landValue: 90_000_000, taxable: false });
    const leads = buildLandLeads([parcel(), small1, small2, lone, dte, exempt], [], 2_000_000, today);
    expect(leads.map((l) => l.site.parcels.map((p) => p.parcelId).join("+")).sort()).toEqual(["02000370.001", "S1+S2"]);
    const two = leads.find((l) => l.site.parcels.length === 2)!.site;
    expect(two).toMatchObject({ main: { parcelId: "S1" }, acres: 2, value: 2_200_000 });
    expect(two.valueSource).toBe("county value of 2 parcels (2 x assessed, or land value when higher)");
  });

  it("splits one owner's parcels into separate sites when they are far apart", () => {
    const a = parcel({ parcelId: "A", owner: "SPREAD LLC" });
    const b = parcel({ parcelId: "B", owner: "SPREAD LLC", lat: 42.333, lng: -83.053 });
    const far = parcel({ parcelId: "F", owner: "SPREAD LLC", lat: 42.43, lng: -83.2 });
    expect(sitesOf([a, b, far]).map((s) => s.parcels.map((p) => p.parcelId).sort().join("+"))).toEqual(["A+B", "F"]);
  });
});

describe("county queries", () => {
  it("asks for parcels worth a quarter of the target, without houses, and $1M+ deeds since a date", () => {
    expect(decodeURIComponent(landParcelsQueryUrl(2_000_000)).replace(/\+/g, " ")).toContain("amt_assessed_value>=250000 OR amt_land_value>=500000) AND tax_status_description='TAXABLE' AND amt_assessed_value>0");
    expect(decodeURIComponent(bigSalesQueryUrl("2023-12-07")).replace(/\+/g, " ")).toContain("amt_sale_price>=1000000 AND sale_date>=DATE '2023-12-07'");
  });
});

describe("skip trace", () => {
  it("always returns the free routes and keeps them if the paid provider fails", async () => {
    const input = { owner: "RIVER LOTS LLC", mailing: "100 MAIN ST, CHICAGO, IL", propertyAddress: "1 TEST", zip: "48226" };
    const r = await skipTrace(input, "https://www.michigan.gov/corpentitysearch", { name: "x", trace: async () => { throw new Error("402 no credits"); } });
    expect(r.contacts.map((c) => c.kind)).toEqual(["mailing", "lookup"]);
    expect(r.providerError).toBe("402 no credits");
  });
  it("adds provider numbers once, normalized, with DNC unchecked", async () => {
    const r = await skipTrace({ owner: "A B", propertyAddress: "1", zip: "48226" }, "u", {
      name: "p", trace: async () => [{ kind: "phone", value: "(313) 555-0199", name: "A B", source: "p" }, { kind: "phone", value: "313-555-0199", name: "A B", source: "p" }],
    });
    expect(r.contacts).toEqual([{ kind: "phone", value: "+13135550199", name: "A B", source: "p", dnc: null }]);
  });
  it("never calls before a clear DNC check and never texts from a trace", () => {
    expect(normalizePhone("1 313 555 0199")).toBe("+13135550199");
    expect(callable({ kind: "phone", dnc: null })).toEqual({ ok: false, why: "DNC not checked" });
    expect(callable({ kind: "phone", dnc: true }).ok).toBe(false);
    expect(callable({ kind: "phone", dnc: false }, true).why).toBe("Marked do not contact");
    expect(callable({ kind: "phone", dnc: false })).toEqual({ ok: true, why: "DNC checked: clear" });
    expect(textableFromTrace()).toBe(false);
  });
});

describe("buyer names", () => {
  it("merges spaced initials so one builder is one buyer", async () => {
    const { normalizeBuyer } = await import("../src/buyers");
    expect(normalizeBuyer("D R Horton, Inc.")).toBe("DR HORTON INC");
    expect(normalizeBuyer("DR HORTON INC")).toBe("DR HORTON INC");
    expect(normalizeBuyer("A B C Holdings L L C")).toBe("ABC HOLDINGS LLC");
  });
});
