import type { Sale } from "../types";
import { inflateBlocks } from "./inflate";
import { zipDirectory } from "./indiana";

/**
 * Summit County, OH (Akron) home sales: the Fiscal Office's own exports of its appraisal system (read Dec 31, 2026), free
 * and keyless at https://fiscaloffice.summitoh.net/data-downloads. No use terms are posted beside them. Two zips of
 * one CSV each are read, both in parcel order:
 *  - SC706_SALES: every transfer of every parcel, a row a parcel: number, day, price, the county's word on the sale.
 *  - SC731_PARDATMTD: the parcel's address, class and land use.
 * What the codes mean is in the county's own table, SC718_AEDIT.
 * House sizes and years built are in a third file, SC710_DWELL, which isn't read: a run that unpacked all three took
 * 1.9 to 2.4 s of processor time in Deno, and the function gets 2. Without them these sales can't be used as comps, and a
 * lot sold to a builder just before its house was built is counted unless the county marked it vacant (roughly 100 of
 * the first 19,468, going by that file's years built and prices under $150,000; none of those is marked valid).
 */
export const SUMMIT_PAGE = "https://fiscaloffice.summitoh.net/data-downloads";
/** Below this a recorded price is nominal, as for the other counties. */
export const SUMMIT_MIN_PRICE = 10_000;

/** The columns read, by their names in the files' first line. */
const SALES = { file: "SC706_SALES", columns: ["PARCEL", "TRANSNO", "OLDOWN", "OWN1", "SALEDATE", "PRICE", "SALEVAL"] } as const;
const PARCELS = { file: "SC731_PARDATMTD", columns: ["PARCEL", "ADRNO", "ADRDIR", "ADRSTR", "ADRSUF", "CLASS", "LUC", "ZIPCD"] } as const;

/** The least each whole file unpacks to, a quarter under Dec 31's. A shorter one is still being replaced. */
export const SUMMIT_LEAST = { sales: 120_000_000, parcels: 41_000_000 };

type Of<T extends { columns: readonly string[] }> = Record<T["columns"][number], string>;
/** One parcel in one transfer. The names only say business or person once saved (`toMarketRows`). */
export type SummitTransfer = Of<typeof SALES>;
export type SummitParcel = Of<typeof PARCELS>;
export interface SummitData { transfers: SummitTransfer[]; parcels: Map<string, SummitParcel> }
export type SummitSale = Sale & { saleKey: string };

/** A home by the county's land use. 500 to 505 is land, 599 a garage or shed on its own. */
export function summitHome(cls: string, use: string): string | null {
  if (cls !== "R") return null;
  if (use === "550") return "condo";
  if (/^53[01]$/.test(use)) return "three family";
  return /^5[12][0-5]$/.test(use) ? (use[1] === "1" ? "one family" : "two family") : null;
}

const MONTHS = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];
/** "23-DEC-2026" as a date; null unless a real day. */
export function summitDay(v: string): string | null {
  const m = /^(\d\d)-([A-Z]{3})-(\d{4})$/.exec(v);
  const month = m ? MONTHS.indexOf(m[2]) + 1 : 0;
  if (!m || !month) return null;
  const iso = `${m[3]}-${String(month).padStart(2, "0")}-${m[1]}`;
  const t = Date.parse(`${iso}T00:00:00Z`);
  return Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === iso ? iso : null;
}

/** A day a year before another: a sale at the edge of the 24 months is checked against the year before it. */
const yearBefore = (iso: string) => new Date(Date.parse(iso) - 366 * 864e5).toISOString().slice(0, 10);

// ---------- reading the files ----------

/** The fields of one line. Every field is quoted; the quick cut is wrong only where a note holds `","`. */
function cells(line: string, width: number): string[] | null {
  const quick = line.slice(1, -1).split('","');
  if (quick.length === width) return quick;
  const out = [...line.matchAll(/"((?:[^"]|"")*)"(?:,|$)/g)].map((m) => m[1].replaceAll('""', '"'));
  return out.length === width ? out : null;
}

/** Picks a line by its bytes, from its first quote to just past its last: most lines are never turned into text. */
export type Pick = (b: Uint8Array, start: number, end: number) => boolean;

