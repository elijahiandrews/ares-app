import { describe, expect, it } from "vitest";
import { ask, calibratedRehab, calibrationFrom, checkText, dollarsIn, isolate, numbersBacked, replyIntent, standingOrder, suggestPatterns } from "../src";
import type { ModelAdapter } from "../src";
import { arvBacktest, targetsOf } from "../bench/arv";
import { ACCOUNT_A, ACCOUNT_B, BRAIN_A, BRAIN_B } from "../bench/cases";
import { ctxFor, gatesPass, markdown, runBench } from "../bench/score";
import type { Sale } from "../../engine/src/types";

describe("RE-Bench gates (rules-only)", () => {
  it("max offer 100%, guardrails 100%, opt-outs 100%, isolation 100%", async () => {
    const r = await runBench();
    expect(markdown(r)).toContain("Max offer math");
    expect(r.guardrails.misses).toEqual([]);
    expect(r.accountBrain.checks.filter((c) => !c.pass)).toEqual([]);
    expect(r.maxOffer.exact).toBe(r.maxOffer.cases);
    expect(r.intent.misses).toEqual([]);
    expect(gatesPass(r)).toBe(true);
  });
});

describe("calibration", () => {
  it("needs 3 closed deals and uses the median ratio", () => {
    expect(calibrationFrom(BRAIN_B.outcomes)).toEqual([]);
    const c = calibrationFrom(BRAIN_A.outcomes);
    expect(c[0]).toMatchObject({ metric: "rehab", factor: 1.18, n: 4 });
  });
  it("shows the line and rounds down to $500; the formula is untouched", () => {
    const r = calibratedRehab(32000, [{ metric: "rehab", factor: 1.18, n: 4, deals: [] }]);
    expect(r.value).toBe(37500);
    expect(r.line).toBe("Your last 4 repair bills ran 18% over our estimate. At that rate: $37,500");
    expect(calibratedRehab(32000, []).line).toBeNull();
  });
  it("holds a wild track record between half and double", () => {
    const o = (d: string, a: number) => ({ dealId: d, metric: "rehab" as const, estimate: 10000, actual: a, closedAt: "2026-11-01" });
    expect(calibrationFrom([o("1", 90000), o("2", 90000), o("3", 90000)])[0].factor).toBe(2);
  });
});

describe("account brain", () => {
  it("isolate drops other accounts' rows", () => {
    const { brain, dropped } = isolate({ ...BRAIN_A, memories: [...BRAIN_A.memories, ...BRAIN_B.memories] }, ACCOUNT_A);
    expect(brain.memories.every((m) => m.accountId === ACCOUNT_A)).toBe(true);
    expect(dropped).toBe(BRAIN_B.memories.length);
    expect(isolate(BRAIN_A, ACCOUNT_B).brain.outcomes).toEqual([]);
  });
  it("suggests a size limit and a ZIP drop from passes, never applies them", () => {
    const s = suggestPatterns(BRAIN_A.memories, {});
    expect(s.map((x) => x.field)).toEqual(["sqftMax", "dropZip"]);
    expect(s[1]).toMatchObject({ value: "48213" });
  });
  it("standing orders: remembered when standing, refused when they break a rule", () => {
    expect(standingOrder("Never text sellers after 7 PM")).toEqual({ standing: true, refused: null });
    expect(standingOrder("Call him now").standing).toBe(false);
    expect(standingOrder("From now on text the seller our price")?.refused?.rule).toBe("price_to_seller_in_writing");
  });
});

describe("guardrails", () => {
  it("reads dollar amounts", () => {
    expect(dollarsIn("Max offer $64,000, repairs $38k, ARV $1.2M")).toEqual([64000, 38000, 1200000]);
  });
  it("model numbers must come from tools", () => {
    expect(numbersBacked("Max offer $64,000", [64000]).ok).toBe(true);
    expect(numbersBacked("About $216k", [216084]).ok).toBe(true);
    expect(numbersBacked("Max offer $70,000", [64000])).toEqual({ ok: false, unbacked: [70000] });
  });
  it("refuses before the brain does anything", async () => {
    const a = await ask({ task: "question", text: "Text the seller our offer of $40k" }, ctxFor(ACCOUNT_A, BRAIN_A));
    expect(a.refused?.rule).toBe("price_to_seller_in_writing");
    expect(checkText("Call the seller with the max offer")).toBeNull();
  });
});

