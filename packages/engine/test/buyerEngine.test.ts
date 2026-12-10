import { describe, expect, it } from "vitest";
import { buildBuyerProfiles, buyBoxCard, buyerFit, buyerKind, inferBuyBox, isActiveBuyer, tierFor, traceLinks, quarters, BUYER_MARKETS, buyerMarketFor, type BuyerPurchase } from "../src/buyerEngine";
import type { Sale } from "../src/types";

// Invented names and streets only.
const TODAY = new Date("2026-12-09T12:00:00Z");
const sale = (o: Partial<Sale>): Sale => ({
  address: "100 SAMPLE",
  zip: "48202",
  saleDate: "2026-06-01",
  price: 50000,
  sqft: 1200,
  buyer: "SAMPLE HOMES LLC",
  seller: "JANE SAMPLE",
  armsLength: true,
  condition: "as-is",
  ...o,
});
const buy = (o: Partial<BuyerPurchase>): BuyerPurchase => ({
  address: "100 SAMPLE",
  zip: "48202",
  saleDate: "2026-06-01",
  price: 50000,
  sqft: 1200,
  condition: "as-is",
  resoldAt: null,
  resoldPrice: null,
  ...o,
});

describe("buyer kind and activity", () => {
  it("tells LLCs, trusts, companies and people apart", () => {
    expect(buyerKind("SAMPLE HOMES LLC")).toBe("llc");
    expect(buyerKind("SAMPLE L L C")).toBe("llc");
    expect(buyerKind("SAMPLE FAMILY TRUST")).toBe("trust");
    expect(buyerKind("SAMPLE PROPERTIES INC")).toBe("corp");
    expect(buyerKind("JOHN SAMPLE")).toBe("person");
  });
  it("needs 2 buys a year for a company and 3 for a person", () => {
    expect(isActiveBuyer("llc", 2)).toBe(true);
    expect(isActiveBuyer("llc", 1)).toBe(false);
    expect(isActiveBuyer("person", 2)).toBe(false);
    expect(isActiveBuyer("person", 3)).toBe(true);
  });
  it("puts prices in tiers", () => {
    expect(tierFor(60000)).toBe("entry");
    expect(tierFor(250000)).toBe("mid");
    expect(tierFor(750000)).toBe("upper");
    expect(tierFor(1_500_000)).toBe("luxury");
  });
});

describe("inferred buy box", () => {
  it("covers 80% of buys with the fewest ZIPs and takes the 10th-90th price band", () => {
    const purchases = [
      ...Array.from({ length: 6 }, (_, i) => buy({ zip: "48230", price: 1_200_000 + i * 200_000, saleDate: `2026-0${i + 1}-15` })),
      buy({ zip: "48236", price: 1_500_000, saleDate: "2026-08-01" }),
      buy({ zip: "48236", price: 1_600_000, saleDate: "2026-09-01" }),
      buy({ zip: "48009", price: 2_500_000, saleDate: "2026-10-01" }),
      buy({ zip: "48009", price: 1_300_000, saleDate: "2026-10-20" }),
    ];
    const box = inferBuyBox(purchases, TODAY);
    expect(box.zips).toEqual(["48230", "48009"]);
    expect(box.tier).toBe("luxury");
    expect(box.priceLow).toBeGreaterThanOrEqual(1_200_000);
    expect(box.priceHigh).toBeLessThanOrEqual(2_500_000);
    expect(box.buys12m).toBe(10);
    expect(box.perQuarter).toBe(2.5);
    expect(box.lastBuy).toBe("2026-10-20");
  });

  it("calls a buyer who resold within a year a flipper", () => {
    const box = inferBuyBox([buy({ saleDate: "2025-03-01", resoldAt: "2025-09-01", resoldPrice: 120000 }), buy({ saleDate: "2026-05-01" })], TODAY);
    expect(box.strategy).toBe("flip");
  });

  it("calls a buyer with year-old buys and no resales a holder", () => {
    const box = inferBuyBox([buy({ saleDate: "2025-01-10" }), buy({ saleDate: "2026-04-01" })], TODAY);
    expect(box.strategy).toBe("hold");
  });

  it("says unknown when every buy is too recent to tell", () => {
    expect(inferBuyBox([buy({ saleDate: "2026-09-01" })], TODAY).strategy).toBe("unknown");
  });

  it("reads condition from the share of as-is buys", () => {
    expect(inferBuyBox([buy({}), buy({}), buy({ condition: "renovated" }), buy({})], TODAY).condition).toBe("as-is");
    expect(inferBuyBox([buy({ condition: "renovated" }), buy({ condition: "renovated" })], TODAY).condition).toBe("renovated");
    expect(inferBuyBox([buy({}), buy({ condition: "renovated" })], TODAY).condition).toBe("mixed");
  });

  it("writes a plain-English card", () => {
    const card = buyBoxCard({
      zips: ["48230"], priceLow: 1_200_000, priceHigh: 2_500_000, medianPrice: 1_600_000, tier: "luxury",
      asIsShare: 1, condition: "as-is", strategy: "hold", perQuarter: 1, lastBuy: "2026-10-15", buys12m: 4,
    });
    expect(card).toBe("Buys about 4 a year in 48230, $1.2M-$2.5M, as-is, holds. Last buy Oct 2026.");
  });
});

