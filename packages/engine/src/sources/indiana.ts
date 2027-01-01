import type { Sale } from "../types";
import { inflateBlocks } from "./inflate";

/**
 * Indiana home sales: the state's sales disclosure forms (read Dec 29, 2026). State law asks for a form at every sale of
 * real property (IC 6-1.1-5.5); the Department of Local Government Finance and the Indiana Business Research Center
 * post them by year, free and keyless, at https://www.stats.indiana.edu/topic/sdf.asp. The year in progress is replaced
 * every Friday and doesn't cover every county; finished years are corrected too.
 *
 * Each year is one zip. Two of its files are read, only their own bytes of the zip, and only the columns named below:
 *  - SALEDISC, the form: price, day, conditions, and the assessor's word on whether it can be used as a market sale.
 *  - SALEPARCEL, the parcels on it: number, address, class, assessed value.
 * Never SALECONTAC: it holds the buyers' and sellers' names, phones and emails, so its bytes are never even asked for.
 * The forms give no house size or year built.
 */
export const INDIANA_SDF = "https://www.stats.indiana.edu/sdfdata/";
/** A page is whole counties, at least this many rows of SALEDISC, so all the forms on one parcel in a year are seen together. */
export const INDIANA_ROWS = 6_000;
/** Below this a recorded price is nominal, as for the other states. */
export const INDIANA_MIN_PRICE = 10_000;
/** A price this many times the assessed value, or that small a part of it, is a slip on the form, not a market price. */
const FAR = 20;

const FORM = [
  "SDF_ID", "Unique_Sales_ID", "B1_Valuable_Consider", "B3_Vacant_Land", "B4_Trade", "B5_Land_Contract", "B6_Partial_Interest", "B8_Court_Order",
  "B9_Partition", "B10_Charity", "C1_Sheriff_Sale", "C2_Short_Sale", "C3_Quitclaim", "C4_Auction", "C6_Multiple_Forms", "C7_Conveyance_Date",
  "C9_Num_Parcels", "E1_Sales_Price", "E4_Relationship_Discount", "G1_Sales_Price", "P2_16_Valid_Trending", "P2_17_Validation_Complete",
] as const;
const PARCEL = ["SDF_ID", "A1_Parcel_Number", "A5_Street1", "A5_ZipCode", "P2_5_Total_AV", "P2_6_Prop_Class_Code"] as const;
/** Any of these on a form means it wasn't an ordinary sale of the whole house, whatever the assessor ticked. */
const NOT_ORDINARY = ["B4_Trade", "B5_Land_Contract", "B6_Partial_Interest", "B8_Court_Order", "B9_Partition", "B10_Charity", "C1_Sheriff_Sale", "C2_Short_Sale", "C3_Quitclaim", "C4_Auction"] as const;

export type IndianaForm = Record<(typeof FORM)[number], string>;
export type IndianaParcel = Record<(typeof PARCEL)[number], string>;
export interface IndianaPage { forms: IndianaForm[]; parcels: IndianaParcel[]; returned: number; next: number | null }
export type IndianaSale = Sale & { saleKey: string };

/**
 * A home by the state's property class: 51x one family, 52x two, 53x three, 54x a mobile home, 55x a condo unit. Vacant
 * lots (50x) stay out even when the form says there is a house: the class hasn't caught up with a new one, or never will.
 */
export function indianaHome(code: string): string | null {
  const c = code.trim();
  if (/^5[1-4][0-5]$/.test(c)) return ["one family", "two family", "three family", "mobile home"][Number(c[1]) - 1];
  return /^55[0-6]$/.test(c) ? "condo" : null;
}

// ---------- reading the files ----------

/** A form's number: county, year, number, as in "C49-2025-0001234". The files are sorted by it. A page starts at a county: 202549 is county 49 in 2025's file. */
const offsetOf = (id: string) => Number(id.slice(4, 8) + id.slice(1, 3));
const startAt = (offset: number) => { const s = String(offset); return `C${s.slice(4)}-${s.slice(0, 4)}-`; };

/**
 * The years to read. A form is filed under the year of its sale, bar a few dozen. The oldest file is left out once the
 * 24 months hold only its December: thousands of rows to read for sales about to age out.
 */
export function indianaYears(at: Date): number[] {
  const first = new Date(Date.UTC(at.getUTCFullYear(), at.getUTCMonth() - 23, 1)).getUTCFullYear();
  return Array.from({ length: at.getUTCFullYear() - first + 1 }, (_, i) => first + i);
}

