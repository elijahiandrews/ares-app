import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { copiedSales, nearbySalesPageUrl, salesPageUrl, parcelCopyRow, parcelCopyUrl, saleCopyRow, salesCopyMonths, salesCopyUrl } from "../src/sources/detroit";
import { countyFetch } from "../../../supabase/functions/_shared/countyCache";
import { copyDetroit, detroitHouses, detroitParcel, detroitParcelById, detroitSales, detroitZipSales, forgetCopy } from "../../../supabase/functions/_shared/detroitCopy";

const NOW = "2026-12-29T12:00:00Z";
const parcels = [
  { parcel_id: "1.", address: "303 EXAMPLE", zip: "48299", sqft: 1200, year_built: 1920, lat: 42.4, lng: -83.1 },
  { parcel_id: "2.", address: "303 SAMPLE", zip: "48298", sqft: null, year_built: null, lat: null, lng: null },
];
const sale = { parcel_id: "1.", address: "303 EXAMPLE", sale_date: "2026-05-02", amt_sale_price: 90000, grantor: "ALPHA LLC", grantee: "A PERSON", term_of_sale: "03-ARM'S LENGTH", property_class_description: "RESIDENTIAL", zip_code: "48299", latitude: 42.4, longitude: -83.1, sqft: 1200, year_built: 1920, lot_sqft: 3000, style: "SINGLE FAMILY", on_file: true };
let calls: string[] = [];
const isCity = (u: string) => new URL(u, "http://db.test").hostname === "services2.arcgis.com";
const serve = (opts: { copied?: string | null; dbDown?: boolean; city?: (u: string) => unknown; job?: unknown } = {}) =>
  vi.stubGlobal("fetch", async (u: string, init?: { body?: string }) => {
    calls.push(u);
    const ok = (b: unknown) => new Response(JSON.stringify(b));
    if (isCity(u)) { const b = opts.city?.(u); if (b === undefined) throw new Error("timeout"); return ok(b); }
    if (opts.dbDown) return new Response("down", { status: 503 });
    if (u.includes("/detroit_copy?")) return ok(["parcels", "sales"].map((kind) => ({ kind, finished_at: opts.copied === undefined ? NOW : opts.copied })));
    if (u.includes("/detroit_parcels?")) { const id = new URL(u, "http://db.test").searchParams.get("parcel_id")?.slice(3); return ok(id ? parcels.filter((p) => p.parcel_id === id) : parcels); }
    if (u.includes("rpc/detroit_sales_for")) return ok([sale]);
    if (u.includes("rpc/detroit_copy_claim")) return ok(opts.job ?? null);
    if (u.includes("rpc/")) return ok({ ok: true, sent: init?.body });
    return ok([]);
  });
const cityAsked = () => calls.some(isCity);
beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"], now: new Date(NOW) }); forgetCopy(); calls = []; });
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

describe("Detroit from our own copy", () => {
  it("finds and prices a house with the city unreachable", async () => {
    serve();
    const c = countyFetch(100);
    const p = await detroitParcel("303 Example St, Detroit, MI 48299", c);
    expect(p).toMatchObject({ parcelId: "1.", sqft: 1200, location: { lat: 42.4, lng: -83.1 } });
    const { sales, asOf } = await detroitSales("48299", new Date(), c, p!.location);
    expect(sales[0]).toMatchObject({ price: 90000, sqft: 1200, armsLength: true, condition: "renovated", facts: { yearBuilt: 1920, lotSqft: 3000 } });
    expect(asOf).toBeNull();
    expect((await detroitHouses("303", c)).length).toBe(2);
    expect(cityAsked()).toBe(false);
  });
  it("never answers with a house in another ZIP, or one that isn't there", async () => {
    serve();
    expect(await detroitParcel("303 Example St, Detroit, MI 48298", countyFetch(100))).toBeNull();
    expect(await detroitParcel("303 Nowhere Blvd, Detroit", countyFetch(100))).toBeNull();
  });
  it("says how old the sales are once the copy is over 3 days old", async () => {
    serve({ copied: "2026-12-24T12:00:00Z" });
    expect((await detroitSales("48299", new Date(), countyFetch(100))).asOf).toBe("2026-12-24T12:00:00Z");
  });
  it("gives the agents a house by its parcel number, and the buyer scan its ZIP's sales, without the city", async () => {
    serve();
    const never = async () => { throw new Error("asked the city"); };
    expect(await detroitParcelById("1.", countyFetch(100))).toEqual(await detroitParcel("303 Example, 48299", countyFetch(100)));
    expect(await detroitParcelById("9.", countyFetch(100))).toBeNull();
    expect(await detroitZipSales("48299", "2024-12-29", never)).toEqual([sale]);
    expect(cityAsked()).toBe(false);
    forgetCopy();
    serve({ dbDown: true });
    expect(await detroitZipSales("48299", "2024-12-29", async () => [])).toEqual([]);
  });
  it("asks the city until the first full pass is in, and when our database is down", async () => {
    const city = () => ({ features: [{ attributes: { parcel_id: "7.", address: "303 EXAMPLE", zip_code: "48299", total_floor_area: 900, year_built: 1930 } }] });
    serve({ copied: null, city });
    expect((await detroitParcel("303 Example, 48299", countyFetch(100)))?.parcelId).toBe("7.");
    forgetCopy();
    serve({ dbDown: true, city });
    expect((await detroitParcel("303 Example, 48299", countyFetch(100)))?.parcelId).toBe("7.");
  });
});

