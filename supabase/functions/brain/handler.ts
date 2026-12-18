// Hestia, the brain behind Acq.Desk (project doc "Hestia Spec"): one entry point the agents and the app call.
//  - ask (signed in): { task: "deal" | "reply" | "check" | "brain" | "question", ... } answered with every number cited,
//    using only this desk's brain (memories and closed-deal track record). Read-only: it never sends, signs or spends.
//  - memory (signed in): this desk's memories, newest first, for Settings -> What my brain knows (phase 1b).
//  - health (anyone): whether the model path is on. It stays off until app_config.brain_model_enabled = 'true',
//    app_config.brain_model names a model, app_config.brain_model_price has its price, app_config.brain_model_budget_usd
//    is above $0 and the ANTHROPIC_API_KEY secret is set (Phase 2; Elijah sets the budget).
// Every model call first reserves its worst-case cost under the monthly budget (brain_reserve, migration 0050), and
// is settled at its real token cost afterwards. Past the budget or the desk's daily allowance, answers come from rules.
// No agent calls this yet; rewiring Analyst, Envoy and Auditor is Phase 2.
import { ask, anthropicAdapter, costUsd, parsePrice, worstCaseUsd, type AccountBrain, type BrainRequest, type Memory, type ModelPrice, type Outcome } from "../../../packages/rellm/src";
import { boxFromProfile, type BuyBoxProfile } from "../../../packages/engine/src/agents";
import { fetchDetroitSales } from "../../../packages/engine/src/sources/detroit";
import { deskIdFrom } from "../_shared/auth";
import { countyFetch } from "../_shared/countyCache";
import { liveMarkets, marketSalesNear, marketSource, valueOptionsFor } from "../_shared/markets";
import { coverageFor } from "../../../packages/engine/src/coverage";
import { env, eq, rpc, select } from "../_shared/db";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });

const PROFILE_COLS = "id,strategy,mode,buyer_percent_of_arv,min_fee,price_min,price_max,max_budget,sqft_min,sqft_max,year_built_min,rehab_light,rehab_medium,rehab_heavy";
/** ZIPs with county sales we can read today (City of Detroit). Elsewhere a deal answer is VERIFY. */
const DETROIT_ZIP = /^482\d{2}$/;

interface BrainConfig {
  enabled: boolean;
  model: string | null;
  price: ModelPrice | null;
  budgetUsd: number;
}

async function config(): Promise<BrainConfig> {
  const rows = await select<{ key: string; value: string }>(
    "app_config?key=in.(brain_model_enabled,brain_model,brain_model_price,brain_model_budget_usd)&select=key,value",
  );
  const v = Object.fromEntries(rows.map((r) => [r.key, r.value]));
  return { enabled: v.brain_model_enabled === "true", model: v.brain_model || null, price: parsePrice(v.brain_model_price), budgetUsd: Number(v.brain_model_budget_usd) || 0 };
}

/** The model runs only with every piece in place: switch, model, price, a budget above $0 and the key. */
const modelReady = (c: BrainConfig) => c.enabled && !!c.model && !!c.price && c.budgetUsd > 0 && !!env("ANTHROPIC_API_KEY");
const MAX_STEPS = 5;
const MAX_TOKENS = 800;

async function loadBrain(deskId: string): Promise<AccountBrain> {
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

function validRequest(b: Record<string, unknown>): BrainRequest | null {
  const text = typeof b.text === "string" ? b.text.slice(0, 2000) : "";
  switch (b.task) {
    case "reply":
    case "check":
    case "question":
      return text ? ({ task: b.task, text } as BrainRequest) : null;
    case "brain":
      return { task: "brain" };
    case "deal": {
      const s = (b.subject ?? {}) as Record<string, unknown>;
      const zip = String(s.zip ?? "").replace(/\D/g, "").slice(0, 5);
      const sqft = Number(s.sqft);
      if (zip.length !== 5 || !(sqft > 0 && sqft < 50000)) return null;
      return { task: "deal", subject: { address: String(s.address ?? "").slice(0, 200), zip, sqft, yearBuilt: Number(s.yearBuilt) || undefined } };
    }
    default:
      return null;
  }
}

export async function handle(req: Request): Promise<Response> {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  let b: Record<string, unknown> = {};
  try {
    b = (await req.json()) as Record<string, unknown>;
  } catch {
    return json({ error: "Send JSON" }, 400);
  }

  if (b.action === "health") {
    const c = await config().catch(() => null);
    return json({ ok: true, model: c && modelReady(c) ? "on" : "off" });
  }

  const who = await deskIdFrom(req);
  if (!who) return json({ error: "Sign in first" }, 401);

  try {
    if (b.action === "memory") {
      const brain = await loadBrain(who.deskId);
      return json({ memories: brain.memories, outcomes: brain.outcomes.length });
    }
    if (b.action !== "ask") return json({ error: "Unknown action" }, 400);

    const request = validRequest(b);
    if (!request) return json({ error: "Unknown or incomplete task" }, 400);

    const [[profile], brain, cfg] = await Promise.all([
      select<BuyBoxProfile>(`profiles?id=${eq(who.deskId)}&select=${PROFILE_COLS}`),
      loadBrain(who.deskId),
      config(),
    ]);
    const county = countyFetch(12000);
    const live = await liveMarkets();
    // Model only for open questions, and only with room under the budget (reserved at its worst case first).
    let reservation: string | null = null;
    if (request.task === "question" && modelReady(cfg)) {
      reservation = await rpc<string | null>("brain_reserve", {
        p_user: who.deskId,
        p_task: request.task,
        p_model: cfg.model,
        p_worst_usd: worstCaseUsd(cfg.price!, { maxSteps: MAX_STEPS, maxTokens: MAX_TOKENS }),
      }).catch(() => null);
    }
    const model = reservation ? anthropicAdapter({ apiKey: env("ANTHROPIC_API_KEY"), model: cfg.model!, maxSteps: MAX_STEPS }) : null;
    const answer = await ask(
      request,
      {
        accountId: who.deskId,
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
        p_id: reservation, p_input: u.inputTokens, p_output: u.outputTokens, p_calls: u.calls, p_cost: costUsd(u, cfg.price!), p_path: answer.path,
      }).catch((e) => console.error("brain settle", String(e)));
    }
    return json({ ...shown, countyAsOf: county.staleSince() });
  } catch (e) {
    console.error("brain", String(e));
    return json({ error: "The brain couldn't answer just now. Try again in a minute." }, 500);
  }
}
