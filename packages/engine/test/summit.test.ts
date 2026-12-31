import { deflateRawSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { ATLAS_LOADS, advance } from "../src/atlasLoad";
import { LIVE_MARKETS } from "../src/markets";
import { inflateRange } from "../src/sources/inflate";
import { SUMMIT_LEAST, SUMMIT_PAGE, ofParcels, since, summitDay, summitHome, summitHomeSales, summitLink, summitPage, summitRecords, type SummitParcel, type SummitTransfer } from "../src/sources/summit";

const today = new Date("2026-12-31T12:00:00Z");
const from = "2024-12-01";
const src = ATLAS_LOADS.find((s) => s.id === "oh-summit-sales")!;

// made-up transfers: a valid sale of one house unless a test says otherwise
const SALE: SummitTransfer = { PARCEL: "0000001", TRANSNO: "100", OLDOWN: "SELLER A", OWN1: "BUYER A", SALEDATE: "01-MAY-2026", PRICE: "200000", SALEVAL: "1" };
const LOT: SummitParcel = { PARCEL: "0000001", ADRNO: "1", ADRDIR: "", ADRSTR: "TEST", ADRSUF: "ST", CLASS: "R", LUC: "510", ZIPCD: "44300" };
const sale = (o: Partial<SummitTransfer> = {}): SummitTransfer => ({ ...SALE, ...o });
const other = (n: number, o: Partial<SummitTransfer> = {}) => sale({ PARCEL: `000000${n}`, TRANSNO: String(100 + n), OLDOWN: `SELLER ${n}`, OWN1: `BUYER ${n}`, ...o });
const lots = (o: Record<string, Partial<SummitParcel>> = {}) => new Map(Array.from({ length: 9 }, (_, i) => `000000${i + 1}`).map((id) => [id, { ...LOT, PARCEL: id, ...o[id] }] as const));
const read = (transfers: SummitTransfer[], parcels = lots(), start = from) => summitHomeSales({ transfers, parcels }, start, today);
const brief = (transfers: SummitTransfer[], parcels = lots()) => read(transfers, parcels).map((s) => [s.saleKey, s.price, s.armsLength]);

describe("Summit County transfers", () => {
  it("reads a sale", () => {
    expect(read([sale()])).toEqual([{
      saleKey: "2026|100", address: "1 TEST ST", zip: "44300", saleDate: "2026-05-01", price: 200000, buyer: "BUYER A", seller: "SELLER A", condition: "unknown",
      parcelId: "0000001", armsLength: true, sqft: null, facts: { style: "one family" },
    }]);
    expect(read([sale()], lots({ "0000001": { ADRDIR: "N", ADRSUF: "", ZIPCD: "12-OC" } }))[0]).toMatchObject({ address: "1 N TEST", zip: "" });
    expect(summitDay("23-DEC-2026")).toBe("2026-12-23");
    for (const d of ["31-FEB-2026", "", "2026-12-23", "01-XXX-2026", "1-MAY-2026"]) expect(summitDay(d), d).toBeNull();
  });

  it("keeps homes only, by the county's class and land use", () => {
    expect(["510", "515", "520", "525", "530", "531", "550"].map((u) => summitHome("R", u))).toEqual(["one family", "one family", "two family", "two family", "three family", "three family", "condo"]);
    for (const u of ["500", "505", "516", "532", "560", "569", "599", "401", "", "51"]) expect(summitHome("R", u), u).toBeNull();
    expect(summitHome("C", "510")).toBeNull();
    expect(read([sale()], new Map())).toEqual([]); // a parcel the county no longer lists
    expect(read([sale({ SALEVAL: "V" })])).toEqual([]); // sold as vacant land
  });

  it("leaves out nominal prices, bad days and days outside the 24 months; every price level goes in", () => {
    for (const p of ["", "0", "1", "9999"]) expect(read([sale({ PRICE: p })]), p).toEqual([]);
    expect(read([sale({ PRICE: "10000" })])[0].price).toBe(10000);
    expect(read([sale({ PRICE: "4000000" })])[0].price).toBe(4000000);
    for (const d of ["30-NOV-2024", "01-JAN-2027", "01-FEB-2104", ""]) expect(read([sale({ SALEDATE: d })]), d).toEqual([]);
    expect(read([sale({ TRANSNO: "" })])).toEqual([]);
  });

  it("is a market price only when the county says VALID", () => {
    for (const c of ["2", "3", "8", "B", "D", "J", "Q", "X", "Z", "~", ""]) expect(read([sale({ SALEVAL: c })])[0].armsLength, c).toBe(false);
  });

  it("counts a transfer of several parcels once, never as one house's price", () => {
    expect(brief([sale({ PARCEL: "0000002" }), sale()])).toEqual([["2026|100", 200000, false]]);
    expect(read([sale({ PARCEL: "0000002" }), sale()])[0].parcelId).toBe("0000001"); // whatever order the rows come in
    expect(brief([sale(), sale({ PARCEL: "0000002" })], lots({ "0000002": { LUC: "500" } }))).toEqual([["2026|100", 200000, false]]); // the lot beside it
    expect(brief([sale(), sale({ PARCEL: "0000002", PRICE: "", SALEVAL: "D" })])).toEqual([["2026|100", 200000, false]]);
    expect(brief([sale(), sale()])).toEqual([["2026|100", 200000, true]]); // the same row twice
    expect(brief([sale(), sale({ PRICE: "210000" })])).toEqual([["2026|100", 210000, false]]);
  });

  it("counts one day's transfers of the same house, or to one buyer at one price, once", () => {
    // each co-owner's half
    expect(brief([sale({ PRICE: "50000", SALEVAL: "3" }), sale({ TRANSNO: "101", PRICE: "50000", SALEVAL: "3", OLDOWN: "SELLER B" })])).toEqual([["2026|100", 50000, false]]);
    expect(brief([sale({ PRICE: "90000" }), sale({ TRANSNO: "101", OLDOWN: "BUYER A", OWN1: "BUYER C" })])).toEqual([["2026|101", 200000, false]]);
    // a package written up a deed a house
    expect(brief([other(3, { OWN1: "B" }), other(1, { OWN1: "B" }), other(2, { OWN1: "B" })])).toEqual([["2026|101", 200000, false]]);
    // a builder's two houses at one price, one buyer's two at different prices, and unnamed buyers are sales of their own
    expect(brief([other(1, { OLDOWN: "S" }), other(2, { OLDOWN: "S" })])).toHaveLength(2);
    expect(brief([other(1, { OWN1: "B" }), other(2, { OWN1: "B", PRICE: "210000" })]).map((s) => s[2])).toEqual([true, true]);
    expect(brief([other(1, { OWN1: "" }), other(2, { OWN1: "" })])).toHaveLength(2);
  });

  it("keeps the first of two transfers at one price within a year, and both when the price or the year differs", () => {
    const again = (o: Partial<SummitTransfer>) => brief([sale({ SALEDATE: "01-JUN-2025" }), sale({ TRANSNO: "900", OLDOWN: "BUYER A", OWN1: "BUYER C", ...o })]).map((s) => s[0]);
    expect(again({ SALEDATE: "20-JUN-2025" })).toEqual(["2025|100"]);
    expect(again({ SALEDATE: "01-JUN-2026" })).toEqual(["2025|100"]);
    expect(again({ SALEDATE: "03-JUN-2026" })).toEqual(["2025|100", "2026|900"]);
    expect(again({ SALEDATE: "20-JUN-2025", PRICE: "230000" })).toEqual(["2025|100", "2025|900"]);
    // one transfer whose second parcel was dated the next year
    expect(brief([sale({ SALEDATE: "02-DEC-2025" }), sale({ PARCEL: "0000002", SALEDATE: "08-JAN-2026" })]).map((s) => s[0])).toEqual(["2025|100"]);
  });

  it("gives the same keys when the 24 months move on: a repeat stays out after the first sale has aged out", () => {
    const both = [sale({ SALEDATE: "10-DEC-2024" }), sale({ TRANSNO: "900", SALEDATE: "10-JAN-2025" })];
    expect(read(both).map((s) => s.saleKey)).toEqual(["2024|100"]);
    expect(read(both, lots(), "2025-01-01")).toEqual([]);
    // the numbers used to begin again each January
    expect(brief([sale(), other(2, { TRANSNO: "100", SALEDATE: "01-MAY-2025", PRICE: "90000" })]).map((s) => s[0])).toEqual(["2025|100", "2026|100"]);
  });
});

const SALES_HEAD = ["TAPE CREATE DATE", "PARCEL", "TRANSNO", "ODYR", "OSEQ", "NWYR", "NWSQ", "TRNDTE", "BOOK", "PAGE", "OLDOWN", "OWN1", "SALEDATE", "PRICE", "SOURCECODE", "SALETYPE", "SALEVAL", "NOTE1", "NOTE2", "WEN"];
const PARCEL_HEAD = ["TAPE CREATE DATE", "PARCEL", "TAXYR", "ADRNO", "ADRDIR", "ADRSTR", "ADRSUF", "CLASS", "LUC", "WEN", "ZIPCD", "NOTE1", "NOTE2"];
const csv = (head: string[], rows: Record<string, string>[]) => Buffer.from([head, ...rows.map((r) => head.map((h) => r[h] ?? (h === "TAPE CREATE DATE" ? "25-DEC-2026" : "")))].map((r) => r.map((c) => `"${c.replaceAll('"', '""')}"`).join(",")).join("\r\n") + "\r\n", "latin1");
const zip = (...files: Buffer[]) => {
  const [parts, dirs]: [Buffer[], Buffer[]] = [[], []];
  let at = 0;
  files.forEach((raw, i) => {
    const [n, data] = [Buffer.from(`F${i}.CSV`), deflateRawSync(raw)];
    const local = Buffer.alloc(30); local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(8, 8); local.writeUInt16LE(n.length, 26);
    const dir = Buffer.alloc(46); dir.writeUInt32LE(0x02014b50, 0); dir.writeUInt16LE(8, 10); dir.writeUInt32LE(data.length, 20); dir.writeUInt32LE(raw.length, 24); dir.writeUInt16LE(n.length, 28); dir.writeUInt32LE(at, 42);
    parts.push(local, n, data); dirs.push(dir, n);
    at += 30 + n.length + data.length;
  });
  const end = Buffer.alloc(22); end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 10); end.writeUInt32LE(at, 16);
  return Buffer.concat([...parts, ...dirs, end]);
};
const PAGE = ["SC705_PARDAT_10", "SC706_SALES_11", "SC731_PARDATMTD", "SC750_NXMPSALES_12"].map((f) => `<a href="/sites/default/files/assets/forms/${f}.zip" class="more">Download File</a>`).join("\n");
const any = { sales: 0, parcels: 0 };
/** The county's page and files; the parcel file has its ZIP in the last field, as the real one does. */
const county = (transfers: SummitTransfer[], o: { page?: string; sales?: Buffer; parcels?: Buffer; status?: number } = {}) => {
  const asked: string[] = [];
  const f = (async (u: string | URL) => {
    const url = String(u);
    asked.push(url.slice(url.lastIndexOf("/") + 1));
    if (url === SUMMIT_PAGE) return new Response(o.page ?? PAGE);
    if (o.status) return new Response("", { status: o.status });
    const file = url.endsWith("SC706_SALES_11.zip") ? o.sales ?? zip(csv(SALES_HEAD, transfers)) : o.parcels ?? zip(csv(PARCEL_HEAD, [...lots().values()].map((p) => ({ ...p, ZIPCD: "", NOTE2: p.ZIPCD }))));
    return new Response(new Uint8Array(file));
  }) as typeof fetch;
  return { f, asked };
};

