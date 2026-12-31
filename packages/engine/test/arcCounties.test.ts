import { describe, expect, it } from "vitest";
import { ARC_SALES } from "../src/atlasLoad";
import { ARC_COUNTIES, arcCountyLeads, arcCountyPageUrl, arcCountyParcel, arcCountySales, arcPoint, dayOf, mmddyyyy, stateOfMailing, yymmdd, NO_OWNER_NAME, type ArcCounty } from "../src/sources/arcCounties";

const at = new Date("2026-12-21T12:00:00Z");
const C: ArcCounty = {
  id: "oh-test", state: "OH", label: "Test County", layer: "https://example.test/FeatureServer/0", page: 1000, where: "LUC LIKE '5%'", order: "OBJECTID",
  fields: { id: "PIN", address: ["NO", "ST"], zip: "ZIP", owner: ["O1", "O2"], mail: ["M1", "CSZ"], saleDate: "SD" }, terms: "test", checked: "2026-12-21",
};
const row = (o: Record<string, unknown> = {}) => ({ PIN: "1", NO: 12, ST: "ELM ST", ZIP: "44101-1234", O1: "TEST OWNER", O2: "TEST OWNER", M1: "9 OAK AVE", CSZ: "TAMPA FL 33601", SD: Date.parse("2005-01-01"), ...o });

