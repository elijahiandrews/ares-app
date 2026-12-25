import { describe, expect, it } from "vitest";
import { approvalCheck, matchDeal, parseCommand, pipelineLine, samePhone } from "../src/commands";

describe("parseCommand", () => {
  it("reads the everyday orders", () => {
    expect(parseCommand("What are my 3 deals today?")).toEqual({ kind: "today" });
    expect(parseCommand("my deals today")).toEqual({ kind: "today" });
    expect(parseCommand("Pipeline")).toEqual({ kind: "pipeline" });
    expect(parseCommand("run my agents")).toEqual({ kind: "run" });
    expect(parseCommand("Find me new leads")).toEqual({ kind: "run" });
    expect(parseCommand("help")).toEqual({ kind: "help" });
    expect(parseCommand("Tell me about 1185 Seward")).toEqual({ kind: "deal", q: "1185 seward" });
    expect(parseCommand("1185 Seward")).toEqual({ kind: "deal", q: "1185 seward" });
  });
  it("reads approvals and notes", () => {
    expect(parseCommand("Approve 1185 Seward")).toEqual({ kind: "approve", q: "1185 seward" });
    expect(parseCommand("approve the max offer on 726 Glynn Ct")).toEqual({ kind: "approve", q: "726 glynn ct" });
    expect(parseCommand("Note 1185 Seward: owner wants 30 days")).toEqual({ kind: "note", q: "1185 seward", text: "owner wants 30 days" });
  });
  it("only whole-message yes and no count", () => {
    expect(parseCommand("YES")).toEqual({ kind: "yes" });
    expect(parseCommand("yes.")).toEqual({ kind: "yes" });
    expect(parseCommand("No")).toEqual({ kind: "no" });
    expect(parseCommand("no rush on 12 Main")).not.toEqual({ kind: "no" });
    expect(parseCommand("yes approve 12 main")).not.toEqual({ kind: "yes" });
    expect(parseCommand("approve it")).toEqual({ kind: "yes" });
  });
  it("says goodbye and doesn't guess", () => {
    expect(parseCommand("that's all")).toEqual({ kind: "bye" });
    expect(parseCommand("what's the weather")).toEqual({ kind: "unknown" });
    expect(parseCommand("")).toEqual({ kind: "unknown" });
  });
});

describe("matchDeal", () => {
  const deals = [
    { id: "a", address: "1185 Seward St, Detroit" },
    { id: "b", address: "726 Glynn Ct" },
    { id: "c", address: "824 Atkinson St" },
    { id: "d", address: "824 Alger St" },
  ];
  it("needs the house number and every street word", () => {
    expect(matchDeal("1185 seward", deals).match?.id).toBe("a");
    expect(matchDeal("726 glynn court", deals).match?.id).toBe("b");
    expect(matchDeal("1185 glynn", deals).match).toBeNull();
  });
  it("asks which one when it's ambiguous", () => {
    const r = matchDeal("824", deals);
    expect(r.match).toBeNull();
    expect(r.options.map((d) => d.id)).toEqual(["c", "d"]);
    expect(matchDeal("824 atk", deals).match?.id).toBe("c");
  });
});

describe("approvalCheck", () => {
  const base = { stage: "lead", maxOffer: 23400, comps: 5, alreadyApproved: false };
  it("approves only the formula number on a GO deal in an early stage", () => {
    expect(approvalCheck(base)).toEqual({ ok: true });
    expect(approvalCheck({ ...base, stage: "offer_sent" }).ok).toBe(false);
    expect(approvalCheck({ ...base, comps: 2 }).ok).toBe(false); // VERIFY
    expect(approvalCheck({ ...base, comps: 0 }).ok).toBe(false);
    expect(approvalCheck({ ...base, maxOffer: 0 }).ok).toBe(false); // PASS
    expect(approvalCheck({ ...base, maxOffer: null }).ok).toBe(false);
    expect(approvalCheck({ ...base, alreadyApproved: true }).ok).toBe(false);
  });
});