describe("Summit County files", () => {
  const pick = (k: ReturnType<typeof since>, r: Record<string, string>) => { const b = csv(SALES_HEAD, [r]); const start = b.indexOf("\r\n") + 2; return k(new Uint8Array(b), start, b.length - 2); };
  it("picks transfers by the bytes of their day, price and code", () => {
    const k = since("2023-12", 2026);
    const on = (o: Record<string, string>) => pick(k, { ...SALE, ...o });
    expect(["01-DEC-2023", "31-DEC-2026", "01-JAN-2024"].map((d) => on({ SALEDATE: d }))).toEqual([true, true, true]);
    expect(["30-NOV-2023", "01-DEC-2022", "01-JAN-2027", "01-FEB-2104", ""].map((d) => on({ SALEDATE: d }))).toEqual([false, false, false, false, false]);
    expect([on({ PRICE: "", SALEVAL: "~" }), on({ PRICE: "", SALEVAL: "D" }), on({ SALEVAL: "~" })]).toEqual([false, true, true]);
    expect(on({ SALEDATE: "01-DEC-2020", TRNDTE: "01-MAY-2026", WEN: "01-MAY-2026" })).toBe(false); // the other dates don't count
    const p = ofParcels(["0000003", "bad"]);
    expect([pick(p, { PARCEL: "0000003" }), pick(p, { PARCEL: "0000004" })]).toEqual([true, false]);
  });

  it("reads lines across blocks, notes with quotes, commas and line breaks, and skips a broken line", () => {
    const rows = Array.from({ length: 9000 }, (_, i) => ({ PARCEL: String(i).padStart(7, "0"), TRANSNO: String(i), NOTE1: i % 7 ? "" : 'a "b","c", d\n e', NOTE2: "x".repeat(i % 97) }));
    const raw = Buffer.concat([csv(SALES_HEAD, rows), Buffer.from('"broken","line"\r\n')]);
    const got = summitRecords(new Uint8Array(deflateRawSync(raw)), raw.length, ["PARCEL", "TRANSNO", "NOTE1", "WEN"], () => true);
    expect(raw.length).toBeGreaterThan(600_000); // more than two blocks
    expect(got).toEqual(rows.map((r) => ({ PARCEL: r.PARCEL, TRANSNO: r.TRANSNO, NOTE1: r.NOTE1, WEN: "" })));
    expect(() => summitRecords(new Uint8Array(deflateRawSync(raw)), raw.length, ["GONE"], () => true)).toThrow("no column GONE");
  });

  it("finds each file's link whatever number the county added to it", () => {
    expect(summitLink(PAGE, "SC706_SALES")).toBe("https://fiscaloffice.summitoh.net/sites/default/files/assets/forms/SC706_SALES_11.zip");
    expect(summitLink(PAGE, "SC731_PARDATMTD")).toBe("https://fiscaloffice.summitoh.net/sites/default/files/assets/forms/SC731_PARDATMTD.zip");
    expect(() => summitLink(PAGE, "SC731_PARDATMT")).toThrow("no link");
  });

  it("gives a year a page, the same sales as all at once, and asks for two files only", async () => {
    const transfers = [
      sale({ SALEDATE: "05-DEC-2024" }), other(2, { SALEDATE: "05-MAR-2025" }), other(3, { SALEDATE: "05-MAR-2026" }), other(2, { TRANSNO: "700", SALEDATE: "05-FEB-2026" }), // the last repeats March 2025's
      sale({ TRANSNO: "50", SALEDATE: "10-DEC-2023", PRICE: "90000" }), sale({ TRANSNO: "60", SALEDATE: "20-NOV-2024", PRICE: "95000" }),
    ];
    const { f, asked } = county(transfers);
    const pages = [];
    for (let o: number | null = 0; o != null; ) { const p = await summitPage(o, from, today, f, any); pages.push(p); o = p.next; }
    expect(pages.map((p) => [p.sales.map((s) => s.saleKey), p.next])).toEqual([[["2024|100"], 2025], [["2025|102"], 2026], [["2026|103"], null]]);
    expect(pages.flatMap((p) => p.sales)).toEqual(read(transfers));
    expect(asked.slice(0, 3)).toEqual(["data-downloads", "SC706_SALES_11.zip", "SC731_PARDATMTD.zip"]);
    expect(asked).toHaveLength(9);
  });

  it("refuses a file that is short, not one file, missing or in another form", async () => {
    const one = [sale()];
    const page = (o: Parameters<typeof county>[1], least = any) => summitPage(2026, from, today, county(one, o).f, least);
    await expect(page({}, SUMMIT_LEAST)).rejects.toThrow("SC706_SALES is far shorter");
    await expect(page({ sales: zip(csv(SALES_HEAD, one), csv(SALES_HEAD, one)) })).rejects.toThrow("isn't a zip of one file");
    await expect(page({ sales: Buffer.from("<html>") })).rejects.toThrow("not a zip");
    await expect(page({ page: "<html></html>" })).rejects.toThrow("no link to SC706_SALES");
    await expect(page({ status: 503 })).rejects.toThrow("HTTP 503 for SC706_SALES_11.zip");
    await expect(page({ sales: zip(csv(SALES_HEAD.filter((h) => h !== "SALEVAL"), one)) })).rejects.toThrow("no column SALEVAL");
    // the ZIP moved, or no sale is valid any more
    await expect(page({ parcels: zip(csv(PARCEL_HEAD, [...lots().values()].map((p) => ({ ...p, ZIPCD: "", NOTE1: p.ZIPCD })))) })).rejects.toThrow("expected form");
    await expect(summitPage(2026, from, today, county([sale({ SALEVAL: "Z" })]).f, any)).rejects.toThrow("expected form");
    // a new year with nothing in it yet is no error: the year before it is read too
    expect(await summitPage(2027, "2025-01-01", new Date("2027-01-02T12:00:00Z"), county(one).f, any)).toEqual({ sales: [], next: null });
  });
});

