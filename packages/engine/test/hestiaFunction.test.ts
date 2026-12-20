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
function mockDb(o: { live?: string; buyers?: Row[]; desks?: Row[]; access?: Record<string, boolean>; routes?: Row[]; user?: string | null; boxes?: Row[]; funders?: Row[]; files?: Row[]; deals?: Row[]; mail?: boolean }) {
  const writes: { table: string; body: unknown; method?: string }[] = [];
  const f = vi.fn(async (url: string | URL, init?: RequestInit) => {
    const u = String(url);
    const ok = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });
    if (new URL(u).hostname === "api.resend.com") {
      writes.push({ table: "email", body: JSON.parse(String(init?.body)) });
      return o.mail === false ? new Response("{}", { status: 500 }) : ok({ id: "m1" });
    }
    if (u.includes("/auth/v1/user")) return o.user ? ok({ id: o.user }) : new Response("{}", { status: 401 });
    if (u.includes("/rpc/rate_allow")) return ok(true);
    if (u.includes("/rpc/has_agent_access")) return ok(o.access?.[JSON.parse(String(init?.body)).uid] ?? true);
    if (u.includes("/rpc/desk_owner_of")) return ok(null);
    if (u.includes("/rpc/stop_seller_request")) return ok(true);
    const table = u.split("/rest/v1/")[1]?.split("?")[0] ?? "";
    if (init?.method === "POST") {
      const body = JSON.parse(String(init.body));
      writes.push({ table, body });
      if (table === "seller_requests") return ok([{ id: "req-1", stop_token: "30000000-0000-0000-0000-000000000001" }]);
      if (table === "buyer_boxes" || table === "funders") return ok([{ id: "new-1", confirmed_at: null, approved_at: null, confirm_token: CONFIRM, manage_token: MANAGE, inbox_token: INBOX, ...body }]);
      return ok([]);
    }
    if (init?.method === "PATCH" || init?.method === "DELETE") {
      writes.push({ table, body: init.body ? JSON.parse(String(init.body)) : null, method: init.method });
      return ok([]);
    }
    if (table === "buyer_boxes" && u.includes("zips=cs.")) return ok([]);
    if (table === "buyer_boxes") return ok(o.boxes ?? []);
    if (table === "funders") return ok(o.funders ?? []);
    if (table === "deal_files") return ok(o.files ?? []);
    if (table === "deal_file_quotes") return ok([]);
    if (table === "deals" && o.deals) return ok(o.deals);
    if (table === "app_config") return ok([{ value: o.live ?? "" }]);
    if (table === "market_buyers") return ok(o.buyers ?? []);
    if (table === "profiles") return ok(o.desks ?? []);
    if (table === "seller_request_routes") return ok(o.routes ?? []);
    if (table === "deals") return ok([{ closed_at: `${year}-01-05T00:00:00Z` }]);
    return ok([]);
  });
  vi.stubGlobal("fetch", f);
  vi.stubGlobal("Deno", { env: { get: (k: string) => ({ SUPABASE_URL: "https://db.example", SUPABASE_SERVICE_ROLE_KEY: "service", SUPABASE_ANON_KEY: "anon", RESEND_API_KEY: "re_test" })[k] } });
  return writes;
}
const CONFIRM = "50000000-0000-0000-0000-000000000001", MANAGE = "50000000-0000-0000-0000-000000000002", INBOX = "50000000-0000-0000-0000-000000000003", FILE = "60000000-0000-0000-0000-000000000001";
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

