import type { Sale } from "../types";
import { COLUMBUS_LOTS, COLUMBUS_SALES, arc, byId, pageOf } from "./cityHomes";
import { inflateBlocks } from "./inflate";
import { zipDirectory, type Entry } from "./indiana";

/**
 * Franklin County, OH (Columbus) home sales: the Auditor's monthly "Outside User Files" (read Jan 1, 2027), free and
 * keyless. The Auditor's disclaimer gives everything on its server "as is" and sets no limit on use. Three sources:
 *  - Tab-Delimited.zip in the newest "<day> Appraisal" folder: three sales files by tax district, a row for every parcel
 *    of every transfer: day, price, deed number, what was sold and the Auditor's validation code;
 *  - the county's parcel layer, for the address, ZIP and land use the sales files don't have;
 *  - the Auditor's list of valid sales, which `cityHomes.ts` loads as `oh-franklin`, to leave out what that market holds.
 * Never read: owners' names (the layer has them) and the "condition of sale" columns, some of which hold lenders' and
 * people's names in the wrong place. No size is saved: `oh-franklin` is the market houses are valued from.
 */
export const FRANKLIN_FILES = "https://apps.franklincountyauditor.com/Outside_User_Files/";
/** Below this a recorded price is nominal, as for the other counties. */
export const FRANKLIN_MIN_PRICE = 10_000;
/** The sales files, a page each, and the least each unpacks to: about a quarter under Dec 15, 2026's. */
export const FRANKLIN_SALES = [
  { name: "Sales010.txt", least: 107_000_000 },
  { name: "Sales020-277.txt", least: 87_000_000 },
  { name: "Sales410-610.txt", least: 51_000_000 },
] as const;

const COLUMNS = ["PARCEL ID", "SALEDT", "NOPAR", "INSTRUNO", "VALID", "SALETYPE", "PRICE"] as const;
/** One parcel in one transfer. */
export type FranklinTransfer = Record<(typeof COLUMNS)[number], string>;
/** One parcel in the county's layer. */
export interface FranklinLot { PARCELID: string; SITEADDRESS: string | null; ZIPCD: string | null; CLASSCD: string | null }
export type FranklinSale = Sale & { saleKey: string };
export interface FranklinPage { sales: FranklinSale[]; next: number | null }

/** A home by the county's land use. 500 to 505 is land, 555 and 559 a condo's common ground and garages, 599 other buildings. */
export function franklinHome(use: string | null): string | null {
  const m = /^5([123])[0-5]$/.exec(use ?? "");
  if (m) return ["one family", "two family", "three family"][Number(m[1]) - 1];
  return /^55[0-3]$/.test(use ?? "") ? "condo" : null;
}

/** "12/15/2026" as a date; null unless a real day. */
export function franklinDay(v: string): string | null {
  const m = /^(\d\d)\/(\d\d)\/(\d{4})$/.exec(v);
  if (!m) return null;
  const iso = `${m[3]}-${m[1]}-${m[2]}`;
  const t = Date.parse(`${iso}T00:00:00Z`);
  return Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === iso ? iso : null;
}

/** The layer writes "010-000062" where the files write "010-000062-00". No priced sale since 2025 has another ending. */
export const franklinParcelId = (id: string) => id.replace(/-00$/, "");

const yearBefore = (iso: string) => new Date(Date.parse(iso) - 366 * 864e5).toISOString().slice(0, 10);

// ---------- reading the files ----------

const TAB = 9, LF = 10, CR = 13, SLASH = 47;
/** Where the digits of "12/15/2026" are after the tab before it, year first. */
const DAY = [7, 8, 9, 10, 1, 2, 4, 5] as const;

/**
 * The transfers of one packed file dated `fromIso` or later at $10,000 or more. Most rows are decades old, so a line is turned into text only
 * once its bytes say its day: the day is the third field, unquoted. Lines end in CR LF, fields are split by tabs.
 */
