/**
 * What the county published about one property, for places where a house can't be valued yet. Facts only: anything the
 * county left out is null and shown as "not on file". The county's own value is a tax figure, never an estimate of price.
 */
import { streetOf } from "./addressSearch";
import { coverageFor, stateForZip } from "./coverage";
import { marketParcelSignals } from "./marketLeads";
import type { SaleAnswer } from "./lastSales";
import type { Signal } from "./sources/detroitLeads";

export interface CountyRecord {
  /** Finds this record again: "p|<market>|<parcel id>" or "d|<market>|<deal key>|<n>". */
  ref: string;
  address: string;
  zip: string;
  state: string | null;
  parcelId: string | null;
  owner: string | null;
  mailing: string | null;
  signals: Signal[];
  kind: string | null;
  yearBuilt: number | null;
  sqft: number | null;
  beds: number | null;
  baths: number | null;
  acres: number | null;
  countyValue: number | null;
  countyValueSource: string | null;
  lastSale: { date: string; price: number | null; buyer: string | null } | null;
  location: { lat: number; lng: number } | null;
  asOf: string | null;
  /** Why there's no fixed-up value or max offer here. */
  why: string;
  /** Set when the house was found live, outside the loaded county files (`_shared/anyHouse.ts`). */
  city?: string | null;
  county?: string | null;
  building?: Building | null;
  /** What says this house exists. "census" is a street and a range of numbers only: say so. */
  confirmedBy?: "parcel" | "nad" | "fema" | "building" | "census";
  /** What recorded sales say it would sell for (`lastSales.ts`), with the last sales on its street. Not a fixed-up value. */
  fromSales?: (SaleAnswer & { source: string }) | null;
  /** What it would probably sell for as it stands, only where that was tested (`recordEstimate.ts`). Never a max offer. */
  estimate?: { low: number; mid: number; high: number; /** Recorded sales in this ZIP behind it. */ areaSales: number; asOf: string; /** Middle miss on sales it hadn't seen, 0.12 = 12%. */ typicalMiss: number; /** The year of the county value it starts from, when that isn't the newest. */ valueYear?: number } | null;
}

/** A building seen from the air: the ground it covers, which isn't its living area. */
export interface Building { footprint: number; use: string | null }

const num = (v: unknown) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v) : null);
const text = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);
const NOT_NAMED = /not published|no owner name/i;
/** "RESIDENTIAL-IMPROVED" -> "Residential, improved" */
const plain = (k: string | null) => (k ? k.toLowerCase().replace(/-/g, ", ").replace(/^./, (c) => c.toUpperCase()) : null);

export function whyNoValue(zip: string, state: string | null): string {
  const c = coverageFor(zip || "00000");
  const st = c.state ?? state;
  const base = zip ? c.why.replace(/\s*(Until then, )?VERIFY[^.]*\.\s*$/, "").replace(/ isn't mapped yet \(Atlas adds a state a night\)\.?$/, "'s sale prices aren't loaded yet.") : "";
  return base || `${st ?? "This area"}'s sale prices aren't loaded yet.`;
}

type Row = Record<string, unknown>;
const place = (d: Row) => (num(d.lat) && Number.isFinite(Number(d.lng)) && Number(d.lng) !== 0 ? { lat: Number(d.lat), lng: Number(d.lng) } : null);

/** A `market_parcels` row as a record. */
export function recordFromParcel(row: { market: string; parcel_id: string; owner: string | null; zip: string | null; use_kind: string | null; year_built: number | null; data: Row; source_as_of: string | null }, today = new Date()): CountyRecord {
  const d = row.data, zip = (row.zip ?? "").slice(0, 5), state = text(d.marketState) ?? stateForZip(zip);
  const owner = text(row.owner), mailing = text(d.mailing), saleDate = text(d.lastSaleDate);
  return {
    ref: `p|${row.market}|${row.parcel_id}`, address: streetOf(text(d.address) ?? ""), zip, state, parcelId: row.parcel_id,
    owner: owner && !NOT_NAMED.test(owner) ? owner : null, mailing,
    signals: marketParcelSignals({ parcelId: row.parcel_id, address: text(d.address) ?? "", zip, owner, mailing, ownerState: text(d.ownerState), propertyClass: row.use_kind, marketState: state, lastSaleDate: saleDate, lat: null, lng: null }, today),
    kind: plain(text(row.use_kind) ?? text(d.propertyClass)), yearBuilt: num(row.year_built ?? d.yearBuilt), sqft: num(d.livingSqft), beds: num(d.beds), baths: num(d.baths), acres: num(d.acres),
    countyValue: num(d.marketValue), countyValueSource: text(d.marketValueSource),
    lastSale: saleDate ? { date: saleDate.slice(0, 10), price: num(d.lastSalePrice), buyer: null } : null,
    location: place(d), asOf: row.source_as_of, why: whyNoValue(zip, state),
  };
}

/** A real address with no county property record on file: where it is, the building on it, and nothing guessed. */
export function recordFromAddress(a: { address: string; zip: string; state: string | null; city: string | null; county: string | null; lat: number; lng: number; building: Building | null; confirmedBy: NonNullable<CountyRecord["confirmedBy"]> }): CountyRecord {
  return {
    ref: `a|${a.zip}|${a.address}`, address: a.address, zip: a.zip, state: a.state, parcelId: null, owner: null, mailing: null, signals: [],
    kind: a.building?.use ?? null, yearBuilt: null, sqft: null, beds: null, baths: null, acres: null, countyValue: null, countyValueSource: null, lastSale: null,
    location: { lat: a.lat, lng: a.lng }, asOf: null, why: whyNoValue(a.zip, a.state), city: a.city, county: a.county, building: a.building, confirmedBy: a.confirmedBy,
  };
}

/** One address on a recorded sale (`market_deals`) as a record. A price that covered several properties is not this one's. */
export function recordFromDeal(row: { market: string; deal_key: string; sale_date: string; price: number; buyer: string | null; zip: string | null; data: Row; source_as_of: string | null }, address: string, n: number, state: string | null): CountyRecord {
  const zip = (row.zip ?? "").slice(0, 5), st = state ?? stateForZip(zip);
  const many = Array.isArray(row.data.addresses) && row.data.addresses.length > 1;
  return {
    ref: `d|${row.market}|${row.deal_key}|${n}`, address: streetOf(address), zip, state: st, parcelId: null, owner: null, mailing: null, signals: [],
    kind: plain(text(row.data.propertyClass)), yearBuilt: null, sqft: null, beds: null, baths: null, acres: null, countyValue: null, countyValueSource: null,
    lastSale: { date: String(row.sale_date).slice(0, 10), price: many ? null : num(row.price), buyer: text(row.buyer) },
    location: many ? null : place(row.data), asOf: row.source_as_of, why: whyNoValue(zip, st),
  };
}
