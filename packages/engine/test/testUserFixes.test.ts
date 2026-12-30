import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { buyerBlast, callGate, cityForZip, dncClearLine, dncListedLine, foundNumberLine, phoneDigits, sellerEmails } from "../src";
import { dealTasks } from "../src/agents";
import { sameStep } from "../src/tasks";

const sender = { name: "Sample Buyer", phone: "(313) 555-0100", address: "PO Box 1, Sample, MI 48202" };
const home = { sqft: 1200, arvLow: 100000, arvHigh: 120000, rehab: 40000, price: 30000, link: null };

describe("no message names a city it isn't sure of", () => {
  it("knows Detroit and Philadelphia ZIPs, and nothing else", () => {
    expect(["48202", "19140", "33139", "60614", "", null].map(cityForZip)).toEqual(["Detroit", "Philadelphia", null, null, null, null]);
  });
  it("keeps Detroit out of a Florida seller's emails, and they still read well", () => {
    for (const mode of ["investor", "wholesaler"] as const) {
      const all = sellerEmails({ address: "1 Sample St", zip: "33139", signals: ["out_of_state"] }, sender, mode).map((e) => e.body).join("\n");
      expect(all).not.toMatch(/Detroit|undefined|null| in under| in as|to :/);
      expect(all).toContain("houses in the area");
      expect(all).toContain("No need to come back for it:");
    }
    expect(sellerEmails({ address: "1 Sample St", zip: "48202" }, sender)[0].body).toContain("houses in Detroit");
  });
  it("keeps it out of the buyer text too", () => {
    expect(buyerBlast({ address: "1 Sample St", zip: "33139", ...home })).toContain("1 Sample St 33139. 1,200 sq ft.");
    expect(buyerBlast({ address: "1 Sample St", zip: "48202", ...home })).toContain("1 Sample St, Detroit 48202.");
  });
});

describe("wholesalers get their reminders", () => {
  const deal = { id: "d1", address: "1 Sample St", stage: "marketing", stageAt: "2026-12-01T12:00:00Z", contractPath: null, maxOffer: 30000, offerPrice: 30000, contractPrice: 30000, assignmentPrice: null, assignedBuyer: null, partyRoles: ["title"], hasCampaign: true };
  it("asks for a buyer after a week, only when the mode is passed", () => {
    const at = new Date("2026-12-10T12:00:00Z");
    expect(dealTasks({ ...deal, mode: "wholesaler" }, at).map((t) => t.key)).toEqual(["no-buyer:d1"]);
    expect(dealTasks(deal, at)).toEqual([]);
  });
  it("the agents handler passes the account's mode", () => {
    const src = readFileSync(new URL("../../../supabase/functions/agents/handler.ts", import.meta.url), "utf8");
    const call = src.slice(src.indexOf("of dealTasks({"), src.indexOf("tasks.push({ ...t, deal_id: d.id })"));
    expect(call).toMatch(/mode: p\.mode/);
  });
  it("doesn't repeat a step Closer's checklist already has", () => {
    expect(sameStep("market:d1")).toBe("close:d1:market");
    expect(sameStep("title:d1")).toBe("close:d1:title");
    expect(sameStep("no-buyer:d1")).toBeNull();
  });
});

describe("a Do Not Call check follows the number, not the deal", () => {
  const phone = "(313) 555-0144";
  const here = [{ body: foundNumberLine(phone, "web search"), created_at: "2026-12-05T12:00:00Z" }];
  const other = (body: string) => [{ body, created_at: "2026-12-02T12:00:00Z" }];
  it("listed on one deal is listed on the next one", () => {
    expect(callGate(phone, [...here, ...other(dncListedLine(phone))]).ok).toBe(false);
    expect(callGate(phone, [...here, ...other(dncClearLine(phone))]).ok).toBe(true);
    expect(callGate(phone, here).ok).toBe(false);
  });
  it("finds its notes by the ten digits", () => {
    expect(phoneDigits(phone)).toBe("3135550144");
    expect(phoneDigits("12")).toBeNull();
  });
});
