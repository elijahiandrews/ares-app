import { afterEach, describe, expect, it, vi } from "vitest";
import { buyersNear, streetSales, withSales } from "../../../supabase/functions/_shared/illinoisSales";
import { recordFromAddress } from "../src/countyRecord";

const row = (n: number, price: number, day: string, more: Record<string, unknown> = {}) => ({ status: "Deed Recorded", document_number: `D${n}${day}`, declaration_id: "1", date_recorded: `${day}T00:00:00.000`, line_1_county: "Sample", line_1_street: `${n} SAMPLE ST`, line_1_zip_code: "610080000", line_1_primary_pin: `0${n}`, line_2_total_parcels: "1", line_8_current_use: "B", line_13_net_consideration: String(price), ...more });
const answers = (rows: unknown[]) => { const asked: string[] = []; const f = (async (u: string) => { asked.push(new URL(u).searchParams.get("$where") + " | " + new URL(u).searchParams.get("$select")); return new Response(JSON.stringify(rows)); }) as unknown as typeof fetch; return { f, asked }; };
const rec = (state = "IL", confirmedBy: "nad" | "census" = "nad") => recordFromAddress({ address: "107 Sample St", zip: "61008", state, city: null, county: null, lat: 42, lng: -88, building: null, confirmedBy });
const today = new Date("2026-12-27T12:00:00Z");
const street = [101, 105, 109, 113].map((n, i) => row(n, 250_000 + i * 1000, "2026-03-01"));
afterEach(() => vi.restoreAllMocks());

describe("Illinois recorded sales, read live", () => {
  it("values a house from its street and says where the sales came from", async () => {
    const { f, asked } = answers(street), r = await withSales(rec(), 8000, f, today);
    expect(r.fromSales!.value!.street!.sales).toBe(4); expect(r.fromSales!.source).toMatch(/MyDec/);
    expect(asked[0]).toContain("%SAMPLE%"); expect(asked[0]).toContain(">= '61008'"); expect(asked[0]).not.toMatch(/buyer_name|seller_name|preparer/);
  });
  it("leaves marked-down deeds out: related parties, auctions, bundles", async () => {
    const { f } = answers([...street.slice(0, 2), row(109, 250_000, "2026-03-01", { line_10b_sale_between_related: true }), row(113, 250_000, "2026-03-01", { line_2_total_parcels: "4" })]);
    expect((await withSales(rec(), 8000, f, today)).fromSales!.value).toBeNull();
  });
  it("asks nothing in a state that hasn't passed, and never confirms an address Census only guessed at", async () => {
    const { f, asked } = answers(street);
    expect((await withSales(rec("TX"), 8000, f, today)).fromSales).toBeUndefined(); expect(asked).toHaveLength(0);
    expect((await withSales(rec("IL", "census"), 8000, f, today)).fromSales).toBeUndefined();
    expect((await withSales(rec("IL", "census"), 8000, answers([...street, row(107, 200_000, "2020-05-01")]).f, today)).fromSales!.last!.price).toBe(200_000);
  });
  it("asks twice, then says the state didn't answer", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    let n = 0; const f = (async () => { n++; throw new Error("slow"); }) as unknown as typeof fetch;
    expect((await withSales(rec(), 8000, f, today)).fromSales!.why).toMatch(/isn't answering/); expect(n).toBe(2);
  });
  it("can't be steered by what was typed", async () => {
    const { f, asked } = answers([]);
    await streetSales("12 O'BRIEN') OR 1=1 -- ST", "61008", 8000, f);
    expect(asked[0]?.split(" | ")[0].match(/'/g)!.length % 2).toBe(0); expect(asked[0]).not.toContain("1=1");
    expect(await streetSales("12 Oak St", "61008' OR", 8000, f)).toEqual([]);
  });
  it("widens to the ZIPs around when few companies buy in this one, but not across Chicago", async () => {
    const buys = [1, 2].map((n) => row(n, 120_000, `2026-0${n}-01`, { step_4_buyer_name: "SAMPLE HOMES LLC", step_4_seller_name: "X" }));
    const a = answers(buys); expect((await buyersNear("61008", 120_000, a.f, today)).buyers[0].name).toBe("SAMPLE HOMES LLC"); expect(a.asked).toHaveLength(2);
    const b = answers(buys); await buyersNear("60632", 120_000, b.f, today); expect(b.asked).toHaveLength(1);
  });
});
