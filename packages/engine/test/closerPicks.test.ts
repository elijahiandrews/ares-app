import { describe, expect, it } from "vitest";
import { closingChecklist, MI_SURPLUS_LINE, taxLines, withPicks } from "../src";

// Synthetic company names. Not real businesses.
const picks = { titleCompany: "Sample Title Co", titleContact: "555-0100", lender: "Example Lending" };

describe("Closer's checklist with the user's picks", () => {
  it("names the title company in the title, liens and date steps", () => {
    const l = withPicks(closingChecklist("investor", "MI"), picks);
    expect(l.find((i) => i.key === "title")!.body).toContain("Sample Title Co (555-0100)");
    expect(l.find((i) => i.key === "liens")!.body).toMatch(/^Ask Sample Title Co/);
    expect(l.find((i) => i.key === "date")!.body).toContain("with Sample Title Co");
    expect(l.find((i) => i.key === "funds")!.body).toContain("your cash or Example Lending");
  });
  it("names the lender for homebuyers and the title company for wholesalers", () => {
    expect(withPicks(closingChecklist("homebuyer", "MI"), picks).find((i) => i.key === "lender")!.body).toContain("Example Lending");
    expect(withPicks(closingChecklist("wholesaler", "MI"), picks).find((i) => i.key === "title")!.body).toContain("Sample Title Co");
  });
  it("keeps every key, so no step is added twice", () => {
    for (const mode of ["investor", "wholesaler", "homebuyer"] as const) {
      const base = closingChecklist(mode, "MI");
      expect(withPicks(base, picks).map((i) => i.key)).toEqual(base.map((i) => i.key));
    }
  });
  it("changes nothing without picks except the taxes reminder", () => {
    const base = closingChecklist("investor", "MI");
    const out = withPicks(base, { taxStatus: "current" });
    expect(out).toEqual(base);
  });
  it("puts the recorded back taxes on the liens step", () => {
    const l = withPicks(closingChecklist("investor", "MI"), { taxStatus: "delinquent", taxOwed: 4210 });
    expect(l.find((i) => i.key === "liens")!.body).toContain("$4,210");
    expect(withPicks(closingChecklist("investor", "MI"), {}).find((i) => i.key === "liens")!.body).toMatch(/not checked/);
  });
  it("never drafts a contract", () => {
    for (const i of withPicks(closingChecklist("wholesaler", "MI"), picks)) expect(i.body).not.toMatch(/\bI('ll| will) draft|here is your contract/i);
  });
});

describe("taxes and liens on the deal", () => {
  it("shows the Michigan surplus line only for forfeited houses in Michigan", () => {
    expect(taxLines({ status: "forfeited", owed: 9000 }, "MI").lines).toContain(MI_SURPLUS_LINE);
    expect(taxLines({ status: "forfeited", owed: 9000 }, "OH").lines).not.toContain(MI_SURPLUS_LINE);
    expect(taxLines({ status: "delinquent", owed: 9000 }, "MI").lines).not.toContain(MI_SURPLUS_LINE);
  });
  it("cites the source and date the user recorded", () => {
    const t = taxLines({ status: "delinquent", owed: 1500, source: "county treasurer", checkedAt: "2026-12-18T12:00:00Z" }, "MI");
    expect(t.headline).toBe("Back taxes: $1,500");
    expect(t.lines[0]).toContain("county treasurer, Dec 18, 2026");
  });
  it("asks for a check when nothing is recorded", () => expect(taxLines({ status: null, owed: null }, "MI").headline).toBe("Back taxes not checked"));
  it("points to the July 1 deadline and Form 5743", () => expect(MI_SURPLUS_LINE).toMatch(/Form 5743.*July 1.*211\.78t/));
});
