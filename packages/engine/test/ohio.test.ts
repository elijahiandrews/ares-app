import { describe, expect, it } from "vitest";
import {
  cityStateZipState, franklinParcel, franklinParcelPageUrl, franklinParcels, ohioResidential, readAllOhio,
  starkDistress, starkFeaturesToSales, starkPending, starkSalesPageUrl, starkToSales, OHIO_PAGE,
} from "../src/sources/ohio";

// Synthetic fixtures: no real names, addresses or parcel ids.
const fr = (o: Record<string, any> = {}) => ({
  attributes: {
    PARCELID: "000-000001-00", SITEADDRESS: "100 SAMPLE ST", ZIPCD: "43200", OWNERNME1: "SAMPLE HOLDINGS LLC", OWNERNME2: "",
    MAILNME1: "1 TEST WAY", MAILNME2: "OTHERTOWN, FL 33000-1234", PSTLADDRES: "PO BOX 1 SERVICERVILLE TX 75000", PSTLCITYSTZIP: "SERVICERVILLE TX 75000",
    CLASSCD: "R", USECD: "510", USEDSCRP: "ONE-FAMILY DWLG ON PLATTED LOT", OWNEROCCUPIED: "N", HOMSTD: "N", RENTAL: "Y",
    RESFLRAREA: 1240, RESYRBLT: 1925, BEDRMS: 3, BATHS: 1, COND: "AVERAGE", GRADE: "C", APPRTOT: 140000, APPRLAND: 30000,
    ACRES: 0.12, SALEDATE: Date.UTC(2024, 4, 14), SALEPRICE: 95000, X: -82.99, Y: 39.96, ...o,
  },
});

describe("Ohio: Franklin parcels", () => {
  it("maps owner, mailing, flags, size and last sale", () => {
    const p = franklinParcel(fr())!;
    expect(p).toMatchObject({
      parcelId: "000-000001-00", address: "100 SAMPLE ST", zip: "43200", owner: "SAMPLE HOLDINGS LLC",
      careOf: null, mailing: "1 TEST WAY, OTHERTOWN, FL 33000-1234", ownerState: "FL",
      propertyClass: "RESIDENTIAL", improved: true, ownerOccupied: false, homestead: false, rental: true,
      livingSqft: 1240, yearBuilt: 1925, beds: 3, baths: 1, condition: "AVERAGE", grade: "C",
      assessed: 140000, landValue: 30000, lastSaleDate: "2024-05-14", lastSalePrice: 95000,
      lat: 39.96, lng: -82.99, market: "oh-franklin", marketState: "OH",
    });
  });
  it("joins several owners and keeps initials as published", () => {
    expect(franklinParcel(fr({ OWNERNME1: "J D", OWNERNME2: "SAMPLE TRUST" }))!.owner).toBe("J D & SAMPLE TRUST");
  });
  it("drops rows with no owner or id; filters residential; one row per parcel", () => {
    expect(franklinParcel(fr({ OWNERNME1: "" }))).toBeNull();
    expect(franklinParcel(fr({ PARCELID: "" }))).toBeNull();
    const rows = [fr(), fr(), fr({ PARCELID: "000-000002-00", USECD: "400", CLASSCD: "C" }), fr({ PARCELID: "000-000003-00", USECD: "500", RESFLRAREA: null })];
    const res = franklinParcels(rows);
    expect(res.map((p) => p.parcelId)).toEqual(["000-000001-00", "000-000003-00"]);
    expect(res[1].improved).toBe(false);
    expect(franklinParcels(rows, false)).toHaveLength(3);
  });
  it("ignores state-plane X/Y instead of guessing", () => {
    const p = franklinParcel(fr({ X: 1820000, Y: 720000 }))!;
    expect(p.lat).toBeNull();
    expect(p.lng).toBeNull();
  });
  it("asks for 3,000 rows a page by OBJECTID", () => {
    const u = new URL(franklinParcelPageUrl(6000));
    expect(u.searchParams.get("resultOffset")).toBe("6000");
    expect(u.searchParams.get("resultRecordCount")).toBe(String(OHIO_PAGE.franklin));
    expect(u.searchParams.get("orderByFields")).toBe("OBJECTID");
  });
  it("reads land use and mailing state", () => {
    expect(ohioResidential("510")).toBe(true);
    expect(ohioResidential("401")).toBe(false);
    expect(cityStateZipState("COLUMBUS, OH 43215")).toBe("OH");
    expect(cityStateZipState("COLUMBUS OH 432151234")).toBe("OH");
    expect(cityStateZipState("")).toBeNull();
  });
});

