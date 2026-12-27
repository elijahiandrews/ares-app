/**
 * DEVELOPER LAND: high-value Detroit property ($2M+) wholesaled to developers who want the land.
 *
 * Same desk, different data:
 * - Value comes from the county's own numbers (Michigan assesses at 50% of true cash value, so market ~ 2x assessed;
 *   the parcel file's land value is already a true-cash figure) plus dated $1M+ sales nearby, priced per acre.
 * - Buyers are developers, ranked from the deeds of big recorded purchases, not house flippers.
 * - The "relationships" for each property are the owner entity, the care-of name, the mailing address,
 *   the owner's other parcels (assemblage), and the developers buying nearby.
 *
 * Pure functions only; the county calls live in sources/detroitLand.ts.
 */
import { milesBetween, normalizeBuyer } from "./buyers";
import { isBusiness } from "./valuation";

export const LAND_MIN_VALUE_DEFAULT = 2_000_000;

/** One county parcel, as the land desk needs it. */
export interface LandParcel {
  parcelId: string;
  address: string;
  zip: string;
  owner: string;
  /** taxpayer_2: often "C/O <person>" or a second entity: a real lead to the decision maker. */
  careOf: string | null;
  mailing: string | null;
  ownerState: string | null;
  propertyClass: string;
  use: string | null;
  zoning: string | null;
  improved: boolean;
  acres: number;
  assessed: number;
  landValue: number;
  /** County tax status; exempt parcels carry no assessed value and an unreliable land value. */
  taxable: boolean;
  /** Markets outside Detroit: the county's own market value and how it was worked out (overrides the Michigan rule). */
  marketValue?: number;
  marketValueSource?: string;
  /** Which market the parcel came from, e.g. "detroit", "cook", "florida:23". */
  market?: string;
  /** The market's state; an owner mailing elsewhere is out of state. Default "MI" (Detroit). */
  marketState?: string;
  yearBuilt?: number | null;
  /** Living area. 0 = the county's record was read and shows none; missing = the row was saved before sizes were kept. */
  livingSqft?: number | null;
  /** Last recorded sale on the parcel file (ISO date) and its price. */
  lastSaleDate: string | null;
  lastSalePrice: number | null;
  floodZone: string | null;
  historicDistrict: string | null;
  nez: string | null;
  relatedParcelId: string | null;
  lat: number | null;
  lng: number | null;
}

/** One recorded purchase (several county rows when it was a multi-parcel sale). */
export interface LandDeal {
  date: string;
  price: number;
  buyer: string;
  seller: string;
  parcels: string[];
  addresses: string[];
  propertyClass: string;
  multiParcel: boolean;
  lat: number | null;
  lng: number | null;
  miles?: number | null;
  /** ZIP, for markets without coordinates (nearness falls back to the same ZIP). */
  zip?: string;
}

export interface Developer {
  name: string;
  deals: number;
  spent: number;
  nearest: LandDeal | null;
  score: number;
  why: string;
}

export type LandSignal =
  | "vacant_land"
  | "underbuilt"
  | "long_held"
  | "out_of_state"
  | "assemblage"
  | "dense_zoning"
  | "big_site"
  | "developers_nearby";

export const LAND_SIGNAL_POINTS: Record<LandSignal, number> = {
  vacant_land: 3,
  underbuilt: 2,
  long_held: 2,
  out_of_state: 2,
  assemblage: 2,
  dense_zoning: 2,
  big_site: 1,
  developers_nearby: 3,
};

export const LAND_SIGNAL_LABEL: Record<LandSignal, string> = {
  vacant_land: "Vacant land or parking",
  underbuilt: "Land is most of the value (underbuilt)",
  long_held: "Same owner 15+ years",
  out_of_state: "Owner mails out of state",
  assemblage: "Owner holds more parcels nearby",
  dense_zoning: "Zoning allows dense or mixed use",
  big_site: "2+ acres",
  developers_nearby: "Developers bought within 1 mile",
};

