import { describe, expect, it } from "vitest";
import { ATLAS_LOADS, sodaDistressSource } from "../src/atlasLoad";
import { DISTRESS_KINDS, PERSON_COLUMN, distressColumns } from "../src/sources/arcDistress";
import { SODA_DISTRESS_LIST, cookPin, sodaDistressPageUrl, type SodaDistress } from "../src/sources/sodaDistress";

// A made-up dataset: invented columns, streets and ids.
const C: SodaDistress = {
  id: "zz-test-city-land", market: "zz-test", state: "IL", kind: "land_bank", label: "Test city land",
  resource: "https://example.test/resource/abcd-1234.json", page: 3,
  fields: { key: "id", parcel: "pin", address: "address", zip: "zip_code", date: "acquired", status: "status" },
  keep: ["zoning", "sold_on", "land_value", "owner_name"], parcelRule: cookPin, terms: "test", checked: "2026-12-25",
};
// Socrata sends every value as text and leaves a blank column out of the row.
const row = (over: Record<string, unknown> = {}) => ({ id: "101", pin: "99-99-999-001-0000", address: "12 S SAMPLE ST", zip_code: "60601", acquired: "2004-03-09T00:00:00.000", status: "Owned by City", zoning: "RS-3", land_value: "12500.0", owner_name: "SHOULD NEVER BE SAVED", ...over });

describe("Socrata distress datasets (Beacon)", () => {
  it("asks only for the entry's columns, in the dataset's own row order, a page at a time", () => {
    const u = new URL(sodaDistressPageUrl(C, 6));
    expect(u.origin + u.pathname).toBe("https://example.test/resource/abcd-1234.json");
    expect(u.searchParams.get("$select")).toBe("id,pin,address,zip_code,acquired,status,zoning,sold_on,land_value");
    expect(u.searchParams.get("$order")).toBe(":id");
    expect(u.searchParams.get("$limit")).toBe("3");
    expect(u.searchParams.get("$offset")).toBe("6");
    expect(u.searchParams.has("$where")).toBe(false);
    expect(new URL(sodaDistressPageUrl({ ...C, where: "status <> 'Sold'" }, 0)).searchParams.get("$where")).toBe("status <> 'Sold'");
    expect(distressColumns(C)).not.toContain("owner_name");
  });

  it("saves a row as the source states it, with the parcel id in the market's form and no name", () => {
    const s = sodaDistressSource(C);
    const out = s.read([row(), row({ id: "102", pin: "99-99-999-002-0000", status: "Sold", sold_on: "2019-06-01T00:00:00.000", zip_code: "0", acquired: undefined, land_value: undefined })], "2026-12-25");
    expect(out.returned).toBe(2);
    expect(out.rows[0]).toMatchObject({
      market: "zz-test", kind: "land_bank", record_key: "101", parcel_id: "99999990010000", address: "12 S SAMPLE ST", zip: "60601",
      event_date: "2004-03-09", amount: null, status: "Owned by City", source: "zz-test-city-land", source_as_of: "2026-12-25",
      data: { zoning: "RS-3", land_value: "12500.0" },
    });
    // a sold lot is kept with its status; a "0" ZIP and a missing date are null, never a guess
    expect(out.rows[1]).toMatchObject({ record_key: "102", status: "Sold", zip: null, event_date: null, data: { zoning: "RS-3", sold_on: "2019-06-01T00:00:00.000" } });
    expect(JSON.stringify(out.rows)).not.toContain("SHOULD NEVER");
  });

  it("keeps a row once when a page repeats it, skips a row with no id, and nulls placeholder dates", () => {
    const s = sodaDistressSource(C);
    const out = s.read([row(), row({ status: "Leased" }), row({ id: " " }), row({ id: "103", acquired: "1900-01-01T00:00:00.000" })], "2026-12-25");
    expect(out.returned).toBe(4);
    expect(out.rows.map((r) => [r.record_key, r.status, r.event_date])).toEqual([["101", "Leased", "2004-03-09"], ["103", "Owned by City", null]]);
  });

  it("moves by the rows returned and stops on a short or empty page, or on an answer that isn't rows", () => {
    const s = sodaDistressSource(C);
    expect(s.next(0, 3)).toBe(3);
    expect(s.next(3, 2)).toBeNull();
    expect(s.next(6, 0)).toBeNull();
    expect(s.read({ message: "not rows" }, "2026-12-25")).toEqual({ returned: 0, rows: [] });
  });

  it("writes a Cook PIN as 14 digits and leaves anything else as stated", () => {
    expect(cookPin("99-99-999-001-0000")).toBe("99999990010000");
    expect(cookPin("99999990010000")).toBe("99999990010000");
    expect(cookPin("99-99-999-001")).toBe("99-99-999-001");
  });

  it("registers only datasets whose columns and terms were read, and none of their columns holds a name", () => {
    for (const c of SODA_DISTRESS_LIST) {
      expect(/^\d{4}-\d{2}-\d{2}$/.test(c.checked) && c.terms.length > 0 && DISTRESS_KINDS.includes(c.kind), c.id).toBe(true);
      expect(c.resource.startsWith("https://") && c.resource.endsWith(".json"), c.id).toBe(true);
      const named = [c.fields.key, c.fields.parcel, c.fields.address, c.fields.zip, c.fields.date, c.fields.amount, c.fields.status, ...(c.keep ?? [])].flat().filter((k): k is string => !!k);
      expect(named.filter((k) => PERSON_COLUMN.test(k)), c.id).toEqual([]);
      expect(ATLAS_LOADS.find((s) => s.id === c.id)?.table, c.id).toBe("market_distress");
    }
    expect(SODA_DISTRESS_LIST.map((c) => [c.id, c.market, c.kind])).toEqual([["cook-chicago-city-land", "cook", "land_bank"]]);
  });
});
