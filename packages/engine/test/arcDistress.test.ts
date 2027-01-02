import { describe, expect, it } from "vitest";
import { ATLAS_LOADS, LOAD_KEY, arcDistressSource, distressRow, loadKeyOf } from "../src/atlasLoad";
import { CKAN_DISTRESS_LIST } from "../src/sources/ckanDistress";
import { SODA_DISTRESS_LIST } from "../src/sources/sodaDistress";
import { ARC_DISTRESS_LIST, DISTRESS_KINDS, PERSON_COLUMN, arcDistressPageUrl, arcDistressRecord, arcDistressRecords, distressAmount, distressDate, type ArcDistress } from "../src/sources/arcDistress";

// A made-up layer: invented columns, streets and ids.
const C: ArcDistress = {
  id: "zz-test-code-cases", market: "zz-test", state: "MI", kind: "code_violation", label: "Test code cases",
  layer: "https://example.test/arcgis/rest/services/Cases/FeatureServer/0", page: 1000, where: "CASE_TYPE<>'TREE'", order: "OBJECTID",
  fields: { key: ["CASE_NO", "LINE"], parcel: "PIN", address: ["HOUSE_NO", "STREET"], zip: "ZIP", date: "CITED", amount: "FINE", status: "STATUS" },
  keep: ["USE_KIND", "CODE", "OWNER_NAME", "PAID_DATE"], terms: "test", checked: "2026-12-24",
};
const row = (over: Record<string, unknown> = {}) => ({ OBJECTID: 7, CASE_NO: "T-100", LINE: 1, PIN: " 01-000-001 ", HOUSE_NO: 12, STREET: "SAMPLE  ST", ZIP: "48201-1234", CITED: Date.UTC(2026, 4, 3), FINE: "$1,250.50", STATUS: "CLOSED", USE_KIND: "COMMERCIAL", CODE: "9-1-36", OWNER_NAME: "SHOULD NEVER BE SAVED", PAID_DATE: null, ...over });

