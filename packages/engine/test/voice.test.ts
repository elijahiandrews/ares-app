import { describe, expect, it } from "vitest";
import {
  assistantCallBlock,
  consentProblem,
  type ConsentRecord,
  assistantGreeting,
  assistantInstructions,
  askedNotToCall,
  bridgePrompt,
  callFollowup,
  callSummary,
  classifyCall,
  decodeState,
  encodeState,
  gatherSchema,
  gatheredFrom,
  hangupStatus,
  inCallHours,
  inboundPrompt,
  linesFromHistory,
  phoneTimeZone,
  sayNumber,
  userCallBlock,
  voicemailFor,
} from "../src/voice";

const ID = "6f1c3c2e-6a0e-4a4e-9a51-0b8a3f6f2d11";

describe("leg state", () => {
  it("round-trips and rejects junk", () => {
    expect(decodeState(encodeState({ c: ID, l: "p" }))).toEqual({ c: ID, l: "p" });
    expect(decodeState("not base64 json")).toBe(null);
    expect(decodeState(btoa(JSON.stringify({ c: "x", l: "p" })))).toBe(null);
    expect(decodeState(btoa(JSON.stringify({ c: ID, l: "z" })))).toBe(null);
    expect(decodeState(null)).toBe(null);
  });
});

describe("what people hear", () => {
  it("every prompt says the call is recorded", () => {
    expect(bridgePrompt("Sam Rivera")).toMatch(/Press 1 to call Sam now\. This call is recorded\./);
    expect(inboundPrompt(null, "+13135550111", "1185 Seward")).toMatch(/313 555 0111, about 1185 Seward\. Press 1 .*recorded/);
    for (const p of ["intake", "followup", "schedule"] as const) {
      const g = assistantGreeting(p, "Jordan Lee", "Sam", "1185 Seward");
      expect(g).toMatch(/recorded/i);
      expect(g).toMatch(/automated assistant/i);
      expect(g).not.toMatch(/\$|\d{2,3},\d{3}/);
    }
    expect(voicemailFor("Jordan Lee", "+13135550100", null)).toMatch(/313 555 0100/);
  });
  it("the assistant never talks numbers", () => {
    expect(assistantInstructions("followup", "Jordan", "1185 Seward")).toMatch(/Never state, suggest or agree to a price/);
    expect(JSON.stringify(gatherSchema("intake"))).toMatch(/Never suggest one/);
  });
  it("speaks phone numbers in groups", () => {
    expect(sayNumber("+13135550111")).toBe("313 555 0111");
  });
});

describe("calling hours and consent", () => {
  // 2026-12-07 15:00 UTC = 10 AM Detroit, 9 AM Chicago, 7 AM Los Angeles
  const morning = new Date("2026-12-07T15:00:00Z");
  it("uses the callee's time zone from the area code", () => {
    expect(phoneTimeZone("+13135550111")).toBe("America/New_York");
    expect(phoneTimeZone("+18155550111")).toBe("America/Chicago");
    expect(phoneTimeZone("+14155550111")).toBe("America/Los_Angeles");
    expect(inCallHours("+13135550111", morning)).toBe(true);
    expect(inCallHours("+14155550111", morning)).toBe(false);
    expect(inCallHours("+13135550111", new Date("2026-12-08T02:00:00Z"))).toBe(false); // 9 PM Detroit
  });
  it("the assistant needs consent, no do-not-call, and calling hours", () => {
    const ok = { at: "2026-12-01T00:00:00Z", how: "written" as const, words: "Yes, your assistant can call me about the house.", business: "Pine Street Homes" };
    const facts = (consents: ConsentRecord[], business = "Pine Street Homes") => ({ doNotCall: false, consents, business });
    expect(assistantCallBlock("+13135550111", facts([]), morning)).toMatch(/consent record/);
    expect(assistantCallBlock("+13135550111", { ...facts([ok]), doNotCall: true }, morning)).toMatch(/asked not to be called/);
    expect(assistantCallBlock("+13135550111", facts([ok]), morning)).toBe(null);
    expect(assistantCallBlock("+13135550111", facts([ok], "pine street homes!"), morning)).toBe(null);
    expect(assistantCallBlock("+13135550111", facts([ok], "Other LLC"), morning)).toMatch(/different business/);
    expect(assistantCallBlock("+13135550111", facts([{ ...ok, revokedAt: "2026-12-05T00:00:00Z" }]), morning)).toMatch(/consent record/);
    const onCall = { ...ok, how: "recorded_call" as const, callId: "c1" };
    expect(assistantCallBlock("+13135550111", facts([{ ...onCall, at: "2026-12-06T00:00:00Z" }]), morning)).toBe(null);
    expect(assistantCallBlock("+13135550111", facts([{ ...onCall, at: "2026-10-01T00:00:00Z" }]), morning)).toMatch(/consent record/);
    expect(assistantCallBlock("+14155550111", facts([ok]), morning)).toMatch(/calling hours/);
  });
  it("the user's own call is blocked only by a do-not-call request", () => {
    expect(userCallBlock({ doNotCall: false })).toBe(null);
    expect(userCallBlock({ doNotCall: true })).toMatch(/asked not to be called/);
  });
});

