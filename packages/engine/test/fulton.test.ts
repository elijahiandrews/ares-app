import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ATLAS_LOADS, advance } from "../src/atlasLoad";
import { boxFromProfile } from "../src/agents";
import { autoMarketById, autoMarketFor } from "../src/autoValues";
import { FULTON_PAGES, FULTON_ZIPS, fultonParcelId, fultonSales, fultonSize, type FultonRow } from "../src/sources/fulton";
import { valueHouses, valueTyped } from "../../../supabase/functions/_shared/autoValues";
import { findTypedHouse } from "../../../supabase/functions/_shared/findHouse";
import { marketSource } from "../../../supabase/functions/_shared/markets";

const m = autoMarketById("ga-fulton", new Date("2026-12-28"))!, now = new Date("2026-12-28T12:00:00Z"), src = ATLAS_LOADS.find((s) => s.id === "ga-fulton-sales")!;
const row = (i: number, o: Partial<{ price: number; day: string }> = {}): FultonRow => [`14 0000000000${i + 10}`, `${i + 1} TEST ST`, "30318", o.day ?? `2025-${String(1 + (i % 12)).padStart(2, "0")}-15`, o.price ?? 300_000 + (i % 5) * 4_000, 1500, 1950, 33.79, -84.43];

describe("Fulton County's sales file", () => {
  it("the pages in the repo are whole: right columns, no names, nothing older or newer than the report", () => {
    let n = 0;
    const seen = new Set<string>();
    for (let i = 0; i < FULTON_PAGES; i++) for (const r of JSON.parse(readFileSync(resolve(__dirname, `../../../data/ga-fulton-sales/${i}.json`), "utf8")) as FultonRow[]) {
      n++;
      if (r.length !== 9 || !/^\d+ \S/.test(r[1]) || !/^30\d{3}$/.test(r[2]) || r[3] < "2024-01-01" || r[3] > m.salesThrough! || r[4] < 20_000 || r[5] < 400 || r[5] > 10_000 || fultonParcelId(r[0]) !== r[0] || !(r[7] > 33 && r[7] < 35)) throw new Error(`bad row ${i}: ${JSON.stringify(r)}`);
      seen.add(`${r[0]}|${r[3]}|${r[4]}`);
    }
    expect(n).toBeGreaterThan(10_000);
    expect(seen.size).toBe(n);
  });
  it("loads page by page into market_sales, then rests", () => {
    const p = src.read([row(0)], "2026-12-28");
    expect(p.rows).toEqual([expect.objectContaining({ market: "ga-fulton", parcel_id: "14 000000000010", zip: "30318", price: 300_000, sqft: 1500, arms_length: true, buyer_business: false })]);
    let at = advance(undefined, src, 1, 1, undefined);
    for (let i = 1; i < FULTON_PAGES; i++) { expect(at.finished).toBeUndefined(); expect(at.offset).toBe(i); at = advance(at, src, 1, 1, undefined); }
    expect(at.finished).toBeTruthy();
  });
  it("writes a parcel number the county's way, however it came", () => {
    for (const s of ["17 0000  LL0000", "14 000000000010", "09F000000000000", "09F0000  LL0000"]) for (const v of [s, s.replace(/\s+/g, " "), s.replace(/\s/g, "")]) expect(fultonParcelId(v), v).toBe(s);
  });
  it("a size only from one building of one or two stories", () => {
    expect(fultonSize([{ AreaSqFt: 1200, Stories: 1, YearBuilt: "1950" }])).toEqual({ sqft: 1200, yearBuilt: 1950 });
    expect(fultonSize([{ AreaSqFt: 1000, Stories: 2 }, { AreaSqFt: 0, Stories: 1 }])).toEqual({ sqft: 2380, yearBuilt: null });
    for (const r of [[], [{ AreaSqFt: 1000, Stories: 3 }], [{ AreaSqFt: 1000 }], [{ AreaSqFt: 1000, Stories: 1 }, { AreaSqFt: 900, Stories: 1 }], [{ AreaSqFt: 90, Stories: 1 }]]) expect(fultonSize(r)).toBeNull();
  });
});