export function franklinTransfers(packed: Uint8Array, size: number, fromIso: string): FranklinTransfer[] {
  const from = Number(fromIso.replaceAll("-", ""));
  const decoder = new TextDecoder("latin1");
  const out: FranklinTransfer[] = [];
  let place: number[] | null = null;
  let width = 0;
  let rest: Uint8Array = new Uint8Array(0); // the line a block ended in
  const line = (b: Uint8Array, start: number, stop: number) => {
    const end = b[stop - 1] === CR ? stop - 1 : stop;
    if (place) {
      let i = b.indexOf(TAB, start);
      i = i < 0 ? i : b.indexOf(TAB, i + 1);
      if (i < 0 || i + 11 > end || b[i + 3] !== SLASH || b[i + 6] !== SLASH) return; // no day
      let day = 0; // as year, month, day
      for (const k of DAY) day = day * 10 + b[i + k] - 48;
      if (day < from) return;
    }
    const c = decoder.decode(b.subarray(start, end)).split("\t");
    if (!place) {
      c[0] = c[0].replace(/^[^A-Z]+/, ""); // a byte order mark
      place = COLUMNS.map((k) => c.indexOf(k));
      const gone = COLUMNS.find((_, k) => place![k] < 0);
      if (gone) throw new Error(`the sales file has no column ${gone}`);
      width = c.length;
      return;
    }
    if (c.length !== width || !(Number(c[place[COLUMNS.indexOf("PRICE")]].replaceAll('"', "")) >= FRANKLIN_MIN_PRICE)) return;
    const r = {} as FranklinTransfer;
    COLUMNS.forEach((k, n) => { r[k] = c[place![n]].replaceAll('"', "").trim(); });
    out.push(r);
  };
  inflateBlocks(packed, size, (block) => {
    let a = 0;
    for (let n = block.indexOf(LF); n >= 0; n = block.indexOf(LF, a)) {
      if (rest.length) {
        const whole = new Uint8Array(rest.length + n);
        whole.set(rest);
        whole.set(block.subarray(0, n), rest.length);
        rest = new Uint8Array(0);
        line(whole, 0, whole.length);
      } else if (n > a) line(block, a, n);
      a = n + 1;
    }
    const tail = new Uint8Array(rest.length + block.length - a);
    tail.set(rest);
    tail.set(block.subarray(a), rest.length);
    rest = tail;
    return true;
  });
  if (rest.length) line(rest, 0, rest.length);
  return out;
}

