import { describe, expect, it } from "vitest";
import type { Sale, Subject } from "../src/index";
import { nearbyMaxOffer, nearbyPrice } from "../src/nearbyOffer";

const house: Subject = { address: "1 Sample St", zip: "12345", sqft: 1000, lat: 40, lng: -80 };
const today = "2026-12-31";
let n = 0;
const buy = (over: Partial<Sale> = {}): Sale => ({
  address: `${++n} Example Ave`, parcelId: `p${n}`, zip: "12345", saleDate: "2026-12-10", price: 50000 + n, sqft: 1000,
  buyer: "SAMPLE HOMES LLC", seller: "PERSON", armsLength: true, condition: "unknown", lat: 40.001, lng: -80, ...over,
});
const many = (k: number, over: Partial<Sale> = {}) => Array.from({ length: k }, () => buy(over));
/** Fixed-up homes people bought to live in: they set the area's top tier. */
const homes = () => Array.from({ length: 6 }, (_, i) => buy({ buyer: "PERSON", price: 200000 + i }));

describe("max offer from what investors pay nearby", () => {
  it("uses the last month within half a mile when enough sold there", () => {
    const old = Array.from({ length: 8 }, (_, i) => buy({ price: 90000 + i, saleDate: "2026-08-01" }));
    expect(nearbyPrice(house, [...homes(), ...old, ...many(5)], today)).toMatchObject({ price: 50000, months: 1, miles: 0.5, basis: "companies" });
  });
  it("widens one step at a time and says how far it went", () => {
    expect(nearbyPrice(house, [...homes(), ...many(2), ...many(3, { saleDate: "2026-11-01" })], today)).toMatchObject({ months: 3, miles: 0.5 });
    expect(nearbyPrice(house, [...homes(), ...many(5, { saleDate: "2026-02-01", lat: 40.012 })], today)).toMatchObject({ months: 12, miles: 1 });
  });
  it("leaves out company purchases at the fixed-up price level", () => {
    const fixed = Array.from({ length: 4 }, (_, i) => buy({ price: 190000 + i }));
    expect(nearbyPrice(house, [...homes(), ...fixed, ...many(5)], today)!.comps.every((c) => c.price < 60000)).toBe(true);
  });
  it("reads the low end of every sale where buyers aren't named, and says so", () => {
    const hidden = [...homes(), ...many(6)].map((s) => ({ ...s, buyer: "" }));
    const got = nearbyPrice(house, hidden, today)!;
    expect(got).toMatchObject({ basis: "low-end", price: 50000 });
  });
  it("says nothing when too little sold, and never looks past today", () => {
    expect(nearbyPrice(house, many(4), today)).toBeNull();
    expect(nearbyPrice(house, many(9, { saleDate: "2027-01-02" }), today)).toBeNull();
    expect(nearbyPrice({ ...house, lat: null, lng: null }, many(9), today)).toBeNull();
  });
  it("takes a wholesaler's fee off, and can be held under a ceiling", () => {
    expect(nearbyMaxOffer(62000)).toEqual({ maxOffer: 62000, held: false });
    expect(nearbyMaxOffer(62000, 10000)).toEqual({ maxOffer: 52000, held: false });
    expect(nearbyMaxOffer(62000, 0, 37000)).toEqual({ maxOffer: 37000, held: true });
    expect(nearbyMaxOffer(62000, 0, -5000)).toEqual({ maxOffer: 0, held: true });
  });
});
