import type { Sale } from "../types";
import { inflateBlocks } from "./inflate";
import { zipDirectory } from "./indiana";

/**
 * Hamilton County, TN (Chattanooga) home sales: the Assessor of Property's own exports (read Jan 2, 2027), free and
 * keyless at https://www.hamiltontn.gov/DownloadRecords.aspx. The county's website policy gives everything "as is" and sets
 * no limit on use. Two zips of one file each:
 *  - AssessorExport.csv: a row a parcel, with its address, land use, land value and last four deeds;
 *  - AssessorBuildingExport.txt: a 1,000-character record a building, with its year built and size.
 * The columns and codes are in the county's AssessorExtractLayout.pdf.
 *
 * What the files don't say: the seller; whether a recent sale was checked (the layout has a code for it, blank on every
 * priced sale since 2024); and the house's ZIP, which is known only where the owner's mail goes to the house itself.
 * "Size/area" isn't explained further. Its median is about 1,800 sq ft for the one-family houses sold and it grows with the
 * stories, so it is taken as the house's floor area.
 */
export const HAMILTON_FILES = "https://www.hamiltontn.gov/_downloadsAssessor/";
/** Below this a recorded price is nominal, as for the other counties. */
export const HAMILTON_MIN_PRICE = 10_000;
/** The least each file unpacks to, a quarter under Jan 2, 2027's. A shorter one is still being written. */
export const HAMILTON_LEAST = { parcels: 97_000_000, buildings: 115_000_000 };
/**
 * A house built in the year it was sold, or later, at less than this a square foot over the county's value for its land:
 * what changed hands was the lot. Counted deed by deed, few such sales fall between $45 and $90.
 */
export const HAMILTON_LOT_PPSF = 60;
/** Stands in for the land where the county hasn't valued it yet (0): the middle land value of the other new homes sold. */
export const HAMILTON_LAND = 70_000;
/**
 * Court tax sales, and the owners' payments to buy their houses back, seem to be written in books of their own, far below
 * the ones deeds are going into: since 2025, 292 entries in books 11220 to 11256, 126 of them on June 27, 2025, beside
 * 36,728 in books 13789 to 14534. In 2019 and 2020 the county coded entries in such books "tax sale" and "decree of
 * redemption"; the code is blank now. A book this far under the middle one of its year is taken as one of them. A fixed
 * number won't do: 11250 was an ordinary book in 2017.
 */
export const HAMILTON_COURT_BOOKS = 1_000;

const COLUMNS = ["OWNER_NAME_1", "ST_ADDRESS", "MAP", "GROUP", "PARCEL", "STATE_GRID", "MAIL_ST_NAME", "MAIL_STATE", "MAIL_ZIP", "LAND_USE_CODE", "LAND_VALUE"] as const;
const SLOTS = [1, 2, 3, 4] as const;
const DEED = ["DATE", "CONSIDERATION", "BOOK", "PAGE", "TYPE", "CONF"] as const;

export type HamiltonDeed = Record<(typeof DEED)[number], string>;
/** One parcel with its deeds, newest first. The owner's name tells one buyer's deeds apart and only says business or person once saved (`toMarketRows`). */
export type HamiltonParcel = Record<(typeof COLUMNS)[number], string> & { deeds: HamiltonDeed[] };
export interface HamiltonBuilding { card: number; type: string; yearBuilt: number | null; sqft: number | null }
export interface HamiltonData { parcels: HamiltonParcel[]; buildings: Map<string, HamiltonBuilding> }
export type HamiltonSale = Sale & { saleKey: string };
export interface HamiltonPage { sales: HamiltonSale[]; next: number | null }

/**
 * A home by the county's land use. 113 is four to nine apartments, 117 more, 141 a trailer. 118 isn't in the county's
 * table: it is mostly town homes, and counts as what the building file says stands there.
 */
