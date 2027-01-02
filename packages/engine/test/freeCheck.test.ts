import { afterEach, describe, expect, it, vi } from "vitest";

// Made-up houses only. Stands in for the database, the geocoder and the state layers.
type Row = Record<string, unknown>;
const OPEN = "cook,fl-statewide,md-statewide,nj-statewide,oh-franklin";
function world(o: { layer?: (host: string, q: URLSearchParams) => unknown; db?: (table: string, q: URLSearchParams) => unknown; zip?: string | null; down?: boolean } = {}) {
  const asked: { host: string; table: string; q: URLSearchParams }[] = [];
  vi.stubGlobal("fetch", vi.fn(async (u: string) => {
    const url = new URL(String(u)), table = url.pathname.split("/").pop()!;
    asked.push({ host: url.host, table, q: url.searchParams });
    const send = (b: unknown) => new Response(JSON.stringify(b));
    if (url.host === "db") {
      if (table === "app_config") return send([{ value: OPEN }]);
      if (table === "rate_allow") return send(true);
      if (table === "detroit_copy") return send([{ kind: "parcels", finished_at: new Date().toISOString() }, { kind: "sales", finished_at: new Date().toISOString() }]);
      return send(o.db?.(table, url.searchParams) ?? []);
    }
    if (url.host.startsWith("geocoding")) return send({ result: { addressMatches: o.zip ? [{ coordinates: { x: -82.5, y: 27.9 }, addressComponents: { zip: o.zip } }] : [] } });
    if (o.down) return new Response("no", { status: 503 });
    return send(o.layer?.(url.host, url.searchParams) ?? { features: [] });
  }));
  vi.stubGlobal("Deno", { env: { get: (k: string) => (k === "SUPABASE_URL" ? "http://db" : k === "SUPABASE_SERVICE_ROLE_KEY" || k === "SUPABASE_ANON_KEY" ? "k" : undefined) } });
  return asked;
}
async function ask(body: Row) {
  vi.resetModules(); // each test starts with nothing remembered
  const { handle } = await import("../../../supabase/functions/check/handler");
  const go = async (b: Row) => { const r = await handle(new Request("http://x", { method: "POST", body: JSON.stringify(b) })); return { status: r.status, body: (await r.json()) as any }; };
  return Object.assign(await go(body), { again: go });
}
const ago = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 10);
const flHouse = { attributes: { STATE_PAR_: "P1", PHY_ADDR1: "12 OAK ST", PHY_ZIPCD: 33999, TOT_LVG_AR: 1200, ACT_YR_BLT: 1960 }, centroid: { x: -82.5, y: 27.9 } };
const flSales = Array.from({ length: 12 }, (_, i) => ({ market: "fl-statewide", sale_key: `k${i}`, parcel_id: `S${i}`, address: `${20 + i} OAK ST`, street: `${20 + i} OAK`, zip: "33999", sale_date: ago(20 + i * 10), price: 300000 + i * 1000, sqft: 1200, lat: 27.9 + i * 0.0005, lng: -82.5, arms_length: true, buyer_business: i % 2 === 0, seller_business: true, facts: { style: "SINGLE FAMILY", yearBuilt: 1960 } }));
const flDb = (table: string, q: URLSearchParams) => (table === "market_sales" && q.get("market") === "eq.fl-statewide" && !q.get("address") ? flSales : table === "waitlist" ? [{ email: "a@example.com" }] : []);

describe("the free check", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("values a house in a switched-on state, with its own source and no claim about buyers", async () => {
    world({ zip: "33999", layer: () => ({ features: [flHouse] }), db: flDb });
    const r = await ask({ action: "value", address: "12 Oak St, Sampletown, FL" }); // no ZIP typed
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ address: "12 OAK ST", zip: "33999", line: "12 OAK ST, 33999", buyersNearby: null });
    expect(r.body.lowArv).toBeGreaterThan(200000);
    expect(r.body.source).toContain("Florida");
    expect(JSON.stringify(r.body)).not.toMatch(/BUSINESS LLC/);
    expect(r.body).not.toHaveProperty("maxOffer");
  });

  it("the max offer uses the same house, and changing the numbers doesn't ask the state again", async () => {
    const asked = world({ zip: "33999", layer: () => ({ features: [flHouse] }), db: flDb });
    const r = await ask({ action: "value", address: "12 Oak St, Sampletown, FL 33999" });
    const first = await r.again({ action: "offer", address: r.body.line, email: "a@example.com", maoPct: 70, level: "medium" });
    const layerCalls = () => asked.filter((a) => a.host !== "db" && !a.host.startsWith("geocoding")).length;
    const n = layerCalls();
    const second = await r.again({ action: "offer", address: r.body.line, email: "a@example.com", maoPct: 60, level: "medium" });
    expect(first.body.address).toBe("12 OAK ST");
    expect(second.body.maxOffer).toBeLessThan(first.body.maxOffer);
    expect(layerCalls()).toBe(n);
  });

  it("never guesses a town", async () => {
    world({ zip: null });
    expect((await ask({ action: "value", address: "12 Oak St, Sampletown" })).body).toMatchObject({ needsPlace: true });
    world({ zip: null });
    expect((await ask({ action: "value", address: "12 Oak St, Sampletown, FL" })).body).toMatchObject({ needsPlace: true });
    world();
    expect((await ask({ action: "value", address: "12 Oak St" })).body).toMatchObject({ needsPlace: true }); // not in Detroit's file
  });

  it("says so, with the places that work, where homes can't be valued", async () => {
    world();
    const r = await ask({ action: "value", address: "12 Oak St, Sampletown, TX 77002" });
    expect(r.status).toBe(404);
    expect(r.body.notCovered).toBe(true);
    expect(r.body.error).toMatch(/Detroit; .*Florida/);
    world();
    expect((await ask({ action: "value", address: "12 Oak St, Denver, CO 80205" })).body.notCovered).toBe(true); // graded, but not switched on here
  });

  it("a state server that is down is never shown as no such house", async () => {
    world({ zip: "33999", down: true });
    const r = await ask({ action: "value", address: "12 Oak St, Sampletown, FL 33999" });
    expect(r.status).toBe(502);
    expect(r.body.countyDown).toBe(true);
  });

  it("New Jersey houses with no recent sale say why", async () => {
    world({ zip: "08753", layer: () => ({ features: [{ attributes: { PAMS_PIN: "1507_1_2", PROP_LOC: "12 OAK ST" }, centroid: { x: -74.2, y: 39.9 } }] }) });
    const r = await ask({ action: "value", address: "12 Oak St, Sampletown, NJ 08753" });
    expect(r.status).toBe(422);
    expect(r.body.error).toMatch(/hasn't sold in the last two years/);
  });
});
