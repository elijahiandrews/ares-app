// Model adapter (Hestia Spec §2): the one place a model is called. Used only when app_config.brain_model_enabled
// is 'true' and a model is configured (Phase 2, Elijah sets the budget). Tools run in our code; the model only
// picks them and writes the sentence.
import type { Tool, ToolResult } from "./tools";
import type { BrainContext } from "./types";

/** Tokens the model used across every tool round of one answer (from the API's own `usage`). */
export interface ModelUsage {
  inputTokens: number;
  outputTokens: number;
  calls: number;
}

export interface ModelRun {
  text: string;
  results: ToolResult[];
  usage: ModelUsage;
}

/** Price per million tokens, set in app_config.brain_model_price as "input,output" from the provider's price page. */
export interface ModelPrice {
  inputPerMTok: number;
  outputPerMTok: number;
}

export function parsePrice(v: string | null | undefined): ModelPrice | null {
  const m = String(v ?? "").match(/^\s*([\d.]+)\s*,\s*([\d.]+)\s*$/);
  if (!m) return null;
  const p = { inputPerMTok: Number(m[1]), outputPerMTok: Number(m[2]) };
  return p.inputPerMTok > 0 && p.outputPerMTok > 0 ? p : null;
}

export function costUsd(u: ModelUsage, p: ModelPrice): number {
  return (u.inputTokens * p.inputPerMTok + u.outputTokens * p.outputPerMTok) / 1_000_000;
}

/** Most one answer can cost: every round at full context and full output (for the budget check before a call). */
export function worstCaseUsd(p: ModelPrice, opts: { maxSteps?: number; maxTokens?: number; contextTokens?: number } = {}): number {
  const rounds = (opts.maxSteps ?? 5) + 1;
  return costUsd({ inputTokens: rounds * (opts.contextTokens ?? 8000), outputTokens: rounds * (opts.maxTokens ?? 800), calls: rounds }, p);
}

export interface ModelAdapter {
  run(args: { system: string; question: string; tools: Tool<any>[]; ctx: BrainContext }): Promise<ModelRun>;
}

type Block = { type: "text"; text: string } | { type: "tool_use"; id: string; name: string; input: Record<string, unknown> };

/** Anthropic Messages API with tool use. At most `maxSteps` tool rounds, then it must answer. */
export function anthropicAdapter(opts: { apiKey: string; model: string; maxSteps?: number; fetchImpl?: typeof fetch; timeoutMs?: number }): ModelAdapter {
  const f = opts.fetchImpl ?? fetch;
  return {
    async run({ system, question, tools, ctx }) {
      const messages: { role: "user" | "assistant"; content: unknown }[] = [{ role: "user", content: question }];
      const results: ToolResult[] = [];
      const usage: ModelUsage = { inputTokens: 0, outputTokens: 0, calls: 0 };
      for (let step = 0; step <= (opts.maxSteps ?? 5); step++) {
        const r = await f("https://api.anthropic.com/v1/messages", {
          method: "POST",
          headers: { "x-api-key": opts.apiKey, "anthropic-version": "2023-06-01", "content-type": "application/json" },
          body: JSON.stringify({
            model: opts.model,
            max_tokens: 800,
            system,
            tools: tools.map((t) => ({ name: t.name, description: t.description, input_schema: t.input })),
            messages,
          }),
          signal: AbortSignal.timeout(opts.timeoutMs ?? 25000),
        });
        if (!r.ok) throw new Error(`model ${r.status}`);
        const body = (await r.json()) as { content: Block[]; stop_reason: string; usage?: { input_tokens?: number; output_tokens?: number } };
        usage.calls++;
        usage.inputTokens += body.usage?.input_tokens ?? 0;
        usage.outputTokens += body.usage?.output_tokens ?? 0;
        messages.push({ role: "assistant", content: body.content });
        const calls = body.content.filter((b): b is Extract<Block, { type: "tool_use" }> => b.type === "tool_use");
        if (body.stop_reason !== "tool_use" || calls.length === 0) {
          return { text: body.content.filter((b): b is Extract<Block, { type: "text" }> => b.type === "text").map((b) => b.text).join("\n").trim(), results, usage };
        }
        const replies = [];
        for (const call of calls) {
          const tool = tools.find((t) => t.name === call.name);
          const out = tool ? await tool.run(call.input, ctx) : { data: { error: "no such tool" }, numbers: [], caveats: [], usedMemory: [] };
          results.push(out);
          replies.push({ type: "tool_result", tool_use_id: call.id, content: JSON.stringify({ ...out.data, numbers: out.numbers, caveats: out.caveats }) });
        }
        messages.push({ role: "user", content: replies });
      }
      throw Object.assign(new Error("model used too many steps"), { usage });
    },
  };
}