export function hamiltonHome(use: string, building?: string): string | null {
  switch (Number(use)) {
    case 111: return "one family";
    case 112: case 114: return "two family";
    case 115: return "three family";
    case 116: return "condo";
    case 118: return ({ "Town Home": "town home", "Condominium": "condo", "Single - Family Residence": "one family" } as Record<string, string>)[building ?? ""] ?? null;
    default: return null;
  }
}

/** "12-23-2026" as a date; null unless a real day. 01-01-1900 stands for none. */
export function hamiltonDay(v: string): string | null {
  const m = /^(\d\d)-(\d\d)-(\d{4})$/.exec(v);
  if (!m) return null;
  const iso = `${m[3]}-${m[1]}-${m[2]}`;
  const t = Date.parse(`${iso}T00:00:00Z`);
  return Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === iso ? iso : null;
}

/** A day a year before another: a sale at the edge of the 24 months is checked against the year before it. */
const yearBefore = (iso: string) => new Date(Date.parse(iso) - 366 * 864e5).toISOString().slice(0, 10);

// ---------- reading the files ----------

/** The fields of one line: text in quotes, numbers bare and padded. One that isn't wanted comes back empty. */
function cells(line: string, want?: ReadonlySet<number>): string[] {
  const out: string[] = [];
  const put = (from: number, to: number) => out.push(!want || want.has(out.length) ? line.slice(from, to).replaceAll('""', '"').trim() : "");
  for (let i = 0; i <= line.length;) {
    let end: number;
    if (line.charCodeAt(i) === QUOTE) {
      end = line.indexOf('"', i + 1);
      while (end >= 0 && line.charCodeAt(end + 1) === QUOTE) end = line.indexOf('"', end + 2); // a quote written twice
      if (end < 0) break;
      put(i + 1, end);
      end++;
    } else {
      end = line.indexOf(",", i);
      if (end < 0) end = line.length;
      put(i, end);
    }
    i = end + 1;
  }
  return out;
}

const QUOTE = 34, DASH = 45, CR = 13, LF = 10;
/** The sale days' places among the quoted fields, counted from the line's end: every fifth, from the tenth. */
const LAST_DAY = 10, FIRST_DAY = 25;

/** Whether one of the line's four sale days is in these years. Most lines aren't, and are never turned into text. */
export function soldIn(b: Uint8Array, start: number, end: number, first: number, last: number): boolean {
  let q = end;
  for (let field = 1; field <= FIRST_DAY; field++) {
    do q--; while (q > start && b[q] !== QUOTE); // its closing quote
    if (q <= start) return true; // not the usual shape: read it in full
    if (field >= LAST_DAY && field % 5 === 0) {
      if (b[q - 5] !== DASH) { if (b[q - 1] !== QUOTE) return true; } // an empty day is no day
      else {
        const year = (b[q - 4] - 48) * 1000 + (b[q - 3] - 48) * 100 + (b[q - 2] - 48) * 10 + b[q - 1] - 48;
        if (year >= first && year <= last) return true;
      }
    }
    do q--; while (q > start && b[q] !== QUOTE); // and its opening one
  }
  return false;
}

/**
 * The parcels with a deed in these years. The line with the column names was sorted in among the others (the 30,580th
 * on Jan 2, 2027), so the lines are kept until it has been seen. Lines end in CR LF; a lone LF is a break inside a field.
 */
