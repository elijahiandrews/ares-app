// The brain's tools (Hestia Spec §2). Read-only and deterministic: every number comes from here, never from a model.
import { valueFromSales, VALUE_DEFAULTS } from "../../engine/src/valuation";
import { estimateRehab, maxOffer as engineMaxOffer } from "../../engine/src/offer";
import { analystVerdict } from "../../engine/src/agents";
import { coverageFor } from "../../engine/src/coverage";
import type { Sale } from "../../engine/src/types";
import { arvNote, calibratedRehab, calibrationFrom, activeOrders, suggestPatterns } from "./memory";
import { replyIntent, INTENT_LABEL } from "./intent";
import { checkText } from "./guardrails";
import { actTool, callSheetTool, dealDetailTool, findBuyersTool, myDealsTool } from "./desk";
import type { BrainContext, CitedNumber, DeskAction, Principle, Suggestion, Verdict } from "./types";

export interface ToolResult {
  data: Record<string, unknown>;
  numbers: CitedNumber[];
  caveats: string[];
  usedMemory: string[];
  suggestions?: Suggestion[];
  verdict?: Verdict;
  principles?: Principle[];
  /** The amounts are already in `data`: keep `numbers` for the check on the answer and don't send them to the model twice. */
  numbersInData?: boolean;
  /** Phone numbers and emails, by the placeholder the model sees. Our code puts the real ones into her finished answer. */
  contacts?: Record<string, string>;
  /** People's names in `data`, so a surname like White isn't read as a fair-housing word in the check on the answer. */
  names?: string[];
  action?: DeskAction;
}

export interface Tool<I = Record<string, unknown>> {
  name: string;
  description: string;
  /** JSON Schema, as the model sees it. */
  input: Record<string, unknown>;
  run(input: I, ctx: BrainContext): Promise<ToolResult>;
}

const latest = (sales: Sale[]) => sales.reduce<string | null>((d, s) => (!d || s.saleDate > d ? s.saleDate : d), null);

type HouseIn = { zip: string; sqft: number; yearBuilt?: number; address?: string; beforeIso?: string };

/** Fixed-up value from county sales in the ZIP (engine `valueFromSales`). No sales means VERIFY, never a guess. */
export const valueHouse: Tool<HouseIn> = {
  name: "value_house",
  description: "Fixed-up value (ARV) range of a house from renovated county sales in its ZIP. Returns VERIFY when the county has too few.",
  input: {
    type: "object",
    properties: { zip: { type: "string" }, sqft: { type: "number" }, yearBuilt: { type: "number" }, address: { type: "string" } },
    required: ["zip", "sqft"],
  },
  async run(i, ctx) {
    const sales = await ctx.sales(i.zip, i.beforeIso);
    const asOf = latest(sales);
    try {
      const v = valueFromSales({ address: i.address ?? "", zip: i.zip, sqft: i.sqft, yearBuilt: i.yearBuilt }, sales, ctx.valueOptions?.(i.zip) ?? {});
      const source = ctx.sourceFor?.(i.zip) ?? ctx.salesSource;
      const cushion = Math.round((ctx.valueOptions?.(i.zip)?.lowCushion ?? VALUE_DEFAULTS.lowCushion) * 100);
      const comps = v.renovatedComps.length;
      const caveats =
        v.confidence !== "thin" ? []
        : comps < 3 ? [`Only ${comps} renovated sale${comps === 1 ? "" : "s"} near it: walk it or get photos before you offer.`]
        : [`The nearby renovated sales disagree (spread ${v.spread?.toFixed(1)}x): walk it or get photos before you offer.`];
      const note = arvNote(calibrationFrom(ctx.brain.outcomes));
      if (note) caveats.push(note);
      return {
        data: { lowArv: v.lowArv, highArv: v.highArv, comps, confidence: v.confidence, spread: v.spread ?? null, asIsMedian: v.asIsMedian, asIsCount: v.asIsComps.length },
        numbers: [
          { label: "Fixed-up value (low)", value: v.lowArv, tool: "value_house", math: `lower quarter of ${comps} nearby renovated sales' $/sq ft (size-adjusted, closest weighted most), at least ${cushion}% under the high value, x ${i.sqft.toLocaleString("en-US")} sq ft`, source, asOf },
          { label: "Fixed-up value (high)", value: v.highArv, tool: "value_house", math: `weighted middle of ${comps} nearby renovated sales' $/sq ft (proven flips first, size-adjusted) x ${i.sqft.toLocaleString("en-US")} sq ft`, source, asOf },
        ],
        caveats,
        usedMemory: [],
      };
    } catch {
      // Say why: a market with free sales that are just thin here, or a place with no free sale prices at all.
      const cov = coverageFor(i.zip);
      const why = sales.length || cov.valuesHouses
        ? `No renovated county sales with a known size in ${i.zip} yet: VERIFY before any number goes out.`
        : cov.why;
      return {
        data: { lowArv: null, highArv: null, comps: 0, coverage: cov.tier, market: cov.market?.id ?? null },
        numbers: [],
        caveats: [why],
        usedMemory: [],
        verdict: "VERIFY",
      };
    }
  },
};

