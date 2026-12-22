import { describe, expect, it } from "vitest";
import { boxFromProfile, quietLine } from "../src";
import { bestLevel, coverageLines, firstDeal, parseZips, planNotice, searchAddress, setupProfile, zipLevel } from "../src/setup";
import { splitAddress } from "../src/markets";

describe("two-question setup", () => {
  it("reads ZIPs however they're typed, each once, and ignores the rest", () => {
    expect(parseZips("48202, 48207 48202;19134\n123 480")).toEqual(["48202", "48207", "19134"]);
    expect(parseZips("")).toEqual([]);
    expect(parseZips("482021")).toEqual([]);
  });
  it("investors get 70%, no fee; the state comes from their ZIP, not Michigan", () => {
    const p = setupProfile(["19134"], "investor");
    expect(p).toMatchObject({ mode: "investor", strategy: "flip", min_fee: 0, buyer_percent_of_arv: 0.7, home_state: "PA", markets: ["19134"] });
    expect(setupProfile(["48202"], "investor").home_state).toBe("MI");
  });
  it("wholesalers start with a $10,000 fee their max offer subtracts", () => {
    const box = boxFromProfile(setupProfile(["48202"], "wholesaler"));
    expect(box.mode).toBe("wholesaler");
    expect(box.minFee).toBe(10000);
  });
});

describe("what works in a ZIP", () => {
  it("Detroit is automatic, the switched-on markets are on request, the rest is owners only", () => {
    expect(zipLevel("48202")).toBe("auto");
    expect(zipLevel("19134")).toBe("check");
    expect(zipLevel("44105")).toBe("check");
    expect(zipLevel("60629")).toBe("check");
    expect(zipLevel("43206")).toBe("leads");
    expect(zipLevel("77002")).toBe("leads");
  });
  it("says it per group, and never promises values where there are none", () => {
    const lines = coverageLines(["48202", "77002"]);
    expect(lines).toHaveLength(2);
    expect(lines[1]).toMatch(/77002.*can't value/);
    expect(coverageLines([])).toEqual([]);
  });
  it("a lead outside Detroit is searched with its ZIP, so it isn't looked up in Detroit", () => {
    expect(searchAddress("123 MAIN ST", "48202")).toBe("123 MAIN ST");
    const a = searchAddress("123 MAIN ST", "19134");
    expect(splitAddress(a)).toEqual({ street: "123 MAIN", zip: "19134" });
    expect(searchAddress("123 Main St, Philadelphia 19134", "19134")).toBe("123 Main St, Philadelphia 19134");
  });
});

describe("where setup ends", () => {
  const base = { zips: ["48202"], dealId: null, leads: 0, topLead: null, finished: false };
  it("opens the deal as soon as there is one", () => {
    expect(firstDeal({ ...base, dealId: "d1" })).toEqual({ kind: "deal", dealId: "d1" });
  });
  it("waits while the agents work", () => {
    expect(firstDeal({ ...base, leads: 40 }).kind).toBe("working");
  });
  it("Philadelphia ends on its best lead, ready to value", () => {
    const r = firstDeal({ ...base, zips: ["19134"], leads: 1200, topLead: { address: "1 A ST", zip: "19134" }, finished: true });
    expect(r).toMatchObject({ kind: "check", address: "1 A ST, 19134" });
  });
  it("where nothing can be valued, it says so and shows the owners", () => {
    const r = firstDeal({ ...base, zips: ["43206"], leads: 12, topLead: { address: "1 A ST", zip: "43206" }, finished: true });
    expect(r.kind).toBe("leads");
    expect((r as { body: string }).body).toMatch(/can't value/);
  });
  it("finding nothing is said plainly", () => {
    expect(firstDeal({ ...base, zips: ["99501"], finished: true })).toMatchObject({ kind: "later", title: "No owners found in your ZIPs yet" });
    expect(firstDeal({ ...base, finished: true, timedOut: true })).toMatchObject({ kind: "later", title: "Your agents are still working" });
  });
});

describe("the plan step", () => {
  const p = { agentsOn: true, enforceAt: "2027-01-01T06:00:00Z", subscribed: false, comped: false, status: null };
  const dec = new Date("2026-12-22T20:00:00Z");
  it("before launch: free until January 1, in Central time", () => {
    expect(planNotice(p, dec)).toMatchObject({ kind: "soon", title: "Free until January 1" });
  });
  it("agents off without a plan: says so, with the trial", () => {
    expect(planNotice({ ...p, agentsOn: false })).toMatchObject({ kind: "off", button: "START FREE TRIAL" });
  });
  it("a past subscriber isn't promised a second trial; a paused one is told to resume", () => {
    expect(planNotice({ ...p, agentsOn: false, status: "canceled" })?.body).not.toMatch(/trial/);
    expect(planNotice({ ...p, agentsOn: false, status: "paused" })?.button).toBe("RESUME");
  });
  it("says nothing to subscribers, comped accounts, or when the server didn't say", () => {
    expect(planNotice({ ...p, subscribed: true }, dec)).toBeNull();
    expect(planNotice({ ...p, comped: true }, dec)).toBeNull();
    expect(planNotice({ ...p, agentsOn: undefined }, dec)).toBeNull();
    expect(planNotice({ ...p, agentsOn: null }, dec)).toBeNull();
  });
});

describe("a quiet home screen outside Detroit", () => {
  const quiet = (zip: string) => quietLine({ zips: [zip], openDeals: 0, level: bestLevel([zip]) });
  it("doesn't say deals are coming where agents can't value houses", () => {
    expect(quiet("43206").body).toMatch(/can't value/);
    expect(quiet("19134").body).toMatch(/pick a house/i);
    expect(quiet("48202").body).toMatch(/looking for deals/);
  });
});