export function hamiltonParcels(packed: Uint8Array, size: number, first: number, last: number): HamiltonParcel[] {
  const decoder = new TextDecoder("latin1");
  const kept: string[] = [];
  let top: string[] | null = null;
  let rest: Uint8Array = new Uint8Array(0); // the line a block ended in
  const line = (b: Uint8Array, start: number, end: number) => {
    if (!soldIn(b, start, end, first, last)) return;
    const text = decoder.decode(b.subarray(start, end));
    if (text.startsWith('"GISLINK"')) top = cells(text); else kept.push(text);
  };
  inflateBlocks(packed, size, (block) => {
    let a = 0;
    for (let n = block.indexOf(LF); n >= 0; n = block.indexOf(LF, n + 1)) {
      if ((n ? block[n - 1] : rest[rest.length - 1]) !== CR) continue;
      if (a || !rest.length) line(block, a, n - 1);
      else {
        const whole = new Uint8Array(rest.length + n);
        whole.set(rest);
        whole.set(block.subarray(0, n), rest.length);
        line(whole, 0, whole.length - 1);
        rest = new Uint8Array(0);
      }
      a = n + 1;
    }
    const tail = new Uint8Array((a ? 0 : rest.length) + block.length - a);
    if (!a) tail.set(rest);
    tail.set(block.subarray(a), tail.length - (block.length - a));
    rest = tail;
    return true;
  });
  if (rest.length) line(rest, 0, rest.length);
  if (!top) throw new Error("the parcel file has no line of column names");
  const names: string[] = top;
  const at = (name: string) => { const i = names.indexOf(name); if (i < 0) throw new Error(`the parcel file has no column ${name}`); return i; };
  const place = COLUMNS.map(at);
  const deedAt = SLOTS.map((n) => DEED.map((k) => at(`SALE_${n}_${k}`)));
  const want = new Set([...place, ...deedAt.flat()]);
  return kept.flatMap((text) => {
    const c = cells(text, want);
    // after the last named column each line has an empty field and a comma
    if (c.length < names.length || c.length > names.length + 2) return [];
    const p = { deeds: [] as HamiltonDeed[] } as HamiltonParcel;
    COLUMNS.forEach((k, i) => { p[k] = c[place[i]]; });
    for (const d of deedAt) {
      if (!(Number(c[d[0]].slice(-4)) >= first - 1)) continue; // older than a repeat is looked for
      const [DATE, CONSIDERATION, BOOK, PAGE, TYPE, CONF] = d.map((i) => c[i]);
      p.deeds.push({ DATE, CONSIDERATION, BOOK, PAGE, TYPE, CONF });
    }
    return [p];
  });
}

/** A record and its CR LF. Fields by the layout's own places. */
const RECORD = 1_002;
/** Map, group and parcel, twelve characters each: what both files call a parcel. */
const idOf = (p: HamiltonParcel) => p.MAP.padEnd(12) + p.GROUP.padEnd(12) + p.PARCEL.padEnd(12);

/** A number for the 36 bytes an id is written in, so that most records are passed over without being turned into text. */
function hash(b: Uint8Array, a: number): number {
  let h = 0;
  for (let i = a; i < a + 36; i++) h = (Math.imul(h, 31) + b[i]) | 0;
  return h;
}

/** The main building on each of these parcels: card 1, else the lowest. The size on each card is the whole parcel's. */
export function hamiltonBuildings(packed: Uint8Array, size: number, ids: ReadonlySet<string>): Map<string, HamiltonBuilding> {
  if (size % RECORD) throw new Error("the building file isn't in the expected form");
  const decoder = new TextDecoder("latin1");
  const out = new Map<string, HamiltonBuilding>();
  const encoder = new TextEncoder();
  const hashes = new Set([...ids].map((id) => hash(encoder.encode(id), 0)));
  const record = (b: Uint8Array, a: number) => {
    if (b[a + RECORD - 2] !== CR || b[a + RECORD - 1] !== LF) throw new Error("the building file isn't in the expected form");
    if (!hashes.has(hash(b, a))) return;
    const id = decoder.decode(b.subarray(a, a + 36));
    if (!ids.has(id)) return;
    const text = decoder.decode(b.subarray(a, a + 530));
    const card = Number(text.slice(520, 530));
    if ((out.get(id)?.card ?? Infinity) <= card) return;
    const year = Number(text.slice(156, 160)), sqft = Math.round(Number(text.slice(180, 200)) / 1e5); // five decimals, no point
    out.set(id, { card, type: text.slice(46, 96).trim(), yearBuilt: year >= 1700 ? year : null, sqft: sqft >= 300 && sqft <= 20_000 ? sqft : null });
  };
  const part = new Uint8Array(RECORD); // the record a block ended in
  let have = 0;
  inflateBlocks(packed, size, (block) => {
    let a = 0;
    if (have) {
      a = Math.min(RECORD - have, block.length);
      part.set(block.subarray(0, a), have);
      have += a;
      if (have < RECORD) return true;
      record(part, 0);
      have = 0;
    }
    for (; a + RECORD <= block.length; a += RECORD) record(block, a);
    part.set(block.subarray(a));
    have = block.length - a;
    return true;
  });
  return out;
}

