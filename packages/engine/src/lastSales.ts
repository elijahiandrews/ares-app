// What a house is worth from recorded sales alone (Elijah, 2026-12-27: "we need to be able to value every house based on
// the last sales"), for places where no house size is published. Two witnesses, both dated public sales:
//   1. the house's own last sale, moved to today with the state's house price index (FHFA);
//   2. the last sales on its street, closest houses first, moved the same way.
// Each is trusted by how far it missed on real sales; together they give a middle and a range. Where the street's own
// prices don't agree and the house hasn't sold, there is no number, and `why` says so.
//
// It is NOT a county-verified value: it is what the house would sell for as it stands, not fixed up. No max offer,
// verdict, lead or deal is made from it. The limits below were set on Illinois sales of 2025 and graded on 2026
// (`bench/last-sales.ts`). A place is used only when it is in `SALE_VALUE_PLACES` with its grade.
// Import from "@ares/engine/src/lastSales", not the engine index, so other function bundles don't change.
import { keyOf, readAddress } from "./addressSearch";
import { STATE_INDEX, STATE_INDEX_START } from "./stateIndex";

export interface RecordedSale {
  address: string;
  zip: string;
  /** YYYY-MM-DD */
  day: string;
  price: number;
  /** A market sale of one property (no family deed, auction, bank sale or bundle). Others never price anything. */
  market: boolean;
  /** The parcel, when the file has it: two flats at one address are two homes. */
  parcel?: string;
}

/** Where this may be shown, and how it did on sales it hadn't seen. */
export const SALE_VALUE_PLACES = {
  // 65,746 homes sold in 2026, each valued from what was recorded before it: typical miss 9.1%, low figure 15%+ over the
  // real price on 5.9% (Detroit's live bar: 18.1% and 18.7%); all 26 counties with 200+ graded homes pass. It gives a
  // number for 44% of homes and says why for the rest.
  IL: { source: "Illinois Department of Revenue sale declarations (MyDec)", grade: { homes: 65746, medianError: 0.091, lowOver15: 0.059 } },
} as const;
export const saleValueState = (state: string | null | undefined): keyof typeof SALE_VALUE_PLACES | null => (state && state in SALE_VALUE_PLACES ? (state as keyof typeof SALE_VALUE_PLACES) : null);

export const SALE_VALUE = {
  /** Street sales: this many at most, this many at least, no older than this. */
  k: 8, min: 3, streetDays: 1095,
  /** Below this a price is a token amount, a lot or a shell. */
  floor: 20_000,
  /** A house resold within a year was nearly always fixed up in between: its own price says nothing about today's. */
  ownMinDays: 365,
  /** Own sales under this were mostly wrecks: they missed by twice as much as the rest. */
  ownFloor: 50_000,
  /** Widest doubt (log points) that still gets a number. */
  maxDoubt: 0.24,
  /** The range is the middle, this many doubts either side. */
  range: 1.1,
  /** Homes worth less than this sell for anything from a shell to a rehab: they missed by 27% on 2025's sales, so no number. */
  minValue: 100_000,
  /** This far under its street, a house was bought cheap. */
  cheap: 0.25,
} as const;

export interface SaleValue {
  low: number;
  mid: number;
  high: number;
  /** The house's own last market sale, when it priced this. */
  own: { day: string; price: number; now: number } | null;
  /** The street's middle price today, and how many sales it is read from (`near`). */
  street: { now: number; sales: number } | null;
  /** The house last sold this share under what its street sells for (0.35 = 35% under), or null. */
  boughtUnder: number | null;
}
export interface NearSale { address: string; day: string; price: number }
/** `near`: the last sales on the street, closest houses first. Shown whether or not they add up to a value. */
export type SaleAnswer = ({ value: SaleValue; why: null } | { value: null; why: string }) & { near: NearSale[]; last: { day: string; price: number } | null };

const DAY = 864e5, day = (d: string) => Date.parse(d.slice(0, 10)) / DAY;
const quantile = (xs: number[], q: number) => { const s = [...xs].sort((a, b) => a - b), i = (s.length - 1) * q, f = Math.floor(i); return s[f] + (s[Math.min(f + 1, s.length - 1)] - s[f]) * (i - f); };
const quarterOf = (d: string) => (Number(d.slice(0, 4)) - STATE_INDEX_START) * 4 + Math.floor((Number(d.slice(5, 7)) - 1) / 3);

/** The index for a date, held at the last quarter out; `lag` quarters back when only what was published then may be used. */
export function indexAt(state: string, d: string, lag = 0): number | null {
  const xs = STATE_INDEX[state], q = quarterOf(d) - lag;
  return xs && q >= 0 ? xs[Math.min(q, xs.length - 1)] : null;
}

/** Same street, forgiving a direction or suffix one of the records leaves out. */
const sameStreet = (a: ReturnType<typeof keyOf>, b: ReturnType<typeof keyOf>) =>
  a.name.join(" ") === b.name.join(" ") && (!a.dir || !b.dir || a.dir === b.dir) && (!a.suffix || !b.suffix || a.suffix === b.suffix);
