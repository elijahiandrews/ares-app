import { describe, expect, it } from "vitest";
import { zipFitsState } from "../src/coverage";
import { ARC_SALES, ATLAS_LOADS, MYDEC_COUNTIES, advance, dueSources, failed, sinceFor } from "../src/atlasLoad";

const src = (id: string) => ATLAS_LOADS.find((s) => s.id === id)!;
const at = new Date("2026-12-20T12:00:00Z");

describe("Atlas loaders", () => {
  it("registers every mapped county once, Boone first among MyDec counties", () => {
    const ids = ATLAS_LOADS.map((s) => s.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toEqual(expect.arrayContaining(["mi-ottawa", "il-lake", "il-winnebago", "oh-franklin", "oh-stark", "il-mydec-boone", "il-mydec-st-clair"]));
    expect(ids.filter((i) => i.startsWith("il-mydec-"))).toHaveLength(MYDEC_COUNTIES.length);
    expect(ids.indexOf("il-mydec-boone")).toBeLessThan(ids.indexOf("il-mydec-lake"));
    expect(ATLAS_LOADS.every((s) => s.table === "market_deals" ? s.restDays === 7 : s.restDays === 30)).toBe(true);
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