/** One of the county's zips: the one file in it, still packed. */
async function packedFile(name: string, least: number, f: typeof fetch): Promise<{ packed: Uint8Array; size: number }> {
  const r = await f(`${HAMILTON_FILES}${name}.zip`, { signal: AbortSignal.timeout(60_000) });
  if (!r.ok) { await r.body?.cancel(); throw new Error(`HTTP ${r.status} for ${name}.zip`); }
  const zip = new Uint8Array(await r.arrayBuffer());
  const [entry, ...more] = [...zipDirectory(zip, zip.length).values()];
  if (!entry || more.length) throw new Error(`${name}.zip isn't a zip of one file`);
  if (entry.size < least) throw new Error(`${name} is far shorter than usual`);
  const v = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
  const start = entry.at + 30 + v.getUint16(entry.at + 26, true) + v.getUint16(entry.at + 28, true);
  return { packed: zip.subarray(start, start + entry.packed), size: entry.size };
}

/** The parcels with a deed from `from`'s year to another, each with its older deeds, and the buildings on the homes among them. */
export async function hamiltonData(from: string, year: number, f: typeof fetch = fetch, least = HAMILTON_LEAST): Promise<HamiltonData> {
  let file = await packedFile("AssessorExportCSV", least.parcels, f);
  const parcels = hamiltonParcels(file.packed, file.size, Number(from.slice(0, 4)), year);
  file = { packed: new Uint8Array(0), size: 0 }; // let go of the first file before the second comes in
  const homes = parcels.filter((p) => hamiltonHome(p.LAND_USE_CODE, "Town Home"));
  if (!homes.length) return { parcels: [], buildings: new Map() };
  file = await packedFile("AssessorBuildingExport", least.buildings, f);
  const buildings = hamiltonBuildings(file.packed, file.size, new Set(homes.map(idOf)));
  if (buildings.size <= homes.length / 2) throw new Error("the county's files don't match each other");
  return { parcels, buildings };
}

// ---------- turning deeds into sales ----------

const priceOf = (d: HamiltonDeed) => { const n = Number(d.CONSIDERATION); return Number.isFinite(n) ? n : 0; };

interface Row { parcel: HamiltonParcel; deed: HamiltonDeed; buyer: string }
interface Transfer { key: string; book: string; page: number; date: string; price: number; parcels: string[]; home: HamiltonParcel; use: string; building?: HamiltonBuilding; buyer: string; market: boolean; /** A tax sale or a redemption: see HAMILTON_COURT_BOOKS. */ court: boolean }

/** The lot, not the house: see HAMILTON_LOT_PPSF. */
function lotOnly(p: HamiltonParcel, b: HamiltonBuilding | undefined, date: string, price: number): boolean {
  return !!b?.yearBuilt && !!b.sqft && b.yearBuilt >= Number(date.slice(0, 4)) && price - (Number(p.LAND_VALUE) || HAMILTON_LAND) < HAMILTON_LOT_PPSF * b.sqft;
}