describe("samePhone and pipelineLine", () => {
  it("compares numbers however they're written", () => {
    expect(samePhone("+13135550111", "(313) 555-0111")).toBe(true);
    expect(samePhone("+13135550111", "+13135550112")).toBe(false);
    expect(samePhone(null, null)).toBe(false);
  });
  it("reads the pipeline out in order", () => {
    expect(pipelineLine({ analyzing: 3, lead: 1200 })).toBe("Your pipeline: Lead, 1,200; Analyzing, 3.");
    expect(pipelineLine({})).toMatch(/empty/);
  });
});

import { fitReply, hestiaReply, worthAskingHestia, HESTIA_REPLY_CHARS } from "../src/commands";

describe("open questions to Hestia", () => {
  it("asks only for real questions", () => {
    expect(worthAskingHestia("what's the weather")).toBe(true);
    expect(worthAskingHestia("should I raise my MAO in 48224?")).toBe(true);
    expect(worthAskingHestia("asdf")).toBe(false);
    expect(worthAskingHestia("ok cool")).toBe(false);
    expect(worthAskingHestia("")).toBe(false);
  });
  it("keeps the old reply when the model is off", () => {
    expect(hestiaReply({ answer: "Open questions need the brain's model…", path: "rules" }, "app")).toBeNull();
    expect(hestiaReply(null, "voice")).toBeNull();
    expect(hestiaReply({ answer: "  ", path: "model" }, "app")).toBeNull();
  });
  it("always says why Hestia refused, model or not", () => {
    expect(hestiaReply({ answer: "x", path: "rules", refused: { why: "Prices go to sellers by phone only." } }, "sms")).toBe("Prices go to sellers by phone only.");
  });
  it("uses the model's answer, sized for the channel", () => {
    const long = Array.from({ length: 40 }, (_, i) => `Sentence number ${i} is here.`).join(" ");
    for (const ch of ["voice", "sms", "app"] as const) {
      const r = hestiaReply({ answer: long, path: "model" }, ch)!;
      expect(r.length).toBeLessThanOrEqual(HESTIA_REPLY_CHARS[ch]);
      expect(r.endsWith(".")).toBe(true);
    }
    expect(hestiaReply({ answer: "Short answer.", path: "model" }, "voice")).toBe("Short answer.");
  });
  it("cuts one long sentence at a word", () => {
    const r = fitReply("word ".repeat(200), 50);
    expect(r.length).toBeLessThanOrEqual(51);
    expect(r.endsWith("…")).toBe(true);
  });
});

import { conversation, hestiaFirst } from "../src/commands";

describe("questions for Hestia", () => {
  const first = (t: string) => hestiaFirst(t, parseCommand(t));
  it("questions that only look like orders go to her first", () => {
    expect(first("show me my cheapest deals")).toBe(true);
    expect(first("how many deals in 48224 have an offer out")).toBe(true);
    expect(first("which of my deals today should I call first and why")).toBe(true);
  });
  it("orders stay orders", () => {
    for (const t of ["tell me about 1185 Seward", "what about seward", "pipeline", "my deals today", "What are my 3 deals today?", "how many deals", "approve 1185 Seward", "yes", "run my agents", "note 1185 Seward: show me the roof"]) expect(first(t)).toBe(false);
  });
  it("a conversation is the last 4 understood turns, oldest first, each kept short", () => {
    const rows = [{ body: "e", reply: "5" }, { body: "x", reply: "I didn't catch that. Try..." }, { body: "d", reply: "4 ".repeat(900) }, { body: "c", reply: "3" }, { body: "n", reply: null }, { body: "b", reply: "2" }, { body: "a", reply: "1" }];
    const c = conversation(rows);
    expect(c.map((t) => t.question)).toEqual(["b", "c", "d", "e"]);
    expect(c[2].answer.length).toBeLessThanOrEqual(601);
  });
});
