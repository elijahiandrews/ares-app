import { describe, expect, it } from "vitest";
import { coverageFor } from "../src/coverage";
import {
  cityStateZip, flag, illinoisParcels, lakeParcel, mydecConditions, mydecHomeSales, mydecPageUrl, mydecToSales,
  nextSodaOffset, readAllIllinoisParcels, readAllMyDec, winnebagoParcel,
} from "../src/sources/illinois";

// Synthetic fixtures: no real names, addresses, PINs or document numbers.
const dec = (o: Record<string, any> = {}) => ({
  declaration_id: "100", status: "Deed Recorded", document_number: "D-0001", date_recorded: "2026-11-02T00:00:00.000",
  line_1_county: "Winnebago", line_1_street: "100 SAMPLE ST", line_1_zip_code: "611090000", line_1_primary_pin: "00-00-000-001",
  line_2_total_parcels: "1", line_6_principal_residence: false, line_8_current_use: "B", line_9_major_remodeling: false,
  line_9_new_construction: false, line_11_full_consideration: "152000", line_13_net_consideration: "150000",
  buyer_name: "SAMPLE HOLDINGS LLC", seller_name: "SAMPLE SELLER A",
  ...Object.fromEntries("abcdefghijklmnopqr".split("").map((c) => [`line_10${c}`, false])),
  ...o,
});

describe("Illinois MyDec sales", () => {
  it("maps price (Line 13), 5-digit ZIP, PIN, use and buyer signal", () => {
    const [s] = mydecToSales([dec()]);
    expect(s).toMatchObject({
      address: "100 SAMPLE ST", zip: "61109", price: 150000, saleDate: "2026-11-02", parcelId: "0000000001",
      armsLength: true, use: "B", parcels: 1, buyerHome: false, condition: "unknown", county: "Winnebago",
      buyer: "SAMPLE HOLDINGS LLC", conditions: [], distress: false,
    });
  });

  it("falls back to Line 11 when Line 13 is empty", () => {
    expect(mydecToSales([dec({ line_13_net_consideration: "" })])[0].price).toBe(152000);
  });

  it("marks any Line 10 condition non-market; short sale and REO are distress", () => {
    const [rel] = mydecToSales([dec({ line_10a: true })]);
    expect(rel.armsLength).toBe(false);
    expect(rel.distress).toBe(false);
    const [reo] = mydecToSales([dec({ document_number: "D-2", line_10h: "true" })]);
    expect(reo).toMatchObject({ armsLength: false, distress: true, conditions: ["line_10h"] });
    expect(mydecConditions(dec({ line_10g_short_sale: "Y" }))).toEqual(["line_10g"]);
  });

  it("counts a multi-parcel declaration once and keeps it out of comps", () => {
    const s = mydecToSales([dec({ line_2_total_parcels: "3" })]);
    expect(s).toHaveLength(1);
    expect(s[0]).toMatchObject({ parcels: 3, armsLength: false });
  });

  it("keeps one row per document number (latest declaration wins)", () => {
    const s = mydecToSales([dec(), dec({ declaration_id: "101", line_13_net_consideration: "149000" })]);
    expect(s).toHaveLength(1);
    expect(s[0].price).toBe(149000);
  });

  it("drops unrecorded, no-use, $0 rows; flags nominal prices; remodel = renovated", () => {
    const s = mydecToSales([
      dec({ document_number: "A", status: "Pending" }),
      dec({ document_number: "B", line_8_current_use: "" }),
      dec({ document_number: "C", line_11_full_consideration: "0", line_13_net_consideration: "0" }),
      dec({ document_number: "D", line_13_net_consideration: "5000" }),
      dec({ document_number: "E", line_9_major_remodeling: "Y" }),
    ]);
    expect(s.map((x) => x.documentNumber)).toEqual(["D", "E"]);
    expect(s[0].armsLength).toBe(false);
    expect(s[1]).toMatchObject({ condition: "renovated", remodeled: true });
  });

  it("homes only: residence, mobile home, 2–6 units", () => {
    const s = mydecHomeSales([dec({ document_number: "1" }), dec({ document_number: "2", line_8_current_use: "D" }), dec({ document_number: "3", line_8_current_use: "F" })]);
    expect(s.map((x) => x.use)).toEqual(["B", "D"]);
  });

  it("builds a county + date page URL ordered by :id and pages by rows returned", async () => {
    const u = new URL(mydecPageUrl("St. Clair", "2025-01-01", 2000)).searchParams.toString().replace(/\+/g, " ");
    expect(decodeURIComponent(u)).toContain("upper(line_1_county) = 'ST. CLAIR'");
    expect(decodeURIComponent(u)).toContain("date_recorded >= '2025-01-01T00:00:00'");
    expect(decodeURIComponent(u)).toContain("$order=:id");
    expect(decodeURIComponent(u)).toContain("$offset=2000");
    expect(nextSodaOffset(0, 1000, 1000)).toBe(1000);
    expect(nextSodaOffset(1000, 400, 1000)).toBeNull();
    expect(nextSodaOffset(1000, 0, 1000)).toBeNull();
    const pages = [Array.from({ length: 1000 }, (_, i) => dec({ document_number: `P${i}` })), [dec({ document_number: "LAST" })]];
    const seen: string[] = [];
    const rows = await readAllMyDec("Lake", "2025-01-01", async (url) => { seen.push(url); return pages.shift() ?? []; });
    expect(rows).toHaveLength(1001);
    expect(seen).toHaveLength(2);
  });

  it("reads Socrata checkbox spellings", () => {
    expect([true, "true", "Y", "1", "X"].every(flag)).toBe(true);
    expect([false, "false", "N", "0", "", null].some(flag)).toBe(false);
  });
});

