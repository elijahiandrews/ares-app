// A Homebuyer moving up to Acq.Desk: the real `billing` and `billing-hook` functions against a stand-in Stripe and
// database. What matters most: one subscription, one charge, and nothing half-done when a card is declined or Stripe goes quiet.
import { afterEach, describe, expect, it, vi } from "vitest";
import { handle as billing } from "../../../supabase/functions/billing/handler";
import { handle as buyers } from "../../../supabase/functions/buyers/handler";
import { handle as hook } from "../../../supabase/functions/billing-hook/handler";
import { quoteFresh, upgradeEstimate, upgradeProblem } from "../src/billing";
import { checkoutPlanProblem } from "../src/plans";

type Row = Record<string, unknown>;
const USER = "10000000-0000-4000-8000-000000000001";
const DAY = 86_400;
const secs = () => Math.floor(Date.now() / 1000);
const CENTS: Record<string, number> = { home_monthly: 5000, standard_monthly: 15000, founder_monthly: 10000, desk_pro_monthly: 45000, home_annual: 60000, standard_annual: 180000, founder_annual: 120000, desk_pro_annual: 540000 };
const enc = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");
const token = `x.${enc({ sub: USER, role: "authenticated" })}.y`;

function world(o: { status?: string; key?: string; seat?: number | null; lapsed?: boolean; card?: "ok" | "declined" | "lost" | "silent"; preview?: boolean; trialEnd?: number | null; cancelAt?: number | null; atPeriodEnd?: boolean; paused?: string | null; account?: string; sees?: boolean; mode?: string } = {}) {
  const now = secs();
  const s = {
    stripe: {
      id: "sub_1", customer: "cus_1", status: o.status ?? "active", trial_end: o.trialEnd ?? null, start_date: now - 10 * DAY, cancel_at: o.cancelAt ?? null, cancel_at_period_end: !!o.atPeriodEnd,
      metadata: { user_id: USER } as Record<string, string>,
      items: { data: [{ id: "si_1", price: { lookup_key: o.key ?? "home_monthly", unit_amount: CENTS[o.key ?? "home_monthly"] }, current_period_start: now - 15 * DAY, current_period_end: now + 15 * DAY }] },
    },
    row: { stripe_subscription_id: "sub_1", status: o.status ?? "active", price_lookup_key: o.key ?? "home_monthly", paused_until: o.paused ?? null, paid: true } as Row,
    plan: "home", seat: "open" as string, posts: [] as { path: string; body: URLSearchParams; key: string | null }[], calls: [] as string[],
  };
  const ok = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status });
  const f = vi.fn(async (url: string | URL, init?: RequestInit) => {
    const u = new URL(String(url)), m = init?.method ?? "GET";
    if (u.hostname === "api.stripe.com") {
      const path = u.pathname.replace("/v1/", "");
      const body = new URLSearchParams(String(init?.body ?? ""));
      if (m === "POST") s.posts.push({ path, body, key: new Headers(init?.headers).get("idempotency-key") });
      if (path === "prices") return ok({ data: Object.entries(CENTS).map(([k, v]) => ({ id: `price_${k}`, lookup_key: k, unit_amount: v, active: true })) });
      if (path === "checkout/sessions") return ok({ id: "cs_1", url: "https://checkout.example.com/1" });
      if (path === "invoices/create_preview") return o.preview === false ? ok({ error: { message: "no permission" } }, 403) : ok({ amount_due: 2650 });
      if (path === "subscriptions/sub_1" && m === "GET") {
        if (o.card === "silent" && s.posts.some((p) => p.path === "subscriptions/sub_1")) return ok({ error: { message: "down" } }, 500);
        return ok(s.stripe);
      }
      if (path === "subscriptions/sub_1") {
        if (o.card === "declined") return ok({ error: { message: "Your card was declined." } }, 402);
        if (o.card === "silent") throw new Error("timed out");
        const k = body.get("items[0][price]")!.replace("price_", "");
        s.stripe.items.data[0].price = { lookup_key: k, unit_amount: CENTS[k] };
        s.stripe.cancel_at = null;
        s.stripe.cancel_at_period_end = false;
        for (const x of ["tier", "seat_no", "upgraded_from"]) s.stripe.metadata[x] = body.get(`metadata[${x}]`) ?? "";
        if (o.card === "lost") throw new Error("timed out"); // it went through, the answer didn't
        return ok(s.stripe);
      }
      throw new Error(`unexpected Stripe call ${m} ${path}`);
    }
    const path = u.pathname.replace("/rest/v1/", "");
    if (path.startsWith("rpc/")) {
      const fn = path.slice(4);
      s.calls.push(fn);
      if (fn === "hold_founder_seat") { if (o.seat) s.seat = "held"; return ok(o.seat ?? null); }
      if (fn === "release_founder_seat" && s.seat === "held") s.seat = "open";
      if (fn === "take_founder_seat") { const t = s.seat === "held"; if (t) s.seat = "taken"; return ok(t ? o.seat : null); }
      if (fn === "desk_owner_of") return ok(null);
      if (fn === "desk_sees_buyers") return ok(o.sees ?? true);
      return ok(null);
    }
    if (path === "subscriptions" && m === "GET") return ok([s.row]);
    if (path === "subscriptions") { Object.assign(s.row, JSON.parse(String(init!.body))); return ok([]); }
    if (path === "profiles" && m === "PATCH") { s.plan = JSON.parse(String(init!.body)).plan; return ok([]); }
    if (path === "profiles") return ok([{ plan: s.plan, mode: o.mode ?? "investor", markets: ["48224"] }]);
    if (path === "founder_seats") return ok(o.lapsed ? [{ seat_no: 9 }] : []);
    if (path === "billing_accounts") return ok([{ user_id: USER, stripe_customer_id: "cus_1", status: o.account ?? "active", is_founder: false }]);
    if (path === "app_config") return ok([{ key: "billing_public_open_at", value: "2020-01-01T00:00:00Z" }]);
    return ok([]);
  });
  vi.stubGlobal("fetch", f);
  const env: Record<string, string> = { SUPABASE_URL: "https://db.example.com", SUPABASE_SERVICE_ROLE_KEY: "k", STRIPE_SECRET_KEY: "rk_test_x", STRIPE_WEBHOOK_SECRET: "whsec_test" };
  vi.stubGlobal("Deno", { env: { get: (k: string) => env[k] } });
  return s;
}
const post = async (fn: (r: Request) => Promise<Response>, body: Row) => {
  const r = await fn(new Request("https://x.example.com", { method: "POST", headers: { Authorization: `Bearer ${token}` }, body: JSON.stringify(body) }));
  return { status: r.status, body: (await r.json()) as Row & { quote: Row } };
};
const changes = (s: ReturnType<typeof world>) => s.posts.filter((p) => p.path !== "invoices/create_preview");
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });
const quiet = () => vi.spyOn(console, "error").mockImplementation(() => {});

