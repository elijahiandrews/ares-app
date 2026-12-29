// Seven more places whose free public files hold dated sales AND house sizes, graded together on 2026-12-28 (Elijah: "do this
// for every market at once"; `packages/rellm/bench/every-market.ts` has the test). One entry per place, two jobs:
//   page:   one page of recorded sales, joined to the house's size and ZIP, for the loader (`atlasLoad.ts`);
//   houses: one house's own record, by parcel number or by house number and ZIP, for the search and the agents.
// Never asked for: an owner's, buyer's or seller's name.
//
// Terms, read 2026-12-28: Milwaukee CC BY, Washington DC CC BY 4.0, Allegheny CC0, New York City no restrictions, Denver as is with
// no limit on use, Cook County open data (the source Chicago already uses), Franklin County none posted.
// Left out: Fairfax County, VA, which allows only internal or personal use.
import type { Sale } from "../types";
import type { MarketParcel } from "../markets";
import { ALLEGHENY_SQL } from "./allegheny";
import { COOK_HOMES, cookToSales, pin14, type CookSaleRow } from "./cookHomes";
import { cookPlaces, LIVE_MARKETS } from "../markets";

type Row = Record<string, any>;
type Fetch = typeof fetch;
export type CitySale = Sale & { deedKey?: string };
export interface CityPage { returned: number; /** Where the next page starts, or null at the end. */ next: number | null; sales: CitySale[] }
export type HouseAsk = { ids: string[] } | { number: string; zip: string };
export interface CityHomes {
  id: string;
  state: string;
  /** Null when the sales already load another way (New York City, Allegheny). */
  page: ((offset: number, sinceIso: string, f?: Fetch) => Promise<CityPage>) | null;
  houses(ask: HouseAsk, f?: Fetch): Promise<MarketParcel[]>;
}

const text = (v: unknown) => String(v ?? "").replace(/\s+/g, " ").trim();
const num = (v: unknown): number | null => { const n = Number(String(v ?? "").replace(/[$,]/g, "")); return Number.isFinite(n) && n > 0 ? n : null; };
/** A size a house can have; anything else is a slip in the file. */
const size = (v: unknown) => { const n = num(v); return n != null && n >= 300 && n <= 15_000 ? n : null; };
const zip5 = (v: unknown) => text(v).match(/^\d{5}/)?.[0] ?? "";
const day = (ms: unknown) => new Date(Number(ms)).toISOString().slice(0, 10);
const chunks = <T,>(xs: T[], n: number) => Array.from({ length: Math.ceil(xs.length / n) }, (_, i) => xs.slice(i * n, i * n + n));
/** Ids as SQL text: quotes doubled, anything that isn't id-like refused. */
const ids = (xs: string[]) => xs.filter((i) => /^[\w .:/-]{1,60}$/.test(i)).map((i) => `'${i}'`).join(",");
const MIN_PRICE = 10_000;

async function getJson(url: string, f: Fetch, init: RequestInit = {}, ms = 40_000): Promise<any> {
  const r = await f(url, { ...init, signal: AbortSignal.timeout(ms) });
  if (!r.ok) throw new Error(`county service failed: HTTP ${r.status}`);
  const b = await r.json();
  if (b?.error) throw new Error("county service failed: service error");
  return b;
}
const arc = async (layer: string, q: Record<string, string>, f: Fetch, ms?: number): Promise<{ attributes: Row; centroid?: { x?: number; y?: number } }[]> =>
  (await getJson(`${layer}/query`, f, { method: "POST", body: new URLSearchParams({ f: "json", returnGeometry: "false", ...q }) }, ms)).features ?? [];
