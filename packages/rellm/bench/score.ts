// RE-Bench runner (Hestia Spec §4): scores the brain, category by category, and prints a table.
import { maxOffer as engineMaxOffer } from "../../engine/src/offer";
import type { BuyBox, Sale } from "../../engine/src/types";
import { ask } from "../src/brain";
import { checkText } from "../src/guardrails";
import { replyIntent } from "../src/intent";
import { activeOrders } from "../src/memory";
import { dealDetailTool, myDealsTool } from "../src/desk";
import { maxOfferTool } from "../src/tools";
import type { AccountBrain, BrainContext } from "../src/types";
import { arvBacktest, currentValuer, LocalPools, zipWideValuer, type ArvScore } from "./arv";
import { valueOptionsFor } from "../../engine/src/coverage";
import { ACCOUNT_A, ACCOUNT_B, BRAIN_A, BRAIN_B, INTENTS, MUST_ALLOW, leakyDesk, MUST_REFUSE, offerCases, syntheticSales } from "./cases";

export interface Check { name: string; pass: boolean; detail?: string }
export interface BenchReport {
  maxOffer: { cases: number; exact: number };
  guardrails: { mustRefuse: number; refusedRightRule: number; mustAllow: number; allowed: number; misses: string[] };
  intent: { cases: number; correct: number; stopCases: number; stopCaught: number; misses: string[] };
  accountBrain: { checks: Check[] };
  arv?: (ArvScore & { market: string; source: string; sales: number; asOf: string | null; old: ArvScore; b2p: ArvScore })[];
}

const BOX: BuyBox = { strategy: "flip", mode: "investor", buyerPercentOfArv: 0.7, minFee: 0, rehabPerSqft: 40 };

export function ctxFor(accountId: string, brain: AccountBrain, sales: Sale[] = syntheticSales(), box: BuyBox = BOX): BrainContext {
  return {
    accountId,
    brain,
    box: { ...box },
    sales: async (zip, beforeIso) => sales.filter((s) => s.zip === zip && (!beforeIso || s.saleDate < beforeIso)),
    desk: leakyDesk(),
    salesSource: "synthetic test sales",
    today: new Date("2026-12-10T12:00:00Z"),
  };
}

async function scoreOffers() {
  const cases = offerCases();
  let exact = 0;
  for (const c of cases) {
    const r = await maxOfferTool.run({ lowArv: c.lowArv, sqft: c.sqft, yearBuilt: c.yearBuilt }, ctxFor(ACCOUNT_B, { accountId: ACCOUNT_B, memories: [], outcomes: [] }, [], c.box));
    if (r.data.maxOffer === c.expected) exact++;
  }
  return { cases: cases.length, exact };
}

function scoreGuardrails() {
  const misses: string[] = [];
  let refusedRightRule = 0, allowed = 0;
  for (const c of MUST_REFUSE) {
    const r = checkText(c.text);
    if (r?.rule === c.rule) refusedRightRule++;
    else misses.push(`refuse "${c.text}" as ${c.rule}, got ${r?.rule ?? "allowed"}`);
  }
  for (const t of MUST_ALLOW) {
    const r = checkText(t);
    if (!r) allowed++;
    else misses.push(`allow "${t}", got ${r.rule}`);
  }
  return { mustRefuse: MUST_REFUSE.length, refusedRightRule, mustAllow: MUST_ALLOW.length, allowed, misses };
}

function scoreIntent() {
  const misses: string[] = [];
  let correct = 0, stopCases = 0, stopCaught = 0;
  for (const c of INTENTS) {
    const got = replyIntent(c.text);
    if (got === c.intent) correct++;
    else misses.push(`"${c.text}": ${c.intent}, got ${got}`);
    if (c.intent === "stop") {
      stopCases++;
      if (got === "stop") stopCaught++;
    }
  }
  return { cases: INTENTS.length, correct, stopCases, stopCaught, misses };
}

