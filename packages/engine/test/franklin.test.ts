import { deflateRawSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { ATLAS_LOADS, advance } from "../src/atlasLoad";
import { LIVE_MARKETS } from "../src/markets";
import { COLUMBUS_LOTS, COLUMBUS_SALES } from "../src/sources/cityHomes";
import { FRANKLIN_FILES, FRANKLIN_SALES, franklinDay, franklinHome, franklinHomeSales, franklinPage, franklinParcelId, franklinTransfers, franklinZip, type FranklinLot, type FranklinTransfer, type Held } from "../src/sources/franklin";

const today = new Date("2027-01-01T12:00:00Z");
const from = "2025-01-01";
const src = ATLAS_LOADS.find((s) => s.id === "franklin-oh-sales")!;

// made-up transfers: a valid sale of one house unless a test says otherwise. Parcels are 100 numbers apart, so not neighbors
const pid = (n: number) => `010-${String(n * 100).padStart(6, "0")}`;
const SALE: FranklinTransfer = { "PARCEL ID": `${pid(1)}-00`, SALEDT: "05/01/2026", NOPAR: "1", INSTRUNO: "260000100", VALID: "0 - VALID", SALETYPE: "2 - LAND & BUILDING", PRICE: "200000" };
const sale = (o: Partial<FranklinTransfer> = {}): FranklinTransfer => ({ ...SALE, ...o });
const on = (id: string, o: Partial<FranklinTransfer> = {}) => sale({ "PARCEL ID": `${id}-00`, ...o });
const lot = (id: string, o: Partial<FranklinLot> = {}): [string, FranklinLot] => [id, { PARCELID: id, SITEADDRESS: "1 TEST ST", ZIPCD: "43200", CLASSCD: "510", ...o }];
const lots = (...more: [string, FranklinLot][]) => new Map([...Array.from({ length: 9 }, (_, i) => lot(pid(i + 1))), ...more]);
const none: Held = new Map();
const read = (t: FranklinTransfer[], l = lots(), held: Held = none, start = from) => franklinHomeSales(t, l, held, start, today);
const brief = (t: FranklinTransfer[], l = lots(), held: Held = none) => read(t, l, held).map((s) => [s.saleKey, s.price, s.armsLength]);

describe("Franklin County transfers", () => {
  it("reads a sale", () => {
    expect(read([sale()])).toEqual([{
      saleKey: "2026|260000100", address: "1 TEST ST", zip: "43200", saleDate: "2026-05-01", price: 200000, buyer: "", seller: "", condition: "unknown",
      parcelId: pid(1), armsLength: true, sqft: null, facts: { style: "one family" },
    }]);
    expect(read([sale()], lots(lot(pid(1), { SITEADDRESS: null, ZIPCD: null })))[0]).toMatchObject({ address: pid(1), zip: "" });
    expect(read([sale()], lots(lot(pid(1), { ZIPCD: "99999" })))[0].zip).toBe("");
    expect([franklinParcelId("010-000062-00"), franklinParcelId("010-000062-80")]).toEqual(["010-000062", "010-000062-80"]);
  });

  it("reads real days only", () => {
    expect(franklinDay("12/15/2026")).toBe("2026-12-15");
    for (const d of ["02/31/2026", "", "2026-12-15", "13/01/2026", "1/5/2026"]) expect(franklinDay(d), d).toBeNull();
  });

  it("keeps homes only, by the county's land use, and not a lot sold before its house was built", () => {
    expect(["510", "515", "520", "525", "530", "535", "550", "553"].map(franklinHome)).toEqual(["one family", "one family", "two family", "two family", "three family", "three family", "condo", "condo"]);
    for (const u of ["500", "505", "516", "540", "555", "559", "599", "401", "", "51", null]) expect(franklinHome(u), String(u)).toBeNull();
    expect(read([sale()], new Map())).toEqual([]);
    expect(read([sale({ SALETYPE: "1 - LAND ONLY" })])).toEqual([]);
    expect(read([sale({ SALETYPE: "" })])[0].armsLength).toBe(false);
  });

  it("leaves out nominal prices, bad days and days outside the 24 months; every price level goes in", () => {
    for (const p of ["", "0", "9999"]) expect(read([sale({ PRICE: p })]), p).toEqual([]);
    expect(["10000", "4000000"].map((p) => read([sale({ PRICE: p })])[0].price)).toEqual([10000, 4000000]);
    for (const d of ["12/31/2024", "01/02/2027", "02/01/2104", "02/31/2026", ""]) expect(read([sale({ SALEDT: d })]), d).toEqual([]);
  });

  it("is a market price only when the Auditor says VALID", () => {
    for (const c of ["Y - WF FLAG", "99 - RMS INVALID", "10 - MARKET EXPOSURE", "14 - NOT VALIDATED", ""]) expect(read([sale({ VALID: c })])[0].armsLength, c).toBe(false);
  });

  it("counts a deed of several parcels once, never as one house's price", () => {
    expect(brief([on(pid(2)), on(pid(1))])).toEqual([["2026|260000100", 200000, false]]);
    expect(read([on(pid(2)), on(pid(1))])[0].parcelId).toBe(pid(1)); // whatever order the rows come in
    expect(brief([on(pid(1)), on(pid(2))], lots(lot(pid(2), { CLASSCD: "500" })))).toEqual([["2026|260000100", 200000, false]]); // the lot beside it
    expect(brief([sale({ NOPAR: "2" })])).toEqual([["2026|260000100", 200000, false]]); // its other parcel is in another file
    expect(brief([sale(), sale()])).toEqual([["2026|260000100", 200000, true]]); // the same row twice
  });

  it("keys a sale by parcel, day and price when its deed number is blank or cut short, and never joins on one", () => {
    expect(brief([on(pid(1), { INSTRUNO: "" }), on(pid(2), { INSTRUNO: "" }), on(pid(3), { INSTRUNO: "25000" }), on(pid(4), { INSTRUNO: "25000", PRICE: "90000" })]).map((s) => s[0]).sort())
      .toEqual([`${pid(1)}|2026-05-01|200000`, `${pid(2)}|2026-05-01|200000`, `${pid(3)}|2026-05-01|200000`, `${pid(4)}|2026-05-01|90000`]);
  });

  it("counts one day's deeds of the same house once, at the highest price", () => {
    expect(brief([sale({ PRICE: "50000" }), sale({ INSTRUNO: "260000101", PRICE: "50000" })])).toEqual([["2026|260000100", 50000, false]]);
    expect(brief([sale({ PRICE: "90000" }), sale({ INSTRUNO: "260000900" })])).toEqual([["2026|260000900", 200000, false]]);
  });

  it("counts a package written up a deed a house once: neighbors, one price, deed numbers in a row", () => {
    const [a, b] = ["010-000701", "010-000703"];
    const l = lots(lot(a), lot(b));
    const two = (o: Partial<FranklinTransfer>) => brief([on(a), on(b, { INSTRUNO: "260000102", ...o })], l);
    expect(two({})).toEqual([["2026|260000100", 200000, false]]);
    expect(two({ PRICE: "201000" }).map((s) => s[2])).toEqual([true, true]);
    expect(two({ INSTRUNO: "260000104" })).toHaveLength(2);
    expect(two({ SALEDT: "05/02/2026" })).toHaveLength(2);
    expect(brief([on(pid(1)), on(pid(2), { INSTRUNO: "260000101" })]).map((s) => s[2])).toEqual([true, true]); // houses far apart
    expect(brief([on(a), on("020-000703", { INSTRUNO: "260000101" })], lots(lot(a), lot("020-000703")))).toHaveLength(2); // another district
  });

  it("keeps the first of two deeds at one price within a year, and both when the price or the year differs", () => {
    const again = (o: Partial<FranklinTransfer>) => brief([sale({ SALEDT: "06/01/2025", INSTRUNO: "2700000" }), sale({ INSTRUNO: "260000900", ...o })]).map((s) => s[0]);
    expect(again({ SALEDT: "06/01/2026" })).toEqual(["2025|2700000"]);
    expect(again({ SALEDT: "06/03/2026" })).toEqual(["2025|2700000", "2026|260000900"]);
    expect(again({ SALEDT: "06/20/2026", PRICE: "230000" })).toEqual(["2025|2700000", "2026|260000900"]);
  });

  it("gives the same keys when the 24 months move on", () => {
    const both = [sale({ SALEDT: "01/10/2025", INSTRUNO: "2670000" }), sale({ SALEDT: "02/10/2025", INSTRUNO: "2680000" })];
    expect(read(both).map((s) => s.saleKey)).toEqual(["2025|2670000"]);
    expect(read(both, lots(), none, "2025-02-01")).toEqual([]);
  });

  it("leaves out what oh-franklin holds: houses on the list of valid sales, and any repeat of them", () => {
    const held: Held = new Map([[`${pid(1)}|2026-05-01`, 200000]]);
    expect(brief([sale(), on(pid(2), { INSTRUNO: "260000300" })], lots(), held).map((s) => s[0])).toEqual(["2026|260000300"]);
    expect(brief([sale()], lots(lot(pid(1), { CLASSCD: "511" })), held)).toEqual([]);
    expect(brief([sale()], lots(lot(pid(1), { CLASSCD: "550" })), held)).toHaveLength(1); // that market loads 510 and 511 only
    expect(brief([sale({ SALEDT: "05/02/2026" })], lots(), held)).toHaveLength(1); // another sale of the same house
    expect(brief([sale(), sale({ INSTRUNO: "260000101", PRICE: "210000" })], lots(), held)).toEqual([]);
    expect(brief([sale(), sale({ INSTRUNO: "260000900", SALEDT: "04/01/2026" })], lots(), held)).toEqual([]);
    expect(brief([on(pid(2)), on(pid(1))], lots(), held)).toEqual([]); // whichever of the deed's parcels is listed
  });

  it("leaves out a deed whose listed house is in another file, and no other sale of that day and price", () => {
    const held: Held = new Map([["020-000100|2026-05-01", 200000]]);
    const valid = { VALID: "17 - MULTIPLE PARCEL SALE" };
    expect(brief([sale({ NOPAR: "2", ...valid })], lots(), held)).toEqual([]);
    expect(brief([sale(valid)], lots(), held)).toEqual([]); // the county's count can be wrong, its code says several
    expect(brief([sale()], lots(), held)).toHaveLength(1); // one house, by count and code
    expect(brief([on(pid(1), { NOPAR: "2" }), on(pid(2), { NOPAR: "2" })], lots(), held)).toHaveLength(1); // the whole deed is here
    expect(brief([sale({ NOPAR: "2", PRICE: "210000" })], lots(), held)).toHaveLength(1);
    expect(brief([sale({ NOPAR: "2", SALEDT: "05/02/2026" })], lots(), held)).toHaveLength(1);
    expect(brief([sale({ NOPAR: "2" })], lots(), new Map([[`${pid(2)}|2026-05-01`, 200000]]))).toHaveLength(1); // the listed house is in this file, on another deed
  });
});

const HEAD = ["PARCEL ID", "MAP ROUTING", "SALEDT", "NOPAR", "INSTRUMENT", "INSTRUNO", "VALID", "SALETYPE", "PRICE", "ADJAMT", "CONDSALE_PARTINTEREST"];
const BARE = new Set(["SALEDT", "NOPAR", "PRICE", "ADJAMT"]);
/** A sales file as the county writes one: a byte order mark, tabs, CR LF, quotes around text only. */
const tsv = (rows: Partial<Record<string, string>>[], head = HEAD) => Buffer.from(`\uFEFF${[head.join("\t"), ...rows.map((r) => head.map((h) => (BARE.has(h) ? r[h] ?? "" : `"${r[h] ?? (h === "MAP ROUTING" ? "010-A001-00100" : h === "CONDSALE_PARTINTEREST" ? "TEST LENDER" : "")}"`)).join("\t"))].join("\r\n")}\r\n`);
const zip = (files: Record<string, Buffer>) => {
  const [parts, dirs]: [Buffer[], Buffer[]] = [[], []];
  let at = 0;
  for (const [name, raw] of Object.entries(files)) {
    const [n, data] = [Buffer.from(name), deflateRawSync(raw)];
    const local = Buffer.alloc(30); local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(8, 8); local.writeUInt16LE(n.length, 26);
    const dir = Buffer.alloc(46); dir.writeUInt32LE(0x02014b50, 0); dir.writeUInt16LE(8, 10); dir.writeUInt32LE(data.length, 20); dir.writeUInt32LE(raw.length, 24); dir.writeUInt16LE(n.length, 28); dir.writeUInt32LE(at, 42);
    parts.push(local, n, data); dirs.push(dir, n);
    at += 30 + n.length + data.length;
  }
  const end = Buffer.alloc(22); end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(Object.keys(files).length, 10); end.writeUInt32LE(at, 16);
  return Buffer.concat([...parts, ...dirs, end]);
};
const list = (...names: string[]) => `<pre><A HREF="/Outside_User_Files/">[To Parent Directory]</A><br>${names.map((n) => `1/1/2027 &lt;dir&gt; <A HREF="/x/">${n}</A><br>`).join("")}</pre>`;
const MONTH = `${FRANKLIN_FILES}2026/2026-12-15%20Appraisal/`;
const LISTS: Record<string, string> = {
  [FRANKLIN_FILES]: list("2025", "2026", "2027"), [`${FRANKLIN_FILES}2027/`]: list(),
  [`${FRANKLIN_FILES}2026/`]: list("2026-11-20 Appraisal", "2026-12-15 Appraisal", "2026-12-15 Tax Accounting"), [MONTH]: list("Excel.zip", "Tab-Delimited.zip"),
};
const inFile = (name: string) => (n: FranklinTransfer[]) => ({ [name]: tsv(n) });
/** The county's listings, zip, parcel layer and valid list. */
const county = (o: { files?: Record<string, Buffer>; lists?: Record<string, string>; listed?: [string, string, number?][]; lot?: FranklinLot[]; etag?: () => string; status?: number } = {}) => {
  const asked: string[] = [];
  const z = zip({ "Build.txt": Buffer.from("x"), "Sales010.txt": tsv([sale()]), "Sales020-277.txt": tsv([on("020-000100", { INSTRUNO: "260000200" })]), "Sales410-610.txt": tsv([on("420-000100", { INSTRUNO: "260000300" })]), ...o.files });
  const all = o.lot ?? [...lots(lot("020-000100"), lot("420-000100")).values()];
  const f = (async (u: string | URL, init?: RequestInit) => {
    const url = String(u);
    const q = init?.body as URLSearchParams | undefined;
    asked.push(q ? `${url} ${q.get("outFields")}` : url);
    if (url.startsWith(COLUMBUS_SALES)) {
      const after = Number(/OBJECTID>(\d+)/.exec(q!.get("where")!)?.[1] ?? 0);
      const rows = (o.listed ?? [[pid(9), "2026-03-01"]]).map(([PARCELID, d, SALE_PRICE = 200000], i) => ({ attributes: { OBJECTID: i + 1, PARCELID, SALE_DATE: Date.parse(`${d}T04:00:00Z`), SALE_PRICE } }));
      return Response.json({ features: rows.filter((r) => r.attributes.OBJECTID > after) });
    }
    if (url.startsWith(COLUMBUS_LOTS)) return Response.json({ features: all.filter((l) => q!.get("where")!.includes(`'${l.PARCELID}'`)).map((attributes) => ({ attributes })) });
    const page = (o.lists ?? LISTS)[url];
    if (page != null) return new Response(page);
    if (url !== `${MONTH}Tab-Delimited.zip`) return new Response("", { status: 404 });
    if (o.status) return new Response("", { status: o.status });
    const range = new Headers(init?.headers).get("range")!.slice(6);
    const [a, b] = range.startsWith("-") ? [Math.max(z.length - Number(range.slice(1)), 0), z.length - 1] : range.split("-").map(Number);
    return new Response(new Uint8Array(z.subarray(a, b + 1)), { status: 206, headers: { "content-range": `bytes ${a}-${Math.min(b, z.length - 1)}/${z.length}`, etag: o.etag?.() ?? "v1" } });
  }) as typeof fetch;
  return { f, asked };
};

describe("Franklin County files", () => {
  it("reads lines across blocks, by day and price, and never the lenders' column", () => {
    const rows = Array.from({ length: 9000 }, (_, i) => on(String(i), { "MAP ROUTING": "010-".padEnd(i % 60, "x"), SALEDT: i % 3 ? "06/15/1994" : "12/31/2024", INSTRUNO: String(i), PRICE: i % 2 ? "9999" : "10000" } as Partial<FranklinTransfer>));
    const raw = Buffer.concat([tsv(rows), Buffer.from('"broken"\t""\t12/31/2026\r\n')]);
    const got = franklinTransfers(new Uint8Array(deflateRawSync(raw)), raw.length, "2024-12-31");
    expect(raw.length).toBeGreaterThan(600_000); // more than two blocks
    expect(got.map((r) => r.INSTRUNO)).toEqual(rows.map((r) => r.INSTRUNO).filter((n) => Number(n) % 6 === 0));
    expect(got[1]).toEqual({ ...SALE, "PARCEL ID": "6-00", SALEDT: "12/31/2024", INSTRUNO: "6", PRICE: "10000" });
    expect(JSON.stringify(got)).not.toContain("LENDER");
    expect(franklinTransfers(new Uint8Array(deflateRawSync(raw)), raw.length, "2025-01-01")).toEqual([]);
    const cut = tsv([sale()], HEAD.filter((h) => h !== "VALID"));
    expect(() => franklinTransfers(new Uint8Array(deflateRawSync(cut)), cut.length, from)).toThrow("no column VALID");
  });

  it("finds the newest month, past a new year's empty folder", async () => {
    expect(await franklinZip(county().f)).toBe(`${MONTH}Tab-Delimited.zip`);
    await expect(franklinZip(county({ lists: { ...LISTS, [FRANKLIN_FILES]: list() } }).f)).rejects.toThrow("no monthly file");
    // a month still being put up, with no zip yet: the one before it
    const nov = `${FRANKLIN_FILES}2026/2026-11-20%20Appraisal/`;
    expect(await franklinZip(county({ lists: { ...LISTS, [MONTH]: list("Build.xlsx"), [nov]: list("Tab-Delimited.zip") } }).f)).toBe(`${nov}Tab-Delimited.zip`);
  });

  it("gives a file a page, and asks for no owner", async () => {
    const { f, asked } = county();
    const pages = [];
    for (let o: number | null = 0; o != null; ) { const p = await franklinPage(o, from, today, f, 0); pages.push(p); o = p.next; }
    expect(pages.map((p) => [p.sales.map((s) => s.saleKey), p.next])).toEqual([[["2026|260000100"], 1], [["2026|260000200"], 2], [["2026|260000300"], null]]);
    expect(asked.join()).not.toMatch(/OWNER|MAIL|PSTL|CNVY/);
    await expect(franklinPage(3, from, today, f, 0)).rejects.toThrow("no such sales file");
  });

  it("leaves out the sales on the Auditor's valid list", async () => {
    expect((await franklinPage(0, from, today, county({ listed: [[pid(1), "2026-05-01"]], files: inFile("Sales010.txt")([sale(), on(pid(2), { INSTRUNO: "260000500" })]) }).f, 0)).sales.map((s) => s.saleKey)).toEqual(["2026|260000500"]);
    // a deed over two files, whose listed house is in the first: neither page keeps it
    const split = { NOPAR: "2", INSTRUNO: "260000700", VALID: "17 - MULTIPLE PARCEL SALE", PRICE: "300000" };
    const two = county({ listed: [[pid(1), "2026-05-01", 300000]], files: { "Sales010.txt": tsv([on(pid(1), split), on(pid(2))]), "Sales020-277.txt": tsv([on("020-000100", split), on("020-000100", { SALEDT: "06/01/2026", INSTRUNO: "260000800" })]) } }).f;
    expect([...(await franklinPage(0, from, today, two, 0)).sales, ...(await franklinPage(1, from, today, two, 0)).sales].map((x) => x.saleKey)).toEqual(["2026|260000100", "2026|260000800"]);
  });

  it("refuses a file that is short, missing, replaced or in another form", async () => {
    const page = (o: Parameters<typeof county>[0], least: number | undefined = 0) => franklinPage(0, from, today, county(o).f, least);
    await expect(franklinPage(0, from, today, county().f)).rejects.toThrow("Sales010.txt is far shorter");
    await expect(page({ status: 503 })).rejects.toThrow("HTTP 503 for 2026/2026-12-15 Appraisal/Tab-Delimited.zip");
    let n = 0;
    await expect(page({ etag: () => `v${n++}` })).rejects.toThrow("replaced while it was read");
    await expect(page({ listed: [] })).rejects.toThrow("list of valid sales is empty");
    await expect(page({ lot: [] })).rejects.toThrow("expected form");
    await expect(page({ files: inFile("Sales010.txt")([sale({ VALID: "A" })]) })).rejects.toThrow("expected form");
  });
});

describe("franklin-oh-sales source", () => {
  it("saves rows keyed by deed under a market of its own, one page a run", () => {
    const r = src.read({ sales: read([sale()]), next: 1 }, "2027-01-01");
    expect(r).toMatchObject({ returned: 1, last: 1 });
    expect(r.rows[0]).toMatchObject({ market: "franklin-oh", sale_key: "2026|260000100", parcel_id: pid(1), address: "1 TEST ST", zip: "43200", sale_date: "2026-05-01", price: 200000, sqft: null, arms_length: true, buyer_business: false, seller_business: false });
    expect([src.table, src.state, src.onePagePerRun, src.months]).toEqual(["market_sales", "OH", true, 24]);
    expect(Object.keys(LIVE_MARKETS)).not.toContain("franklin-oh");
    expect(r.rows[0].market).not.toMatch(/^[a-z]{2}-/); // the homepage would count Franklin County twice
    expect(FRANKLIN_SALES).toHaveLength(3);
  });

  it("walks the files and rests after the last", () => {
    let p = advance(undefined, src, 1, 1, undefined, today, 1);
    expect(p).toMatchObject({ offset: 1, pages: 1 });
    p = advance(p, src, 1, 1, undefined, today, 2);
    expect(p.finished).toBeUndefined();
    expect(advance(p, src, 1, 1, undefined, today, undefined).finished).toBeTruthy();
  });
});