/**
 * Transfers from a month (as in "2023-12") to a year. Read from the line's end: the day is the eighth field back, the
 * price the seventh, the county's code the fourth. A row with no price and no code ("~") is passed over, nearly
 * half of the recent ones. A priced sale that has such a row beside it isn't seen to hold a second parcel: two do, and
 * neither is marked valid. A line that doesn't read that way is kept, to be read in full.
 */
export function since(month: string, lastYear: number): Pick {
  const first = Number(month.slice(0, 4));
  const at = [0, 0, 0]; // where the code, the price and the day end
  return (b, start, end) => {
    let q = end;
    for (let quotes = 1; quotes <= 15; quotes++) {
      do q--; while (b[q] !== 34 && q > start);
      if (quotes === 7) at[0] = q; else if (quotes === 13) at[1] = q; else if (quotes === 15) at[2] = q;
    }
    const [code, price, day] = at;
    if (b[day - 1] === 34) return false; // no day
    if (b[day - 5] !== 45) return true;
    const year = (b[day - 4] - 48) * 1000 + (b[day - 3] - 48) * 100 + (b[day - 2] - 48) * 10 + b[day - 1] - 48;
    if (year < first || year > lastYear || (b[price - 1] === 34 && b[code - 1] === 126)) return false;
    return year > first || MONTHS.indexOf(String.fromCharCode(b[day - 8], b[day - 7], b[day - 6])) + 1 >= Number(month.slice(5, 7));
  };
}

/**
 * Lines of these parcels. The number is the second field, seven digits in the same place. A few thousand parcels are numbered
 * another way: six digits are passed over, and seven with a letter come along only when the plain number is wanted, under
 * their own full number. Hardly any of them is a home.
 */
export function ofParcels(ids: Iterable<string>): Pick {
  const on = new Uint8Array(10_000_000);
  for (const id of ids) if (/^\d{7}$/.test(id)) on[Number(id)] = 1;
  return (b, start) => {
    let n = 0;
    for (let i = start + 15; i < start + 22; i++) n = n * 10 + b[i] - 48;
    return on[n] === 1;
  };
}

/**
 * The lines of a zipped file that `want` picks, as records. Lines end in CR LF; a lone LF is a line break inside a note.
 * The parcel file's names stop matching its fields part way along (its ZIP sits last, under "NOTE2"), so where a record
 * has a ZIPCD the last field is read when it looks like one of the county's ZIPs.
 */