describe("Illinois parcels: Lake and Winnebago", () => {
  it("maps a Lake parcel from situs and taxpayer parts", () => {
    const p = lakeParcel({
      attributes: {
        pin: "0000000002", situs_addr: "200 EXAMPLE AVE", situs_ad_1: "TESTVILLE", situs_ad_4: "60085",
        taxpayer_n: "SAMPLE OWNER B", taxpayer_a: "1 TEST WAY", taxpayer_1: "OTHERTOWN WI 53000",
      },
      centroid: { x: -87.8, y: 42.3 },
    })!;
    expect(p).toMatchObject({
      parcelId: "0000000002", address: "200 EXAMPLE AVE", zip: "60085", owner: "SAMPLE OWNER B",
      mailing: "1 TEST WAY, OTHERTOWN WI 53000", ownerState: "WI", market: "il-lake", marketState: "IL", lat: 42.3, lng: -87.8,
    });
  });

  it("drops Winnebago OptOut rows and maps the rest", () => {
    const base = {
      PIN: "00-00-000-003", SiteAddress: "300 SAMPLE RD", SiteZip: "61101", OwnerName: "SAMPLE TRUST",
      OwnerAddress: "3 TEST LN", OwnerCity: "TESTVILLE", OwnerState: "il", OwnerZip: "61101-0000", OptOut: "N",
    };
    expect(winnebagoParcel({ attributes: { ...base, OptOut: "Y" } })).toBeNull();
    expect(winnebagoParcel({ attributes: base })).toMatchObject({
      parcelId: "0000000003", address: "300 SAMPLE RD", zip: "61101", owner: "SAMPLE TRUST",
      mailing: "3 TEST LN, TESTVILLE, IL, 61101", ownerState: "IL", market: "il-winnebago",
    });
    const list = illinoisParcels("winnebago", [{ attributes: base }, { attributes: base }, { attributes: { ...base, PIN: "4", OptOut: 1 } }]);
    expect(list).toHaveLength(1);
  });

  it("skips rows with no PIN or owner", () => {
    expect(lakeParcel({ attributes: { pin: "", taxpayer_n: "X" } })).toBeNull();
    expect(lakeParcel({ attributes: { pin: "5", taxpayer_n: "" } })).toBeNull();
  });

  it("reads city/state/ZIP endings", () => {
    expect(cityStateZip("1 A ST, SOMEWHERE, IL 60000-1234")).toEqual({ state: "IL", zip: "60000" });
    expect(cityStateZip("no state here")).toEqual({ state: null, zip: "" });
  });

  it("pages ArcGIS by rows returned past a short server page", async () => {
    const f = (i: number) => ({ attributes: { pin: String(i), taxpayer_n: "SAMPLE" } });
    const pages = [
      { features: Array.from({ length: 1000 }, (_, i) => f(i)), exceededTransferLimit: true },
      { features: [f(5000)], exceededTransferLimit: false },
    ];
    const urls: string[] = [];
    const all = await readAllIllinoisParcels("lake", async (u) => { urls.push(u); return pages.shift() ?? { features: [] }; });
    expect(all).toHaveLength(1001);
    expect(urls[1]).toContain("resultOffset=1000");
  });

  it("coverage still says Illinois has statewide prices without sizes", () => {
    expect(coverageFor("61109").state).toBe("IL");
  });
});