describe("hestia function: buyers and lenders without an account", () => {
  const join = { action: "buyer_join", email: "Pat@Example.com", zips: "48224, 48236", priceMin: 40000, priceMax: 90000 };
  it("is off by default, and sends exactly one email to the address typed when on", async () => {
    let writes = mockDb({ live: "" });
    expect((await read(await post(join))).status).toBe(403);
    expect(writes).toEqual([]);
    writes = mockDb({ live: "buyers" });
    expect((await read(await post(join))).body).toEqual({ ok: true, emailed: true });
    const mail = writes.filter((w) => w.table === "email");
    expect(mail).toHaveLength(1);
    expect((mail[0].body as Row).to).toEqual(["pat@example.com"]);
    expect(String((mail[0].body as Row).text)).toContain(`/hestia/buy.html?c=${CONFIRM}`);
    expect((writes.find((w) => w.table === "buyer_boxes")?.body as Row).zips).toEqual(["48224", "48236"]);
  });
  it("never changes a confirmed buyer from the open form, and answers the same way", async () => {
    const writes = mockDb({ live: "buyers", boxes: [{ id: "b1", email: "pat@example.com", zips: ["48201"], confirmed_at: "2026-12-01T00:00:00Z", confirm_token: CONFIRM, manage_token: MANAGE }] });
    expect((await read(await post(join))).body).toEqual({ ok: true, emailed: true });
    expect(writes.filter((w) => w.table === "buyer_boxes")).toEqual([]);
    expect(String((writes.find((w) => w.table === "email")?.body as Row).text)).toContain(`/hestia/buy.html?m=${MANAGE}`);
  });
  it("says so when the email couldn't be sent, and refuses a bad box before writing", async () => {
    let writes = mockDb({ live: "buyers", mail: false });
    expect((await read(await post(join))).body).toEqual({ ok: true, emailed: false });
    writes = mockDb({ live: "buyers" });
    expect((await read(await post({ ...join, zips: "" }))).status).toBe(400);
    expect((await read(await post({ ...join, email: "nope" }))).status).toBe(400);
    expect(writes).toEqual([]);
  });
  it("lets a buyer confirm, pause and leave from their links even with everything off", async () => {
    const box = { id: "b1", email: "pat@example.com", company: null, zips: ["48224"], price_min: null, price_max: null, as_is: true, funds: "cash", active: true, confirmed_at: null, confirm_token: CONFIRM, manage_token: MANAGE, claim: "none" };
    let writes = mockDb({ live: "", boxes: [box] });
    const c = await read(await post({ action: "buyer_confirm", token: CONFIRM }));
    expect(c.body.manage).toBe(MANAGE);
    expect((writes[0].body as Row).confirmed_at).toBeTruthy();
    writes = mockDb({ live: "", boxes: [{ ...box, confirmed_at: "2026-12-18T00:00:00Z" }] });
    expect((await read(await post({ action: "buyer_pause", manage: MANAGE, active: false }))).status).toBe(200);
    expect((writes[0].body as Row).active).toBe(false);
    expect((await read(await post({ action: "buyer_remove", manage: MANAGE }))).body.removed).toBe(true);
    expect(writes.at(-1)?.method).toBe("DELETE");
    mockDb({ live: "", boxes: [] });
    expect((await read(await post({ action: "buyer_box", manage: MANAGE }))).status).toBe(404);
  });

  const funder = { id: "f1", kind: "lender", company: "Example Lending", name: "Lee Sample", email: "lee@example.com", states: ["MI"], loan_min: 20000, loan_max: 200000, confirm_token: CONFIRM, inbox_token: INBOX, confirmed_at: "2026-12-18T00:00:00Z", approved_at: null, paused: false };
  const openFile = { id: "df1", token: FILE, file: { sections: [{ key: "house", lines: [{ text: "500 Sample Ave, 48224" }] }], ready: 7, total: 8 }, fingerprint: "f", created_at: "2026-12-18T00:00:00Z", expires_at: "2099-01-01T00:00:00Z", revoked_at: null, market_state: "MI", contract_price: 30000, market_open_at: "2026-12-18T01:00:00Z" };
  it("shows a lender nothing until a person approved the listing", async () => {
    mockDb({ live: "files,lenders", funders: [funder], files: [openFile] });
    const waiting = await read(await post({ action: "funder_inbox", token: INBOX }));
    expect(waiting.body).toMatchObject({ status: "waiting", files: [] });
    mockDb({ live: "files,lenders", funders: [{ ...funder, approved_at: "2026-12-18T02:00:00Z" }], files: [openFile, { ...openFile, token: "x", contract_price: 900000 }] });
    const open = await read(await post({ action: "funder_inbox", token: INBOX }));
    expect(open.body.status).toBe("open");
    // the $900,000 deal is past this lender's largest loan
    expect((open.body.files as Row[]).map((f) => f.token)).toEqual([FILE]);
    mockDb({ live: "files", funders: [funder] });
    expect((await read(await post({ action: "funder_inbox", token: INBOX }))).status).toBe(403);
  });
  it("takes terms from an approved, listed lender while open quotes are off, under the listing's own name", async () => {
    const terms = { action: "quote", token: FILE, funder: INBOX, company: "Someone Else", name: "X", email: "x@example.com", amount: 30000, rate: 11, points: 2, months: 6 };
    let writes = mockDb({ live: "files,lenders", funders: [{ ...funder, approved_at: "2026-12-18T02:00:00Z" }], files: [openFile] });
    expect((await read(await post(terms))).body).toEqual({ ok: true });
    expect(writes.find((w) => w.table === "deal_file_quotes")?.body).toMatchObject({ funder_id: "f1", company: "Example Lending", email: "lee@example.com", rate: 11 });
    writes = mockDb({ live: "files,lenders", funders: [funder], files: [openFile] });
    expect((await read(await post(terms))).status).toBe(403); // not approved
    expect(writes).toEqual([]);
  });
  it("lets a desk open a file to lenders only while the switch is on, and always lets it close one", async () => {
    let writes = mockDb({ live: "files", user: "u1", files: [{ id: FILE, market_state: "MI" }] });
    expect((await read(await post({ action: "file_open", id: FILE, open: true }, "t"))).status).toBe(403);
    expect((await read(await post({ action: "file_open", id: FILE, open: false }, "t"))).body).toEqual({ ok: true, open: false });
    writes = mockDb({ live: "files,lenders", user: "u1", files: [{ id: FILE, market_state: "MI" }] });
    expect((await read(await post({ action: "file_open", id: FILE, open: true }, "t"))).body.open).toBe(true);
    expect((writes[0].body as Row).market_open_at).toBeTruthy();
    mockDb({ live: "files,lenders", user: "u1", files: [{ id: FILE, market_state: null }] });
    expect((await read(await post({ action: "file_open", id: FILE, open: true }, "t"))).status).toBe(409);
  });
  it("gives the deal screen the bid and says unknown rather than guessing", async () => {
    mockDb({ live: "", user: "u1", buyers: three, deals: [{ id: FILE, user_id: "u1", address: "500 SAMPLE", zip: "48224", stage: "lead", sqft: null, lat: null, lng: null }] });
    const r = await read(await post({ action: "house", deal_id: FILE }, "t"));
    expect((r.body.bid as Row).status).toBe("bid");
    expect(r.body.twins).toEqual([]);
    mockDb({ live: "", user: "u1", buyers: [], deals: [{ id: FILE, user_id: "u1", address: "500 SAMPLE", zip: "48224", stage: "lead", sqft: null, lat: null, lng: null }] });
    expect(((await read(await post({ action: "house", deal_id: FILE }, "t"))).body.bid as Row).status).toBe("unknown");
    mockDb({ live: "", user: "u1", deals: [] });
    expect((await read(await post({ action: "house", deal_id: FILE }, "t"))).status).toBe(404);
  });
});
