import { describe, expect, it } from "vitest";
import { fetchDetroitGradeSales } from "../src/sources/detroit";

const today = new Date("2026-12-27T12:00:00Z");
const row = (p: string, d: string, pr: number, terms = "03-ARM'S LENGTH", address = `${p} SAMPLE`) => ({ attributes: { parcel_id: p, address, sale_date: Date.parse(d), amt_sale_price: pr, term_of_sale: terms } });
const reply = (b: unknown) => new Response(JSON.stringify(b), { status: 200 });

describe("Detroit sales for grading", () => {
  it("reads two years a quarter at a time and follows full pages", async () => {
    const urls: URL[] = [];
    const sales = await fetchDetroitGradeSales(today, (async (u: string) => {
      const url = new URL(u); urls.push(url);
      const where = url.searchParams.get("where")!, offset = Number(url.searchParams.get("resultOffset"));
      if (!where.includes("sale_date>=DATE '2026-10-01'")) return reply({ features: [] });
      return offset === 0 ? reply({ features: [row("2", "2026-11-02", 90000), row("1", "2026-11-01", 80000, "QUIT CLAIM")], exceededTransferLimit: true }) : reply({ features: [row("3", "2026-12-01", 70000)] });
    }) as unknown as typeof fetch);
    expect(sales).toEqual([{ p: "1", d: "2026-11-01", pr: 80000, a: false }, { p: "2", d: "2026-11-02", pr: 90000, a: true }, { p: "3", d: "2026-12-01", pr: 70000, a: true }]);
    expect(urls[0].searchParams.get("where")).toContain("2024-12-27");
    expect(urls.some((u) => /grantor|grantee/.test(u.search))).toBe(false); // no names are asked for
  });
  it("keeps the first record of a sale listed twice", async () => {
    let once = false;
    const sales = await fetchDetroitGradeSales(today, (async () => { if (once) return reply({ features: [] }); once = true; return reply({ features: [row("1", "2026-06-09", 80000), row("1", "2026-06-01", 80000)] }); }) as unknown as typeof fetch);
    expect(sales.map((s) => s.d)).toEqual(["2026-06-01"]);
  });
  it("stops rather than grade on part of the sales", async () => {
    let n = 0;
    await expect(fetchDetroitGradeSales(today, (async () => (++n > 3 ? new Response("", { status: 504 }) : reply({ features: [] }))) as unknown as typeof fetch)).rejects.toThrow(/county service failed/);
  });
});
