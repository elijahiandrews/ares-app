import type { Sale } from "../types";

/**
 * New Jersey home sales: the Division of Taxation's SR1A sales files (read Dec 25, 2026).
 * Every deed recorded in the state files an SR1A; the Division publishes them by sampling year (July to June), free and
 * keyless, at https://www.nj.gov/treasury/taxation/lpt/statdata.shtml: `Sales<year>.zip` for a finished year and
 * `YTDSR1A<year>.zip` for the one in progress. No use terms are posted beside them.
 * Each zip holds one text file of fixed 663-character lines; positions are from the Division's own layout
 * (https://www.nj.gov/treasury/taxation/pdf/lpt/SR1Afilelayout.pdf), checked against the files.
 *  - Seller and buyer names and addresses are blank in the published files, so no party is known and a sale's
 *    business flags say nothing.
 *  - There is no ZIP in the file. It stays unknown: the town is the first four digits of the parcel id.
 *  - U = usable in the state's sales ratio study, the state's own test of a market sale; N = not usable, with a reason.
 */
export const NJ_SR1A = "https://www.nj.gov/treasury/taxation/lpt/statdata/";
export const NJ_LINE = 663;
/** Each line ends in CR LF. */
const STRIDE = NJ_LINE + 2;
/** Lines read per page. A page saves only its home sales. */
export const NJ_PAGE = 10_000;
/** A page's offset is its file's place in `njFiles` times this, plus the line. */
const FILE_STEP = 10_000_000;
/** Below this a recorded price is nominal ($1, $10, $100 family transfers), as for Florida. */
export const NJ_MIN_PRICE = 10_000;

/** One stretch of the 24 months: the files that can cover it, best first. The first one posted is read. */
export interface NjFile { names: string[]; /** None of them may be posted yet: skipped, not a failure. */ optional: boolean }

/**
 * The files that cover the last 24 months, oldest first. A sampling year ends June 30; its final file came out on
 * October 1 in 2025 and 2026, and until then the year-to-date file stands in for it. The state leaves the old
 * year-to-date file up afterwards, so it is read only when the final one is missing.
 */
export function njFiles(at: Date): NjFile[] {
  const month = at.getUTCMonth() + 1;
  const open = at.getUTCFullYear() + (month >= 7 ? 1 : 0);
  return [
    { names: [`Sales${open - 2}`], optional: false },
    { names: [`Sales${open - 1}`, `YTDSR1A${open - 1}`], optional: false },
    { names: [`YTDSR1A${open}`], optional: month >= 7 && month < 12 },
  ];
}

export interface NjPage { lines: string[]; returned: number; next: number | null }

/** Where the one file inside a zip starts and how long its compressed data is, from the zip's own directory. */
export function zipEntry(b: Uint8Array): { start: number; end: number; size: number } {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  let e = b.length - 22;
  while (e >= 0 && v.getUint32(e, true) !== 0x06054b50) e--;
  if (e < 0) throw new Error("not a zip file");
  if (v.getUint16(e + 10, true) !== 1) throw new Error("zip holds more than one file");
  const c = v.getUint32(e + 16, true);
  if (v.getUint32(c, true) !== 0x02014b50 || v.getUint16(c + 10, true) !== 8) throw new Error("zip isn't in the expected form");
  const local = v.getUint32(c + 42, true);
  const start = local + 30 + v.getUint16(local + 26, true) + v.getUint16(local + 28, true);
  return { start, end: start + v.getUint32(c + 20, true), size: v.getUint32(c + 24, true) };
}

/** Lines `from` to `from + count` of the zipped file, unpacked as a stream so the whole file is never held in memory. */
export async function njLines(zip: Uint8Array, from: number, count: number): Promise<{ lines: string[]; total: number }> {
  const { start, end, size } = zipEntry(zip);
  if (size % STRIDE !== 0) throw new Error("SR1A file isn't in 663-character lines");
  const total = size / STRIDE;
  const a = Math.min(from, total) * STRIDE;
  const z = Math.min(from + count, total) * STRIDE;
  if (a >= z) return { lines: [], total };
  const buf = new Uint8Array(z - a);
  const reader = new Blob([zip.subarray(start, end) as BlobPart]).stream().pipeThrough(new DecompressionStream("deflate-raw")).getReader();
  let at = 0;
  while (at < z) {
    const { done, value } = await reader.read();
    if (done) break;
    const lo = Math.max(a - at, 0);
    const hi = Math.min(z - at, value.length);
    if (hi > lo) buf.set(value.subarray(lo, hi), at + lo - a);
    at += value.length;
  }
  await reader.cancel().catch(() => {});
  if (at < z) throw new Error("SR1A file ended early");
  const text = new TextDecoder("latin1").decode(buf);
  const lines: string[] = [];
  for (let i = 0; i < text.length; i += STRIDE) {
    if (text.slice(i + NJ_LINE, i + STRIDE) !== "\r\n") throw new Error("SR1A line isn't 663 characters");
    lines.push(text.slice(i, i + NJ_LINE));
  }
  return { lines, total };
}

/** The last zip read, so the pages of one file don't download it again within a run. */
let held: { name: string; zip: Uint8Array } | null = null;

