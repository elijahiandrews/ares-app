import { describe, expect, it } from "vitest";
import { answer, boxFromProfile, offerFromShared, sharedFromAnswer } from "../src";
import { leadVerdict, pricedLine } from "../src/agents";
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
const sales: Sale[] = [
  sale({ price: 128000 }),
  sale({ price: 136000 }),
  sale({ price: 160000 }),
  sale({ price: 41000, buyer: "TEST HOMES LLC", seller: "A PERSON", condition: "as-is" }),
  sale({ price: 38000, buyer: "TEST HOMES LLC", seller: "B PERSON", condition: "as-is" }),
];
const subjects: Subject[] = [
  { address: "303 TEST", zip: "48202", sqft: 1637, yearBuilt: 1909 },
  { address: "12 TEST", zip: "48202", sqft: 980, yearBuilt: 1962 },
  { address: "9 TEST", zip: "48202", sqft: 4200 },
];
const boxes = [
  boxFromProfile({ mode: "investor", buyer_percent_of_arv: 0.7, min_fee: 5500 }),
  boxFromProfile({ mode: "investor", buyer_percent_of_arv: 0.65, min_fee: 0, rehab_medium: 55, price_max: 60000 }),
  boxFromProfile({ mode: "investor", buyer_percent_of_arv: 0.75, min_fee: 12000 }, "heavy"),
  boxFromProfile({ mode: "homebuyer", max_budget: 90000, sqft_min: 1000 }),
  boxFromProfile({ mode: "homebuyer" }, "light"),
];

describe("shared values (each house priced once, every account applies its own buy box)", () => {
  it("gives the same repairs, max offer, fit and feed line as a full valuation", () => {
    for (const subject of subjects) {
      // the shared value comes from whichever account priced it first, with any buy box
      const shared = sharedFromAnswer(answer(subject, sales, boxes[0]));
      for (const box of boxes) {
        const full = answer(subject, sales, box);
        const quick = offerFromShared(shared, box);
        const verdict = leadVerdict(full, box);
        expect(quick.rehab).toBe(full.offer.rehab);
        expect(quick.maxOffer).toBe(full.offer.maxOffer);
        expect(quick.fee).toBe(full.offer.fee);
        expect(quick.fits).toBe(verdict.fits);
        expect(quick.why).toBe(verdict.why);
        expect(quick.line).toBe(pricedLine(subject.address, full));
      }
    }
  });

  it("keeps only box-free facts in the shared value", () => {
    const a = answer(subjects[0], sales, boxes[0]);
    const b = answer(subjects[0], sales, boxes[3]);
    const pick = (v: ReturnType<typeof sharedFromAnswer>) => ({ ...v, buyersNearby: 0, topBuyer: null });
    expect(pick(sharedFromAnswer(a))).toEqual(pick(sharedFromAnswer(b)));
    expect(sharedFromAnswer(a).comps).toBe(3);
  });
});