export interface Entry { at: number; packed: number; size: number }

/** The zip's own directory, from the last bytes of the file. */
export function zipDirectory(tail: Uint8Array, length: number): Map<string, Entry> {
  const v = new DataView(tail.buffer, tail.byteOffset, tail.byteLength);
  let e = tail.length - 22;
  while (e >= 0 && v.getUint32(e, true) !== 0x06054b50) e--;
  if (e < 0) throw new Error("not a zip file");
  let c = v.getUint32(e + 16, true) - (length - tail.length);
  const out = new Map<string, Entry>();
  for (let n = v.getUint16(e + 10, true); n > 0; n--) {
    if (c < 0 || c + 46 > tail.length || v.getUint32(c, true) !== 0x02014b50) throw new Error("zip directory isn't in the expected form");
    const name = v.getUint16(c + 28, true);
    if (v.getUint16(c + 10, true) === 8) {
      out.set(new TextDecoder().decode(tail.subarray(c + 46, c + 46 + name)), { at: v.getUint32(c + 42, true), packed: v.getUint32(c + 20, true), size: v.getUint32(c + 24, true) });
    }
    c += 46 + name + v.getUint16(c + 30, true) + v.getUint16(c + 32, true);
  }
  return out;
}

/** Bytes `range` of the zip. `etag` is the file's own version mark: the state replaces the file on Fridays, and a page must not mix two. */
async function bytes(url: string, range: string, f: typeof fetch, etag?: string | null) {
  const r = await f(url, { headers: { Range: `bytes=${range}` }, signal: AbortSignal.timeout(60_000) });
  if (r.status === 404) { await r.body?.cancel(); return null; }
  if (r.status !== 206) { await r.body?.cancel(); throw new Error(`HTTP ${r.status} for ${url.slice(INDIANA_SDF.length)}`); }
  if (etag !== undefined && r.headers.get("etag") !== etag) { await r.body?.cancel(); throw new Error("the file was replaced while it was read"); }
  return { data: new Uint8Array(await r.arrayBuffer()), etag: r.headers.get("etag"), length: Number(/\/(\d+)$/.exec(r.headers.get("content-range") ?? "")?.[1]) };
}

/** One file of the zip, still packed. */
async function entry(url: string, e: Entry | undefined, etag: string | null, f: typeof fetch): Promise<Uint8Array> {
  if (!e) throw new Error("a file is missing from the zip");
  // the entry's own header is 30 bytes, its name and an extra field: its length isn't in the directory
  const got = await bytes(url, `${e.at}-${e.at + e.packed + 1_000}`, f, etag);
  if (!got) throw new Error("the file was replaced while it was read");
  const v = new DataView(got.data.buffer, got.data.byteOffset, got.data.byteLength);
  if (v.getUint32(0, true) !== 0x04034b50) throw new Error("zip isn't in the expected form");
  const start = 30 + v.getUint16(26, true) + v.getUint16(28, true);
  if (got.data.length < start + e.packed) throw new Error("the file came back short");
  return got.data.subarray(start, start + e.packed);
}

/**
 * A record starts on a new line with its form number; a note can hold line breaks of its own, so a line isn't always a
 * record. The last part is read loosely: one form is numbered "- 001229", and missing it would swallow the one before too.
 */
const RECORD = /\r\n(?="C\d\d-\d{4}-[^"\t]{1,12}"\t)/;
const START = /^"(C\d\d-\d{4}-[^"\t]{1,12})"\t/;

/** A copy of its own: a piece cut from a page of text keeps the whole page in memory (13 characters or more do). */
const own = (s: string) => (s.length < 13 ? s : s.split("").join(""));

/**
 * Reads the records of one file from form `from` on, giving `take` the wanted columns until it returns false. The files
 * are tab-separated with quotes around every field, some in UTF-16 and some not. A record with a stray column is skipped.
 */
