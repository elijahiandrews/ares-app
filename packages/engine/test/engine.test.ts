import { analystVerdict } from "../src/agents";
import { describe, expect, it } from "vitest";
import { answer, boxFromProfile, classifySales, fitsBuyBox, maxOffer, normalizeBuyer, rankBuyers, valueFromSales } from "../src";
import { classify, salesQueryUrl, toSales } from "../src/sources/detroit";
import type { Sale, Subject } from "../src";

// Synthetic sales for checking the math. Not real records.
const sale = (o: Partial<Sale>): Sale => ({
  address: "1 TEST ST",
  zip: "48202",
  saleDate: "2026-06-01",
  price: 100000,
  sqft: 1000,
  buyer: "SOMEONE",
  seller: "FLIPPER LLC",
  armsLength: true,
  condition: "renovated",
  ...o,
});

const subject: Subject = { address: "303 MARSTON", zip: "48202", sqft: 1637, yearBuilt: 1909 };

const sales: Sale[] = [
  sale({ price: 128000 }), // $128/sqft
  sale({ price: 136000 }), // $136/sqft
  sale({ price: 160000 }), // $160/sqft
  sale({ price: 250000, armsLength: false }), // ignored: not arm's length
  sale({ price: 300000, zip: "48207" }), // ignored: other ZIP
  sale({ price: 76000, buyer: "OGEEK LLC", seller: "PERSON", condition: "as-is", address: "276 MARSTON", saleDate: "2026-05-14" }),
  sale({ price: 100000, buyer: "DANI ZUKO USA LLC", seller: "PERSON", condition: "as-is", address: "300 MELBOURNE", saleDate: "2026-08-20" }),
  sale({ price: 1, buyer: "CITY OF DETROIT", condition: "as-is" }), // ignored: government, $1
];

describe("valuation", () => {
  it("prices from the nearby renovated sales: weighted middle for high, a cushion under it for low", () => {
    const v = valueFromSales(subject, sales);
    expect(v.renovatedComps).toHaveLength(3);
    // comps are smaller than the 1,637 sq ft house, so their $/sq ft is adjusted down for its size
    expect(v.highArv).toBeGreaterThan(150000);
    expect(v.highArv).toBeLessThan(240000);
    expect(v.lowArv).toBeLessThanOrEqual(Math.round((v.highArv * 0.9) / 1000) * 1000);
    expect(v.spread).toBeGreaterThanOrEqual(1);
  });

  it("refuses to guess with no comparable sales in the ZIP", () => {
    expect(() => valueFromSales(subject, sales.map((s) => ({ ...s, zip: "48207" })))).toThrow();
  });
});

describe("valuation v2 (nearest comps, proven flips)", () => {
  const at = (lat: number, lng: number) => ({ lat, lng });
  const sale = (address: string, price: number, sqft: number, date: string, buyer: string, seller: string, xy = at(42.4, -83.0)): Sale => ({
    address, zip: "48224", saleDate: date, price, sqft, buyer, seller, armsLength: true, condition: "unknown", ...xy,
  });
  const house = { address: "1 SUBJECT", zip: "48224", sqft: 1000, lat: 42.4, lng: -83.0 };

  it("prefers proven flips (bought, then resold for 1.6x+) over plain top-tier sales", () => {
    const flipsAt100 = [1, 2, 3].flatMap((i) => [
      sale(`${i} FLIP`, 30000, 1000, "2026-01-01", "A LLC", "PERSON"),
      sale(`${i} FLIP`, 100000, 1000, "2026-06-0" + i, "PERSON", "A LLC"),
    ]);
    const pricey = [4, 5, 6].map((i) => sale(`${i} NICE`, 180000, 1000, "2026-06-01", "PERSON", "PERSON"));
    const v = valueFromSales(house, [...flipsAt100, ...pricey]);
    expect(v.highArv).toBe(100000);
    expect(v.renovatedComps.slice(0, 3).every((c) => c.address.endsWith("FLIP"))).toBe(true);
  });

  it("weighs the closest sales most and adjusts for size", () => {
    // both groups are in the renovated tier (150k is over 70% of 200k); the close ones win
    const near = [1, 2, 3].map((i) => sale(`${i} NEAR`, 150000, 1000, "2026-06-01", "PERSON", "B LLC", at(42.4005, -83.0)));
    const far = [4, 5, 6].map((i) => sale(`${i} FAR`, 200000, 1000, "2026-06-01", "PERSON", "B LLC", at(42.41, -83.0)));
    expect(valueFromSales(house, [...near, ...far]).highArv).toBe(150000);
    // a bigger house sells for less per sq ft
    const big = valueFromSales({ ...house, sqft: 2000 }, near);
    expect(big.highArv).toBeLessThan(300000);
  });

  it("never looks past `before` (backtests)", () => {
    const early = [1, 2, 3].map((i) => sale(`${i} E`, 100000, 1000, "2026-03-01", "PERSON", "B LLC"));
    const late = [4, 5, 6].map((i) => sale(`${i} L`, 200000, 1000, "2026-09-01", "PERSON", "B LLC"));
    expect(valueFromSales(house, [...early, ...late], { before: "2026-06-01" }).highArv).toBe(100000);
  });

  it("calls it thin (VERIFY) when the comps disagree", () => {
    // proven flips that resold for very different prices
    const wide = [60000, 70000, 150000, 200000].flatMap((p, i) => [
      sale(`${i} W`, 20000, 1000, "2026-01-01", "A LLC", "PERSON"),
      sale(`${i} W`, p, 1000, "2026-06-01", "PERSON", "A LLC"),
    ]);
    const v = valueFromSales(house, wide);
    expect(v.spread!).toBeGreaterThan(1.6);
    expect(v.confidence).toBe("thin");
    expect(analystVerdict({ comps: v.renovatedComps.length, maxOffer: 10000, spread: v.spread }).verdict).toBe("VERIFY");
    expect(analystVerdict({ comps: 5, maxOffer: 10000, spread: 1.2 }).verdict).toBe("GO");
  });
});

