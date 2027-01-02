import { describe, expect, it } from "vitest";
import { ATLAS_LOADS, arcDistressSource, ckanDistressSource, sodaDistressSource } from "../src/atlasLoad";
import { ARC_DISTRESS_LIST, DISTRESS_KINDS, PERSON_COLUMN, arcDistressPageUrl, dcSsl, franklinPid, milwaukeeTaxkey, type DistressColumns } from "../src/sources/arcDistress";
import { CKAN_DISTRESS_LIST, ckanDistressPageUrl } from "../src/sources/ckanDistress";
import { SODA_DISTRESS_LIST, buffaloSbl, sodaDistressPageUrl } from "../src/sources/sodaDistress";

// Every row here is made up: invented streets, ids and amounts. Columns that hold names are added to show they are never saved.
const NO = "SHOULD NEVER BE SAVED";
const arc = (id: string, ...rows: Record<string, unknown>[]) => arcDistressSource(ARC_DISTRESS_LIST.find((c) => c.id === id)!).read({ features: rows.map((attributes) => ({ attributes })) }, "2027-01-01");
const soda = (id: string, ...rows: Record<string, unknown>[]) => sodaDistressSource(SODA_DISTRESS_LIST.find((c) => c.id === id)!).read(rows, "2027-01-01");

