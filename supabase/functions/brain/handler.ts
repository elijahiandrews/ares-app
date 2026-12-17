// RELLM brain (project doc "RELLM Spec"): one entry point the agents and the app call.
//  - ask (signed in): { task: "deal" | "reply" | "check" | "brain" | "question", ... } answered with every number cited,
//    using only this desk's brain (memories and closed-deal track record). Read-only: it never sends, signs or spends.
//  - memory (signed in): this desk's memories, newest first, for Settings -> What my brain knows (phase 1b).
//  - health (anyone): whether the model path is on. It stays off until app_config.brain_model_enabled = 'true',
//    app_config.brain_model names a model and the ANTHROPIC_API_KEY secret is set (Phase 2; Elijah sets the budget).
// No agent calls this yet (phase 1a); rewiring Analyst, Envoy and Auditor is Phase 2.
import { ask, anthropicAdapter, type AccountBrain, type BrainRequest, type Memory, type Outcome } from "../../../packages/rellm/src";
import { boxFromProfile, type BuyBoxProfile } from "../../../packages/engine/src/agents";
import { fetchDetroitSales } from "../../../packages/engine/src/sources/detroit";
import { deskIdFrom } from "../_shared/auth";
import { countyFetch } from "../_shared/countyCache";
import { liveMarkets, marketSalesNear, marketSource, valueOptionsFor } from "../_shared/markets";
import { coverageFor } from "../../../packages/engine/src/coverage";
import { env, eq, select } from "../_shared/db";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });

const PROFILE_COLS = "id,strategy,mode,buyer_percent_of_arv,min_fee,price_min,price_max,max_budget,sqft_min,sqft_max,year_built_min,rehab_light,rehab_medium,rehab_heavy";
/** ZIPs with county sales we can read today (City of Detroit). Elsewhere a deal answer is VERIFY. */
const DETROIT_ZIP = /^482\d{2}$/;

async function config(): Promise<{ enabled: boolean; model: string | null }> {
  const rows = await select<{ key: string; value: string }>("app_config?key=in.(brain_model_enabled,brain_model)&select=key,value");
  const v = Object.fromEntries(rows.map((r) => [r.key, r.value]));
  return { enabled: v.brain_model_enabled === "true", model: v.brain_model || null };
}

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
    const c = await config().catch(() => ({ enabled: false, model: null }));
    return json({ ok: true, model: c.enabled && !!c.model && !!env("ANTHROPIC_API_KEY") ? "on" : "off" });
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
    const key = env("ANTHROPIC_API_KEY");
    const model = cfg.enabled && cfg.model && key ? anthropicAdapter({ apiKey: key, model: cfg.model }) : null;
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
    return json({ ...answer, countyAsOf: county.staleSince() });
  } catch (e) {
    console.error("brain", String(e));
    return json({ error: "The brain couldn't answer just now. Try again in a minute." }, 500);
  }
}
