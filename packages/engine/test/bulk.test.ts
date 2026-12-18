import { describe, expect, it } from "vitest";
import { answer, boxFromProfile, bulkResult, parseAddressList, sortBulk, PRO_BULK_ROWS, type Sale } from "../src";

// Synthetic sales for checking the math. Not real records.
const sale = (o: Partial<Sale>): Sale => ({
  address: "1 TEST ST", zip: "48202", saleDate: "2026-06-01", price: 100000, sqft: 1000,
  buyer: "SOMEONE", seller: "FLIPPER LLC", armsLength: true, condition: "renovated", ...o,
});
const sales: Sale[] = [sale({ price: 128000 }), sale({ price: 136000 }), sale({ price: 160000 })];

describe("bulk analyze: reading the list", () => {
  it("takes pasted lines, CSV rows and spreadsheet rows, with or without a ZIP", () => {
    const { rows, skipped } = parseAddressList(
      [
        "Address,City,State,Zip",
        "123 Main St, Detroit, MI 48202",
        '"456 Oak Ave, Unit 2",Detroit,MI,48207',
        "789 Elm St\tDetroit\tMI\t48214",
        "1010 Pine 48221-1234",
        "22 Birch St",
        "",
        "not an address",
      ].join("\n"),
    );
    expect(rows).toEqual([
      { address: "123 Main St", zip: "48202" },
      { address: "456 Oak Ave, Unit 2", zip: "48207" },
      { address: "789 Elm St", zip: "48214" },
      { address: "1010 Pine", zip: "48221" },
      { address: "22 Birch St", zip: null },
    ]);
    expect(skipped).toBe(1);
  });
  it("drops repeats and keeps at most the plan's rows", () => {
    const text = ["10 A St 48202", "10 a st 48202", "11 A St 48202", "12 A St 48202"].join("\r\n");
    expect(parseAddressList(text)).toEqual({ rows: [{ address: "10 A St", zip: "48202" }, { address: "11 A St", zip: "48202" }, { address: "12 A St", zip: "48202" }], skipped: 1, over: 0 });
    const capped = parseAddressList(text, 2);
    expect(capped.rows).toHaveLength(2);
    expect(capped.over).toBe(1);
    expect(PRO_BULK_ROWS).toBe(500);
  });
  it("strips the city typed without commas", () => {
    expect(parseAddressList("303 Marston Detroit MI 48202").rows).toEqual([{ address: "303 Marston", zip: "48202" }]);
  });
});

describe("bulk analyze: one row per house", () => {
  it("matches a single analysis: value, repairs, max offer, fee and verdict", () => {
    const box = boxFromProfile({ mode: "wholesaler", buyer_percent_of_arv: 0.7, min_fee: 10000 });
    const a = answer({ address: "303 TEST", zip: "48202", sqft: 1200, yearBuilt: 1925 }, sales, box);
    const r = bulkResult(a);
    expect(r.lowArv).toBe(a.valuation.lowArv);
    expect(r.highArv).toBe(a.valuation.highArv);
    expect(r.rehab).toBe(a.offer.rehab);
    expect(r.maxOffer).toBe(a.offer.maxOffer);
    expect(r.fee).toBe(a.offer.fee);
    expect(r.comps).toBe(a.valuation.renovatedComps.length);
    expect(["GO", "VERIFY", "PASS"]).toContain(r.verdict);
  });
  it("sorts GO first, then the highest max offer; unfinished rows last", () => {
    const row = (verdict: "GO" | "VERIFY" | "PASS", maxOffer: number) => ({ status: "done", result: { verdict, maxOffer } as never });
    const out = sortBulk([row("PASS", 0), { status: "queued", result: null }, row("GO", 20000), row("VERIFY", 90000), row("GO", 45000)]);
    expect(out.map((x) => (x.result ? `${(x.result as { verdict: string }).verdict}${(x.result as { maxOffer: number }).maxOffer}` : "wait"))).toEqual(["GO45000", "GO20000", "VERIFY90000", "PASS0", "wait"]);
  });
});