describe("moving up from Homebuyer", () => {
  it("shows the price first and changes nothing", async () => {
    const s = world();
    const r = await post(billing, { action: "upgrade", plan: "desk" });
    expect(r.body).toMatchObject({ monthly: 15000, dueNow: 2650, exact: true, founder: false, trialing: false });
    expect(changes(s)).toEqual([]);
    expect(s.plan).toBe("home");
  });
  it("changes the one subscription, charges now, and only if the card works", async () => {
    const s = world({ cancelAt: secs() + 60 * DAY });
    const q = await post(billing, { action: "upgrade", plan: "desk" });
    const r = await post(billing, { action: "upgrade", plan: "desk", quote: q.body.quote });
    expect(r.body).toMatchObject({ ok: true, plan: "desk" });
    const [c, ...rest] = changes(s);
    expect(rest).toEqual([]);
    expect(c.path).toBe("subscriptions/sub_1");
    expect(Object.fromEntries(c.body)).toMatchObject({ "items[0][id]": "si_1", "items[0][price]": "price_standard_monthly", proration_behavior: "always_invoice", payment_behavior: "error_if_incomplete", proration_date: String(q.body.quote.at), cancel_at: "" });
    expect(c.key).toBe(`upgrade-sub_1-standard_monthly-${q.body.quote.at}`);
    expect(s.plan).toBe("desk");
    expect(s.row.price_lookup_key).toBe("standard_monthly");
  });
  it("won't charge twice: a second tap finds no Homebuyer plan", async () => {
    const s = world();
    const q = await post(billing, { action: "upgrade", plan: "desk" });
    await post(billing, { action: "upgrade", plan: "desk", quote: q.body.quote });
    const again = await post(billing, { action: "upgrade", plan: "desk", quote: q.body.quote });
    expect(again.status).toBe(400);
    expect(changes(s)).toHaveLength(1);
  });
  it("a declined card changes nothing and gives the Founder seat back", async () => {
    const s = world({ card: "declined", seat: 4 });
    const q = await post(billing, { action: "upgrade", plan: "desk" });
    const r = await post(billing, { action: "upgrade", plan: "desk", quote: q.body.quote });
    expect(r.status).toBe(402);
    expect(r.body.error).toMatch(/nothing changed/);
    expect([s.plan, s.seat, s.row.price_lookup_key]).toEqual(["home", "open", "home_monthly"]);
  });
  it("Stripe's answer lost on the way back: it looks, sees it went through, and says so", async () => {
    const s = world({ card: "lost", seat: 4 });
    const q = await post(billing, { action: "upgrade", plan: "desk" });
    const r = await post(billing, { action: "upgrade", plan: "desk", quote: q.body.quote });
    expect(r.body).toMatchObject({ ok: true, founder: true });
    expect([s.plan, s.seat]).toEqual(["desk", "taken"]);
  });
  it("Stripe not answering at all: never says it failed, keeps the seat held", async () => {
    quiet();
    const s = world({ card: "silent", seat: 4 });
    const q = await post(billing, { action: "upgrade", plan: "desk" });
    const r = await post(billing, { action: "upgrade", plan: "desk", quote: q.body.quote });
    expect(r.status).toBe(503);
    expect(r.body.error).toMatch(/before trying again/);
    expect(s.seat).toBe("held");
  });
  it("a Founder seat gives the Founder price; without one, or after letting one lapse, it's the full price; Pro never takes one", async () => {
    world({ seat: 4 });
    expect((await post(billing, { action: "upgrade", plan: "desk" })).body).toMatchObject({ monthly: 10000, founder: true });
    world({ seat: 4, lapsed: true });
    expect((await post(billing, { action: "upgrade", plan: "desk" })).body).toMatchObject({ monthly: 15000, founder: false });
    const s = world({ seat: 4 });
    expect((await post(billing, { action: "upgrade", plan: "desk_pro" })).body).toMatchObject({ monthly: 45000, founder: false });
    expect(s.calls).not.toContain("hold_founder_seat");
  });
  it("the price moved since it was shown, or was shown long ago: asks again and charges nothing", async () => {
    const s = world({ seat: 4 });
    const at = secs();
    expect((await post(billing, { action: "upgrade", plan: "desk", quote: { at, key: "standard_monthly" } })).status).toBe(409);
    expect(s.seat).toBe("open");
    expect((await post(billing, { action: "upgrade", plan: "desk", quote: { at: at - 3600, key: "founder_monthly" } })).status).toBe(409);
    expect((await post(billing, { action: "upgrade", plan: "desk", quote: {} })).status).toBe(409);
    expect(changes(s)).toEqual([]);
  });
  it("in the free trial nothing is due today and the trial's days stay", async () => {
    const s = world({ status: "trialing", trialEnd: secs() + 4 * DAY, atPeriodEnd: true });
    const q = await post(billing, { action: "upgrade", plan: "desk" });
    expect(q.body).toMatchObject({ dueNow: 0, exact: true, trialing: true });
    await post(billing, { action: "upgrade", plan: "desk", quote: q.body.quote });
    const b = Object.fromEntries(changes(s)[0].body);
    expect(b.cancel_at_period_end).toBe("false");
    expect(b).not.toHaveProperty("trial_end");
    expect(b).not.toHaveProperty("proration_date");
  });
  it("no preview permission: an estimate before tax, labeled as one", async () => {
    quiet();
    world({ preview: false });
    const r = await post(billing, { action: "upgrade", plan: "desk" });
    expect(r.body.exact).toBe(false);
    expect(Math.abs(Number(r.body.dueNow) - 5000)).toBeLessThan(2);
  });
  it("refuses other plans, other subscriptions, paused and past-due ones", async () => {
    world();
    expect((await post(billing, { action: "upgrade", plan: "home" })).status).toBe(400);
    world({ key: "standard_monthly" });
    expect((await post(billing, { action: "upgrade", plan: "desk_pro" })).status).toBe(400);
    world({ status: "past_due" });
    expect((await post(billing, { action: "upgrade", plan: "desk" })).body.error).toMatch(/Update your card/);
    world({ paused: new Date(Date.now() + 9e8).toISOString() });
    expect((await post(billing, { action: "upgrade", plan: "desk" })).body.error).toMatch(/paused/);
  });
  it("a paused account can't start a second subscription", async () => {
    const s = world({ account: "paused" });
    expect((await post(billing, { action: "checkout", interval: "monthly", plan: "desk" })).status).toBe(409);
    expect(s.posts).toEqual([]);
  });
  it("the webhook takes the seat too, once", async () => {
    const s = world({ seat: 4 });
    s.seat = "held";
    s.stripe.items.data[0].price = { lookup_key: "founder_monthly", unit_amount: 10000 };
    s.stripe.metadata = { user_id: USER, seat_no: "4", upgraded_from: "home" };
    const raw = JSON.stringify({ id: "evt_1", type: "customer.subscription.updated", data: { object: s.stripe } });
    const t = secs();
    const k = await crypto.subtle.importKey("raw", new TextEncoder().encode("whsec_test"), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
    const v1 = Buffer.from(await crypto.subtle.sign("HMAC", k, new TextEncoder().encode(`${t}.${raw}`))).toString("hex");
    const r = await hook(new Request("https://x.example.com", { method: "POST", headers: { "stripe-signature": `t=${t},v1=${v1}` }, body: raw }));
    expect(r.status).toBe(200);
    expect([s.seat, s.plan, s.row.is_founder]).toEqual(["taken", "desk", true]);
    expect(s.calls).not.toContain("lapse_founder_seat");
  });
});

describe("yearly billing", () => {
  const buy = async (plan: string, o: Parameters<typeof world>[0], interval = "annual") => {
    const s = world({ account: "canceled", ...o });
    const r = await post(billing, { action: "checkout", interval, plan });
    return { status: r.status, body: r.body, sold: s.posts.find((p) => p.path === "checkout/sessions")?.body.get("line_items[0][price]"), trial: s.posts.find((p) => p.path === "checkout/sessions")?.body };
  };
  it("sells each plan at its yearly price, Founder while a seat is free", async () => {
    expect((await buy("home", { mode: "homebuyer", seat: 4 })).sold).toBe("price_home_annual");
    expect((await buy("desk", { seat: 4 })).sold).toBe("price_founder_annual");
    expect((await buy("desk", { seat: null })).sold).toBe("price_standard_annual");
    const u = await buy("desk_pro", { seat: 4 });
    expect([u.sold, u.body.interval]).toEqual(["price_desk_pro_annual", "annual"]);
  });
  it("anything but yearly is monthly, as before", async () => {
    expect((await buy("desk", { seat: 4 }, "monthly")).sold).toBe("price_founder_monthly");
    expect((await buy("desk", { seat: null }, "weekly")).sold).toBe("price_standard_monthly");
  });
  it("refuses to pause a yearly plan and tells Stripe nothing", async () => {
    const s = world({ key: "standard_annual" });
    const r = await post(billing, { action: "pause", months: 1 });
    expect([r.status, r.body.error]).toEqual([400, "Yearly plans can't be paused: the year is already paid for."]);
    expect(s.posts).toEqual([]);
    const m = world({ key: "standard_monthly" });
    m.stripe.start_date = secs() - 200 * DAY;
    await post(billing, { action: "pause", months: 1 }).catch(() => null);
    expect(m.posts.length).toBe(1);
  });
  it("a yearly Starter moves up to the yearly price", async () => {
    const s = world({ key: "home_annual", seat: 4 });
    const q = await post(billing, { action: "upgrade", plan: "desk" });
    expect(q.body).toMatchObject({ monthly: 120000, interval: "annual", founder: true });
    await post(billing, { action: "upgrade", plan: "desk", quote: q.body.quote });
    expect([s.row.price_lookup_key, s.seat, s.plan]).toEqual(["founder_annual", "taken", "desk"]);
  });
  it("status says how the plan is billed", async () => {
    world({ key: "desk_pro_annual" });
    expect((await post(billing, { action: "status" })).body).toMatchObject({ interval: "annual" });
  });
});

describe("the rules", () => {
  const now = new Date("2027-01-16T00:00:00Z");
  it("works out the difference for what's left of the month", () => {
    const p = { fromCents: 5000, toCents: 10000, periodStart: new Date("2027-01-01T00:00:00Z"), periodEnd: new Date("2027-01-31T00:00:00Z"), now, trialing: false };
    expect(upgradeEstimate(p)).toBe(2500);
    expect(upgradeEstimate({ ...p, trialing: true })).toBe(0);
    expect(upgradeEstimate({ ...p, now: new Date("2027-03-01T00:00:00Z") })).toBe(0);
  });
  it("a quote lasts 30 minutes and never comes from the future", () => {
    const s = now.getTime() / 1000;
    expect([quoteFresh(s, now), quoteFresh(s - 1800, now), quoteFresh(s - 1801, now), quoteFresh(s + 60, now), quoteFresh(NaN, now)]).toEqual([true, true, false, false, false]);
  });
  it("only a running Homebuyer plan moves up; once it ended, checkout takes an investor", () => {
    expect(upgradeProblem({ lookupKey: "home_monthly", status: "active" }, now)).toBeNull();
    expect(upgradeProblem({ lookupKey: "home_monthly", status: "canceled" }, now)).toMatch(/no Starter plan/);
    expect(checkoutPlanProblem("desk", "investor")).toBeNull();
  });
});

describe("the cash buyer list", () => {
  it("answers a desk without Pro or Ultra with what it comes with, and no buyers", async () => {
    world({ sees: false });
    const r = await post(buyers, { action: "list" });
    expect(r.body).toMatchObject({ buyers: [], needsPlan: true });
    expect(r.body.note).toMatch(/comes with Pro and Ultra/);
  });
});
