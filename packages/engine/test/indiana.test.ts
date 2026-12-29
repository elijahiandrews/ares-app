import { deflateRawSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { ARC_SALES, ATLAS_LOADS, advance } from "../src/atlasLoad";
import { LIVE_MARKETS } from "../src/markets";
import { inflateBlocks } from "../src/sources/inflate";
import { INDIANA_ROWS, INDIANA_SDF, eachRecord, indianaHome, indianaHomeSales, indianaPage, indianaYears, zipDirectory, type IndianaForm, type IndianaParcel } from "../src/sources/indiana";

const today = new Date("2026-12-29T12:00:00Z");
const since = "2024-12-01";
const src = ATLAS_LOADS.find((s) => s.id === "in-sdf-sales")!;

// made-up forms: an ordinary, checked sale of one house unless a test says otherwise
const FORM: IndianaForm = {
  SDF_ID: "C01-2026-0000001", Unique_Sales_ID: "C01-2026-0000001", B1_Valuable_Consider: "Y", B3_Vacant_Land: "N", B4_Trade: "N", B5_Land_Contract: "N", B6_Partial_Interest: "N",
  B8_Court_Order: "N", B9_Partition: "N", B10_Charity: "N", C1_Sheriff_Sale: "N", C2_Short_Sale: "N", C3_Quitclaim: "N", C4_Auction: "N", C6_Multiple_Forms: "N",
  C7_Conveyance_Date: "2026-05-01", C9_Num_Parcels: "1", E1_Sales_Price: "20000000", E4_Relationship_Discount: "0", G1_Sales_Price: "0", P2_16_Valid_Trending: "Y", P2_17_Validation_Complete: "Y",
};
const LOT: IndianaParcel = { SDF_ID: FORM.SDF_ID, A1_Parcel_Number: "010000000000000001", A5_Street1: "1 TEST ST", A5_ZipCode: "46000", P2_5_Total_AV: "180000", P2_6_Prop_Class_Code: "510" };
const id = (n: number, county = "01", year = 2026) => `C${county}-${year}-${String(n).padStart(7, "0")}`;
const form = (n: number, o: Partial<IndianaForm> = {}): IndianaForm => ({ ...FORM, SDF_ID: id(n), Unique_Sales_ID: id(n), ...o });
const lot = (n: number, o: Partial<IndianaParcel> = {}): IndianaParcel => ({ ...LOT, SDF_ID: id(n), ...o });
const read = (forms: IndianaForm[], parcels: IndianaParcel[]) => indianaHomeSales({ forms, parcels }, since, today);
const one = (o: Partial<IndianaForm> = {}, p: Partial<IndianaParcel> = {}) => read([form(1, o)], [lot(1, p)]);

describe("Indiana sales disclosure forms", () => {
  it("reads a sale: cents to dollars, the assessor's word, no names", () => {
    expect(one()).toEqual([{
      saleKey: "sdf:C01-2026-0000001", address: "1 TEST ST", zip: "46000", saleDate: "2026-05-01", price: 200000, buyer: "", seller: "", condition: "unknown",
      parcelId: "010000000000000001", armsLength: true, sqft: null, facts: { style: "one family" },
    }]);
    expect(one({ E1_Sales_Price: "0", G1_Sales_Price: "15000000" })[0].price).toBe(150000);
    expect(one({}, { A5_ZipCode: "46000-1234", A5_Street1: " 1  TEST   ST " })[0]).toMatchObject({ zip: "46000", address: "1 TEST ST" });
    for (const z of ["", "0", "00000", "63000"]) expect(one({}, { A5_ZipCode: z })[0].zip, z).toBe("");
  });

  it("keeps homes only, by the state's class", () => {
    expect(["510", "515", "521", "530", "541", "550", "556"].map(indianaHome)).toEqual(["one family", "one family", "two family", "three family", "mobile home", "condo", "condo"]);
    for (const c of ["500", "501", "505", "516", "557", "558", "590", "599", "100", "101", "401", "640", "", "51", "5100"]) expect(indianaHome(c), c).toBeNull();
    expect(one({}, { P2_6_Prop_Class_Code: "500" })).toEqual([]);
    expect(one({ B3_Vacant_Land: "Y" })).toEqual([]);
  });

  it("leaves out nominal prices, bad days and days outside the 24 months", () => {
    expect(one({ E1_Sales_Price: "999999" })).toEqual([]);
    expect(one({ E1_Sales_Price: "1000000" }, { P2_5_Total_AV: "9000" })).toMatchObject([{ price: 10000, armsLength: true }]);
    expect(one({ E1_Sales_Price: "0" })).toEqual([]);
    expect(one({ E1_Sales_Price: "350000000" }, { P2_5_Total_AV: "3000000" })[0].price).toBe(3500000); // every price level goes in
    for (const d of ["2024-11-30", "2026-12-30", "2026-02-31", "", "05/01/2026"]) expect(one({ C7_Conveyance_Date: d }), d).toEqual([]);
  });

  it("is a market price only when the assessor finished the check and said so, with nothing on the form against it", () => {
    expect(one({ P2_16_Valid_Trending: "N" })[0].armsLength).toBe(false);
    expect(one({ P2_17_Validation_Complete: "N" })[0].armsLength).toBe(false);
    for (const k of ["B4_Trade", "B5_Land_Contract", "B6_Partial_Interest", "B8_Court_Order", "B9_Partition", "B10_Charity", "C1_Sheriff_Sale", "C2_Short_Sale", "C3_Quitclaim", "C4_Auction"] as const)
      expect(one({ [k]: "Y" })[0].armsLength, k).toBe(false);
    expect(one({ B1_Valuable_Consider: "N" })[0].armsLength).toBe(false);
    expect(one({ E4_Relationship_Discount: "500000" })[0].armsLength).toBe(false);
    // a slipped digit: over 20 times the assessed value, or under a twentieth; no assessed value says nothing
    expect([one({ E1_Sales_Price: "2000000000" })[0].armsLength, one({ E1_Sales_Price: "1000000" }, { P2_5_Total_AV: "250000" })[0].armsLength, one({}, { P2_5_Total_AV: "0" })[0].armsLength]).toEqual([false, false, true]);
  });

  it("reads a form's several rows as one sale: the finished checks decide, and all of them must agree", () => {
    const rounds = (...r: [string, string][]) => read(r.map(([valid, done]) => form(1, { P2_16_Valid_Trending: valid, P2_17_Validation_Complete: done })), [lot(1)]);
    expect([rounds(["N", "N"], ["Y", "Y"]), rounds(["Y", "Y"], ["N", "N"]), rounds(["N", "Y"], ["Y", "Y"]), rounds(["Y", "N"], ["N", "Y"])].map((s) => [s.length, s[0].armsLength])).toEqual([[1, true], [1, true], [1, false], [1, false]]);
    expect(read([form(1), form(1, { E1_Sales_Price: "21000000" })], [lot(1)])).toMatchObject([{ price: 210000, armsLength: false }]);
  });

  it("counts a sale over several parcels or several forms once, never as one house's price", () => {
    const several = read([form(1, { C9_Num_Parcels: "2" })], [lot(1, { A1_Parcel_Number: "010000000000000009" }), lot(1, { A1_Parcel_Number: "010000000000000002", P2_6_Prop_Class_Code: "511" })]);
    expect(several).toMatchObject([{ parcelId: "010000000000000002", armsLength: false }]);
    expect(one({ C9_Num_Parcels: "2" })).toMatchObject([{ armsLength: false }]); // the form says two, one is listed
    expect(read([form(1)], [lot(1), lot(1, { A1_Parcel_Number: "010000000000000003", P2_6_Prop_Class_Code: "500" })])).toMatchObject([{ armsLength: false }]);
    expect(read([form(1)], [lot(1), lot(1)])).toMatchObject([{ armsLength: true }]); // the same parcel listed twice
    // two forms, one sale number
    const forms = read([form(1, { C6_Multiple_Forms: "Y" }), form(2, { Unique_Sales_ID: id(1), C6_Multiple_Forms: "Y" })], [lot(1), lot(2, { A1_Parcel_Number: "010000000000000002" })]);
    expect(forms).toMatchObject([{ saleKey: "sdf:C01-2026-0000001", armsLength: false }]);
    expect(read([form(1), form(2, { Unique_Sales_ID: id(1) })], [lot(1), lot(2, { A1_Parcel_Number: "010000000000000002" })])).toMatchObject([{ armsLength: false }]);
  });

  it("doesn't let a broken or stray sale number tie unrelated sales together", () => {
    const next = { A1_Parcel_Number: "010000000000000002" };
    for (const n of ["C01-2026-0000-14", id(1)]) {
      const two = read([form(3, { Unique_Sales_ID: n }), form(50, { Unique_Sales_ID: n, C7_Conveyance_Date: "2026-07-01", E1_Sales_Price: "4000000" })], [lot(3), lot(50, next)]);
      expect(two.map((s) => [s.saleKey, s.price, s.armsLength]), n).toEqual([["sdf:C01-2026-0000003", 200000, false], ["sdf:C01-2026-0000050", 40000, false]]);
    }
    // a true one still does, whether the forms repeat the price or split it
    expect(read([form(1), form(50, { Unique_Sales_ID: id(1), E1_Sales_Price: "4000000" })], [lot(1), lot(50, next)])).toMatchObject([{ saleKey: "sdf:C01-2026-0000001", armsLength: false }]);
  });

  it("counts a package written up one form a house once, never as a price for one house", () => {
    const pack = (...n: number[]) => read(n.map((k) => form(k)), n.map((k) => lot(k, { A1_Parcel_Number: `01000000000000${1000 + k}` })));
    expect(pack(1, 2, 4, 6)).toMatchObject([{ saleKey: "sdf:C01-2026-0000001", armsLength: false }]);
    expect(pack(1, 4)).toMatchObject([{ armsLength: true }, { armsLength: true }]); // further apart: two sales
    // an even split is one package however far apart its forms are, give or take a dollar; another county's isn't in it
    const split = (n: number, price: string, county = "01") => [{ ...FORM, SDF_ID: id(n, county), Unique_Sales_ID: id(n, county), E1_Sales_Price: price }, { ...LOT, SDF_ID: id(n, county), A1_Parcel_Number: `${county}00000000000000${10 + n}` }] as const;
    const parts = [split(1, "5263200"), split(9, "5263300"), split(40, "5263200"), split(41, "5263200", "02")];
    expect(read(parts.map((x) => x[0]), parts.map((x) => x[1])).map((s) => [s.saleKey, s.armsLength])).toEqual([["sdf:C01-2026-0000001", false], ["sdf:C02-2026-0000041", true]]);
    // but a price a dollar off a round one is another house, whichever was filed first
    for (const [a, b] of [["20000000", "19999900"], ["19999900", "20000000"], ["23500000", "23500100"], ["23500100", "23500000"]]) {
      const two = [split(1, a), split(2, b)];
      expect(read(two.map((x) => x[0]), two.map((x) => x[1])).map((s) => s.armsLength), `${a} ${b}`).toEqual([true, true]);
    }
    expect(read([form(1), form(2, { E1_Sales_Price: "20100000" }), form(3, { C7_Conveyance_Date: "2026-05-02" })], [1, 2, 3].map((k) => lot(k, { A1_Parcel_Number: `01000000000000${1000 + k}` })))).toHaveLength(3);
  });

  it("lets a form that isn't counted itself speak against the sale it belongs to", () => {
    const land = { P2_6_Prop_Class_Code: "500", A1_Parcel_Number: "010000000000000002" };
    const beside = (o: Partial<IndianaForm>, p: Partial<IndianaParcel> = {}) => read([form(1), form(9, { E1_Sales_Price: "600000", ...o })], [lot(1), lot(9, { ...land, ...p })]).map((s) => [s.saleKey, s.armsLength]);
    const [spoilt, fine] = [[["sdf:C01-2026-0000001", false]], [["sdf:C01-2026-0000001", true]]];
    // the lot next door, on a form of its own under the same sale number: a price of its own, none, or a vacant house class
    expect(beside({ Unique_Sales_ID: id(1) })).toEqual(spoilt);
    expect(beside({ Unique_Sales_ID: id(1), E1_Sales_Price: "0" })).toEqual(spoilt);
    expect(beside({ Unique_Sales_ID: id(1), B3_Vacant_Land: "Y" }, { P2_6_Prop_Class_Code: "510" })).toEqual(spoilt);
    // the same house at the same price, written up as land and turned down
    const same = { A1_Parcel_Number: LOT.A1_Parcel_Number };
    expect(beside({ E1_Sales_Price: "20000000", P2_16_Valid_Trending: "N", C7_Conveyance_Date: "2026-05-15" }, same)).toEqual(spoilt);
    // says nothing: another sale's lot, a form nobody turned down, the lot sold to the builder that day, the same price long before, a stray number
    expect(beside({ E1_Sales_Price: "20000000", P2_16_Valid_Trending: "N" })).toEqual(fine);
    expect(beside({ E1_Sales_Price: "20000000" }, same)).toEqual(fine);
    expect(beside({ E1_Sales_Price: "4000000", P2_16_Valid_Trending: "N" }, same)).toEqual(fine);
    expect(beside({ E1_Sales_Price: "20000000", P2_16_Valid_Trending: "N", C7_Conveyance_Date: "2025-03-01" }, same)).toEqual(fine);
    expect(beside({ Unique_Sales_ID: id(1), C7_Conveyance_Date: "2026-09-01" })).toEqual(fine);
  });

  it("counts a corrected or repeated form once, under the first form's key, as last filed", () => {
    const again = (o: Partial<IndianaForm>) => read([form(1), form(7, o)], [lot(1), lot(7)]);
    expect(again({ E1_Sales_Price: "21000000" })).toMatchObject([{ saleKey: "sdf:C01-2026-0000001", price: 210000, armsLength: false }]); // same day, new price
    expect(again({ C7_Conveyance_Date: "2026-06-10" })).toMatchObject([{ saleKey: "sdf:C01-2026-0000001", saleDate: "2026-06-10", armsLength: true }]); // same price, new day
    // what an earlier form or check says against the sale stands; a check that wasn't finished says nothing
    const after = (o: Partial<IndianaForm>) => read([form(1, o), form(7)], [lot(1), lot(7)]).map((s) => s.armsLength);
    expect([after({ P2_16_Valid_Trending: "N" }), after({ C1_Sheriff_Sale: "Y" }), after({ P2_16_Valid_Trending: "N", P2_17_Validation_Complete: "N" })]).toEqual([[false], [false], [true]]);
    expect(again({ C7_Conveyance_Date: "2026-06-10", E1_Sales_Price: "26000000" })).toHaveLength(2); // a resale
    expect(read([form(1, { C7_Conveyance_Date: "2025-03-01" }), form(7)], [lot(1), lot(7)])).toHaveLength(2); // the same price over a year later
    expect(read([form(1), form(7)], [lot(1), lot(7, { A1_Parcel_Number: "010000000000000002" })])).toHaveLength(2); // the house next door
  });

  it("gives a sale the same key when its first form is older than the 24 months", () => {
    const forms = [form(1, { C7_Conveyance_Date: "2026-04-28" }), form(2)];
    const at = (from: string) => indianaHomeSales({ forms, parcels: [lot(1), lot(2)] }, from, today).map((s) => s.saleKey);
    expect([at("2026-04-01"), at("2026-05-01"), at("2026-05-02")]).toEqual([["sdf:C01-2026-0000001"], ["sdf:C01-2026-0000001"], []]);
  });
});

// ---------- the zip ----------

const formColumns = ["SDF_ID", "County_Name", ...Object.keys(FORM).slice(1), "J2_Street1"];
const lotColumns = ["SDF_ID", "Parcel_Instance_No", ...Object.keys(LOT).slice(1), "A6_Street1"];
const table = (columns: string[], rows: Record<string, string>[]) => [columns, ...rows.map((r) => columns.map((c) => r[c] ?? ""))].map((r) => `${r.map((x) => `"${x}"`).join("\t")}\r\n`).join("");
const wide = (s: string) => Buffer.from(`\ufeff${s}`, "utf16le");

const zip = (files: Record<string, Buffer>) => {
  const [parts, dirs]: [Buffer[], Buffer[]] = [[], []];
  let at = 0;
  for (const [name, raw] of Object.entries(files)) {
    const [n, data] = [Buffer.from(name), deflateRawSync(raw)];
    const local = Buffer.alloc(30); local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(8, 8); local.writeUInt16LE(n.length, 26); local.writeUInt16LE(4, 28);
    const dir = Buffer.alloc(46); dir.writeUInt32LE(0x02014b50, 0); dir.writeUInt16LE(8, 10); dir.writeUInt32LE(data.length, 20); dir.writeUInt32LE(raw.length, 24); dir.writeUInt16LE(n.length, 28); dir.writeUInt32LE(at, 42);
    parts.push(local, n, Buffer.alloc(4), data); dirs.push(dir, n);
    at += 34 + n.length + data.length;
  }
  const end = Buffer.alloc(22); end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(dirs.length / 2, 10); end.writeUInt32LE(at, 16);
  return Buffer.concat([...parts, ...dirs, end]);
};
const NAMES = Buffer.from("never read this file");
const year = (forms: IndianaForm[], parcels: IndianaParcel[]) => zip({ "SALECONTAC.txt": NAMES, "SALEDISC.txt": wide(table(formColumns, forms)), "SALEPARCEL.txt": Buffer.from(table(lotColumns, parcels), "latin1") });

/** Stands in for the state's server: answers byte ranges, and keeps what was asked for. */
const server = (files: Record<string, Buffer>, etag = () => "v1") => {
  const asked: { file: string; from: number; to: number }[] = [];
  const f = (async (u: string, o: { headers: { Range: string } }) => {
    const file = u.slice(`${INDIANA_SDF}SDF_`.length, -4);
    const b = files[file];
    if (!u.startsWith(INDIANA_SDF) || !b) return new Response("", { status: 404 });
    const [a, z] = o.headers.Range.slice(6).split("-");
    const [from, to] = a ? [Number(a), Math.min(Number(z), b.length - 1)] : [Math.max(b.length - Number(z), 0), b.length - 1];
    asked.push({ file, from, to });
    return new Response(b.subarray(from, to + 1) as BodyInit, { status: 206, headers: { etag: etag(), "content-range": `bytes ${from}-${to}/${b.length}` } });
  }) as unknown as typeof fetch;
  return { f, asked };
};

describe("reading Indiana's yearly files", () => {
  // three counties in 2025, the first one bigger than a page, and one in 2026
  const big = Array.from({ length: INDIANA_ROWS + 50 }, (_, i) => id(i + 1, "01", 2025));
  const ids25 = [...big, id(5, "02", 2025), id(9, "03", 2025)];
  const make = (ids: string[], date: string) => [
    ids.map((x, i) => ({ ...FORM, SDF_ID: x, Unique_Sales_ID: x, C7_Conveyance_Date: date, E1_Sales_Price: String(20_000_000 + i * 10_000) })),
    ids.map((x, i) => ({ ...LOT, SDF_ID: x, A1_Parcel_Number: x.slice(1, 3) + String(i).padStart(16, "0") })),
  ] as const;
  const files = { 2025: year(...make(ids25, "2025-06-02")), 2026: year(...make([id(4)], "2026-06-02")) };

  it("walks every county of every year once, whole counties to a page", async () => {
    const { f } = server(files);
    let p = undefined as ReturnType<typeof advance> | undefined;
    const keys: unknown[] = [];
    const offsets: number[] = [];
    for (let i = 0; i < 9 && !p?.finished; i++) {
      const got = src.read(await indianaPage(p?.offset ?? 0, today, f), "2026-12-29");
      keys.push(...got.rows.map((r) => r.sale_key));
      p = advance(p, src, got.returned, got.rows.length, got.exceeded, today, got.last);
      offsets.push(p.offset);
    }
    expect(p?.finished).toBeTruthy();
    expect(offsets).toEqual([202502, 202600, 202600]);
    expect(keys).toEqual([...ids25, id(4)].map((x) => `sdf:${x}`));
  });

  it("never asks for the bytes of the file with names in it", async () => {
    const { f, asked } = server(files);
    await indianaPage(0, today, f);
    // the first file of the zip: its own bytes run from 0 to where SALEDISC starts
    const start = zipDirectory(new Uint8Array(files[2025]), files[2025].length).get("SALEDISC.txt")!.at;
    expect(asked).toHaveLength(3);
    // the first request is the zip's directory, at the end of the file (these test files are smaller than it)
    for (const a of asked.slice(1)) expect(a.from).toBeGreaterThanOrEqual(start);
  });

  it("reads a record wherever a block ends, with quotes and line breaks in a note, in both encodings", () => {
    const rows = Array.from({ length: 4000 }, (_, i) => ({ SDF_ID: id(i + 1), note: i % 3 ? `a ""b"" ${"x".repeat(i % 90)}` : "one\r\ntwo\r\n\"\"C01", last: String(i) }));
    const text = table(["SDF_ID", "note", "last"], rows);
    for (const raw of [wide(text), Buffer.from(text, "latin1")]) for (const from of [1, 2, 1500, 3999, 4000]) {
      const got: string[][] = [];
      eachRecord(new Uint8Array(deflateRawSync(raw)), raw.length, id(from), ["last", "note"], (r, x) => { got.push([x, r.last, r.note]); return true; });
      expect(got.length, String(from)).toBe(4001 - from);
      expect(got[0]).toEqual([id(from), String(from - 1), (rows[from - 1].note).replaceAll('""', '"')]);
      expect(got.at(-1)![1]).toBe("3999");
    }
  });

  it("reads a form with a broken number, and the one before it", async () => {
    const [f3, p3] = make([id(8), "C02-2026- 001229", id(3, "03")], "2026-06-02");
    const page = await indianaPage(202600, today, server({ 2026: year([...f3], [...p3]) }).f);
    expect([page.forms.map((x) => x.SDF_ID), page.parcels.length]).toEqual([[id(8), "C02-2026- 001229", id(3, "03")], 3]);
    // also when a page starts at its county
    expect((await indianaPage(202602, today, server({ 2026: year([...f3], [...p3]) }).f)).forms.map((x) => x.SDF_ID)).toEqual(["C02-2026- 001229", id(3, "03")]);
  });

  it("refuses a file that isn't in order, has lost a column, was replaced, or whose two halves don't match", async () => {
    const get = (b: Buffer, etag?: () => string) => indianaPage(202600, today, server({ 2026: b }, etag).f);
    const [f2, p2] = make([id(1), id(2)], "2026-06-02");
    await expect(get(year([f2[1], f2[0]], [...p2]))).rejects.toThrow("isn't sorted");
    await expect(get(zip({ "SALEDISC.txt": wide(table(formColumns.filter((c) => c !== "E1_Sales_Price"), [...f2])), "SALEPARCEL.txt": wide(table(lotColumns, [...p2])) }))).rejects.toThrow("no column E1_Sales_Price");
    let n = 0;
    await expect(get(year([...f2], [...p2]), () => `v${n++}`)).rejects.toThrow("replaced while it was read");
    await expect(get(year([...f2], [{ ...LOT, SDF_ID: id(9) }]))).rejects.toThrow("don't match");
    await expect(get(zip({ "SALEDISC.txt": wide(table(formColumns, [...f2])) }))).rejects.toThrow("missing from the zip");
    await expect(get(Buffer.alloc(100))).rejects.toThrow("not a zip");
    const whole = (async () => new Response("all of it")) as unknown as typeof fetch;
    await expect(indianaPage(0, today, whole)).rejects.toThrow("HTTP 200 for SDF_2025.zip");
  });

  it("picks the years, and passes over a new year's file until March", async () => {
    const y = (d: string) => indianaYears(new Date(`${d}T00:00:00Z`));
    expect([y("2026-11-15"), y("2026-12-29"), y("2027-01-05"), y("2027-12-31")]).toEqual([[2024, 2025, 2026], [2025, 2026], [2025, 2026, 2027], [2026, 2027]]);
    const { f } = server(files);
    expect(await indianaPage(202700, new Date("2027-02-01T00:00:00Z"), f)).toEqual({ forms: [], parcels: [], returned: 0, next: null });
    await expect(indianaPage(202700, new Date("2027-03-01T00:00:00Z"), f)).rejects.toThrow("HTTP 404 for SDF_2027.zip");
    await expect(indianaPage(0, new Date("2026-11-15T00:00:00Z"), f)).rejects.toThrow("HTTP 404 for SDF_2024.zip");
  });

  it("saves to its own market, one page a run, and isn't a live market", () => {
    expect(src).toMatchObject({ table: "market_sales", state: "IN", restDays: 30, months: 24, onePagePerRun: true });
    const { rows } = src.read({ forms: [form(1)], parcels: [lot(1)], returned: 1, next: null }, "2026-12-29");
    expect(rows).toMatchObject([{ market: "in-statewide", sale_key: "sdf:C01-2026-0000001", parcel_id: LOT.A1_Parcel_Number, zip: "46000", arms_length: true, sqft: null, buyer_business: false, seller_business: false }]);
    for (const k of ["buyer", "seller"]) expect(rows[0]).not.toHaveProperty(k);
    expect(src.read({ forms: [form(1)], parcels: [lot(1, { A5_ZipCode: "" })], returned: 1, next: null }, "2026-12-29").rows).toHaveLength(1);
    expect(Object.keys(LIVE_MARKETS)).not.toContain("in-statewide");
    expect(ARC_SALES as readonly string[]).not.toContain("in-st-joseph");
    expect(ATLAS_LOADS.some((s) => s.id === "in-st-joseph")).toBe(true); // its leads still load
  });
});

describe("inflateBlocks", () => {
  it("hands over every byte once and in order, over many blocks, and stops when told to", () => {
    let seed = 3;
    const noise = Buffer.from(Array.from({ length: 60_000 }, () => (seed = (seed * 1103515245 + 12345) % 2147483648) >> 16 & 255));
    const raw = Buffer.concat([Buffer.from("ab".repeat(200_000)), noise, Buffer.alloc(500_000), noise.subarray(0, 30_000), Buffer.from("a long line that comes back. ".repeat(20_000))]);
    for (const level of [0, 1, 9]) {
      const z = new Uint8Array(deflateRawSync(raw, { level }));
      const got: Buffer[] = [];
      let at = 0;
      inflateBlocks(z, raw.length, (b, place) => { expect(place).toBe(at); at += b.length; got.push(Buffer.from(b)); return true; });
      expect(Buffer.compare(Buffer.concat(got), raw), String(level)).toBe(0);
      let blocks = 0;
      inflateBlocks(z, raw.length, () => ++blocks < 2);
      expect(blocks).toBe(2);
    }
  });
});
