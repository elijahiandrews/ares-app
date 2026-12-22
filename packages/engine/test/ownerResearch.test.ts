import { describe, expect, it } from "vitest";
import { callGate, dncClearLine, dncListedLine, foundNumberLine, greeting, isCompanyOwner, ownerRoutes, publishedOwner } from "../src";

// Synthetic owners. Not real records.
const at = (d: string) => `2026-12-${d}T15:00:00Z`;

describe("owner routes", () => {
  it("starts with the tax-roll mailing address", () => {
    const r = ownerRoutes({ owner: "DOE, JANE", ownerMailing: "1 Example Rd, Atlanta, GA", address: "1234 TEST ST", city: "Detroit" });
    expect(r[0]).toMatchObject({ url: null, value: "1 Example Rd, Atlanta, GA" });
    expect(r.some((x) => /registry/i.test(x.label))).toBe(false);
    expect(r.at(-1)!.url).toMatch(/^https:\/\/www\.google\.com\/search\?q=/);
  });
  it("sends company owners to their state's business registry", () => {
    const mi = ownerRoutes({ owner: "EXAMPLE HOLDINGS LLC", ownerMailing: null, address: "x", state: "MI" });
    expect(mi[0].url).toBe("https://www.michigan.gov/corpentitysearch");
    const il = ownerRoutes({ owner: "EXAMPLE HOLDINGS LLC", ownerMailing: null, address: "x", state: "IL" });
    expect(il[0].url).toContain("ilsos.gov");
  });
  it("has nothing to search without an owner name", () => expect(ownerRoutes({ owner: null, ownerMailing: null, address: "x" })).toEqual([]));
  it("sends the user to the city's record when the county publishes no name, never a search for the placeholder", () => {
    const r = ownerRoutes({ owner: "Owner name not published", ownerMailing: "9 OTHER RD", address: "1 TEST ST", state: "MI" });
    expect(r[0]).toMatchObject({ value: "9 OTHER RD" });
    expect(r[0].why).toMatch(/city and ZIP/);
    expect(r[1].url).toBe("https://www.bsaonline.com");
    expect(r.some((x) => /not%20published/i.test(x.url ?? ""))).toBe(false);
    expect(publishedOwner("Owner name not published")).toBeNull();
    expect(greeting({ address: "1 TEST ST", sellerName: "Owner name not published" } as never)).toBe("Hello,");
  });
  it("tells companies from people", () => {
    expect(isCompanyOwner("SAMPLE PROPERTIES INC")).toBe(true);
    expect(isCompanyOwner("DOE, JANE")).toBe(false);
  });
});

describe("calling a found number", () => {
  const phone = "(313) 555-0199";
  const found = { body: foundNumberLine(phone, "company website"), created_at: at("01") };
  it("is blocked until the DNC check", () => {
    expect(callGate(phone, [found])).toMatchObject({ ok: false, found: true, why: "DNC not checked" });
  });
  it("opens on a clear check and stays shut on a listed one", () => {
    expect(callGate(phone, [found, { body: dncClearLine(phone), created_at: at("02") }]).ok).toBe(true);
    expect(callGate(phone, [found, { body: dncListedLine(phone), created_at: at("02") }]).ok).toBe(false);
  });
  it("uses the latest check", () => {
    const ev = [found, { body: dncClearLine(phone), created_at: at("02") }, { body: dncListedLine(phone), created_at: at("05") }];
    expect(callGate(phone, ev).ok).toBe(false);
  });
  it("leaves numbers the person gave the user alone", () => expect(callGate("313-555-0100", [found])).toMatchObject({ ok: true, found: false }));
  it("never says a found number may be texted", () => expect(foundNumberLine(phone, "x")).toMatch(/Not consent to text/));
});
