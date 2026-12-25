// Hestia, the brain behind Acq.Desk (project doc "Hestia Spec"), as one call the server functions share:
// the `brain` function (the app) and Talk to your agents (`_shared/commands.ts`: the Talk panel, calls and texts to
// the user's own Acq.Desk number). Read-only: it never sends, signs or spends.
// The model runs only for open questions, and only when app_config.brain_model_enabled = 'true', brain_model names a
// model, brain_model_price has its price, brain_model_budget_usd is above $0 and the ANTHROPIC_API_KEY secret is set.
// Every model call first reserves its worst-case cost under the monthly budget (brain_reserve, migration 0050) and is
// settled at its real token cost afterwards. Past the budget or the desk's daily allowance, answers come from rules.
import { ask, anthropicAdapter, costUsd, inputTokensAll, parsePrice, worstCaseUsd, type AccountBrain, type BrainAnswer, type BrainRequest, type Desk, type DeskDeal, type Memory, type ModelPrice, type Outcome } from "../../../packages/rellm/src";
import { boxFromProfile, dealUpside, type BuyBoxProfile } from "../../../packages/engine/src/agents";
import { nextStepText } from "../../../packages/engine/src/nextStep";
import { fetchDetroitSales } from "../../../packages/engine/src/sources/detroit";
import { coverageFor } from "../../../packages/engine/src/coverage";
import { countyFetch } from "./countyCache";
import { liveMarkets, marketSalesNear, marketSource, valueOptionsFor } from "./markets";
import { env, eq, rpc, select } from "./db";

const PROFILE_COLS = "id,strategy,mode,buyer_percent_of_arv,min_fee,price_min,price_max,max_budget,sqft_min,sqft_max,year_built_min,rehab_light,rehab_medium,rehab_heavy";
/** ZIPs with county sales we can read today (City of Detroit). Elsewhere a deal answer is VERIFY. */
const DETROIT_ZIP = /^482\d{2}$/;

export interface BrainConfig {
  enabled: boolean;
  model: string | null;
  price: ModelPrice | null;
  budgetUsd: number;
}

export async function brainConfig(): Promise<BrainConfig> {
  const rows = await select<{ key: string; value: string }>(
    "app_config?key=in.(brain_model_enabled,brain_model,brain_model_price,brain_model_budget_usd)&select=key,value",
  );
  const v = Object.fromEntries(rows.map((r) => [r.key, r.value]));
  return { enabled: v.brain_model_enabled === "true", model: v.brain_model || null, price: parsePrice(v.brain_model_price), budgetUsd: Number(v.brain_model_budget_usd) || 0 };
}

/** The model runs only with every piece in place: switch, model, price, a budget above $0 and the key. */
export const modelReady = (c: BrainConfig) => c.enabled && !!c.model && !!c.price && c.budgetUsd > 0 && !!env("ANTHROPIC_API_KEY");
const MAX_STEPS = 5;
const MAX_TOKENS = 800;

export async function loadBrain(deskId: string): Promise<AccountBrain> {
  const [mem, cal] = await Promise.all([
    select<{ id: string; user_id: string; kind: Memory["kind"]; content: string; facts: Memory["facts"]; created_at: string; seat_id: string | null }>(
      `account_memory?user_id=${eq(deskId)}&deleted_at=is.null&select=id,user_id,kind,content,facts,created_at,seat_id&order=created_at.desc&limit=500`,
    ),
    select<{ deal_id: string; metric: Outcome["metric"]; estimate: number; actual: number; closed_at: string }>(
      `account_calibration?user_id=${eq(deskId)}&select=deal_id,metric,estimate,actual,closed_at&order=closed_at.desc&limit=100`,
    ),
  ]);
  return {
    accountId: deskId,
    memories: mem.map((m) => ({ id: m.id, accountId: m.user_id, kind: m.kind, content: m.content, facts: m.facts, createdAt: m.created_at, seatId: m.seat_id })),
    outcomes: cal.map((c) => ({ dealId: c.deal_id, metric: c.metric, estimate: Number(c.estimate), actual: Number(c.actual), closedAt: c.closed_at })),
  };
}

type DealRow = {
  id: string; user_id: string; address: string; zip: string | null; stage: string; sqft: number | null; year_built: number | null;
  arv_low: number | null; arv_high: number | null; rehab: number | null; max_offer: number | null; offer_price: number | null;
  next_step: string | null; updated_at: string; priced_at: string | null;
};
const DEAL_COLS = "id,user_id,address,zip,stage,sqft,year_built,arv_low,arv_high,rehab,max_offer,offer_price,next_step,updated_at,priced_at";
const PAGE = 1000; // the database returns at most this many rows a read
const MAX_DEALS = 20000;