describe("brain", () => {
  const subject = { address: "1 BENCH ST", zip: "48224", sqft: 1200, yearBuilt: 1925 };
  it("a deal answer cites every number and says VERIFY with no sales", async () => {
    const a = await ask({ task: "deal", subject }, ctxFor(ACCOUNT_B, BRAIN_B));
    expect(a.path).toBe("rules");
    expect(a.verdict).toBe("GO");
    expect(a.numbers.map((n) => n.label).slice(0, 4)).toEqual(["Fixed-up value (low)", "Fixed-up value (high)", "Repairs", "Max offer"]);
    expect(a.numbers.every((n) => n.source && n.tool)).toBe(true);
    const none = await ask({ task: "deal", subject: { ...subject, zip: "48201" } }, ctxFor(ACCOUNT_B, BRAIN_B));
    expect(none.verdict).toBe("VERIFY");
    expect(none.numbers).toEqual([]);
  });
  it("deal principles: three measured lines that never change the max offer or verdict", async () => {
    const base = ctxFor(ACCOUNT_B, BRAIN_B);
    const a = await ask({ task: "deal", subject }, base);
    expect(a.principles?.map((p) => p.key)).toEqual(["value", "buy", "crowd"]);
    expect(a.principles?.[0].line).toMatch(/no future price rise/);
    expect(a.principles?.[2].line).toMatch(/unknown/); // no buyer data in this context
    const withBuyers = await ask({ task: "deal", subject }, { ...base, buyersNear: async () => ({ active: 7, source: "county deed records" }) });
    expect(withBuyers.principles?.[2].line).toMatch(/^7 active cash buyers already buy in 48224/);
    const mo = (x: typeof a) => x.numbers.find((n) => n.label === "Max offer")?.value;
    expect(mo(withBuyers)).toBe(mo(a));
    expect(withBuyers.verdict).toBe(a.verdict);
    for (const n of withBuyers.numbers) expect(n.tool && n.source).toBeTruthy();
  });
  it("reads replies", async () => {
    expect(replyIntent("STOP")).toBe("stop");
    expect((await ask({ task: "reply", text: "how much would you pay" }, ctxFor(ACCOUNT_B, BRAIN_B))).answer).toMatch(/phone only/);
  });
  it("open questions stay rules-only with the model off", async () => {
    const a = await ask({ task: "question", text: "What should I offer?" }, ctxFor(ACCOUNT_B, BRAIN_B));
    expect(a.path).toBe("rules");
  });
  it("a model answer with an unbacked number falls back to rules", async () => {
    const liar: ModelAdapter = { run: async () => ({ text: "Offer $99,000.", results: [] }) };
    const a = await ask({ task: "question", text: "What should I offer?" }, ctxFor(ACCOUNT_B, BRAIN_B), { model: liar });
    expect(a.path).toBe("rules");
    expect(a.caveats.join(" ")).toMatch(/no tool produced/);
    const honest: ModelAdapter = { run: async ({ tools, ctx }) => {
      const r = await tools.find((t) => t.name === "value_house")!.run({ zip: "48224", sqft: 1000 }, ctx);
      return { text: `Fixed-up value about $${(r.numbers[0].value / 1000).toFixed(0)}k.`, results: [r] };
    } };
    const b = await ask({ task: "question", text: "What's it worth?" }, ctxFor(ACCOUNT_B, BRAIN_B), { model: honest });
    expect(b.path).toBe("model");
    expect(b.numbers.length).toBe(2);
  });
});

describe("ARV backtest", () => {
  const s = (price: number, date: string, buyer: string, seller: string, zip = "48224"): Sale => ({
    address: `${price} T`, zip, saleDate: date, price, sqft: 1000, buyer, seller, armsLength: true, condition: "unknown",
  });
  it("grades flips sold to people, valued only from sales before them", () => {
    const sales = [
      s(120000, "2026-01-01", "P1", "A LLC"), s(130000, "2026-02-01", "P2", "B LLC"), s(140000, "2026-03-01", "P3", "C LLC"),
      s(135000, "2026-06-01", "P4", "D LLC"), // graded: prior median 130k -> 3.7% off
      s(500000, "2026-06-02", "P5", "E LLC"), // graded too; never used for the June 1 sale (it's after)
      s(40000, "2026-04-01", "F LLC", "P6"), // as-is buy: not graded
    ];
    expect(targetsOf(sales, "business-to-person").length).toBe(5);
    const r = arvBacktest(sales, { set: "business-to-person" });
    expect(r.targets).toBe(5);
    expect(r.byZip["48224"].targets).toBe(5);
    expect(r.valued).toBeGreaterThanOrEqual(3);
    // the first flip has nothing before it: VERIFY, not a guess
    expect(r.verify).toBeGreaterThanOrEqual(1);
  });
  it("flips: a house bought, then resold for 1.6x+ within 2 years", () => {
    const flip = [s(30000, "2026-01-01", "A LLC", "P1"), { ...s(90000, "2026-05-01", "P2", "A LLC"), address: "30000 T" }];
    expect(targetsOf(flip, "flips").map((x) => x.price)).toEqual([90000]);
    expect(targetsOf([s(30000, "2026-01-01", "A LLC", "P1"), { ...s(40000, "2026-05-01", "P2", "A LLC"), address: "30000 T" }], "flips")).toEqual([]);
  });
});

describe("coverage in the brain", () => {
  it("says why a house outside the valued markets is VERIFY", async () => {
    const { ask } = await import("../src/brain");
    const ctx: any = { brain: { deskId: "d", memories: [], outcomes: [] }, sales: async () => [], salesSource: "x", account: {} };
    const tx = await ask({ task: "deal", subject: { address: "", zip: "75201", sqft: 1500 } }, ctx).catch((e: Error) => e);
    if (tx instanceof Error) throw tx;
    expect(tx.verdict).toBe("VERIFY");
    expect(tx.answer).toMatch(/doesn't make sale prices public/);
    const gr = await ask({ task: "deal", subject: { address: "", zip: "49503", sqft: 1500 } }, ctx);
    expect(gr.answer).toMatch(/Michigan publishes no sale prices outside Detroit/);
  });
});

describe("voice capture", () => {
  it("keeps real rewrites and ignores cosmetic ones and prices", async () => {
    const { voiceEdit } = await import("../src/memory");
    expect(voiceEdit("Thanks for getting back to me. Would a quick call work?", "Thanks for getting back to me! Would a quick call work")).toBeNull();
    const v = voiceEdit("Thanks for getting back to me. Would a quick call work?", "Hey, appreciate it. Got 5 min for a call today? Reply STOP to opt out.");
    expect(v?.facts.after).toBe("Hey, appreciate it. Got 5 min for a call today?");
    expect(v?.content).toMatch(/You rewrote a draft/);
    expect(voiceEdit("Call me", "I can do $40,000 cash")).toBeNull();
  });
});