/** Records by id, a few hundred at a time. */
async function byId(layer: string, col: string, list: string[], fields: string, f: Fetch, where = "1=1"): Promise<Row[]> {
  const parts = chunks([...new Set(list)], 200), out: Row[] = [];
  // three requests at a time
  for (const three of chunks(parts, 3)) out.push(...(await Promise.all(three.map(async (part) => { const l = ids(part); return l ? (await arc(layer, { where: `${col} IN (${l}) AND (${where})`, outFields: fields }, f)).map((x) => x.attributes) : []; }))).flat());
  return out;
}
/** One page of a sales table by record id. */
async function pageOf(layer: string, where: string, fields: string, after: number, f: Fetch, n = 2000): Promise<{ rows: Row[]; next: number | null }> {
  const rows = (await arc(layer, { where: `(${where}) AND OBJECTID>${after}`, outFields: `OBJECTID,${fields}`, orderByFields: "OBJECTID", resultRecordCount: String(n) }, f)).map((x) => x.attributes);
  const last = Number(rows.at(-1)?.OBJECTID);
  return { rows, next: rows.length && last > after ? last : null };
}
const made = (h: MarketParcel, saleDate: string, price: number, armsLength: boolean, deedKey?: string): CitySale => ({
  address: h.address, zip: h.zip, saleDate, price, sqft: h.sqft, buyer: "", seller: "", armsLength, condition: "unknown", parcelId: h.parcelId, lat: null, lng: null, facts: { yearBuilt: h.yearBuilt }, ...(deedKey ? { deedKey } : {}),
});
const house = (o: { id: string; address: string; zip: string; sqft: unknown; built: unknown; at?: { x?: number; y?: number } }): MarketParcel => {
  const yearBuilt = num(o.built);
  return { parcelId: o.id, address: text(o.address), zip: o.zip, sqft: size(o.sqft), yearBuilt, location: o.at?.x != null && o.at?.y != null ? { lat: o.at.y, lng: o.at.x } : null, facts: { yearBuilt } };
};
/** Only a digit string can be a house number, and only five digits a ZIP: both go into a query. */
const safe = (a: { number: string; zip: string }) => /^\d{1,6}$/.test(a.number) && /^\d{5}$/.test(a.zip);

// ---------- Denver ----------
const DENVER = "https://services1.arcgis.com/zdB7qR0BtYrg0Xpl/arcgis/rest/services";
const DENVER_LOTS = `${DENVER}/ODC_PROP_PARCELS_A/FeatureServer/245`;
/** Houses and rowhouses with one home on the lot; condos are left out. */
const DENVER_HOUSES = "RES_ABOVE_GRADE_AREA>0 AND TOT_UNITS=1 AND (D_CLASS_CN LIKE 'SFR%' OR D_CLASS_CN='RESIDENTIAL-ROWHOUSE')";
const DENVER_COLS = "SCHEDNUM,SITUS_ADDRESS_LINE1,SITUS_ZIP,RES_ABOVE_GRADE_AREA,RES_ORIG_YEAR_BUILT";
const denverHouse = (a: Row, at?: { x?: number; y?: number }) => house({ id: text(a.SCHEDNUM), address: a.SITUS_ADDRESS_LINE1, zip: zip5(a.SITUS_ZIP), sqft: a.RES_ABOVE_GRADE_AREA, built: a.RES_ORIG_YEAR_BUILT, at });
/** Warranty deeds. The file has no valid-sale mark, so quitclaims, estates and the rest are kept but never a market price. */
const DENVER_DEEDS = /^(WD|SW|GW|BS)\b/;
const denver: CityHomes = {
  id: "co-denver", state: "CO",
  /** The parcel file itself: each house's newest sale. The list of every transfer needs a join that can take minutes (it graded 11.7%, this 12.6%). */
  async page(after, since, f = fetch) {
    const { rows, next } = await pageOf(DENVER_LOTS, `${DENVER_HOUSES} AND SALE_YEAR>=${since.slice(0, 4)} AND SALE_PRICE>=${MIN_PRICE}`, `${DENVER_COLS},SALE_YEAR,SALE_MONTHDAY,SALE_PRICE,ASAL_INSTR,RECEPTION_NUM`, after, f);
    const lots = new Map<string, number>();
    for (const r of rows) lots.set(text(r.RECEPTION_NUM), (lots.get(text(r.RECEPTION_NUM)) ?? 0) + 1);
    return { returned: rows.length, next, sales: rows.flatMap((r) => {
      const h = denverHouse(r), md = text(r.SALE_MONTHDAY).padStart(4, "0"), date = `${r.SALE_YEAR}-${md.slice(0, 2)}-${md.slice(2)}`, price = num(r.SALE_PRICE), deed = text(r.RECEPTION_NUM);
      if (!h.zip || !price || date < since || !Number.isFinite(Date.parse(date))) return [];
      // one deed over several houses is one sale, and never a market price for one of them
      return [made(h, date, price, DENVER_DEEDS.test(text(r.ASAL_INSTR)) && (!deed || lots.get(deed) === 1), deed ? `deed:${deed}|${date}|${Math.round(price)}` : undefined)];
    }) };
  },
  async houses(ask, f = fetch) {
    if ("ids" in ask) return (await byId(DENVER_LOTS, "SCHEDNUM", ask.ids, DENVER_COLS, f, DENVER_HOUSES)).map((a) => denverHouse(a));
    if (!safe(ask)) return [];
    return (await arc(DENVER_LOTS, { where: `(${DENVER_HOUSES}) AND SITUS_ZIP LIKE '${ask.zip}%' AND SITUS_ADDRESS_LINE1 LIKE '${ask.number} %'`, outFields: DENVER_COLS, returnCentroid: "true", outSR: "4326" }, f, 15_000)).map((x) => denverHouse(x.attributes, x.centroid));
  },
};

