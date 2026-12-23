import { describe, expect, it } from "vitest";
import { SETUP_DEFAULTS } from "../src/setup";
import { inWords, readMode, showsAgent, switchPatch, VERSION_ORDER, VERSIONS, versionOf } from "../src/appMode";

const tabs = (m: keyof typeof VERSIONS) => VERSIONS[m].tabs.map(([k]) => k);

describe("the three versions of the app", () => {
  it("offers homebuyer, investor and wholesaler, each once", () => {
    expect(VERSION_ORDER).toEqual(["homebuyer", "investor", "wholesaler"]);
    for (const m of VERSION_ORDER) expect(VERSIONS[m].mode).toBe(m);
  });
  it("reads only a real choice", () => {
    expect(readMode("wholesaler")).toBe("wholesaler");
    for (const bad of ["", "admin", "toString", "__proto__", null, undefined, 3, {}]) expect(readMode(bad)).toBeNull();
  });
  it("shows an account with no mode the investor version", () => {
    expect(versionOf(null).mode).toBe("investor");
    expect(versionOf("nonsense").mode).toBe("investor");
  });
  it("a homebuyer sees none of the investor's or wholesaler's tools", () => {
    for (const k of ["messages", "bulk", "rentals", "learn"] as const) expect(tabs("homebuyer")).not.toContain(k);
    expect(Object.values(VERSIONS.homebuyer.tools).some(Boolean)).toBe(false);
    expect(VERSIONS.homebuyer.commandCenter).toBe(false);
    expect(VERSIONS.homebuyer.plans).toBe("homebuyer");
  });
  it("a homebuyer never sees an agent the Homebuyer plan doesn't have", () => {
    const v = VERSIONS.homebuyer;
    for (const a of ["scout", "pricer", "analyst", "logger", "closer"]) expect(showsAgent(v, a)).toBe(true);
    for (const a of ["envoy", "matchmaker", "offer", "auditor", null]) expect(showsAgent(v, a)).toBe(false);
    expect(showsAgent(VERSIONS.investor, "envoy")).toBe(true);
  });
  it("rentals are the investor's, buyers and buyer intros the wholesaler's", () => {
    expect(tabs("investor")).toContain("rentals");
    expect(tabs("wholesaler")).not.toContain("rentals");
    expect(VERSIONS.wholesaler.tabs.find(([k]) => k === "buyers")?.[1]).toBe("Buyers");
    expect(VERSIONS.investor.tabs.find(([k]) => k === "buyers")?.[1]).toBe("Contacts");
    expect(VERSIONS.wholesaler.tools.gmail).toBe(true);
    expect(VERSIONS.investor.tools.gmail).toBe(false);
  });
  it("every version has the same homepage, first in the bar, and reloads on it", () => {
    for (const m of VERSION_ORDER) {
      expect(VERSIONS[m].tabs[0]).toEqual(["site", "Home"]);
      expect(VERSIONS[m].reload).toBe("site");
    }
  });
  it("every version starts and reloads on a screen it has", () => {
    for (const m of VERSION_ORDER) {
      expect(tabs(m)).toContain(VERSIONS[m].start);
      expect(tabs(m)).toContain(VERSIONS[m].reload);
      expect(new Set(tabs(m)).size).toBe(tabs(m).length);
      for (const [k] of VERSIONS[m].phoneTabs) expect(tabs(m)).toContain(k);
    }
  });
  it("puts agent notes in a homebuyer's words and leaves the others alone", () => {
    const line = "9 SAMPLE CT fits your buy box: max offer $90,000";
    expect(inWords(VERSIONS.homebuyer, line)).toBe("9 SAMPLE CT fits your budget: offer up to $90,000");
    expect(inWords(VERSIONS.homebuyer, "Scanned 12345: 12 new leads")).toBe("Scanned 12345: 12 new homes");
    expect(inWords(VERSIONS.investor, line)).toBe(line);
  });
  it("switching fills in only what the new version's max offer needs", () => {
    expect(switchPatch({ strategy: "flip", min_fee: 0 }, "wholesaler")).toEqual({ mode: "wholesaler", strategy: "wholesale", min_fee: SETUP_DEFAULTS.assignmentFee });
    expect(switchPatch({ strategy: "wholesale", min_fee: 7000 }, "wholesaler").min_fee).toBe(7000);
    expect(switchPatch({ strategy: "wholesale", min_fee: 7000 }, "investor")).toEqual({ mode: "investor", strategy: "flip", min_fee: 0 });
    expect(switchPatch({ strategy: "rental", min_fee: 0 }, "homebuyer")).toEqual({ mode: "homebuyer", min_fee: 0 });
  });
});
