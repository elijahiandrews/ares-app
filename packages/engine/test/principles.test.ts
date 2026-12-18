import { describe, expect, it } from "vitest";
import { dealPrinciples } from "../src/principles";

const base = { zip: "48224", comps: 6, spread: 1.3, maxOffer: 30000, asIsMedian: 40000, asIsCount: 5, buyersActive: 12 };

describe("dealPrinciples", () => {
  it("writes three measured lines, in order", () => {
    const p = dealPrinciples(base);
    expect(p.map((x) => x.key)).toEqual(["value", "buy", "crowd"]);
    expect(p[0].line).toContain("6 renovated county sales");
    expect(p[0].line).toContain("they agree (spread 1.3x)");
    expect(p[0].tone).toBe("good");
    expect(p[1].line).toContain("$30,000 is 75% of what the 5 closest unrenovated houses sold for (median $40,000)");
    expect(p[1].tone).toBe("good");
    expect(p[2].line).toContain("12 active cash buyers already buy in 48224");
    expect(p[2].tone).toBe("fact");
  });
  it("says unknown instead of guessing", () => {
    const p = dealPrinciples({ zip: "48224", comps: 0, maxOffer: 30000, asIsMedian: 40000, asIsCount: 2, buyersActive: null });
    expect(p.map((x) => x.tone)).toEqual(["unknown", "unknown", "unknown"]);
    expect(p[1].line).toMatch(/unknown/);
    expect(p[2].line).toMatch(/unknown/);
  });
  it("flags what to watch", () => {
    expect(dealPrinciples({ ...base, spread: 2.1 })[0].tone).toBe("watch");
    expect(dealPrinciples({ ...base, spread: 2.1 })[0].line).toContain("see it before you offer");
    expect(dealPrinciples({ ...base, comps: 2 })[0].tone).toBe("watch");
    expect(dealPrinciples({ ...base, maxOffer: 50000 })[1].tone).toBe("watch");
    expect(dealPrinciples({ ...base, maxOffer: 0 })[1].line).toContain("repairs take the whole value");
  });
  it("never states a future price rise or a recommendation", () => {
    for (const line of dealPrinciples(base).map((x) => x.line)) {
      expect(line).not.toMatch(/will (rise|go up|appreciate)|you should buy|guaranteed/i);
    }
  });
});
