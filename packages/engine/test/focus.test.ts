import { describe, expect, it } from "vitest";
import { isUserAction, pickFocus } from "../src/focus";

const d = (id: string, stage: string, upside: number | null) => ({ id, stage, upside });

describe("pickFocus", () => {
  it("puts deals closest to money first, then the most valuable", () => {
    const deals = [d("a", "lead", 5000), d("b", "lead", 20000), d("c", "analyzing", 12000), d("e", "offer_sent", 8000), d("f", "lead", 1000)];
    const { picks, worked } = pickFocus(deals, new Set());
    expect(picks.map((x) => x.id)).toEqual(["e", "c", "b"]);
    expect(worked).toBe(0);
  });

  it("keeps deals worked today on the list, first, so progress holds", () => {
    const deals = [d("a", "lead", 5000), d("b", "lead", 20000), d("c", "under_contract", 12000), d("e", "offer_sent", 8000)];
    const { picks, worked } = pickFocus(deals, new Set(["c"]));
    expect(picks.map((x) => x.id)).toEqual(["c", "e", "b"]);
    expect(worked).toBe(1);
  });

  it("skips dead, closed, later stages and deals with no upside", () => {
    const deals = [d("a", "dead", 90000), d("b", "closed", 90000), d("c", "at_title", 90000), d("e", "lead", 0), d("f", "lead", null), d("g", "lead", 100)];
    expect(pickFocus(deals, new Set(["a"])).picks.map((x) => x.id)).toEqual(["g"]);
  });

  it("breaks a flat-profit tie with the bigger max offer", () => {
    const deals = [
      { id: "small", stage: "lead", upside: 10000, maxOffer: 40000 },
      { id: "big", stage: "lead", upside: 10000, maxOffer: 115000 },
      { id: "mid", stage: "lead", upside: 10000, maxOffer: 80000 },
    ];
    expect(pickFocus(deals, new Set()).picks.map((x) => x.id)).toEqual(["big", "mid", "small"]);
  });

  it("never returns more than n", () => {
    const deals = Array.from({ length: 10 }, (_, i) => d(String(i), "lead", i * 1000 + 1));
    expect(pickFocus(deals, new Set(["1", "2", "3", "4"]), 3).picks).toHaveLength(3);
    expect(pickFocus(deals, new Set(), 0).picks).toHaveLength(0);
  });
});

describe("isUserAction", () => {
  it("counts what a person does, not agent background work", () => {
    expect(isUserAction({ kind: "call", body: "Called Pat" })).toBe(true);
    expect(isUserAction({ kind: "text", body: "Texted Pat" })).toBe(true);
    expect(isUserAction({ kind: "offer", body: "Max offer approved: $42,000" })).toBe(true);
    expect(isUserAction({ kind: "offer", body: "Offer range approved: $90,000–$100,000" })).toBe(true);
    expect(isUserAction({ kind: "stage", body: "Moved to Offer sent" })).toBe(true);
    expect(isUserAction({ kind: "followup", body: "Reach the owner", done_at: "2026-12-05T10:00:00Z" })).toBe(true);

    expect(isUserAction({ kind: "offer", body: "123 Main fits your buy box: offer up to $40,000" })).toBe(false);
    expect(isUserAction({ kind: "stage", body: "Added 123 Main to your pipeline" })).toBe(false);
    expect(isUserAction({ kind: "stage", body: "Moved to Analyzing" })).toBe(false);
    expect(isUserAction({ kind: "followup", body: "Reach the owner", done_at: null })).toBe(false);
    expect(isUserAction({ kind: "price", body: "Valued" })).toBe(false);
  });
});

import { dayKey, workStreak } from "../src/focus";

describe("workStreak", () => {
  const today = new Date(2026, 11, 5, 21, 0); // Dec 5, 9 PM local
  const keys = (...ds: number[]) => new Set(ds.map((d) => dayKey(new Date(2026, 11, d))));

  it("counts days in a row ending today", () => {
    expect(workStreak(keys(3, 4, 5), today)).toEqual({ days: 3, today: true });
  });
  it("stays alive until midnight when today isn't worked yet", () => {
    expect(workStreak(keys(2, 3, 4), today)).toEqual({ days: 3, today: false });
  });
  it("a missed day starts over", () => {
    expect(workStreak(keys(1, 2, 4, 5), today)).toEqual({ days: 2, today: true });
    expect(workStreak(keys(1, 2, 3), today)).toEqual({ days: 0, today: false });
  });
  it("crosses month ends", () => {
    const d = new Set([dayKey(new Date(2026, 10, 30)), dayKey(new Date(2026, 11, 1))]);
    expect(workStreak(d, new Date(2026, 11, 1, 8))).toEqual({ days: 2, today: true });
  });
  it("pads day keys", () => {
    expect(dayKey(new Date(2027, 0, 3))).toBe("2027-01-03");
  });
});