// ---------- Columbus (Franklin County, OH) ----------
const COLUMBUS_SALES = "https://services1.arcgis.com/7r2Wl09a1Apy459r/arcgis/rest/services/ValidSalePoints_CYHV/FeatureServer/0";
const COLUMBUS_LOTS = "https://gis.franklincountyohio.gov/hosting/rest/services/ParcelFeatures/Parcel_Features/MapServer/0";
const COLUMBUS_HOUSES = "CLASSCD IN ('510','511')", COLUMBUS_COLS = "PARCELID,SITEADDRESS,ZIPCD,RESFLRAREA_AG,RESYRBLT";
const columbusHouse = (a: Row) => house({ id: text(a.PARCELID), address: a.SITEADDRESS, zip: zip5(a.ZIPCD), sqft: a.RESFLRAREA_AG, built: a.RESYRBLT });
const columbus: CityHomes = {
  id: "oh-franklin", state: "OH",
  /** The Auditor's own list of valid sales of one property: every row is a market sale. Each house's newest only. */
  async page(after, since, f = fetch) {
    const { rows, next } = await pageOf(COLUMBUS_SALES, `SALE_DATE>=DATE '${since}' AND SALE_PRICE>=${MIN_PRICE}`, "PARCELID,SALE_DATE,SALE_PRICE", after, f);
    const at = new Map((await byId(COLUMBUS_LOTS, "PARCELID", rows.map((r) => text(r.PARCELID)), COLUMBUS_COLS, f, COLUMBUS_HOUSES)).map((a) => [text(a.PARCELID), columbusHouse(a)]));
    return { returned: rows.length, next, sales: rows.flatMap((r) => { const h = at.get(text(r.PARCELID)), p = num(r.SALE_PRICE); return h && p ? [made(h, day(r.SALE_DATE), p, true)] : []; }) };
  },
  async houses(ask, f = fetch) {
    if ("ids" in ask) return (await byId(COLUMBUS_LOTS, "PARCELID", ask.ids, COLUMBUS_COLS, f, COLUMBUS_HOUSES)).map(columbusHouse);
    if (!safe(ask)) return [];
    return (await arc(COLUMBUS_LOTS, { where: `${COLUMBUS_HOUSES} AND ZIPCD LIKE '${ask.zip}%' AND SITEADDRESS LIKE '${ask.number} %'`, outFields: COLUMBUS_COLS }, f, 15_000)).map((x) => columbusHouse(x.attributes));
  },
};