/** One deed: all its rows, a row a parcel. Null unless a home changed hands at a real price. */
function transfer(key: string, date: string, rows: Row[], buildings: HamiltonData["buildings"], court: boolean): Transfer | null {
  const use = (r: Row) => hamiltonHome(r.parcel.LAND_USE_CODE, buildings.get(idOf(r.parcel))?.type);
  const homes = rows.filter((r) => priceOf(r.deed) >= HAMILTON_MIN_PRICE && use(r)).sort((a, b) => (a.parcel.STATE_GRID < b.parcel.STATE_GRID ? -1 : 1));
  // D is a deed of correction: the sale itself is another deed. V is the county's code for a sale of vacant land
  if (!homes.length || rows.some((r) => r.deed.TYPE === "D" || r.deed.CONF === "V")) return null;
  const price = Math.max(...homes.map((r) => priceOf(r.deed)));
  const [{ parcel: home, deed, buyer }] = homes;
  const building = buildings.get(idOf(home));
  const parcels = [...new Set(rows.map((r) => r.parcel.STATE_GRID))];
  if (!court && parcels.length === 1 && lotOnly(home, building, date, price)) return null;
  return {
    key, book: deed.BOOK, page: Number(deed.PAGE), date, price, parcels, home, use: use(homes[0])!, building, buyer, court,
    // the codes are blank on recent sales; W is a warranty deed and C a confirmed sale, anything else is not an ordinary one
    market: parcels.length === 1 && rows.every((r) => /^W?$/.test(r.deed.TYPE) && /^C?$/.test(r.deed.CONF)),
  };
}

/**
 * Home sales since a date, each counted once and keyed by its deed: the year, book and page. The same sale can be written
 * up more than once:
 *  - a deed has a row for every parcel in it, each with the whole price: one sale, and no price for one house;
 *  - on one day, two deeds of the same house (each co-owner's half, or a resale), several to one buyer at one price, or
 *    deeds at one price at most 3 pages apart (a package, a deed a house): the highest is kept, never as a market price;
 *  - again within a year at the same price for the same house: the first one is kept. A house really resold at the
 *    price it was bought for counts once, which is the safe side.
 * Left out: court tax sales and redemptions, and a deed that writes one up again (the same house on the same day, or at
 * the same price within a year after).
 * With no code for a valid sale, one house on one deed at $10,000 or more counts as a market price, as in Nashville and
 * New York: a family sale at a price reads as one, and so would a court sale written in an ordinary book.
 */