/** Owners who don't sell to a wholesaler: utilities, automakers, casinos, governments, hospitals, schools, railroads. */
const ANCHOR =
  /\b(CITY OF|COUNTY|STATE OF|LAND BANK|DETROIT BROWNFIELD|ECONOMIC GROWTH|HOUSING COMMISSION|BOARD OF EDUCATION|PUBLIC SCHOOLS|UNIVERSITY|COLLEGE|HOSPITAL|HENRY FORD HEALTH|DMC|DTE|CONSUMERS ENERGY|AT ?& ?T|MICHIGAN BELL|COMCAST|FORD MOTOR|GENERAL MOTORS|FCA US|STELLANTIS|GREEKTOWN|MGM GRAND|DETROIT ENTERTAINMENT|MOTORCITY CASINO|RAILROAD|RAILWAY|CSX|NORFOLK SOUTHERN|CANADIAN NATIONAL|CHURCH|MINISTR|DIOCESE|ARCHDIOCESE|PARISH|UNITED STATES|USA\b)/i;

export const isAnchorOwner = (name: string) => ANCHOR.test(name);

/** Uses that aren't for sale to a developer: parks, cemeteries, schools, worship, hospitals ("PARKING" is fine). */
const NOT_FOR_SALE_USE = /^PARK\s*-|CEMETER|SCHOOL|CHURCH|WORSHIP|HOSPITAL|CONSERVANCY/i;
export const isOffLimitsUse = (use: string | null | undefined) => NOT_FOR_SALE_USE.test(use ?? "");

/** Lenders and public bodies on the buyer side of a deed are not developers. */
const NOT_DEVELOPER = /\b(BANK|CREDIT UNION|MORTGAGE|FEDERAL|CITY OF|COUNTY|STATE OF|LAND BANK|AUTHORITY|TREASURER|HUD)\b/i;

/** Zoning where a developer can build dense or mixed use (Detroit zoning ordinance). */
const DENSE = /^(B4|B5|B6|SD[1-5]|PD|PCA|R5|R6|TM|MKT)$/i;

const cleanName = (s?: string | null) => (s ?? "").replace(/\s+/g, " ").trim();
const round = (n: number, step = 1000) => Math.round(n / step) * step;
const $ = (n: number) => `$${Math.round(n).toLocaleString("en-US")}`;

/**
 * County market value: the larger of 2 x assessed value (Michigan assesses at half of true cash value)
 * and the county's land value (already a true-cash figure).
 */
export function countyMarketValue(p: Pick<LandParcel, "assessed" | "landValue" | "marketValue" | "marketValueSource">): { value: number; source: string } {
  if (p.marketValue != null && p.marketValue > 0) return { value: round(p.marketValue), source: p.marketValueSource ?? "county market value" };
  const fromAssessed = Math.max(0, p.assessed) * 2;
  const land = Math.max(0, p.landValue);
  return land > fromAssessed
    ? { value: round(land), source: `county land value ${$(land)}` }
    : { value: round(fromAssessed), source: `2 x county assessed ${$(p.assessed)} (Michigan assesses at 50%)` };
}

/** Turn a parcel file row into a LandParcel. */
export function toLandParcel(r: Record<string, unknown>, location?: { lat: number; lng: number } | null): LandParcel {
  const s = (k: string) => (r[k] == null || r[k] === "" ? null : String(r[k]).trim());
  const n = (k: string) => (Number.isFinite(Number(r[k])) ? Number(r[k]) : 0);
  const date = r.sale_date == null ? null : new Date(r.sale_date as string | number).toISOString().slice(0, 10);
  const mailing = [s("taxpayer_address"), s("taxpayer_city"), s("taxpayer_state"), s("taxpayer_zip_code")].filter(Boolean).join(", ");
  return {
    parcelId: String(r.parcel_id ?? ""),
    address: s("address") ?? "",
    zip: s("zip_code") ?? "",
    owner: cleanName(s("taxpayer_1")),
    careOf: s("taxpayer_2") ? cleanName(s("taxpayer_2")) : null,
    mailing: mailing || null,
    ownerState: s("taxpayer_state")?.toUpperCase() ?? null,
    propertyClass: s("property_class_description") ?? "",
    use: s("use_code_description"),
    zoning: s("zoning_district"),
    improved: Number(r.is_improved) === 1,
    acres: n("total_acreage"),
    assessed: n("amt_assessed_value"),
    landValue: n("amt_land_value"),
    taxable: (s("tax_status_description") ?? "TAXABLE").toUpperCase() === "TAXABLE" && n("amt_assessed_value") > 0,
    lastSaleDate: date,
    lastSalePrice: n("amt_sale_price") > 1 ? n("amt_sale_price") : null,
    floodZone: s("fema_flood_zone"),
    historicDistrict: s("local_historic_district"),
    nez: s("nez_district"),
    relatedParcelId: s("related_parcel_id"),
    lat: location?.lat ?? null,
    lng: location?.lng ?? null,
  };
}