// ---------- Washington, DC ----------
const DC = "https://maps2.dcgis.dc.gov/dcgis/rest/services/DCGIS_DATA";
const DC_SALES = `${DC}/Property_and_Land_WebMercator/FeatureServer/57`, DC_SIZES = `${DC}/Property_and_Land_WebMercator/FeatureServer/25`, DC_LOTS = `${DC}/Property_and_Land/MapServer/40`;
/** Rowhouses, detached and semi-detached homes. */
const DC_HOUSES = "USECODE IN ('011','012','013')";
/** The city writes a square and lot in twelve places ("1069    0047"); our tables keep one space ("1069 0047"). */
export const dcParcel = (id: string) => { const [a, b, ...rest] = text(id).split(" "); return b && !rest.length ? a.padEnd(12 - b.length) + b : text(id); };
async function dcHouses(lots: Row[], f: Fetch): Promise<MarketParcel[]> {
  const sized = new Map<string, Row>();
  // the first building on the lot
  for (const a of await byId(DC_SIZES, "SSL", lots.map((x) => dcParcel(x.SSL)), "SSL,GBA,AYB,BLDG_NUM", f, "BLDG_NUM=1")) sized.set(text(a.SSL), a);
  return lots.map((x) => { const a = text(x.PREMISEADD), z = a.match(/^(.*?) WASHINGTON DC (\d{5})/), s = sized.get(text(x.SSL)); return house({ id: text(x.SSL), address: z?.[1] ?? a, zip: z?.[2] ?? "", sqft: s?.GBA, built: s?.AYB }); });
}
const dc: CityHomes = {
  id: "dc-washington", state: "DC",
  /** Every recorded sale, with the tax office's mark: Q is a sale it uses as a market price. */
  async page(after, since, f = fetch) {
    const { rows, next } = await pageOf(DC_SALES, `SALE_DATE>=DATE '${since}' AND SALE_PRICE>=${MIN_PRICE}`, "SSL,SALE_DATE,SALE_PRICE,QUALIFIED", after, f, 1000);
    const lots = await byId(DC_LOTS, "SSL", rows.map((r) => String(r.SSL ?? "")), "SSL,PREMISEADD", f, DC_HOUSES);
    const at = new Map((await dcHouses(lots, f)).map((h) => [h.parcelId, h]));
    return { returned: rows.length, next, sales: rows.flatMap((r) => { const h = at.get(text(r.SSL)), p = num(r.SALE_PRICE); return h?.zip && p ? [made(h, day(r.SALE_DATE), p, r.QUALIFIED === "Q")] : []; }) };
  },
  async houses(ask, f = fetch) {
    if (!("ids" in ask) && !safe(ask)) return [];
    const lots = "ids" in ask ? await byId(DC_LOTS, "SSL", ask.ids.map(dcParcel), "SSL,PREMISEADD", f, DC_HOUSES)
      : (await arc(DC_LOTS, { where: `${DC_HOUSES} AND PREMISEADD LIKE '${ask.number} %' AND PREMISEADD LIKE '% ${ask.zip}%'`, outFields: "SSL,PREMISEADD" }, f, 15_000)).map((x) => x.attributes);
    return dcHouses(lots, f);
  },
};

