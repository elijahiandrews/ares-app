import { afterEach, describe, expect, it, vi } from "vitest";
import { AUTO_MARKETS, autoMarketById, autoMarketFor } from "../src/autoValues";
import { ARC_COUNTIES } from "../src/sources/arcCounties";
import { LOOKUP_LAYERS } from "../src/sources/lookupLayers";
import { findTypedHouse, placeAddress, withZip } from "../../../supabase/functions/_shared/findHouse";
import { marketIdForZip, marketSource } from "../../../supabase/functions/_shared/markets";

type Answer = unknown | (() => never);
/** Stands in for the database, the geocoder and the county layer; made-up houses only. */
function world(o: { geo?: Answer; layer?: (q: URLSearchParams) => unknown; db?: (table: string, q: URLSearchParams) => unknown[] }) {
  const asked: { host: string; q: URLSearchParams }[] = [];
  const f = vi.fn(async (u: string) => {
    const url = new URL(String(u));
    asked.push({ host: url.host, q: url.searchParams });
    if (url.host === "db") return new Response(JSON.stringify(o.db?.(url.pathname.split("/").pop()!, url.searchParams) ?? []));
    if (url.host.startsWith("geocoding")) return new Response(JSON.stringify({ result: { addressMatches: typeof o.geo === "function" ? (o.geo as () => never)() : o.geo ?? [] } }));
    return new Response(JSON.stringify(o.layer?.(url.searchParams) ?? { features: [] }));
  });
  vi.stubGlobal("fetch", f);
  vi.stubGlobal("Deno", { env: { get: (k: string) => (k === "SUPABASE_URL" ? "http://db" : "k") } });
  return asked;
}
const geo = (zip: string) => ({ coordinates: { x: -82.5, y: 27.9 }, addressComponents: { zip } });
const fl = autoMarketById("fl-statewide")!, md = autoMarketById("md-statewide")!, nj = autoMarketById("nj-statewide")!, ct = autoMarketById("ct-statewide")!;
const flRow = (id: string, address: string, zip = 33999, sqft = 1200) => ({ attributes: { STATE_PAR_: id, PHY_ADDR1: address, PHY_ZIPCD: zip, TOT_LVG_AR: sqft, ACT_YR_BLT: 1960 }, centroid: { x: -82.5, y: 27.9 } });

