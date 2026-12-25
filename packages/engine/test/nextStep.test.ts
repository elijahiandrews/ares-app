import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { REACH_OWNER_STEP, nextStepText } from "../src/nextStep";

describe("a deal's next step", () => {
  it("drops the old saved amount", () => {
    expect(nextStepText("Reach the owner: offer up to $126,200")).toBe(REACH_OWNER_STEP);
    expect(nextStepText("Reach the owner: offer up to $0")).toBe(REACH_OWNER_STEP);
  });
  it("leaves every other step as written", () => {
    for (const s of ["Reach the owner", "Make the seller an offer", "Sam called in. Analyze it, then call back", "Pay the $500 deposit"]) expect(nextStepText(s)).toBe(s);
    expect(nextStepText(null)).toBeNull();
    expect(nextStepText("")).toBeNull();
  });
  it("is saved by the agents without a price", () => {
    const src = readFileSync(new URL("../../../supabase/functions/agents/handler.ts", import.meta.url), "utf8");
    const steps = src.match(/next_step:.*/g) ?? [];
    expect(steps.length).toBeGreaterThan(0);
    for (const s of steps) expect(s).not.toMatch(/money\(|\$\{/);
  });
});
