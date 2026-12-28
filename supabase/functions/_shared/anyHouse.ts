// Finds a typed house anywhere in the United States, for every address the county files don't already answer (Elijah,
// 2026-12-27: "The search function must work for every house in the United states"). Free public sources only, no keys:
//   1. U.S. Census geocoder: puts the address on the map. It interpolates along a street, so on its own it proves the
//      street and the range of numbers, not that the house exists.
//   2. National Address Database (US DOT, 99 million address points): the house number itself. Asked around the spot,
//      or across the typed ZIP when Census doesn't know the address (slow, so only then).
//   3. FEMA USA Structures: the building standing there, its use and its footprint, and a second list of addresses by ZIP.
//   4. The state's parcel layers in `arcCountyList.ts` and `lookupLayers.ts`, read live, any house and not only leads.
//      They also find houses the first three don't know (Mississippi isn't in the address database).
//   5. With no state or ZIP typed, Census is asked about every state in one request, so "127 Lopez Ln" still finds the
//      houses that say so; the person picks theirs unless the city they typed settles it.
// Nothing here is a price, and no value is made from it (the area estimate, where one was tested, is `estimate.ts`). A house is only returned when a source says what was typed;
// a near miss comes back as a choice. A service that didn't answer is never reported as "no such house".
import { matchScore, pickHouse, rankHouses, readAddress, sameTown, townReadings, type House, type TypedAddress } from "../../../packages/engine/src/addressSearch";
import { recordFromAddress, recordFromParcel, type Building, type CountyRecord } from "../../../packages/engine/src/countyRecord";
import { stateForZip } from "../../../packages/engine/src/coverage";
import { estimated } from "./estimate";
import { ARC_COUNTIES, arcCountyParcel, arcPoint } from "../../../packages/engine/src/sources/arcCounties";
import { LOOKUP_LAYERS, type LookupLayer } from "../../../packages/engine/src/sources/lookupLayers";

const CENSUS = "https://geocoding.geo.census.gov/geocoder/geographies/onelineaddress";
const CENSUS_BATCH = "https://geocoding.geo.census.gov/geocoder/locations/addressbatch";
const NAD = "https://services.arcgis.com/xOi1kZaI0eWDREZv/arcgis/rest/services/Address_Points_from_National_Address_Database_view/FeatureServer/0/query";
const FEMA = "https://services2.arcgis.com/FiaPA4ga0iQKduv3/arcgis/rest/services/USA_Structures_View/FeatureServer/0/query";
const ZCTA = "https://tigerweb.geo.census.gov/arcgis/rest/services/TIGERweb/PUMA_TAD_TAZ_UGA_ZCTA/MapServer/1/query";
/** The geocoder's spot is on the street, a median 53 m from the house and 313 m at the 95th percentile (1,524 homes, Dec 27, 2026). */
const AROUND = 400;
/** The app waits 35 s in all, and the search before this one can take a few. */
const BUDGET = 24_000;
const LAYERS = [...ARC_COUNTIES, ...LOOKUP_LAYERS] as LookupLayer[];

type F = typeof fetch;
type Attrs = Record<string, unknown>;
const str = (v: unknown) => String(v ?? "").replace(/\s+/g, " ").trim();
const stated = (v: unknown) => (/^not stated$/i.test(str(v)) ? "" : str(v));

export interface Spot {
  /** The house as the source writes it, without city, state and ZIP. */
  address: string;
  city: string | null;
  state: string | null;
  zip: string;
  county: string | null;
  lat: number;
  lng: number;
  /** Census only knows the street's range of numbers; the others list the house itself. */
  from: "census" | "nad" | "fema";
}
export interface AnyHouse {
  record: CountyRecord | null;
  /** Close, but not what was typed: offered, never picked. */
  choices: House[];
  /** A source didn't answer, so "not found" can't be said. */
  unsure: boolean;
  /** The address is in more towns than can be listed. */
  many?: boolean;
}

