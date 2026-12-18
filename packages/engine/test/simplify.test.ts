import { describe, expect, it } from "vitest";
import { dealPanels, extraTabs, morePanels, quietLine } from "../src";

const base = { mode: "investor" as const, taxRecorded: false, taxColumns: true, fileCount: 0 };

describe("deal panels by stage", () => {
  it("a new lead shows reaching the owner; documents and taxes wait behind More", () => {
    const p = dealPanels({ ...base, stage: "lead" });
    expect(p).toEqual({ owner: "show", taxes: "more", documents: "more", intros: "hide" });
    expect(morePanels(p)).toEqual(["taxes", "documents"]);
  });
  it("documents show once an offer is out, or as soon as a file is on the deal", () => {
    expect(dealPanels({ ...base, stage: "offer_sent" }).documents).toBe("show");
    expect(dealPanels({ ...base, stage: "analyzing", fileCount: 2 }).documents).toBe("show");
  });
  it("taxes show once the deal is heading to closing, or once a status is recorded", () => {
    for (const stage of ["under_contract", "marketing", "assigned", "at_title"]) expect(dealPanels({ ...base, stage }).taxes).toBe("show");
    expect(dealPanels({ ...base, stage: "lead", taxRecorded: true }).taxes).toBe("show");
  });
  it("taxes are hidden on closed and dead deals and before migration 0051", () => {
    expect(dealPanels({ ...base, stage: "closed" }).taxes).toBe("hide");
    expect(dealPanels({ ...base, stage: "dead" }).taxes).toBe("hide");
    expect(dealPanels({ ...base, stage: "under_contract", taxColumns: false }).taxes).toBe("hide");
  });
  it("reaching the owner stops once the offer is accepted, and never shows for homebuyers", () => {
    expect(dealPanels({ ...base, stage: "under_contract" }).owner).toBe("hide");
    expect(dealPanels({ ...base, mode: "homebuyer", stage: "lead" }).owner).toBe("hide");
  });
  it("buyer intros show only to wholesalers with the deal under contract", () => {
    expect(dealPanels({ ...base, mode: "wholesaler", stage: "lead" }).intros).toBe("hide");
    expect(dealPanels({ ...base, mode: "wholesaler", stage: "under_contract" }).intros).toBe("show");
    expect(dealPanels({ ...base, mode: "investor", stage: "under_contract" }).intros).toBe("hide");
  });
  it("nothing is lost: every panel the old screen showed is shown or behind More at its stage", () => {
    const stages = ["lead", "analyzing", "offer_sent", "under_contract", "at_title"];
    for (const stage of stages) {
      const p = dealPanels({ ...base, stage });
      expect(p.documents).not.toBe("hide");
      expect(p.taxes).not.toBe("hide");
    }
  });
});

describe("sidebar extra tabs", () => {
  it("Bulk analyze shows for desks whose plan has bulk rows", () => {
    expect(extraTabs({ bulkRows: 500, rentals: 0 }).bulk).toBe(true);
    expect(extraTabs({ bulkRows: 0, rentals: 0 }).bulk).toBe(false);
    expect(extraTabs({ bulkRows: null, rentals: null })).toEqual({ bulk: false, rentals: false });
  });
  it("My rentals shows once the account has a rental", () => {
    expect(extraTabs({ bulkRows: 0, rentals: 1 }).rentals).toBe(true);
  });
});

describe("the quiet day", () => {
  it("names the ZIPs the agents are watching, and invents nothing", () => {
    const q = quietLine({ zips: ["48213", "48224"], openDeals: 4 });
    expect(q.title).toBe("Nothing needs you right now");
    expect(q.body).toContain("48213, 48224");
    expect(q.body).not.toMatch(/\d+ (deals|leads) found/);
  });
  it("counts ZIPs past three, and asks for ZIPs when there are none", () => {
    expect(quietLine({ zips: ["1", "2", "3", "4"], openDeals: 0 }).body).toContain("your 4 ZIPs");
    expect(quietLine({ zips: [], openDeals: 0 }).body).toMatch(/buy box/);
  });
});