describe("offer", () => {
  it("70% of ARV minus rehab minus fee", () => {
    const o = maxOffer(215000, 76500, { strategy: "wholesale", buyerPercentOfArv: 0.7, minFee: 10000 });
    expect(o.buyerMaxPrice).toBe(150500);
    expect(o.maxOffer).toBe(64000); // matches L-0100 in the Command Center
    expect(o.math).toContain("= $64,000");
  });

  it("never goes below zero", () => {
    expect(maxOffer(50000, 80000, { strategy: "flip", buyerPercentOfArv: 0.7, minFee: 0 }).maxOffer).toBe(0);
  });
});

describe("buyers", () => {
  it("ranks investors who bought nearby, skips governments and end buyers", () => {
    const ranked = rankBuyers(subject, sales, 64000, new Date("2026-11-18"));
    const names = ranked.map((b) => b.name);
    expect(names).toContain("OGEEK LLC");
    expect(names).toContain("DANI ZUKO USA LLC");
    expect(names).not.toContain("CITY OF DETROIT");
    expect(names).not.toContain("SOMEONE");
    expect(ranked[0].why).toMatch(/Bought .* for \$/);
  });

  it("merges spelling variants", () => {
    expect(normalizeBuyer("Grove Owner I, L.L.C.")).toBe(normalizeBuyer("GROVE OWNER I LLC"));
  });
});

describe("the napkin", () => {
  it("one address in, three answers out", () => {
    const a = answer(subject, sales, { strategy: "wholesale", buyerPercentOfArv: 0.7, minFee: 10000 }, new Date("2026-11-18"));
    expect(a.valuation.lowArv).toBeGreaterThan(0);
    expect(a.offer.maxOffer).toBeGreaterThan(0);
    expect(a.buyers.length).toBeGreaterThan(0);
  });
});

describe("Detroit source", () => {
  it("classifies investor buys and flips from who is on the deed", () => {
    expect(classify("LUMINA REALTY LLC", "SIT ENTERPRISES LLC")).toBe("as-is");
    expect(classify("CASSANOVA, JENEA", "AVDO BROTHERS CO INC")).toBe("renovated");
  });

  it("maps county rows and keeps only arm's-length sales as comparable", () => {
    const rows = toSales(
      [
        { parcel_id: "01", address: "737 WEBB", sale_date: Date.parse("2026-09-10"), amt_sale_price: 212000, grantor: "AVDO BROTHERS CO INC", grantee: "A BUYER", term_of_sale: "03-ARM'S LENGTH", property_class_description: "RESIDENTIAL", zip_code: "48202" },
        { parcel_id: "02", address: "9 FAMILY", sale_date: Date.parse("2026-09-11"), amt_sale_price: 1, grantor: "A", grantee: "B", term_of_sale: "09-FAMILY", property_class_description: "RESIDENTIAL", zip_code: "48202" },
      ],
      { "01": 1800 },
    );
    expect(rows[0]).toMatchObject({ saleDate: "2026-09-10", sqft: 1800, armsLength: true, condition: "renovated" });
    expect(rows[1].armsLength).toBe(false);
  });

  it("builds a ZIP + date query", () => {
    const where = new URL(salesQueryUrl("48202", "2025-11-18")).searchParams.get("where");
    expect(where).toBe("sale_date>=DATE '2025-11-18' AND zip_code='48202'");
  });
});