export function hamiltonHomeSales(data: HamiltonData, sinceIso: string, toIso: string): HamiltonSale[] {
  const from = yearBefore(sinceIso);
  const days = new Map<string, string | null>(); // the same few hundred days come up again and again
  const dayOf = (v: string) => { let d = days.get(v); if (d === undefined) days.set(v, d = hamiltonDay(v)); return d; };
  const keyOf = (deed: HamiltonDeed) => {
    const date = dayOf(deed.DATE);
    return date && date >= from && date <= toIso && deed.BOOK && deed.PAGE ? `${date.slice(0, 4)}|${deed.BOOK}|${deed.PAGE}` : null;
  };
  // the deeds with a home at a real price: fewer than half, so the others are never grouped
  const rows = new Map<string, { date: string; rows: Row[] }>();
  const books = new Map<string, number[]>();
  for (const parcel of data.parcels) {
    const home = hamiltonHome(parcel.LAND_USE_CODE, "Town Home");
    for (const deed of parcel.deeds) {
      const key = keyOf(deed);
      if (!key) continue;
      const year = key.slice(0, 4);
      const l = books.get(year);
      if (l) l.push(Number(deed.BOOK) || 0); else books.set(year, [Number(deed.BOOK) || 0]);
      if (home && priceOf(deed) >= HAMILTON_MIN_PRICE) rows.set(key, { date: dayOf(deed.DATE)!, rows: [] });
    }
  }
  for (const parcel of data.parcels) {
    parcel.deeds.forEach((deed, slot) => {
      const key = keyOf(deed);
      const g = key ? rows.get(key) : undefined;
      if (!g) return;
      // today's owner is the buyer on the newest deed; who bought before isn't in the file
      g.rows.push({ parcel, deed, buyer: slot === 0 ? parcel.OWNER_NAME_1 : "" });
      const date = dayOf(deed.DATE)!;
      if (date < g.date) g.date = date;
    });
  }
  const order = (a: Transfer, b: Transfer) => (a.date < b.date ? -1 : a.date > b.date ? 1 : Number(a.book) - Number(b.book) || a.page - b.page);
  const middle = new Map([...books].map(([y, l]) => [y, l.sort((a, b) => a - b)[l.length >> 1]] as const));
  const court = (key: string, book: string) => Number(book) < (middle.get(key.slice(0, 4)) ?? 0) - HAMILTON_COURT_BOOKS;
  const all = [...rows].flatMap(([key, g]) => transfer(key, g.date, g.rows, data.buildings, court(key, g.rows[0].deed.BOOK)) ?? []).sort(order);

  const beside = new Map<string, Transfer[]>();
  const put = (k: string, t: Transfer) => { const g = beside.get(k); if (g) g.push(t); else beside.set(k, [t]); return beside.get(k)!; };
  const near = all.map((t) => ({
    house: t.parcels.map((p) => put(`${t.date}|${p}`, t)),
    price: put(`${t.date}|${t.price}`, t),
    again: t.parcels.map((p) => put(`${t.price}|${p}`, t)),
  }));

  return all.flatMap((t, i) => {
    if (t.date < sinceIso || t.court) return [];
    const { house, price, again } = near[i];
    const mates = [...house.flat(), ...price.filter((x) => (t.buyer && x.buyer === t.buyer) || (x.book === t.book && Math.abs(x.page - t.page) <= 3))].filter((x) => x !== t);
    if (house.some((g) => g.some((x) => x.court))) return [];
    if (mates.some((x) => x.price > t.price || (x.price === t.price && order(x, t) < 0))) return [];
    if (again.some((g) => g.some((x) => x.date < t.date && x.date >= yearBefore(t.date)))) return [];
    const { home, building } = t;
    // the house's own ZIP, where the owner's mail goes to this very address
    const zip = /^(37[34]\d\d)/.exec(home.MAIL_ZIP)?.[1];
    return [{
      saleKey: t.key, address: home.ST_ADDRESS.replace(/ +/g, " "), zip: zip && home.MAIL_STATE === "TN" && home.MAIL_ST_NAME === home.ST_ADDRESS ? zip : "",
      saleDate: t.date, price: t.price, buyer: t.buyer, seller: "", condition: "unknown", parcelId: home.STATE_GRID.replace(/ +/g, " "),
      armsLength: t.market && !mates.length, sqft: building?.sqft ?? null, facts: { yearBuilt: building?.yearBuilt ?? null, style: t.use },
    } satisfies HamiltonSale];
  });
}

/**
 * One calendar year's sales; the offset is the year. A page reads both files whole. A parcel comes with its older deeds,
 * so a repeat of a sale from the year before is seen, and the pages give the same sales as one read of everything would.
 */
export async function hamiltonPage(offset: number, sinceIso: string, today: Date, f: typeof fetch = fetch, least = HAMILTON_LEAST): Promise<HamiltonPage> {
  const year = Math.max(offset, Number(sinceIso.slice(0, 4)));
  const last = today.getUTCFullYear();
  const from = year > Number(sinceIso.slice(0, 4)) ? `${year}-01-01` : sinceIso;
  const until = year < last ? `${year}-12-31` : today.toISOString().slice(0, 10);
  const data = await hamiltonData(from, year, f, least);
  // only a year that has just begun can have no sale yet
  if (!data.parcels.length && year < last) throw new Error(`the parcel file has no home sold in ${year}`);
  return { sales: hamiltonHomeSales(data, from, until), next: year < last ? year + 1 : null };
}
