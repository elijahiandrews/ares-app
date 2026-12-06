import { describe, expect, it } from "vitest";
import { digestEmail } from "../src/digest";

const base = { upsideLabel: "Projected profit", newLeads: 0, fits: 0, dueToday: 0, drafts: 0, streak: 0, appUrl: "https://acqdesk.app/app", unsubscribeUrl: "https://acqdesk.app/digest-off?t=abc" };

describe("digestEmail", () => {
  it("lists today's deals with real numbers and a one-click stop", () => {
    const m = digestEmail({
      ...base,
      firstName: "Sam",
      deals: [
        { address: "1185 Seward", stage: "lead", upside: 10000, maxOffer: 115000 },
        { address: "726 Glynn Ct", stage: "offer_sent", upside: 9000, maxOffer: 81400 },
      ],
      newLeads: 12,
      fits: 4,
      streak: 3,
    })!;
    expect(m.subject).toBe("Your 2 deals for today: $10,000 projected profit on the top one");
    expect(m.text).toContain("1. 1185 Seward · Lead · max offer $115,000 · projected profit $10,000");
    expect(m.text).toContain("2. 726 Glynn Ct · Offer sent");
    expect(m.text).toContain("Overnight: Scout found 12 new leads, 4 fit your buy box.");
    expect(m.text).toContain("3-day streak");
    expect(m.text).toContain("Stop these morning emails: https://acqdesk.app/digest-off?t=abc");
    expect(m.html).toContain("OPEN MY DESK");
    expect(m.html).toContain("digest-off?t=abc");
  });

  it("sends nothing on a day with nothing to say", () => {
    expect(digestEmail({ ...base, deals: [] })).toBeNull();
  });

  it("caps at 3 deals, escapes addresses, and hides a 1-day streak", () => {
    const deals = Array.from({ length: 5 }, (_, n) => ({ address: `<b>${n}</b> Main`, stage: "lead", upside: 1000, maxOffer: 50000 }));
    const m = digestEmail({ ...base, deals, streak: 1 })!;
    expect(m.subject.startsWith("Your 3 deals for today")).toBe(true);
    expect(m.html).not.toContain("<b>0</b>");
    expect(m.html).toContain("&lt;b&gt;0&lt;/b&gt;");
    expect(m.text).not.toContain("streak");
  });

  it("still sends the brief without deals when something happened overnight", () => {
    const m = digestEmail({ ...base, deals: [], dueToday: 2 })!;
    expect(m.subject).toBe("Your morning brief from Acq. Desk AI");
    expect(m.text).toContain("2 tasks due today");
  });
});