describe("distress sources added Jan 1, 2027 (Beacon)", () => {
  it("lists no column that holds a name or an inspector's words, and asks for no utility record", () => {
    for (const c of [...ARC_DISTRESS_LIST, ...SODA_DISTRESS_LIST, ...CKAN_DISTRESS_LIST] as (DistressColumns & { id: string; page: number; terms: string; checked: string })[]) {
      const named = [c.fields.key, c.fields.parcel, c.fields.address, c.fields.zip, c.fields.date, c.fields.amount, c.fields.status, ...(c.keep ?? [])].flat().filter((k): k is string => !!k);
      expect(named.filter((k) => PERSON_COLUMN.test(k) || /assignee|attorney|inspector|comment|notes|^own|careof|occup|census|neighborhood/i.test(k)), c.id).toEqual([]);
      expect(DISTRESS_KINDS.includes(c.kind) && c.terms.length > 0 && /^\d{4}-\d{2}-\d{2}$/.test(c.checked), c.id).toBe(true);
      const s = ATLAS_LOADS.find((x) => x.id === c.id)!;
      expect(s.table, c.id).toBe("market_distress");
      expect(s.pagesPerRun, c.id).toBe(20);
      if (c.checked >= "2027") expect(c.page, c.id).toBeLessThanOrEqual(1000);
    }
    expect(ARC_DISTRESS_LIST.find((c) => c.id === "oh-franklin-columbus-code")!.where).toContain("NOT IN ('Heat Off','Water Off')");
    expect(CKAN_DISTRESS_LIST[0].where).toContain("<>'Pgh Water & Sewer Tax Lien'");
  });

  it("Philadelphia: one open violation a row, keyed by its number", () => {
    const out = arc("philadelphia-li-violations", { objectid: 5, violationnumber: "VI-0000-000001", opa_account_num: "999000100", address: "1 SAMPLE ST", unit_type: null, unit_num: null, zip: "19100-0001", violationdate: Date.UTC(2026, 5, 18), violationstatus: "OPEN", casenumber: "CF-0", casestatus: "IN VIOLATION", violationcode: "PM15-302.4", violationcodetitle: "EXTERIOR AREA WEEDS", opa_owner: NO });
    expect(out.rows[0]).toMatchObject({ market: "philadelphia", kind: "code_violation", record_key: "VI-0000-000001", parcel_id: "999000100", address: "1 SAMPLE ST", zip: "19100", event_date: "2026-06-18", amount: null, status: "OPEN" });
    expect(JSON.stringify(out.rows)).not.toContain(NO);
  });

  it("Columbus: one record for each parcel of a case, in the market's parcel form", () => {
    const r = { OBJECTID: 9, B1_ALT_ID: "00000-00001", B1_PARCEL_NBR: "010999001", SITE_ADDRESS: "2 SAMPLE AVE", B1_FILE_DD: Date.UTC(2025, 0, 2), B1_APPL_STATUS: "Closed", B1_PER_TYPE: "Housing Code Inspection", INSP_LAST_RESULT: "In Compliance" };
    const out = arc("oh-franklin-columbus-code", r, { ...r, OBJECTID: 10, B1_PARCEL_NBR: "010999002" }, { ...r, OBJECTID: 11 });
    expect(out.rows.map((x) => [x.record_key, x.parcel_id, x.status])).toEqual([["00000-00001|010999001", "010-999001", "Closed"], ["00000-00001|010999002", "010-999002", "Closed"]]);
    expect(franklinPid("0109990\r\n01")).toBe("010-999001");
    expect(franklinPid("PID 010999001")).toBe("010-999001");
    for (const id of ["99999999999999", "010999001 010999002", "9999999", "010-999001"]) expect(franklinPid(id)).toBe(id);
  });

  it("Cleveland: a vacant structure with the day it was surveyed", () => {
    const out = arc("cuyahoga-cleveland-survey-2022", { OBJECTID: 1, survey_parcel: "99900001", survey_address: "3 SAMPLE RD", szip: "44100-0001", survey_created: "11/22/2022 11:16", survey_property_cat: "Vacant Structure", survey_grade: "D", owner: NO, survey_notes: NO });
    expect(out.rows[0]).toMatchObject({ market: "cuyahoga", kind: "vacant", record_key: "99900001", parcel_id: "99900001", zip: "44100", event_date: "2022-11-22", status: "Vacant Structure", data: { survey_grade: "D" } });
    expect(JSON.stringify(out.rows)).not.toContain(NO);
  });

  it("Washington, DC: the balance as stated, no made-up date, one space in the parcel id", () => {
    const out = arc("dc-washington-vacant-blighted", { OBJECTID: 1, SSL: "9999    0001", PREMISEADD: "4 SAMPLE ST NW", CLASSTYPE: "3", TOTBALAMT: 0, PY1BAL: 12.5, EXTRACTDAT: Date.UTC(2026, 11, 30), OWNERNAME: NO, CITYSTZIP: NO });
    expect(out.rows[0]).toMatchObject({ parcel_id: "9999 0001", event_date: null, zip: null, amount: 0, status: null, data: { CLASSTYPE: "3", PY1BAL: 12.5 } });
    expect(JSON.stringify(out.rows)).not.toContain(NO);
    expect(dcSsl("PAR 0999    0001")).toBe("PAR 0999 0001");
  });

  it("Baltimore keeps the space in its block and lot; Milwaukee gets the county code and no party to the sale", () => {
    expect(arc("md-baltimore-city-vacant-notices", { OBJECTID: 1, NoticeNum: "99A", BLOCKLOT: "9999 001", Address: "5 SAMPLE ST", DateNotice: Date.UTC(2024, 2, 1), NT: "Vacant", OWNER_ABBR: NO }).rows[0]).toMatchObject({ kind: "vacant", record_key: "99A", parcel_id: "9999 001", event_date: "2024-03-01", data: { NT: "Vacant" } });
    const out = arc("wi-milwaukee-sheriff-sales", { OBJECTID: 1, SSID: 90001, MCLIO_TAXKEY: "9990001000", ADDRESS_MCLIO: "6 SAMPLE ST", Zip_Code: "53200", Sale_Date: Date.UTC(2027, 0, 11), Sale_Price: null, Year_: 2027, Defendant: NO, Plaintiff: NO, Purchaser: NO, Comment: NO });
    expect(out.rows[0]).toMatchObject({ kind: "foreclosure", record_key: "90001|9990001000", parcel_id: "0799990001000", event_date: "2027-01-11", amount: null });
    expect(JSON.stringify(out.rows)).not.toContain(NO);
    expect(milwaukeeTaxkey("999")).toBe("999");
  });

  it("Cook foreclosure filings: one per PIN and document, amended ones named in the status", () => {
    const out = soda("cook-foreclosure-filings-2013-2015", { pin: "99-99-999-001-0000", document_number: "1", document_type: "LIS PENDENS FORECLOSURE", recorded_date: "2014-06-03T00:00:00.000", zip_code: "60600-0001" }, { pin: "99-99-999-001-0000", document_number: "2", document_type: "AMENDED LIS PENDENS FORECLOSURE", recorded_date: "2014-07-03T00:00:00.000" });
    expect(out.rows.map((r) => [r.record_key, r.parcel_id, r.event_date, r.amount, r.status])).toEqual([["99-99-999-001-0000|1", "99999990010000", "2014-06-03", null, "LIS PENDENS FORECLOSURE"], ["99-99-999-001-0000|2", "99999990010000", "2014-07-03", null, "AMENDED LIS PENDENS FORECLOSURE"]]);
    expect(new URL(sodaDistressPageUrl(SODA_DISTRESS_LIST[2], 0)).searchParams.get("$where")).toBe("document_type like '%FORECLOS%'");
  });

  it("New York: a vacate order with no parcel is kept without one; Buffalo's section, block and lot in the state's form", () => {
    const out = soda("ny-nyc-hpd-vacate-orders", { vacate_order_number: "900001", bbl: "4999990001", house_number: "7", street_name: "SAMPLE ST", postoce: "11400", vacate_effective_date: "2026-12-31T00:00:00.000", vacate_type: "Partial" }, { vacate_order_number: "900002", vacate_effective_date: "2020-01-02T00:00:00.000", actual_rescind_date: "2020-02-02T00:00:00.000" });
    expect(out.rows[0]).toMatchObject({ kind: "condemned", parcel_id: "4999990001", address: "7 SAMPLE ST", zip: "11400", event_date: "2026-12-31" });
    expect(out.rows[1]).toMatchObject({ parcel_id: null, address: null, data: { actual_rescind_date: "2020-02-02T00:00:00.000" } });
    expect(soda("ny-statewide-buffalo-violations", { uniquekey: "1", sbl: "9999900001001000", date: "2025-02-28T00:00:00.000", status: "ACTIVE", propclass: "220", inspector: NO, comments: NO }).rows[0]).toMatchObject({ parcel_id: "14020099999000010010000000", data: { propclass: "220" } });
    expect(buffaloSbl("99999000010010001")).toBe("99999000010010001");
  });

  it("Allegheny: a lien is its parcel, docket, tax year and kind; satisfied ones are kept and say so", () => {
    const c = CKAN_DISTRESS_LIST[0], s = ckanDistressSource(c);
    const r = { _id: 41, pin: "9999A00001000000", dtd: "DTD-00-000001", tax_year: 2025, lien_description: "Borough Tax Lien", filing_date: "2026-01-15", amount: 128.78, satisfied: false, municipality: "Sampletown", assignee: NO };
    const out = s.read({ success: true, result: { records: [r, { ...r, _id: 44, tax_year: 2024, satisfied: true }, { ...r, _id: 45, pin: "" }] } }, "2027-01-01");
    expect(out).toMatchObject({ returned: 3, last: 45 });
    expect(out.rows.map((x) => [x.record_key, x.parcel_id, x.event_date, x.amount, x.status])).toEqual([
      ["9999A00001000000|DTD-00-000001|2025|Borough Tax Lien", "9999A00001000000", "2026-01-15", 128.78, "not satisfied"],
      ["9999A00001000000|DTD-00-000001|2024|Borough Tax Lien", "9999A00001000000", "2026-01-15", 128.78, "satisfied"],
    ]);
    expect(JSON.stringify(out.rows)).not.toContain(NO);
    const sql = new URL(ckanDistressPageUrl(c, 45)).searchParams.get("sql")!;
    expect(sql).toMatch(/AND _id>45 ORDER BY _id LIMIT 1000$/);
    expect(sql).not.toContain("assignee");
    expect([s.next(0, 3, false, 45), s.next(45, 0, false, 0)]).toEqual([45, null]);
    // an answer without records is an error, never the end of the table
    expect(() => s.read({ success: false }, "2027-01-01")).toThrow();
  });

  it("pages a layer by its row number with its own filter", () => {
    const u = new URL(arcDistressPageUrl(ARC_DISTRESS_LIST[0], 2000));
    expect(u.searchParams.get("where")).toBe("(simplifiedviolationstatus='Open' AND casetype='NOTICE OF VIOLATION') AND objectid > 2000");
    expect(u.searchParams.get("outFields")).not.toContain("opa_owner");
  });
});