/** County sale terms that carry a real price: arm's length, multi-parcel (each row repeats the whole price), to be determined. */
const PRICED_TERM = /^(03|19|20|21|33)-/;

/**
 * Collapse county sale rows into deals. A multi-parcel sale is recorded once per parcel with the WHOLE price
 * on every row, so rows with the same buyer, date and price are one deal, never a sum.
 */
export function groupDeals(
  rows: { parcel_id: string; address: string; sale_date: number | string; amt_sale_price: number; grantee: string; grantor: string; term_of_sale: string; property_class_description?: string | null; latitude?: number | null; longitude?: number | null }[],
  minPrice = 1_000_000,
): LandDeal[] {
  const deals = new Map<string, LandDeal>();
  for (const r of rows) {
    const price = Number(r.amt_sale_price) || 0;
    if (price < minPrice || !PRICED_TERM.test(r.term_of_sale ?? "")) continue;
    const date = new Date(r.sale_date).toISOString().slice(0, 10);
    const buyer = normalizeBuyer(r.grantee ?? "");
    if (!buyer) continue;
    const key = `${buyer}|${date}|${price}`;
    const d = deals.get(key) ?? {
      date,
      price,
      buyer,
      seller: normalizeBuyer(r.grantor ?? ""),
      parcels: [],
      addresses: [],
      propertyClass: r.property_class_description ?? "",
      multiParcel: false,
      lat: typeof r.latitude === "number" ? r.latitude : null,
      lng: typeof r.longitude === "number" ? r.longitude : null,
    };
    if (!d.parcels.includes(r.parcel_id)) {
      d.parcels.push(r.parcel_id);
      if (r.address) d.addresses.push(r.address);
    }
    d.multiParcel = d.multiParcel || /^(19|20)-/.test(r.term_of_sale) || d.parcels.length > 1;
    if (d.lat == null && typeof r.latitude === "number") {
      d.lat = r.latitude;
      d.lng = typeof r.longitude === "number" ? r.longitude : null;
    }
    deals.set(key, d);
  }
  return [...deals.values()].sort((a, b) => b.date.localeCompare(a.date));
}

const milesTo = (p: { lat: number | null; lng: number | null }, d: { lat: number | null; lng: number | null }) =>
  p.lat == null || p.lng == null || d.lat == null || d.lng == null ? null : milesBetween({ lat: p.lat, lng: p.lng }, { lat: d.lat, lng: d.lng });

const isVacantClass = (c: string) => /VACANT/i.test(c);

/**
 * Developers most likely to buy this property, from recorded $1M+ purchases.
 * A buyer's score is their best single deal plus 1 per other deal (at most 3), so one purchase next door beats several
 * across town. Buyers with no purchase within 5 miles are left out when distances are known.
 * Deal points: 1, plus within 1 mile (6) or 3 miles (1); same kind of property, vacant or built (2);
 * price within 0.5x-2x of this property's value (2); in the last 12 months (2).
 */