/** This desk's own deals, read only when Hestia opens them, and once per answer. No owner, contact or message is read. */
export function deskReader(deskId: string, profile: Partial<BuyBoxProfile> | undefined): Desk {
  const mode = (profile?.mode ?? "investor") as "investor" | "wholesaler" | "homebuyer";
  let loaded: Promise<DeskDeal[]> | null = null;
  const load = async () => {
    const rows: DealRow[] = [];
    while (rows.length < MAX_DEALS) {
      const page = await select<DealRow>(`deals?user_id=${eq(deskId)}&select=${DEAL_COLS}&order=id&limit=${PAGE}&offset=${rows.length}`);
      rows.push(...page);
      if (page.length < PAGE) break;
    }
    return rows.map((d): DeskDeal => ({
      id: d.id, accountId: d.user_id, address: d.address, zip: d.zip, stage: d.stage, sqft: d.sqft, yearBuilt: d.year_built,
      arvLow: d.arv_low, arvHigh: d.arv_high, rehab: d.rehab, maxOffer: d.max_offer, offerPrice: d.offer_price,
      upside: dealUpside({ arvLow: d.arv_low, rehab: d.rehab, price: d.offer_price ?? d.max_offer, pct: Number(profile?.buyer_percent_of_arv) || null }, mode)?.amount ?? null,
      nextStep: nextStepText(d.next_step), updatedAt: d.updated_at, pricedAt: d.priced_at,
    }));
  };
  return {
    deals: () => (loaded ??= load()),
    detail: async (dealId) => {
      const mine = `user_id=${eq(deskId)}&deal_id=${eq(dealId)}`;
      const [deal, approved, tasks, log] = await Promise.all([
        select<{ answer: { valuation?: { renovatedComps?: unknown[] } } | null }>(`deals?user_id=${eq(deskId)}&id=${eq(dealId)}&select=answer`),
        select<{ id: string }>(`deal_events?${mine}&kind=eq.offer&body=like.Max%20offer%20approved*&select=id&limit=1`),
        select<{ body: string; due_at: string | null }>(`deal_events?${mine}&kind=eq.followup&done_at=is.null&select=body,due_at&order=due_at&limit=5`),
        // calls, texts and emails hold other people's words, so they stay out
        select<{ body: string; created_at: string }>(`deal_events?${mine}&kind=in.(stage,offer,price,note,doc)&select=body,created_at&order=created_at.desc&limit=8`),
      ]);
      const answer = deal[0]?.answer;
      return {
        comps: answer ? (answer.valuation?.renovatedComps?.length ?? 0) : null,
        approved: approved.length > 0,
        tasks: tasks.map((t) => ({ text: t.body ?? "", due: t.due_at })),
        history: log.map((e) => ({ date: e.created_at, text: e.body ?? "" })),
      };
    },
  };
}

export type HestiaAnswer = Omit<BrainAnswer, "modelUsage"> & { countyAsOf: string | null };

/** Ask Hestia for one desk. Only this desk's brain is loaded; the model is used only for open questions with room under the budget. */
export async function askHestia(deskId: string, request: BrainRequest): Promise<HestiaAnswer> {
  const [[profile], brain, cfg] = await Promise.all([
    select<BuyBoxProfile>(`profiles?id=${eq(deskId)}&select=${PROFILE_COLS}`),
    loadBrain(deskId),
    brainConfig(),
  ]);
  const county = countyFetch(12000);
  const live = await liveMarkets();
  // Model only for open questions, and only with room under the budget (reserved at its worst case first).
  let reservation: string | null = null;
  if (request.task === "question" && modelReady(cfg)) {
    reservation = await rpc<string | null>("brain_reserve", {
      p_user: deskId,
      p_task: request.task,
      p_model: cfg.model,
      p_worst_usd: worstCaseUsd(cfg.price!, { maxSteps: MAX_STEPS, maxTokens: MAX_TOKENS }),
    }).catch(() => null);
  }
  const model = reservation ? anthropicAdapter({ apiKey: env("ANTHROPIC_API_KEY"), model: cfg.model!, maxSteps: MAX_STEPS }) : null;
  const answer = await ask(
    request,
    {
      accountId: deskId,
      brain,
      box: boxFromProfile(profile ?? {}),
      sales: async (zip, beforeIso) => {
        const id = coverageFor(zip).market?.id;
        let s: Awaited<ReturnType<typeof fetchDetroitSales>> = [];
        if (DETROIT_ZIP.test(zip)) s = await fetchDetroitSales(zip, new Date(), county).catch(() => []);
        else if (id && live.has(id)) s = await marketSalesNear(id, null, zip).catch(() => []);
        return beforeIso ? s.filter((x) => x.saleDate < beforeIso) : s;
      },
      valueOptions: (zip) => valueOptionsFor(coverageFor(zip).market?.id),
      sourceFor: (zip) => {
        const id = coverageFor(zip).market?.id;
        return id && id !== "detroit" && live.has(id) ? marketSource(id) : "City of Detroit sales records";
      },
      buyersNear: async (zip) => {
        const rows = await select<{ active: boolean }>(`market_buyers?active=is.true&zips=cs.{${zip}}&select=active&limit=1000`);
        return rows.length ? { active: rows.length, source: "county deed records" } : null;
      },
      desk: deskReader(deskId, profile),
      salesSource: "City of Detroit sales records",
      today: new Date(),
    },
    { model },
  );
  const { modelUsage, ...shown } = answer;
  if (reservation) {
    // No usage back (the call failed before any reply) settles at $0; the reservation stays counted if this fails.
    const u = modelUsage ?? { inputTokens: 0, outputTokens: 0, calls: 0 };
    await rpc("brain_settle", {
      p_id: reservation, p_input: inputTokensAll(u), p_output: u.outputTokens, p_calls: u.calls, p_cost: costUsd(u, cfg.price!), p_path: answer.path,
    }).catch((e) => console.error("brain settle", String(e)));
  }
  return { ...shown, countyAsOf: county.staleSince() };
}