export function eachRecord<K extends string>(packed: Uint8Array, size: number, from: string, columns: readonly K[], take: (r: Record<K, string>, id: string) => boolean): void {
  let wide = false;
  let decoder = new TextDecoder("windows-1252");
  let place: number[] = [];
  let width = 0;
  let before: Uint8Array | null = null; // the last record of the block passed over: the one asked for may start inside it
  let rest = "";
  let reading = false;
  let last = "";
  const row = (text: string): boolean => {
    const id = START.exec(text)?.[1];
    if (!id || id < from) return true;
    if (id < last) throw new Error("the file isn't sorted by form number");
    last = own(id);
    const cells = text.slice(1, text.endsWith("\r\n") ? -3 : -1).split('"\t"');
    if (cells.length !== width) return true;
    return take(Object.fromEntries(columns.map((k, i) => [k, own(cells[place[i]].replaceAll('""', '"').trim())])) as Record<K, string>, id);
  };
  /** The place of the last form number in a block, found from its end. */
  const lastStart = (b: Uint8Array): { at: number; id: string } | null => {
    const step = wide ? 2 : 1;
    const span = 19 * step;
    for (let i = b.length - span - step; i >= 0; i--) {
      if (b[i] !== 10 || b[i + step] !== 34 || b[i + 2 * step] !== 67) continue;
      let id = "";
      for (let j = 1; j <= 19; j++) id += String.fromCharCode(b[i + j * step]);
      const m = START.exec(id);
      if (m) return { at: i + step, id: m[1] };
    }
    return null;
  };
  inflateBlocks(packed, size, (block, at) => {
    if (at === 0) {
      wide = block[0] === 0xff && block[1] === 0xfe;
      if (wide) decoder = new TextDecoder("utf-16le");
      const top = new TextDecoder(wide ? "utf-16le" : "windows-1252").decode(block.subarray(0, 16_000)).split("\r\n")[0].slice(1, -1).split('"\t"');
      place = columns.map((k) => top.indexOf(k));
      width = top.length;
      const gone = columns.filter((_, i) => place[i] < 0);
      if (gone.length) throw new Error(`the file has no column ${gone[0]}`);
    }
    if (!reading) {
      const l = lastStart(block);
      if (l && l.id < from) { before = block.slice(l.at); return true; }
      if (!l && before) { const both: Uint8Array = new Uint8Array(before.length + block.length); both.set(before); both.set(block, before.length); before = both; return true; }
      reading = true;
      if (before) { rest = decoder.decode(before, { stream: true }); before = null; }
    }
    const parts = (rest + decoder.decode(block, { stream: true })).split(RECORD);
    rest = parts.pop()!;
    for (const p of parts) if (!row(p)) { rest = ""; return false; }
    return true;
  });
  if (!reading && before) rest = decoder.decode(before);
  if (rest) row(rest);
}

/** One page: whole counties of one year. A year not posted yet is passed over in January and February; any other failure is thrown, to be retried. */
export async function indianaPage(offset: number, at: Date, f: typeof fetch = fetch): Promise<IndianaPage> {
  const years = indianaYears(at);
  const from = startAt(offset || years[0] * 100);
  const year = Number(from.slice(4, 8));
  const nextYear = years.includes(year + 1) ? (year + 1) * 100 : null;
  const url = `${INDIANA_SDF}SDF_${year}.zip`;
  const tail = await bytes(url, "-65536", f);
  if (!tail) {
    if (year === at.getUTCFullYear() && at.getUTCMonth() < 2) return { forms: [], parcels: [], returned: 0, next: nextYear };
    throw new Error(`HTTP 404 for SDF_${year}.zip`);
  }
  const files = zipDirectory(tail.data, tail.length);
  const forms: IndianaForm[] = [];
  let end = "";
  let next = nextYear;
  let packed = await entry(url, files.get("SALEDISC.txt"), tail.etag, f);
  eachRecord(packed, files.get("SALEDISC.txt")!.size, from, FORM, (r, id) => {
    if (forms.length >= INDIANA_ROWS && id.slice(0, 3) !== end.slice(0, 3)) { next = offsetOf(id); return false; }
    forms.push(r);
    end = r.SDF_ID;
    return true;
  });
  const parcels: IndianaParcel[] = [];
  packed = new Uint8Array(0); // let go of the first file before the second one comes in
  packed = await entry(url, files.get("SALEPARCEL.txt"), tail.etag, f);
  eachRecord(packed, files.get("SALEPARCEL.txt")!.size, from, PARCEL, (r, id) => { if (id > end) return false; parcels.push(r); return true; });
  // both files hold the same forms: a page where most have no parcel means the two don't belong together
  const known = new Set(parcels.map((p) => p.SDF_ID));
  if (!forms.length || forms.filter((x) => known.has(x.SDF_ID)).length < forms.length / 2) throw new Error("the forms and their parcels don't match");
  return { forms, parcels, returned: forms.length, next };
}

// ---------- turning forms into sales ----------

