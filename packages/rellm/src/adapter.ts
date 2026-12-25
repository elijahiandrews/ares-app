// Model adapter (Hestia Spec §2): the one place a model is called. Used only when app_config.brain_model_enabled
// is 'true' and a model is configured (Phase 2, Elijah sets the budget). Tools run in our code; the model only
// picks them and writes the sentence.
import type { Tool, ToolResult } from "./tools";
import type { BrainContext, Turn } from "./types";

/** Tokens the model used across every tool round of one answer (from the API's own `usage`). */
export interface ModelUsage {
  /** Input billed at the base price (not read from or written to the prompt cache). */
  inputTokens: number;
  outputTokens: number;
  calls: number;
  /** Input written to the prompt cache (billed above the base price). */
  cacheWriteTokens?: number;
  /** Input read back from the prompt cache (billed at a small share of the base price). */
  cacheReadTokens?: number;
}

export interface ModelRun {
  text: string;
  results: ToolResult[];
  usage: ModelUsage;
}

/**
 * Price per million tokens, set in app_config.brain_model_price from the provider's price page that day:
 * "input,output", or "input,output,cache write,cache hit" when the model's cache prices differ from the usual
 * 1.25x (5-minute write) and 0.1x (hit) of the input price.
 */
export interface ModelPrice {
  inputPerMTok: number;
  outputPerMTok: number;
  cacheWritePerMTok?: number;
  cacheReadPerMTok?: number;
}

export function parsePrice(v: string | null | undefined): ModelPrice | null {
  const m = String(v ?? "").match(/^\s*([\d.]+)\s*,\s*([\d.]+)\s*(?:,\s*([\d.]+)\s*,\s*([\d.]+)\s*)?$/);
  if (!m) return null;
  const p: ModelPrice = { inputPerMTok: Number(m[1]), outputPerMTok: Number(m[2]) };
  if (!(p.inputPerMTok > 0 && p.outputPerMTok > 0)) return null;
  if (m[3] != null) {
    p.cacheWritePerMTok = Number(m[3]);
    p.cacheReadPerMTok = Number(m[4]);
    if (!(p.cacheWritePerMTok > 0 && p.cacheReadPerMTok > 0)) return null;
  }
  return p;
}

const writePrice = (p: ModelPrice) => p.cacheWritePerMTok ?? p.inputPerMTok * 1.25;
const readPrice = (p: ModelPrice) => p.cacheReadPerMTok ?? p.inputPerMTok * 0.1;

export function costUsd(u: ModelUsage, p: ModelPrice): number {
  return (
    u.inputTokens * p.inputPerMTok +
    (u.cacheWriteTokens ?? 0) * writePrice(p) +
    (u.cacheReadTokens ?? 0) * readPrice(p) +
    u.outputTokens * p.outputPerMTok
  ) / 1_000_000;
}

/**
 * The most context one round may carry. The budget check prices every round at this size, and the adapter refuses to
 * send more (`contextSize`), so a long pipeline answer can't cost more than was reserved for it.
 */
export const CONTEXT_TOKENS = 16000;
/** Tokens a request could be, counted high on purpose: 2.5 characters a token (English runs 3 to 4), plus the API's own tool prompt. */
export const contextSize = (request: unknown) => Math.ceil(JSON.stringify(request).length / 2.5) + 500;

/**
 * Most one answer can cost, for the budget check before a call: every round at full context and full output, with
 * all of that context priced at the higher of the input and cache-write prices, so caching can never push the
 * month's real spend past the cap.
 */
export function worstCaseUsd(p: ModelPrice, opts: { maxSteps?: number; maxTokens?: number; contextTokens?: number } = {}): number {
  const rounds = (opts.maxSteps ?? 5) + 1;
  const input = rounds * (opts.contextTokens ?? CONTEXT_TOKENS);
  return (input * Math.max(p.inputPerMTok, writePrice(p)) + rounds * (opts.maxTokens ?? 800) * p.outputPerMTok) / 1_000_000;
}

/** Every token of input one answer sent, cached or not (for the meter's token count). */
export const inputTokensAll = (u: ModelUsage) => u.inputTokens + (u.cacheWriteTokens ?? 0) + (u.cacheReadTokens ?? 0);