async function get(url: string, params: Record<string, string>, ms: number, f: F): Promise<Attrs> {
  const r = await f(`${url}?${new URLSearchParams(params)}`, { signal: AbortSignal.timeout(ms) });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  const b = (await r.json()) as Attrs;
  if (b.error) throw new Error("service error");
  return b;
}
const features = (b: Attrs) => (b.features ?? []) as { attributes: Attrs }[];
const around = (at: { lat: number; lng: number }, metres: number) => ({
  geometry: `${at.lng},${at.lat}`, geometryType: "esriGeometryPoint", inSR: "4326", spatialRel: "esriSpatialRelIntersects",
  ...(metres ? { distance: String(metres), units: "esriSRUnit_Meter" } : {}),
});

/** Every place the Census geocoder gives for an address. */
export async function censusSpots(address: string, f: F = fetch): Promise<Spot[]> {
  const b = await get(CENSUS, { address: address.slice(0, 100), benchmark: "Public_AR_Current", vintage: "Current_Current", layers: "Counties", format: "json" }, 7_000, f);
  type M = { matchedAddress?: string; coordinates?: { x?: number; y?: number }; addressComponents?: { zip?: string; city?: string; state?: string }; geographies?: { Counties?: { NAME?: string }[] } };
  return (((b.result as Attrs)?.addressMatches ?? []) as M[]).map((m) => ({
    address: str(m.matchedAddress).split(",")[0], city: str(m.addressComponents?.city) || null, state: str(m.addressComponents?.state) || null,
    zip: str(m.addressComponents?.zip), county: m.geographies?.Counties?.[0]?.NAME ?? null,
    lat: Number(m.coordinates?.y), lng: Number(m.coordinates?.x), from: "census" as const,
  })).filter((s) => s.address && /^\d{5}$/.test(s.zip) && Number.isFinite(s.lat) && Number.isFinite(s.lng));
}

const lead = (t: TypedAddress) => t.number?.match(/^\d+/)?.[0] ?? null;
/** Address points with the typed number, around a spot or inside a box. */
async function nadSpots(t: TypedAddress, where: Record<string, string>, ms: number, f: F): Promise<Spot[]> {
  const n = lead(t);
  if (!n) return [];
  // Queens writes 80-33: the database keeps the 33 as the number and the 80 in front of it
  const back = t.number!.match(/^\d+-(\d+)$/)?.[1];
  const b = await get(NAD, {
    where: back ? `Add_Number IN (${n},${back})` : `Add_Number=${n}`, ...where, returnGeometry: "false", resultRecordCount: "500", f: "json",
    outFields: "AddNo_Full,StNam_Full,Post_City,Inc_Muni,County,State,Zip_Code,Longitude,Latitude",
  }, ms, f);
  return features(b).map(({ attributes: a }) => ({
    address: `${str(a.AddNo_Full)} ${str(a.StNam_Full)}`.trim(), city: stated(a.Post_City) || stated(a.Inc_Muni) || null, state: str(a.State) || null,
    zip: str(a.Zip_Code).slice(0, 5), county: stated(a.County) || null, lat: Number(a.Latitude), lng: Number(a.Longitude), from: "nad" as const,
  })).filter((s) => s.address && s.lat && s.lng);
}
type Box = Record<string, string>;
/** The box around a ZIP, or null for one that isn't an area (PO boxes, one building). */
async function zipBox(zip: string, f: F): Promise<Box | null> {
  const e = (await get(ZCTA, { where: `ZCTA5='${zip}'`, returnGeometry: "false", returnExtentOnly: "true", outSR: "4326", f: "json" }, 6_000, f)).extent as { xmin: number; ymin: number; xmax: number; ymax: number } | undefined;
  if (!e || !Number.isFinite(Number(e.xmin))) return null;
  return { geometry: JSON.stringify({ xmin: e.xmin, ymin: e.ymin, xmax: e.xmax, ymax: e.ymax }), geometryType: "esriGeometryEnvelope", inSR: "4326", spatialRel: "esriSpatialRelIntersects" };
}
const nadInZip = async (t: TypedAddress, zip: string, box: Box | null, ms: number, f: F) => (box ? (await nadSpots(t, box, ms, f)).filter((s) => !s.zip || s.zip === zip) : []);
async function femaInZip(t: TypedAddress, zip: string, f: F): Promise<Spot[]> {
  const n = lead(t);
  if (!n) return [];
  const b = await get(FEMA, { where: `PROP_ZIP='${zip}' AND PROP_ADDR LIKE '${t.number!.replace(/[^\dA-Z-]/g, "")} %'`, outFields: "PROP_ADDR,PROP_CITY,PROP_CNTY,PROP_ZIP,LATITUDE,LONGITUDE", returnGeometry: "false", resultRecordCount: "500", f: "json" }, 9_000, f);
  return features(b).map(({ attributes: a }) => ({
    address: str(a.PROP_ADDR), city: stated(a.PROP_CITY) || null, state: stateForZip(zip), zip, county: stated(a.PROP_CNTY) || null, lat: Number(a.LATITUDE), lng: Number(a.LONGITUDE), from: "fema" as const,
  })).filter((s) => s.address && s.lat && s.lng);
}