describe("oh-summit-sales source", () => {
  it("saves rows keyed by transfer, with businesses marked and no names, one page a run", () => {
    const page = { sales: read([sale({ OWN1: "TEST HOMES LLC" })]), next: 2026 };
    const r = src.read(page, "2026-12-31");
    expect(r).toMatchObject({ returned: 1, last: 2026 });
    expect(r.rows[0]).toMatchObject({ market: "oh-summit", sale_key: "2026|100", parcel_id: "0000001", address: "1 TEST ST", zip: "44300", sale_date: "2026-05-01", price: 200000, sqft: null, arms_length: true, buyer_business: true, seller_business: false });
    expect(JSON.stringify(r.rows)).not.toMatch(/TEST HOMES|SELLER/);
    expect([src.table, src.state, src.onePagePerRun, src.months]).toEqual(["market_sales", "OH", true, 24]);
    expect(Object.keys(LIVE_MARKETS)).not.toContain("oh-summit");
  });

  it("walks the years and rests after the last", () => {
    let p = advance(undefined, src, 1, 1, undefined, today, 2025);
    expect(p).toMatchObject({ offset: 2025, pages: 1 });
    p = advance(p, src, 1, 1, undefined, today, 2026);
    expect(p.offset).toBe(2026);
    expect(p.finished).toBeUndefined();
    expect(advance(p, src, 1, 1, undefined, today, undefined).finished).toBeTruthy();
  });
});

describe("the unpacker's quick path", () => {
  it("gives the same bytes at any cut, for text and for noise, and still notices broken data", () => {
    let seed = 7;
    const noise = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) >> 16;
    const text = Buffer.from(Array.from({ length: 40_000 }, () => `"${noise() % 900}","TEST ${noise() % 40} ST","${"z".repeat(noise() % 60)}"`).join("\r\n"));
    const random = Buffer.from(Array.from({ length: 300_000 }, () => noise() & 255));
    for (const raw of [text, random, Buffer.concat([random.subarray(0, 5000), text, random])]) for (const level of [1, 6, 9]) {
      const z = new Uint8Array(deflateRawSync(raw, { level }));
      for (const [a, b] of [[0, raw.length], [raw.length - 9, raw.length], [262_140, 262_150], [0, 1]]) expect(Buffer.compare(Buffer.from(inflateRange(z, a, b)), raw.subarray(a, b)), `${level} ${a}`).toBe(0);
      expect(() => inflateRange(z.subarray(0, z.length >> 1), 0, raw.length)).toThrow("packed data");
      expect(() => inflateRange(z, 0, raw.length + 1)).toThrow("ended early");
    }
  });
});