export function summitRecords<K extends string>(packed: Uint8Array, size: number, columns: readonly K[], want: Pick): Record<K, string>[] {
  const decoder = new TextDecoder("latin1");
  const out: Record<K, string>[] = [];
  let rest: Uint8Array = new Uint8Array(0); // the line a block ended in
  let place: number[] | null = null;
  let width = 0;
  const line = (b: Uint8Array, start: number, end: number) => {
    if (place && !want(b, start, end)) return;
    const text = decoder.decode(b.subarray(start, end));
    if (!place) {
      const top = text.slice(1, -1).split('","');
      place = columns.map((k) => top.indexOf(k));
      const gone = columns.find((_, i) => place![i] < 0);
      if (gone) throw new Error(`the file has no column ${gone}`);
      width = top.length;
      return;
    }
    const c = cells(text, width);
    if (!c) return;
    const o = {} as Record<K, string>;
    for (let i = 0; i < columns.length; i++) o[columns[i]] = (columns[i] === "ZIPCD" && /^44\d{3}$/.test(c[width - 1]) ? c[width - 1] : c[place[i]]).trim();
    out.push(o);
  };
  inflateBlocks(packed, size, (block) => {
    let a = 0;
    for (let n = block.indexOf(10); n >= 0; n = block.indexOf(10, n + 1)) {
      if ((n ? block[n - 1] : rest[rest.length - 1]) !== 13) continue;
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
  return out;
}

/** The county adds a number to a file's name now and then ("SC706_SALES_11.zip"), so its address is read off the page. */
export function summitLink(page: string, file: string): string {
  const m = new RegExp(`href="(/sites/default/files/[^"]*/${file}(?:_\\d{1,3})?\\.zip)"`).exec(page);
  if (!m) throw new Error(`no link to ${file} on the county's page`);
  return new URL(m[1], SUMMIT_PAGE).href;
}

async function got(url: string, f: typeof fetch): Promise<Response> {
  const r = await f(url, { signal: AbortSignal.timeout(60_000) });
  if (!r.ok) { await r.body?.cancel(); throw new Error(`HTTP ${r.status} for ${url.slice(url.lastIndexOf("/") + 1)}`); }
  return r;
}

/** The lines of one of the county's files that `want` picks. */
async function records<T extends { file: string; columns: readonly string[] }>(page: string, t: T, least: number, want: Pick, f: typeof fetch): Promise<Of<T>[]> {
  const zip = new Uint8Array(await (await got(summitLink(page, t.file), f)).arrayBuffer());
  const [entry, ...more] = [...zipDirectory(zip, zip.length).values()];
  if (!entry || more.length) throw new Error(`${t.file} isn't a zip of one file`);
  if (entry.size < least) throw new Error(`${t.file} is far shorter than usual`);
  const v = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
  const start = entry.at + 30 + v.getUint16(entry.at + 26, true) + v.getUint16(entry.at + 28, true);
  return summitRecords(zip.subarray(start, start + entry.packed), entry.size, t.columns as readonly T["columns"][number][], want);
}

/** The transfers from a year before `from` to the end of a year, with the parcels they name. */
export async function summitData(from: string, year: number, f: typeof fetch = fetch, least = SUMMIT_LEAST): Promise<SummitData> {
  const page = await (await got(SUMMIT_PAGE, f)).text();
  const transfers = await records(page, SALES, least.sales, since(yearBefore(from).slice(0, 7), year), f);
  const parcels = new Map((await records(page, PARCELS, least.parcels, ofParcels(transfers.map((t) => t.PARCEL)), f)).map((p) => [p.PARCEL, p] as const));
  return { transfers, parcels };
}

// ---------- turning transfers into sales ----------

interface Deed { key: string; no: number; date: string; price: number; parcels: string[]; home: string; use: string; buyer: string; seller: string; market: boolean; /** Several parcels, or several prices. */ mixed: boolean }

/** One transfer: all its rows, a row a parcel. Null unless a home changed hands at a real price on a real day. */
function deed(key: string, rows: SummitTransfer[], parcels: Map<string, SummitParcel>, dayOf: (v: string) => string | null): Deed | null {
  const priced = rows.filter((r) => Number(r.PRICE) >= SUMMIT_MIN_PRICE && dayOf(r.SALEDATE));
  const use = (r: SummitTransfer) => { const p = parcels.get(r.PARCEL); return p ? summitHome(p.CLASS, p.LUC) : null; };
  const homes = priced.filter(use).sort((a, b) => (a.PARCEL < b.PARCEL ? -1 : 1));
  // V is the county's code for a sale of vacant land: the house there now was built after it
  if (!homes.length || rows.some((r) => r.SALEVAL === "V")) return null;
  const all = [...new Set(rows.map((r) => r.PARCEL))];
  const [first] = homes;
  return {
    key, no: Number(first.TRANSNO), date: priced.map((r) => dayOf(r.SALEDATE)!).sort()[0], price: Math.max(...priced.map((r) => Number(r.PRICE))), parcels: all, home: first.PARCEL, use: use(first)!,
    buyer: first.OWN1, seller: first.OLDOWN, market: rows.every((r) => r.SALEVAL === "1"), mixed: all.length > 1 || new Set(rows.map((r) => r.PRICE)).size > 1,
  };
}

/**
 * Home sales since a date, each counted once and keyed by its transfer number and year (the numbers began again each
 * January until 2023). The same sale can be written up more than once:
 *  - a transfer has a row for every parcel in it, each with the whole price: one sale, and no price for one house;
 *  - on one day, two transfers of the same house (each co-owner's half, or a resale), or several to one buyer at one
 *    price (a package, a deed a house): the highest is kept, never as a market price;
 *  - again within a year at the same price for the same house, or under the same number: the first one is kept. A
 *    house really resold at the price it was bought for counts once, which is the safe side.
 * Arm's length is the county's own word: code 1, "VALID". Everything it turned down or hasn't checked yet (Z, "validation"
 * pending, most of the last month or two) is kept and isn't one.
 */
export function summitHomeSales(data: SummitData, sinceIso: string, today = new Date()): SummitSale[] {
  const until = today.toISOString().slice(0, 10);
  const from = yearBefore(sinceIso);
  const days = new Map<string, string | null>(); // the same few hundred days come up again and again
  const dayOf = (v: string) => { let d = days.get(v); if (d === undefined) days.set(v, d = summitDay(v)); return d; };
  const rows = new Map<string, SummitTransfer[]>();
  for (const t of data.transfers) {
    const day = dayOf(t.SALEDATE);
    if (!day || day < from || day > until || !t.TRANSNO || !t.PARCEL) continue;
    const key = `${day.slice(0, 4)}|${t.TRANSNO}`;
    const g = rows.get(key);
    if (g) g.push(t); else rows.set(key, [t]);
  }
  const deeds = [...rows].flatMap(([key, g]) => deed(key, g, data.parcels, dayOf) ?? []).sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.no - b.no));

  const sameDay = new Map<string, Deed[]>();
  const samePrice = new Map<string, Deed[]>();
  const put = (m: Map<string, Deed[]>, k: string, d: Deed) => { const g = m.get(k); if (g) { if (g[g.length - 1] !== d) g.push(d); } else m.set(k, [d]); return m.get(k)!; };
  // each transfer beside the others it may repeat; most have none
  const near = deeds.map((d) => {
    const day = d.parcels.map((p) => put(sameDay, `${d.date}|${p}`, d));
    if (d.buyer) day.push(put(sameDay, `${d.date}|${d.price}|${d.buyer}`, d));
    const price = d.parcels.map((p) => put(samePrice, `${d.price}|${p}`, d));
    price.push(put(samePrice, `${d.price}|#${d.no}`, d));
    return { day, price };
  });

  return deeds.flatMap((d, i) => {
    if (d.date < sinceIso) return [];
    const mates = near[i].day.flatMap((g) => (g.length > 1 ? g.filter((x) => x !== d) : []));
    if (mates.some((x) => x.price > d.price || (x.price === d.price && x.no < d.no))) return [];
    if (near[i].price.some((g) => g.length > 1 && g.some((x) => x.date < d.date && x.date >= yearBefore(d.date)))) return [];
    const p = data.parcels.get(d.home)!;
    return [{
      saleKey: d.key, address: [p.ADRNO, p.ADRDIR, p.ADRSTR, p.ADRSUF].filter(Boolean).join(" ").replace(/ +/g, " "), zip: /^44\d{3}$/.test(p.ZIPCD) ? p.ZIPCD : "",
      saleDate: d.date, price: d.price, buyer: d.buyer, seller: d.seller, condition: "unknown", parcelId: d.home,
      armsLength: d.market && !d.mixed && !mates.length, sqft: null, facts: { style: d.use },
    } satisfies SummitSale];
  });
}

export interface SummitPage { sales: SummitSale[]; next: number | null }

/**
 * One calendar year's sales; the offset is the year. A year is whole: transfers are numbered within it, and the year before
 * is read with it for repeats, so the pages give the same sales as one read of everything would. Files whose columns have
 * moved would give homes with no ZIP, or no valid sale: refused.
 */
export async function summitPage(offset: number, sinceIso: string, today: Date, f: typeof fetch = fetch, least = SUMMIT_LEAST): Promise<SummitPage> {
  const year = Math.max(offset, Number(sinceIso.slice(0, 4)));
  const last = today.getUTCFullYear();
  const from = year > Number(sinceIso.slice(0, 4)) ? `${year}-01-01` : sinceIso;
  const data = await summitData(from, year, f, least);
  const placed = [...data.parcels.values()].filter((p) => /^44\d{3}$/.test(p.ZIPCD)).length;
  if (placed <= data.parcels.size / 2 || !data.transfers.some((t) => t.SALEVAL === "1")) throw new Error("the county's files aren't in the expected form");
  return { sales: summitHomeSales(data, from, today), next: year < last ? year + 1 : null };
}
