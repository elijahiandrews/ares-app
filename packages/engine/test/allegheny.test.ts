import { describe, expect, it } from "vitest";
import { ATLAS_LOADS, advance } from "../src/atlasLoad";
import { LIVE_MARKETS } from "../src/markets";
import { ALLEGHENY_FULL, ALLEGHENY_PAGE, ALLEGHENY_SQL, alleghenyHomeSales, alleghenyPageUrl, alleghenyRows, alleghenyWhole, type AlleghenyRow } from "../src/sources/allegheny";

const today = new Date("2026-12-28T12:00:00Z");
const src = ATLAS_LOADS.find((s) => s.id === "pa-allegheny-sales")!;

/** A made-up row, typed as the API sends it. */
const row = (o: AlleghenyRow = {}): AlleghenyRow => ({
  PARID: "0000A00001000000", FULL_ADDRESS: "1  TEST ST,  PITTSBURGH, PA 15200", PROPERTYZIP: 15200, SALEDATE: "2026-05-01", PRICE: 250000,
  DEEDBOOK: "100", DEEDPAGE: "1", SALECODE: "0", INSTRTYP: "DE", USEDESC: "SINGLE FAMILY", FINISHEDLIVINGAREA: 1500, YEARBLT: 1950, LOTAREA: 4000,
  BEDROOMS: 3, FULLBATHS: 1, HALFBATHS: 1, STORIES: 2, STYLEDESC: "COLONIAL", again: false, ...o,
});
const read = (...rows: AlleghenyRow[]) => alleghenyHomeSales(rows, "2024-12-01", today);
const answer = (records: AlleghenyRow[]) => ({ success: true, result: { records: records.map((r) => ({ in_file: ALLEGHENY_FULL, ...r })) } });