/** The folders a listing names, newest first. Only names of the expected form, so nothing else in a page becomes an address. */
const folders = (page: string, name: RegExp) => [...new Set([...page.matchAll(/">([^<>]{1,60})<\/A>/gi)].map((m) => m[1]).filter((n) => name.test(n)))].sort().reverse();

async function got(url: string, f: typeof fetch, range?: string): Promise<Response> {
  const r = await f(url, { ...(range ? { headers: { Range: `bytes=${range}` } } : {}), signal: AbortSignal.timeout(60_000) });
  if (r.status !== (range ? 206 : 200)) { await r.body?.cancel(); throw new Error(`HTTP ${r.status} for ${decodeURI(url.slice(FRANKLIN_FILES.length)) || "the file list"}`); }
  return r;
}

/** The newest month's zip. A new year's folder can be there before its first month is. */
export async function franklinZip(f: typeof fetch = fetch): Promise<string> {
  for (const year of folders(await (await got(FRANKLIN_FILES, f)).text(), /^20\d\d$/).slice(0, 2)) {
    for (const month of folders(await (await got(`${FRANKLIN_FILES}${year}/`, f)).text(), /^20\d\d-\d\d-\d\d Appraisal$/).slice(0, 2)) {
      const at = `${FRANKLIN_FILES}${year}/${encodeURIComponent(month)}/`;
      if ((await (await got(at, f)).text()).includes(">Tab-Delimited.zip<")) return `${at}Tab-Delimited.zip`;
    }
  }
  throw new Error("no monthly file in the county's list");
}

/** One file of the zip, still packed: asked for by its bytes, so the other eight stay where they are. */
async function packedFile(url: string, want: (typeof FRANKLIN_SALES)[number], least: number, f: typeof fetch): Promise<{ packed: Uint8Array; size: number }> {
  const end = await got(url, f, "-65536");
  const length = Number(/\/(\d+)$/.exec(end.headers.get("content-range") ?? "")?.[1]);
  const e: Entry | undefined = zipDirectory(new Uint8Array(await end.arrayBuffer()), length).get(want.name);
  if (!e) throw new Error(`${want.name} isn't in the zip`);
  if (e.size < least) throw new Error(`${want.name} is far shorter than usual`);
  // the entry's own header is 30 bytes, its name and an extra field: its length isn't in the directory
  const r = await got(url, f, `${e.at}-${e.at + e.packed + 1_000}`);
  if (r.headers.get("etag") !== end.headers.get("etag")) { await r.body?.cancel(); throw new Error("the file was replaced while it was read"); }
  const b = new Uint8Array(await r.arrayBuffer());
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  if (v.getUint32(0, true) !== 0x04034b50) throw new Error("zip isn't in the expected form");
  const start = 30 + v.getUint16(26, true) + v.getUint16(28, true);
  if (b.length < start + e.packed) throw new Error("the file came back short");
  return { packed: b.subarray(start, start + e.packed), size: e.size };
}

// ---------- turning transfers into sales ----------

interface Deed { key: string; no: number; date: string; price: number; parcels: string[]; home: FranklinLot; use: string; market: boolean; /** `oh-franklin` has it. */ held: boolean }

/** One deed: all its rows, a row a parcel. Null unless a home changed hands at a real price. */
function deed(key: string, date: string, rows: FranklinTransfer[], lots: Map<string, FranklinLot>, held: Held, away: ReadonlySet<string>): Deed | null {
  const price = Math.max(...rows.map((r) => Number(r.PRICE) || 0));
  if (price < FRANKLIN_MIN_PRICE) return null;
  const parcels = [...new Set(rows.map((r) => franklinParcelId(r["PARCEL ID"])))].sort();
  // "1 - LAND ONLY": the house there now was built after it
  const built = new Set(rows.filter((r) => !r.SALETYPE.startsWith("1")).map((r) => franklinParcelId(r["PARCEL ID"])));
  const id = parcels.find((p) => built.has(p) && franklinHome(lots.get(p)?.CLASSCD ?? null));
  if (!id) return null;
  const home = lots.get(id)!;
  // part of this deed is in another file, by the county's own count or its code for several parcels
  const more = rows.some((r) => Number(r.NOPAR) > parcels.length || (parcels.length === 1 && r.VALID.startsWith("17 ")));
  return {
    key, no: Number(rows[0].INSTRUNO) || 0, date,
    held: parcels.some((p) => /^51[01]$/.test(lots.get(p)?.CLASSCD ?? "") && held.has(`${p}|${date}`)) || (more && away.has(`${date}|${price}`)), price, parcels, home, use: franklinHome(home.CLASSCD)!,
    market: parcels.length === 1 && rows.every((r) => r.VALID === "0 - VALID" && r.SALETYPE.startsWith("2") && Number(r.NOPAR) === 1 && Number(r.PRICE) === price),
  };
}

/** The Auditor's list of valid sales: "<parcel>|<day>" and the price. */
export type Held = ReadonlyMap<string, number>;

/** A whole deed number: the year and seven more digits, or the seven of the numbering used until mid-2025. A few are blank or cut short: 19 of the priced rows since 2025. */
const WHOLE = /^(\d{7}|\d{9})$/;

/** Two parcels side by side in the county's numbering: the same tax district, and at most 50 numbers apart. */
const beside = (a: string, b: string) => a.slice(0, 4) === b.slice(0, 4) && Math.abs(Number(a.slice(4)) - Number(b.slice(4))) <= 50;

/**
 * Home sales since a date, each counted once and keyed by its deed's year and number. The same sale can be there more
 * than once:
 *  - a deed has a row for every parcel in it, each with the whole price: one sale, and no price for one house;
 *  - on one day, several deeds of the same house (each co-owner's share, or a resale): the highest is kept, never as a
 *    market price;
 *  - on one day, a deed for each of several neighboring houses, at one price and with deed numbers at most 3 apart: a
 *    package, kept once and never as a market price. The files name no buyer, so two neighbors really sold that way to two
 *    people count once too, and a package of scattered houses isn't seen;
 *  - again within a year at the same price for the same house (a corrected deed): the first one is kept. A house really
 *    resold at the price it was bought for counts once, which is the safe side.
 * Arm's length is the Auditor's own code, "0 - VALID". A sale it hasn't checked yet ("Y - WF FLAG", nearly all of the
 * current year) or has turned down is kept and isn't one.
 * `held` is the list `oh-franklin` is loaded from. That market keeps the ones of land use 510 and 511, and those are left
 * out here, with any repeat of them. `transfers` are one file's: a deed with more parcels than the file shows is also left
 * out when a parcel of another file is on the list with its day and price. One the county counts as a single parcel, and
 * hasn't coded as several, can't be seen that way; and an unrelated listed sale in another file, on the same day at the
 * same price, drops such a deed. Neither happens on the files of Dec 15, 2026.
 */
export function franklinHomeSales(transfers: FranklinTransfer[], lots: Map<string, FranklinLot>, held: Held, sinceIso: string, today = new Date()): FranklinSale[] {
  const until = today.toISOString().slice(0, 10);
  const from = yearBefore(sinceIso);
  const rows = new Map<string, { date: string; rows: FranklinTransfer[] }>();
  for (const t of transfers) {
    const date = franklinDay(t.SALEDT);
    if (!date || date < from || date > until) continue;
    const key = WHOLE.test(t.INSTRUNO) ? `${date.slice(0, 4)}|${t.INSTRUNO}` : `${franklinParcelId(t["PARCEL ID"])}|${date}|${Number(t.PRICE) || 0}`;
    const g = rows.get(key);
    if (g) { g.rows.push(t); if (date < g.date) g.date = date; } else rows.set(key, { date, rows: [t] });
  }
  const here = new Set(transfers.map((t) => t["PARCEL ID"].slice(0, 3)));
  const away = new Set([...held].filter(([k]) => !here.has(k.slice(0, 3))).map(([k, price]) => `${k.split("|")[1]}|${price}`));
  const deeds = [...rows].flatMap(([key, g]) => deed(key, g.date, g.rows, lots, held, away) ?? []).sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.no - b.no || (a.key < b.key ? -1 : 1)));

  const byHouse = new Map<string, Deed[]>();
  const byPrice = new Map<string, Deed[]>();
  const put = (m: Map<string, Deed[]>, k: string, d: Deed) => { const g = m.get(k); if (g) g.push(d); else m.set(k, [d]); };
  const order = new Map<Deed, number>();
  for (const d of deeds) {
    order.set(d, order.size);
    for (const p of d.parcels) put(byHouse, p, d);
    put(byPrice, `${d.date}|${d.price}`, d);
  }

  return deeds.flatMap((d) => {
    if (d.date < sinceIso || d.held) return [];
    const same = d.parcels.flatMap((p) => byHouse.get(p)!).filter((x) => x !== d);
    const day = same.filter((x) => x.date === d.date);
    const again = same.filter((x) => x.price === d.price && x.date >= yearBefore(d.date) && d.date >= yearBefore(x.date));
    const pack = byPrice.get(`${d.date}|${d.price}`)!.filter((x) => x !== d && d.no > 0 && x.no > 0 && Math.abs(x.no - d.no) <= 3 && beside(x.home.PARCELID, d.home.PARCELID));
    if ([...day, ...again, ...pack].some((x) => x.held)) return []; // counted under `oh-franklin`
    if (day.some((x) => x.price > d.price || (x.price === d.price && order.get(x)! < order.get(d)!)) || pack.some((x) => x.no < d.no)) return [];
    if (again.some((x) => x.date < d.date)) return [];
    const zip = (d.home.ZIPCD ?? "").slice(0, 5);
    return [{
      saleKey: d.key, address: (d.home.SITEADDRESS ?? "").replace(/ +/g, " ").trim() || d.home.PARCELID, zip: /^4[345]\d{3}$/.test(zip) ? zip : "",
      saleDate: d.date, price: d.price, buyer: "", seller: "", condition: "unknown", parcelId: d.home.PARCELID,
      armsLength: d.market && !day.length && !pack.length, sqft: null, facts: { style: d.use },
    } satisfies FranklinSale];
  });
}

/** The valid sales `oh-franklin` is loaded from. */
async function heldSales(sinceIso: string, f: typeof fetch): Promise<Map<string, number>> {
  const held = new Map<string, number>();
  for (let after: number | null = 0; after != null;) {
    const p: Awaited<ReturnType<typeof pageOf>> = await pageOf(COLUMBUS_SALES, `SALE_DATE>=DATE '${sinceIso}' AND SALE_PRICE>=${FRANKLIN_MIN_PRICE}`, "PARCELID,SALE_DATE,SALE_PRICE", after, f);
    for (const r of p.rows) held.set(`${String(r.PARCELID).trim()}|${new Date(Number(r.SALE_DATE)).toISOString().slice(0, 10)}`, Math.round(Number(r.SALE_PRICE)));
    after = p.next;
  }
  return held;
}

/**
 * One of the three sales files; the offset is its place in `FRANKLIN_SALES`. A parcel is in one file only, so the repeats of
 * a house are all in view. A deed over houses in two files has one key and ends as one row; of the 33 home deeds
 * with rows in more than one file since 2025, none is marked valid with one parcel, so none is a market price.
 */
export async function franklinPage(offset: number, sinceIso: string, today: Date, f: typeof fetch = fetch, least?: number): Promise<FranklinPage> {
  const file = FRANKLIN_SALES[offset];
  if (!file) throw new Error("no such sales file");
  const held = await heldSales(sinceIso, f);
  if (!held.size && (await arc(COLUMBUS_SALES, { where: "1=1", outFields: "OBJECTID", resultRecordCount: "1" }, f)).length === 0) throw new Error("the list of valid sales is empty");
  const { packed, size } = await packedFile(await franklinZip(f), file, least ?? file.least, f);
  const priced = franklinTransfers(packed, size, yearBefore(sinceIso));
  // the year before is only read for repeats of a house sold since
  const recent = new Set(priced.filter((t) => (franklinDay(t.SALEDT) ?? "") >= sinceIso).map((t) => t["PARCEL ID"]));
  const transfers = priced.filter((t) => recent.has(t["PARCEL ID"]));
  const ids = [...recent].map(franklinParcelId);
  const lots = new Map((await byId(COLUMBUS_LOTS, "PARCELID", ids, "PARCELID,SITEADDRESS,ZIPCD,CLASSCD", f)).map((a) => [String(a.PARCELID).trim(), a as FranklinLot] as const));
  if (lots.size <= ids.length / 2 || !transfers.some((t) => t.VALID === "0 - VALID")) throw new Error("the county's files aren't in the expected form");
  return { sales: franklinHomeSales(transfers, lots, held, sinceIso, today), next: offset + 1 < FRANKLIN_SALES.length ? offset + 1 : null };
}
