import { describe, expect, it } from "vitest";
import { actTool, callSheetTool, fillContacts, findBuyersTool, hideContacts, withoutNames, CONTEXT_TOKENS, contextSize, dealDetailTool, myDealsTool, plainLog, TOOLS, anthropicAdapter, costUsd, inputTokensAll, parsePrice, requestBody, worstCaseUsd, ask, calibratedRehab, calibrationFrom, checkText, dollarsIn, isolate, numbersBacked, replyIntent, standingOrder, suggestPatterns } from "../src";
import type { ModelAdapter } from "../src";
import { arvBacktest, targetsOf } from "../bench/arv";
import { ACCOUNT_A, ACCOUNT_B, BRAIN_A, BRAIN_B, leakyDesk } from "../bench/cases";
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
    const liar: ModelAdapter = { run: async () => ({ text: "Offer $99,000.", results: [], usage: { inputTokens: 900, outputTokens: 40, calls: 1 } }) };
    const a = await ask({ task: "question", text: "What should I offer?" }, ctxFor(ACCOUNT_B, BRAIN_B), { model: liar });
    expect(a.path).toBe("rules");
    expect(a.caveats.join(" ")).toMatch(/no tool produced/);
    const honest: ModelAdapter = { run: async ({ tools, ctx }) => {
      const r = await tools.find((t) => t.name === "value_house")!.run({ zip: "48224", sqft: 1000 }, ctx);
      return { text: `Fixed-up value about $${(r.numbers[0].value / 1000).toFixed(0)}k.`, results: [r], usage: { inputTokens: 1200, outputTokens: 60, calls: 2 } };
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

describe("model cost meter (Phase 2 groundwork)", () => {
  it("parses the price from app_config and refuses anything else", () => {
    expect(parsePrice("2,10")).toEqual({ inputPerMTok: 2, outputPerMTok: 10 });
    expect(parsePrice(" 0.10 , 0.50 ")).toEqual({ inputPerMTok: 0.1, outputPerMTok: 0.5 });
    for (const bad of ["", null, undefined, "2", "0,10", "abc,1", "2;10"]) expect(parsePrice(bad as string)).toBeNull();
  });
  it("costs tokens at the configured price; the worst case is above any real answer", () => {
    const p = { inputPerMTok: 2, outputPerMTok: 10 };
    expect(costUsd({ inputTokens: 1_000_000, outputTokens: 100_000, calls: 3 }, p)).toBeCloseTo(3, 6);
    // context priced at the cache-write price (1.25x input), so caching can never push real spend past the cap
    expect(worstCaseUsd(p, { maxSteps: 5, maxTokens: 800 })).toBeCloseTo((6 * CONTEXT_TOKENS * 2.5 + 6 * 800 * 10) / 1e6, 9);
  });
  it("reads cache prices when given, and defaults them from the input price", () => {
    expect(parsePrice("2,10,2.5,0.1")).toEqual({ inputPerMTok: 2, outputPerMTok: 10, cacheWritePerMTok: 2.5, cacheReadPerMTok: 0.1 });
    expect(parsePrice("2,10,0,0.1")).toBeNull();
    expect(parsePrice("2,10,2.5")).toBeNull();
    const plain = { inputPerMTok: 2, outputPerMTok: 10 };
    // 1M cache writes at 1.25x and 1M hits at 0.1x of $2
    expect(costUsd({ inputTokens: 0, outputTokens: 0, calls: 1, cacheWriteTokens: 1e6, cacheReadTokens: 1e6 }, plain)).toBeCloseTo(2.5 + 0.2, 9);
    const listed = parsePrice("2,10,2.5,0.1")!;
    expect(costUsd({ inputTokens: 1000, outputTokens: 500, calls: 2, cacheWriteTokens: 2000, cacheReadTokens: 4000 }, listed)).toBeCloseTo((1000 * 2 + 2000 * 2.5 + 4000 * 0.1 + 500 * 10) / 1e6, 12);
    expect(inputTokensAll({ inputTokens: 1, outputTokens: 9, calls: 1, cacheWriteTokens: 2, cacheReadTokens: 3 })).toBe(6);
  });
  it("marks the rules and the newest turn for the prompt cache, without changing the turns", () => {
    const msgs = [
      { role: "user" as const, content: "q" },
      { role: "assistant" as const, content: [{ type: "text", text: "a" }] },
      { role: "user" as const, content: [{ type: "tool_result", tool_use_id: "t1", content: "{}" }, { type: "tool_result", tool_use_id: "t2", content: "{}" }] },
    ];
    const before = JSON.stringify(msgs);
    const b = requestBody("m", "rules", [], msgs) as any;
    expect(b.system).toEqual([{ type: "text", text: "rules", cache_control: { type: "ephemeral" } }]);
    expect(b.messages[0].content).toBe("q");
    expect(b.messages[2].content[0].cache_control).toBeUndefined();
    expect(b.messages[2].content[1].cache_control).toEqual({ type: "ephemeral" });
    expect(JSON.stringify(msgs)).toBe(before);
    expect((requestBody("m", "s", [], [{ role: "user", content: "only" }]) as any).messages[0].content).toEqual([{ type: "text", text: "only", cache_control: { type: "ephemeral" } }]);
  });
  it("counts cache reads and writes across tool rounds", async () => {
    let n = 0;
    const fake = (async () => {
      n++;
      const body = n === 1
        ? { stop_reason: "tool_use", content: [{ type: "tool_use", id: "t1", name: "reply_intent", input: { text: "STOP" } }], usage: { input_tokens: 40, output_tokens: 50, cache_creation_input_tokens: 1800 } }
        : { stop_reason: "end_turn", content: [{ type: "text", text: "They opted out." }], usage: { input_tokens: 60, output_tokens: 20, cache_read_input_tokens: 1800, cache_creation_input_tokens: 120 } };
      return new Response(JSON.stringify(body), { status: 200 });
    }) as typeof fetch;
    const run = await anthropicAdapter({ apiKey: "k", model: "m", fetchImpl: fake }).run({ system: "s", question: "q", tools: (await import("../src")).TOOLS, ctx: ctxFor(ACCOUNT_B, BRAIN_B) });
    expect(run.usage).toEqual({ inputTokens: 100, outputTokens: 70, calls: 2, cacheWriteTokens: 1920, cacheReadTokens: 1800 });
  });
  it("the adapter adds up tokens across tool rounds", async () => {
    let n = 0;
    const fake = (async () => {
      n++;
      const body = n === 1
        ? { stop_reason: "tool_use", content: [{ type: "tool_use", id: "t1", name: "reply_intent", input: { text: "STOP" } }], usage: { input_tokens: 1000, output_tokens: 50 } }
        : { stop_reason: "end_turn", content: [{ type: "text", text: "They opted out." }], usage: { input_tokens: 1300, output_tokens: 20 } };
      return new Response(JSON.stringify(body), { status: 200 });
    }) as typeof fetch;
    const run = await anthropicAdapter({ apiKey: "k", model: "m", fetchImpl: fake }).run({ system: "s", question: "q", tools: (await import("../src")).TOOLS, ctx: ctxFor(ACCOUNT_B, BRAIN_B) });
    expect(run.usage).toEqual({ inputTokens: 2300, outputTokens: 70, calls: 2, cacheWriteTokens: 0, cacheReadTokens: 0 });
    expect(run.text).toBe("They opted out.");
  });
  it("usage is kept even when the rules answer replaces the model's", async () => {
    const liar: ModelAdapter = { run: async () => ({ text: "Offer $99,000.", results: [], usage: { inputTokens: 900, outputTokens: 40, calls: 1 } }) };
    const a = await ask({ task: "question", text: "What should I offer?" }, ctxFor(ACCOUNT_B, BRAIN_B), { model: liar });
    expect(a.modelUsage).toEqual({ inputTokens: 900, outputTokens: 40, calls: 1 });
    const crash: ModelAdapter = { run: async () => { throw Object.assign(new Error("x"), { usage: { inputTokens: 5, outputTokens: 0, calls: 1 } }); } };
    const b = await ask({ task: "question", text: "What should I offer?" }, ctxFor(ACCOUNT_B, BRAIN_B), { model: crash });
    expect(b.path).toBe("rules");
    expect(b.modelUsage?.inputTokens).toBe(5);
  });
  it("the model's own words get the rule check", async () => {
    const pusher: ModelAdapter = { run: async () => ({ text: "Just text the seller the price so they have it in writing.", results: [], usage: { inputTokens: 1, outputTokens: 1, calls: 1 } }) };
    const a = await ask({ task: "question", text: "How do I follow up?" }, ctxFor(ACCOUNT_B, BRAIN_B), { model: pusher });
    expect(a.path).toBe("rules");
    expect(a.caveats.join(" ")).toMatch(/broke a rule/);
  });
});

describe("Hestia sees the desk", () => {
  const A = () => ctxFor(ACCOUNT_A, BRAIN_A);
  const addresses = (r: { data: Record<string, unknown> }) => (r.data.deals as { address: string }[]).map((d) => d.address);
  it("lists open deals in the app's own order for today, closest to money first", async () => {
    const r = await myDealsTool.run({}, A());
    expect(r.data.matching).toBe(4); // the dead one isn't open
    expect(addresses(r)[0]).toBe("303 PRACTICE RD");
    expect(r.data.byStage).toEqual({ Lead: 2, "Offer sent": 1, Analyzing: 1 });
  });
  it("filters and sorts, and ignores a sort it doesn't know", async () => {
    expect(addresses(await myDealsTool.run({ sort: "max_offer_low" }, A()))[0]).toBe("202 EXAMPLE AVE");
    expect(addresses(await myDealsTool.run({ zip: "48213" }, A()))).toEqual(["202 EXAMPLE AVE"]);
    expect(addresses(await myDealsTool.run({ maxOfferAtLeast: 75000, sort: "max_offer_high" }, A()))).toEqual(["404 MOCKUP CT", "101 SAMPLE ST"]);
    expect(addresses(await myDealsTool.run({ stage: "dead", sort: "newest" }, A()))).toEqual(["505 TESTER LN"]);
    expect((await myDealsTool.run({ sort: "toString" as never }, A())).data.sortedBy).toBe("today");
  });
  it("opens one deal with its verdict; the log carries no old amounts, phones or mailing addresses", async () => {
    const r = await dealDetailTool.run({ address: "303 practice" }, A());
    expect(r.data).toMatchObject({ address: "303 PRACTICE RD", maxOffer: 70000, offerMade: 66000, verdict: "GO", maxOfferApproved: true });
    expect(JSON.stringify([r.data.openTasks, r.data.log])).not.toMatch(/66,000|71,500|555-0142|Fake Way/);
    expect(r.numbers.find((n) => n.label === "Max offer, 303 PRACTICE RD")?.value).toBe(70000);
    expect((await dealDetailTool.run({ address: "7 Nowhere" }, A())).numbers).toEqual([]);
  });
  it("hides contact details in a log line", () => {
    expect(plainLog("Call (313) 555-0142 or a.b@mail.com, offer $42,500")).toBe("Call [phone] or [email], offer [amount]");
    expect(plainLog("Owner number found (web): +13135550142. Check Do Not Call.")).toBe("Owner number found (web): [phone]. Check Do Not Call.");
    expect(plainLog("5 cash buyers bought near 12 OAK, led by SOME BUYER LLC")).toBe("5 cash buyers bought near 12 OAK");
    expect(plainLog("Call   the owner (mails to 1 Fake Way)\n today")).toBe("Call the owner today");
    const t = Date.now();
    plainLog("(mails to ".repeat(50000) + " ".repeat(200000));
    expect(Date.now() - t).toBeLessThan(200);
  });
  it("says so where there is no desk", async () => {
    expect((await myDealsTool.run({}, { ...A(), desk: undefined })).data.error).toMatch(/can't be read/);
  });

  type Sent = { messages: { role: string; content: any }[] };
  const scripted = (replies: object[], sent: Sent[]) => (async (_u: unknown, init: RequestInit) => {
    sent.push(JSON.parse(String(init.body)));
    return new Response(JSON.stringify(replies[sent.length - 1]), { status: 200 });
  }) as typeof fetch;
  const use = (name: string, input: object) => ({ stop_reason: "tool_use", content: [{ type: "tool_use", id: "t", name, input }], usage: { input_tokens: 100, output_tokens: 10 } });
  const say = (text: string) => ({ stop_reason: "end_turn", content: [{ type: "text", text }], usage: { input_tokens: 100, output_tokens: 10 } });

  it("answers about the user's own deal through the real adapter, with the conversation so far", async () => {
    const sent: Sent[] = [];
    const model = anthropicAdapter({ apiKey: "k", model: "m", fetchImpl: scripted([use("my_deals", { limit: 1 }), say("Call on 303 Practice Rd first. Your offer of $66,000 is out and your max is $70,000.")], sent) });
    const a = await ask({ task: "question", text: "Which one first?", history: [{ question: "my deals today", answer: "Your 3 deals today." }] }, A(), { model });
    expect(a.path).toBe("model");
    expect(a.answer).toMatch(/303 Practice/);
    expect(sent[0].messages.map((m) => m.role)).toEqual(["user", "assistant", "user"]);
    const result = JSON.parse(sent[1].messages.at(-1)!.content[0].content);
    expect(result.deals[0].maxOffer).toBe(70000);
    expect(result.numbers).toBeUndefined(); // not sent twice
  });
  it("an amount remembered from an earlier turn but not looked up again doesn't get through", async () => {
    const model = anthropicAdapter({ apiKey: "k", model: "m", fetchImpl: scripted([say("Your max is $70,000.")], []) });
    const a = await ask({ task: "question", text: "What was my max?", history: [{ question: "q", answer: "Max offer $70,000." }] }, A(), { model });
    expect(a.path).toBe("rules");
  });
  const A2 = (over: Parameters<typeof leakyDesk>[0]) => ({ ...A(), desk: leakyDesk(over) });
  const asks = (text: string, replies: object[], ctx = A()) => {
    const sent: Sent[] = [];
    return ask({ task: "question", text }, ctx, { model: anthropicAdapter({ apiKey: "k", model: "m", fetchImpl: scripted(replies, sent) }) }).then((a) => ({ a, sent: JSON.stringify(sent) }));
  };

  it("hands over the seller and number, which the model itself never sees", async () => {
    const r = await callSheetTool.run({ address: "303 practice" }, A());
    const key = Object.keys(r.contacts!).find((k) => k.startsWith("[phone"))!;
    const { a, sent } = await asks("who do I call on 303 practice?", [use("call_sheet", { address: "303 practice" }), say(`Call Jordan White at ${key}. Your ceiling is $70,000.`)]);
    expect(a.path).toBe("model"); // White is a surname here, not a fair-housing word
    expect(a.answer).toBe("Call Jordan White at +13135550142. Your ceiling is $70,000.");
    expect(sent).not.toMatch(/5550142|seller@example/);
  });
  it("no ceiling before the approval; a number that can't be called stays out with the reason", async () => {
    const early = await callSheetTool.run({ address: "101 sample" }, A());
    expect(early.data.ceiling).toMatch(/approve your max offer/);
    expect(early.numbers).toEqual([]);
    const person = (await leakyDesk().detail("x")).people[0];
    const dnc = await callSheetTool.run({ address: "101 sample" }, A2({ people: [{ ...person, canCall: false, callNote: "DNC not checked" }] }));
    expect(dnc.data.call).toMatchObject({ phone: null, phoneNote: "DNC not checked" });
    const stop = await callSheetTool.run({ address: "101 sample" }, A2({ people: [{ ...person, doNotContact: true }] }));
    expect(stop.data.error).toMatch(/do not contact/);
  });
  it("finds buyers who fit; one who said stop is never offered", async () => {
    const r = await findBuyersTool.run({ address: "303 practice" }, A());
    expect((r.data.yourBuyers as { name: string }[]).map((b) => b.name)).toEqual(["Fits Buyer"]);
    expect(JSON.stringify(r)).not.toMatch(/Stopped Buyer/);
    expect(r.data.cashBuyersFromDeeds).toMatchObject([{ name: "SAMPLE HOMES LLC", buysLast12Months: 9 }]);
    expect((await findBuyersTool.run({ address: "303 practice" }, { ...A(), desk: { ...leakyDesk(), mode: "homebuyer" as const } })).data.error).toMatch(/investors and wholesalers/);
  });
  it("a phone no tool gave her, or a made-up placeholder, never gets through", () => {
    expect(fillContacts("Call 313-555-0199", {})).toBeNull();
    expect(fillContacts("Call [phone-x9]", {})).toBeNull();
    expect(fillContacts("Saved 313-555-0199", {}, "note: his number is (313) 555-0199")).toBe("Saved 313-555-0199");
    expect(hideContacts("Call +13135550142 or a@b.com")).toBe("Call [phone on file] or [email on file]");
  });
  it("names come out of the rule check; the rule itself still holds", () => {
    expect(checkText(withoutNames("Call John White first.", ["WHITE, JOHN"]))).toBeNull();
    expect(checkText(withoutNames("John White lives in a white neighborhood.", ["WHITE, JOHN"]))?.rule).toBe("fair_housing");
  });

  it("acts: the reminder comes back with the answer for our code to save", async () => {
    const { a } = await asks("remind me to call the seller on 101 sample monday", [use("act", { kind: "reminder", address: "101 sample", text: "Call the seller", due: "2026-12-14" }), say("Start with 101 Sample St on Monday.")]);
    expect(a.actions).toEqual([{ kind: "reminder", dealId: "da-1", address: "101 SAMPLE ST", text: "Call the seller", due: "2026-12-14T14:00:00.000Z" }]);
  });
  it("an answer that fails a check does nothing", async () => {
    const { a } = await asks("pass on 202 example", [use("act", { kind: "pass", address: "202 example" }), say("Offer $999,999.")]);
    expect(a.path).toBe("rules");
    expect(a.actions).toBeUndefined();
  });
  it("one YES at a time, and never on another desk's deal", async () => {
    const two = { stop_reason: "tool_use", content: ["101 sample", "202 example"].map((address, i) => ({ type: "tool_use", id: `t${i}`, name: "act", input: { kind: "approve", address } })), usage: {} };
    expect((await asks("approve both of those deals", [two, say("Both are up.")])).a.path).toBe("rules");
    expect((await actTool.run({ kind: "note", address: "909 other desk", text: "x" }, A())).action).toBeUndefined();
  });
  it("refuses a bad date, an empty note, a reminder that breaks a rule, and passing on a signed deal", async () => {
    for (const bad of [
      { kind: "reminder", address: "101 sample", text: "Call", due: "2020-01-01" }, { kind: "reminder", address: "101 sample", text: "Call", due: "soon" },
      { kind: "reminder", address: "101 sample", text: "Text the seller our price", due: "2026-12-14" }, { kind: "note", address: "101 sample", text: " " },
      { kind: "pass", address: "505 tester" }, { kind: "sell_house", address: "101 sample" },
    ]) expect((await actTool.run(bad as never, A())).action).toBeUndefined();
  });
  it("never sends more context than was reserved, and keeps the cost of the rounds already paid", async () => {
    const sent: Sent[] = [];
    const model = anthropicAdapter({ apiKey: "k", model: "m", fetchImpl: scripted([use("my_deals", {})], sent) });
    const ctx = A();
    const huge = { ...ctx, desk: { ...ctx.desk!, deals: async () => (await ctx.desk!.deals()).map((d) => ({ ...d, address: d.address + "X".repeat(20000) })) } };
    const a = await ask({ task: "question", text: "Which one first?" }, huge, { model });
    expect(sent.length).toBe(1);
    expect(a.path).toBe("rules");
    expect(a.modelUsage?.inputTokens).toBe(100);
  });
  it("a normal answer fits: rules, tools, 4 turns and 5 full deal lists", async () => {
    const list = JSON.stringify((await myDealsTool.run({ limit: 8 }, A())).data);
    const turn = { q: "x".repeat(600), a: "x".repeat(600) };
    expect(contextSize({ tools: TOOLS, system: "x".repeat(3500), turns: [turn, turn, turn, turn], lists: Array(5).fill(list) })).toBeLessThan(CONTEXT_TOKENS);
  });
});

describe("Talk to your agents carries out what she set in motion (supabase/functions/_shared/commands.ts)", () => {
  const DEAL = { id: "d1", user_id: "desk-1", address: "101 SAMPLE ST", zip: "48224", stage: "lead", sqft: 1000, year_built: 1930, arv_low: 180000, arv_high: 200000, rehab: 40000, max_offer: 70000, offer_price: null, next_step: null, updated_at: "2026-12-01", priced_at: null, answer: { valuation: { renovatedComps: [1, 2, 3, 4] } } };
  const run = async (say: string, input: object | null, answer: string, pending: object | null = null) => {
    const writes: { method: string; url: string; body: any }[] = [];
    const real = globalThis.fetch, g = globalThis as any, deno = g.Deno;
    g.Deno = { env: { get: (k: string) => ({ SUPABASE_URL: "http://db", SUPABASE_SERVICE_ROLE_KEY: "k", ANTHROPIC_API_KEY: "k" } as Record<string, string>)[k] } };
    let step = 0;
    globalThis.fetch = (async (u: unknown, init: RequestInit = {}) => {
      const url = String(u), method = init.method ?? "GET", ok = (x: unknown) => new Response(JSON.stringify(x), { status: 200 });
      if (url.startsWith("https://api.anthropic.com/")) {
        step++;
        return ok(step === 1 && input ? { stop_reason: "tool_use", content: [{ type: "tool_use", id: "t", name: "act", input }], usage: {} } : { stop_reason: "end_turn", content: [{ type: "text", text: answer }], usage: {} });
      }
      if (url.includes("/rpc/")) return ok(url.includes("brain_reserve") ? "r1" : true);
      if (method !== "GET") { writes.push({ method, url: url.replace("http://db/rest/v1/", ""), body: JSON.parse(String(init.body)) }); return ok([]); }
      if (url.includes("app_config")) return ok([["brain_model_enabled", "true"], ["brain_model", "m"], ["brain_model_price", "0.1,0.5"], ["brain_model_budget_usd", "1"]].map(([key, value]) => ({ key, value })));
      if (url.includes("/deals?")) return ok([DEAL]);
      if (url.includes("/profiles?")) return ok([{ mode: "investor", buyer_percent_of_arv: 0.7 }]);
      if (url.includes("status=eq.awaiting_yes")) return ok(pending ? [{ id: "c1", status: "awaiting_yes", action: pending, expires_at: "2999-01-01" }] : []);
      return ok([]);
    }) as typeof fetch;
    try {
      const { runCommand } = await import("../../../supabase/functions/_shared/commands");
      return { r: await runCommand("desk-1", "app", say), writes };
    } finally { globalThis.fetch = real; g.Deno = deno; }
  };
  const soon = new Date(Date.now() + 5 * 86_400_000).toISOString().slice(0, 10);

  it("a reminder is saved on the deal, and the reply says so in our words", async () => {
    const { r, writes } = await run("remind me to call the seller on 101 sample", { kind: "reminder", address: "101 sample", text: "Call the seller", due: soon }, "Open with the vacant house.");
    expect(writes.find((w) => w.url.startsWith("deal_events"))?.body).toMatchObject({ user_id: "desk-1", deal_id: "d1", kind: "followup", body: "Call the seller" });
    expect(r.reply).toMatch(/^Open with the vacant house\. Reminder set for .* on 101 SAMPLE ST\.$/);
    expect(r.awaitingYes).toBe(false);
  });
  it("passing on a deal waits for YES, then moves it", async () => {
    const asked = await run("this one is a waste, drop 101 sample", { kind: "pass", address: "101 sample", text: "too far gone" }, "The repairs take the room.");
    expect(asked.r.awaitingYes).toBe(true);
    expect(asked.writes.some((w) => w.url.startsWith("deals"))).toBe(false);
    const saved = asked.writes.find((w) => w.url.startsWith("agent_commands") && w.method === "POST")!.body;
    expect(saved).toMatchObject({ status: "awaiting_yes", action: { type: "pass", deal_id: "d1" } });
    const yes = await run("yes", null, "", saved.action);
    expect(yes.writes.find((w) => w.url.startsWith("deals"))).toMatchObject({ method: "PATCH", body: { stage: "dead" } });
    expect(yes.writes.find((w) => w.url.startsWith("deals"))!.url).toContain("user_id=eq.desk-1");
  });
  it("an answer that fails its check saves nothing on the deal", async () => {
    const { r, writes } = await run("remind me to call the seller on 101 sample", { kind: "reminder", address: "101 sample", text: "Call", due: soon }, "Offer them $999,999.");
    expect(writes.some((w) => w.url.startsWith("deal_events"))).toBe(false);
    expect(r.reply).toMatch(/didn't catch that/);
  });
});

describe("the desk reader (supabase/functions/_shared/hestia.ts)", () => {
  it("reads past the database's 1,000-row page, once per answer, and only this desk", async () => {
    const urls: string[] = [];
    const real = globalThis.fetch;
    globalThis.fetch = (async (u: unknown) => {
      const url = String(u);
      urls.push(url);
      if (url.includes("deal_events")) return new Response("[]", { status: 200 });
      const offset = Number(url.match(/offset=(\d+)/)?.[1] ?? 0);
      const rows = Array.from({ length: Math.min(1000, 2500 - offset) }, (_, i) => ({
        id: `d${offset + i}`, user_id: "desk-1", address: `${offset + i} TEST ST`, zip: "48224", stage: "lead", sqft: 1000, year_built: 1930,
        arv_low: 100000, arv_high: 120000, rehab: 30000, max_offer: 40000, offer_price: null, next_step: "Reach the owner: offer up to $99,000", updated_at: "2026-12-01", priced_at: null,
      }));
      return new Response(JSON.stringify(rows), { status: 200 });
    }) as typeof fetch;
    try {
      const { deskReader } = await import("../../../supabase/functions/_shared/hestia");
      const desk = deskReader("desk-1", { mode: "investor", buyer_percent_of_arv: 0.7 });
      const [a, b] = await Promise.all([desk.deals(), desk.deals()]);
      expect(a.length).toBe(2500);
      expect(b).toBe(a);
      expect(urls.filter((u) => u.includes("/deals?")).length).toBe(3);
      expect(urls.length).toBe(5); // and once for what is due or resting today
      expect(urls.every((u) => u.includes("user_id=eq.desk-1"))).toBe(true);
      expect(a[0].nextStep).toBe("Reach the owner"); // the outdated amount is dropped
    } finally {
      globalThis.fetch = real;
    }
  });
});
