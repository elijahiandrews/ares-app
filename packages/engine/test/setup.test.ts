import { describe, expect, it } from "vitest";
import { boxFromProfile, fitsBuyBox, quietLine } from "../src";
import { homeExample, setupLanding, bestLevel, boxExample, boxProblem, boxStart, setupLeft, coverageLines, firstDeal, parseZips, planNotice, searchAddress, setupProfile, zipLevel } from "../src/setup";
import { splitAddress } from "../src/markets";
import { levelLabel } from "../src/rehabCondition";
import { closingChecklist } from "../src/agents";
import { maxOffer } from "../src/offer";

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
  it("asks for the AcqDesk number only when it's known there is none", () => {
    const done = { mode: "investor", full_name: "A B", phone: "1", title_company: "T" };
    expect(setupLeft(done, 0, false).map((x) => x.key)).toEqual(["number"]);
    expect(setupLeft(done, 0, true)).toEqual([]);
    expect(setupLeft(done, 0, null)).toEqual([]);
  });
});

describe("what works in a ZIP", () => {
  it("every graded place is automatic, the rest is owners only", () => {
    expect(zipLevel("48202")).toBe("auto");
    for (const z of ["19134", "44105", "60629", "33610", "21218", "06606", "08753"]) expect(zipLevel(z)).toBe("auto");
    expect(zipLevel("45011")).toBe("leads");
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
  it("Philadelphia waits for its first values like Detroit", () => {
    const r = firstDeal({ ...base, zips: ["19134"], leads: 1200, topLead: { address: "1 A ST", zip: "19134" }, finished: true });
    expect(r).toMatchObject({ kind: "later", title: "Your agents found 1,200 owners" });
  });
  it("where nothing can be valued, it says so and shows the owners", () => {
    const r = firstDeal({ ...base, zips: ["45011"], leads: 12, topLead: { address: "1 A ST", zip: "45011" }, finished: true });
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
    expect(quiet("45011").body).toMatch(/can't value/);
    expect(quiet("19134").body).toMatch(/looking for deals/);
    expect(quiet("48202").body).toMatch(/looking for deals/);
  });

  // Solo homebuyers (Elijah, Dec 22): the old homebuyer mode, improved
  it("homebuyer setup saves the budget, no fee and no investor price limit", () => {
    const p = setupProfile(["48202"], "homebuyer", { ...boxStart(), budget: "250000", priceMax: "90000" });
    expect(p.mode).toBe("homebuyer");
    expect(p.max_budget).toBe(250000);
    expect(p.price_max).toBeNull();
    expect(p.min_fee).toBe(0);
    expect("max_budget" in setupProfile(["48202"], "investor")).toBe(false);
    expect(boxProblem({ ...boxStart(), budget: "0" })).toMatch(/budget/);
    expect(boxProblem({ ...boxStart(), budget: "" })).toBeNull();
  });
  it("a move-in ready home takes nothing off for repairs; investors still pay the light rate", () => {
    const home = boxFromProfile(setupProfile([], "homebuyer"), "light");
    expect(home.rehabPerSqft).toBe(0);
    expect(maxOffer(200000, 0, home).maxOffer).toBe(200000);
    expect(boxFromProfile(setupProfile([], "homebuyer"), "medium").rehabPerSqft).toBe(40);
    expect(boxFromProfile(setupProfile([], "homebuyer")).rehabPerSqft).toBe(60);
    expect(boxFromProfile(setupProfile([], "investor"), "light").rehabPerSqft).toBe(25);
    expect(boxFromProfile(setupProfile([], "wholesaler"), "light").rehabPerSqft).toBe(25);
  });
  it("the homebuyer example uses the engine's math and never goes above the budget", () => {
    expect(homeExample(boxStart())).toBe("Example: a 1,200 sq ft house where fixed-up homes sell for $200,000. Move-in ready: offer up to $200,000. Needs work: up to $152,000. Full gut: up to $128,000.");
    const capped = boxExample("homebuyer", { ...boxStart(), budget: "140000" });
    expect(capped).toContain("Move-in ready: offer up to $140,000.");
    expect(capped).toContain("Full gut: up to $128,000.");
    expect(capped).toContain("Never above your $140,000 budget.");
  });
  it("homebuyers land on one address after setup and see their own condition words", () => {
    expect(setupLanding("homebuyer")).toBe("analyze");
    expect(setupLanding("investor")).toBe("first");
    expect(setupLanding(null)).toBe("first");
    expect(levelLabel("light", "homebuyer")).toBe("Move-in ready");
    expect(levelLabel("light", "investor")).toBe("Light");
    expect(levelLabel("heavy", "homebuyer")).toBe("Full gut");
  });
  it("the homebuyer closing checklist covers buying without an agent and still drafts nothing", () => {
    const list = closingChecklist("homebuyer", "MI");
    expect(list.map((i) => i.key)).toContain("rep");
    expect(list.find((i) => i.key === "rep")!.body).toMatch(/without an agent/);
    expect(closingChecklist("investor", "MI").map((i) => i.key)).not.toContain("rep");
    expect(closingChecklist("wholesaler", "MI").map((i) => i.key)).not.toContain("rep");
  });
  it("a homebuyer is told about the 7-day free trial, like everyone (Dec 23)", () => {
    const off = planNotice({ agentsOn: false, enforceAt: null, subscribed: false, comped: false, status: null, mode: "homebuyer" })!;
    expect(off.body).toMatch(/7-day free trial/);
    const soon = planNotice({ agentsOn: true, enforceAt: "2027-01-01T06:00:00Z", subscribed: false, comped: false, status: null, mode: "homebuyer" }, new Date("2026-12-23T00:00:00Z"))!;
    expect(soon.body).toMatch(/Starter plan.*7-day free trial/);
    const inv = planNotice({ agentsOn: false, enforceAt: null, subscribed: false, comped: false, status: null, mode: "investor" })!;
    expect(inv.button).toBe("START FREE TRIAL");
  });
});