const block = (n: string) => Number(n.match(/\d+/g)?.at(-1) ?? NaN);
const round = (n: number) => { const step = n >= 200_000 ? 5000 : 1000; return Math.round(n / step) * step; };

/** How far off a house's own last sale was after this many years, in log points (Illinois, 2025). */
const ownDoubt = (years: number, price: number) => (price < 100_000 ? 0.31 : years < 2 ? 0.21 : years < 6 ? 0.147 : years < 9 ? 0.17 : 0.23);
/** How far off the street was when its prices spread this much between the quarter marks. */
const streetDoubt = (spread: number) => Math.hypot(0.095, 1.05 * spread);

/**
 * `asOf` and `lag` are for grading: sales from `asOf` on are ignored, and the index is read as it stood then.
 */
export function valueFromSales(state: string, house: { address: string; zip: string; parcel?: string }, all: RecordedSale[], asOf: string, lag = 0): SaleAnswer {
  const t = readAddress(house.address), me = keyOf(t.line, t.unit), now = indexAt(state, asOf, lag), today = day(asOf);
  if (!me.number || !me.name.length || !now) return { value: null, near: [], last: null, why: "This address can't be matched to recorded sales." };
  // the price of a sale, in today's money
  const here = all.filter((s) => s.market && s.price >= SALE_VALUE.floor && s.zip === house.zip && day(s.day) < today)
    .map((s) => ({ s, k: keyOf(readAddress(s.address).line, readAddress(s.address).unit), then: indexAt(state, s.day) }))
    .filter((r) => r.then && sameStreet(me, r.k)).map((r) => ({ ...r, now: (r.s.price * now) / r.then! }));
  const mine = here.filter((r) => (house.parcel && r.s.parcel ? r.s.parcel === house.parcel : r.k.number === me.number && r.k.unit === me.unit));
  // several homes at this number: which one sold can't be told from the address
  const homes = new Set(mine.map((r) => r.s.parcel).filter(Boolean));
  const last = homes.size > 1 ? null : mine.sort((a, b) => b.s.day.localeCompare(a.s.day))[0] ?? null;

  const near = here.filter((r) => !mine.includes(r) && today - day(r.s.day) <= SALE_VALUE.streetDays && today - day(r.s.day) >= 14)
    .map((r) => ({ ...r, off: Math.floor(Math.abs(block(r.k.number) - block(me.number)) / 100) || 0 }))
    .sort((a, b) => a.off - b.off || b.s.day.localeCompare(a.s.day)).slice(0, SALE_VALUE.k);
  const facts = { near: near.map((r) => ({ address: r.s.address, day: r.s.day, price: r.s.price })), last: last ? { day: last.s.day, price: last.s.price } : null };
  const no = (why: string): SaleAnswer => ({ value: null, why, ...facts });
  const logs = near.map((r) => Math.log(r.now));
  const st = near.length >= SALE_VALUE.min ? { at: quantile(logs, 0.5), doubt: streetDoubt(quantile(logs, 0.75) - quantile(logs, 0.25)) } : null;

  const age = last ? today - day(last.s.day) : 0;
  const own = last && age >= SALE_VALUE.ownMinDays && last.s.price >= SALE_VALUE.ownFloor ? { at: Math.log(last.now), doubt: ownDoubt(age / 365.25, last.s.price) } : null;
  if (!own && !st) return no(last ? `It last sold for $${last.s.price.toLocaleString("en-US")} on ${last.s.day}, and too few homes on its street have sold to say more.` : "Too few homes on this street have sold in three years to say what it's worth.");

  const parts = [own, st].filter((x): x is NonNullable<typeof x> => !!x), w = parts.map((p) => 1 / p.doubt ** 2), sum = w[0] + (w[1] ?? 0);
  const at = parts.reduce((s, p, i) => s + p.at * w[i], 0) / sum;
  // two witnesses that disagree are both less sure than they look
  const apart = own && st ? own.at - st.at : 0;
  const doubt = Math.hypot(Math.sqrt(1 / sum), apart / 3);
  if (doubt > SALE_VALUE.maxDoubt) return no(own && st ? "Its own last sale and its street's sales point to very different prices." : own ? "Its last sale is too old or too low to say what it's worth today." : "Homes on this street sell for very different prices, so the street can't price this one.");
  if (Math.exp(at) < SALE_VALUE.minValue) return no("Homes at this price sell for anything from a shell to a finished house, so recorded sales alone can't price it.");
  const under = own && st && st.doubt <= SALE_VALUE.maxDoubt ? 1 - Math.exp(apart) : 0;
  return {
    why: null, ...facts,
    value: {
      low: round(Math.exp(at - SALE_VALUE.range * doubt)), mid: round(Math.exp(at)), high: round(Math.exp(at + SALE_VALUE.range * doubt)),
      own: own ? { day: last!.s.day, price: last!.s.price, now: round(last!.now) } : null,
      street: st ? { now: round(Math.exp(st.at)), sales: near.length } : null,
      boughtUnder: under >= SALE_VALUE.cheap ? Math.round(under * 100) / 100 : null,
    },
  };
}