describe("county layers as settings", () => {
  it("maps a row by its settings", () => {
    expect(arcCountyParcel(C, row())).toMatchObject({ parcelId: "1", address: "12 ELM ST", zip: "44101", owner: "TEST OWNER", mailing: "9 OAK AVE, TAMPA FL 33601", ownerState: "FL", marketState: "OH", lastSaleDate: "2005-01-01" });
    expect(arcCountyParcel(C, row({ ZIP: null }))).toBeNull();
    expect(arcCountyParcel(C, row({ O1: "", O2: null }))).toBeNull();
    const { owner: _, ...noOwner } = C.fields;
    expect(arcCountyParcel({ ...C, fields: noOwner }, row())?.owner).toBe(NO_OWNER_NAME);
  });
  it("reads the ZIP off the address when the layer has no ZIP column", () => {
    const { zip: _, ...f } = C.fields;
    expect(arcCountyParcel({ ...C, fields: { ...f, address: "FULL" } }, row({ FULL: "12345 ELM ST CLEVELAND OH 44101" }))?.zip).toBe("44101");
    expect(arcCountyParcel({ ...C, fields: { ...f, address: "FULL" } }, row({ FULL: "12345 ELM ST" }))).toBeNull();
  });
  it("keeps only the houses Scout would call a lead", () => {
    const rows = [row(), row({ PIN: "2", CSZ: "CLEVELAND OH 44101", M1: "12 ELM ST" }), row({ PIN: "3", SD: Date.parse("2024-01-01") }), row({ PIN: "4", SD: null }), row(), row({ PIN: "5", O1: "CITY OF TESTVILLE", O2: "" })];
    expect(arcCountyLeads(C, rows, at).map((p) => p.parcelId).sort()).toEqual(["1", "4"]);
  });
  it("drops homes whose mailing address is a bill-paying company shared by many owners", () => {
    const rows = Array.from({ length: 25 }, (_, i) => row({ PIN: `s${i}`, O1: `OWNER ${i}`, O2: "", M1: "PO BOX 1", CSZ: "COPPELL TX 75019" }));
    const landlord = Array.from({ length: 25 }, (_, i) => row({ PIN: `l${i}`, O1: "ONE LLC", O2: "", M1: "PO BOX 2" }));
    expect(arcCountyLeads(C, [...rows, ...landlord], at)).toHaveLength(25);
  });
  it("takes a missing site ZIP from owner-occupied homes on the same street, and never stores opted-out owners", () => {
    const W: ArcCounty = { ...C, id: "il-test", state: "IL", where: undefined, optOut: "OUT", zipFromStreet: { street: ["ST"], town: "TOWN", mailZip: "MZ" }, fields: { id: "PIN", address: ["NO", "ST"], owner: ["F", "L"], ownerParts: true, mail: ["M1", "MC", "MS", "MZ"], mailState: "MS" } };
    const r = (o: Record<string, unknown>) => ({ PIN: "1", NO: "1", ST: "ELM ST", TOWN: "ROCKTOWN", F: "TEST", L: "OWNER", M1: "1 ELM ST", MC: "ROCKTOWN", MS: "IL", MZ: "61101    ", OUT: " ", ...o });
    const away = { M1: "9 PALM AVE", MC: "TAMPA", MS: "FL", MZ: "33601" };
    const out = arcCountyLeads(W, [r({}), r({ PIN: "2", NO: "3", ...away }), r({ PIN: "3", NO: "5", OUT: "Y", ...away }), r({ PIN: "4", ST: "OAK ST", ...away })], at);
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ parcelId: "2", zip: "61101", owner: "TEST OWNER", ownerState: "FL", propertyClass: "" });
  });
  it("reads the street from a whole address and the ZIP from the end of a mailing line", () => {
    const W: ArcCounty = { ...C, id: "nj-test", state: "NJ", mixed: true, zipFromStreet: { street: ["A"], town: "T", mailZip: "CSZ", withNumber: true }, fields: { id: "PIN", address: "A", mail: ["M1", "CSZ"], saleDate: "D", saleDateYYMMDD: true } };
    const r = (PIN: string, A: string, M1: string, CSZ: string, D: unknown = null) => ({ PIN, A, T: "01", M1, CSZ, D });
    const out = arcCountyLeads(W, [r("1", "10 5TH AVE", "10 5TH AVE", "TESTON NJ 07001"), r("2", "12A 5TH AVE", "1 PALM", "TAMPA FL 33601"), r("3", "14 5TH AVE", "PO BOX 3", "TESTON NJ 07001", "941008"), r("4", "9 OAK ST", "1 PALM", "TAMPA FL 33601")], at);
    expect(out.map((p) => [p.parcelId, p.zip, p.lastSaleDate, p.propertyClass]).sort()).toEqual([["2", "07001", null, ""], ["3", "07001", "1994-10-08", ""]]);
  });
  it("reads spelled-out states and YYMMDD dates, and drops known tax services", () => {
    const S: ArcCounty = { ...C, fields: { ...C.fields, mail: ["M1", "CITY", "S"], mailState: "S" } };
    expect(arcCountyParcel(S, { ...row(), CITY: "AUSTIN", S: "Texas" })?.ownerState).toBe("TX");
    expect(yymmdd("200306", at)).toBe("2020-03-06");
    expect(yymmdd("000000", at)).toBeNull();
    expect(arcCountyLeads(C, [row({ SD: null, M1: "PO BOX 9202", CSZ: "COPPELL TX 75019" })], at)).toHaveLength(0);
  });
  it("asks for each house's location and prior sale only when reading sales, and only where the settings have them", () => {
    const S: ArcCounty = { ...C, location: "centroid", fields: { ...C.fields, salePrice: "SP", priorSaleDate: "PD", priorSalePrice: "PP" } };
    const leads = new URL(arcCountyPageUrl(S, 0)).searchParams;
    expect([leads.get("returnGeometry"), leads.get("returnCentroid"), leads.get("outFields")?.includes("PD")]).toEqual(["false", null, false]);
    const sales = new URL(arcCountyPageUrl(S, 0, true)).searchParams;
    expect([sales.get("returnGeometry"), sales.get("returnCentroid"), sales.get("outSR")]).toEqual(["false", "true", "4326"]);
    expect(sales.get("outFields")).toContain("PD,PP");
    const pts = new URL(arcCountyPageUrl({ ...S, location: "point" }, 0, true)).searchParams;
    expect([pts.get("returnGeometry"), pts.get("returnCentroid"), pts.get("outSR")]).toEqual(["true", null, "4326"]);
    expect(new URL(arcCountyPageUrl(C, 0, true)).searchParams.get("returnGeometry")).toBe("false");
  });
  it("reads a location in degrees and nothing else", () => {
    expect(arcPoint({ centroid: { x: -72.7, y: 41.6 } })).toEqual({ lat: 41.6, lng: -72.7 });
    expect(arcPoint({ geometry: { x: -78.36, y: 39.67 } })).toEqual({ lat: 39.67, lng: -78.36 });
    expect(arcPoint({ geometry: { x: 0, y: 0 } })).toBeNull();
    expect(arcPoint({ geometry: { x: 1021000, y: 835000 } })).toBeNull(); // projected feet, not degrees
    expect(arcPoint({ attributes: {} } as never)).toBeNull();
    expect(arcPoint(null)).toBeNull();
  });
  it("puts the location on each sale and adds the prior sale as its own, earlier sale", () => {
    const S: ArcCounty = { ...C, location: "centroid", fields: { ...C.fields, sqft: "SF", salePrice: "SP", priorSaleDate: "PD", priorSalePrice: "PP" } };
    const day = (d: string) => Date.parse(d);
    const rows = [
      row({ PIN: "1", SD: day("2026-06-01"), SP: 250000, PD: day("2025-09-01"), PP: "$90,000.00", SF: 1200 }),
      row({ PIN: "2", SD: day("2026-03-01"), SP: 180000, PD: day("2026-03-01"), PP: "180000", SF: 1000 }), // the prior repeats the last
      row({ PIN: "3", SD: day("2026-02-01"), SP: 150000, PD: day("2019-01-01"), PP: "60000", SF: 900 }), // prior before the window
      row({ PIN: "4", SD: day("2026-01-01"), SP: 140000, PD: null, PP: "", SF: 800 }),
    ];
    const out = arcCountySales(S, rows, "2025-01-01", at, [{ lat: 41.6, lng: -72.7 }, null, { lat: 41.5, lng: -72.6 }]);
    expect(out.map((s) => [s.parcelId, s.saleDate, s.price, s.lat ?? null, s.lng ?? null])).toEqual([
      ["1", "2026-06-01", 250000, 41.6, -72.7], ["1", "2025-09-01", 90000, 41.6, -72.7],
      ["2", "2026-03-01", 180000, null, null], ["3", "2026-02-01", 150000, 41.5, -72.6], ["4", "2026-01-01", 140000, null, null],
    ]);
    // without points or prior-sale settings it reads as before
    expect(arcCountySales({ ...C, fields: { ...C.fields, salePrice: "SP" } }, rows, "2025-01-01", at)).toHaveLength(4);
  });
  it("asks only for the columns it uses", () => {
    const u = new URL(arcCountyPageUrl(C, 2000));
    expect(u.pathname).toBe("/FeatureServer/0/query");
    expect(u.searchParams.get("outFields")).toBe("OBJECTID,PIN,NO,ST,ZIP,O1,O2,M1,CSZ,SD");
    expect(u.searchParams.get("where")).toBe("(LUC LIKE '5%') AND OBJECTID > 2000");
  });
  it("reads states and dates, and never takes a placeholder date for a sale", () => {
    expect(stateOfMailing("1 A ST, RENO, NV, 89501-0000")).toBe("NV");
    expect(stateOfMailing("1 A ST, HOUSTON TX 77210 4362")).toBe("TX");
    expect(stateOfMailing("PO BOX 12")).toBeNull();
    expect(dayOf("20190530", at)).toBe("2019-05-30");
    expect(dayOf("1900-01-01", at)).toBeNull();
    expect(dayOf(0, at)).toBeNull();
    expect(dayOf("2031-01-01", at)).toBeNull();
  });
  it("reads Davenport's out-of-state owners: DeedAddr3 already ends in the ZIP, so DeedZip must not be added again", () => {
    const ia = ARC_COUNTIES.find((c) => c.id === "ia-scott")!;
    const r = (o: Record<string, unknown>) => ({ OBJECTID: 1, PIN: "1", PropertyAddress: "10 TEST ST", DeedHold: "TEST OWNER", DeedAddr1: "10 TEST ST", DeedAddr2: "", DeedAddr3: "DAVENPORT, IA 52801", DeedZip: "52801", TaxJuris: "DAV", ...o });
    const out = arcCountyLeads(ia, [r({}), r({ OBJECTID: 2, PIN: "2", PropertyAddress: "12 TEST ST", DeedAddr1: "9 PALM AVE", DeedAddr3: "TAMPA, FL 33601", DeedZip: "33601" })], at);
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ parcelId: "2", ownerState: "FL", zip: "52801", mailing: "9 PALM AVE, TAMPA, FL 33601" });
  });
  it("Wisconsin: Waukesha reads its own roll, and the statewide layer leaves Waukesha out", () => {
    const W = ARC_COUNTIES.find((c) => c.id === "wi-waukesha")!;
    const V12 = ARC_COUNTIES.find((c) => c.id === "wi-statewide")!;
    expect(V12.where).toContain("CONAME<>'WAUKESHA'");
    const r = { OBJECTID: 7, TAXKEY: "TST 0001001", SITEADRESS: "100 TEST ST", ZIPCODE: "53186", OWNERNME1: "TEST HOLDINGS LLC", OWNERNME2: "", PSTLADRESSLINE1: "9 PALM AVE", PSTLADRESSLINE2: "TAMPA FL 33601", ESTFMKVALUE: 250000, PROPCLASS: "1" };
    expect(arcCountyParcel(W, r)).toMatchObject({ parcelId: "TST 0001001", address: "100 TEST ST", zip: "53186", owner: "TEST HOLDINGS LLC", mailing: "9 PALM AVE, TAMPA FL 33601", ownerState: "FL", market: "wi-waukesha", marketState: "WI", assessed: 250000, propertyClass: "RESIDENTIAL" });
    expect(arcCountyParcel(W, { ...r, PSTLADRESSLINE2: "WAUKESHA, WI 53186-1234" })?.ownerState).toBe("WI");
    const u = new URL(arcCountyPageUrl(W, 3000));
    expect(u.searchParams.get("resultRecordCount")).toBe("3000");
    expect(u.searchParams.get("where")).toBe("(PROPCLASS='1' AND IMPVALUE>0 AND PSTLADRESSLINE1 IS NOT NULL AND ZIPCODE IS NOT NULL) AND OBJECTID > 3000");
  });
  it("Indiana: Delaware County (Muncie) reads owner and mailing lines, and asks the server to leave out confidential rows", () => {
    const D = ARC_COUNTIES.find((c) => c.id === "in-delaware")!;
    const r = { OBJECTID: 9, PIN: "18-00-00-000-000.000-000", StreetAddress: "100 TEST ST", Zip: "47305", OwnerName: "TEST HOLDINGS LLC", OwnerName2: "", OwnerAddress: "9 PALM AVE", OwnerAddress2: "", OwnerCity: "TAMPA", OwnerState: "FL", OwnerZip: "33601", PropertyClassDesc: "RES ONE FAMILY DWELLING PLATTED LOT" };
    expect(arcCountyParcel(D, r)).toMatchObject({ parcelId: "18-00-00-000-000.000-000", address: "100 TEST ST", zip: "47305", owner: "TEST HOLDINGS LLC", mailing: "9 PALM AVE, TAMPA, FL, 33601", ownerState: "FL", market: "in-delaware", marketState: "IN" });
    expect(arcCountyParcel(D, { ...r, OwnerName2: "SECOND TEST OWNER" })?.owner).toBe("TEST HOLDINGS LLC & SECOND TEST OWNER");
    const u = new URL(arcCountyPageUrl(D, 2000));
    expect(u.searchParams.get("where")).toBe("(PropertyClassNum >= '510' AND PropertyClassNum < '560' AND (Confidential IS NULL OR Confidential = 0)) AND OBJECTID > 2000");
    expect(u.searchParams.get("outFields")).not.toContain("Confidential");
  });
  it("Maryland: Baltimore City leads come from the city's own roll with owner names; the statewide layer keeps its sales", () => {
    const B = ARC_COUNTIES.find((c) => c.id === "md-baltimore-city")!;
    const MD = ARC_COUNTIES.find((c) => c.id === "md-statewide")!;
    // the statewide layer skips Baltimore City (account numbers 03…) on lead pages only, so the city's sales still load
    expect(new URL(arcCountyPageUrl(MD, 0)).searchParams.get("where")).toBe("(LU = 'R' AND SQFTSTRC > 0) AND (ACCTID NOT LIKE '03%') AND OBJECTID > 0");
    expect(new URL(arcCountyPageUrl(MD, 0, true)).searchParams.get("where")).toBe("(LU = 'R' AND SQFTSTRC > 0) AND OBJECTID > 0");
    expect(ARC_SALES).toContain("md-statewide");
    expect(ARC_SALES as readonly string[]).not.toContain("md-baltimore-city");
    const u = new URL(arcCountyPageUrl(B, 2000));
    expect(u.searchParams.get("where")).toBe("(USEGROUP = 'R' AND STRUCTAREA > 0 AND OWNER_1 IS NOT NULL) AND OBJECTID > 2000");
    expect(u.searchParams.get("resultRecordCount")).toBe("2000");
    const r = (o: Record<string, unknown> = {}) => ({ OBJECTID: 3, BLOCKLOT: "0001 001", FULLADDR: "100 TEST ST", ZIP_CODE: "12345", OWNER_1: "TEST HOLDINGS LLC", OWNER_2: "", MAILTOADD: "9 SAMPLE RD, TESTVILLE, FL, 12346   ", STRUCTAREA: 1200, YEAR_BUILD: 1920, FULLCASH: 90000, SALEDATE: "08121971", SALEPRIC: 15000, USEGROUP: "R", ...o });
    expect(arcCountyParcel(B, r())).toMatchObject({ parcelId: "0001 001", address: "100 TEST ST", zip: "12345", owner: "TEST HOLDINGS LLC", mailing: "9 SAMPLE RD, TESTVILLE, FL, 12346", ownerState: "FL", market: "md-baltimore-city", marketState: "MD", yearBuilt: 1920, lastSaleDate: "1971-08-12", lastSalePrice: 15000, propertyClass: "RESIDENTIAL" });
    expect(arcCountyParcel(B, r({ OWNER_2: "SECOND TEST OWNER" }))?.owner).toBe("TEST HOLDINGS LLC & SECOND TEST OWNER");
    // local owners' mail has no city or state ("street, ZIP"): the street suffix is never read as a state
    expect(arcCountyParcel(B, r({ MAILTOADD: "100 TEST ST, 12345   " }))?.ownerState).toBeNull();
    expect(arcCountyParcel(B, r({ MAILTOADD: "9 SAMPLE CT, 12345" }))?.ownerState).toBeNull();
    expect(arcCountyParcel(B, r({ MAILTOADD: "9 SAMPLE RD, TESTVILLE, MD, 12345" }))?.ownerState).toBe("MD");
    // most out-of-town lines have no comma between street and city
    expect(arcCountyParcel(B, r({ MAILTOADD: "9 SAMPLE RD TESTVILLE, NY, 12346   " }))?.ownerState).toBe("NY");
    expect(arcCountyParcel(B, r({ MAILTOADD: "9 SAMPLE RD TESTVILLE, ZZ, 12346" }))?.ownerState).toBeNull();
    // the county's blank date is no sale date, and a long-held absentee owner is a lead
    expect(arcCountyParcel(B, r({ SALEDATE: "00000000" }))?.lastSaleDate).toBeNull();
    const leads = arcCountyLeads(B, [r(), r({ OBJECTID: 4, BLOCKLOT: "0001 002", FULLADDR: "102 TEST ST", OWNER_1: "TEST OWNER", MAILTOADD: "102 TEST ST, 12345   " }), r({ OBJECTID: 5, BLOCKLOT: "0001 003", FULLADDR: "104 TEST RD", OWNER_1: "TEST OWNER", MAILTOADD: "104 TEST RD, 12345" })], at);
    // the owner-occupied homes mail to the house: not leads, and not out of state
    expect(leads.map((l) => l.parcelId)).toEqual(["0001 001"]);
  });
  it("reads MMDDYYYY sale dates, and nothing that isn't a real day", () => {
    expect(mmddyyyy("08121971", at)).toBe("1971-08-12");
    expect(mmddyyyy("02282026", at)).toBe("2026-02-28");
    expect(mmddyyyy("00000000", at)).toBeNull();
    expect(mmddyyyy("13012020", at)).toBeNull();
    expect(mmddyyyy("02312020", at)).toBeNull();
    expect(mmddyyyy("01011900", at)).toBeNull();
    expect(mmddyyyy("01012031", at)).toBeNull();
    expect(mmddyyyy("19710812", at)).toBeNull();
    expect(mmddyyyy(null, at)).toBeNull();
  });
  it("Missouri: St. Louis County reads the county's 2026 roll, never asks the firewall for IS NULL, and drops servicer addresses", () => {
    const S = ARC_COUNTIES.find((c) => c.id === "mo-st-louis-county")!;
    const u = new URL(arcCountyPageUrl(S, 4000));
    // the county's firewall blocks any where clause with IS NULL / IS NOT NULL
    expect(u.searchParams.get("where")).toBe("(LUC='110' AND RESQFT>0) AND OBJECTID > 4000");
    expect(u.searchParams.get("where")).not.toMatch(/IS (NOT )?NULL/i);
    expect(u.searchParams.get("resultRecordCount")).toBe("2000");
    expect(ARC_SALES as readonly string[]).not.toContain("mo-st-louis-county");
    const r = (o: Record<string, unknown> = {}) => ({ OBJECTID: 11, LOCATOR: "00A000001", PROP_ADD: "100 TEST DR", PROP_ZIP: "12345", OWNER_NAME: "TEST HOLDINGS LLC", OWN_ADD: "9 SAMPLE RD", OWN_CITY: "TESTVILLE", OWN_STATE: "TX", OWN_ZIP: "12346", RESQFT: 1150, YEARBLT: 1954, TOTAPVAL: 140000, LUCODE: "Single Family", ...o });
    expect(arcCountyParcel(S, r())).toMatchObject({ parcelId: "00A000001", address: "100 TEST DR", zip: "12345", owner: "TEST HOLDINGS LLC", mailing: "9 SAMPLE RD, TESTVILLE, TX, 12346", ownerState: "TX", yearBuilt: 1954, lastSaleDate: null, lastSalePrice: null, market: "mo-st-louis-county", marketState: "MO", propertyClass: "RESIDENTIAL", use: "Single Family" });
    // a row with no mailing street still reads its state from the state column
    expect(arcCountyParcel(S, r({ OWN_ADD: null }))?.ownerState).toBe("TX");
    const home = (i: number) => r({ OBJECTID: 100 + i, LOCATOR: `00B0000${String(i).padStart(2, "0")}`, PROP_ADD: `${200 + i} TEST AVE`, OWNER_NAME: `TEST OWNER ${i}`, OWN_ADD: `${200 + i} TEST AVE`, OWN_CITY: "TESTVILLE", OWN_STATE: "MO", OWN_ZIP: "12345" });
    // 20 owners sharing one out-of-state mailing address are a servicer's tax-bill address, not 20 absentee owners
    const servicer = Array.from({ length: 20 }, (_, i) => r({ OBJECTID: 200 + i, LOCATOR: `00C0000${String(i).padStart(2, "0")}`, PROP_ADD: `${300 + i} TEST CT`, OWNER_NAME: `TEST OWNER ${i}`, OWN_ADD: "1 SERVICER PLZ", OWN_CITY: "SAMPLETON", OWN_STATE: "OH", OWN_ZIP: "12347" }));
    const leads = arcCountyLeads(S, [r(), home(1), home(2), ...servicer], at);
    expect(leads.map((l) => l.parcelId)).toEqual(["00A000001"]);
  });
  it("North Carolina: Guilford County (Greensboro) joins the street parts, reads epoch sale dates, and the statewide layer skips Guilford", () => {
    const G = ARC_COUNTIES.find((c) => c.id === "nc-guilford")!;
    const r = { OBJECTID: 7, REID: "0000001", PHYADDR_STR_NUM: "100", PHYADDR_DIR_PFX: "", PHYADDR_STR: "TEST", PHYADDR_STR_TYPE: "ST", PHYADDR_STR_SFX: "", PHYADDR_ZIP: "12345", PROPERTY_OWNER: "TEST HOLDINGS LLC", OWNER_MAIL_1: "9 SAMPLE RD", OWNER_MAIL_2: "", OWNER_MAIL_3: "", OWNER_MAIL_CITY: "TAMPA", OWNER_MAIL_STATE: "FL", OWNER_MAIL_ZIP: "12346", HEATED_AREA: 1200, YEAR_BUILT: 1955, TOTAL_PROP_VALUE: 150000, PKG_SALE_DATE: Date.UTC(2019, 4, 30), PKG_SALE_PRICE: 85000, LAND_CLASS: "TEST CLASS" };
    expect(arcCountyParcel(G, r)).toMatchObject({ parcelId: "0000001", address: "100 TEST ST", zip: "12345", owner: "TEST HOLDINGS LLC", mailing: "9 SAMPLE RD, TAMPA, FL, 12346", ownerState: "FL", improved: true, yearBuilt: 1955, lastSaleDate: "2019-05-30", lastSalePrice: 85000, market: "nc-guilford", marketState: "NC", propertyClass: "RESIDENTIAL" });
    // a direction before the street is kept; a placeholder sale date (1900) and a $0 price are not sales
    expect(arcCountyParcel(G, { ...r, PHYADDR_DIR_PFX: "N" })?.address).toBe("100 N TEST ST");
    expect(arcCountyParcel(G, { ...r, PKG_SALE_DATE: Date.UTC(1900, 0, 1), PKG_SALE_PRICE: 0 })).toMatchObject({ lastSaleDate: null, lastSalePrice: null });
    // a row with no ZIP never becomes a lead (the server is asked to leave those out too)
    expect(arcCountyParcel(G, { ...r, PHYADDR_ZIP: "" })).toBeNull();
    expect(new URL(arcCountyPageUrl(G, 2000)).searchParams.get("where")).toBe("(HEATED_AREA>0 AND BEDROOMS>0 AND PROPERTY_OWNER IS NOT NULL AND PHYADDR_STR IS NOT NULL AND PHYADDR_ZIP IS NOT NULL) AND OBJECTID > 2000");
    const S = ARC_COUNTIES.find((c) => c.id === "nc-statewide")!;
    expect(S.where?.startsWith("(cntyname IS NULL OR cntyname<>'Guilford') AND ")).toBe(true);
    // Guilford's sale price is a deed package price that can span parcels: never read as house sales
    expect((ARC_SALES as readonly string[]).includes("nc-guilford")).toBe(false);
  });
  it("Tennessee: Montgomery County (Clarksville) takes each house's ZIP from owner-occupied homes on its street", () => {
    const M = ARC_COUNTIES.find((c) => c.id === "tn-montgomery")!;
    const r = (o: Record<string, unknown>) => ({ objectid: 1, gislink: "TST001", propertyaddress: "100 TEST ST", propertycity: "TESTVILLE", owner: "TEST OWNER", owner2: "", mailingaddress: "100 TEST ST", mailcity: "TESTVILLE", mailstate: "TN", mailzip: "37040", landusedesc: "TEST USE", ...o });
    const away = { mailingaddress: "9 SAMPLE RD", mailcity: "TAMPA", mailstate: "FL", mailzip: "33601" };
    const out = arcCountyLeads(M, [r({}), r({ objectid: 2, gislink: "TST002", propertyaddress: "102 TEST ST", owner: "TEST HOLDINGS LLC", ...away }), r({ objectid: 3, gislink: "TST003", propertyaddress: "5 OTHER RD", owner: "SECOND TEST LLC", ...away })], at);
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ parcelId: "TST002", address: "102 TEST ST", zip: "37040", owner: "TEST HOLDINGS LLC", mailing: "9 SAMPLE RD, TAMPA, FL, 33601", ownerState: "FL", market: "tn-montgomery", marketState: "TN", propertyClass: "" });
    // a second owner is joined; the sale date is a text column: read when it is a full date, never guessed when it isn't
    const p = (o: Record<string, unknown>) => arcCountyParcel(M, { ...r({ ...away, zip: undefined }), propertyaddress: "100 TEST ST 37040", ...o });
    expect(p({ owner2: "SECOND TEST OWNER" })?.owner).toBe("TEST OWNER & SECOND TEST OWNER");
    expect(p({ salesdate: "20190530", salesprice: 85000 })).toMatchObject({ lastSaleDate: "2019-05-30", lastSalePrice: 85000 });
    expect(p({ salesdate: "05/30/2019" })?.lastSaleDate).toBe("2019-05-30");
    expect(p({ salesdate: "MAY-19" })?.lastSaleDate).toBeNull();
    expect(new URL(arcCountyPageUrl(M, 2000)).searchParams.get("where")).toBe("(bldgmktvalue>0 AND owner IS NOT NULL AND propertyaddress IS NOT NULL) AND objectid > 2000");
  });
  it("Alabama: Montgomery County reads the 2026 roll, trims padded ZIPs and classes, and keeps one name when both owner columns repeat it", () => {
    const M = ARC_COUNTIES.find((c) => c.id === "al-montgomery")!;
    expect(new URL(arcCountyPageUrl(M, 2000)).searchParams.get("where")).toBe("(TotalImpValue>0 AND OwnerName IS NOT NULL) AND OBJECTID > 2000");
    expect(ARC_SALES as readonly string[]).not.toContain("al-montgomery");
    const r = (o: Record<string, unknown> = {}) => ({ OBJECTID: 5, ParcelNo: "00 00 00 0 000 000.000", PropertyAddr1: "100 TEST ST", PropertyZip: "12345              ", OwnerName: "TEST HOLDINGS LLC", OwnerName2: "TEST HOLDINGS LLC", MailAddress1: "9 SAMPLE RD", MailAddress2: "", MailCity: "TESTVILLE", MailState: "GA", MailZip: "12346", TotalValue: 90000, AssessmentClass: "2                  ", ...o });
    expect(arcCountyParcel(M, r())).toMatchObject({ parcelId: "00 00 00 0 000 000.000", address: "100 TEST ST", zip: "12345", owner: "TEST HOLDINGS LLC", mailing: "9 SAMPLE RD, TESTVILLE, GA, 12346", ownerState: "GA", use: "2", propertyClass: "", lastSaleDate: null, lastSalePrice: null, market: "al-montgomery", marketState: "AL" });
    // a second owner is joined; a blank mailing street still gives the state; a blank site ZIP is not a lead
    expect(arcCountyParcel(M, r({ OwnerName2: "TEST OWNER" }))?.owner).toBe("TEST HOLDINGS LLC & TEST OWNER");
    expect(arcCountyParcel(M, r({ MailAddress1: "", MailAddress2: "" }))?.ownerState).toBe("GA");
    expect(arcCountyParcel(M, r({ PropertyZip: "                   " }))).toBeNull();
    // an owner who gets mail at the house is not an absentee lead
    const home = r({ OBJECTID: 6, ParcelNo: "00 00 00 0 000 001.000", PropertyAddr1: "200 TEST AVE", OwnerName: "TEST OWNER 2", OwnerName2: "", MailAddress1: "200 TEST AVE", MailCity: "TESTVILLE", MailState: "AL", MailZip: "12345", AssessmentClass: "3                  " });
    expect(arcCountyLeads(M, [r(), home], at).map((l) => l.parcelId)).toEqual(["00 00 00 0 000 000.000"]);
  });
  it("Virginia: City of Roanoke has no site ZIP, so it takes the ZIP from owner-occupied homes on the street in the same neighborhood", () => {
    const M = ARC_COUNTIES.find((c) => c.id === "va-roanoke")!;
    expect(new URL(arcCountyPageUrl(M, 5000)).searchParams.get("where")).toBe("(PROPERTYDE IN ('200-SingleFamily','Multi-Family Duplex') AND OWNER IS NOT NULL AND LOCADDR IS NOT NULL) AND OBJECTID > 5000");
    expect(new URL(arcCountyPageUrl(M, 0)).searchParams.get("outFields")).toContain("NEIGHBORHO");
    expect(ARC_SALES as readonly string[]).not.toContain("va-roanoke");
    // SQFT on this layer is land area: never read as a house size
    expect(M.fields.sqft).toBeUndefined();
    const r = (o: Record<string, unknown> = {}) => ({ OBJECTID: 1, TAXID: "0000001", LOCADDR: "100 TEST ST SW", OWNER: "TEST OWNER", OWNER2: "", OWNERADDR1: "100 TEST ST SW", MAILCITY: "TESTVILLE", MAILSTATE: "VA", MAINZIPCOD: "12345", NEIGHBORHO: 101, TOTALVAL1: 150000, SALEDATE1: Date.parse("2019-05-30"), SALEAMT1: 85000, PROPERTYDE: "200-SingleFamily", LOCZIP: null, ...o });
    const away = { MAILCITY: "SAMPLETON", MAILSTATE: "NC", MAINZIPCOD: "12346-1234", SALEDATE1: Date.parse("2004-03-15"), SALEAMT1: 41000 };
    const rows = [
      r(), r({ OBJECTID: 2, TAXID: "0000002", LOCADDR: "104 TEST ST SW", OWNERADDR1: "104 TEST ST SW", OWNER: "TEST OWNER 2" }),
      r({ OBJECTID: 3, TAXID: "0000003", LOCADDR: "102 TEST ST SW", OWNER: "TEST HOLDINGS LLC", OWNER2: "SECOND TEST OWNER", OWNERADDR1: "9 SAMPLE RD", PROPERTYDE: "Multi-Family Duplex", ...away }),
      // same street, other neighborhood: no owner-occupied home there says its ZIP, so it is skipped, never guessed
      r({ OBJECTID: 4, TAXID: "0000004", LOCADDR: "900 TEST ST SW", OWNER: "OTHER TEST LLC", OWNERADDR1: "9 SAMPLE RD", NEIGHBORHO: 202, ...away }),
      // a post office box mailing in another state still reads its state
      r({ OBJECTID: 5, TAXID: "0000005", LOCADDR: "106 TEST ST SW", OWNER: "THIRD TEST LLC", OWNERADDR1: "PO BOX 123", ...away }),
    ];
    const out = arcCountyLeads(M, rows, at);
    expect(out.map((l) => l.parcelId)).toEqual(["0000003", "0000005"]);
    expect(out[0]).toMatchObject({ address: "102 TEST ST SW", zip: "12345", owner: "TEST HOLDINGS LLC & SECOND TEST OWNER", mailing: "9 SAMPLE RD, SAMPLETON, NC, 12346-1234", ownerState: "NC", use: "Multi-Family Duplex", lastSaleDate: "2004-03-15", lastSalePrice: 41000, market: "va-roanoke", marketState: "VA" });
    expect(out[1]).toMatchObject({ zip: "12345", ownerState: "NC" });
  });
  it("every configured layer is well formed and listed once", () => {
    expect(new Set(ARC_COUNTIES.map((c) => c.id)).size).toBe(ARC_COUNTIES.length);
    for (const c of ARC_COUNTIES) {
      expect(c.id, c.id).toMatch(new RegExp(`^${c.state.toLowerCase()}-[a-z0-9-]+$`));
      expect(c.layer, c.id).toMatch(/^https:\/\/.+\/(Feature|Map)Server\/\d+$/);
      expect(c.fields.mail.length, c.id).toBeGreaterThan(0);
      expect(c.checked, c.id).toMatch(/^2026-\d\d-\d\d$/);
    }
  });
});