describe("price-tier classification (live 48202 lesson)", () => {
  it("keeps cheap LLC-to-person fixer sales out of renovated comps", () => {
    const mixed: Sale[] = [
      sale({ price: 245000, sqft: 2172 }), // $113/sqft finished
      sale({ price: 212000, sqft: 1926 }), // $110
      sale({ price: 340000, sqft: 2797 }), // $122
      sale({ price: 280000, sqft: 1561, buyer: "GDL INVESTMENTS LTD", seller: "ROCASLISA LLC" }), // $179 top tier
      sale({ price: 60000, sqft: 2244, buyer: "TENIA, LATOYA", seller: "F STREET INVESTMENTS LLC" }), // $27 fixer
      sale({ price: 63000, sqft: 2262, buyer: "GOBAH, RAAD", seller: "IBI SBL INVESTMENT" }), // $28 fixer
      sale({ price: 68000, sqft: 1323, buyer: "GOBAH, RAAD", seller: "BANK TRUST LLC", address: "530 KENILWORTH" }), // second fixer
    ];
    const v = valueFromSales(subject, mixed);
    expect(v.renovatedComps.map((s) => s.price)).not.toContain(60000);
    expect(v.lowArv).toBeGreaterThan(150000);
    const ranked = rankBuyers(subject, classifySales(mixed), 60000, new Date("2026-11-18"), 5).map((b) => b.name);
    expect(ranked).toContain("GOBAH RAAD"); // an individual with 2+ fixer buys counts
    expect(ranked).not.toContain("TENIA LATOYA"); // one cheap purchase: likely a home buyer
    expect(ranked).toContain("GDL INVESTMENTS LTD"); // companies always count
  });
});

import { centerOf } from "../src/sources/detroit";
describe("map pin", () => {
  it("centers a lot outline", () => {
    const c = centerOf({ rings: [[[-83.06, 42.36], [-83.04, 42.36], [-83.04, 42.38], [-83.06, 42.38]]] });
    expect(c?.lat).toBeCloseTo(42.37);
    expect(c?.lng).toBeCloseTo(-83.05);
  });
  it("returns null without geometry", () => expect(centerOf(undefined)).toBeNull());
});

import { matchNetwork, milesBetween, rehabMath } from "../src/index";
import { rankBuyers as rank1mi } from "../src/buyers";
describe("pitch features", () => {
  const subject = { address: "303 MARSTON", zip: "48202", sqft: 1600, yearBuilt: 1915, lat: 42.3767, lng: -83.0725 };
  const sale = (buyer: string, lat: number, lng: number, zip = "48206") => ({
    address: "1 TEST", zip, saleDate: "2026-09-01", price: 60000, sqft: 1500, buyer, seller: "PERSON", armsLength: true,
    condition: "as-is" as const, lat, lng,
  });
  it("measures miles", () => expect(milesBetween({ lat: 42.3767, lng: -83.0725 }, { lat: 42.3912, lng: -83.0725 })).toBeCloseTo(1.0, 1));
  it("ranks a buyer 0.5 mi away in another ZIP above one 3 mi away", () => {
    const r = rank1mi(subject, [sale("NEAR LLC", 42.3840, -83.0725), sale("FAR LLC", 42.42, -83.0725, "48202")], 60000, new Date("2026-11-19"));
    expect(r[0].name).toBe("NEAR LLC");
    expect(r[0].purchasesWithinMile).toBe(1);
    expect(r[0].why).toMatch(/0\.5 mi away/);
  });
  it("matches the user's network by buy box", () => {
    const net = [
      { id: "1", name: "A", phone: "1", email: null, zips: ["48202"], maxPrice: 100000 },
      { id: "2", name: "B", phone: "2", email: null, zips: ["48207"], maxPrice: null },
      { id: "3", name: "C", phone: null, email: "c@x.co", zips: [], maxPrice: 50000 },
      { id: "4", name: "D", phone: "4", email: null, zips: [], maxPrice: null, doNotContact: true },
    ];
    expect(matchNetwork(net, subject, 80000).map((m) => m.name)).toEqual(["A"]);
  });
  it("prices repairs from the user's local $/sq ft", () =>
    expect(rehabMath(subject, 25, "light")).toBe("$25/sq ft x 1,600 sq ft (light rehab, your local price) + 15% for a pre-1950 house = $46,000"));
});

