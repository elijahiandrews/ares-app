import { describe, expect, it } from "vitest";
import { zipFitsState } from "../src/coverage";
import { LIVE_MARKETS } from "../src/markets";
import { ARC_SALES, ATLAS_LOADS, MYDEC_COUNTIES, advance, dueSources, failed, sinceFor } from "../src/atlasLoad";

const src = (id: string) => ATLAS_LOADS.find((s) => s.id === id)!;
const at = new Date("2026-12-20T12:00:00Z");

describe("Atlas loaders", () => {
  it("registers every mapped county once, Boone first among MyDec counties", () => {
    const ids = ATLAS_LOADS.map((s) => s.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toEqual(expect.arrayContaining(["mi-ottawa", "il-lake", "il-winnebago", "oh-franklin", "oh-stark", "il-mydec-boone", "il-mydec-st-clair"]));
    expect(ids.filter((i) => i.startsWith("il-mydec-"))).toHaveLength(MYDEC_COUNTIES.length + 1); // and one pass for every other county
    expect(ids.indexOf("il-mydec-boone")).toBeLessThan(ids.indexOf("il-mydec-lake"));
    // deeds and distress records are read again weekly, parcels and sales monthly; a distress file that no longer changes may rest longer, never less
    expect(ATLAS_LOADS.every((s) => (s.table === "market_distress" ? s.restDays === 7 || s.id === "cook-annual-tax-sale" : s.table === "market_deals" ? s.restDays === 7 : s.restDays === 30))).toBe(true);
    expect(ATLAS_LOADS.find((s) => s.id === "cook-annual-tax-sale")?.restDays).toBe(180);
  });

  it("pages Kansas City by position: its server can't filter on the row id", () => {
    const kc = src("mo-jackson");
    const u = new URL(kc.pageUrl(4000, "2025-01-01"));
    expect(u.searchParams.get("where")).toBe("landuse_cd='1110'");
    expect(u.searchParams.get("resultOffset")).toBe("4000");
    expect(u.searchParams.get("orderByFields")).toBe("parcel_number");
    expect(kc.next(4000, 2000, true, 0)).toBe(6000);
    expect(kc.next(6000, 0, false, 0)).toBeNull();
    const out = kc.read({ features: [{ attributes: { parcel_number: "1", situs_address: "1 TEST ST", situs_zip: "64014", owner_info: "TEST OWNER", address_compl: "9 PALM AVE TAMPA, FL 33601", tot_sqf_l_area: 1800, landuse_cd_descr: "SF RESIDENCE" } }] }, "2026-12-22");
    expect(out.rows[0]).toMatchObject({ market: "mo-jackson", parcel_id: "1" });
    expect(new URL(src("oh-cleveland").pageUrl(7, "2025-01-01")).searchParams.has("resultOffset")).toBe(false);
  });
  it("never saves a home whose ZIP belongs to another state, but keeps real state-line towns and unknown ZIPs", () => {
    expect(zipFitsState("44108", "OH")).toBe(true);
    expect(zipFitsState("33601", "OH")).toBe(false);
    expect(zipFitsState("00000", "PA")).toBe(false);
    expect(zipFitsState("83414", "WY")).toBe(true);
    expect(zipFitsState("83414", "NC")).toBe(false);
    expect(zipFitsState("06390", "NY")).toBe(true);
    expect(zipFitsState("20147", "VA")).toBe(true);
    expect(zipFitsState(null, "MI")).toBe(true);
    const f = (zip: number, id: string) => ({ attributes: { OBJECTID: 7, parcelpin: id, par_addr_all: `1 TEST ST, CLEVELAND, OH, ${zip}`, par_zip: zip, parcel_owner: "TEST OWNER", mail_addr_street: "9 PALM AVE", mail_city: "TAMPA", mail_state: "FL", mail_zip: "33601" } });
    const out = src("oh-cleveland").read({ features: [f(44108, "1"), f(33601, "2")] }, "2026-12-22");
    expect(out.rows.map((r) => r.parcel_id)).toEqual(["1"]);
    expect(out.returned).toBe(2);
  });
  it("reads a layer's recorded sales whoever owns the house, and leaves out old, unpriced and out-of-state ones", () => {
    for (const id of ARC_SALES) expect(src(`${id}-sales`), id).toMatchObject({ table: "market_sales", restDays: 30 });
    const f = (n: number, o: Record<string, unknown> = {}) => ({ attributes: { OBJECTID: n, ACCTID: String(n), ADDRESS: `${n} TEST ST`, ZIPCODE: "21201", OWNADD1: `${n} TEST ST`, OWNCITY: "BALTIMORE", OWNSTATE: "MD", OWNERZIP: "21201", SQFTSTRC: 1200, YEARBLT: 1950, TRADATE: "20260501", CONSIDR1: 200000 + n, DESCLU: "Residential", ...o } });
    const md = src("md-statewide-sales");
    const out = md.read({ features: [f(1), f(2, { TRADATE: "20190501" }), f(3, { CONSIDR1: 0 }), f(4, { ZIPCODE: "33601" }), f(5, { CONSIDR1: 90000 }), f(6, { CONSIDR1: 90000 }), f(7, { TRADATE: "20270501" }), f(8, { CONSIDR1: 100 })] }, "2026-12-23");
    expect(out).toMatchObject({ returned: 8, last: 8 });
    expect(out.rows.map((r) => [r.parcel_id, r.arms_length])).toEqual([["1", true], ["5", false], ["6", false]]);
    expect(out.rows[0]).toMatchObject({ market: "md-statewide", sale_key: "1|2026-05-01|200001", price: 200001, sqft: 1200, zip: "21201", buyer_business: false });
    expect(JSON.stringify(out.rows[0])).not.toMatch(/owner|buyer":/i);
    expect(md.next(0, 8, false, 8)).toBe(8);
    expect(md.next(8, 0, false, 0)).toBeNull();
    // the sales pass asks for each house's point and saves it; the leads pass doesn't
    expect(new URL(md.pageUrl(0, "2024-12-01")).searchParams.get("returnGeometry")).toBe("true");
    expect(new URL(src("md-statewide").pageUrl(0, "2024-12-01")).searchParams.get("returnGeometry")).toBe("false");
    const placed = md.read({ features: [{ ...f(1), geometry: { x: -76.61, y: 39.29 } }, { ...f(2), geometry: { x: 0, y: 0 } }] }, "2026-12-23");
    expect(placed.rows.map((r) => [r.lat, r.lng])).toEqual([[39.29, -76.61], [null, null]]);
    // Connecticut carries the sale before the last one: two rows for a house that resold
    const ct = src("ct-statewide-sales");
    expect(new URL(ct.pageUrl(0, "2024-12-01")).searchParams.get("returnCentroid")).toBe("true");
    const c = ct.read({ features: [{ attributes: { OBJECTID: 1, CAMA_Link: "T-1", Location: "1 TEST ST", ZIP_CODE: "06101", Owner: "TEST OWNER", Mailing_Address: "1 TEST ST", Mailing_City: "HARTFORD", Mailing_State: "CT", Living_Area: 1100, AYB: 1930, Sale_Date: "2026-06-15", Sale_Price: 310000, Prior_Sale_Date: "2025-08-01", Prior_Sale_Price: "120000", State_Use_Description: "Single Family" }, centroid: { x: -72.68, y: 41.76 } }] }, "2026-12-23");
    expect(c.rows.map((r) => [r.sale_key, r.lat, r.lng])).toEqual([["T-1|2026-06-15|310000", 41.76, -72.68], ["T-1|2025-08-01|120000", 41.76, -72.68]]);
  });
  it("reads Florida home sales: qualified codes only as arm's length, bundled deeds once, land and $2M+ left out", () => {
    const fl = src("fl-statewide-sales");
    const u = new URL(fl.pageUrl(50, "2024-12-01"));
    expect(u.searchParams.get("where")).toContain("SALE_YR1>=2024");
    expect(u.searchParams.get("where")).toContain("OBJECTID > 50");
    expect(u.searchParams.get("outFields")).not.toMatch(/OWN_/);
    expect([u.searchParams.get("returnCentroid"), u.searchParams.get("outSR")]).toEqual(["true", "4326"]);
    const here = fl.read({ features: [{ attributes: { OBJECTID: 1, CO_NO: 58, STATE_PAR_: "P1", DOR_UC: "001", PHY_ADDR1: "1 TEST ST", PHY_ZIPCD: 32801, TOT_LVG_AR: 1500, QUAL_CD1: "01", VI_CD1: "I", SALE_PRC1: 300000, SALE_YR1: 2025, SALE_MO1: "06" }, centroid: { x: -81.38, y: 28.54 } }] }, "2026-12-23");
    expect(here.rows.map((r) => [r.lat, r.lng])).toEqual([[28.54, -81.38]]);
    const f = (n: number, o: Record<string, unknown> = {}) => ({ attributes: { OBJECTID: n, CO_NO: 58, STATE_PAR_: `P${n}`, DOR_UC: "001", PHY_ADDR1: `${n} TEST ST`, PHY_ZIPCD: 32801, ACT_YR_BLT: 1990, TOT_LVG_AR: 1500, M_PAR_SAL1: null, QUAL_CD1: "01", VI_CD1: "I", SALE_PRC1: 300000 + n, SALE_YR1: 2025, SALE_MO1: "06", OR_BOOK1: "", OR_PAGE1: "", CLERK_NO1: `R${n}`, S_CHNG_CD1: null, SALE_PRC2: 0, SALE_YR2: 0, SALE_MO2: "", ...o } });
    const page = (features: unknown[]) => fl.read({ features }, "2026-12-23");
    const out = page([
      f(1, { SALE_PRC2: 150000, SALE_YR2: 2024, SALE_MO2: "12", QUAL_CD2: "1", VI_CD2: "I", TOT_LVG_AR: 1500 }), // resold: both sales
      f(2, { QUAL_CD1: "30" }), f(3, { QUAL_CD1: "" }), // family transfer, no code
      f(4, { VI_CD1: "V" }), f(5, { SALE_PRC1: 2000000 }), f(6, { SALE_PRC1: 9900 }), f(7, { SALE_YR1: 2024, SALE_MO1: "11" }), // land, held elsewhere, nominal, too old
      f(8, { SALE_MO1: "13" }), f(9, { SALE_YR1: 2027 }), f(10, { DOR_UC: "000" }), f(11, { PHY_ZIPCD: 30301 }), // bad month, future, vacant lot, Georgia ZIP
      f(12, { PHY_ZIPCD: null }), f(13, { S_CHNG_CD1: 3 }), f(14, { S_CHNG_CD1: 7 }), f(15, { DOR_UC: "004" }),
    ]);
    expect(out).toMatchObject({ returned: 15, last: 15 });
    expect(out.rows.map((r) => [r.sale_key, r.arms_length, r.sqft, r.zip])).toEqual([
      ["P1|2025-06-01|300001", true, 1500, "32801"], ["P1|2024-12-01|150000", true, 1500, "32801"],
      ["P2|2025-06-01|300002", false, 1500, "32801"], ["P3|2025-06-01|300003", false, 1500, "32801"],
      ["P12|2025-06-01|300012", true, 1500, ""], ["P13|2025-06-01|300013", true, null, "32801"], ["P14|2025-06-01|300014", true, 1500, "32801"],
      ["P15|2025-06-01|300015", true, 1500, "32801"],
    ]);
    expect(out.rows.at(-1)).toMatchObject({ market: "fl-statewide", facts: { yearBuilt: 1990, style: "CONDOMINIUM" }, buyer_business: false });
    // one deed over several parcels: one row on a page, and the same key on the next page
    const deed = { SALE_PRC1: 900000, CLERK_NO1: "", OR_BOOK1: "12", OR_PAGE1: "34" };
    const a = page([f(20, { ...deed, M_PAR_SAL1: "D" }), f(21, { ...deed, QUAL_CD1: "05" })]);
    const b = page([f(30, { ...deed, M_PAR_SAL1: "D" })]);
    expect(a.rows).toHaveLength(1);
    expect(a.rows[0]).toMatchObject({ sale_key: "deed:58:12-34|2025-06-01|900000", arms_length: false, sqft: null });
    expect(b.rows[0].sale_key).toBe(a.rows[0].sale_key);
    expect(fl.next(0, 15, false, 15)).toBe(15);
    expect(fl.next(15, 0, false, 0)).toBeNull();
    expect(LIVE_MARKETS).not.toContain("fl-statewide");
  });
  it("maps a county's settings to market_parcels rows, leads only", () => {
    const f = (o: Record<string, unknown>) => ({ attributes: { OBJECTID: 7, parcelpin: "1", par_addr_all: "1 TEST ST, CLEVELAND, OH, 44108", par_zip: 44108, parcel_owner: "TEST OWNER", mail_addr_street: "9 PALM AVE", mail_city: "TAMPA", mail_state: "FL", mail_zip: "33601", ...o } });
    const out = src("oh-cleveland").read({ features: [f({}), f({ OBJECTID: 9, parcelpin: "2", mail_addr_street: "1 TEST ST", mail_city: "CLEVELAND", mail_state: "OH", mail_zip: "44108" })], exceededTransferLimit: false }, "2026-12-20");
    expect(out).toMatchObject({ returned: 2, last: 9 });
    expect(out.rows).toHaveLength(1);
    expect(out.rows[0]).toMatchObject({ market: "oh-cleveland", parcel_id: "1", owner: "TEST OWNER", zip: "44108", use_kind: "RESIDENTIAL", source_as_of: "2026-12-20" });
  });

  it("maps MyDec homes to market_deals keyed by document number, Line 10 sales flagged", () => {
    const row = (o: Record<string, unknown>) => ({ declaration_id: "d1", status: "Deed Recorded", document_number: "R1", date_recorded: "2026-05-01T00:00:00.000", line_1_county: "Boone", line_1_street: "1 TEST RD", line_1_city: "BELVIDERE", line_1_zip_code: "610080000", line_1_primary_pin: "05-01-100-001", line_2_total_parcels: "1", line_8_current_use: "B", line_11_full_consideration: "250000", line_13_net_consideration: "250000", step_4_buyer_name: "TEST BUYER LLC", step_4_seller_name: "TEST SELLER", ...o });
    const out = src("il-mydec-boone").read([row({}), row({ document_number: "R2", line_10g_short_sale: true }), row({ document_number: "R3", line_8_current_use: "F" })], "2026-12-20");
    expect(out.returned).toBe(3);
    expect(out.rows.map((r) => r.deal_key)).toEqual(["R1", "R2"]);
    expect(out.rows[0]).toMatchObject({ market: "il-mydec-boone", price: 250000, zip: "61008", buyer: "TEST BUYER LLC" });
    expect((out.rows[0].data as { armsLength: boolean }).armsLength).toBe(true);
    expect((out.rows[1].data as { armsLength: boolean }).armsLength).toBe(false);
  });

  it("loads every other Illinois county in one pass and never a sale another source holds", () => {
    const s = src("il-mydec-other");
    const q = decodeURIComponent(new URL(s.pageUrl(3000, "2024-12-01")).searchParams.toString().replace(/\+/g, " "));
    for (const c of ["COOK", ...MYDEC_COUNTIES.map((x) => x.toUpperCase())]) expect(q).toContain(`'${c}'`);
    expect(q).toContain("upper(line_1_county) not in ('COOK', 'BOONE',");
    expect(q).toContain("date_recorded >= '2024-12-01T00:00:00' AND status = 'Deed Recorded'");
    expect(q).toContain("$order=:id");
    expect(q).toContain("$offset=3000");
    const row = (o: Record<string, unknown>) => ({ declaration_id: "1", status: "Deed Recorded", document_number: "R1", date_recorded: "2026-05-01T00:00:00.000", line_1_county: "Testone", line_1_street: "1 TEST RD", line_1_zip_code: "612010000", line_1_primary_pin: "05-01-100-001", line_2_total_parcels: "1", line_8_current_use: "B", line_11_full_consideration: "250000", line_13_net_consideration: "150000", step_4_buyer_name: "TEST BUYER LLC", step_4_seller_name: "TEST SELLER", ...o });
    const out = s.read([
      row({}),
      row({ declaration_id: "2", line_13_net_consideration: "149000" }), // corrected declaration: same county, same number
      row({ line_1_county: "Test Two" }), // another recorder's R1 is another sale
      row({ line_1_county: "Cook" }), row({ line_1_county: "COOK " }), row({ line_1_county: "st clair" }), row({ line_1_county: "DuPage" }), row({ line_1_county: null }),
      row({ line_1_county: "Cook County" }), row({ line_1_county: "DU PAGE" }), row({ line_1_county: "Saint Clair" }), row({ line_1_county: "Mc Henry" }),
      row({ document_number: "R2", line_2_total_parcels: "4" }),
      row({ document_number: "R3", line_13_net_consideration: "500" }),
      row({ document_number: "R4", line_10a: true }),
      row({ document_number: "R5", line_8_current_use: "F" }),
      row({ document_number: "R6", line_1_zip_code: "000000000" }),
      row({ document_number: "R7", line_1_zip_code: "" }),
      row({ document_number: "R8", date_recorded: "not a date", line_4_instrument_date: "2026-05-01" }),
      row({ document_number: "" }),
    ], "2026-12-24");
    expect(out.returned).toBe(20);
    expect(out.rows.map((r) => [r.deal_key, r.price, r.zip, (r.data as { armsLength: boolean }).armsLength])).toEqual([
      ["testone|R1", 149000, "61201", true],
      ["testone|R2", 150000, "61201", false],
      ["testone|R3", 500, "61201", false],
      ["testone|R4", 150000, "61201", false],
      ["testone|R6", 150000, null, true],
      ["testone|R7", 150000, null, true],
      ["testtwo|R1", 150000, "61201", true],
    ]);
    expect(out.rows.every((r) => r.market === "il-mydec-other" && (r.data as { parcelId?: string }).parcelId === undefined)).toBe(true);
    expect(s.next(0, 1000)).toBe(1000);
    expect(s.next(1000, 999)).toBeNull();
    expect(s.read({ error: "x" }, "2026-12-24").rows).toEqual([]);
    expect(LIVE_MARKETS).not.toContain("il-mydec-other");
  });

  it("pages by rows returned and finishes on a short page", () => {
    const s = src("mi-ottawa");
    let p = advance(undefined, s, 2000, 1800, true, at);
    expect(p).toMatchObject({ offset: 2000, rows: 1800, pages: 1 });
    p = advance(p, s, 312, 300, false, at);
    expect(p.finished).toBe(at.toISOString());
    expect(p.rows).toBe(2100);
    const m = src("il-mydec-boone");
    expect(advance(undefined, m, 1000, 900, undefined, at).offset).toBe(1000);
    expect(advance(undefined, m, 999, 900, undefined, at).finished).toBeTruthy();
  });

  it("rests after a full pass and backs off a failing source without blocking the rest", () => {
    const s = src("mi-ottawa");
    const done = { offset: 0, rows: 5, pages: 1, started: at.toISOString(), finished: "2026-12-10T00:00:00Z" };
    expect(dueSources({ "mi-ottawa": done }, at).map((x) => x.id)).not.toContain("mi-ottawa");
    expect(dueSources({ "mi-ottawa": { ...done, finished: "2026-11-01T00:00:00Z" } }, at).map((x) => x.id)).toContain("mi-ottawa");
    let f = failed(undefined, new Error("HTTP 500"), at);
    f = failed(f, "timeout", at); f = failed(f, "timeout", at);
    expect(f.errors).toBe(3);
    expect(dueSources({ "mi-ottawa": f }, at).map((x) => x.id)).not.toContain("mi-ottawa");
    expect(dueSources({ "mi-ottawa": f }, new Date(at.getTime() + 7 * 3600e3)).map((x) => x.id)).toContain("mi-ottawa");
    expect(dueSources({ "mi-ottawa": f }, at)).toHaveLength(ATLAS_LOADS.length - 1);
    const back = advance(f, s, 2000, 2000, true, at);
    expect(back.error).toBeUndefined();
    expect(back.errors).toBe(0);
  });

  it("reads 24 months from the first of the month", () => {
    expect(sinceFor(24, at)).toBe("2024-12-01");
  });
});