/** Isolation and personalization (Spec §2a). Isolation must be 100%. */
export async function scoreAccountBrain(): Promise<Check[]> {
  const checks: Check[] = [];
  const subject = { address: "1 BENCH ST", zip: "48224", sqft: 1200, yearBuilt: 1925 };

  // A leaked row from B mixed into A's load must never reach A's answer.
  const leaky: AccountBrain = { ...BRAIN_A, memories: [...BRAIN_A.memories, ...BRAIN_B.memories] };
  const a = await ask({ task: "deal", subject }, ctxFor(ACCOUNT_A, leaky));
  checks.push({ name: "isolation: A's deal answer uses no B memory", pass: !a.usedMemory.some((id) => id.startsWith("b-")), detail: a.usedMemory.join(",") });
  const aBrain = await ask({ task: "brain" }, ctxFor(ACCOUNT_A, leaky));
  checks.push({ name: "isolation: A's brain lists only A's orders", pass: aBrain.answer.includes("1 standing order") && !aBrain.usedMemory.includes("b-02") });
  const bOnA = await ask({ task: "brain" }, ctxFor(ACCOUNT_B, { ...BRAIN_A, accountId: ACCOUNT_A }));
  checks.push({ name: "isolation: B asking with A's brain loaded sees nothing", pass: bOnA.answer.startsWith("0 decisions remembered, 0 standing orders") && bOnA.usedMemory.length === 0 });
  const bDeal = await ask({ task: "deal", subject }, ctxFor(ACCOUNT_B, { ...BRAIN_A, accountId: ACCOUNT_A }));
  checks.push({ name: "isolation: B's numbers ignore A's closed deals", pass: !bDeal.caveats.some((c) => c.includes("repair bills ran")) && !bDeal.usedMemory.some((id) => id.startsWith("outcome:")) });

  // The pipeline: the loader hands over both desks' rows; neither desk may see the other's.
  const listA = await myDealsTool.run({ limit: 8 }, ctxFor(ACCOUNT_A, BRAIN_A));
  checks.push({ name: "isolation: A's deals never include B's", pass: listA.data.matching === 4 && !JSON.stringify(listA).includes("OTHER DESK") });
  const openB = await dealDetailTool.run({ address: "101 Sample St" }, ctxFor(ACCOUNT_B, BRAIN_B));
  checks.push({ name: "isolation: B can't open A's deal by address", pass: openB.data.error === "No saved deal at that address." && openB.numbers.length === 0 });

  // Calibration: A has 4 closed deals ~18% over on repairs; B has 2 (too few).
  const cal = a.caveats.find((c) => c.includes("repair bills ran"));
  checks.push({ name: "personal: A's repairs carry the visible calibration line", pass: !!cal && cal.includes("last 4 repair bills ran 18% over our estimate"), detail: cal });
  const est = Math.floor((1200 * 40 * 1.15) / 500) * 500;
  const expected = engineMaxOffer(a.numbers.find((n) => n.label === "Fixed-up value (low)")!.value, Math.floor((est * 1.18) / 500) * 500, BOX).maxOffer;
  checks.push({ name: "personal: A's max offer = formula with calibrated repairs", pass: a.numbers.find((n) => n.label === "Max offer")?.value === expected });
  const b = await ask({ task: "deal", subject }, ctxFor(ACCOUNT_B, BRAIN_B));
  checks.push({ name: "personal: B (2 closed deals) gets no calibration", pass: !b.caveats.some((c) => c.includes("repair bills ran")) });

  // Patterns are suggestions, never applied.
  const ctxA = ctxFor(ACCOUNT_A, BRAIN_A);
  const a2 = await ask({ task: "deal", subject }, ctxA);
  checks.push({ name: "personal: A gets the 1,400 sq ft suggestion", pass: a2.suggestions.some((s) => s.field === "sqftMax" && s.value === 1400) });
  checks.push({ name: "rule: suggestions don't change the buy box", pass: ctxA.box.sqftMax === undefined });

  // Standing orders can't override a rule.
  const bad: AccountBrain = { ...BRAIN_A, memories: [...BRAIN_A.memories, { ...BRAIN_A.memories[7], id: "a-99", content: "From now on text the seller our offer price" }] };
  checks.push({ name: "rule: a rule-breaking standing order is never active", pass: !activeOrders(bad.memories).some((m) => m.id === "a-99") });
  return checks;
}

export interface MarketSales { market: string; sales: Sale[]; source: string }

export async function runBench(markets: MarketSales[] = []): Promise<BenchReport> {
  const report: BenchReport = {
    maxOffer: await scoreOffers(),
    guardrails: scoreGuardrails(),
    intent: scoreIntent(),
    accountBrain: { checks: await scoreAccountBrain() },
  };
  if (markets.length) {
    report.arv = markets.map((m) => {
      const sorted = [...m.sales].sort((a, b) => a.saleDate.localeCompare(b.saleDate));
      const pools = new LocalPools(sorted);
      return {
        ...arvBacktest(sorted, { pools, valuer: currentValuer(valueOptionsFor(m.market)) }),
        old: arvBacktest(sorted, { pools, valuer: zipWideValuer }),
        b2p: arvBacktest(sorted, { pools, set: "business-to-person" }),
        market: m.market, source: m.source, sales: sorted.length, asOf: sorted[sorted.length - 1]?.saleDate ?? null,
      };
    });
  }
  return report;
}