type OfferIn = { lowArv: number; sqft: number; yearBuilt?: number };

/** Max offer = fixed-up value x MAO % - repairs (- assignment fee in Wholesaler mode), engine `maxOffer`. */
export const maxOfferTool: Tool<OfferIn> = {
  name: "max_offer",
  description: "The user's max offer from a fixed-up value, using their own MAO %, repair price and (wholesalers) assignment fee. Repairs use their track record when they have 3+ closed deals.",
  input: { type: "object", properties: { lowArv: { type: "number" }, sqft: { type: "number" }, yearBuilt: { type: "number" } }, required: ["lowArv", "sqft"] },
  async run(i, ctx) {
    const perSqft = ctx.box.rehabPerSqft ?? 40;
    const estimate = estimateRehab({ address: "", zip: "", sqft: i.sqft, yearBuilt: i.yearBuilt }, perSqft);
    const cal = calibratedRehab(estimate, calibrationFrom(ctx.brain.outcomes));
    const o = engineMaxOffer(i.lowArv, cal.value, ctx.box);
    // closed-deal outcomes are part of the account brain too; they're named outcome:<deal id>
    const used = cal.line ? cal.deals.map((d) => `outcome:${d}`) : [];
    const today = ctx.today.toISOString().slice(0, 10);
    return {
      data: { maxOffer: o.maxOffer, rehab: o.rehab, fee: o.fee, math: o.math },
      numbers: [
        { label: "Repairs", value: o.rehab, tool: "max_offer", math: cal.line ?? `$${perSqft}/sq ft x ${i.sqft.toLocaleString("en-US")} sq ft${i.yearBuilt && i.yearBuilt < 1950 ? " + 15% for a pre-1950 house" : ""}`, source: cal.line ? "your repair price and your closed deals" : "your repair price per sq ft", asOf: today },
        { label: "Max offer", value: o.maxOffer, tool: "max_offer", math: o.math, source: "your buy box (MAO %, repairs" + (o.fee ? ", assignment fee" : "") + ")", asOf: today },
      ],
      caveats: cal.line ? [cal.line] : [],
      usedMemory: used,
    };
  },
};

/** Analyst's verdict from the comps count and the max offer (engine `analystVerdict`). */
export const verdictTool: Tool<{ comps: number; maxOffer: number | null; spread?: number | null }> = {
  name: "verdict",
  description: "GO / VERIFY / PASS for a deal from how many renovated comps back it and the max offer.",
  input: { type: "object", properties: { comps: { type: "number" }, maxOffer: { type: "number" }, spread: { type: "number" } }, required: ["comps"] },
  async run(i) {
    const v = analystVerdict({ comps: i.comps, maxOffer: i.maxOffer, spread: i.spread });
    return { data: v, numbers: [], caveats: [v.why], usedMemory: [], verdict: v.verdict };
  },
};

type PrinciplesIn = { zip: string; comps: number; spread?: number | null; maxOffer: number | null; asIsMedian?: number | null; asIsCount?: number };

/**
 * Hestia's three deal principles (Hestia Spec §3a), each stated only from what the data measures.
 * Lines, not filters: the max offer formula, the verdict and the user's approval are untouched.
 */
