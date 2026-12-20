import { describe, expect, it } from "vitest";
import { ATLAS_LOADS, MYDEC_COUNTIES, advance, dueSources, failed, sinceFor } from "../src/atlasLoad";

const src = (id: string) => ATLAS_LOADS.find((s) => s.id === id)!;
const at = new Date("2026-12-20T12:00:00Z");

describe("Atlas loaders", () => {
  it("registers every mapped county once, Boone first among MyDec counties", () => {
    const ids = ATLAS_LOADS.map((s) => s.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toEqual(expect.arrayContaining(["mi-oakland", "mi-ottawa", "il-lake", "il-winnebago", "oh-franklin", "oh-stark", "il-mydec-boone", "il-mydec-st-clair"]));
    expect(ids.filter((i) => i.startsWith("il-mydec-"))).toHaveLength(MYDEC_COUNTIES.length);
    expect(ids.indexOf("il-mydec-boone")).toBeLessThan(ids.indexOf("il-mydec-lake"));
    expect(ATLAS_LOADS.every((s) => s.table === "market_parcels" ? s.restDays === 30 : s.restDays === 7)).toBe(true);
  });

  it("maps Oakland parcels to market_parcels rows, residential only", () => {
    const f = (o: Record<string, unknown>) => ({ attributes: { KEYPIN: "1", PIN: "1", CLASSCODE: "401", NAME1: "TEST OWNER", SITEADDRESS: "1 TEST ST", SITECITY: "TESTVILLE", SITEZIP5: "48000", POSTALADDRESS: "1 TEST ST, TESTVILLE MI 48000", ASSESSEDVALUE: 100000, ...o } });
    const out = src("mi-oakland").read({ features: [f({}), f({ KEYPIN: "2", PIN: "2", CLASSCODE: "201" })], exceededTransferLimit: false }, "2026-12-20");
    expect(out.returned).toBe(2);
    expect(out.rows).toHaveLength(1);
    expect(out.rows[0]).toMatchObject({ market: "mi-oakland", parcel_id: "1", owner: "TEST OWNER", zip: "48000", use_kind: "RESIDENTIAL", source_as_of: "2026-12-20" });
  });

  it("maps MyDec homes to market_deals keyed by document number, Line 10 sales flagged", () => {
    const row = (o: Record<string, unknown>) => ({ declaration_id: "d1", status: "Deed Recorded", document_number: "R1", date_recorded: "2026-05-01T00:00:00.000", county: "Boone", address: "1 TEST RD", city: "BELVIDERE", zip: "610080000", line_1_primary_pin: "05-01-100-001", line_2_total_parcels: "1", line_8_current_use: "B", line_11_full_consideration: "250000", line_13_net_consideration: "250000", buyer_name: "TEST BUYER LLC", seller_name: "TEST SELLER", ...o });
    const out = src("il-mydec-boone").read([row({}), row({ document_number: "R2", line_10g_short_sale: true }), row({ document_number: "R3", line_8_current_use: "F" })], "2026-12-20");
    expect(out.returned).toBe(3);
    expect(out.rows.map((r) => r.deal_key)).toEqual(["R1", "R2"]);
    expect(out.rows[0]).toMatchObject({ market: "il-mydec-boone", price: 250000, zip: "61008", buyer: "TEST BUYER LLC" });
    expect((out.rows[0].data as { armsLength: boolean }).armsLength).toBe(true);
    expect((out.rows[1].data as { armsLength: boolean }).armsLength).toBe(false);
  });

  it("pages by rows returned and finishes on a short page", () => {
    const s = src("mi-oakland");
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
    const s = src("mi-oakland");
    const done = { offset: 0, rows: 5, pages: 1, started: at.toISOString(), finished: "2026-12-10T00:00:00Z" };
    expect(dueSources({ "mi-oakland": done }, at).map((x) => x.id)).not.toContain("mi-oakland");
    expect(dueSources({ "mi-oakland": { ...done, finished: "2026-11-01T00:00:00Z" } }, at).map((x) => x.id)).toContain("mi-oakland");
    let f = failed(undefined, new Error("HTTP 500"), at);
    f = failed(f, "timeout", at); f = failed(f, "timeout", at);
    expect(f.errors).toBe(3);
    expect(dueSources({ "mi-oakland": f }, at).map((x) => x.id)).not.toContain("mi-oakland");
    expect(dueSources({ "mi-oakland": f }, new Date(at.getTime() + 7 * 3600e3)).map((x) => x.id)).toContain("mi-oakland");
    expect(dueSources({ "mi-oakland": f }, at)).toHaveLength(ATLAS_LOADS.length - 1);
    const back = advance(f, s, 2000, 2000, true, at);
    expect(back.error).toBeUndefined();
    expect(back.errors).toBe(0);
  });

  it("reads 24 months from the first of the month", () => {
    expect(sinceFor(24, at)).toBe("2024-12-01");
  });
});
