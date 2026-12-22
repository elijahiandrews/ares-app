import { describe, expect, it } from "vitest";
import { boxFromProfile, fitsBuyBox, quietLine } from "../src";
import { bestLevel, boxExample, boxProblem, boxStart, setupLeft, coverageLines, firstDeal, parseZips, planNotice, searchAddress, setupProfile, zipLevel } from "../src/setup";
import { splitAddress } from "../src/markets";

describe("setup", () => {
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

describe("the buy box step", () => {
  const typed = (x: object) => ({ ...boxStart(), ...x });
  it("left alone, it saves the standard numbers and no limits", () => {
    expect(setupProfile(["48202"], "investor", boxStart())).toEqual(setupProfile(["48202"], "investor"));
    expect(setupProfile(["48202"], "investor")).toMatchObject({ price_max: null, sqft_min: null, sqft_max: null, rehab_heavy: 60, buyer_percent_of_arv: 0.7 });
  });
  it("what they type is what the agents use", () => {
    const box = boxFromProfile(setupProfile(["48202"], "wholesaler", typed({ priceMax: "$60,000", sqftMin: "900", sqftMax: "1,800", percent: "65", fee: "7500", gut: "80" })));
    expect(box).toMatchObject({ priceMax: 60000, sqftMin: 900, sqftMax: 1800, buyerPercentOfArv: 0.65, minFee: 7500, rehabPerSqft: 80 });
    expect(fitsBuyBox({ maxOffer: 61000, comps: 5, sqft: 1200 }, box).fits).toBe(false);
    expect(fitsBuyBox({ maxOffer: 50000, comps: 5, sqft: 800 }, box).fits).toBe(false);
    expect(fitsBuyBox({ maxOffer: 50000, comps: 5, sqft: 1200 }, box).fits).toBe(true);
  });
  it("blank numbers fall back to standard; a $0 fee stays $0; investors never carry a fee", () => {
    expect(setupProfile([], "wholesaler", typed({ percent: "", fee: "", gut: "" }))).toMatchObject({ buyer_percent_of_arv: 0.7, min_fee: 10000, rehab_heavy: 60 });
    expect(setupProfile([], "wholesaler", typed({ fee: "0" })).min_fee).toBe(0);
    expect(setupProfile([], "investor", typed({ fee: "9000" })).min_fee).toBe(0);
  });
  it("a cheap full gut keeps lighter repairs at or under it", () => {
    expect(setupProfile([], "investor", typed({ gut: "30" }))).toMatchObject({ rehab_light: 25, rehab_medium: 30, rehab_heavy: 30 });
  });
  it("says what's wrong in plain words", () => {
    expect(boxProblem(boxStart())).toBeNull();
    expect(boxProblem(typed({ percent: "170" }))).toMatch(/percent/);
    expect(boxProblem(typed({ percent: "0" }))).toMatch(/percent/);
    expect(boxProblem(typed({ gut: "0" }))).toMatch(/Repairs/);
    expect(boxProblem(typed({ priceMax: "0" }))).toMatch(/blank/);
    expect(boxProblem(typed({ sqftMin: "2000", sqftMax: "1000" }))).toMatch(/smallest/);
  });
  it("the example is the real max offer math", () => {
    expect(boxExample("investor", boxStart())).toContain("offer up to $68,000");
    expect(boxExample("wholesaler", boxStart())).toMatch(/minus your \$10,000 fee: offer up to \$58,000/);
    expect(boxExample("investor", typed({ gut: "200" }))).toContain("nothing left");
  });
});

describe("what's left to set up", () => {
  it("a wholesaler needs a buyer, an investor doesn't", () => {
    expect(setupLeft({ mode: "wholesaler" }, 0).map((x) => x.key)).toEqual(["caller", "buyer", "title"]);
    expect(setupLeft({ mode: "investor" }, 0).map((x) => x.key)).toEqual(["caller", "title"]);
  });
  it("goes away when it's done, and doesn't claim there are no buyers when that isn't known", () => {
    expect(setupLeft({ mode: "wholesaler", full_name: "A B", phone: "1", title_company: "T" }, 1)).toEqual([]);
    expect(setupLeft({ mode: "wholesaler", full_name: "A B", phone: "1", title_company: "T" }, null)).toEqual([]);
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
  it("a buy box nothing fits says so, instead of still working", () => {
    const r = firstDeal({ ...base, leads: 400, priced: 25, fits: 0, finished: true });
    expect(r).toMatchObject({ kind: "nofit", title: "Nothing fits your buy box yet" });
    expect(firstDeal({ ...base, leads: 400, priced: 25, fits: 2, finished: true })).toMatchObject({ title: "Your agents found 400 owners" });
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
