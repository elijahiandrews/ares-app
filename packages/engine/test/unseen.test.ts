import { describe, expect, it } from "vitest";
import {
  analystVerdict, bidLine, boxFromProfile, buyerBlast, callScript, conditionSeen, currentApproval, fitsBuyBox, focusHints, focusNumbers, passedStep, pickFocus,
  repriceForBid, repriceForLevel, repriceSaved, scoreBuyBox, seeFirst, staleRepairs, unseenRead,
} from "../src";
import { pickForPipeline } from "../src/agents";

const p = { mode: "wholesaler", buyer_percent_of_arv: 0.7, min_fee: 10000, rehab_light: 25, rehab_medium: 40, rehab_heavy: 60 };
// 1,000 sq ft, built 1960: $60,000 gut, $40,000 medium, $25,000 light. 70% of $90,000 is $63,000.
const d = { arvLow: 90000, rehab: 60000, level: "heavy" };

describe("a house nobody has seen", () => {
  it("says what lighter repairs would leave, with the same formula the deal uses", () => {
    expect(unseenRead(d, p)).toEqual({ medium: 13000, light: 28000 });
    const real = repriceForLevel({ address: "1 Sample St", zip: "48202", sqft: 1000, yearBuilt: 1960, arvLow: 90000, arvHigh: 99000, comps: 5 }, p, "medium")!;
    expect(real.maxOffer).toBe(13000);
  });
  it("says nothing once the repairs are known, or to a homebuyer", () => {
    expect(unseenRead({ ...d, level: "medium" }, p)).toBeNull();
    expect(unseenRead({ ...d, bid: 30000 }, p)).toBeNull();
    expect(unseenRead(d, { ...p, mode: "homebuyer" })).toBeNull();
  });
  it("is one to see first when only a full gut leaves nothing", () => {
    expect(seeFirst(0, unseenRead(d, p))).toBe(true);
    expect(seeFirst(5000, unseenRead(d, p))).toBe(false);
    expect(seeFirst(0, unseenRead({ ...d, arvLow: 40000 }, p))).toBe(false);
  });
  it("fits the buy box without a max offer of its own, inside the same limits", () => {
    const n = { maxOffer: 0, comps: 5, sqft: 1000, lowArv: 90000, rehab: 60000 };
    expect(fitsBuyBox(n, boxFromProfile(p))).toMatchObject({ fits: true });
    expect(fitsBuyBox(n, boxFromProfile({ ...p, price_max: 10000 })).fits).toBe(false);
    expect(fitsBuyBox({ ...n, comps: 1 }, boxFromProfile(p)).fits).toBe(false);
    expect(fitsBuyBox({ ...n, lowArv: 40000 }, boxFromProfile(p)).fits).toBe(false);
    // once the repairs are set from a walkthrough, $0 means pass
    expect(fitsBuyBox(n, boxFromProfile(p, "medium")).fits).toBe(false);
  });
  it("asks for a visit instead of a pass, and never puts an offer on it", () => {
    expect(analystVerdict({ comps: 5, maxOffer: 0, ifMedium: 13000 })).toMatchObject({ verdict: "VERIFY" });
    expect(analystVerdict({ comps: 5, maxOffer: 0, ifMedium: 0 }).verdict).toBe("PASS");
    expect(analystVerdict({ comps: 5, maxOffer: 0 }).verdict).toBe("PASS");
  });
  it("joins the pipeline after the houses with an offer ready", () => {
    const l = [{ id: "see", arv_low: 90000, arv_high: 99000, rehab: 60000, max_offer: 0, see_first: true }, { id: "zero", arv_low: 1, arv_high: 1, rehab: 1, max_offer: 0 }, { id: "go", arv_low: 200000, arv_high: 220000, rehab: 60000, max_offer: 70000 }];
    expect(pickForPipeline(l, 9).map((x) => x.id)).toEqual(["go", "see"]);
  });
});

