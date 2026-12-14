// Model adapter (RELLM Spec §2): the one place a model is called. Used only when app_config.brain_model_enabled
// is 'true' and a model is configured (Phase 2, Elijah sets the budget). Tools run in our code; the model only
// picks them and writes the sentence.
import type { Tool, ToolResult } from "./tools";
import type { BrainContext } from "./types";

export interface ModelRun {
  text: string;
  results: ToolResult[];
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
        const body = (await r.json()) as { content: Block[]; stop_reason: string };
        messages.push({ role: "assistant", content: body.content });
        const calls = body.content.filter((b): b is Extract<Block, { type: "tool_use" }> => b.type === "tool_use");
        if (body.stop_reason !== "tool_use" || calls.length === 0) {
          return { text: body.content.filter((b): b is Extract<Block, { type: "text" }> => b.type === "text").map((b) => b.text).join("\n").trim(), results };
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
      throw new Error("model used too many steps");
    },
  };
}
