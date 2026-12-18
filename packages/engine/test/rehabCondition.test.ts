import { describe, expect, it } from "vitest";
import { allowedLevel, boxFromProfile, conditionSeen, currentApproval, DEFAULT_REPAIR_LEVEL, repairsLine, repriceForLevel } from "../src";

// Synthetic deals. Not real records.
const at = (d: string) => `2026-12-${d}T15:00:00Z`;
const deal = { address: "1234 TEST ST", zip: "48202", sqft: 1000, yearBuilt: 1960, arvLow: 150000, arvHigh: 170000, comps: 4 };
const profile = { mode: "investor", buyer_percent_of_arv: 0.7, min_fee: 0, rehab_light: 25, rehab_medium: 40, rehab_heavy: 60 };

describe("repairs by condition", () => {
  it("prices a full gut by default", () => {
    expect(DEFAULT_REPAIR_LEVEL).toBe("heavy");
    expect(boxFromProfile(profile).rehabPerSqft).toBe(60);
  });
  it("holds light and medium until the house has been seen", () => {
    expect(allowedLevel("light", false)).toMatchObject({ level: "heavy", held: true });
    expect(allowedLevel("medium", true)).toMatchObject({ level: "medium", held: false });
    expect(allowedLevel("heavy", false).held).toBe(false);
  });
  it("counts photos or the walkthrough check as seeing it", () => {
    expect(conditionSeen({ photoCount: 2 }, []).seen).toBe(true);
    expect(conditionSeen({ photoCount: 0 }, [{ body: "Checked in person: the user walked it or has photos", created_at: at("01") }]).seen).toBe(true);
    expect(conditionSeen({ photoCount: 0 }, []).seen).toBe(false);
  });
  it("reprices from the deal's own value with the desk's repair prices", () => {
    const gut = repriceForLevel(deal, profile, "heavy")!;
    const light = repriceForLevel(deal, profile, "light")!;
    expect(gut.rehab).toBe(60000);
    expect(light.rehab).toBe(25000);
    expect(gut.maxOffer).toBe(150000 * 0.7 - 60000);
    expect(light.maxOffer - gut.maxOffer).toBe(35000);
  });
  it("can't reprice without a size or a value", () => {
    expect(repriceForLevel({ ...deal, sqft: null }, profile, "light")).toBeNull();
    expect(repriceForLevel({ ...deal, arvLow: null }, profile, "light")).toBeNull();
  });
});

describe("approvals after a repairs change", () => {
  const ok = { kind: "offer", body: "Max offer approved: $45,000", created_at: at("01") };
  it("keeps an approval made after the last change", () => {
    expect(currentApproval([{ kind: "note", body: repairsLine("medium", "photos", 40000, 65000), created_at: at("01") }, { ...ok, created_at: at("02") }])).not.toBeNull();
  });
  it("drops an approval made before a change, so the MAO gate asks again", () => {
    expect(currentApproval([ok, { kind: "note", body: repairsLine("light", "photos", 25000, 80000), created_at: at("03") }])).toBeNull();
  });
  it("tells the user to approve again", () => expect(repairsLine("light", "x", 25000, 80000)).toMatch(/approve it again/));
});
