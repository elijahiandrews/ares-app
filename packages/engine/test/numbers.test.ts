import { describe, expect, it } from "vitest";
import { giveNumber, numberSearches, numberStale, orderProblem, ordinaryNumber, type NumberSteps, type SavedLine } from "../src/numbers";

const T = Date.parse("2027-01-01T12:00:00Z");
const ago = (min: number) => new Date(T - min * 60_000).toISOString();
const n = (phone: string, monthly = 1) => ({ phone, monthly, upfront: 1 });

/** Telnyx and the sms_lines table, small enough to read. One row per account, one per number, as in the database. */
function world(o: { stock?: Record<string, ReturnType<typeof n>[]>; refuse?: Record<string, { status?: number; message?: string }>; owned?: string[] } = {}) {
  const lines = new Map<string, SavedLine>();
  const bought: string[] = [...(o.owned ?? [])];
  const orders: string[] = [];
  const as = (user: string): NumberSteps => ({
    line: async () => lines.get(user) ?? null,
    owned: async (p) => bought.includes(p),
    find: async (s) => o.stock?.[s.area ?? s.state ?? "US"] ?? [],
    claim: async (p) => {
      if (lines.has(user) || [...lines.values()].some((l) => l.from_number === p)) return false;
      lines.set(user, { from_number: p, provider_number_id: null, voice_ready: false, created_at: new Date(T).toISOString() });
      return true;
    },
    drop: async (p) => void (lines.get(user)?.from_number === p && lines.delete(user)),
    order: async (p) => {
      orders.push(p);
      await new Promise((r) => setTimeout(r, 1));
      if (o.refuse?.[p]) throw o.refuse[p];
      bought.push(p);
      return `order-${p}`;
    },
    ordered: async (_p, id) => void (lines.get(user)!.provider_number_id = id),
  });
  return { as, lines, orders };
}

describe("a number for every account", () => {
  it("looks in the area code, then the state, then anywhere", () => {
    expect(numberSearches("313", "mi")).toEqual([{ area: "313", state: null }, { area: null, state: "MI" }, { area: null, state: null }]);
    expect(numberSearches("", null)).toEqual([{ area: null, state: null }]);
    expect(numberSearches("013", "Michigan")).toEqual([{ area: null, state: null }]);
  });
  it("buys one, and remembers the order", async () => {
    const w = world({ stock: { "313": [n("+13135550101")] } });
    expect(await giveNumber(w.as("a"), "313", "MI", T)).toEqual({ ok: true, phone: "+13135550101", fresh: true });
    expect(w.lines.get("a")!.provider_number_id).toBe("order-+13135550101");
  });
  it("two taps at once buy one number", async () => {
    const w = world({ stock: { US: [n("+13135550101"), n("+13135550102")] } });
    const r = await Promise.all([giveNumber(w.as("a"), null, null, T), giveNumber(w.as("a"), null, null, T)]);
    expect(w.orders).toHaveLength(1);
    expect(r.map((x) => x.ok && x.phone)).toEqual(["+13135550101", "+13135550101"]);
  });
  it("fifty new accounts at the same moment each get their own", async () => {
    const stock = Array.from({ length: 60 }, (_, i) => n(`+1313555${String(1000 + i)}`));
    const w = world({ stock: { US: stock } });
    // each search returns ten, as Telnyx does, drawn from what's left
    const steps = (u: string): NumberSteps => ({ ...w.as(u), find: async () => stock.filter((x) => ![...w.lines.values()].some((l) => l.from_number === x.phone)).slice(0, 10) });
    const got: string[] = [];
    for (let i = 0; i < 50; i += 5) {
      const r = await Promise.all([0, 1, 2, 3, 4].map((k) => giveNumber(steps(`u${i + k}`), null, null, T)));
      for (const x of r) if (x.ok) got.push(x.phone);
    }
    expect(new Set(got).size).toBe(50);
  });
  it("skips a number someone else just took, and falls back to the state", async () => {
    const w = world({ stock: { "313": [n("+13135550101")], MI: [n("+12485550102")] }, refuse: { "+13135550101": { status: 422, message: "Number is no longer available" } } });
    expect(await giveNumber(w.as("a"), "313", "MI", T)).toMatchObject({ ok: true, phone: "+12485550102" });
  });
  it("stops and says so when our account can't buy, and leaves no row behind", async () => {
    const w = world({ stock: { US: [n("+13135550101"), n("+13135550102")] }, refuse: { "+13135550101": { status: 403, message: "not permitted at this account level" } } });
    expect(await giveNumber(w.as("a"), null, null, T)).toMatchObject({ ok: false, why: "blocked" });
    expect(w.orders).toHaveLength(1);
    expect(w.lines.size).toBe(0);
  });
  it("no clear answer keeps the one number instead of ordering another", async () => {
    const w = world({ stock: { US: [n("+13135550101"), n("+13135550102")] }, refuse: { "+13135550101": { message: "The signal timed out" } } });
    expect(await giveNumber(w.as("a"), null, null, T)).toMatchObject({ ok: true, phone: "+13135550101" });
    expect(await giveNumber(w.as("a"), null, null, T + 30_000)).toMatchObject({ ok: true, fresh: false });
    expect(w.orders).toHaveLength(1);
  });
  it("an order that never arrived is replaced; a working number never is", async () => {
    const w = world({ stock: { US: [n("+13135550102")] } });
    w.lines.set("a", { from_number: "+13135550101", provider_number_id: "order-1", voice_ready: false, created_at: ago(11) });
    expect(await giveNumber(w.as("a"), null, null, T)).toMatchObject({ phone: "+13135550102", fresh: true });
    w.lines.set("b", { from_number: "+13135550109", provider_number_id: "order-2", voice_ready: true, created_at: ago(99999) });
    expect(await giveNumber(w.as("b"), null, null, T)).toMatchObject({ phone: "+13135550109", fresh: false });
    const o = world({ owned: ["+13135550105"] });
    o.lines.set("c", { from_number: "+13135550105", provider_number_id: null, voice_ready: false, created_at: ago(60) });
    expect(await giveNumber(o.as("c"), null, null, T)).toMatchObject({ phone: "+13135550105", fresh: false });
  });
  it("never buys a premium number", async () => {
    expect(ordinaryNumber(n("+1", 25))).toBe(false);
    expect(await giveNumber(world({ stock: { US: [n("+13135550101", 25)] } }).as("a"), null, null, T)).toEqual({ ok: false, why: "none" });
  });
  it("reads refusals and waits the right time", () => {
    expect(orderProblem(402)).toBe("blocked");
    expect(orderProblem(422, "Insufficient balance")).toBe("blocked");
    expect(orderProblem(422, "Number not available")).toBe("gone");
    expect(orderProblem(503)).toBe("unsure");
    expect(orderProblem(null)).toBe("unsure");
    expect(numberStale(ago(3), false, T)).toBe(true);
    expect(numberStale(ago(3), true, T)).toBe(false);
  });
});
