/**
 * Property rolls on open data portals, asked for one address at a time: the house's own size, age and place, for cities
 * whose sales are loaded but whose parcels aren't an ArcGIS layer (`arcCountyList.ts`). Free, keyless, read Dec 28, 2026.
 *  - New York City: PLUTO, https://data.cityofnewyork.us/d/64uk-42ks (Department of City Planning). Its building area is the
 *    `gross_square_feet` of the city's sales files: the same on 298 of 300 houses sold in 2026.
 *  - Pittsburgh: Allegheny County assessments, https://data.wprdc.org/dataset/property-assessments (CC0).
 * No owner names are asked for. Only houses of the kinds that were graded come back: anything else keeps its record.
 */
import type { MarketParcel } from "../markets";

export interface Roll { url: (number: string, zip: string) => string; read: (body: unknown) => MarketParcel[] }

const text = (v: unknown) => String(v ?? "").replace(/\s+/g, " ").trim();
const num = (v: unknown): number | null => { const n = Number(v); return v != null && v !== "" && Number.isFinite(n) && n > 0 ? n : null; };
const size = (v: unknown) => { const n = num(v); return n != null && n >= 300 && n <= 15_000 ? n : null; };
/** A house number as the files write it ("828", "111-19", "12A"), or an error: it goes into a query. */
const safe = (number: string, zip: string) => { if (!/^\d[\dA-Z-]{0,9}$/.test(number) || !/^\d{5}$/.test(zip)) throw new Error("not a house number and ZIP"); };

const PLUTO = "https://data.cityofnewyork.us/resource/64uk-42ks.json";
/** One and two family houses (A, B) and three family houses (C0). */
const NYC_HOUSE = /^(A\d|B\d|C0)$/;
const nyc: Roll = {
  url(number, zip) {
    safe(number, zip);
    return `${PLUTO}?${new URLSearchParams({ $select: "bbl,address,zipcode,bldgclass,bldgarea,yearbuilt,latitude,longitude", $where: `zipcode='${zip}' AND starts_with(address,'${number} ')`, $limit: "500" })}`;
  },
  read(body) {
    if (!Array.isArray(body)) throw new Error("county service failed: no list in the answer");
    return (body as Record<string, unknown>[]).filter((r) => NYC_HOUSE.test(text(r.bldgclass))).map((r) => {
      const [lat, lng, yearBuilt] = [Number(r.latitude), Number(r.longitude), num(r.yearbuilt)];
      return { parcelId: text(r.bbl).split(".")[0], address: text(r.address), zip: text(r.zipcode), sqft: size(r.bldgarea), yearBuilt, location: lat && lng ? { lat, lng } : null, facts: { yearBuilt } };
    }).filter((h) => h.parcelId && h.address);
  },
};

const WPRDC = "https://data.wprdc.org/api/3/action/datastore_search_sql";
const ROLL = '"9a1c60bd-f9f7-4aba-aeb7-af8c3aaa44e5"';
/** Condos and homes of two to four families missed by about half in the test (8 of them), so they aren't valued. */
const PGH_HOUSES = ["SINGLE FAMILY", "TOWNHOUSE", "ROWHOUSE"];
const allegheny: Roll = {
  url(number, zip) {
    safe(number, zip);
    const sql = `SELECT "PARID", "PROPERTYHOUSENUM", "PROPERTYFRACTION", "PROPERTYADDRESS", "PROPERTYUNIT", "PROPERTYZIP", "FINISHEDLIVINGAREA", "YEARBLT", "LOTAREA", "BEDROOMS", "FULLBATHS", "HALFBATHS", "STORIES", "STYLEDESC"
 FROM ${ROLL} WHERE "PROPERTYHOUSENUM" = '${Number.parseInt(number, 10)}' AND "PROPERTYZIP" = '${zip}' AND "USEDESC" IN (${PGH_HOUSES.map((x) => `'${x}'`).join(", ")}) LIMIT 500`;
    return `${WPRDC}?${new URLSearchParams({ sql: sql.replace(/\n */g, " ") })}`;
  },
  read(body) {
    const rows = (body as { result?: { records?: Record<string, unknown>[] } } | null)?.result?.records;
    if (!Array.isArray(rows)) throw new Error("county service failed: no list in the answer");
    return rows.map((r) => {
      const yearBuilt = num(r.YEARBLT), unit = text(r.PROPERTYUNIT);
      return {
        parcelId: text(r.PARID), address: [text(r.PROPERTYHOUSENUM), text(r.PROPERTYFRACTION), text(r.PROPERTYADDRESS), unit && !/^(UNIT|APT|#)/i.test(unit) ? `UNIT ${unit}` : unit].filter(Boolean).join(" "),
        zip: text(r.PROPERTYZIP), sqft: size(r.FINISHEDLIVINGAREA), yearBuilt, location: null,
        facts: { yearBuilt, lotSqft: num(r.LOTAREA), beds: num(r.BEDROOMS), baths: (num(r.FULLBATHS) ?? 0) + 0.5 * (num(r.HALFBATHS) ?? 0) || null, stories: num(r.STORIES), style: text(r.STYLEDESC) || null },
      };
    }).filter((h) => h.parcelId && h.address);
  },
};

export const ROLLS: Record<string, Roll> = { "ny-nyc": nyc, "pa-allegheny": allegheny };
