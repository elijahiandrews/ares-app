import { answer } from "../../packages/engine/src/index";
// Sample data only: invented streets ("Sample ..."), invented buyers, made-up sales.
let seed = 7; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
const subj = { address: "1450 SAMPLE AVE", zip: "48202", sqft: 1680, yearBuilt: 1924, beds: 4, baths: 2, lat: 42.3712, lng: -83.0852 };
const streets = ["SAMPLE ST", "SAMPLE CT", "SAMPLE PL", "SAMPLE BLVD", "SAMPLE DR", "SAMPLE LN"];
const buyers = ["SAMPLE HOMES LLC", "DEMO HOLDINGS LLC", "EXAMPLE PROPERTIES LLC", "PLACEHOLDER CAPITAL LLC", "SAMPLE RENOVATIONS LLC"];
const sales: any[] = [];
for (let i = 0; i < 24; i++) {
  const sq = 1300 + Math.round(rnd() * 700);
  const d = new Date(2026, 11, 1); d.setDate(d.getDate() - Math.round(rnd() * 320));
  sales.push({ address: `${100 + Math.round(rnd() * 9800)} ${streets[i % 6]}`, zip: "48202", saleDate: d.toISOString().slice(0, 10), price: Math.round((sq * (150 + rnd() * 40)) / 500) * 500, sqft: sq, buyer: `SAMPLE OWNER ${i + 1}`, seller: buyers[i % 5], armsLength: true, condition: "renovated", lat: subj.lat + (rnd() - 0.5) * 0.02, lng: subj.lng + (rnd() - 0.5) * 0.03 });
}
for (let i = 0; i < 18; i++) {
  const sq = 1300 + Math.round(rnd() * 700);
  const d = new Date(2026, 11, 1); d.setDate(d.getDate() - Math.round(rnd() * 320));
  sales.push({ address: `${100 + Math.round(rnd() * 9800)} ${streets[(i + 3) % 6]}`, zip: "48202", saleDate: d.toISOString().slice(0, 10), price: Math.round((sq * (62 + rnd() * 20)) / 500) * 500, sqft: sq, buyer: buyers[i % 5], seller: `SAMPLE SELLER ${i + 1}`, armsLength: true, condition: "as-is", lat: subj.lat + (rnd() - 0.5) * 0.02, lng: subj.lng + (rnd() - 0.5) * 0.03 });
}
const box = { strategy: "flip" as const, mode: "investor" as const, buyerPercentOfArv: 0.7, minFee: 10000, rehabPerSqft: 40, rehabLevel: "medium" as const, priceMin: 20000, priceMax: 150000 };
const a = answer(subj as any, sales, box, new Date(2026, 11, 5));
console.log(JSON.stringify({ ...a, source: "City of Detroit county records", parcelId: "SAMPLE-0001", location: { lat: subj.lat, lng: subj.lng } }));
