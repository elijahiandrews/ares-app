// Hestia, the brain behind Acq.Desk (project doc "Hestia Spec"): one entry point the agents and the app call.
//  - ask (signed in): { task: "deal" | "reply" | "check" | "brain" | "question", ... } answered with every number cited,
//    using only this desk's brain (memories and closed-deal track record). Read-only: it never sends, signs or spends.
//  - memory (signed in): this desk's memories, newest first, for Settings -> What my brain knows (phase 1b).
//  - health (anyone): whether the model path is on. It stays off until app_config.brain_model_enabled = 'true',
//    app_config.brain_model names a model, app_config.brain_model_price has its price, app_config.brain_model_budget_usd
//    is above $0 and the ANTHROPIC_API_KEY secret is set (Phase 2; Elijah sets the budget).
// Every model call first reserves its worst-case cost under the monthly budget (brain_reserve, migration 0050), and
// is settled at its real token cost afterwards. Past the budget or the desk's daily allowance, answers come from rules.
// The model logic lives in _shared/hestia.ts, shared with Talk to your agents. Rewiring Analyst, Envoy and Auditor is Phase 2.
import type { BrainRequest } from "../../../packages/rellm/src";
import { deskIdFrom } from "../_shared/auth";
import { askHestia, brainConfig, loadBrain, modelReady } from "../_shared/hestia";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });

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
    const c = await brainConfig().catch(() => null);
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

    return json(await askHestia(who.deskId, request));
  } catch (e) {
    console.error("brain", String(e));
    return json({ error: "The brain couldn't answer just now. Try again in a minute." }, 500);
  }
}