describe("copying the files", () => {
  it("never filters the city's parcels by address", () => {
    expect(new URL(parcelCopyUrl(2000)).searchParams.get("where")).toBe("ObjectId BETWEEN 2001 AND 3000");
  });
  it("covers a month more than a valuation reads, year ends included", () => {
    const m = salesCopyMonths(new Date(NOW));
    expect([m[0], m[m.length - 1], m.length]).toEqual(["2024-11-01", "2026-12-01", 26]);
    expect(new URL(salesCopyUrl("2026-12-01", 0)).searchParams.get("where")).toContain("sale_date<DATE '2027-01-01'");
  });
  it("maps rows without inventing sizes", () => {
    expect(parcelCopyRow({ attributes: { parcel_id: "3.", address: " 1 X ", zip_code: null, total_floor_area: 0, year_built: 0, frontage: 30, depth: 100 }, centroid: { x: -83, y: 42 } }))
      .toEqual({ parcel_id: "3.", address: "1 X", zip: null, sqft: null, year_built: null, lot_sqft: 3000, style: null, lat: 42, lng: -83 });
    expect(saleCopyRow({ ...sale, sale_id: 5 })).toMatchObject({ sale_id: 5, sale_date: "2026-05-02", seller: "ALPHA LLC", buyer: "A PERSON" });
    expect(copiedSales([{ ...sale, on_file: false, sqft: null }])[0]).toMatchObject({ sqft: null });
  });
  it("carries on from the cursor, closes the pass, and waits when the city doesn't answer", async () => {
    const job = { kind: "parcels", cursor: "1000", started_at: NOW };
    const city = (u: string) => (u.includes("outStatistics") ? { features: [{ attributes: { top: 1500, total: 1500 } }] } : { features: [{ attributes: { parcel_id: "3.", address: "1 X", zip_code: "48299", total_floor_area: 5 } }] });
    serve({ job, city });
    expect(await copyDetroit()).toMatchObject({ kind: "parcels", pages: 1, ok: true });
    serve({ job });
    expect(await copyDetroit()).toMatchObject({ failed: true });
    expect(calls[calls.length - 1]).toContain("detroit_copy_wait");
  });
});

describe("saved city answers", () => {
  it("keeps each quarter's sales apart (until Dec 30 they shared one saved answer)", async () => {
    const saved = new Map<string, string>();
    vi.stubGlobal("Deno", { env: { get: (k: string) => (k === "SUPABASE_URL" ? "http://db.test" : "key") } });
    vi.stubGlobal("fetch", async (u: string, init?: { method?: string; body?: string }) => {
      if (isCity(u)) return new Response(JSON.stringify({ asked: new URL(u).searchParams.get("where") }));
      if (init?.method === "POST") { const b = JSON.parse(init.body!) as { key: string }; saved.set(b.key, init.body!); return new Response(""); }
      const row = saved.get(new URL(u).searchParams.get("key")!.slice(3));
      return new Response(row ? `[${row}]` : "[]");
    });
    const f = countyFetch(100);
    for (const url of [(a: string, b: string) => salesPageUrl("48299", a, b), (a: string, b: string) => nearbySalesPageUrl(42.4, -83.1, a, b)]) {
      for (const [from, to] of [["2026-04-01", "2026-07-01"], ["2026-07-01", "2026-10-01"]]) {
        expect(((await (await f(url(from, to))).json()) as { asked: string }).asked).toContain(from);
      }
    }
  });
});
