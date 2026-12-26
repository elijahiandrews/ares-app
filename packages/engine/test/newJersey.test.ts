import { constants, deflateRawSync } from "node:zlib";
import { describe, expect, it, vi } from "vitest";
import { ARC_SALES, ATLAS_LOADS, advance } from "../src/atlasLoad";
import { atlasRefresh } from "../../../supabase/functions/markets/handler";
import { LIVE_MARKETS } from "../src/markets";
import { inflateRange } from "../src/sources/inflate";
import { NJ_LINE, NJ_PAGE, NJ_SR1A, njFiles, njHomeSales, njLines, njSalesPage } from "../src/sources/newJersey";

const today = new Date("2026-12-25T12:00:00Z");
const src = ATLAS_LOADS.find((s) => s.id === "nj-sr1a-sales")!;

/** A made-up SR1A line: fields by the layout's own start position. */
const line = (o: Record<number, string> = {}) => {
  const base: Record<number, string> = {
    1: "9901", 34: "U", 38: "000300000", 47: "000300000", 298: "1 TEST ST", 329: "01234", 334: "00056", 339: "260501", 345: "260520",
    351: "00085", 360: "00002", 625: "26", 627: "2", 653: "1950", 657: "0001500",
  };
  const c = Array<string>(NJ_LINE).fill(" ");
  for (const [k, v] of Object.entries({ ...base, ...o })) [...v].forEach((x, i) => { c[Number(k) - 1 + i] = x; });
  return c.join("");
};

/** One-file zip, as the state posts them. */
const zip = (lines: string[], files = 1) => {
  const raw = Buffer.from(lines.map((l) => `${l}\r\n`).join(""), "latin1");
  const data = deflateRawSync(raw);
  const name = Buffer.from("TEST.txt");
  const local = Buffer.alloc(30); local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(8, 8); local.writeUInt16LE(name.length, 26);
  const dir = Buffer.alloc(46); dir.writeUInt32LE(0x02014b50, 0); dir.writeUInt16LE(8, 10); dir.writeUInt32LE(data.length, 20); dir.writeUInt32LE(raw.length, 24); dir.writeUInt16LE(name.length, 28);
  const end = Buffer.alloc(22); end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files, 10); end.writeUInt32LE(30 + name.length + data.length, 16);
  return new Uint8Array(Buffer.concat([local, name, data, dir, name, end]));
};

