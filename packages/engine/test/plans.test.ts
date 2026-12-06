import { describe, expect, it } from "vitest";
import { ENTITLEMENTS, effectivePlan, planDecision, planFromLookupKey, plansMode, plansOnPage } from "../src/plans";

describe("plan lookup keys", () => {
  it("maps Stripe keys onto the ladder and keeps Founder on Desk", () => {
    expect(planFromLookupKey("founder_monthly")).toBe("desk");
    expect(planFromLookupKey("standard_monthly")).toBe("desk");
    expect(planFromLookupKey("home_monthly")).toBe("home");
    expect(planFromLookupKey("starter_monthly")).toBe("starter");
    expect(planFromLookupKey("desk_pro_monthly")).toBe("desk_pro");
    expect(planFromLookupKey("custom_annual")).toBe("custom");
    expect(planFromLookupKey("nope")).toBeNull();
  });
});

describe("effective plan", () => {
  it("gives comped accounts the desk and drops a lapsed paid plan to explore", () => {
    expect(effectivePlan({ plan: "explore", comped: true, subscribed: false })).toBe("desk_pro");
    expect(effectivePlan({ plan: "home", subscribed: false })).toBe("explore");
    expect(effectivePlan({ plan: "home", subscribed: true })).toBe("home");
    expect(effectivePlan({ plan: "custom", subscribed: false })).toBe("custom");
  });
});

describe("plan decisions", () => {
  it("gives an account with no subscription nothing: the trial is the free part (Dec 6)", () => {
    expect(ENTITLEMENTS.explore.analysesPerDay).toBe(0);
    expect(ENTITLEMENTS.explore.savedDeals).toBe(0);
    expect(ENTITLEMENTS.explore.visible).toBe(false);
    const d = planDecision({ mode: "enforce", plan: "explore", action: "analysis", used: 0 });
    expect(d.allow).toBe(false);
    expect(d.reason).toBe("Start your 7-day free trial to analyze addresses.");
    expect(planDecision({ mode: "enforce", plan: "explore", action: "agents" }).allow).toBe(false);
    expect(planDecision({ mode: "enforce", plan: "desk", action: "analysis", used: 500 }).allow).toBe(true);
  });
  it("locks Home to the homebuyer tools and 2 ZIP scans", () => {
    expect(ENTITLEMENTS.home.analysesPerDay).toBe(25);
    expect(ENTITLEMENTS.home.zipScans).toBe(2);
    expect(ENTITLEMENTS.home.homebuyerOnly).toBe(true);
    expect(ENTITLEMENTS.home.maoTools).toBe(false);
    expect(ENTITLEMENTS.home.morningBrief).toBe(true);
    expect(ENTITLEMENTS.home.closingChecklists).toBe(true);
    expect(planDecision({ mode: "enforce", plan: "home", action: "mao" }).allow).toBe(false);
    expect(planDecision({ mode: "enforce", plan: "home", action: "zip_scan", used: 2 }).allow).toBe(false);
    expect(planDecision({ mode: "enforce", plan: "home", action: "zip_scan", used: 1 }).allow).toBe(true);
  });
  it("shadow mode logs the block and still allows it; off mode does neither", () => {
    const shadow = planDecision({ mode: "shadow", plan: "starter", action: "analysis", used: 50 });
    expect(shadow).toEqual({ allow: true, shadow: true, reason: "You've used today's analyses on this plan." });
    expect(planDecision({ mode: "off", plan: "explore", action: "analysis", used: 99 }).allow).toBe(true);
    expect(planDecision({ mode: "off", plan: "explore", action: "analysis", used: 99 }).shadow).toBe(false);
  });
  it("shows Desk and Desk Pro; Starter waits for the later-plans flag; Home and Custom are off the page", () => {
    expect(plansOnPage(false)).toEqual(["desk", "desk_pro"]);
    expect(plansOnPage(true)).toEqual(["starter", "desk", "desk_pro"]);
    expect(ENTITLEMENTS.starter.visible).toBe(false);
    expect(ENTITLEMENTS.desk_pro.visible).toBe(true);
    expect(ENTITLEMENTS.home.visible).toBe(false);
    expect(ENTITLEMENTS.custom.visible).toBe(false);
    expect(ENTITLEMENTS.desk_pro.seats).toBe(3);
    expect(ENTITLEMENTS.desk_pro.csvExport).toBe(true);
    expect(plansMode("shadow")).toBe("shadow");
    expect(plansMode("true")).toBe("enforce");
    expect(plansMode(null)).toBe("off");
  });
});