export interface ModelAdapter {
  run(args: { system: string; question: string; tools: Tool<any>[]; ctx: BrainContext; history?: Turn[] }): Promise<ModelRun>;
}

type Block = { type: "text"; text: string } | { type: "tool_use"; id: string; name: string; input: Record<string, unknown> };
type Message = { role: "user" | "assistant"; content: unknown };

const CACHE = { type: "ephemeral" } as const;

/**
 * One Messages API request with prompt caching (Hestia Spec §6a): the rules and tool definitions are the same on
 * every call, so they are marked once for the cache, and the newest turn is marked so each tool round reads the
 * rounds before it from the cache instead of paying for them again. The messages array itself isn't changed.
 */
export function requestBody(model: string, system: string, tools: Tool<any>[], messages: Message[]) {
  const last = messages.length - 1;
  return {
    model,
    max_tokens: 800,
    system: [{ type: "text", text: system, cache_control: CACHE }],
    tools: tools.map((t) => ({ name: t.name, description: t.description, input_schema: t.input })),
    messages: messages.map((m, i) => (i === last ? { ...m, content: markLast(m.content) } : m)),
  };
}

function markLast(content: unknown): unknown {
  if (typeof content === "string") return [{ type: "text", text: content, cache_control: CACHE }];
  if (Array.isArray(content) && content.length) {
    const blocks = content.slice();
    blocks[blocks.length - 1] = { ...(blocks[blocks.length - 1] as object), cache_control: CACHE };
    return blocks;
  }
  return content;
}

/** Anthropic Messages API with tool use. At most `maxSteps` tool rounds, then it must answer. */
export function anthropicAdapter(opts: { apiKey: string; model: string; maxSteps?: number; fetchImpl?: typeof fetch; timeoutMs?: number }): ModelAdapter {
  const f = opts.fetchImpl ?? fetch;
  return {
    async run({ system, question, tools, ctx, history }) {
      const messages: Message[] = [
        ...(history ?? []).flatMap((t): Message[] => [{ role: "user", content: t.question }, { role: "assistant", content: t.answer }]),
        { role: "user", content: question },
      ];
      const results: ToolResult[] = [];
      const usage: ModelUsage = { inputTokens: 0, outputTokens: 0, calls: 0 };
      for (let step = 0; step <= (opts.maxSteps ?? 5); step++) {
        const request = requestBody(opts.model, system, tools, messages);
        if (contextSize(request) > CONTEXT_TOKENS) throw Object.assign(new Error("too much context for one answer"), { usage });
        const r = await f("https://api.anthropic.com/v1/messages", {
          method: "POST",
          headers: { "x-api-key": opts.apiKey, "anthropic-version": "2023-06-01", "content-type": "application/json" },
          body: JSON.stringify(request),
          signal: AbortSignal.timeout(opts.timeoutMs ?? 25000),
        });
        if (!r.ok) throw Object.assign(new Error(`model ${r.status}`), { usage });
        const body = (await r.json()) as {
          content: Block[];
          stop_reason: string;
          usage?: { input_tokens?: number; output_tokens?: number; cache_creation_input_tokens?: number; cache_read_input_tokens?: number };
        };
        usage.calls++;
        usage.inputTokens += body.usage?.input_tokens ?? 0;
        usage.outputTokens += body.usage?.output_tokens ?? 0;
        usage.cacheWriteTokens = (usage.cacheWriteTokens ?? 0) + (body.usage?.cache_creation_input_tokens ?? 0);
        usage.cacheReadTokens = (usage.cacheReadTokens ?? 0) + (body.usage?.cache_read_input_tokens ?? 0);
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
          replies.push({ type: "tool_result", tool_use_id: call.id, content: JSON.stringify({ ...out.data, ...("numbersInData" in out && out.numbersInData ? {} : { numbers: out.numbers }), caveats: out.caveats }) });
        }
        messages.push({ role: "user", content: replies });
      }
      throw Object.assign(new Error("model used too many steps"), { usage });
    },
  };
}
