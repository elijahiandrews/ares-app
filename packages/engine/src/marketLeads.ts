/**
 * SCOUT outside Detroit: off-market leads from the parcel records already loaded into `market_parcels`
 * (Cook, Florida, DeKalb, and any county a loader adds). Same signals and points as Detroit's Scout; only what the
 * county file shows counts.
 *
 * Detroit counts a missing sale date as long held. That can't carry over: Cook's and DeKalb's parcel files publish no
 * sale date at all, and Florida's only for about a quarter of its parcels, so "long held" would be a guess. Here it is
 * judged house by house: a house whose file shows a sale date gets Detroit's rule (long held when that sale is 15+
 * years old; two signals, score 4+). A house with no sale date on file never counts as long held, and an out-of-state
 * owner alone qualifies it (score 3+): the strongest signal its record does show.
 *
 * Some counties hide owner names and print only the street line of the owner's mailing address (Oakland, MI). There a
 * house needs two signals too: its mail goes somewhere else, and that same address gets the mail for 2 to 9 houses in
 * the ZIP (`several_homes`). It says where the mail goes, not who owns it. 10 or more is left out: in Oakland's file
 * those addresses are mostly builders, managers and public offices.
 */
import { clean, NOT_PRIVATE, scoreSignals, type ScoutLead, type Signal } from "./sources/detroitLeads";

/** The parcel fields Scout reads (a slice of `LandParcel`, as stored in `market_parcels`). */
export interface MarketParcelRow {
  parcelId: string;
  address: string;
  zip: string;
  owner: string | null;
  mailing: string | null;
  ownerState: string | null;
  propertyClass: string | null;
  marketState: string | null;
  lastSaleDate: string | null;
  lat: number | null;
  lng: number | null;
  /** False when the county shows no building on it. */
  improved?: boolean | null;
}

export const LEAD_MIN_SCORE = { withSaleDates: 4, withoutSaleDates: 3 } as const;

/** What the loaders store when a county publishes no owner name. Never contains COUNTY, CITY or STATE (`NOT_PRIVATE`). */
export const NO_OWNER_NAME = "Owner name not published";
/** Mailing addresses that are plainly a public office. */
const PUBLIC_OFFICE = /\b(PUBLIC WORKS|CIVIC CENTER|CITY HALL|TOWNSHIP HALL|MUNICIPAL)\b/;
const SEVERAL_HOMES = { min: 2, max: 9 } as const;

const RESIDENTIAL = /RESIDENTIAL|CONDOMINIUM|MULTIFAMILY/i;

/**
 * Does the owner's mailing address go to the house itself? Compared on the house number and the first word of the
 * street name, because counties spell suffixes and cities differently ("2925 ASPEN WOODS ENT, DORAVILLE" vs
 * "2925 Aspen Woods Entry Doraville, GA 30360"). When in doubt it says yes, so absentee is never over-called.
 */
export function mailsToHouse(mailing: string, address: string): boolean {
  const m = clean(mailing.split(",")[0]).split(" ");
  const a = clean(address).split(" ");
  if (!m[0] || !a[0]) return true;
  if (!/^\d/.test(m[0])) return false; // PO BOX, care-of lines: not the house
  return m[0] === a[0] && (m[1] ?? "") === (a[1] ?? "");
}

/** The signals one parcel record shows. Long held only from a sale date the county published. */
export function marketParcelSignals(p: MarketParcelRow, today = new Date()): Signal[] {
  const out: Signal[] = [];
  const st = clean(p.ownerState);
  const home = clean(p.marketState);
  if (st && home && st !== home) out.push("out_of_state");
  else if (p.mailing && p.address && !mailsToHouse(p.mailing, p.address)) out.push("absentee");
  if (p.lastSaleDate) {
    const cutoff = new Date(today);
    cutoff.setFullYear(cutoff.getFullYear() - 15);
    if (new Date(p.lastSaleDate) < cutoff) out.push("long_held");
  }
  return out;
}

/** A house whose owner isn't named and whose mail goes to another address, not a public office. */
const unnamedAbsentee = (p: MarketParcelRow) =>
  p.owner === NO_OWNER_NAME && p.improved !== false && !!p.address && !!p.mailing && !mailsToHouse(p.mailing, p.address) && !PUBLIC_OFFICE.test(clean(p.mailing));

/** Ranked leads from one batch of a market's parcels (normally one ZIP). */
export function marketLeads(parcels: MarketParcelRow[], today = new Date()): ScoutLead[] {
  const seen = new Set<string>();
  const out: ScoutLead[] = [];
  const homesAt = new Map<string, Set<string>>();
  for (const p of parcels) {
    if (!p.parcelId || !unnamedAbsentee(p) || (p.propertyClass && !RESIDENTIAL.test(p.propertyClass))) continue;
    const k = clean(p.mailing);
    homesAt.set(k, (homesAt.get(k) ?? new Set()).add(p.parcelId));
  }
  for (const p of parcels) {
    if (!p.parcelId || seen.has(p.parcelId)) continue;
    seen.add(p.parcelId);
    if (!p.owner || NOT_PRIVATE.test(clean(p.owner))) continue;
    if (p.propertyClass && !RESIDENTIAL.test(p.propertyClass)) continue;
    if (!p.address) continue;
    const signals = marketParcelSignals(p, today);
    const homes = unnamedAbsentee(p) ? homesAt.get(clean(p.mailing))?.size ?? 0 : 0;
    if (homes >= SEVERAL_HOMES.min && homes <= SEVERAL_HOMES.max) signals.push("several_homes");
    const score = scoreSignals(signals);
    if (score < (p.lastSaleDate ? LEAD_MIN_SCORE.withSaleDates : LEAD_MIN_SCORE.withoutSaleDates)) continue;
    out.push({
      parcel_id: p.parcelId,
      address: p.address,
      zip: p.zip,
      owner: p.owner,
      owner_mailing: p.mailing,
      signals,
      score,
      market: "off",
      lat: p.lat,
      lng: p.lng,
    });
  }
  return out.sort((a, b) => b.score - a.score);
}

/** PostgREST columns for `market_parcels`, read straight into `MarketParcelRow`. */
export const MARKET_LEAD_COLUMNS =
  "parcelId:parcel_id,zip,owner,propertyClass:use_kind,address:data->>address,mailing:data->>mailing,ownerState:data->>ownerState,marketState:data->>marketState,lastSaleDate:data->>lastSaleDate,lat:data->lat,lng:data->lng,improved:data->improved";
