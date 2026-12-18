import { describe, expect, it } from "vitest";
import {
  callScript, greeting, hasNumberForSeller, openerLine, outreachAllowed, sellerEmails, senderMissing, sentLine, sequenceState,
  SELLER_STOP_LINE, STOPPED_LINE, type OutreachLead,
} from "../src";

// Synthetic leads and senders. Not real records.
const lead: OutreachLead = { address: "1234 TEST ST", city: "Detroit", owner: "DOE, JANE", signals: ["out_of_state", "long_held"] };
const sender = { name: "Sam Sample", phone: "(313) 555-0100", address: "100 Example Ave, Detroit, MI 48201" };

describe("seller emails", () => {
  const emails = sellerEmails(lead, sender);
  it("are four touches on days 0, 3, 7 and 14", () => {
    expect(emails.map((e) => e.touch)).toEqual([1, 2, 3, 4]);
    expect(emails.map((e) => e.day)).toEqual([0, 3, 7, 14]);
  });
  it("never put a number on the house", () => {
    for (const e of [...emails, ...sellerEmails({ ...lead, signals: ["vacant"] }, sender, "wholesaler")]) {
      expect(hasNumberForSeller(e.subject + "\n" + e.body)).toBe(false);
    }
  });
  it("end with the stop line and the sender's physical address", () => {
    for (const e of emails) {
      expect(e.body.trim().endsWith(SELLER_STOP_LINE)).toBe(true);
      expect(e.body).toContain(sender.address);
    }
  });
  it("use the street as the first subject", () => expect(emails[0].subject).toBe("1234 Test St"));
  it("offer a remote close to out-of-state owners on touch 3", () => expect(emails[2].body).toMatch(/No need to come back/));
  it("say 'for myself' only for investors", () => {
    expect(emails[0].body).toMatch(/for myself/);
    expect(sellerEmails(lead, sender, "wholesaler")[0].body).not.toMatch(/for myself/);
  });
});

describe("what the emails may say", () => {
  it("catches prices in any form", () => {
    for (const t of ["I can pay $40,000", "about 45k", "an offer of forty", "worth about that", "40,000 cash"]) expect(hasNumberForSeller(t)).toBe(true);
    expect(hasNumberForSeller("Would you consider an offer if it was simple?")).toBe(false);
    expect(hasNumberForSeller("I can close in 14 days")).toBe(false);
  });
  it("never mentions tickets, taxes or condition notices", () => {
    expect(openerLine({ address: "x", signals: ["blight"] })).toBeNull();
    expect(openerLine({ address: "x", signals: [] })).toBeNull();
  });
  it("greets a saved seller by first name, everyone else politely", () => {
    expect(greeting({ address: "x", sellerName: "maria lopez" })).toBe("Hi Maria,");
    expect(greeting({ address: "x", sellerName: "Lopez, Maria" })).toBe("Hi Maria,");
    expect(greeting({ address: "x", sellerName: "Example Holdings LLC" })).toBe("Hello,");
    expect(greeting({ address: "x", owner: "DOE, JANE" })).toBe("Hello,");
  });
  it("doesn't email a land bank", () => expect(outreachAllowed({ address: "x", signals: ["land_bank"] }).ok).toBe(false));
  it("needs a name and a mailing address first", () => expect(senderMissing({ name: " ", address: null })).toEqual(["your name", "your mailing address"]));
});

describe("sequence state", () => {
  const day = (d: string) => new Date(`2026-12-${d}T15:00:00Z`).toISOString();
  it("starts at touch 1, due now", () => {
    const s = sequenceState([], { today: new Date(day("10")) });
    expect(s.next).toBe(1);
    expect(s.done).toBe(false);
  });
  it("puts the next touch on its day after touch 1", () => {
    const s = sequenceState([{ body: sentLine(1), created_at: day("01") }, { body: sentLine(2), created_at: day("04") }]);
    expect(s.next).toBe(3);
    expect(s.dueAt?.toISOString()).toBe(day("08"));
  });
  it("is done after 4, and stops for good on a reply", () => {
    expect(sequenceState([1, 2, 3, 4].map((n) => ({ body: sentLine(n), created_at: day("01") }))).done).toBe(true);
    expect(sequenceState([{ body: sentLine(1), created_at: day("01") }, { body: STOPPED_LINE + ": replied", created_at: day("02") }]).next).toBeNull();
    expect(sequenceState([], { stopped: true }).done).toBe(true);
  });
});

describe("call script", () => {
  it("gives no number until the max offer is approved", () => {
    const s = callScript(lead, { approvedMax: null });
    expect(hasNumberForSeller(s.opener + s.answers.map((a) => a.a).join(" "))).toBe(false);
    expect(s.numberRule).toMatch(/approve your max offer/);
  });
  it("names the approved ceiling for the user, by phone only", () => {
    const s = callScript(lead, { approvedMax: 42000, verdict: "GO" });
    expect(s.goal).toContain("$42,000");
    expect(s.answers.find((a) => a.q === "What's your offer?")!.a).toContain("Never above $42,000");
    expect(hasNumberForSeller(s.opener)).toBe(false);
  });
  it("holds the number on a VERIFY even with an approval", () => {
    expect(callScript(lead, { approvedMax: 42000, verdict: "VERIFY" }).numberRule).toMatch(/see the house/);
  });
  it("asks the four questions and tells wholesalers to be straight about assigning", () => {
    expect(callScript(lead).questions).toHaveLength(4);
    expect(callScript(lead, { mode: "wholesaler" }).answers.some((a) => /assign/.test(a.a))).toBe(true);
  });
});
