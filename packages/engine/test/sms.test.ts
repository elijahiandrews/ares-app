import { describe, expect, it } from "vitest";
import { constantTimeEqual, DNC_WARNING, deliveryStatus, fallbackReply, helpReply, keyword, samePhone, sendProblem, withOptOut } from "../src/sms";

describe("keywords", () => {
  it("opts out on carrier-standard words only", () => {
    for (const w of ["STOP", "stop.", " Stop! ", "unsubscribe", "Cancel", "END", "quit", "STOPALL", "opt out", "remove me"]) expect(keyword(w)).toBe("stop");
    for (const w of ["stop by tomorrow?", "please don't stop", "can we end at 5", "I want to cancel the showing on Friday"]) expect(keyword(w)).toBe(null);
  });
  it("never re-subscribes on 'yes'", () => {
    expect(keyword("yes")).toBe(null);
    expect(keyword("YES!")).toBe(null);
    expect(keyword("START")).toBe("start");
    expect(keyword("unstop")).toBe("start");
  });
  it("knows HELP", () => {
    expect(keyword("help")).toBe("help");
    expect(keyword("Help me understand the offer")).toBe(null);
  });
});

describe("opt-out line", () => {
  it("goes on the first text only, once", () => {
    expect(withOptOut("Hi, is the house on Burlingame for sale?", true)).toBe("Hi, is the house on Burlingame for sale?\nReply STOP to opt out.");
    expect(withOptOut("Following up", false)).toBe("Following up");
    expect(withOptOut("Hi. Text STOP to stop.", true)).toBe("Hi. Text STOP to stop.");
  });
  it("help says who and how to stop", () => {
    expect(helpReply("Sam Rivera")).toMatch(/Sam Rivera.*STOP/);
  });
});

describe("delivery status", () => {
  it("maps Telnyx and Dialpad results", () => {
    expect(deliveryStatus("delivered")).toBe("delivered");
    expect(deliveryStatus("delivery_failed")).toBe("failed");
    expect(deliveryStatus("sending_failed")).toBe("failed");
    expect(deliveryStatus("undelivered")).toBe("failed");
    expect(deliveryStatus("delivery_unconfirmed")).toBe("sent");
    expect(deliveryStatus("queued")).toBe(null);
    expect(deliveryStatus("")).toBe(null);
  });
});

describe("send problems", () => {
  it("retries outages and rate limits", () => {
    expect(sendProblem(503, "Service unavailable").retry).toBe(true);
    expect(sendProblem(0, "timeout").retry).toBe(true);
    expect(sendProblem(429, "Too many requests").retry).toBe(true);
  });
  it("explains 10DLC and STOP blocks", () => {
    const reg = sendProblem(400, "The source number is not registered to a 10DLC campaign", "40010");
    expect(reg.lineProblem).toBe(true);
    expect(reg.retry).toBe(false);
    expect(reg.message).toMatch(/10DLC/);
    expect(sendProblem(400, "Blocked due to STOP message", "40300").optedOut).toBe(true);
    expect(sendProblem(422, "Destination is a landline").message).toMatch(/landline/);
    const lvl = sendProblem(403, "Not permitted", "10039");
    expect(lvl.lineProblem).toBe(true);
    expect(lvl.message).toMatch(/verification/);
    expect(sendProblem(401, "bad key").message).not.toMatch(/saved/);
  });
});

describe("Envoy fallback", () => {
  it("never quotes a number to a seller", () => {
    const r = fallbackReply("How much will you pay me?", "seller", { address: "35 Burlingame", askingPrice: 41000 });
    expect(r).not.toMatch(/\$|\d{2},\d{3}/);
    expect(r).toMatch(/call/i);
  });
  it("reads 'not interested' as a no, not a yes", () => {
    expect(fallbackReply("not interested", "seller", null)).toMatch(/won't bother/);
    expect(fallbackReply("Not interested, thanks", "buyer", null)).toMatch(/No problem/);
  });
  it("doesn't treat 'know' or 'now' as no", () => {
    expect(fallbackReply("I know the area, send details now", "buyer", { shareLink: "https://acqdesk.app/?d=x" })).toMatch(/acqdesk\.app/);
  });
  it("gives buyers the asking price", () => {
    expect(fallbackReply("what's your best price?", "buyer", { askingPrice: 52000, address: "12 Elm" })).toMatch(/\$52,000/);
  });
});

describe("token compare and DNC warning", () => {
  it("matches equal strings and rejects a one-character difference", () => {
    expect(constantTimeEqual("abc", "abc")).toBe(true);
    expect(constantTimeEqual("abc", "abd")).toBe(false);
    expect(constantTimeEqual("abc", "abcd")).toBe(false);
    expect(constantTimeEqual("", "")).toBe(true);
  });
  it("warns that texts are not scrubbed against the Do Not Call list", () => {
    expect(DNC_WARNING).toMatch(/Do Not Call/);
    expect(DNC_WARNING).toMatch(/does not scrub/);
  });
});

describe("phones", () => {
  it("matches any format", () => {
    expect(samePhone("(313) 555-0111", "+13135550111")).toBe(true);
    expect(samePhone("313-555-0111", "3135550112")).toBe(false);
    expect(samePhone(null, "+13135550111")).toBe(false);
  });
});