export function rankDevelopers(subject: LandParcel, deals: LandDeal[], today = new Date(), limit = 5): Developer[] {
  const value = countyMarketValue(subject).value;
  const yearAgo = new Date(today);
  yearAgo.setFullYear(yearAgo.getFullYear() - 1);
  const byBuyer = new Map<string, LandDeal[]>();
  for (const d of deals) {
    if (!isBusiness(d.buyer) || NOT_DEVELOPER.test(d.buyer) || isAnchorOwner(d.buyer)) continue;
    if (normalizeBuyer(subject.owner) === d.buyer) continue; // the owner is not a buyer for their own land
    byBuyer.set(d.buyer, [...(byBuyer.get(d.buyer) ?? []), { ...d, miles: milesTo(subject, d) }]);
  }
  const out: Developer[] = [];
  for (const [name, list] of byBuyer) {
    const points = list.map((d) => {
      let n = 1;
      const sameZip = d.miles == null && !!d.zip && d.zip === subject.zip;
      if ((d.miles != null && d.miles <= 1) || sameZip) n += 6;
      else if (d.miles != null && d.miles <= 3) n += 1;
      if (isVacantClass(d.propertyClass) === isVacantClass(subject.propertyClass)) n += 2;
      if (value > 0 && d.price >= value * 0.5 && d.price <= value * 2) n += 2;
      if (new Date(d.date) >= yearAgo) n += 2;
      return n;
    });
    const score = Math.max(...points) + Math.min(3, list.length - 1);
    const anyKnown = list.some((d) => d.miles != null);
    if (anyKnown && !list.some((d) => d.miles != null && d.miles <= 5)) continue; // buys only far away: not this site's buyer
    const withMiles = list.filter((d) => d.miles != null).sort((a, b) => (a.miles! - b.miles!));
    const nearest = withMiles[0] ?? list[0] ?? null;
    const spent = list.reduce((a, d) => a + d.price, 0);
    const where =
      nearest?.miles != null
        ? ` (${nearest.miles < 0.1 ? "under 0.1 mi" : `${nearest.miles.toFixed(1)} mi`} away)`
        : nearest?.zip && nearest.zip === subject.zip
          ? ` (same ZIP ${nearest.zip})`
          : "";
    const what = nearest ? `${nearest.addresses[0] ?? "a property"}${nearest.parcels.length > 1 ? ` + ${nearest.parcels.length - 1} parcels` : ""}` : "";
    out.push({
      name,
      deals: list.length,
      spent,
      nearest,
      score,
      why: nearest
        ? `Bought ${what}${where} for ${$(nearest.price)} on ${nearest.date} · ${list.length} purchase${list.length === 1 ? "" : "s"} of $1M+ on record`
        : `${list.length} purchase(s) of $1M+ on record`,
    });
  }
  return out.sort((a, b) => b.score - a.score || b.spent - a.spent).slice(0, limit);
}

/** The owner's other parcels: the same owner name (spelling variants merged) or the parcel the county links to. */
export function holdingsOf(subject: LandParcel, parcels: LandParcel[]): LandParcel[] {
  const key = normalizeBuyer(subject.owner);
  return parcels.filter(
    (p) => p.parcelId !== subject.parcelId && (normalizeBuyer(p.owner) === key || p.parcelId === subject.relatedParcelId),
  );
}

/** Which land signals the county records show. */
export function landSignals(p: LandParcel, holdings: LandParcel[], developers: Developer[], today = new Date()): LandSignal[] {
  const out: LandSignal[] = [];
  const value = countyMarketValue(p).value;
  if (!p.improved || isVacantClass(p.propertyClass) || /PARKING|LAND ONLY|VACANT/i.test(p.use ?? "")) out.push("vacant_land");
  else if (value > 0 && p.landValue >= value * 0.5) out.push("underbuilt");
  const cutoff = new Date(today);
  cutoff.setFullYear(cutoff.getFullYear() - 15);
  // Detroit's file leaves the date empty when no sale is on record; other markets may just not carry it
  const noDateMeansOld = !p.market || p.market === "detroit";
  if (p.lastSaleDate ? new Date(p.lastSaleDate) < cutoff : noDateMeansOld) out.push("long_held");
  if (p.ownerState && p.ownerState !== (p.marketState ?? "MI")) out.push("out_of_state");
  const near = holdings.filter((h) => {
    const m = milesTo(p, h);
    return m == null ? h.zip === p.zip : m <= 0.5;
  });
  if (near.length > 0) out.push("assemblage");
  if (p.zoning && DENSE.test(p.zoning)) out.push("dense_zoning");
  if (p.acres >= 2) out.push("big_site");
  if (developers.some((d) => (d.nearest?.miles != null && d.nearest.miles <= 1) || (d.nearest?.miles == null && !!d.nearest?.zip && d.nearest.zip === p.zip)))
    out.push("developers_nearby");
  return out;
}

