import { describe, expect, it } from "vitest";
import { buyerReplyKind, introDraft, introStageOk, mailtoLink, personalLine, rankIntroBuyers, replyAction, stopLine, type IntroContact, type IntroDeal } from "../src";
import type { InferredBuyBox } from "../src/buyerEngine";

// Synthetic buyers and deals. Not real records.
const today = new Date("2026-12-16T12:00:00Z");
const box = (o: Partial<InferredBuyBox> = {}): InferredBuyBox => ({
  zips: ["48202"], priceLow: 30000, priceHigh: 70000, medianPrice: 50000, tier: "entry", asIsShare: 1, condition: "as-is",
  strategy: "flip", perQuarter: 2, lastBuy: "2026-11-20", buys12m: 8, ...o,
});
const deal: IntroDeal = {
  address: "123 TEST AVE", zip: "48202", sqft: 1200, yearBuilt: 1925, arvLow: 150000, arvHigh: 170000, rehab: 45000,
  price: 55000, link: "https://acqdesk.app/?d=abc1234567", closeType: "assignment", stage: "under_contract",
};
const sender = { name: "Pat Example", address: "100 Sample St, Detroit, MI 48226" };
const linked: IntroContact = {
  id: "a", name: "TEST HOMES LLC", email: "deals@test.example", doNotContact: false, zips: [], maxPrice: null, box: box(),
  purchases: [
    { address: "88 TEST AVE", zip: "48202", saleDate: "2026-09-01", price: 48000, sqft: 1100, condition: "as-is", resoldAt: null, resoldPrice: null },
    { address: "9 OTHER ST", zip: "48202", saleDate: "2026-05-01", price: 52000, sqft: 1000, condition: "as-is", resoldAt: null, resoldPrice: null },
  ],
};
const manual: IntroContact = { id: "b", name: "jordan sample", email: "j@sample.example", doNotContact: false, zips: ["48202"], maxPrice: 60000 };
const farAway: IntroContact = { id: "c", name: "Far Buyer", email: "f@x.example", doNotContact: false, zips: ["48219"], maxPrice: 40000 };
const noEmail: IntroContact = { id: "d", name: "No Email LLC", email: null, doNotContact: false, zips: ["48202"], maxPrice: null };
const stopped: IntroContact = { id: "e", name: "Stopped LLC", email: "s@x.example", doNotContact: true, zips: ["48202"], maxPrice: null };

describe("buyer intros: who gets one", () => {
  it("only deals under contract or later", () => {
    expect(introStageOk("under_contract")).toBe(true);
    expect(introStageOk("marketing")).toBe(true);
    expect(introStageOk("assigned")).toBe(true);
    expect(introStageOk("analyzing")).toBe(false);
    expect(introStageOk("offer_sent")).toBe(false);
  });
  it("ranks deed-backed fit first, then the user's notes; no-email and do-not-contact last with the reason", () => {
    const r = rankIntroBuyers(deal, [farAway, stopped, noEmail, manual, linked], today);
    expect(r.map((x) => x.contact.id)).toEqual(["a", "b", "c", "d", "e"]);
    expect(r[0].why).toMatch(/2 buys in 48202 on record/);
    expect(r[1].why).toMatch(/your notes/);
    expect(r.find((x) => x.contact.id === "d")!.blocked).toBe("No email yet");
    expect(r.find((x) => x.contact.id === "e")!.blocked).toBe("Asked not to be contacted");
    expect(r.filter((x) => !x.blocked)).toHaveLength(3);
  });
});

describe("buyer intros: the email", () => {
  it("is personal, honest and carries the sender's address and a way to stop", () => {
    const { subject, body } = introDraft(linked, deal, sender, "https://acqdesk.app/stop?u=tok", today);
    expect(subject).toBe("Off-market house under contract: Test Ave, 48202, $55,000");
    expect(body).toMatch(/^Hi TEST HOMES LLC team,/);
    expect(body).toMatch(/County records show you bought on Test Ave this past year\. This one is on the same street\./);
    expect(body).toMatch(/Fixed-up value \$150,000-\$170,000, from recent renovated county sales nearby/);
    expect(body).toMatch(/Your price: \$55,000/);
    expect(body).toMatch(/assignment of my purchase contract/);
    expect(body).toContain("Pat Example\n100 Sample St, Detroit, MI 48226");
    expect(body).toMatch(/Reply STOP or use this link.*https:\/\/acqdesk\.app\/stop\?u=tok$/);
    expect(body).not.toMatch(/\n\n\n/);
    expect(body).not.toMatch(/guarantee|act now|last chance/i);
  });
  it("uses a person's first name and the user's notes when there are no deeds", () => {
    const { body } = introDraft(manual, { ...deal, closeType: "double_close" }, sender, null, today);
    expect(body).toMatch(/^Hi Jordan,/);
    expect(body).toMatch(/You told me you buy in 48202\./);
    expect(body).toMatch(/double close/);
    expect(body).toMatch(/Reply STOP and I won't send you deals again\.$/);
  });
  it("says nothing personal it can't back", () => {
    expect(personalLine(farAway, deal, today)).toBeNull();
    expect(stopLine(null)).toMatch(/Reply STOP/);
  });
  it("builds a mail-app link", () => {
    expect(mailtoLink("a@b.example", "Hi & bye", "Line 1\nLine 2")).toBe("mailto:a%40b.example?subject=Hi%20%26%20bye&body=Line%201%0ALine%202");
  });
});

describe("buyer intros: replies", () => {
  it.each([
    ["STOP", "stop"],
    ["please remove me from your list", "stop"],
    ["Unsubscribe", "stop"],
    ["text me at the number in my signature", "text_me"],
    ["Interested, can I walk it Thursday?", "interested"],
    ["send me the photos", "interested"],
    ["Not interested, too far east", "not_interested"],
    ["I'll pass", "not_interested"],
    ["I only buy in 48207 under 40k", "change_buy_box"],
    ["Keep me posted on anything else", "send_me_deals"],
    ["who is this", "unclear"],
  ])("%s -> %s", (text, kind) => {
    expect(buyerReplyKind(text)).toBe(kind);
  });
  it("says what happens next", () => {
    expect(replyAction("stop")).toMatch(/do-not-contact on every channel/);
    expect(replyAction("text_me")).toMatch(/opt-in/);
  });
});
