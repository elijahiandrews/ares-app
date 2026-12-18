// The `hestia` Edge Function against a mocked database: the switches, the public answers and the routing.
import { afterEach, describe, expect, it, vi } from "vitest";
import { handle } from "../../../supabase/functions/hestia/handler";
import { SELLER_CONSENT_VERSION } from "../src/marketLoop";

type Row = Record<string, unknown>;
const year = new Date().getUTCFullYear();
const recent = (m: number) => new Date(Date.now() - m * 30 * 86_400_000).toISOString().slice(0, 10);
const buyer = (key: string, prices: number[]): Row => ({
  key, name: `${key.toUpperCase()} SAMPLE LLC`, kind: "llc", active: true, zips: ["48224"], buys_total: prices.length, buys_12m: prices.length,
  purchases: prices.map((price, i) => ({ address: `${i} SAMPLE`, zip: "48224", saleDate: recent(i + 1), price, sqft: 1000, condition: "as-is", resoldAt: null, resoldPrice: null })),
});

/** A tiny stand-in for PostgREST and Auth: answers by table name and records every write. */
function mockDb(o: { live?: string; buyers?: Row[]; desks?: Row[]; access?: Record<string, boolean>; routes?: Row[]; user?: string | null }) {
  const writes: { table: string; body: unknown }[] = [];
  const f = vi.fn(async (url: string | URL, init?: RequestInit) => {
    const u = String(url);
    const ok = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });
    if (u.includes("/auth/v1/user")) return o.user ? ok({ id: o.user }) : new Response("{}", { status: 401 });
    if (u.includes("/rpc/rate_allow")) return ok(true);
    if (u.includes("/rpc/has_agent_access")) return ok(o.access?.[JSON.parse(String(init?.body)).uid] ?? true);
    if (u.includes("/rpc/desk_owner_of")) return ok(null);
    if (u.includes("/rpc/stop_seller_request")) return ok(true);
    const table = u.split("/rest/v1/")[1]?.split("?")[0] ?? "";
    if (init?.method === "POST") {
      writes.push({ table, body: JSON.parse(String(init.body)) });
      return ok(table === "seller_requests" ? [{ id: "req-1", stop_token: "30000000-0000-0000-0000-000000000001" }] : []);
    }
    if (table === "app_config") return ok([{ value: o.live ?? "" }]);
    if (table === "market_buyers") return ok(o.buyers ?? []);
    if (table === "buyer_boxes") return ok([]);
    if (table === "profiles") return ok(o.desks ?? []);
    if (table === "seller_request_routes") return ok(o.routes ?? []);
    if (table === "deals") return ok([{ closed_at: `${year}-01-05T00:00:00Z` }]);
    return ok([]);
  });
  vi.stubGlobal("fetch", f);
  vi.stubGlobal("Deno", { env: { get: (k: string) => ({ SUPABASE_URL: "https://db.example", SUPABASE_SERVICE_ROLE_KEY: "service", SUPABASE_ANON_KEY: "anon" })[k] } });
  return writes;
}
const post = (body: Row, token?: string) =>
  handle(new Request("https://fn.example/hestia", { method: "POST", headers: token ? { Authorization: `Bearer ${token}` } : {}, body: JSON.stringify(body) }));
const read = async (r: Response) => ({ status: r.status, body: (await r.json()) as Row });

afterEach(() => vi.unstubAllGlobals());

const request = { action: "sell", name: "Pat Sample", address: "123 Sample St", zip: "48224", phone: "313-555-0111", consent: true, consentVersion: SELLER_CONSENT_VERSION };
const three = [buyer("a", [50000, 60000, 52000]), buyer("b", [55000, 65000, 61000]), buyer("c", [58000, 70000, 66000])];

describe("hestia function: switches", () => {
  it("is all off by default: every public part says it isn't open, and nothing is written", async () => {
    const writes = mockDb({ live: "", buyers: three });
    expect((await read(await post({ action: "state" }))).body.live).toEqual([]);
    for (const b of [{ action: "zip", zip: "48224" }, request, { action: "file", token: "x" }, { action: "quote", token: "x" }]) {
      const r = await read(await post(b));
      expect(r.status).toBe(403);
      expect(r.body.notOpen).toBe(true);
    }
    expect(writes).toEqual([]);
  });
  it("lets an owner stop even when everything is off", async () => {
    mockDb({ live: "" });
    expect((await read(await post({ action: "stop", token: "30000000-0000-0000-0000-000000000001" }))).body.ok).toBe(true);
    expect((await read(await post({ action: "stop", token: "nope" }))).status).toBe(400);
  });
  it("needs a signed-in account for desk actions, and keeps track records behind their switch", async () => {
    mockDb({ live: "bids", buyers: three, user: null });
    expect((await read(await post({ action: "bid", zip: "48224" }))).status).toBe(401);
    mockDb({ live: "bids", buyers: three, user: "u1" });
    const bid = await read(await post({ action: "bid", zip: "48224", sqft: 1000 }, "t"));
    expect((bid.body.bid as Row).status).toBe("bid");
    expect((await read(await post({ action: "records", zip: "48224" }, "t"))).status).toBe(403);
    expect(((await read(await post({ action: "me" }, "t"))).body.record as Row).closed).toBe(1);
  });
});

describe("hestia function: public answers", () => {
  it("gives a ZIP's buyer count and range with no names", async () => {
    mockDb({ live: "bids", buyers: three });
    const r = await read(await post({ action: "zip", zip: "48224" }));
    expect(r.status).toBe(200);
    expect(r.body.buyers).toBe(3);
    expect(r.body.low).toBeGreaterThan(0);
    expect(JSON.stringify(r.body)).not.toMatch(/SAMPLE|"key"/);
    expect((await read(await post({ action: "zip", zip: "4822" }))).status).toBe(400);
  });
  it("refuses an owner's request without consent and writes nothing", async () => {
    const writes = mockDb({ live: "sellers" });
    const r = await read(await post({ ...request, consent: false }));
    expect(r.status).toBe(400);
    expect(writes).toEqual([]);
  });
  it("saves the consent word for word and routes to at most 3 desks with access, never naming them", async () => {
    const desks = ["d1", "d2", "d3", "d4", "d5"].map((id) => ({ id, markets: ["48224"] }));
    const writes = mockDb({ live: "sellers", desks, access: { d2: false }, routes: [{ desk_id: "d1", routed_at: "2026-12-01T00:00:00Z" }] });
    const r = await read(await post(request));
    expect(r.body).toEqual({ ok: true, investors: 3, stop: "30000000-0000-0000-0000-000000000001" });
    const saved = writes.find((w) => w.table === "seller_requests")?.body as Row;
    expect(saved.consent_version).toBe(SELLER_CONSENT_VERSION);
    expect(String(saved.consent_text)).toMatch(/up to 3 local investors/);
    expect(saved.phone).toBe("+13135550111");
    // d2 has no access; d1 was routed most recently, so the three that never got one go first
    expect((writes.find((w) => w.table === "seller_request_routes")?.body as Row[]).map((x) => x.desk_id)).toEqual(["d3", "d4", "d5"]);
  });
  it("saves a request even when no desk covers the ZIP, and says so", async () => {
    const writes = mockDb({ live: "sellers", desks: [] });
    expect((await read(await post(request))).body.investors).toBe(0);
    expect(writes.map((w) => w.table)).toEqual(["seller_requests"]);
  });
});