import { buildLeads, parcelSignals } from "../src/sources/detroitLeads";
describe("scout", () => {
  const today = new Date("2026-11-19");
  const p = (over: Record<string, unknown>) => ({
    parcel_id: "1", address: "100 TEST", zip_code: "48202", taxpayer_1: "JOHN DOE", taxpayer_address: "100 TEST",
    taxpayer_city: "DETROIT", taxpayer_state: "MI", sale_date: "2020-01-01", property_class_description: "RESIDENTIAL-IMPROVED", ...over,
  });
  it("reads owner and hold signals", () => {
    expect(parcelSignals(p({ taxpayer_state: "CA", sale_date: "2001-05-01" }), today)).toEqual(["out_of_state", "long_held"]);
    expect(parcelSignals(p({ taxpayer_address: "9 ELSEWHERE" }), today)).toEqual(["absentee"]);
    expect(parcelSignals(p({}), today)).toEqual([]);
  });
  it("needs two signals off-market, keeps land bank, skips government owners", () => {
    const leads = buildLeads(
      [
        p({ parcel_id: "a", taxpayer_state: "TX", sale_date: "1999-01-01" }),
        p({ parcel_id: "b", taxpayer_address: "9 ELSEWHERE" }),
        p({ parcel_id: "c" }),
        p({ parcel_id: "d", taxpayer_1: "CITY OF DETROIT", taxpayer_state: "TX", sale_date: "1999-01-01" }),
        p({ parcel_id: "e", taxpayer_address: "9 ELSEWHERE" }),
      ],
      { blight: new Set(["e"]), vacant: new Set(), landBank: new Map([["c", { lat: 1, lng: 2 }]]) },
      today,
    );
    expect(leads.map((l) => l.parcel_id)).toEqual(["a", "e", "c"]);
    expect(leads.find((l) => l.parcel_id === "c")?.market).toBe("on");
  });
});

import { sameStreetAddress } from "../src/sources/detroitLeads";
describe("absentee owner", () => {
  it("treats a suffix as the same house", () => expect(sameStreetAddress("937 CHICAGO BLVD", "937 CHICAGO")).toBe(true));
  it("flags a different mailing address", () => {
    expect(sameStreetAddress("PO BOX 19493", "81 CALVERT")).toBe(false);
    expect(sameStreetAddress("9370 CHICAGO", "937 CHICAGO")).toBe(false);
  });
});

