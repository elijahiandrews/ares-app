// Who would buy this house: companies that keep buying homes around it, ranked by how well this one fits what they buy.
// Built on the Buyer Engine's rules (who counts as a buyer, what makes one active, how a buy box is read from deeds).
// Graded by hiding six months of company purchases and asking whether the real buyer was on the list
// (`bench/near-buyers.ts`). It is evidence from public deeds: it contacts no one, and nobody here has agreed to buy.
// Import from "@ares/engine/src/nearBuyers", not the engine index, so other function bundles don't change.
import { buildBuyerProfiles, type BuyerProfile } from "./buyerEngine";
import { isBusiness } from "./valuation";
import type { Sale } from "./types";

export interface NearBuyer {
  name: string;
  key: string;
  card: string;
  /** Purchases on record in this ZIP in the last 24 months. */
  inZip: number;
  buys12m: number;
  lastBuy: string;
  /** What they paid, 10th to 90th percentile. */
  low: number;
  high: number;
  /** Does this house's price fall inside what they have paid? Null when its price isn't known. */
  priceFits: boolean | null;
  purchases: { address: string; zip: string; day: string; price: number }[];
}

/** ", an Illinois limited liability company" and the like: how a deed describes the buyer, not its name. */
export const companyName = (s: string) => s.replace(/\s+/g, " ").replace(/(?<=\S)\s*,?\s+an? [a-z ]{0,30}?(limited liability|liability|corporation|company|llc|l\.l\.c)\b.*$/i, "").replace(/\s*,?\s*(as trustee|not individually|a\/k\/a|f\/k\/a|d\/b\/a)\b.*$/i, "").trim();

const DAY = 864e5;
/** How much this buyer looks like this house's buyer: buys close by, at this price, lately. */
function score(b: BuyerProfile, zip: string, price: number | null, today: Date): number {
  const near = b.purchases.filter((p) => p.zip === zip).length, around = b.purchases.filter((p) => p.zip.slice(0, 3) === zip.slice(0, 3)).length;
  const logs = b.purchases.filter((p) => (p.parcels ?? 1) === 1).map((p) => Math.log(p.price)).sort((x, y) => x - y);
  let fit = 1;
  if (price && logs.length) {
    const mid = logs[Math.floor(logs.length / 2)], mean = logs.reduce((s, x) => s + x, 0) / logs.length;
    const spread = logs.length > 2 ? Math.max(0.25, Math.sqrt(logs.reduce((s, x) => s + (x - mean) ** 2, 0) / logs.length)) : 0.45;
    fit = Math.exp(-0.5 * ((Math.log(price) - mid) / spread) ** 2) / spread + 0.02;
  }
  return (near + 0.15 * around + 0.03 * b.buysTotal) * fit * Math.exp(-Math.max(0, today.getTime() - Date.parse(b.box.lastBuy)) / DAY / 180);
}

/** The companies most likely to buy a house in this ZIP at this price. `sales` are 24 months of recorded sales around it. */
export function nearBuyers(house: { zip: string; price: number | null }, sales: Sale[], today = new Date(), most = 10): NearBuyer[] {
  const named = sales.map((s) => ({ ...s, buyer: companyName(s.buyer), seller: companyName(s.seller) })).filter((s) => isBusiness(s.buyer) && !/\btrust\b/i.test(s.buyer));
  return buildBuyerProfiles(named, today).filter((b) => b.active && b.kind !== "person" && b.kind !== "trust")
    .map((b) => ({ b, s: score(b, house.zip, house.price, today) })).sort((x, y) => y.s - x.s || x.b.key.localeCompare(y.b.key)).slice(0, most)
    .map(({ b }) => ({
      name: b.name, key: b.key, card: b.card, inZip: b.purchases.filter((p) => p.zip === house.zip).length, buys12m: b.buys12m, lastBuy: b.box.lastBuy,
      low: b.box.priceLow, high: b.box.priceHigh, priceFits: house.price ? house.price >= b.box.priceLow && house.price <= b.box.priceHigh : null,
      purchases: b.purchases.slice(0, 5).map((p) => ({ address: p.address, zip: p.zip, day: p.saleDate, price: p.price })),
    }));
}

/** Fewer active companies than this in the house's own ZIP: read the ZIPs around it too. */
export const ENOUGH_BUYERS = 8;
