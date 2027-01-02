import { deflateRawSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { ATLAS_LOADS, advance } from "../src/atlasLoad";
import { LIVE_MARKETS } from "../src/markets";
import { HAMILTON_FILES, HAMILTON_LEAST, hamiltonBuildings, hamiltonDay, hamiltonHome, hamiltonHomeSales, hamiltonPage, hamiltonParcels, soldIn, type HamiltonBuilding, type HamiltonDeed, type HamiltonParcel } from "../src/sources/hamilton";

const today = new Date("2026-12-31T12:00:00Z");
const from = "2024-12-01";
const src = ATLAS_LOADS.find((s) => s.id === "tn-hamilton-sales")!;

// made-up parcels: one house with one deed at a real price unless a test says otherwise
const NONE: HamiltonDeed = { DATE: "01-01-1900", CONSIDERATION: "0.00", BOOK: "", PAGE: "", TYPE: "", CONF: "" };
const deed = (o: Partial<HamiltonDeed> = {}): HamiltonDeed => ({ DATE: "05-01-2026", CONSIDERATION: "200000.00", BOOK: "14000", PAGE: "0100", TYPE: "", CONF: "", ...o });
const parcel = (n: number, deeds: HamiltonDeed[], o: Partial<HamiltonParcel> = {}): HamiltonParcel => ({
  OWNER_NAME_1: `BUYER ${n}`, ST_ADDRESS: `${n}  TEST ST`, MAP: "001", GROUP: "A", PARCEL: `00${n}`, STATE_GRID: `001 A 00${n}`, MAIL_ST_NAME: `${n}  TEST ST`, MAIL_STATE: "TN", MAIL_ZIP: "37400",
  LAND_USE_CODE: "111.00", LAND_VALUE: "50000", deeds: [...deeds, NONE, NONE, NONE].slice(0, 4), ...o,
});
const idOf = (p: HamiltonParcel) => p.MAP.padEnd(12) + p.GROUP.padEnd(12) + p.PARCEL.padEnd(12);
const HOUSE: HamiltonBuilding = { card: 1, type: "Single - Family Residence", yearBuilt: 1960, sqft: 1500 };
const read = (parcels: HamiltonParcel[], b: Record<number, Partial<HamiltonBuilding>> = {}, start = from) =>
  hamiltonHomeSales({ parcels, buildings: new Map(parcels.map((p) => [idOf(p), { ...HOUSE, ...b[Number(p.PARCEL)] }])) }, start, "2026-12-31");
const brief = (...a: Parameters<typeof read>) => read(...a).map((s) => [s.saleKey, s.price, s.armsLength]);

describe("Hamilton County deeds", () => {
  it("reads a sale", () => {
    expect(read([parcel(1, [deed()])])).toEqual([{
      saleKey: "2026|14000|0100", address: "1 TEST ST", zip: "37400", saleDate: "2026-05-01", price: 200000, buyer: "BUYER 1", seller: "", condition: "unknown",
      parcelId: "001 A 001", armsLength: true, sqft: 1500, facts: { yearBuilt: 1960, style: "one family" },
    }]);
  });

  it("keeps homes only, by the county's land use", () => {
    expect(["111.00", "112.00", "114.00", "115.00", "116.00"].map((u) => hamiltonHome(u))).toEqual(["one family", "two family", "two family", "three family", "condo"]);
    expect(["100.00", "113.00", "117.00", "118.00", "141.00", "910.00", "530.00", ""].map((u) => hamiltonHome(u))).toEqual(Array(8).fill(null));
    expect(["Town Home", "Condominium", "Single - Family Residence", "Office - General (344)"].map((b) => hamiltonHome("118.00", b))).toEqual(["town home", "condo", "one family", null]);
    expect(read([parcel(1, [deed()], { LAND_USE_CODE: "910.00" })])).toEqual([]);
  });

  it("leaves out nominal prices, bad days and days outside the 24 months; every price level goes in", () => {
    const on = (o: Partial<HamiltonDeed>) => read([parcel(1, [deed(o)])]).length;
    expect(["9999.99", "0.00", "", "x"].map((CONSIDERATION) => on({ CONSIDERATION }))).toEqual([0, 0, 0, 0]);
    expect(["10000.00", "4800000.00"].map((CONSIDERATION) => on({ CONSIDERATION }))).toEqual([1, 1]);
    expect(["11-30-2024", "01-01-2027", "02-30-2026", "", "01-01-1900"].map((DATE) => on({ DATE }))).toEqual([0, 0, 0, 0, 0]);
    expect(["12-01-2024", "12-31-2026"].map((DATE) => on({ DATE }))).toEqual([1, 1]);
    expect([hamiltonDay("02-29-2024"), hamiltonDay("02-29-2025"), hamiltonDay("2026-05-01")]).toEqual(["2024-02-29", null, null]);
    expect(on({ BOOK: "" })).toBe(0); // a deed with no number has no key
  });

  it("reads all four deeds on a parcel; only the newest one's buyer is known", () => {
    const s = read([parcel(1, [deed({ CONSIDERATION: "0.00", PAGE: "0900", DATE: "06-01-2026" }), deed(), deed({ DATE: "02-01-2025", PAGE: "0050", CONSIDERATION: "90000.00" })])]);
    expect(s.map((x) => [x.saleKey, x.buyer])).toEqual([["2025|14000|0050", ""], ["2026|14000|0100", ""]]);
  });

  it("is a market price only with no code against it, and never a correction or vacant land", () => {
    const on = (o: Partial<HamiltonDeed>) => read([parcel(1, [deed(o)])]).map((s) => s.armsLength);
    expect([on({ TYPE: "W" }), on({ CONF: "C" })]).toEqual([[true], [true]]);
    expect([on({ TYPE: "H" }), on({ TYPE: "S" }), on({ CONF: "R" }), on({ CONF: "RR" })]).toEqual([[false], [false], [false], [false]]);
    expect([on({ TYPE: "D" }), on({ CONF: "V" })]).toEqual([[], []]);
    // the sale a correction belongs to stays
    expect(brief([parcel(1, [deed({ TYPE: "D", PAGE: "0500", DATE: "06-01-2026" }), deed()])])).toEqual([["2026|14000|0100", 200000, true]]);
  });

  it("counts a deed of several parcels once, never as one house's price, whatever the other parcels are", () => {
    expect(brief([parcel(1, [deed()]), parcel(2, [deed()])])).toEqual([["2026|14000|0100", 200000, false]]);
    expect(brief([parcel(1, [deed()]), parcel(2, [deed({ CONSIDERATION: "0.00" })], { LAND_USE_CODE: "910.00" })])).toEqual([["2026|14000|0100", 200000, false]]);
  });

  it("counts one day's deeds of the same house, to one buyer at one price, or on neighboring pages once", () => {
    expect(brief([parcel(1, [deed(), deed({ PAGE: "0090", CONSIDERATION: "150000.00" })])])).toEqual([["2026|14000|0100", 200000, false]]);
    const two = (o: Partial<HamiltonDeed>, p: Partial<HamiltonParcel> = {}) => brief([parcel(1, [deed()]), parcel(2, [deed(o)], p)]);
    expect(two({ PAGE: "0300" }, { OWNER_NAME_1: "BUYER 1" })).toEqual([["2026|14000|0100", 200000, false]]);
    expect(two({ PAGE: "0103" })).toEqual([["2026|14000|0100", 200000, false]]);
    // another buyer's house on a page further on, in another book or at another price is its own sale
    for (const o of [{ PAGE: "0104" }, { PAGE: "0103", BOOK: "14001" }, { PAGE: "0103", CONSIDERATION: "210000.00" }, { PAGE: "0103", DATE: "05-02-2026" }]) expect(two(o).map((s) => s[2])).toEqual([true, true]);
  });

  it("keeps the first of two deeds at one price within a year, and both when the price or the year differs", () => {
    const again = (o: Partial<HamiltonDeed>) => brief([parcel(1, [deed({ PAGE: "0900", ...o }), deed({ DATE: "01-10-2025" })])]).map((s) => s[0]);
    expect(again({ DATE: "12-20-2025" })).toEqual(["2025|14000|0100"]);
    expect(again({ DATE: "02-20-2026" })).toEqual(["2025|14000|0100", "2026|14000|0900"]);
    expect(again({ DATE: "12-20-2025", CONSIDERATION: "260000.00" })).toHaveLength(2);
  });

  it("gives the same keys when the 24 months move on: a repeat stays out after the first sale has aged out", () => {
    const p = [parcel(1, [deed({ DATE: "03-01-2025", PAGE: "0900" }), deed({ DATE: "12-10-2024" })])];
    expect(brief(p).map((s) => s[0])).toEqual(["2024|14000|0100"]);
    expect(brief(p, {}, "2025-01-01")).toEqual([]);
  });

  it("leaves out the lot a house was built on afterward", () => {
    const on = (yearBuilt: number, CONSIDERATION: string) => read([parcel(1, [deed({ CONSIDERATION })])], { 1: { yearBuilt } }).length;
    // $50,000 of land and 1,500 sq ft: under $140,000 it is the lot
    expect([on(2026, "139000.00"), on(2027, "60000.00")]).toEqual([0, 0]);
    expect([on(2026, "141000.00"), on(2027, "400000.00"), on(2025, "60000.00")]).toEqual([1, 1, 1]);
    // the builder's lot and the new house: one sale
    expect(brief([parcel(1, [deed({ CONSIDERATION: "400000.00" }), deed({ DATE: "01-10-2026", PAGE: "0010", CONSIDERATION: "70000.00" })])], { 1: { yearBuilt: 2026 } })).toEqual([["2026|14000|0100", 400000, true]]);
  });

  it("takes a middling land value where the county has none yet", () => {
    const on = (CONSIDERATION: string) => read([parcel(1, [deed({ CONSIDERATION })], { LAND_VALUE: "0" })], { 1: { yearBuilt: 2026 } }).length;
    expect([on("159000.00"), on("161000.00")]).toEqual([0, 1]);
  });

  it("leaves out court tax sales and redemptions, told by their book, and a deed that writes one up again", () => {
    const others = [3, 4, 5].map((n) => parcel(n, [deed({ PAGE: `0${n}00`, DATE: "04-01-2026" })]));
    const keys = (...deeds: HamiltonDeed[]) => brief([parcel(1, deeds), ...others]).map((s) => s[0]).filter((k) => !/0[345]00$/.test(String(k)));
    const tax = deed({ BOOK: "11250", PAGE: "60001", CONSIDERATION: "40000.00" });
    expect(keys(tax)).toEqual([]);
    expect(keys(deed({ BOOK: "11250", PAGE: "60001", DATE: "07-01-2026", CONSIDERATION: "12000.00" }), tax)).toEqual([]);
    expect(keys(deed({ DATE: "06-01-2026", CONSIDERATION: "40000.00" }), tax)).toEqual([]); // the court's deed, written up in an ordinary book
    expect(keys(deed({ CONSIDERATION: "41000.00" }), tax)).toEqual([]);
    expect(keys(deed({ DATE: "09-01-2026", CONSIDERATION: "150000.00" }), tax)).toEqual(["2026|14000|0100"]); // sold on by its buyer
    expect(keys(deed({ BOOK: "13001" }))).toEqual(["2026|13001|0100"]); // within a year's run of books
    // years are judged apart: an old year's ordinary books are no court books
    expect(brief([parcel(1, [deed({ DATE: "03-01-2025", BOOK: "12000" })]), ...others])[0]).toEqual(["2025|12000|0100", 200000, true]);
  });

  it("gives a ZIP only where the owner's mail goes to the house itself", () => {
    const zip = (o: Partial<HamiltonParcel>) => read([parcel(1, [deed()], o)])[0].zip;
    expect([zip({}), zip({ MAIL_ZIP: "374001234" })]).toEqual(["37400", "37400"]);
    expect([zip({ MAIL_ST_NAME: "9 OTHER ST" }), zip({ MAIL_STATE: "GA" }), zip({ MAIL_ZIP: "30700" }), zip({ MAIL_ZIP: "" })]).toEqual(["", "", "", ""]);
  });
});

// ---------- the files ----------

const COLUMNS = ["GISLINK", "OWNER_NAME_1", "ST_ADDRESS", "MAP", "GROUP", "PARCEL", "STATE_GRID", "MAIL_ST_NAME", "MAIL_STATE", "MAIL_ZIP", "LEGAL_DESC", "LAND_USE_CODE", "LAND_VALUE",
  ...[1, 2, 3, 4].flatMap((n) => ["DATE", "CONSIDERATION", "BOOK", "PAGE", "TYPE", "CONF"].map((k) => `SALE_${n}_${k}`)), "SUBDIVISION_NAME", "REFERENCE_NUMBER", "CURRENT_USE_CODE", "CURRENT_USE_CODE_DESC"];
const BARE = /^(LAND_USE_CODE|LAND_VALUE|SALE_\d_CONSIDERATION)$/;
/** A parcel as the county writes it: text in quotes, numbers bare and padded, an empty field and a comma at the end. */
const csvLine = (p: HamiltonParcel, legal = "") => COLUMNS.map((k) => {
  const m = /^SALE_(\d)_(\w+)$/.exec(k);
  const v = m ? p.deeds[Number(m[1]) - 1][m[2] as keyof HamiltonDeed] : k === "LEGAL_DESC" ? legal : String((p as unknown as Record<string, unknown>)[k] ?? "");
  return BARE.test(k) ? v.padStart(20) : `"${v.replaceAll('"', '""')}"`;
}).join(",") + ',"",';
const head = COLUMNS.map((c) => `"${c}"`).join(",");
/** The line of names is sorted in after the first parcel, as in the real file. */
const csv = (parcels: HamiltonParcel[], top = head) => { const [first, ...more] = parcels.map((p) => csvLine(p)); return Buffer.from([first, top, ...more].join("\r\n") + "\r\n", "latin1"); };
const building = (p: HamiltonParcel, o: { card?: number; type?: string; year?: string; size?: number } = {}) => {
  const b = Buffer.alloc(1002, " ");
  b.write(idOf(p), 0); b.write("01", 36); b.write(o.type ?? "Single - Family Residence", 46); b.write(o.year ?? "1960", 156);
  b.write(String(Math.round((o.size ?? 1500) * 1e5)).padStart(20, "0"), 180); b.write(String(o.card ?? 1).padStart(10, "0"), 520); b.write("\r\n", 1000);
  return b;
};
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
const any = { parcels: 0, buildings: 0 };
const county = (parcels: HamiltonParcel[], o: { parcels?: Buffer; buildings?: Buffer; status?: number } = {}) => {
  const asked: string[] = [];
  const f = (async (u: string | URL) => {
    asked.push(String(u));
    if (o.status) return new Response("", { status: o.status });
    return new Response(new Uint8Array(String(u) === `${HAMILTON_FILES}AssessorExportCSV.zip` ? o.parcels ?? zip(csv(parcels)) : o.buildings ?? zip(Buffer.concat(parcels.map((p) => building(p))))));
  }) as typeof fetch;
  return { f, asked };
};
const packed = (raw: Buffer) => new Uint8Array(deflateRawSync(raw));

describe("Hamilton County files", () => {
  it("picks lines by the bytes of their four sale days", () => {
    const on = (...days: string[]) => { const b = Buffer.from(csvLine(parcel(1, days.map((DATE) => deed({ DATE }))))); return soldIn(new Uint8Array(b), 0, b.length, 2025, 2026); };
    expect([on("01-01-2025"), on("05-01-2027", "12-31-2026"), on("05-01-2027", "05-01-2027", "05-01-2025"), on("05-01-2027", "05-01-2027", "05-01-2027", "05-01-2026")]).toEqual([true, true, true, true]);
    expect([on("12-31-2024"), on("01-01-2027"), on("", "", "", ""), on("01-01-1900")]).toEqual([false, false, false, false]);
    const odd = new TextEncoder().encode('"short","line"');
    expect(soldIn(odd, 0, odd.length, 2025, 2026)).toBe(true); // read in full, and dropped there
  });

  it("reads lines across blocks, before and after the names, with quotes, commas and line breaks in a field, and skips a broken line", () => {
    const all = Array.from({ length: 4000 }, (_, i) => parcel(i, [deed({ DATE: i % 3 ? "05-01-2026" : "05-01-2019" })]));
    const lines = all.map((p, i) => csvLine(p, i % 7 ? "x".repeat(i % 97) : 'LOT "A",\n 5'));
    const raw = Buffer.from([...lines.slice(0, 2500), head, '"broken","line"', ...lines.slice(2500)].join("\r\n"), "latin1");
    expect(raw.length).toBeGreaterThan(600_000); // more than two blocks
    const got = hamiltonParcels(packed(raw), raw.length, 2026, 2026);
    expect(got).toEqual(all.filter((_, i) => i % 3).map((p) => ({ ...p, deeds: p.deeds.slice(0, 1) }))); // only deeds recent enough to matter
    expect(() => hamiltonParcels(packed(Buffer.from(lines.join("\r\n"))), lines.join("\r\n").length, 2026, 2026)).toThrow("no line of column names");
    const gone = csv(all, head.replace("SALE_2_BOOK", "OTHER"));
    expect(() => hamiltonParcels(packed(gone), gone.length, 2026, 2026)).toThrow("no column SALE_2_BOOK");
  });

  it("reads buildings across blocks: the main card, its year and the size with its five decimals", () => {
    const all = Array.from({ length: 700 }, (_, i) => parcel(i, []));
    const raw = Buffer.concat(all.flatMap((p, i) => [building(p, { card: 2, year: "1999" }), building(p, { size: 1000.5 + i, year: i ? "1950" : "0" })]));
    const got = hamiltonBuildings(packed(raw), raw.length, new Set(all.slice(0, 600).map(idOf)));
    expect(raw.length).toBeGreaterThan(600_000);
    expect(got.size).toBe(600);
    expect(got.get(idOf(all[0]))).toEqual({ card: 1, type: "Single - Family Residence", yearBuilt: null, sqft: 1001 });
    expect(got.get(idOf(all[599]))).toEqual({ card: 1, type: "Single - Family Residence", yearBuilt: 1950, sqft: 1600 });
    const tiny = building(all[1], { size: 90 });
    expect(hamiltonBuildings(packed(tiny), tiny.length, new Set([idOf(all[1])])).get(idOf(all[1]))!.sqft).toBeNull();
    expect(() => hamiltonBuildings(packed(raw), raw.length - 1, new Set())).toThrow("expected form");
    const moved = Buffer.concat([Buffer.alloc(1002, " "), building(all[1])]);
    expect(() => hamiltonBuildings(packed(moved), moved.length, new Set())).toThrow("expected form");
  });

  it("gives a year a page, the same sales as all at once, and asks for two files only", async () => {
    const parcels = [
      parcel(1, [deed({ DATE: "12-05-2024" }), deed({ DATE: "11-20-2024", PAGE: "0001", CONSIDERATION: "95000.00" })]),
      parcel(2, [deed({ DATE: "02-05-2026", PAGE: "0700" }), deed({ DATE: "03-05-2025", PAGE: "0200" })]), // the second repeats March 2025's
      parcel(3, [deed({ DATE: "03-05-2026", PAGE: "0300" })]),
    ];
    const { f, asked } = county(parcels);
    const pages = [];
    for (let o: number | null = 0; o != null; ) { const p = await hamiltonPage(o, from, today, f, any); pages.push(p); o = p.next; }
    expect(pages.map((p) => [p.sales.map((s) => s.saleKey), p.next])).toEqual([[["2024|14000|0100"], 2025], [["2025|14000|0200"], 2026], [["2026|14000|0300"], null]]);
    expect(pages.flatMap((p) => p.sales)).toEqual(read(parcels));
    expect(asked.map((u) => u.slice(HAMILTON_FILES.length))).toEqual(Array(3).fill(["AssessorExportCSV.zip", "AssessorBuildingExport.zip"]).flat());
  });

  it("refuses a file that is short, not one file, missing or in another form", async () => {
    const one = [parcel(1, [deed()])];
    const page = (o: Parameters<typeof county>[1], least = any, year = 2026) => hamiltonPage(year, from, today, county(one, o).f, least);
    await expect(page({}, HAMILTON_LEAST)).rejects.toThrow("AssessorExportCSV is far shorter");
    await expect(page({}, { ...HAMILTON_LEAST, parcels: 0 })).rejects.toThrow("AssessorBuildingExport is far shorter");
    await expect(page({ parcels: zip(csv(one), csv(one)) })).rejects.toThrow("isn't a zip of one file");
    await expect(page({ parcels: Buffer.from("<html>") })).rejects.toThrow("not a zip");
    await expect(page({ status: 403 })).rejects.toThrow("HTTP 403 for AssessorExportCSV.zip");
    await expect(page({ buildings: zip(building(parcel(9, []))) })).rejects.toThrow("don't match each other");
    await expect(page({}, any, 2025)).rejects.toThrow("no home sold in 2025");
    // a new year with nothing in it yet is no error, and the second file isn't asked for
    const { f, asked } = county(one);
    expect(await hamiltonPage(2027, "2025-01-01", new Date("2027-01-02T12:00:00Z"), f, any)).toEqual({ sales: [], next: null });
    expect(asked).toHaveLength(1);
  });
});

describe("tn-hamilton-sales source", () => {
  it("saves rows keyed by deed, with businesses marked and no names, one page a run", () => {
    const r = src.read({ sales: read([parcel(1, [deed()], { OWNER_NAME_1: "TEST HOMES LLC" })]), next: 2026 }, "2026-12-31");
    expect(r).toMatchObject({ returned: 1, last: 2026 });
    expect(r.rows[0]).toMatchObject({ market: "tn-hamilton", sale_key: "2026|14000|0100", parcel_id: "001 A 001", address: "1 TEST ST", zip: "37400", sale_date: "2026-05-01", price: 200000, sqft: 1500, arms_length: true, buyer_business: true, seller_business: false });
    expect(JSON.stringify(r.rows)).not.toMatch(/TEST HOMES/);
    expect([src.table, src.state, src.onePagePerRun, src.months]).toEqual(["market_sales", "TN", true, 24]);
    expect(Object.keys(LIVE_MARKETS)).not.toContain("tn-hamilton");
    // a house with no ZIP on file is saved without one
    expect(src.read({ sales: read([parcel(1, [deed()], { MAIL_ZIP: "" })]), next: null }, "2026-12-31").rows[0].zip).toBe("");
  });

  it("walks the years and rests after the last", () => {
    const p = advance(undefined, src, 1, 1, undefined, today, 2025);
    expect(p).toMatchObject({ offset: 2025, pages: 1 });
    expect(p.finished).toBeUndefined();
    expect(advance(p, src, 1, 1, undefined, today, undefined).finished).toBeTruthy();
  });
});
