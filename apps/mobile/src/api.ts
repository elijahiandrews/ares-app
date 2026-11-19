import { answer, type BuyBox, type DealAnswer, type Sale } from "@ares/engine";

/**
 * Where the app gets its three answers.
 * Tonight: a built-in DEMO so the screen works end to end.
 * Next: call the A.R.E.S. cloud service, which pulls live Detroit county sales
 * (packages/engine/src/sources/detroit.ts) and the user's buy box from Supabase.
 */
export const DEMO_MODE = true;

const demoBox: BuyBox = { strategy: "wholesale", buyerPercentOfArv: 0.7, minFee: 10000 };

// Illustrative sales for the demo only. Not real county records.
const demoSales: Sale[] = [
  { address: "445 CHANDLER", zip: "48202", saleDate: "2026-07-02", price: 230000, sqft: 1797, buyer: "END BUYER", seller: "FLIP CO LLC", armsLength: true, condition: "renovated" },
  { address: "550 MOUNT VERNON", zip: "48202", saleDate: "2026-06-11", price: 249000, sqft: 1841, buyer: "END BUYER", seller: "REHAB CO LLC", armsLength: true, condition: "renovated" },
  { address: "532 E EUCLID", zip: "48202", saleDate: "2026-05-20", price: 235000, sqft: 1500, buyer: "END BUYER", seller: "HOMES LLC", armsLength: true, condition: "renovated" },
  { address: "276 MARSTON", zip: "48202", saleDate: "2026-05-14", price: 76000, sqft: 1800, buyer: "SAMPLE INVESTOR ONE LLC", seller: "OWNER", armsLength: true, condition: "as-is" },
  { address: "300 MELBOURNE", zip: "48202", saleDate: "2026-08-20", price: 100000, sqft: 2450, buyer: "SAMPLE INVESTOR TWO LLC", seller: "OWNER", armsLength: true, condition: "as-is" },
  { address: "141 BLAINE", zip: "48202", saleDate: "2025-12-03", price: 130000, sqft: 2200, buyer: "SAMPLE INVESTOR THREE LLC", seller: "OWNER", armsLength: true, condition: "as-is" },
];

export async function lookup(address: string): Promise<DealAnswer> {
  if (!address.trim()) throw new Error("Type an address first.");
  // demo: every address is treated as a 1,637 sq ft house in 48202
  return answer({ address: address.trim().toUpperCase(), zip: "48202", sqft: 1637, yearBuilt: 1909 }, demoSales, demoBox);
}