const st = (o: Record<string, any> = {}) => ({
  PARID: "1000001", SITE_ADDRESS: "200 EXAMPLE AVE NW CANTON OH 44700", TRANSFER_DATE: Date.UTC(2026, 10, 3),
  FORMER_OWNER: "SAMPLE SELLER A", NEW_OWNER: "SAMPLE BUYER LLC", SALE_PRICE: 120000, NUMBER_OF_PARCELS: 1,
  ARMS_LENGTH: "Yes", INSTR_TYPE_DESC: "WARRANTY DEED", SALE_VALIDITY: "0-VALID SALE", SALE_TYPE: "LAND AND BUILDING",
  CONVEYANCE_NUMBER: "C-0001", INSTRUMENT_NUMBER: "I-0001", ...o,
});

describe("Ohio: Stark sales", () => {
  it("maps price, date, buyer, seller and ZIP; arm's length from the auditor", () => {
    const [s] = starkToSales([st()]);
    expect(s).toMatchObject({
      address: "200 EXAMPLE AVE NW CANTON OH 44700", zip: "44700", saleDate: "2026-11-03", price: 120000, sqft: null,
      buyer: "SAMPLE BUYER LLC", seller: "SAMPLE SELLER A", armsLength: true, parcelId: "1000001",
    });
  });
  it("drops $0 and non-market sales from comps", () => {
    expect(starkToSales([st({ SALE_PRICE: 0 })])).toHaveLength(0);
    expect(starkToSales([st({ ARMS_LENGTH: "No", CONVEYANCE_NUMBER: "C-2" })])[0].armsLength).toBe(false);
    expect(starkToSales([st({ SALE_PRICE: 5000 })])[0].armsLength).toBe(false);
  });
  it("counts a multi-parcel deed once and never as a comp", () => {
    const rows = [
      st({ PARID: "1000001", NUMBER_OF_PARCELS: 3, CONVEYANCE_NUMBER: "C-9" }),
      st({ PARID: "1000002", NUMBER_OF_PARCELS: 3, CONVEYANCE_NUMBER: "C-9" }),
      st({ PARID: "1000003", NUMBER_OF_PARCELS: 3, CONVEYANCE_NUMBER: "C-9" }),
    ];
    const out = starkToSales(rows);
    expect(out).toHaveLength(1);
    expect(out[0].armsLength).toBe(false);
    // no conveyance number: same date + price + buyer is one deed
    const noConv = rows.map((r) => ({ ...r, CONVEYANCE_NUMBER: "", INSTRUMENT_NUMBER: "", NUMBER_OF_PARCELS: null }));
    const out2 = starkToSales(noConv);
    expect(out2).toHaveLength(1);
    expect(out2[0].armsLength).toBe(false);
  });
  it("de-duplicates a parcel listed twice on one conveyance", () => {
    expect(starkToSales([st(), st()])).toHaveLength(1);
    expect(starkToSales([st(), st()])[0].armsLength).toBe(true);
  });
  it("pending sales count only when asked, and only on a market deed", () => {
    const pend = st({ ARMS_LENGTH: "", SALE_VALIDITY: "P-PENDING VALIDATION" });
    expect(starkPending(pend)).toBe(true);
    expect(starkToSales([pend])[0].armsLength).toBe(false);
    expect(starkToSales([pend], { includePending: true })[0].armsLength).toBe(true);
    expect(starkToSales([{ ...pend, INSTR_TYPE_DESC: "QUIT CLAIM DEED" }], { includePending: true })[0].armsLength).toBe(false);
    expect(starkToSales([{ ...pend, ARMS_LENGTH: "No" }], { includePending: true })[0].armsLength).toBe(false);
  });
  it("flags distress deeds as signals", () => {
    expect(starkDistress(st({ INSTR_TYPE_DESC: "SHERIFF'S DEED" }))).toBe(true);
    expect(starkDistress(st())).toBe(false);
  });
  it("takes centroids from features", () => {
    const [s] = starkFeaturesToSales([{ attributes: st(), centroid: { x: -81.4, y: 40.8 } }]);
    expect(s.lat).toBe(40.8);
    expect(s.lng).toBe(-81.4);
  });
  it("filters by date and price in the query", () => {
    const u = new URL(starkSalesPageUrl("2025-01-01", 2000));
    expect(u.searchParams.get("where")).toBe("TRANSFER_DATE >= DATE '2025-01-01' AND SALE_PRICE > 0");
    expect(u.searchParams.get("resultRecordCount")).toBe("2000");
  });
});

describe("Ohio: paging", () => {
  it("follows rows returned past a server cap and stops on a short page", async () => {
    const total = 4500;
    const seen: number[] = [];
    const all = await readAllOhio((o) => starkSalesPageUrl("2025-01-01", o, 2000), 2000, async (url) => {
      const off = Number(new URL(url).searchParams.get("resultOffset"));
      seen.push(off);
      const n = Math.max(0, Math.min(1000, total - off)); // server caps at 1,000 even when asked for 2,000
      return { features: Array.from({ length: n }, (_, i) => ({ attributes: { OBJECTID: off + i } })), exceededTransferLimit: off + n < total };
    });
    expect(all).toHaveLength(total);
    expect(seen).toEqual([0, 1000, 2000, 3000, 4000]);
  });
});
