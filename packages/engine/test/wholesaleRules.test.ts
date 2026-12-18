import { describe, expect, it } from "vitest";
import { closingChecklist, WHOLESALE_RULES, wholesaleRuleLine } from "../src";

describe("state wholesaling rules on Closer's wholesale checklist", () => {
  it("names the user's state rule, dated and sourced, as not legal advice", () => {
    const step = closingChecklist("wholesaler", "OH").find((i) => i.key === "state")!;
    expect(step.body).toContain("acting as a wholesaler");
    expect(step.body).toContain("checked Dec 7, 2026");
    expect(step.body).toContain("Not legal advice");
  });
  it("covers the six states with rules, plus Michigan's pending bill", () => {
    for (const st of ["CT", "MO", "LA", "OH", "OR", "IL", "MI"]) expect(wholesaleRuleLine(st)).toMatch(new RegExp(`^${st}: `));
    expect(Object.values(WHOLESALE_RULES).every((r) => r.source && r.checked)).toBe(true);
  });
  it("adds nothing for a state we haven't checked, and leaves investors alone", () => {
    expect(wholesaleRuleLine("TX")).toBeNull();
    expect(closingChecklist("wholesaler", "TX").find((i) => i.key === "state")!.body).not.toContain("What we know");
    expect(closingChecklist("investor", "OH").find((i) => i.key === "state")!.body).not.toContain("wholesaler");
  });
  it("never says wholesaling is banned", () => {
    for (const r of Object.values(WHOLESALE_RULES)) expect(r.rule).not.toMatch(/\b(ban|banned|illegal)\b/i);
  });
});