describe("buyer profiles from county sales", () => {
  const sales: Sale[] = [
    sale({ address: "1 SAMPLE", saleDate: "2025-02-01", buyer: "SAMPLE HOMES LLC", price: 40000 }),
    // resold by the same buyer 6 months later: a flip
    sale({ address: "1 SAMPLE", saleDate: "2025-08-01", buyer: "JANE SAMPLE", seller: "SAMPLE HOMES, L.L.C.", price: 140000, condition: "renovated" }),
    sale({ address: "2 SAMPLE", saleDate: "2026-03-01", buyer: "SAMPLE HOMES L.L.C.", price: 45000 }),
    sale({ address: "3 SAMPLE", saleDate: "2026-07-01", buyer: "Sample Homes LLC", price: 52000 }),
    // not market sales or not investors: left out
    sale({ address: "4 SAMPLE", saleDate: "2026-07-02", buyer: "OTHER LLC", armsLength: false }),
    sale({ address: "5 SAMPLE", saleDate: "2026-07-03", buyer: "DETROIT LAND BANK AUTHORITY" }),
    sale({ address: "6 SAMPLE", saleDate: "2026-07-04", buyer: "JOHN SAMPLE", condition: "unknown", price: 90000 }),
  ];
  const profiles = buildBuyerProfiles(sales, TODAY);

  it("merges spelling variants of one LLC and finds its resale", () => {
    const p = profiles.find((x) => x.key === "SAMPLE HOMES LLC")!;
    expect(p.buysTotal).toBe(3);
    expect(p.kind).toBe("llc");
    expect(p.active).toBe(true);
    expect(p.box.strategy).toBe("flip");
    expect(p.purchases.find((b) => b.address === "1 SAMPLE")?.resoldPrice).toBe(140000);
  });

  it("leaves out non-market sales and land banks, and a one-home person isn't active", () => {
    expect(profiles.find((x) => x.key === "OTHER LLC")).toBeUndefined();
    expect(profiles.find((x) => /LAND BANK/.test(x.key))).toBeUndefined();
    expect(profiles.find((x) => x.key === "JOHN SAMPLE")?.active).toBe(false);
  });
});

describe("fit to the user's buy box", () => {
  const box = inferBuyBox([buy({ zip: "48230", price: 1_400_000, saleDate: "2026-11-01" }), buy({ zip: "48230", price: 1_800_000, saleDate: "2026-08-01" })], TODAY);

  it("scores ZIP, price and recency with reasons", () => {
    const f = buyerFit(box, { zips: ["48230"], priceMin: 1_000_000, priceMax: 2_000_000 }, TODAY);
    expect(f.score).toBeGreaterThanOrEqual(90);
    expect(f.why[0]).toBe("buys in 48230");
    expect(f.why).toContain("bought in the last 3 months");
  });

  it("scores low when ZIPs and price don't overlap", () => {
    const f = buyerFit(box, { zips: ["48202"], priceMin: 20000, priceMax: 80000 }, TODAY);
    expect(f.score).toBeLessThan(30);
  });
});

describe("research links", () => {
  it("gives the state registry and a web search, and scrapes nothing", () => {
    const links = traceLinks("SAMPLE HOMES LLC", "MI");
    expect(links[0].url).toBe("https://www.michigan.gov/corpentitysearch");
    expect(links[1].url).toContain(encodeURIComponent('"SAMPLE HOMES LLC" real estate'));
  });
});

