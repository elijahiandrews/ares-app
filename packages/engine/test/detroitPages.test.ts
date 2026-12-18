import { describe, expect, it } from "vitest";
import { fetchDetroitSales, nearbySalesPageUrl } from "../src/sources/detroit";

// A fake county: every sales query returns pages of at most 1,000 rows, as the real one does.
function county(zipRows: number, nearRows: number) {
  const calls: string[] = [];
  const fake = (async (input: string | URL) => {
    const url = new URL(String(input));
    calls.push(url.toString());
    const where = url.searchParams.get("where") ?? "";
    if (url.pathname.includes("parcel") || where.startsWith("parcel_id IN")) return new Response(JSON.stringify({ features: [] }));
    const near = url.searchParams.has("geometry");
    const q1 = where.includes(">=DATE '2026-10-01'");
    const total = q1 ? (near ? nearRows : zipRows) : 0;
    const offset = Number(url.searchParams.get("resultOffset") ?? 0);
    const n = Math.max(0, Math.min(1000, total - offset));
    const features = Array.from({ length: n }, (_, i) => ({
      attributes: { parcel_id: `${near ? "N" : "Z"}${offset + i}`, address: `${offset + i} ${near ? "NEAR" : "ZIP"} ST`, sale_date: Date.UTC(2026, 10, 1), amt_sale_price: 50000 + i, grantor: "A", grantee: "B", term_of_sale: "VALID ARMS LENGTH", property_class_description: "RESIDENTIAL-IMPROVED", zip_code: "48213", latitude: 42.4, longitude: -83 },
    }));
    return new Response(JSON.stringify({ features, exceededTransferLimit: offset + n < total }));
  }) as unknown as typeof fetch;
  return { fake, calls };
}

describe("Detroit sales pages", () => {
  it("follows the nearby query past the county's 1,000-row page, a quarter at a time", async () => {
    const { fake, calls } = county(10, 2500);
    await fetchDetroitSales("48213", new Date("2026-12-18T12:00:00Z"), fake, { lat: 42.4, lng: -83 }, 3);
    const nearCalls = calls.filter((c) => c.includes("geometry="));
    const offsets = nearCalls.map((c) => Number(new URL(c).searchParams.get("resultOffset"))).sort((a, b) => a - b);
    expect(offsets.filter((o) => o > 0)).toEqual([1000, 2000]);
  });
  it("bounds each nearby page by quarter and orders it so offsets are stable", () => {
    const u = new URL(nearbySalesPageUrl(42.4, -83, "2026-10-01", "2027-01-01", 1000));
    expect(u.searchParams.get("where")).toBe("sale_date>=DATE '2026-10-01' AND sale_date<DATE '2027-01-01'");
    expect(u.searchParams.get("orderByFields")).toBe("sale_date,parcel_id");
    expect(u.searchParams.get("resultOffset")).toBe("1000");
  });
});