describe("valuing a Fulton house", () => {
  afterEach(() => vi.unstubAllGlobals());
  const table = src.read(Array.from({ length: 24 }, (_, i) => row(i)), "2026-12-28").rows;
  function world(o: { buildings?: Record<string, unknown>[]; parcels?: Record<string, unknown>[] } = {}) {
    const asked: string[] = [];
    vi.stubGlobal("Deno", { env: { get: (k: string) => (k === "SUPABASE_URL" ? "http://db" : "k") } });
    vi.stubGlobal("fetch", async (u: string) => {
      const url = new URL(String(u)), q = url.searchParams;
      asked.push(decodeURIComponent(String(u)).replace(/\+/g, " "));
      if (url.host === "db") return new Response(JSON.stringify(q.get("parcel_id") ? table.filter((r) => q.get("parcel_id")!.includes(`"${r.parcel_id}"`)) : q.get("sale_date") ? table : []));
      if (url.host.startsWith("geocoding")) return new Response(JSON.stringify({ result: { addressMatches: [{ coordinates: { x: -84.43, y: 33.79 }, addressComponents: { zip: "30318" } }] } }));
      const rows = url.pathname.includes("Structure_Footprints") ? o.buildings : o.parcels;
      return new Response(JSON.stringify({ features: (rows ?? []).map((attributes) => ({ attributes, centroid: { x: -84.43, y: 33.79 } })) }));
    });
    return asked;
  }
  const waiting = (id: string) => ({ parcel_id: id, address: "99 TEST ST", zip: "30318" });

  it("prices as of the last day on file, with the size from the building file", async () => {
    const asked = world({ buildings: [{ ParcelID: "17 0000  LL0000", AreaSqFt: 1500, Stories: 1, YearBuilt: "1950" }] });
    const r = (await valueHouses(m, [waiting("17 0000  LL0000")], boxFromProfile({}), [], Infinity, fetch, now)).get("17 0000  LL0000") as { a: { valuation: { highArv: number; lowArv: number }; buyers: unknown[] } };
    expect(r.a.valuation.highArv).toBeGreaterThan(290_000);
    expect(r.a.valuation.highArv).toBeLessThan(330_000);
    expect(r.a.valuation.lowArv).toBeLessThanOrEqual(r.a.valuation.highArv * 0.86);
    expect(r.a.buyers).toEqual([]);
    // two years back from the report's last day, not from today
    expect(asked.find((x) => x.includes("sale_date=gte."))).toContain("sale_date=gte.2023-12-31");
  });
  it("a house that sold uses the assessor's size and isn't its own comp", async () => {
    const asked = world();
    expect((await valueHouses(m, [waiting("14 000000000010")], boxFromProfile({}), [], Infinity, fetch, now)).get("14 000000000010")).toHaveProperty("a");
    expect(asked.some((x) => x.includes("Structure_Footprints"))).toBe(false);
  });
  it("finds a typed house in the digest, then its size", async () => {
    world({ parcels: [{ ParcelID: "17 0000  LL0000", Address: "99 TEST ST" }], buildings: [{ ParcelID: "17 0000  LL0000", AreaSqFt: 700, Stories: 2, YearBuilt: "1990" }] });
    const h = (await findTypedHouse(m, "99 Test St, Atlanta, GA 30318", "30318"))!;
    expect(h).toMatchObject({ parcelId: "17 0000  LL0000", zip: "30318", sqft: 1666 });
    expect((await valueTyped(m, h, boxFromProfile({}), [], now)).valuation.highArv).toBeGreaterThan(0);
  });
  it("the database files its values under the same ZIPs", () => {
    const sql = readFileSync(resolve(__dirname, "../../../supabase/migrations/0077_fulton_market.sql"), "utf8");
    expect(sql.match(/p_zip in \(([^)]*)\) then 'ga-fulton'/)![1].match(/\d{5}/g)).toEqual(FULTON_ZIPS);
  });
  it("only in its own ZIPs, only until the sales are older than was tested", () => {
    for (const z of FULTON_ZIPS) expect(autoMarketFor(z, now)?.id, z).toBe("ga-fulton");
    for (const z of ["30307", "30316", "30324", "30032"]) expect(autoMarketFor(z, now), z).toBeNull();
    expect(autoMarketFor("30318", new Date("2027-07-05"))).toBeNull();
    expect(autoMarketById("ga-fulton", new Date("2027-07-05"))).toBeNull();
    expect(marketSource("ga-fulton")).toMatch(/through 2025-12-31/);
  });
});