describe("portfolio deeds", () => {
  it("counts many houses on one deed at one price as one purchase and keeps it out of the price band", () => {
    const sales: Sale[] = [
      ...Array.from({ length: 40 }, (_, i) => sale({ address: `${i + 10} BULK`, saleDate: "2026-05-05", buyer: "SAMPLE PORTFOLIO LLC", price: 150000 })),
      sale({ address: "1 SINGLE", saleDate: "2026-08-01", buyer: "SAMPLE PORTFOLIO LLC", price: 60000 }),
      sale({ address: "2 SINGLE", saleDate: "2026-09-01", buyer: "SAMPLE PORTFOLIO LLC", price: 70000 }),
    ];
    const p = buildBuyerProfiles(sales, TODAY).find((x) => x.key === "SAMPLE PORTFOLIO LLC")!;
    expect(p.buysTotal).toBe(3);
    expect(p.purchases.find((b) => b.address === "10 BULK")?.parcels).toBe(40);
    expect(p.box.priceHigh).toBeLessThanOrEqual(70000);
  });
});

describe("buyer scan quarters", () => {
  it("covers the window in calendar quarters, starting at the exact date", () => {
    const q = quarters("2024-12-09", new Date("2026-12-09T12:00:00Z"));
    expect(q[0]).toEqual({ from: "2024-12-09", to: "2025-01-01", tag: "2024Q4" });
    expect(q[1]).toEqual({ from: "2025-01-01", to: "2025-04-01", tag: "2025Q1" });
    expect(q.at(-1)).toEqual({ from: "2026-10-01", to: "2027-01-01", tag: "2026Q4" });
    expect(q).toHaveLength(9);
    for (let i = 1; i < q.length; i++) expect(q[i].from).toBe(q[i - 1].to);
  });
});

describe("buyer markets", () => {
  it("picks the market from an account's ZIPs", () => {
    expect(buyerMarketFor(["48206", "48204"])).toBe("detroit");
    expect(buyerMarketFor(["60614"])).toBe("cook");
    expect(buyerMarketFor(["48009"])).toBeNull();
    expect(buyerMarketFor([])).toBeNull();
  });
  it("lists Detroit and Cook with their sources", () => {
    expect(BUYER_MARKETS.map((m) => m.key)).toEqual(["detroit", "cook"]);
    expect(BUYER_MARKETS.every((m) => m.source.length > 0)).toBe(true);
  });
});

describe("buyer cleanup", () => {
  it("leaves out relocation firms and land-trust trustees, and reads CORPORATION and PARTNERSHIP as companies", () => {
    expect(buyerKind("CARTUS FINANCIAL CORPORATION")).toBe("corp");
    expect(buyerKind("LPC SCHAUMBURG I LP A DELAWARE LIMITED PARTNERSHIP")).toBe("corp");
    const sale = (buyer: string, d: string): Sale => ({ address: `${d} OAK ST`, zip: "60614", saleDate: d, price: 1_500_000, sqft: null, buyer, seller: "X", armsLength: true, condition: "unknown" });
    const found = buildBuyerProfiles([sale("CARTUS FINANCIAL CORPORATION", "2026-03-01"), sale("CARTUS FINANCIAL CORPORATION", "2026-05-01"), sale("NATIONAL RESIDENTIAL NOMINEE SERVICES INC", "2026-04-01"), sale("NATIONAL RESIDENTIAL NOMINEE SERVICES INC", "2026-06-01"), sale("CHICAGO TITLE LAND TRUST COMPANY", "2026-02-01"), sale("CHICAGO TITLE LAND TRUST COMPANY", "2026-07-01")], new Date("2026-12-09T12:00:00Z"));
    expect(found).toHaveLength(0);
  });
  it("never shows a blank ZIP", () => {
    const p = (zip: string, d: string): BuyerPurchase => ({ address: d, zip, saleDate: d, price: 2_000_000, sqft: null, condition: "unknown", resoldAt: null, resoldPrice: null });
    const box = inferBuyBox([p("", "2026-01-01"), p("60005", "2026-02-01"), p("60062", "2026-03-01")], new Date("2026-12-09T12:00:00Z"));
    expect(box.zips).not.toContain("");
    expect(buyBoxCard(box)).not.toMatch(/in ,/);
  });
});