/** Prices are written in cents. */
const dollars = (v: string) => { const n = Number(v); return Number.isFinite(n) && n > 0 ? n / 100 : 0; };
const priceOf = (r: IndianaForm) => dollars(r.E1_Sales_Price) || dollars(r.G1_Sales_Price);
const day = (v: string): string | null => {
  const iso = v.slice(0, 10);
  const t = /^\d{4}-\d{2}-\d{2}$/.test(iso) ? Date.parse(`${iso}T00:00:00Z`) : NaN;
  return Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === iso ? iso : null;
};

/** `market`: a market price by this form alone. `against`: something on it says it isn't one, which a later form doesn't undo. */
interface Filing { /** A house sold at a real price on a real day. The rest aren't counted, but still speak against a sale they belong to. */ home: boolean; /** Every parcel on it, when there is more than `parcel`. */ parcels: string[]; id: string; sale: string | null; parcel: string; date: string; price: number; market: boolean; against: boolean; address: string; zip: string; style: string }

const NONE: string[] = [];

/** A whole sale number. A few hundred are broken ("C61-2025-0000-12", on 82 unrelated forms) and tie nothing together. */
const WHOLE = /^C\d\d-\d{4}-\d{7}$/;

/** One form, read. It is a home sale unless it is for something else, a vacant lot, a nominal price or no real day. A form can have several rows, one per round of the assessor's checks. */
function filing(rows: IndianaForm[], parcels: IndianaParcel[]): Filing {
  const checked = rows.filter((r) => r.P2_17_Validation_Complete === "Y");
  const r = checked[checked.length - 1] ?? rows[rows.length - 1];
  const homes = parcels.filter((p) => indianaHome(p.P2_6_Prop_Class_Code) && p.A1_Parcel_Number).sort((a, b) => (a.A1_Parcel_Number < b.A1_Parcel_Number ? -1 : 1));
  const [price, date] = [priceOf(r), day(r.C7_Conveyance_Date)];
  const home = homes[0] as IndianaParcel | undefined;
  const other = rows.map((x) => x.Unique_Sales_ID).find((x) => x && x !== r.SDF_ID); // another form's number: this one is part of its sale
  const assessed = Number(home?.P2_5_Total_AV) || 0;
  const one = new Set(parcels.map((p) => p.A1_Parcel_Number)).size === 1 && !(Number(r.C9_Num_Parcels) > 1) && !other && rows.every((x) => x.C6_Multiple_Forms !== "Y");
  const against = !one || checked.some((x) => x.P2_16_Valid_Trending !== "Y") || new Set(rows.map(priceOf)).size > 1
    || rows.some((x) => x.B1_Valuable_Consider === "N" || NOT_ORDINARY.some((k) => x[k] === "Y") || dollars(x.E4_Relationship_Discount) > 0)
    || (assessed > 0 && (price > assessed * FAR || price < assessed / FAR));
  const zip = home?.A5_ZipCode.slice(0, 5) ?? "";
  return {
    home: !!home && r.B3_Vacant_Land !== "Y" && price >= INDIANA_MIN_PRICE && date != null, parcels: homes.length === 1 && parcels.length === 1 ? NONE : parcels.map((p) => p.A1_Parcel_Number).filter(Boolean),
    id: r.SDF_ID, sale: other && WHOLE.test(other) ? other : null, parcel: home?.A1_Parcel_Number ?? "", date: date ?? "", price, market: !against && checked.length > 0, against, style: (home && indianaHome(home.P2_6_Prop_Class_Code)) ?? "",
    address: home?.A5_Street1.replace(/ +/g, " ").trim() || (home?.A1_Parcel_Number ?? ""), zip: /^4[67]\d{3}$/.test(zip) ? zip : "",
  };
}

const days = (a: string, b: string) => Math.abs(Date.parse(a) - Date.parse(b)) / 864e5;

/** The running number at the end of a form's number. */
const serial = (id: string) => Number(id.slice(9));

/**
 * Home sales on a page, each counted once. One sale can be written up more than once:
 *  - on several forms under one sale number. The number is trusted only between forms that share a day, a price or a parcel;
 *  - on a form for each house of a package, with nothing to say so: the same county, day and price, and either form
 *    numbers at most 2 apart or a price that isn't in whole hundreds, as an even split gives ($1,000,000 over 19 houses
 *    is $52,632, or $52,633 on some, so a dollar between two such prices is allowed). Two houses really sold that way count as one, which is the safe side;
 *  - again as a correction: the same parcel on the same day, or at the same price within a year.
 * It is shown as last filed, and is a market price only when it was one house at one price. A sale is keyed by its first
 * form, which stays when a correction comes in or older sales leave the 24 months.
 *
 * Arm's length is the county assessor's own answer, "valid for trending" on a finished check, with nothing against it on
 * any form of the sale, the forms that aren't counted themselves (a vacant lot, a nominal price) included.
 */