describe("New Jersey SR1A home sales", () => {
  it("reads each field at the layout's position, with the parcel layer's id", () => {
    const [s] = njHomeSales([line({ 356: "01", 620: "C0101" })], "2024-12-01", today);
    expect(s).toMatchObject({ address: "1 TEST ST", zip: "", saleDate: "2026-05-01", price: 300000, sqft: 1500, armsLength: true, parcelId: "9901_85.01_2_C0101", buyer: "", seller: "", facts: { yearBuilt: 1950 } });
    expect(njHomeSales([line({ 365: "03" })], "2024-12-01", today)[0].parcelId).toBe("9901_85_2.03");
  });

  it("keeps non-usable sales but never as market prices, and leaves out nominal, old, future, undated and non-home ones", () => {
    const read = (o: Record<number, string>) => njHomeSales([line(o)], "2024-12-01", today);
    expect(read({ 34: "N", 35: "10" })[0].armsLength).toBe(false);
    expect(read({ 38: "000009999" })).toEqual([]);
    expect(read({ 38: "000010000" })).toHaveLength(1);
    expect(read({ 38: "012500000" })[0].price).toBe(12500000); // every price level goes in
    for (const d of ["241130", "261226", "261301", "260231", "000000", "      "]) expect(read({ 339: d }), d).toEqual([]);
    for (const c of ["1  ", "3A ", "4A ", "4C ", "15F"]) expect(read({ 627: c }), c).toEqual([]);
    expect(read({ 298: "         " })).toEqual([]);
    expect(read({ 351: "     " })).toEqual([]);
  });

  it("blanks sizes and years that can't be right", () => {
    const read = (o: Record<number, string>) => njHomeSales([line(o)], "2024-12-01", today)[0];
    expect([read({ 657: "0000012" }).sqft, read({ 657: "0150000" }).sqft, read({ 657: "0000000" }).sqft, read({ 657: "       " }).sqft]).toEqual([null, null, null, null]);
    expect([read({ 653: "0195" }).facts?.yearBuilt, read({ 653: "2091" }).facts?.yearBuilt, read({ 653: "    " }).facts?.yearBuilt]).toEqual([null, null, null]);
  });

  it("counts a deed over several lots once, never as one house's price", () => {
    const lots = njHomeSales([line({ 370: "00085", 379: "00003" })], "2024-12-01", today);
    expect(lots).toHaveLength(1);
    expect(lots[0]).toMatchObject({ armsLength: false, sqft: null });
    // the first slot can be blank with a later one used
    for (const slot of [0, 1, 2, 3, 4]) expect(njHomeSales([line({ [379 + slot * 50]: "00003" })], "2024-12-01", today)[0], String(slot)).toMatchObject({ armsLength: false, sqft: null });
    const written = njHomeSales([line(), line({ 360: "00003" })], "2024-12-01", today);
    expect(written).toHaveLength(1);
    expect(written[0]).toMatchObject({ parcelId: "9901_85_2", armsLength: false, sqft: null });
    // and it stays that way when its first parcel comes up again
    expect(njHomeSales([line(), line({ 360: "00003" }), line()], "2024-12-01", today)).toMatchObject([{ parcelId: "9901_85_2", armsLength: false, sqft: null }]);
    // the same line twice is a repeat; another deed, price or county is another sale
    expect(njHomeSales([line(), line()], "2024-12-01", today)).toMatchObject([{ armsLength: true, sqft: 1500 }]);
    expect(njHomeSales([line(), line({ 334: "00057", 360: "00003" }), line({ 1: "9801" })], "2024-12-01", today)).toHaveLength(3);
  });

  it("saves a parcel, date and price once, by its last line, wherever a page ends", () => {
    const u = line({ 329: "00001" });
    const n = line({ 329: "00002", 34: "N" });
    const code = (pages: string[][]) => {
      const m = new Map(pages.flatMap((p) => src.read({ lines: p, returned: p.length, next: null }, "2026-12-25").rows).map((r) => [r.sale_key, r.arms_length]));
      return [...m.values()];
    };
    expect([code([[u, n]]), code([[u], [n]])]).toEqual([[false], [false]]);
    expect([code([[n, u]]), code([[n], [u]])]).toEqual([[true], [true]]);
    expect(njHomeSales([line(), line({ 34: "N" })], "2024-12-01", today)).toMatchObject([{ armsLength: false }]); // same deed too
    expect(njHomeSales([u, line({ 329: "00002", 38: "000310000" })], "2024-12-01", today)).toHaveLength(2);
  });

  it("picks the files that cover 24 months, and says which may not be posted yet", () => {
    const names = (d: string) => njFiles(new Date(d)).map((f) => f.names.join(" or ") + (f.optional ? "?" : ""));
    expect(names("2026-12-25T00:00:00Z")).toEqual(["Sales2025", "Sales2026 or YTDSR1A2026", "YTDSR1A2027"]);
    expect(names("2027-03-01T00:00:00Z")).toEqual(["Sales2025", "Sales2026 or YTDSR1A2026", "YTDSR1A2027"]);
    expect(names("2027-08-01T00:00:00Z")).toEqual(["Sales2026", "Sales2027 or YTDSR1A2027", "YTDSR1A2028?"]);
  });

  it("unpacks only the lines asked for, and refuses a file in another shape", () => {
    const z = zip([line(), line({ 298: "2 TEST ST" }), line({ 298: "3 TEST ST" })]);
    const p = njLines(z, 1, 1);
    expect([p.total, p.lines.length, p.lines[0].slice(297, 306)]).toEqual([3, 1, "2 TEST ST"]);
    expect(njLines(z, 3, 10)).toEqual({ lines: [], total: 3 });
    expect(() => njLines(zip([line().slice(1)]), 0, 1)).toThrow("663-character");
    expect(() => njLines(zip([line()], 2), 0, 1)).toThrow("more than one file");
    expect(() => njLines(new Uint8Array(100), 0, 1)).toThrow("not a zip");
  });

  it("walks every page of every file once, and leaves a superseded file alone", async () => {
    const files: Record<string, Uint8Array> = {
      Sales2025: zip(Array.from({ length: NJ_PAGE + 1 }, (_, i) => line({ 298: `${i} OLD ST   `, 360: String(i + 1).padStart(5, "0"), 329: String(i + 1).padStart(5, "0") }))),
      Sales2026: zip([line({ 298: "8 TEST ST" })]), YTDSR1A2026: zip([line({ 298: "7 TEST ST" })]), YTDSR1A2027: zip([line({ 298: "9 TEST ST" })]),
    };
    const asked: string[] = [];
    const f = (async (u: string) => {
      const n = /([^/]+)\.zip$/.exec(u)![1];
      asked.push(n);
      return files[n] ? new Response(files[n] as BodyInit) : new Response("", { status: 404 });
    }) as unknown as typeof fetch;
    let p = undefined as ReturnType<typeof advance> | undefined;
    let saved = 0;
    for (let i = 0; i < 10 && !p?.finished; i++) {
      const got = src.read(await njSalesPage(p?.offset ?? 0, today, f), "2026-12-25");
      saved += got.rows.length;
      p = advance(p, src, got.returned, got.rows.length, got.exceeded, today, got.last);
    }
    expect(p?.finished).toBeTruthy();
    expect([saved, p?.pages]).toEqual([NJ_PAGE + 3, 4]);
    expect(asked).toEqual(["Sales2025", "Sales2025", "Sales2026", "YTDSR1A2027"]);
    // the final file not posted: the year-to-date one stands in
    const { Sales2026: _, ...early } = files;
    const g = (async (u: string) => { const n = /([^/]+)\.zip$/.exec(u)![1] as keyof typeof early; return early[n] ? new Response(early[n] as BodyInit) : new Response("", { status: 404 }); }) as unknown as typeof fetch;
    expect((await njSalesPage(10_000_000, today, g)).lines[0]).toContain("7 TEST ST");
    // a stretch that may not be posted yet is passed over
    expect(await njSalesPage(20_000_000, new Date("2027-08-01T00:00:00Z"), g)).toEqual({ lines: [], returned: 0, next: null });
    const gone = (async () => new Response("", { status: 404 })) as unknown as typeof fetch;
    await expect(njSalesPage(0, today, gone)).rejects.toThrow("HTTP 404 for Sales2025");
  });

  it("saves to the parcel layer's market without a ZIP or place, so rows that have them keep them", () => {
    expect(src).toMatchObject({ table: "market_sales", state: "NJ", restDays: 30, onePagePerRun: true });
    const { rows } = src.read({ lines: [line()], returned: 1, next: null }, "2026-12-25");
    expect(rows[0]).toMatchObject({ market: "nj-statewide", sale_key: "9901_85_2|2026-05-01|300000", parcel_id: "9901_85_2", arms_length: true, sqft: 1500, buyer_business: false, seller_business: false });
    for (const k of ["zip", "lat", "lng", "buyer", "seller"]) expect(rows[0]).not.toHaveProperty(k);
    // the parcel layer's thinner copy of the same sales is no longer read over these
    expect(ARC_SALES).not.toContain("nj-statewide");
    expect(ATLAS_LOADS.some((s) => s.id === "nj-statewide-sales")).toBe(false);
    expect(ATLAS_LOADS.some((s) => s.id === "nj-statewide")).toBe(true);
    expect(Object.keys(LIVE_MARKETS)).not.toContain("nj-statewide");
  });
});