// ---------- Milwaukee ----------
const MKE = "https://data.milwaukee.gov/api/3/action/package_show?id=property-sales-data";
const MKE_LOTS = "https://milwaukeemaps.milwaukee.gov/arcgis/rest/services/property/parcels_mprop/MapServer/2";
const MKE_HOUSES = "C_A_CLASS='1' AND NR_UNITS=1 AND BLDG_AREA>0", MKE_COLS = "TAXKEY,HOUSE_NR_LO,HOUSE_NR_SFX,SDIR,STREET,STTYPE,GEO_ZIP_CODE,BLDG_AREA,YR_BUILT";
/** The state's parcel file, where our leads come from, puts the county's 079 in front of the city's tax key. */
const mkeId = (key: unknown) => `079${text(key).padStart(10, "0")}`;
const mkeHouse = (a: Row) => house({ id: mkeId(a.TAXKEY), address: [a.HOUSE_NR_LO, a.HOUSE_NR_SFX, a.SDIR, a.STREET, a.STTYPE].map(text).filter(Boolean).join(" "), zip: zip5(a.GEO_ZIP_CODE), sqft: a.BLDG_AREA, built: a.YR_BUILT });
/** Rows of a comma-separated file, quotes honored. */
export function csvRows(s: string): Row[] {
  const lines = s.replace(/^\uFEFF/, "").split(/\r?\n/).filter(Boolean).map((l) => (l.match(/("([^"]|"")*"|[^,]*)(,|$)/g) ?? []).slice(0, l.endsWith(",") ? undefined : -1).map((c) => c.replace(/,$/, "").replace(/^"|"$/g, "").replace(/""/g, '"').trim()));
  const head = lines[0] ?? [];
  return lines.slice(1).map((r) => Object.fromEntries(head.map((h, i) => [h, r[i] ?? ""])));
}
const mkeDay = (v: unknown) => { const m = text(v).match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/); return m ? `${m[3]}-${m[1].padStart(2, "0")}-${m[2].padStart(2, "0")}` : text(v).slice(0, 10); };
const milwaukee: CityHomes = {
  id: "wi-milwaukee", state: "WI",
  /** One file a year, every row an arm's-length sale by the Assessor's check. A page is a year, oldest first. */
  async page(year, since, f = fetch) {
    const from = Number(since.slice(0, 4)), y = Math.max(year, from);
    const all = ((await getJson(MKE, f)).result?.resources ?? []) as Row[], years = all.filter((r) => /^20\d\d$/.test(text(r.name)) && Number(r.name) >= y).sort((a, b) => Number(a.name) - Number(b.name));
    if (!years.length) throw new Error("no sales file on the city's page");
    const r = await f(years[0].url, { signal: AbortSignal.timeout(40_000) });
    if (!r.ok) throw new Error(`county service failed: HTTP ${r.status}`);
    const rows = csvRows(await r.text()).filter((x) => x.PropType === "Residential" && Number(x.Units) === 1);
    if (!rows.length) throw new Error("no sales in the city's file");
    const lots = new Map((await byId(MKE_LOTS, "TAXKEY", rows.map((x) => text(x.taxkey).padStart(10, "0")), MKE_COLS, f)).map((a) => [mkeId(a.TAXKEY), mkeHouse(a)]));
    return { returned: rows.length, next: years[1] ? Number(years[1].name) : null, sales: rows.flatMap((x) => {
      const h = lots.get(mkeId(x.taxkey)), p = num(x.Sale_price), d = mkeDay(x.Sale_date);
      // the size and age written on the sale itself are the house as it sold
      return h?.zip && p && p >= MIN_PRICE && d >= since ? [made({ ...h, address: text(x.Address) || h.address, sqft: size(x.FinishedSqft), yearBuilt: num(x.Year_Built) }, d, p, true)] : [];
    }) };
  },
  async houses(ask, f = fetch) {
    if ("ids" in ask) return (await byId(MKE_LOTS, "TAXKEY", ask.ids.map((i) => i.replace(/^079(?=\d{10}$)/, "")), MKE_COLS, f, MKE_HOUSES)).map(mkeHouse);
    if (!safe(ask)) return [];
    return (await arc(MKE_LOTS, { where: `${MKE_HOUSES} AND GEO_ZIP_CODE LIKE '${ask.zip}%' AND HOUSE_NR_LO=${ask.number}`, outFields: MKE_COLS }, f, 15_000)).map((x) => mkeHouse(x.attributes));
  },
};

// ---------- Chicago's suburbs (Cook County outside the city) ----------
const COOK_PAGE = 1000;
const suburbs: CityHomes = {
  id: "cook-suburbs", state: "IL",
  /** The same Assessor files and rules as Chicago (`markets.ts` cook), for the 30 townships outside it. */
  async page(offset, since, f = fetch) {
    const rows: CookSaleRow[] = await getJson(`${COOK_HOMES.sales}?${new URLSearchParams({
      $select: "pin,sale_date,sale_price,class,township_code,is_multisale,sale_filter_same_sale_within_365,sale_filter_less_than_10k,sale_filter_deed_type",
      $where: `sale_date >= '${since}T00:00:00' AND township_code < '70' AND class in ('202','203','204','205','206','207','208','209','210','234','278','295')`, $order: "sale_date,pin,sale_price", $limit: String(COOK_PAGE), $offset: String(offset),
    })}`, f);
    const { chars, places, streets } = await cookPlaces([...new Set(rows.map((r) => pin14(r.pin)))], f, true);
    return { returned: rows.length, next: rows.length >= COOK_PAGE ? offset + rows.length : null, sales: cookToSales(rows, chars, places).filter((s) => s.price >= MIN_PRICE).map((s) => ({ ...s, address: streets.get(s.parcelId!) ?? s.address })) };
  },
  async houses(ask, f = fetch) {
    if (!("ids" in ask)) return []; // found by its whole street: see `findCityHouse`
    const { chars, places, streets } = await cookPlaces(ask.ids.map(pin14), f, true);
    return ask.ids.flatMap((id) => { const p = pin14(id), s = cookToSales([{ pin: p, sale_date: "1900-01-01", sale_price: 1, class: "202" } as CookSaleRow], chars, places)[0]; return s ? [{ parcelId: id, address: streets.get(p) ?? p, zip: s.zip, sqft: s.sqft, yearBuilt: s.facts?.yearBuilt ?? null, location: s.lat != null && s.lng != null ? { lat: s.lat, lng: s.lng } : null, facts: s.facts }] : []; });
  },
};

// ---------- New York City ----------
const PLUTO = "https://services5.arcgis.com/GfwWNkhOj9bNBqoJ/arcgis/rest/services/MAPPLUTO/FeatureServer/0";
/** One to three family houses, the kinds whose sales carry a size (`newYorkCity.ts`). */
const NYC_HOUSES = "BldgArea>0 AND NumBldgs<=2 AND (BldgClass LIKE 'A%' OR BldgClass LIKE 'B%' OR BldgClass='C0')", NYC_COLS = "BBL,Address,ZipCode,BldgArea,YearBuilt";
const nycHouse = (a: Row, at?: { x?: number; y?: number }) => house({ id: String(Math.round(Number(a.BBL))), address: a.Address, zip: zip5(a.ZipCode), sqft: a.BldgArea, built: a.YearBuilt, at });
const nyc: CityHomes = {
  id: "ny-nyc", state: "NY", page: null,
  async houses(ask, f = fetch) {
    if ("ids" in ask) {
      const l = ids(ask.ids.filter((i) => /^\d{10}$/.test(i)).slice(0, 200));
      return l ? (await arc(PLUTO, { where: `BBL IN (${l}) AND (${NYC_HOUSES})`, outFields: NYC_COLS, returnCentroid: "true", outSR: "4326" }, f)).map((x) => nycHouse(x.attributes, x.centroid)) : [];
    }
    if (!safe(ask)) return [];
    // Queens writes "111-19": people type it with the dash (the number is then "111") or without it ("11119")
    const dashed = /^\d{4,5}$/.test(ask.number) ? ` OR Address LIKE '${ask.number.replace(/(\d\d)$/, "-$1")} %'` : "";
    return (await arc(PLUTO, { where: `${NYC_HOUSES} AND ZipCode=${ask.zip} AND (Address LIKE '${ask.number} %' OR Address LIKE '${ask.number}-%'${dashed})`, outFields: NYC_COLS, returnCentroid: "true", outSR: "4326" }, f, 15_000)).map((x) => nycHouse(x.attributes, x.centroid));
  },
};

// ---------- Pittsburgh (Allegheny County, PA) ----------
const allegheny: CityHomes = {
  id: "pa-allegheny", state: "PA", page: null,
  async houses(ask, f = fetch) {
    const l = "ids" in ask ? ids(ask.ids.slice(0, 200)) : "";
    if ("ids" in ask ? !l : !safe(ask)) return [];
    const where = "ids" in ask ? `"PARID" IN (${l})` : `"PROPERTYHOUSENUM"='${ask.number}' AND "PROPERTYZIP"='${ask.zip}'`;
    const sql = `SELECT "PARID","PROPERTYHOUSENUM","PROPERTYFRACTION","PROPERTYADDRESS","PROPERTYZIP","FINISHEDLIVINGAREA","YEARBLT" FROM "9a1c60bd-f9f7-4aba-aeb7-af8c3aaa44e5" WHERE ${where} AND "USEDESC" IN ('SINGLE FAMILY','TOWNHOUSE','ROWHOUSE') LIMIT 300`;
    const rows = ((await getJson(`${ALLEGHENY_SQL}?${new URLSearchParams({ sql })}`, f, {}, 15_000)).result?.records ?? []) as Row[];
    return rows.map((a) => house({ id: text(a.PARID), address: [a.PROPERTYHOUSENUM, a.PROPERTYFRACTION, a.PROPERTYADDRESS].map(text).filter(Boolean).join(" "), zip: zip5(a.PROPERTYZIP), sqft: a.FINISHEDLIVINGAREA, built: a.YEARBLT }));
  },
};

export const CITY_HOMES: CityHomes[] = [milwaukee, columbus, denver, dc, suburbs, nyc, allegheny];
export const cityHomes = (id: string | null | undefined): CityHomes | null => CITY_HOMES.find((c) => c.id === id) ?? null;
/** Cook's records are searched by the whole street, the way Chicago's are. */
export const cookHouse = (address: string, zip: string, f: Fetch) => LIVE_MARKETS.cook.findParcel!(address, zip, f);