export function indianaHomeSales(page: Pick<IndianaPage, "forms" | "parcels">, sinceIso: string, today = new Date()): IndianaSale[] {
  const until = today.toISOString().slice(0, 10);
  const group = <T extends { SDF_ID: string }>(rows: T[]) => { const m = new Map<string, T[]>(); for (const r of rows) { const g = m.get(r.SDF_ID); if (g) g.push(r); else m.set(r.SDF_ID, [r]); } return m; };
  const parcels = group(page.parcels);
  const all = [...group(page.forms)].map(([id, rows]) => filing(rows, parcels.get(id) ?? [])).sort((a, b) => (a.id < b.id ? -1 : 1));
  const filings = all.filter((x) => x.home);

  // a form left out (the lot beside the house, say) still shows that a sale held more, or that the assessor turned it down
  const numbered = new Map<string, Filing[]>();
  const refused = new Map<string, Filing[]>();
  const put = (m: Map<string, Filing[]>, k: string, x: Filing) => { const g = m.get(k); if (g) g.push(x); else m.set(k, [x]); };
  for (const x of all) if (!x.home) {
    put(numbered, x.sale ?? x.id, x);
    if (x.against) for (const p of x.parcels.length ? x.parcels : [x.parcel]) put(refused, `${p}|${x.price}`, x);
  }
  const spoilt = (x: Filing) => (numbered.get(x.sale ?? x.id) ?? []).some((y) => y.date === x.date || y.price === x.price || (y.parcel === x.parcel || y.parcels.includes(x.parcel)))
    || (refused.get(`${x.parcel}|${x.price}`) ?? []).some((y) => days(y.date, x.date) <= 365);

  // each filing joins the earlier ones it repeats; `lead[i]` is the first filing of the sale
  const lead = filings.map((_, i) => i);
  const root = (i: number): number => { while (lead[i] !== i) i = lead[i]; return i; };
  const join = (i: number, j: number) => { const [a, b] = [root(i), root(j)]; lead[Math.max(a, b)] = Math.min(a, b); };
  const bySale = new Map<string, number[]>();
  const byPrice = new Map<string, number>();
  const byParcel = new Map<string, number[]>();
  filings.forEach((x, i) => {
    const key = x.sale ?? x.id;
    const tied = bySale.get(key) ?? [];
    for (const j of tied) if (filings[j].date === x.date || filings[j].price === x.price || filings[j].parcel === x.parcel) join(j, i);
    bySale.set(key, [...tied, i]);
    const deal = (p: number) => `${x.id.slice(0, 3)}|${x.date}|${p}`;
    const price = Math.round(x.price);
    // a dollar either way only between two uneven prices: a $199,999 house isn't part of a $200,000 one
    for (const p of price % 100 ? [price - 1, price, price + 1].filter((n) => n % 100) : [price]) {
      const j = byPrice.get(deal(p));
      if (j != null && (price % 100 || serial(x.id) - serial(filings[j].id) <= 2)) join(j, i);
    }
    byPrice.set(deal(price), i);
    const same = byParcel.get(x.parcel) ?? [];
    for (const j of same) if (filings[j].date === x.date || (filings[j].price === x.price && days(filings[j].date, x.date) <= 365)) join(j, i);
    byParcel.set(x.parcel, [...same, i]);
  });
  const sales = new Map<number, Filing[]>();
  filings.forEach((x, i) => { const g = sales.get(root(i)); if (g) g.push(x); else sales.set(root(i), [x]); });

  return [...sales.values()].flatMap((g) => {
    const x = g[g.length - 1];
    if (x.date < sinceIso || x.date > until) return [];
    return [{
      saleKey: `sdf:${g[0].id}`, address: x.address, zip: x.zip, saleDate: x.date, price: x.price, buyer: "", seller: "", condition: "unknown", parcelId: x.parcel,
      armsLength: x.market && g.every((y) => !y.against && !spoilt(y) && y.price === x.price && y.parcel === x.parcel), sqft: null, facts: { style: x.style },
    } satisfies IndianaSale];
  });
}