describe("a typed address in a graded state", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("every place searched this way has a real layer, and a ZIP leads to it", () => {
    for (const m of AUTO_MARKETS.filter((x) => x.find && x.find.by !== "roll")) {
      const c = [...ARC_COUNTIES, ...LOOKUP_LAYERS].find((x) => x.id === m.find!.layer);
      expect(c, m.id).toBeTruthy();
      expect(typeof c!.fields.address, m.id).toBe("string");
      if (m.find!.by === "zip") expect(c!.fields.zip, m.id).toBeTruthy();
      expect(marketSource(m.id)).toContain(m.source);
    }
    expect(["33610", "21224", "08753", "06514", "23692", "60629"].map(marketIdForZip)).toEqual(["fl-statewide", "md-statewide", "nj-statewide", "ct-statewide", "va-york", "cook"]);
    expect(marketIdForZip("77002")).toBeNull();
    expect(autoMarketFor("23220")).toBeNull(); // Richmond, VA isn't York
  });

  it("Florida: placed on the map first, then only the record that says what was typed", async () => {
    const asked = world({ geo: [geo("33999")], layer: () => ({ features: [flRow("B", "12 TEST AVE"), flRow("A", "12 TEST ST"), flRow("C", "12 OTHER ST")] }) });
    const h = await findTypedHouse(fl, "12 Test Street, Tampa, FL 33999", "33999");
    expect(h).toMatchObject({ parcelId: "A", sqft: 1200, zip: "33999", location: { lat: 27.9, lng: -82.5 } });
    const q = asked.find((x) => x.host.includes("arcgis"))!.q;
    expect(q.get("outSR")).toBe("4326"); // these layers refuse the search without it
    expect(q.get("where")).toBe("(DOR_UC='001') AND PHY_ADDR1 LIKE '12 %'");
  });
  it("a near miss is not the house", async () => {
    world({ geo: [geo("33999")], layer: () => ({ features: [flRow("B", "12 TESTER ST"), flRow("C", "14 TEST ST")] }) });
    expect(await findTypedHouse(fl, "12 Test St, FL 33999", "33999")).toBeNull();
  });
  it("Maryland: by ZIP and number, and the map only when that finds nothing", async () => {
    const row = { attributes: { ACCTID: "M1", ADDRESS: "7 TEST RD", ZIPCODE: "21999", SQFTSTRC: 900, YEARBLT: "1950" }, geometry: { x: -76.5, y: 39.2 } };
    const first = world({ layer: () => ({ features: [row] }) });
    expect((await findTypedHouse(md, "7 Test Rd, MD 21999", "21999"))?.parcelId).toBe("M1");
    expect(first).toHaveLength(1);
    const second = world({ geo: [geo("21999")], layer: (q) => ({ features: q.get("geometry") ? [row] : [] }) });
    expect((await findTypedHouse(md, "7 Test Rd, MD 21999", "21999"))?.parcelId).toBe("M1");
    expect(second.some((x) => x.host.startsWith("geocoding"))).toBe(true);
  });
  it("Connecticut: a house filed number last is found", async () => {
    world({ layer: () => ({ features: [{ attributes: { CAMA_Link: "K", Location: "TEST ST 011", ZIP_CODE: "06999", Living_Area: 1000, AYB: 1920 } }] }) });
    expect((await findTypedHouse(ct, "11 Test St, CT 06999", "06999"))?.parcelId).toBe("K");
  });
  it("New Jersey: the size comes from the house's own sale, and stays unknown without one", async () => {
    const layer = () => ({ features: [{ attributes: { PAMS_PIN: "1508_1_2", PROP_LOC: "1 TEST CT", YR_CONSTR: 1970 } }] });
    world({ geo: [geo("08999")], layer, db: () => [{ parcel_id: "1508_1_2", sqft: 1500, facts: { yearBuilt: 1970 }, lat: null, lng: null }] });
    expect(await findTypedHouse(nj, "1 Test Ct, NJ 08999", "08999")).toMatchObject({ parcelId: "1508_1_2", sqft: 1500, zip: "08999" });
    world({ geo: [geo("08999")], layer });
    expect((await findTypedHouse(nj, "1 Test Ct, NJ 08999", "08999"))?.sqft).toBeNull();
  });
  it("a service that's down is an error, not a missing house, unless its own sale is on file", async () => {
    const down = () => ({ error: { code: 400 } });
    world({ geo: [geo("33999")], layer: down });
    await expect(findTypedHouse(fl, "12 Test St, FL 33999", "33999")).rejects.toThrow(/county service/);
    const sold = { market: "fl-statewide", parcel_id: "A", address: "12 TEST ST", zip: "33999", sale_date: "2026-05-01", price: 200000, sqft: 1200, lat: null, lng: null, arms_length: true, buyer_business: false, seller_business: false, facts: { style: "SINGLE FAMILY" } };
    world({ geo: [geo("33999")], layer: down, db: () => [sold] });
    expect((await findTypedHouse(fl, "12 Test St, FL 33999", "33999"))?.parcelId).toBe("A");
    world({ geo: [geo("33999")], layer: down, db: () => [{ ...sold, facts: { style: "CONDOMINIUM" } }] });
    await expect(findTypedHouse(fl, "12 Test St, FL 33999", "33999")).rejects.toThrow();
  });
  it("a ZIP is added only when there is one answer", async () => {
    world({ geo: [geo("33999")] });
    expect(await withZip("12 Test St, Tampa, FL")).toBe("12 Test St, Tampa, FL 33999");
    expect(await withZip("12 Test St")).toBe("12 Test St");
    expect(await withZip("12 Test St, Tampa, FL 33998")).toBe("12 Test St, Tampa, FL 33998");
    world({ geo: [geo("33999"), geo("33998")] });
    expect(await withZip("12 Test St, Tampa, FL")).toBe("12 Test St, Tampa, FL");
    world({ geo: [geo("33998")] });
    expect(await placeAddress("12 Test St, FL 33999", "33999")).toBeNull();
  });
});