export const principlesTool: Tool<PrinciplesIn> = {
  name: "deal_principles",
  description:
    "Three checks on a deal, each a measured line: (1) know the value: how many renovated sales back it and whether they agree; " +
    "(2) the deal is made when you buy: the max offer against what unrenovated houses nearby sold for, with no future price rise counted; " +
    "(3) look where others aren't: how many active cash buyers already buy in this ZIP, from deeds.",
  input: {
    type: "object",
    properties: { zip: { type: "string" }, comps: { type: "number" }, spread: { type: "number" }, maxOffer: { type: "number" }, asIsMedian: { type: "number" }, asIsCount: { type: "number" } },
    required: ["zip", "comps", "maxOffer"],
  },
  async run(i, ctx) {
    const money = (n: number) => `$${Math.round(n).toLocaleString("en-US")}`;
    const out: Principle[] = [];
    const numbers: CitedNumber[] = [];
    const today = ctx.today.toISOString().slice(0, 10);

    // 1. Know the value
    const agree = i.spread == null ? "" : i.spread <= VALUE_DEFAULTS.maxSpread ? `; they agree (spread ${i.spread.toFixed(1)}x)` : `; they disagree (spread ${i.spread.toFixed(1)}x), so see it before you offer`;
    out.push({
      key: "value",
      title: "Know what it's worth",
      line: i.comps ? `${i.comps} renovated county sale${i.comps === 1 ? "" : "s"} nearby back the value${agree}. The value uses past sales only; no future price rise is counted.` : "No renovated county sales back a value yet.",
    });

    // 2. The deal is made when you buy
    if (i.maxOffer != null && i.maxOffer > 0 && i.asIsMedian && i.asIsMedian > 0 && (i.asIsCount ?? 0) >= 3) {
      const pct = Math.round((i.maxOffer / i.asIsMedian) * 100);
      numbers.push({ label: "Unrenovated sales nearby (median)", value: i.asIsMedian, tool: "deal_principles", math: `median of the ${i.asIsCount} closest unrenovated sales`, source: ctx.sourceFor?.(i.zip) ?? ctx.salesSource, asOf: null });
      out.push({
        key: "buy",
        title: "The deal is made when you buy",
        line: `Your max offer ${money(i.maxOffer)} is ${pct}% of what the ${i.asIsCount} closest unrenovated houses sold for (median ${money(i.asIsMedian)}). Your margin is set at this price, not by the market rising later.`,
      });
    } else {
      out.push({
        key: "buy",
        title: "The deal is made when you buy",
        line: i.maxOffer != null && i.maxOffer <= 0 ? "At your numbers there's no price that leaves room: repairs take the whole value." : "Too few unrenovated sales nearby to compare your max offer with: unknown.",
      });
    }

    // 3. Look where others aren't
    const crowd = ctx.buyersNear ? await ctx.buyersNear(i.zip).catch(() => null) : null;
    if (crowd) {
      numbers.push({ label: `Active cash buyers in ${i.zip}`, value: crowd.active, tool: "deal_principles", math: "buyers with 2+ market-rate buys in 12 months whose buy box covers this ZIP", source: crowd.source, asOf: today });
      out.push({
        key: "crowd",
        title: "Look where others aren't",
        line: `${crowd.active} active cash buyer${crowd.active === 1 ? "" : "s"} already buy in ${i.zip}, from deed records. That's how many compete for houses here, and how many could buy it from you.`,
      });
    } else {
      out.push({ key: "crowd", title: "Look where others aren't", line: `No cash-buyer data for ${i.zip} yet: unknown.` });
    }

    return { data: { principles: out }, numbers, caveats: [], usedMemory: [], principles: out };
  },
};

export const replyIntentTool: Tool<{ text: string }> = {
  name: "reply_intent",
  description: "What a seller's or buyer's reply means: stop, wrong_person, price_ask, not_now, interested or unclear.",
  input: { type: "object", properties: { text: { type: "string" } }, required: ["text"] },
  async run(i) {
    const intent = replyIntent(i.text);
    return { data: { intent, label: INTENT_LABEL[intent] }, numbers: [], caveats: [], usedMemory: [] };
  },
};

export const checkRules: Tool<{ text: string }> = {
  name: "check_rules",
  description: "Whether a request or standing order breaks an Acq.Desk rule (fair housing, no prices to sellers in writing, no contracts, user approves, buyers contacted only by the user).",
  input: { type: "object", properties: { text: { type: "string" } }, required: ["text"] },
  async run(i) {
    const r = checkText(i.text);
    return { data: { ok: !r, rule: r?.rule ?? null, why: r?.why ?? null }, numbers: [], caveats: r ? [r.why] : [], usedMemory: [] };
  },
};

/** This account's brain: standing orders, learned patterns (as suggestions) and calibration lines. */
export const accountBrainTool: Tool<Record<string, never>> = {
  name: "account_brain",
  description: "What this account's brain knows: the user's standing orders, learned patterns (offered as buy-box suggestions) and their track record on repairs and resale values.",
  input: { type: "object", properties: {} },
  async run(_i, ctx) {
    const orders = activeOrders(ctx.brain.memories);
    const suggestions = suggestPatterns(ctx.brain.memories, ctx.box);
    const cal = calibrationFrom(ctx.brain.outcomes);
    return {
      data: {
        orders: orders.map((o) => o.content),
        suggestions: suggestions.map((s) => s.text),
        calibration: cal.map((c) => ({ metric: c.metric, factor: c.factor, deals: c.n })),
        decisions: ctx.brain.memories.filter((m) => m.kind === "decision").length,
      },
      numbers: [],
      caveats: [],
      usedMemory: [...orders.map((o) => o.id), ...suggestions.flatMap((s) => s.from)],
      suggestions,
    };
  },
};

export const TOOLS = [valueHouse, maxOfferTool, verdictTool, principlesTool, replyIntentTool, checkRules, accountBrainTool, myDealsTool, dealDetailTool, callSheetTool, findBuyersTool, actTool] as Tool<any>[];