describe("the call script on an unseen house", () => {
  const lead = { address: "1 Sample St", zip: "48202" };
  it("hears their price before saying a low one, and never raises the ceiling", () => {
    const s = callScript(lead, { mode: "wholesaler", approvedMax: 5000, verdict: "GO", unseen: { medium: 25000, light: 40000 } });
    expect(s.goal).toMatch(/Hear their price first/);
    expect(s.answers.find((a) => a.q.includes("offer"))!.a).toMatch(/don't say a number yet/);
    expect(s.numberRule).toMatch(/^Ceiling for this call: \$5,000/);
    expect(s.numberRule).toMatch(/approve it again before you go above it/);
  });
  it("is the usual script once the house has been seen", () => {
    expect(callScript(lead, { approvedMax: 5000, verdict: "GO", unseen: null }).goal).toMatch(/^Make an offer at or under/);
  });
});

describe("the contractor's bid", () => {
  it("replaces the estimate, asks for a new approval and counts as having seen the house", () => {
    const r = repriceForBid({ arvLow: 90000 }, p, 34500)!;
    expect(r).toEqual({ rehab: 34500, maxOffer: 18500, fee: 10000 });
    const ok = { kind: "offer", body: "Max offer approved: $5,000", created_at: "2026-12-01T00:00:00Z" };
    const bid = { kind: "note", body: bidLine(34500, 18500), created_at: "2026-12-02T00:00:00Z" };
    expect(currentApproval([ok, bid])).toBeNull();
    expect(conditionSeen({ photoCount: 0 }, [bid]).seen).toBe(true);
    expect(repriceForBid({ arvLow: 90000 }, p, NaN)).toBeNull();
  });
});

describe("a new repair price reaches what is already saved", () => {
  const cheaper = { ...p, rehab_heavy: 45 };
  const deal = { id: "a", arv_low: 90000, rehab: 60000, max_offer: 0, sqft: 1000, year_built: 1960, rehab_level: "heavy" };
  it("deals: repairs and max offer move together, except an approved one or a bid", () => {
    expect(repriceSaved([deal], [], cheaper)).toEqual([{ id: "a", rehab: 45000, max_offer: 8000, buyer_price: 18000 }]);
    expect(repriceSaved([deal], [{ deal_id: "a", kind: "offer", body: "Max offer approved: $100", created_at: "2026-12-01T00:00:00Z" }], cheaper)).toEqual([]);
    expect(repriceSaved([{ ...deal, rehab: 34500, max_offer: 18500, repair_bid: 34500 }], [], cheaper)).toEqual([]);
    expect(repriceSaved([{ ...deal, year_built: null }], [], cheaper)).toEqual([]); // can't be worked out: left alone
  });
  it("leads: only the ones at an old price need their year looked up", () => {
    const l = (rehab: number) => ({ id: "x", arv_low: 90000, rehab, sqft: 1000, comps: 5, max_offer: 0, fits_box: true, price_note: null });
    expect(staleRepairs([l(60000), l(69000), l(45000)], p).map((x) => x.rehab)).toEqual([45000]);
    expect(scoreBuyBox([{ ...l(60000), year_built: 1960 }], cheaper).changed[0]).toMatchObject({ rehab: 45000, max_offer: 8000, fits_box: true });
  });
});

describe("today's list", () => {
  const now = new Date("2026-12-30T15:00:00Z");
  const c = (id: string, more = {}) => ({ id, stage: "lead", upside: 0, maxOffer: 10000, ...more });
  it("rests a house that was tried, and brings back the one with something due", () => {
    const h = focusHints([
      { deal_id: "tried", kind: "call", created_at: "2026-12-28T15:00:00Z" },
      { deal_id: "old", kind: "call", created_at: "2026-12-20T15:00:00Z" },
      { deal_id: "due", kind: "call", created_at: "2026-12-28T15:00:00Z" },
      { deal_id: "due", kind: "followup", created_at: "2026-12-28T15:00:00Z", due_at: "2026-12-30T14:00:00Z" },
      { deal_id: "later", kind: "followup", created_at: "2026-12-28T15:00:00Z", due_at: "2027-01-03T14:00:00Z" },
      { deal_id: "agent", kind: "followup", created_at: "2026-12-28T15:00:00Z", due_at: "2026-12-30T14:00:00Z", task_key: "title:agent" },
    ], now);
    expect([...h.due]).toEqual(["due"]);
    expect([...h.resting].sort()).toEqual(["later", "tried"]);
    const deals = ["tried", "old", "later", "due"].map((id) => c(id, { due: h.due.has(id), resting: h.resting.has(id) }));
    expect(pickFocus(deals, new Set()).picks.map((x) => x.id)).toEqual(["due", "old"]);
    expect(pickFocus(deals, new Set(["tried"])).picks.map((x) => x.id)).toEqual(["tried", "due", "old"]); // worked today stays
  });
  it("ranks an unseen house by medium repairs, not by its full gut number", () => {
    expect(focusNumbers({ ...d, stage: "lead", maxOffer: 0, upside: -7000 }, p)).toEqual({ upside: 10000, maxOffer: 13000 });
    expect(focusNumbers({ ...d, stage: "offer_sent", maxOffer: 0, upside: 5 }, p)).toEqual({ upside: 5, maxOffer: 0 });
  });
});

describe("follow-ups a deal has moved past", () => {
  const key = (task_key: string) => ({ task_key });
  it("close with the stage they belong to", () => {
    const offer = { body: "Follow up with the seller on your $5,000 offer" };
    expect(passedStep("offer_sent", offer)).toBe(false);
    expect(passedStep("under_contract", offer)).toBe(true);
    expect(["under_contract", "marketing"].map((s) => passedStep(s, key("close:a:market")))).toEqual([false, true]);
    expect(["marketing", "assigned"].map((s) => passedStep(s, key("close:a:buyer")))).toEqual([false, true]);
    for (const k of ["title", "earnest", "liens", "state", "date"]) expect(passedStep("assigned", key(`close:a:${k}`))).toBe(false);
    expect(passedStep("assigned", { body: "Call the seller about the keys" })).toBe(false); // the user's own note stays
  });
});

it("the buyer text says who holds the house", () => {
  expect(buyerBlast({ address: "1 Sample St", zip: "33139", sqft: 1000, arvLow: 1, arvHigh: 2, rehab: 3, price: 4, link: null })).toContain("I don't own it: I have it under contract");
});