describe("Allegheny County, PA home sales", () => {
  it("reads a house", () => {
    expect(read(row())).toEqual([{
      deedKey: "deed:100-1|2026-05-01|250000", address: "1 TEST ST", zip: "15200", saleDate: "2026-05-01", price: 250000, sqft: 1500, buyer: "", seller: "",
      condition: "unknown", armsLength: true, parcelId: "0000A00001000000",
      facts: { yearBuilt: 1950, lotSqft: 4000, beds: 3, baths: 1.5, stories: 2, style: "COLONIAL" },
    }]);
    expect(read(row({ FULL_ADDRESS: "1 TEST ST, UNIT 5, PITTSBURGH, PA 15200" }))[0].address).toBe("1 TEST ST, UNIT 5");
  });

  it("keeps homes at every price from $10,000, and leaves out nominal, old, future, undated and other property", () => {
    for (const u of ["TOWNHOUSE", "ROWHOUSE", "CONDOMINIUM", "TWO FAMILY", "THREE FAMILY", "FOUR FAMILY", "MOBILE HOME", "MOBILE HOME (IN PARK)"]) expect(read(row({ USEDESC: u })), u).toHaveLength(1);
    for (const u of ["VACANT LAND", "BUILDERS LOT", "RES AUX BUILDING (NO HOUSE)", "CONDO GARAGE UNITS", "RETL/APT'S OVER", "APART: 5-19 UNITS", null]) expect(read(row({ USEDESC: u })), String(u)).toEqual([]);
    expect(read(row({ PRICE: 10000 }))).toHaveLength(1);
    expect(read(row({ PRICE: 5000000 }))[0].price).toBe(5000000);
    for (const p of [0, 1, 9999, null]) expect(read(row({ PRICE: p })), String(p)).toEqual([]);
    for (const d of ["2024-11-30", "2026-12-29", "", null]) expect(read(row({ SALEDATE: d })), String(d)).toEqual([]);
  });

  it("calls only the county's valid-sale code a market price", () => {
    for (const c of ["1", "3", "9", "14", "35", "99", "AA", "GV", "H", "PV", null]) expect(read(row({ SALECODE: c })), String(c)).toMatchObject([{ armsLength: false, sqft: 1500 }]);
  });

  it("blanks a ZIP, size or year that isn't there or can't be right", () => {
    for (const z of [0, null, 152]) expect(read(row({ PROPERTYZIP: z }))[0].zip, String(z)).toBe("");
    for (const s of [0, 12, 43504, null]) expect(read(row({ FINISHEDLIVINGAREA: s }))[0].sqft, String(s)).toBeNull();
    expect(read(row({ YEARBLT: null }))[0]).toMatchObject({ armsLength: true, facts: { yearBuilt: null } });
  });

  it("doesn't take a house built after the sale for what was sold", () => {
    expect(read(row({ YEARBLT: 2027 }))).toMatchObject([{ sqft: null, armsLength: false }]);
    expect(read(row({ YEARBLT: 2026 }))).toMatchObject([{ sqft: 1500, armsLength: true }]);
  });

  it("counts one deed over several parcels once, never as a market price", () => {
    const lot = row({ PARID: "0000A00002000000", USEDESC: "VACANT LAND" });
    expect(read(lot, row())).toMatchObject([{ parcelId: "0000A00001000000", armsLength: false, sqft: null, deedKey: "deed:100-1|2026-05-01|250000" }]);
    expect(read(row(), row({ PARID: "0000A00003000000" }))).toHaveLength(1);
    expect(read(row(), row({ PARID: "0000A00002000000", PRICE: 1 }))).toMatchObject([{ price: 250000, armsLength: false }]);
    expect(read(row(), row({ PARID: "0000A00002000000", SALEDATE: "2026-05-20" }))).toMatchObject([{ armsLength: false }]); // day mistyped on one
    expect(read(row({ PRICE: 25000 }), row({ PARID: "0000A00002000000" }))).toMatchObject([{ price: 250000, armsLength: false }]); // price mistyped on one
    expect(read(lot)).toEqual([]);
  });

  it("keeps two sales apart when they share only a deed number, or have none", () => {
    const two = read(row(), row({ PARID: "0000A00003000000", PRICE: 90000, SALEDATE: "2026-06-01" }));
    expect(two.map((s) => [s.deedKey, s.armsLength])).toEqual([["deed:100-1|2026-05-01|250000", true], ["deed:100-1|2026-06-01|90000", true]]);
    for (const none of [{ DEEDBOOK: null }, { DEEDPAGE: " " }, { DEEDBOOK: "0", DEEDPAGE: "0" }, { DEEDBOOK: "00000", DEEDPAGE: "000" }]) {
      expect(read(row(none), row({ ...none, PARID: "0000A00003000000" })).map((s) => s.deedKey)).toEqual(["0000A00001000000|2026-05-01|250000", "0000A00003000000|2026-05-01|250000"]);
    }
  });

  it("gives a sale the same key on a later pass, when older rows of its deed number have left the 24 months", () => {
    const later = (rows: AlleghenyRow[]) => alleghenyHomeSales(rows, "2025-03-01", today);
    const other = [row({ SALEDATE: "2025-02-21", PRICE: 130000 }), row({ SALEDATE: "2025-03-14", PRICE: 414500, PARID: "0000A00003000000" })];
    expect(later([other[1]])[0].deedKey).toBe(read(...other)[1].deedKey);
    const oneDeed = [row({ SALEDATE: "2025-02-21" }), row({ SALEDATE: "2025-03-14", PARID: "0000A00003000000" })];
    expect(read(...oneDeed)).toHaveLength(1);
    expect(later([oneDeed[1]])[0].deedKey).toBe(read(...oneDeed)[0].deedKey);
  });

  it("counts a corrected or repeated deed once", () => {
    expect(read(row(), row({ DEEDPAGE: "2", SALECODE: "99", again: true }))).toMatchObject([{ deedKey: "deed:100-1|2026-05-01|250000", armsLength: true }]);
    for (const t of ["CO", "CF", "ML"]) expect(read(row({ INSTRTYP: t })), t).toEqual([]);
    // coded 99 but at its own price on its own day: a second sale in a short time, kept but not a market price
    expect(read(row(), row({ DEEDPAGE: "2", SALECODE: "99", PRICE: 300000, SALEDATE: "2026-09-01" })).map((s) => s.armsLength)).toEqual([true, false]);
    // a deed that repeats one parcel but adds another home still counts, under the other home
    expect(read(row({ again: true }), row({ PARID: "0000A00003000000" }))).toMatchObject([{ parcelId: "0000A00003000000", armsLength: false }]);
  });

  it("asks for every transfer in deed order, with the repeat check", () => {
    const u = alleghenyPageUrl("2024-12-01", 9999);
    expect(src.pageUrl(9999, "2024-12-01")).toBe(u);
    expect(u.startsWith(`${ALLEGHENY_SQL}?`)).toBe(true);
    const sql = new URL(u).searchParams.get("sql")!;
    expect(sql).toContain(`WHERE s."SALEDATE" >= '2024-12-01' ORDER BY s."DEEDBOOK", s."DEEDPAGE"`);
    expect(sql).toContain(`LIMIT ${ALLEGHENY_PAGE} OFFSET 9999`);
    expect(sql).toContain(`o."SALEDATE" = s."SALEDATE" OR (o."PRICE" = s."PRICE" AND o."SALEDATE" BETWEEN s."SALEDATE" - 365 AND s."SALEDATE" + 365)`);
    expect(sql).not.toMatch(/CHANGENOTICE|OWNER/); // no mailing address or owner columns
  });

  it("leaves a deed cut by the end of a full page for the next page", () => {
    const full = Array.from({ length: ALLEGHENY_PAGE }, (_, i) => row({ DEEDPAGE: String(Math.min(i, ALLEGHENY_PAGE - 3)), PARID: `P${i}` }));
    expect(alleghenyWhole(full)).toHaveLength(ALLEGHENY_PAGE - 3);
    expect(alleghenyWhole(full.slice(1))).toHaveLength(ALLEGHENY_PAGE - 1);
    expect(alleghenyWhole(full.map(() => row()))).toHaveLength(ALLEGHENY_PAGE); // never stuck on one page
    const out = src.read(answer(full), "2026-12-28");
    expect(out).toMatchObject({ returned: ALLEGHENY_PAGE - 3, exceeded: true });
    expect(advance(undefined, src, out.returned, out.rows.length, out.exceeded).offset).toBe(ALLEGHENY_PAGE - 3);
    expect(src.next(5000, 12, false)).toBeNull();
  });

  it("treats an answer with no rows as a failure, not the end of the file", () => {
    for (const p of [answer([]), {}, null]) expect(() => alleghenyRows(p)).toThrow("no rows");
    // partly written: rows, but far fewer in the whole file than it holds
    for (const n of [294_896, ALLEGHENY_FULL - 1, null, undefined]) expect(() => alleghenyRows(answer([{ PARID: "x", in_file: n }])), String(n)).toThrow("being written again");
    expect(alleghenyRows(answer([{ PARID: "x", in_file: String(ALLEGHENY_FULL) }]))).toHaveLength(1);
    expect(() => src.read(answer([]), "2026-12-28")).toThrow("no rows");
  });

  it("saves rows under the deed, one page a run, and drops a ZIP from another state", () => {
    const r = src.read(answer([row(), row({ DEEDPAGE: "2", PROPERTYZIP: 44000 })]), "2026-12-28").rows;
    expect(r).toHaveLength(1);
    expect(r[0]).toMatchObject({ market: "pa-allegheny", sale_key: "deed:100-1|2026-05-01|250000", parcel_id: "0000A00001000000", zip: "15200", price: 250000, arms_length: true, buyer_business: false, seller_business: false });
    expect([src.table, src.onePagePerRun]).toEqual(["market_sales", true]);
  });

  it("isn't a live market", () => {
    expect(JSON.stringify(LIVE_MARKETS)).not.toContain("allegheny");
  });
});