const STATE_WORDS = "ALABAMA|ALASKA|ARIZONA|ARKANSAS|CALIFORNIA|COLORADO|IDAHO|INDIANA|IOWA|KANSAS|KENTUCKY|LOUISIANA|MAINE|MICHIGAN|MINNESOTA|MISSISSIPPI|MISSOURI|MONTANA|NEBRASKA|NEVADA|OHIO|OKLAHOMA|OREGON|TENNESSEE|TEXAS|UTAH|VERMONT|VIRGINIA|WISCONSIN|WYOMING|[A-Z]{2}";
/** Numbered roads one way: "County Road 315", "Co Rd 315" and "CR 315" are the same road, as are "MS Hwy 35" and "Highway 35". */
export function roads(line: string): string {
  const n = "(?=\\d+[A-Z]?\\b)", rd = "(?:ROAD|RD|HIGHWAY|HWY|ROUTE|RTE|RT)";
  return line.toUpperCase().replace(/[.#()]/g, " ").replace(/\s+/g, " ").trim()
    .replace(new RegExp(`\\b(?:(?:COUNTY|CNTY|CTY|CO) ${rd}|CR) ${n}`), "CR ")
    .replace(new RegExp(`\\b(?:FARM TO MARKET|FM)(?: ${rd})? ${n}`), "FM ")
    .replace(new RegExp(`\\b(?:RANCH TO MARKET|RANCH|RM|RR)(?: ${rd})? ${n}`), "RM ")
    .replace(new RegExp(`\\b(?:TOWNSHIP|TWP) ${rd} ${n}`), "TR ")
    .replace(new RegExp(`\\b(?:(?:UNITED STATES|U S|US|STATE|ST|${STATE_WORDS}) )?(?:STATE )?(?:HIGHWAY|HWY|ROUTE|RTE|RT) ${n}`), "HWY ")
    .replace(new RegExp(`\\b(?:STATE (?:ROAD|RD)|SR|SH) ${n}`), "HWY ")
    .replace(/\b(CR|FM|RM|TR|HWY) (\d+[A-Z]?) (?:ROAD|RD|HIGHWAY|HWY)\b/, "$1 $2");
}
const read = (t: TypedAddress): TypedAddress => ({ ...t, line: roads(t.line) });
const asHouse = (s: Spot): House => ({ address: s.address, zip: s.zip, market: "", state: s.state, city: s.city });
const DIR = /^\S+ (?:N|S|E|W|NE|NW|SE|SW|NORTH|SOUTH|EAST|WEST) (?=\S+ \S)|\s(?:N|S|E|W|NE|NW|SE|SW|NORTH|SOUTH|EAST|WEST)$/;

/**
 * The one item that says what was typed. A direction typed that the record leaves out ("1601 Oak Trl NE" on file as
 * "1601 OAK TRL") is still that house when nothing else fits; one the person left out is asked about, since the street
 * may have another end.
 */
export function pickOne<T extends { address: string; zip: string }>(typed: TypedAddress, items: T[]): T | null {
  const t = read(typed);
  const hs: House[] = items.map((x, i) => ({ address: roads(x.address), zip: x.zip, market: "", ref: String(i) }));
  const h = pickHouse(t, hs);
  if (h) return items[Number(h.ref)];
  if (!DIR.test(t.line)) return null;
  const close = rankHouses(t, hs.filter((x) => matchScore(t, x) >= 90), 5);
  return close.length === 1 && matchScore(t, close[0]) === 90 && !DIR.test(close[0].address) ? items[Number(close[0].ref)] : null;
}
const pickSpot = (t: TypedAddress, spots: Spot[]) => pickOne(t, spots);

/** The building on the lot: the closest one within reach that carries this address, else the only home right at the point. */
async function buildingAt(t: TypedAddress, at: Spot, f: F): Promise<Building | null> {
  const b = await get(FEMA, { where: "1=1", ...around(at, at.from === "census" ? 150 : 40), outFields: "OCC_CLS,PRIM_OCC,PROP_ADDR,PROP_ZIP,SQFEET,OUTBLDG,LATITUDE,LONGITUDE", returnGeometry: "false", resultRecordCount: "200", f: "json" }, 8_000, f);
  const all = features(b).map((x) => x.attributes).filter((a) => Number(a.SQFEET) > 0);
  const named = all.filter((a) => str(a.PROP_ADDR) && matchScore({ ...read(t), zip: null }, { address: roads(str(a.PROP_ADDR)), zip: "" }) === 100).sort((x, y) => Number(y.SQFEET) - Number(x.SQFEET));
  // without its own address on it, a building is this house's only when the point is exact and it stands alone there
  const homes = all.filter((a) => !str(a.PROP_ADDR));
  const a = named[0] ?? (at.from !== "census" && all.length === 1 ? homes[0] : undefined);
  return a ? { footprint: Math.round(Number(a.SQFEET)), use: stated(a.PRIM_OCC) || stated(a.OCC_CLS) || null } : null;
}

/** The houses a parcel layer has around a spot, or with this number inside a ZIP's box. */
async function layerParcels(c: LookupLayer, t: TypedAddress, zip: string, where: Spot | Box, ms: number, f: F) {
  const x = c.fields, spot = "from" in where && "lat" in where ? (where as Spot) : null;
  // the ZIP is the typed house's own where the layer has none, so a street with no ZIP isn't thrown away
  const zips = { get: () => zip } as unknown as Map<string, string>;
  const parcels = (rows: Attrs[]) => rows.map((a) => ({ p: arcCountyParcel(c, a, zips), at: null as { lat: number; lng: number } | null })).filter((r): r is { p: NonNullable<typeof r.p>; at: typeof r.at } => r.p != null);
  if (c.identify) {
    if (!spot || spot.from === "census") return []; // it answers for the exact spot only
    const d = 0.002;
    const b = await get(`${c.layer.replace(/\/\d+$/, "")}/identify`, { geometry: `${spot.lng},${spot.lat}`, geometryType: "esriGeometryPoint", sr: "4326", layers: `all:${c.layer.split("/").pop()}`, tolerance: "2", mapExtent: [spot.lng - d, spot.lat - d, spot.lng + d, spot.lat + d].join(","), imageDisplay: "600,600,96", returnGeometry: "false", f: "json" }, ms, f);
    return parcels(((b.results ?? []) as { attributes: Attrs }[]).map((r) => Object.fromEntries(Object.entries(r.attributes).map(([k, v]) => [k, v === "Null" ? null : v]))));
  }
  const cols = [x.id, x.idScope, x.address, x.zip, x.owner, x.mail, x.mailState, x.sqft, x.yearBuilt, x.value, x.saleDate, x.salePrice, x.use, c.residential?.field, c.optOut, c.zipFromStreet?.street, c.zipFromStreet?.town].flat().filter(Boolean) as string[];
  const n = lead(t), one = typeof x.address === "string" ? x.address : null;
  if (!spot && !one) return []; // a house number in its own column has no common way to be asked for
  // `where` stays on: besides land use it holds the county's own "keep this person private" marks
  const filter = [c.where, spot ? null : `(${one} LIKE '${n} %' OR ${one} LIKE '0%${n} %')`].filter(Boolean).map((w) => `(${w})`).join(" AND ") || "1=1";
  const b = await get(`${c.layer}/query`, {
    where: filter, ...(spot ? around(spot, spot.from === "census" ? AROUND : 60) : (where as Box)), outFields: [...new Set(cols)].join(","), outSR: "4326", f: "json",
    ...(spot ? { returnGeometry: "false" } : c.location === "point" ? { returnGeometry: "true" } : { returnGeometry: "false", returnCentroid: "true" }),
  }, ms, f);
  if (spot) return parcels(features(b).map((r) => r.attributes));
  return (b.features as { attributes: Attrs }[] ?? []).flatMap((r) => parcels([r.attributes]).map((q) => ({ ...q, at: arcPoint(r as Parameters<typeof arcPoint>[0]) })));
}
type Parcel = Awaited<ReturnType<typeof layerParcels>>[number];
const asRecord = (c: LookupLayer, { p }: Parcel, zip: string, at: { lat: number; lng: number } | null): CountyRecord =>
  recordFromParcel({ market: c.id, parcel_id: p.parcelId, owner: p.owner, zip, use_kind: p.propertyClass || null, year_built: p.yearBuilt ?? null, data: { ...p, marketValue: p.assessed || null, lat: at?.lat ?? null, lng: at?.lng ?? null }, source_as_of: null });
const layersOf = (state: string | null) => LAYERS.filter((c) => c.state === state);

/** The house in the state's own layers: the record that holds the most about it. */
async function parcelNear(t: TypedAddress, state: string | null, zip: string, where: Spot | Box, ms: number, f: F): Promise<CountyRecord | null> {
  const got: CountyRecord[] = [];
  let hit: () => void = () => {};
  const first = new Promise<void>((r) => { hit = r; });
  const all = Promise.all(layersOf(state).map(async (c) => {
    const all = await layerParcels(c, t, zip, where, ms, f).catch(() => [] as Parcel[]);
    // around a spot the ZIP is already settled, and some layers carry the owner's; inside a box it has to match
    const spot = "from" in where;
    const p = pickOne(spot ? { ...t, zip: null } : t, all.map((r) => ({ address: r.p.address, zip: spot ? "" : r.p.zip, r })));
    if (p) { got.push(asRecord(c, p.r, zip, spot ? (where as Spot) : p.r.at)); hit(); }
  }));
  // one record in hand: give the others a moment to say more, but don't wait out a slow server
  await Promise.race([all, first.then(() => new Promise((r) => setTimeout(r, 1_500)))]);
  return got.sort((a, b) => facts(b) - facts(a))[0] ?? null;
}
const facts = (r: CountyRecord) => [r.owner, r.sqft, r.yearBuilt, r.countyValue, r.lastSale].filter((v) => v != null).length;

const STATES = "AL AK AZ AR CA CO CT DE DC FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY".split(" ");
/** Most states a tie is opened in: past this the address is too common to list. */
const TIES = 8;
const fields = (line: string) => [...line.matchAll(/"((?:[^"]|"")*)"/g)].map((m) => m[1].replace(/""/g, '"'));

interface Country { /** says what was typed, in the town that was typed */ here: Spot[]; /** says what was typed, anywhere */ exact: Spot[]; close: Spot[]; many: boolean }
/** An address typed with no state or ZIP, looked for in every state at once. */
export async function acrossStates(input: string, ms = 10_000, f: F = fetch): Promise<Country> {
  const t = readAddress(input), reads = townReadings(input), clean = (s: string) => s.replace(/[",\r\n]/g, " ").slice(0, 80);
  const asks = reads.flatMap((r, i) => (r.city ? [{ ...r, i }] : [])).concat(reads[0].city ? [{ street: reads[0].street, city: "", i: 0 }] : reads.filter((r) => !r.city).map((r) => ({ ...r, i: 0 })));
  const body = new FormData();
  body.append("benchmark", "Public_AR_Current");
  body.append("addressFile", new Blob([asks.flatMap((a, k) => STATES.map((s) => `${k}-${s},${clean(a.street)},${clean(a.city)},${s},`)).join("\n")], { type: "text/csv" }), "a.csv");
  const r = await f(CENSUS_BATCH, { method: "POST", body, signal: AbortSignal.timeout(ms) });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  const got: { spot: Spot; ask: number }[] = [], ties: { ask: number; state: string }[] = [];
  for (const row of (await r.text()).split("\n").map(fields)) {
    const [ask, state] = (row[0] ?? "").split("-");
    if (row[2] === "Tie") ties.push({ ask: Number(ask), state });
    if (row[2] !== "Match") continue;
    const m = (row[4] ?? "").split(",").map((x) => x.trim()), [lng, lat] = (row[5] ?? "").split(",").map(Number);
    if (m.length === 4 && /^\d{5}$/.test(m[3]) && Number.isFinite(lat)) got.push({ ask: Number(ask), spot: { address: m[0], city: m[1] || null, state: m[2] || null, zip: m[3], county: null, lat, lng, from: "census" } });
  }
  // several houses in one state: ask for each, unless there are too many to show. A tie inside the typed town repeats
  // for states that don't have the town, so a few of those are enough.
  const open = asks.flatMap((a, k) => { const own = ties.filter((x) => x.ask === k); return a.city ? own.slice(0, 4) : own.length > TIES ? [] : own; });
  const many = asks.some((a, k) => !a.city && ties.filter((x) => x.ask === k).length > TIES);
  await Promise.all(open.map(async ({ ask, state }) => {
    const a = asks[ask];
    for (const spot of await censusSpots([a.street, a.city, state].filter(Boolean).join(", "), f).catch(() => [])) got.push({ ask, spot });
  }));
  const out: Country = { here: [], exact: [], close: [], many };
  const seen = new Set<string>();
  const scored = got.map((g) => ({ ...g, score: matchScore(read({ ...t, line: asks[g.ask].street, zip: null }), { address: roads(g.spot.address), zip: g.spot.zip }) }));
  for (const { spot, ask, score } of scored.sort((a, b) => b.score - a.score || a.ask - b.ask || (a.spot.state ?? "").localeCompare(b.spot.state ?? ""))) {
    const a = asks[ask];
    const key = `${spot.address}|${spot.zip}`, inTown = sameTown(a.city, spot.city);
    // a guessed split only counts when the town is really there
    if (!score || (a.city && !inTown) || seen.has(key)) continue;
    seen.add(key);
    if (inTown && score >= 90) out.here.push(spot);
    else if (score >= 90) out.exact.push(spot);
    else out.close.push(spot);
  }
  return out;
}

/** Places for an address someone is still typing, once it has a street and a state or ZIP. */
export async function placesLike(text: string, f: F = fetch): Promise<Spot[]> {
  const t = readAddress(text);
  if (!t.number || t.line.replace(/^\S+\s*/, "").length < 3) return [];
  if (!t.zip && !t.state && !t.market) {
    if (t.line.replace(/^\S+\s*/, "").length < 4) return [];
    const c = await acrossStates(text, 5_000, f).catch(() => null);
    return c ? (c.here.length ? c.here : c.exact.length ? c.exact : c.close).slice(0, 8) : [];
  }
  const spots = (await censusSpots(text, f).catch(() => [])).filter((s) => !t.state || !s.state || s.state === t.state);
  const best = rankHouses(read(t), spots.map((s, i) => ({ ...asHouse(s), address: roads(s.address), ref: String(i) })), 3);
  return best.map((h) => spots[Number(h.ref)]);
}

/** The first of several searches to come back with a house; null once all have finished without one. */
const firstFound = <T>(tries: Promise<T | null>[]) => new Promise<T | null>((done) => {
  let left = tries.length;
  const one = (v: T | null) => { if (v || --left === 0) done(v); };
  if (!left) done(null);
  tries.forEach((p) => p.then(one, () => one(null)));
});

/** A house anywhere in the country, from what someone typed. `why` replaces the reason there's no price, when the caller knows it. */
export async function findAnywhere(address: string, why: string | null = null, budget = BUDGET, f: F = fetch): Promise<AnyHouse> {
  const t = readAddress(address), started = Date.now();
  if (!t.number) return { record: null, choices: [], unsure: false };
  if (!t.zip && !t.state && !t.market) {
    const c = await acrossStates(address, 10_000, f).catch(() => null);
    if (!c) return { record: null, choices: [], unsure: true };
    // the town that was typed has exactly one: that's the house. Without a town, even a single one is asked about.
    if (c.here.length === 1) return findAnywhere(`${c.here[0].address}, ${c.here[0].state} ${c.here[0].zip}`, why, budget - (Date.now() - started), f);
    const say = c.here.length ? c.here : c.exact.length ? c.exact : c.close;
    // a common address ("127 MAIN ST") has no short list worth showing
    if (!c.here.length && c.many) return { record: null, choices: [], unsure: false, many: true };
    return { record: null, choices: say.slice(0, 8).map(asHouse), unsure: false, many: !c.here.length && say.length > 8 };
  }
  const left = (most: number) => Math.max(1_000, Math.min(most, budget - (Date.now() - started)));
  let unsure = false;
  const ask = <T>(p: Promise<T[]>) => p.catch(() => { unsure = true; return [] as T[]; });
  const done = (r: CountyRecord, by: Spot["from"] | "building" | "parcel", more: { city: string | null; county: string | null; building: Building | null }): AnyHouse =>
    ({ record: { ...r, ...more, kind: r.kind ?? more.building?.use ?? null, confirmedBy: by, why: why ?? r.why }, choices: [], unsure: false });

  const census = (await ask(censusSpots(address, f))).filter((s) => !t.state || !s.state || s.state === t.state);
  const placed = pickSpot(t, census);
  // one spot, or a respelling the address points can settle: ask what stands around it
  const near = placed ?? census[0] ?? null;
  let listed: Spot[] = near ? await ask(nadSpots(t, around(near, AROUND), left(8_000), f)) : [];
  let at = pickSpot(t, listed);
  const zip = t.zip ?? (new Set(census.map((s) => s.zip)).size === 1 ? census[0].zip : null);
  const state = t.state ?? (zip ? stateForZip(zip) : null);
  if (!at && !placed && zip) {
    // nothing puts it on the map: every list of houses in that ZIP at once, and the first that has it wins
    const box = zipBox(zip, f).catch(() => null);
    const keep = async (p: Promise<Spot[]>) => { const got = await ask(p); listed = [...listed, ...got]; return pickSpot(t, got); };
    const found = await firstFound<Spot | CountyRecord>([
      keep(femaInZip(t, zip, f)),
      keep(box.then((b) => nadInZip(t, zip, b, left(16_000), f))),
      box.then((b) => (b ? parcelNear(t, state, zip, b, left(12_000), f) : null)),
    ]);
    if (found && "ref" in found) return done(await estimated(found, f), "parcel", { city: null, county: null, building: null });
    at = found as Spot | null;
  }
  // some counties list the house without its suffix ("127 LOPEZ"): show the whole street name when Census has it
  if (at && placed && placed.address.split(" ").length > at.address.split(" ").length) at = { ...at, address: placed.address };
  at = at ? { ...at, city: at.city ?? placed?.city ?? null, county: at.county ?? placed?.county ?? null, zip: at.zip || zip || "" } : placed;
  if (!at) return { record: null, choices: rankHouses(read(t), listed.concat(census).map(asHouse), 6), unsure };

  const spot = at, where = spot.state ?? stateForZip(spot.zip);
  const [building, parcel] = await Promise.all([
    buildingAt(t, spot, f).catch(() => null),
    parcelNear(t, where, spot.zip, spot, left(10_000), f),
  ]);
  const more = { city: spot.city, county: spot.county, building };
  if (parcel) return done(await estimated(parcel, f), "parcel", more);
  const by = spot.from === "census" && building ? "building" as const : spot.from;
  return done(recordFromAddress({ ...spot, state: where, ...more, confirmedBy: by }), by, more);
}