describe("agents", () => {
  const a = (over: { maxOffer?: number; comps?: number } = {}) =>
    ({
      subject,
      valuation: { lowArv: 120000, highArv: 132000, asIsMedian: null, renovatedComps: Array.from({ length: over.comps ?? 3 }, () => sale({})), asIsComps: [], confidence: "county-verified" },
      offer: { maxOffer: over.maxOffer ?? 41200, buyerMaxPrice: 84000, rehab: 32800, fee: 10000, math: "" },
      buyers: [],
    }) as import("../src").DealAnswer;
  const box = { strategy: "wholesale" as const, buyerPercentOfArv: 0.7, minFee: 10000 };

  it("a lead fits when the max offer is positive, comps are real and the price is in the box", async () => {
    const { leadVerdict } = await import("../src/agents");
    expect(leadVerdict(a(), box).fits).toBe(true);
    expect(leadVerdict(a({ maxOffer: 0 }), box).fits).toBe(false);
    expect(leadVerdict(a({ comps: 1 }), box).fits).toBe(false);
    expect(leadVerdict(a(), { ...box, priceMax: 30000 }).fits).toBe(false);
    expect(leadVerdict(a(), { ...box, priceMin: 50000 }).fits).toBe(false);
    expect(leadVerdict({ ...a(), subject: { ...subject, sqft: 6400 } }, box).fits).toBe(false);
  });

  it("deal checks raise each reminder once, only when it applies", async () => {
    const { dealTasks } = await import("../src/agents");
    const now = new Date("2026-12-10T12:00:00Z");
    const base = { id: "d1", address: "303 MARSTON", stage: "under_contract", stageAt: "2026-12-05T12:00:00Z", contractPath: null, maxOffer: 41200, offerPrice: 40000, contractPrice: 40000, assignmentPrice: 52000, assignedBuyer: null, partyRoles: [], hasCampaign: false };
    const keys = dealTasks(base, now).map((t) => t.key);
    expect(keys).toEqual(["title:d1"]);
    expect(dealTasks({ ...base, partyRoles: ["attorney"] }, now)).toEqual([]);
    expect(dealTasks({ ...base, stage: "offer_sent", stageAt: "2026-12-09T12:00:00Z" }, now)).toEqual([]);
    expect(dealTasks({ ...base, stage: "offer_sent" }, now).map((t) => t.agent)).toEqual(["envoy"]);
    expect(dealTasks({ ...base, partyRoles: ["title"], offerPrice: 50000 }, now).map((t) => t.key)).toEqual(["over-max:d1"]);
    // old wholesaling stages read as an accepted offer: no marketing, buyer or fee reminders
    expect(dealTasks({ ...base, stage: "assigned", partyRoles: ["title"], assignmentPrice: 39000 }, now)).toEqual([]);
    expect(dealTasks({ ...base, stage: "marketing", partyRoles: ["title"], stageAt: "2026-11-01T12:00:00Z" }, now).map((t) => t.key)).toEqual(["closing:d1"]);
    const all = [base, { ...base, stage: "marketing" }, { ...base, stage: "assigned" }].flatMap((x) => dealTasks({ ...x, stageAt: "2026-10-01T12:00:00Z" }, now)).map((t) => t.body).join(" ");
    expect(all).not.toMatch(/buyers|marketing|fee/i);
  });

  it("the morning brief says what happened, or that it was quiet", async () => {
    const { morningBrief } = await import("../src/agents");
    expect(morningBrief({ pricer: 4, matchmaker: 2 }, 14, 2, 3, 1)).toBe(
      "Morning brief: Scout found 14 new leads, Analyst valued 4 (2 fit your buy box), Matchmaker made 2 buyer matches, 1 draft waiting for your OK, 3 tasks due today.",
    );
    expect(morningBrief({}, 0, 0, 0, 0)).toContain("quiet night");
  });
});

describe("buy box", () => {
  it("investor MAO has no profit target: fixed-up value x MAO % - repairs (Dec 7)", () => {
    const o = maxOffer(200000, 50000, { strategy: "flip", mode: "investor", buyerPercentOfArv: 0.7, minFee: 20000 });
    expect(o.maxOffer).toBe(90000); // 140,000 - 50,000; a leftover min_fee is ignored
    expect(o.fee).toBe(0);
    expect(o.math).not.toMatch(/profit/);
  });
  it("homebuyer offer is the as-is value, capped at the budget", () => {
    expect(maxOffer(200000, 50000, { strategy: "flip", mode: "homebuyer", buyerPercentOfArv: 0.7, minFee: 20000 }).maxOffer).toBe(150000);
    const capped = maxOffer(200000, 50000, { strategy: "flip", mode: "homebuyer", buyerPercentOfArv: 0.7, minFee: 0, maxBudget: 120000 });
    expect(capped.maxOffer).toBe(120000);
    expect(capped.math).toContain("budget");
  });
  it("filters on size, age and price", () => {
    const box = boxFromProfile({ strategy: "flip", price_min: 30000, price_max: 100000, sqft_min: 900, sqft_max: 2000, year_built_min: 1920 });
    const n = { maxOffer: 60000, comps: 5, sqft: 1400, yearBuilt: 1950 };
    expect(fitsBuyBox(n, box).fits).toBe(true);
    expect(fitsBuyBox({ ...n, sqft: 800 }, box).why).toContain("minimum");
    expect(fitsBuyBox({ ...n, sqft: 2400 }, box).why).toContain("maximum");
    expect(fitsBuyBox({ ...n, yearBuilt: 1910 }, box).why).toContain("1910");
    expect(fitsBuyBox({ ...n, maxOffer: 120000 }, box).fits).toBe(false);
    expect(fitsBuyBox({ ...n, maxOffer: 20000 }, box).fits).toBe(false);
    expect(fitsBuyBox({ ...n, yearBuilt: null }, box).fits).toBe(true); // unknown age doesn't block
  });
  it("reads a profile with sane defaults", () => {
    const b = boxFromProfile({});
    expect(b.mode).toBe("investor");
    expect(b.buyerPercentOfArv).toBe(0.7);
    expect(b.priceMax).toBeUndefined();
    expect(boxFromProfile({ mode: "homebuyer", max_budget: 150000 }).maxBudget).toBe(150000);
  });
});