describe("after the call", () => {
  const them = (t: string) => [{ who: "you" as const, text: "Hi, it's Jordan about the house." }, { who: "them" as const, text: t }];
  it("classifies what happened", () => {
    expect(classifyCall("no_answer", [])).toBe("no_answer");
    expect(classifyCall("voicemail", [])).toBe("voicemail");
    expect(classifyCall("completed", them("Please stop calling me."))).toBe("do_not_call");
    expect(classifyCall("completed", them("You have the wrong number."))).toBe("wrong_number");
    expect(classifyCall("completed", them("Not interested, thanks."))).toBe("not_interested");
    expect(classifyCall("completed", them("Okay, you got a deal."))).toBe("accepted");
    expect(classifyCall("completed", them("I'm busy right now, call me back tomorrow."))).toBe("callback");
    expect(classifyCall("completed", them("Yeah I'm thinking about selling."))).toBe("interested");
    expect(classifyCall("assistant", [], { reason: "selling", caller_name: "Pat" })).toBe("interested");
    expect(classifyCall("assistant", [], { still_interested: false })).toBe("not_interested");
    expect(classifyCall("assistant", [], { do_not_call: true })).toBe("do_not_call");
    expect(classifyCall("completed", them("Hello?"))).toBe("unclear");
    expect(askedNotToCall("don't call me again")).toBe(true);
    expect(askedNotToCall("call me later")).toBe(false);
  });
  it("summarizes plainly, with the gathered answers", () => {
    const s = callSummary({ kind: "inbound", status: "assistant", name: "Pat", durationS: 95, lines: [], gathered: { caller_name: "Pat", reason: "selling", property_address: "88 Elm St", timeline: "this month", ok_to_text: true }, outcome: "interested" });
    expect(s).toMatch(/^Pat called; your assistant took the call \(1m 35s\)\./);
    expect(s).toMatch(/Property: 88 Elm St/);
    expect(s).toMatch(/OK to text/);
    expect(callSummary({ kind: "bridge", status: "no_answer", name: "Sam", durationS: null, lines: [], outcome: "no_answer" })).toMatch(/^Called Sam: no answer\./);
    expect(callSummary({ kind: "bridge", status: "completed", name: "Sam", durationS: 42, lines: them("Okay, you got a deal."), outcome: "accepted" })).toMatch(/OFFER ACCEPTED/);
  });
  it("leaves the right follow-up", () => {
    expect(callFollowup("accepted", "Sam", "bridge")?.inHours).toBe(0);
    expect(callFollowup("no_answer", "Sam", "inbound")?.body).toMatch(/missed call/);
    expect(callFollowup("do_not_call", "Sam", "bridge")).toBe(null);
    expect(callFollowup("not_interested", "Sam", "ai")).toBe(null);
  });
  it("maps Telnyx hangups", () => {
    expect(hangupStatus("user_busy", false)).toBe("busy");
    expect(hangupStatus("timeout", false)).toBe("no_answer");
    expect(hangupStatus("call_rejected", false)).toBe("no_answer");
    expect(hangupStatus("originator_cancel", false)).toBe("canceled");
    expect(hangupStatus("not_found", false)).toBe("failed");
    expect(hangupStatus("normal_clearing", true)).toBe("completed");
  });
  it("reads the assistant's conversation and results", () => {
    expect(linesFromHistory([{ role: "assistant", content: "Hi" }, { role: "user", content: "Hey" }, { role: "system", content: "x" }])).toEqual([
      { who: "assistant", text: "Hi" },
      { who: "them", text: "Hey" },
    ]);
    expect(gatheredFrom('{"caller_name":"Pat"}')).toEqual({ caller_name: "Pat" });
    expect(gatheredFrom({ a: 1 })).toEqual({ a: 1 });
    expect(gatheredFrom("nope")).toBe(null);
  });
});

describe("consent records", () => {
  it("needs how, their exact words, the business and, on a call, the recording", () => {
    expect(consentProblem({})).toMatch(/how/);
    expect(consentProblem({ how: "text", words: "ok", business: "Pine" })).toMatch(/exact words/);
    expect(consentProblem({ how: "text", words: "Sure, call me about it", business: "" })).toMatch(/business/);
    expect(consentProblem({ how: "recorded_call", words: "Yes, call me back tomorrow", business: "Pine" })).toMatch(/recording/);
    expect(consentProblem({ how: "recorded_call", words: "Yes, call me back tomorrow", business: "Pine", recordingUrl: "http://x" })).toMatch(/https/);
    expect(consentProblem({ how: "text", words: "Sure, call me about it", business: "Pine" })).toBeNull();
  });
});