export interface LandOffer {
  value: number;
  valueSource: string;
  /** Median $ per acre of nearby $1M+ deals of the same kind, when there are 3+ with a known size. */
  compPerAcre: number | null;
  compCount: number;
  developerPrice: number;
  fee: number;
  maxOffer: number;
  math: string;
}

/**
 * Most to offer the owner for a site (one parcel or several). Developer price = the county market value, or the
 * nearby $/acre comps when 3+ exist and the site has a size (the lower of the two, so the number never leans high).
 * Max offer = developer price x the user's % - the assignment fee.
 */
export function landOffer(
  site: { value: number; valueSource: string; acres: number },
  comps: { price: number; acres: number }[],
  box: { buyerPercentOfArv: number; minFee: number },
): LandOffer {
  const perAcre = comps.filter((c) => c.acres > 0 && c.price > 0).map((c) => c.price / c.acres).sort((a, b) => a - b);
  const compPerAcre = perAcre.length >= 3 ? perAcre[Math.floor(perAcre.length / 2)] : null;
  const fromComps = compPerAcre != null && site.acres > 0 ? round(compPerAcre * site.acres) : null;
  const useComps = fromComps != null && fromComps < site.value;
  const developerPrice = useComps ? fromComps! : site.value;
  const source = useComps ? `${perAcre.length} nearby deals at ${$(compPerAcre!)}/acre x ${site.acres} acres` : site.valueSource;
  const pct = box.buyerPercentOfArv;
  const fee = Math.max(0, box.minFee || 0);
  const maxOffer = Math.max(0, Math.floor((developerPrice * pct - fee) / 1000) * 1000);
  return {
    value: site.value,
    valueSource: site.valueSource,
    compPerAcre: compPerAcre != null ? round(compPerAcre) : null,
    compCount: perAcre.length,
    developerPrice,
    fee,
    maxOffer,
    math: `${Math.round(pct * 100)}% of ${$(developerPrice)} (${source}) - your assignment fee ${$(fee)} = ${$(maxOffer)}`,
  };
}

/** Someone tied to the property, with how they're tied and the next free step to reach them. */
export interface Relationship {
  role: "owner" | "care_of" | "mailing" | "registered_agent" | "holdings" | "developer";
  name: string;
  detail: string;
  /** A public lookup the user opens by hand (no scraping). */
  lookup?: string;
}

/** Michigan LARA business entity search (MiBusiness Registry, the official redirect): officers and the resident (registered) agent of an LLC or corporation. */
export const LARA_SEARCH = "https://www.michigan.gov/corpentitysearch";

