import { afterEach, describe, expect, it, vi } from "vitest";
import { parcelsInZip } from "../../../supabase/functions/_shared/marketLeads";

/** A database that, like the live one, answers with at most 1,000 rows however many are asked for. */
function database(total: number) {
  const asked: string[] = [];
  vi.stubGlobal("fetch", async (u: string | URL) => {
    const q = new URL(String(u), "http://db.test").searchParams;
    asked.push(String(u));
    const off = Number(q.get("offset")), n = Math.max(0, Math.min(1000, Number(q.get("limit")), total - off));
    return new Response(JSON.stringify(Array.from({ length: n }, (_, i) => ({ parcelId: String(off + i) }))));
  });
  return asked;
}
afterEach(() => vi.unstubAllGlobals());

describe("a ZIP with more parcels than one page", () => {
  it.each([0, 999, 1000, 1001, 2212])("reads all %i, each once", async (total) => {
    database(total);
    const rows = await parcelsInZip("30349");
    expect(new Set(rows.map((r) => r.parcelId)).size).toBe(total);
    expect(rows.length).toBe(total);
  });
});