/** One page of the sales files. A stretch not posted yet is skipped if it may be; any other failure is thrown, to be retried. */
export async function njSalesPage(offset: number, at: Date, f: typeof fetch = fetch): Promise<NjPage> {
  const files = njFiles(at);
  const i = Math.floor(offset / FILE_STEP);
  const file = files[i];
  if (!file) return { lines: [], returned: 0, next: null };
  const nextFile = i + 1 < files.length ? (i + 1) * FILE_STEP : null;
  const line = offset % FILE_STEP;
  // the first page of a file always downloads it, so a copy from an earlier pass is never reused
  if (line === 0 || !held || !file.names.includes(held.name)) {
    held = null;
    for (const name of file.names) {
      const r = await f(`${NJ_SR1A}${name}.zip`, { signal: AbortSignal.timeout(60_000) });
      if (r.status === 404) { await r.body?.cancel(); continue; }
      if (!r.ok) throw new Error(`HTTP ${r.status} for ${name}`);
      held = { name, zip: new Uint8Array(await r.arrayBuffer()) };
      break;
    }
    if (!held) {
      if (file.optional) return { lines: [], returned: 0, next: nextFile };
      throw new Error(`HTTP 404 for ${file.names.join(" and ")}`);
    }
  }
  const { lines, total } = await njLines(held.zip, line, NJ_PAGE);
  const more = line + lines.length < total;
  if (!more) held = null;
  return { lines, returned: lines.length, next: more ? offset + lines.length : nextFile };
}

/** YYMMDD, as the files write dates (the older layout notes say MMDDYY; the data doesn't). Null unless a real day. */
function day(v: string): string | null {
  const m = /^(\d\d)(\d\d)(\d\d)$/.exec(v);
  if (!m) return null;
  const iso = `20${m[1]}-${m[2]}-${m[3]}`;
  const t = Date.parse(`${iso}T00:00:00Z`);
  return Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === iso ? iso : null;
}

/** "00085" + "01" is block 85.01: the way the state's parcel layer writes it. */
const part = (main: string, suffix: string) => {
  const a = main.trim().replace(/^0+(?=.)/, "");
  const b = suffix.trim();
  return b ? `${a}.${b}` : a;
};

/** Does the deed list more lots? The layout has room for five, 50 characters each, and the first isn't always the one used. */
const moreLots = (s: string) => [0, 1, 2, 3, 4].some((n) => s.slice(369 + n * 50, 387 + n * 50).trim() !== "");

/**
 * Home sales (class 2: houses of up to four families, and condos) on a page since a date, dated by the deed. Nominal
 * prices and lines without an address are left out. The parcel id is the state parcel layer's (town_block_lot_qualifier).
 * A deed that lists more lots, or is written up for several parcels on a page, is one sale and never a market price for
 * one house. When a parcel, date and price come up again the last line wins, here and, since pages are saved in file
 * order, across pages. A different price is kept as another sale: the file doesn't say which line corrects which.
 */
export function njHomeSales(lines: string[], sinceIso: string, today = new Date()): Sale[] {
  const until = today.toISOString().slice(0, 10);
  const byDeed = new Map<string, Sale>();
  const several = new Set<string>(); // deeds seen with a second parcel: marked for good, whatever line comes next
  for (const s of lines) {
    const at = (a: number, b: number) => s.slice(a - 1, b); // the layout's own positions, first is 1
    if (at(627, 629).trim() !== "2") continue;
    const price = Number(at(38, 46));
    if (!Number.isInteger(price) || price < NJ_MIN_PRICE) continue;
    const saleDate = day(at(339, 344));
    if (!saleDate || saleDate < sinceIso || saleDate > until) continue;
    const address = at(298, 322).replace(/ +/g, " ").trim();
    const block = part(at(351, 355), at(356, 359));
    const lot = part(at(360, 364), at(365, 368));
    if (!address || !block || !lot) continue;
    const qualifier = at(620, 624).trim();
    const parcelId = [at(1, 4), block, lot, ...(qualifier ? [qualifier] : [])].join("_");
    const deed = `${at(1, 2)}|${at(329, 338)}|${saleDate}|${price}`;
    const prev = byDeed.get(deed);
    byDeed.delete(deed); // so the deed takes its last line's place in the order
    if (prev && (several.has(deed) || prev.parcelId !== parcelId)) {
      several.add(deed);
      byDeed.set(deed, { ...prev, armsLength: false, sqft: null });
      continue;
    }
    const bundled = moreLots(s);
    const size = Number(at(657, 663));
    const built = Number(at(653, 656));
    byDeed.set(deed, {
      address, zip: "", saleDate, price, buyer: "", seller: "", condition: "unknown", parcelId,
      // a few lines carry a size like 12 or 150000, or a year like 0195: blank, not guessed
      sqft: !bundled && size >= 300 && size <= 15_000 ? size : null,
      armsLength: !bundled && at(34, 34) === "U",
      facts: { yearBuilt: built >= 1650 && built <= today.getUTCFullYear() ? built : null },
    });
  }
  return [...new Map([...byDeed.values()].map((x) => [`${x.parcelId}|${x.saleDate}|${x.price}`, x] as const)).values()];
}