/** Everyone tied to one property that the county records name, plus the developers buying nearby. */
export function relationshipMap(p: LandParcel, holdings: LandParcel[], developers: Developer[]): Relationship[] {
  const out: Relationship[] = [{ role: "owner", name: p.owner, detail: isBusiness(p.owner) ? "Entity on the tax roll" : "Person on the tax roll" }];
  if (isBusiness(p.owner))
    out.push({ role: "registered_agent", name: p.owner, detail: "Look up the officers and resident agent (the people who can sign)", lookup: LARA_SEARCH });
  if (p.careOf) out.push({ role: "care_of", name: p.careOf, detail: "Second name on the tax bill, often the decision maker or their manager" });
  if (p.mailing) out.push({ role: "mailing", name: p.mailing, detail: p.ownerState && p.ownerState !== (p.marketState ?? "MI") ? "Tax bill mails out of state" : "Where the tax bill goes" });
  if (holdings.length) {
    const acres = holdings.reduce((a, h) => a + h.acres, 0);
    const value = holdings.reduce((a, h) => a + countyMarketValue(h).value, 0);
    out.push({
      role: "holdings",
      name: `${holdings.length} more parcel${holdings.length === 1 ? "" : "s"}`,
      detail: `${acres.toFixed(2)} acres, about ${$(value)} by county value: ${holdings.slice(0, 3).map((h) => h.address).join(", ")}${holdings.length > 3 ? "…" : ""}`,
    });
  }
  for (const d of developers) out.push({ role: "developer", name: d.name, detail: d.why });
  return out;
}

/** What a developer would buy: one owner's parcels that sit together (each within 0.5 mi of another in the site). */
export interface LandSite {
  /** The site's biggest parcel: its address and ID name the site. */
  main: LandParcel;
  parcels: LandParcel[];
  owner: string;
  acres: number;
  value: number;
  valueSource: string;
}

const SITE_MILES = 0.5;

/** Group one owner's parcels into sites: parcels chain together when each is within 0.5 mi of another (same ZIP without coordinates). */
export function sitesOf(ownerParcels: LandParcel[]): LandSite[] {
  const left = [...ownerParcels];
  const sites: LandSite[] = [];
  while (left.length) {
    const group = [left.shift()!];
    for (let i = 0; i < group.length; i++) {
      for (let j = left.length - 1; j >= 0; j--) {
        const m = milesTo(group[i], left[j]);
        if (m == null ? left[j].zip === group[i].zip : m <= SITE_MILES) group.push(...left.splice(j, 1));
      }
    }
    const valued = group.map((p) => ({ p, v: countyMarketValue(p) })).sort((a, b) => b.v.value - a.v.value);
    const value = valued.reduce((a, x) => a + x.v.value, 0);
    sites.push({
      main: valued[0].p,
      parcels: valued.map((x) => x.p),
      owner: valued[0].p.owner,
      acres: Math.round(group.reduce((a, p) => a + p.acres, 0) * 1000) / 1000,
      value,
      valueSource:
        group.length > 1
          ? `county value of ${group.length} parcels (${valued[0].p.marketValue != null ? "each from its county assessment" : "2 x assessed, or land value when higher"})`
          : valued[0].v.source,
    });
  }
  return sites;
}

export interface LandLead {
  site: LandSite;
  signals: LandSignal[];
  score: number;
  /** The owner's parcels outside this site. */
  otherHoldings: number;
}

/**
 * Rank sites worth at least `minValue`: one parcel, or one owner's neighboring parcels together.
 * Anchor owners (utilities, automakers, casinos, governments, hospitals, churches) and park, cemetery, school and
 * worship uses are left out.
 */
export function buildLandLeads(parcels: LandParcel[], deals: LandDeal[], minValue = LAND_MIN_VALUE_DEFAULT, today = new Date()): LandLead[] {
  const byOwner = new Map<string, LandParcel[]>();
  for (const p of parcels) {
    if (!p.owner || !p.taxable || isAnchorOwner(p.owner) || isOffLimitsUse(p.use)) continue;
    const k = normalizeBuyer(p.owner);
    byOwner.set(k, [...(byOwner.get(k) ?? []), p]);
  }
  const leads: LandLead[] = [];
  for (const group of byOwner.values()) {
    for (const site of sitesOf(group)) {
      if (site.value < minValue) continue;
      const devs = rankDevelopers(site.main, deals, today, 3);
      const signals = landSignals({ ...site.main, acres: site.acres }, site.parcels.filter((p) => p !== site.main), devs, today);
      leads.push({ site, signals, score: signals.reduce((a, s) => a + LAND_SIGNAL_POINTS[s], 0), otherHoldings: group.length - site.parcels.length });
    }
  }
  return leads.sort((a, b) => b.score - a.score || b.site.value - a.site.value);
}