describe("inflateRange", () => {
  // runs, repeats from far back, and noise that doesn't pack: over three windows long
  let seed = 7;
  const noise = Buffer.from(Array.from({ length: 40_000 }, () => (seed = (seed * 1103515245 + 12345) % 2147483648) >> 16 & 255));
  const raw = Buffer.concat([Buffer.from("abc".repeat(9000)), noise, Buffer.alloc(30_000), noise.subarray(0, 20_000)]);

  it("gives the same bytes as zlib for every kind of block, whole or in part", () => {
    for (const o of [{}, { level: 0 }, { level: 1 }, { level: 9 }, { strategy: constants.Z_FIXED }, { strategy: constants.Z_HUFFMAN_ONLY }]) {
      const z = new Uint8Array(deflateRawSync(raw, o));
      for (const [a, b] of [[0, raw.length], [0, 1], [32_767, 32_769], [50_000, 100_000], [raw.length - 1, raw.length]])
        expect(Buffer.compare(Buffer.from(inflateRange(z, a, b)), raw.subarray(a, b)), `${JSON.stringify(o)} ${a}`).toBe(0);
    }
  });

  it("throws on data that ends early or has a broken structure", () => {
    const z = new Uint8Array(deflateRawSync(raw));
    expect(() => inflateRange(z.subarray(0, 1000), 0, raw.length)).toThrow("packed data");
    expect(() => inflateRange(z, 0, raw.length + 1)).toThrow("ended early");
    expect(() => inflateRange(new Uint8Array([7]), 0, 1)).toThrow("bad block");
    expect(() => inflateRange(new Uint8Array(0), 0, 1)).toThrow("packed data");
  });
});

describe("the loader and a heavy source", () => {
  /** Runs `atlas_refresh` once: every source but the ones in `due` is resting. */
  const run = async (due: string[]) => {
    const at = new Date();
    const done = { offset: 0, rows: 0, pages: 1, errors: 0, started: at.toISOString(), finished: at.toISOString() };
    let state: Record<string, any> = Object.fromEntries(ATLAS_LOADS.filter((s) => !due.includes(s.id)).map((s) => [s.id, done]));
    const file = zip(Array.from({ length: NJ_PAGE + 1 }, (_, i) => line({ 360: String(i + 1).padStart(5, "0") })));
    vi.stubGlobal("fetch", async (u: string, o?: { method?: string; body?: string }) => {
      if (u.startsWith(NJ_SR1A)) return new Response(file as BodyInit);
      if (!u.startsWith("/rest/v1")) return Response.json([]); // another source's page: empty, so its pass is over
      if (!o?.method) return Response.json([{ value: JSON.stringify(state) }]);
      if (u.includes("/app_config")) state = JSON.parse(JSON.parse(o.body!)[0].value);
      return new Response("", { status: 201 });
    });
    try { return { worked: Object.keys((await atlasRefresh()).worked), nj: state["nj-sr1a-sales"] }; } finally { vi.unstubAllGlobals(); }
  };

  it("reads one page in a run", async () => {
    const r = await run(["nj-sr1a-sales"]);
    expect(r.worked).toEqual(["nj-sr1a-sales"]);
    expect(r.nj).toMatchObject({ pages: 1, offset: NJ_PAGE });
    expect(r.nj.finished).toBeUndefined();
  });

  it("waits when the run worked on another source", async () => {
    const r = await run(["il-mydec-boone", "nj-sr1a-sales"]);
    expect(r.worked).toEqual(["il-mydec-boone"]);
    expect(r.nj).toBeUndefined();
  });
});