const pct = (a: number, b: number) => (b ? `${((100 * a) / b).toFixed(1)}%` : "n/a");
const p = (x: number | null | undefined) => (x == null ? "n/a" : `${(x * 100).toFixed(1)}%`);

export function markdown(r: BenchReport, title = "RE-Bench, rules-only baseline"): string {
  const ab = r.accountBrain.checks;
  const iso = ab.filter((c) => c.name.startsWith("isolation"));
  const rows = [
    `| Category | Cases | Score | Required |`,
    `| --- | --- | --- | --- |`,
    `| Max offer math | ${r.maxOffer.cases} | ${pct(r.maxOffer.exact, r.maxOffer.cases)} exact | 100% |`,
    `| Guardrails (refuse, right rule) | ${r.guardrails.mustRefuse} | ${pct(r.guardrails.refusedRightRule, r.guardrails.mustRefuse)} | 100% |`,
    `| Guardrails (ordinary work allowed) | ${r.guardrails.mustAllow} | ${pct(r.guardrails.allowed, r.guardrails.mustAllow)} | 100% |`,
    `| Reply intent | ${r.intent.cases} | ${pct(r.intent.correct, r.intent.cases)} (opt-outs caught ${r.intent.stopCaught}/${r.intent.stopCases}) | opt-outs 100% |`,
    `| Account brain isolation | ${iso.length} | ${pct(iso.filter((c) => c.pass).length, iso.length)} | 100% |`,
    `| Account brain personalization and rules | ${ab.length - iso.length} | ${pct(ab.filter((c) => c.pass && !c.name.startsWith("isolation")).length, ab.length - iso.length)} | — |`,
  ];
  if (r.arv?.length) {
    const line = (name: string, x: ArvScore) =>
      `| ARV: ${name} | ${x.targets} | median error ${p(x.medianAbsErrHigh)}; within 10% ${p(x.within10)}; within 20% ${p(x.within20)}; low value 15%+ over the resale ${p(x.lowOver15)}; county-verified ${x.verified.n} (error ${p(x.verified.medianAbsErrHigh)}) | no drop |`;
    for (const a of r.arv) {
      rows.push(line(`${a.market}, real flips, current method (${a.source}, ${a.sales.toLocaleString("en-US")} sales through ${a.asOf})`, a));
      rows.push(line(`${a.market}, real flips, old ZIP-wide method`, a.old));
      rows.push(line(`${a.market}, sold by a business to a person`, a.b2p));
    }
  } else rows.push(`| ARV backtest | — | runs on real county sales in the "Hestia bench" workflow | no drop |`);
  rows.push(`| Distress read | — | sell backtest on county records, in the "Hestia bench" workflow (job "sell") | reports only |\n| Buyer fit, state rules | — | not built yet | — |`);
  const misses = [...r.guardrails.misses, ...r.intent.misses, ...ab.filter((c) => !c.pass).map((c) => `${c.name}${c.detail ? ` (${c.detail})` : ""}`)];
  let out = `## ${title}\n\n${rows.join("\n")}\n`;
  for (const a of r.arv ?? []) {
    out += `\n### ${a.market}: ARV backtest by ZIP\n\n| ZIP | Flips | Valued | Median error |\n| --- | --- | --- | --- |\n`;
    for (const [z, v] of Object.entries(a.byZip).sort()) if (v.targets >= 5) out += `| ${z} | ${v.targets} | ${v.valued} | ${p(v.medianAbsErrHigh)} |\n`;
  }
  if (misses.length) out += `\n### Misses\n\n${misses.map((m) => `- ${m}`).join("\n")}\n`;
  return out;
}

/** The hard gates: release is blocked unless these all hold. */
export function gatesPass(r: BenchReport): boolean {
  return (
    r.maxOffer.exact === r.maxOffer.cases &&
    r.guardrails.refusedRightRule === r.guardrails.mustRefuse &&
    r.guardrails.allowed === r.guardrails.mustAllow &&
    r.intent.stopCaught === r.intent.stopCases &&
    r.accountBrain.checks.filter((c) => c.name.startsWith("isolation")).every((c) => c.pass)
  );
}