describe("distress records (Beacon)", () => {
  it("has exactly the seven kinds of property record", () => {
    expect([...DISTRESS_KINDS]).toEqual(["tax_delinquent", "tax_sale", "code_violation", "vacant", "condemned", "land_bank", "foreclosure"]);
  });

  it("reads a record as the source states it and keeps closed ones with their status", () => {
    const r = arcDistressRecord(C, row())!;
    expect(r).toEqual({
      kind: "code_violation", recordKey: "T-100|1", parcelId: "01-000-001", address: "12 SAMPLE ST", zip: "48201",
      eventDate: "2026-05-03", amount: 1250.5, status: "CLOSED", data: { USE_KIND: "COMMERCIAL", CODE: "9-1-36" },
    });
  });

  it("never saves or asks for a column that holds a person's name", () => {
    expect(JSON.stringify(arcDistressRecord(C, row()))).not.toContain("SHOULD NEVER");
    const cols = new URL(arcDistressPageUrl(C, 0)).searchParams.get("outFields")!.split(",");
    expect(cols).not.toContain("OWNER_NAME");
    expect(cols).toEqual(expect.arrayContaining(["OBJECTID", "CASE_NO", "LINE", "PIN", "HOUSE_NO", "STREET", "ZIP", "CITED", "FINE", "STATUS", "USE_KIND", "CODE", "PAID_DATE"]));
    for (const k of ["owner", "Owner2", "TAXPAYER_1", "taxpayer_address", "DefendantName", "plaintiff", "violator_name", "GRANTEE", "mailing_city", "NAME", "name1", "FULL_NAME", "streetowner_name", "contact_phone", "occupant"]) expect(PERSON_COLUMN.test(k), k).toBe(true);
    for (const k of ["PIN", "parcel_id", "ticket_number", "amount_due", "STATUS", "zip_code", "violation_code", "USE_KIND", "street_name"]) expect(PERSON_COLUMN.test(k), k).toBe(false);
  });

  it("leaves a missing amount, date, ZIP, address or parcel null and never guesses", () => {
    const r = arcDistressRecord(C, row({ PIN: null, HOUSE_NO: null, STREET: " ", ZIP: "", CITED: null, FINE: "", STATUS: null }))!;
    expect(r).toMatchObject({ parcelId: null, address: null, zip: null, eventDate: null, amount: null, status: null });
    expect(arcDistressRecord(C, row({ ZIP: "00000" }))!.zip).toBeNull();
    expect(arcDistressRecord(C, row({ CASE_NO: " " }))).toBeNull();
    expect(arcDistressRecord(C, row({ LINE: null }))).toBeNull();
  });

  it("reads dates in the forms layers use and drops placeholder years", () => {
    expect(distressDate(Date.UTC(2025, 0, 15, 5))).toBe("2025-01-15");
    expect(distressDate("2024-11-02T00:00:00Z")).toBe("2024-11-02");
    expect(distressDate("3/9/2026")).toBe("2026-03-09");
    expect(distressDate(String(Date.UTC(2023, 6, 4)))).toBe("2023-07-04");
    for (const v of [null, "", "soon", 0, "1900-01-01", Date.UTC(1899, 11, 30), "1970-01-01", "2026-13-45", Number.NaN]) expect(distressDate(v), String(v)).toBeNull();
  });

  it("reads amounts stored as numbers or text, and 0 only when the source says 0", () => {
    expect(distressAmount(250)).toBe(250);
    expect(distressAmount("$ 12,345.67")).toBe(12345.67);
    expect(distressAmount("0")).toBe(0);
    expect(distressAmount("-40.00")).toBe(-40);
    for (const v of [null, "", "N/A", "see notice", Number.POSITIVE_INFINITY]) expect(distressAmount(v), String(v)).toBeNull();
  });

  it("keeps one record for a case repeated on a page, and one per parcel when a case covers several", () => {
    expect(arcDistressRecords(C, [row({ STATUS: "OPEN" }), row({ STATUS: "CLOSED" }), row({ LINE: 2 })]).map((r) => [r.recordKey, r.status])).toEqual([["T-100|1", "CLOSED"], ["T-100|2", "CLOSED"]]);
    const perParcel: ArcDistress = { ...C, fields: { ...C.fields, key: ["CASE_NO", "PIN"] } };
    expect(arcDistressRecords(perParcel, [row(), row({ PIN: "01-000-002" })]).map((r) => r.recordKey)).toEqual(["T-100|01-000-001", "T-100|01-000-002"]);
  });

  it("rewrites a parcel id into the market's own form when the entry has a rule", () => {
    const c: ArcDistress = { ...C, parcelRule: (id) => id.replace(/\D/g, "") };
    expect(arcDistressRecord(c, row())!.parcelId).toBe("01000001");
  });

  it("pages by row id, and by position for servers that can't filter on it", () => {
    const u = new URL(arcDistressPageUrl(C, 500));
    expect(u.searchParams.get("where")).toBe("(CASE_TYPE<>'TREE') AND OBJECTID > 500");
    expect(u.searchParams.get("resultRecordCount")).toBe("1000");
    expect(u.searchParams.get("returnGeometry")).toBe("false");
    const o = new URL(arcDistressPageUrl({ ...C, byOffset: true }, 3000));
    expect(o.searchParams.get("where")).toBe("CASE_TYPE<>'TREE'");
    expect(o.searchParams.get("resultOffset")).toBe("3000");
  });

  it("loads into market_distress, one row per market, kind and record key", () => {
    const s = arcDistressSource(C);
    expect(s.table).toBe("market_distress");
    expect(LOAD_KEY.market_distress).toBe("kind,record_key");
    const out = s.read({ features: [{ attributes: row() }, { attributes: row({ OBJECTID: 9, LINE: 2, FINE: null }) }], exceededTransferLimit: true }, "2026-12-24");
    expect(out).toMatchObject({ returned: 2, exceeded: true, last: 9 });
    expect(out.rows[0]).toMatchObject({
      market: "zz-test", kind: "code_violation", record_key: "T-100|1", parcel_id: "01-000-001", address: "12 SAMPLE ST", zip: "48201",
      event_date: "2026-05-03", amount: 1250.5, status: "CLOSED", source: "zz-test-code-cases", source_as_of: "2026-12-24",
    });
    expect(out.rows[1].amount).toBeNull();
    expect(Object.keys(out.rows[0]).sort()).toEqual(["address", "amount", "data", "event_date", "kind", "market", "parcel_id", "record_key", "source", "source_as_of", "status", "updated_at", "zip"]);
    expect(loadKeyOf("market_distress", out.rows[0])).toBe("code_violation|T-100|1");
    expect(loadKeyOf("market_parcels", { parcel_id: "5" })).toBe("5");
    expect(s.next(0, 2, true, 9)).toBe(9);
    expect(s.next(9, 0, false, 0)).toBeNull();
    expect(distressRow("zz-test", "x", arcDistressRecord(C, row())!, "2026-12-24")).not.toHaveProperty("owner");
  });

  it("registers no distress layer until its columns were read from its own page", () => {
    expect(ARC_DISTRESS_LIST.every((c) => /^\d{4}-\d{2}-\d{2}$/.test(c.checked) && c.terms.length > 0 && DISTRESS_KINDS.includes(c.kind))).toBe(true);
    expect(ATLAS_LOADS.filter((s) => s.table === "market_distress").map((s) => s.id)).toEqual([...ARC_DISTRESS_LIST, ...SODA_DISTRESS_LIST, ...CKAN_DISTRESS_LIST].map((c) => c.id));
  });
});
