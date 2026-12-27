// The prediction ledger, nationwide (Yasuke Spec §2b, step 1; Elijah, 2026-12-27: "saved values need to be the united
// states as a whole. not just detroit houses"). Every house bought in the last 12 months, in every place whose loaded sales
// have prices and sizes, gets one saved prediction: what it should resell for fixed up, from the live value method. Those
// houses are the ones most likely to resell, and the sales loaded every night are what grades them.
//
// Saved for grading only. No screen, lead, max offer or agent reads it, so places that haven't passed the accuracy test
// (`AUTO_MARKETS`) are included: this is how they get one. Import from here, not the engine index.
import { AUTO_MARKETS } from "./autoValues";
import { boxAround } from "./markets";
import { fitPriceIndex } from "./priceIndex";
import type { HouseFacts, Sale } from "./types";
import { valueFromSales } from "./valuation";

/** One row of `prediction_work()` (migration 0074): p parcel, d date, pr price, s size, a arm's length, b/v buyer/seller is a business. */
export interface WorkSale { p: string; d: string; pr: number; s: number | null; lat: number | null; lng: number | null; a: boolean; b: boolean; v: boolean; f: HouseFacts | null }
export interface PredictionWork {
  market: string;
  area: string;
  /** Comps must be the same kind of house (Florida, New York City: `facts.style`). */
  same_kind: boolean;
  /** Each house's purchase, the sale the prediction follows. */
  houses: WorkSale[];
  sales: WorkSale[];
}
export interface HousePrediction { parcel_id: string; bought: string; low: number; mid: number; basis: { paid: number; comps: number; spread?: number; flipShare?: number; newestSale: string } }

const toSale = (w: WorkSale, area: string): Sale => ({
  // the area stands in for the ZIP on both sides (New Jersey's file has towns, not ZIPs)
  address: w.p, zip: area, saleDate: w.d, price: Number(w.pr), sqft: w.s == null ? null : Number(w.s), buyer: w.b ? "BUSINESS LLC" : "PERSON", seller: w.v ? "BUSINESS LLC" : "PERSON",
  armsLength: w.a, condition: "unknown", lat: w.lat, lng: w.lng, parcelId: w.p, facts: w.f ?? undefined,
});
const kind = (f: HouseFacts | null | undefined) => (f as { style?: string } | null | undefined)?.style ?? "";

/** Predict one batch. A house the method itself calls thin, or with nothing to compare to, gets no prediction. */
export function predictHomes(w: PredictionWork): HousePrediction[] {
  const opts = AUTO_MARKETS.find((m) => m.id === w.market)?.value ?? { lowCushion: 0.15 };
  const sales = w.sales.map((s) => toSale(s, w.area));
  const pools = new Map<string, { sales: Sale[]; index: ReturnType<typeof fitPriceIndex> }>();
  const poolFor = (k: string) => {
    if (!pools.has(k)) {
      const list = w.same_kind ? sales.filter((s) => kind(s.facts) === k) : sales;
      pools.set(k, { sales: list, index: fitPriceIndex(list, {}) });
    }
    return pools.get(k)!;
  };
  const out: HousePrediction[] = [];
  for (const h of w.houses) {
    const sqft = Number(h.s);
    if (!(sqft > 0)) continue;
    const pool = poolFor(w.same_kind ? kind(h.f) : "");
    const box = h.lat != null && h.lng != null ? boxAround(h.lat, h.lng, 1.6) : null;
    // never its own sale as a comp for itself
    const near = pool.sales.filter((s) => s.parcelId !== h.p && (!box || s.lat == null || s.lng == null || (s.lat >= box.minLat && s.lat <= box.maxLat && s.lng >= box.minLng && s.lng <= box.maxLng)));
    let v;
    try {
      v = valueFromSales({ address: h.p, zip: w.area, sqft, yearBuilt: h.f?.yearBuilt ?? undefined, lat: h.lat, lng: h.lng, facts: h.f ?? undefined }, near, { ...opts, index: pool.index });
    } catch (e) {
      if (/No renovated county sales/.test(String(e))) continue;
      throw e;
    }
    if (v.confidence !== "county-verified" || !(v.highArv > 0)) continue;
    const newestSale = near.reduce((d, s) => (s.armsLength && s.saleDate > d ? s.saleDate : d), "");
    out.push({ parcel_id: h.p, bought: h.d, low: v.lowArv, mid: v.highArv, basis: { paid: Math.round(Number(h.pr)), comps: v.renovatedComps.length, spread: v.spread, flipShare: v.flipShare, newestSale } });
  }
  return out;
}
