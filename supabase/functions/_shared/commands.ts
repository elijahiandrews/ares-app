// Talk to your agents: run one plain-language order for one account and save it with the reply in agent_commands.
// Used by `agents` (the command center's Talk panel), `telnyx-voice` (the user calling their own AcqDesk number)
// and `telnyx-hook` (the user texting it). The rules are in packages/engine/src/commands.ts (tested).
// Nothing here sends, signs or spends. Notes, reminders and a run of the agents happen on the user's word; approving a
// formula max offer and passing on a deal wait for a YES.
import {
  COMMAND_HELP,
  HESTIA_MEMORY,
  YES_WINDOW_MS,
  approvalCheck,
  conversation,
  hestiaFirst,
  hestiaReply,
  matchDeal,
  money,
  parseCommand,
  pipelineLine,
  stageName,
  worthAskingHestia,
  type Channel,
} from "../../../packages/engine/src/commands";
import type { DeskAction } from "../../../packages/rellm/src";
import { askHestia } from "./hestia";
import { dealUpside } from "../../../packages/engine/src/agents";
import { needsBuyer, pickFocus } from "../../../packages/engine/src/focus";
import { focusNumbers, seeFirst, unseenRead } from "../../../packages/engine/src/unseen";
import { deskFocusHints } from "./focus";
import { env, eq, hasAccess, insert, select, update } from "./db";
import { later } from "./inbound";

type Deal = {
  id: string;
  address: string;
  stage: string;
  arv_low: number | null;
  rehab: number | null;
  rehab_level?: string | null;
  max_offer: number | null;
  offer_price: number | null;
  answer: { valuation?: { renovatedComps?: unknown[] } } | null;
  updated_at: string;
};
type Pending = { type: "approve"; deal_id: string; amount: number; address: string } | { type: "pass"; deal_id: string; address: string; reason: string };
type Row = { id: string; status: string; action: Pending | null; expires_at: string | null };
export type CommandResult = { reply: string; awaitingYes: boolean; bye?: boolean };

const OPEN = "stage=in.(lead,analyzing,offer_sent,under_contract,marketing,assigned,at_title)";
const DEAL_COLS = "id,address,stage,arv_low,rehab,rehab_level,max_offer,offer_price,updated_at";

async function profileOf(userId: string) {
  return (await select<{ mode: string | null; buyer_percent_of_arv: number | null; min_fee: number | null; rehab_light: number | null; rehab_medium: number | null; rehab_heavy: number | null }>(`profiles?id=${eq(userId)}&select=mode,buyer_percent_of_arv,min_fee,rehab_light,rehab_medium,rehab_heavy`))[0] ?? null;
}
async function openDeals(userId: string): Promise<Deal[]> {
  return await select<Deal>(`deals?user_id=${eq(userId)}&${OPEN}&select=${DEAL_COLS}&order=updated_at.desc&limit=5000`);
}
async function oneDeal(userId: string, id: string): Promise<Deal | null> {
  return (await select<Deal>(`deals?user_id=${eq(userId)}&id=${eq(id)}&select=${DEAL_COLS},answer`))[0] ?? null;
}
async function approvedAlready(userId: string, dealId: string): Promise<boolean> {
  const e = await select<{ id: string }>(`deal_events?user_id=${eq(userId)}&deal_id=${eq(dealId)}&kind=eq.offer&body=like.Max%20offer%20approved*&select=id&limit=1`);
  return e.length > 0;
}
const comps = (d: Deal) => (d.answer ? d.answer.valuation?.renovatedComps?.length ?? 0 : null);

async function find(userId: string, q: string): Promise<{ deal: Deal | null; reply?: string }> {
  const { match, options } = matchDeal(q, await openDeals(userId));
  if (match) return { deal: match };
  if (options.length) return { deal: null, reply: `Which one: ${options.map((d) => d.address).join(", or ")}? Say the house number and street.` };
  return { deal: null, reply: `I couldn't find "${q}" in your open deals. Say the house number and street, like "1185 Seward".` };
}

async function today(userId: string): Promise<string> {
  const p = await profileOf(userId);
  const mode = (p?.mode ?? "investor") as "investor" | "wholesaler" | "homebuyer";
  const [open, hints] = await Promise.all([openDeals(userId), deskFocusHints(userId).catch(() => null)]);
  const deals = open.map((d) => ({
    ...d,
    ...focusNumbers({
      stage: d.stage, arvLow: d.arv_low, rehab: d.rehab, level: d.rehab_level, maxOffer: d.max_offer,
      upside: dealUpside({ arvLow: d.arv_low, rehab: d.rehab, price: d.offer_price ?? d.max_offer, pct: p?.buyer_percent_of_arv }, mode)?.amount ?? null,
    }, p ?? {}),
    due: !!hints?.due.has(d.id),
    resting: !!hints?.resting.has(d.id),
    clock: needsBuyer(d.stage, mode),
    updatedAt: d.updated_at,
  }));
  const { picks } = pickFocus(deals, new Set());
  if (!picks.length) return "No deals to work today yet. Your agents add deals that fit your buy box as they find them.";
  return `Your ${picks.length === 1 ? "deal" : `${picks.length} deals`} today: ${picks
    .map((d, i) => `${i + 1}, ${d.address}, ${stageName(d.stage)}, ${seeFirst(d.max_offer, unseenRead({ arvLow: d.arv_low, rehab: d.rehab, level: d.rehab_level }, p ?? {})) ? "see it first" : `max offer ${money(d.max_offer)}`}`)
    .join(". ")}.`;
}

async function pipeline(userId: string): Promise<string> {
  const rows = await select<{ stage: string }>(`deals?user_id=${eq(userId)}&${OPEN.replace(")", ",closed)")}&select=stage&limit=20000`);
  const counts: Record<string, number> = {};
  for (const r of rows) counts[r.stage] = (counts[r.stage] ?? 0) + 1;
  return pipelineLine(counts);
}

async function runAgents(userId: string): Promise<string> {
  if (!(await hasAccess(userId))) return "Your agents work for subscribed accounts. Subscribe at acqdesk.app to switch them on.";
  const [last] = await select<{ started_at: string; finished_at: string | null }>(`agent_runs?user_id=${eq(userId)}&select=started_at,finished_at&order=started_at.desc&limit=1`);
  const since = last ? Date.now() - Date.parse(last.started_at) : Infinity;
  if (since < 120_000 || (last && !last.finished_at && since < 180_000)) return "Your agents are already working. Their results land in the log as they come in.";
  await update("profiles", `id=${eq(userId)}`, { agents_ran_at: new Date().toISOString() });
  // the same account run the job queue starts (service role only); it can take a couple of minutes
  later(
    fetch(`${env("SUPABASE_URL")}/functions/v1/agents`, {
      method: "POST",
      headers: { Authorization: `Bearer ${env("SUPABASE_SERVICE_ROLE_KEY")}`, "Content-Type": "application/json" },
      body: JSON.stringify({ action: "user", id: userId }),
      signal: AbortSignal.timeout(140_000),
    }).catch(() => null),
  );
  return "On it. Scout, Analyst and the rest are running now. New leads and deals show up in a couple of minutes.";
}

async function dealLine(userId: string, q: string): Promise<string> {
  const f = await find(userId, q);
  if (!f.deal) return f.reply!;
  const d = (await oneDeal(userId, f.deal.id))!;
  const ok = await approvedAlready(userId, d.id);
  const tasks = await select<{ body: string }>(`deal_events?user_id=${eq(userId)}&deal_id=${eq(d.id)}&kind=eq.followup&done_at=is.null&select=body&order=due_at&limit=1`);
  return [
    `${d.address}: ${stageName(d.stage)}.`,
    d.arv_low != null ? `Fixed-up value ${money(d.arv_low)}, repairs ${money(d.rehab)}, max offer ${money(d.max_offer)}${ok ? ", approved" : ""}.` : "Analyst hasn't valued it yet.",
    tasks[0] ? `Next: ${tasks[0].body.replace(/\s*\(mails to [^)]*\)/gi, "")}.` : "",
  ]
    .filter(Boolean)
    .join(" ");
}

async function askApproval(userId: string, q: string, channel: Channel): Promise<{ reply: string; action?: Pending }> {
  const f = await find(userId, q);
  return f.deal ? askApprovalOf(userId, f.deal.id, channel) : { reply: f.reply! };
}

async function askApprovalOf(userId: string, dealId: string, channel: Channel): Promise<{ reply: string; action?: Pending }> {
  const d = await oneDeal(userId, dealId);
  if (!d) return { reply: "That deal is gone." };
  const check = approvalCheck({ stage: d.stage, maxOffer: d.max_offer, comps: comps(d), alreadyApproved: await approvedAlready(userId, d.id) });
  if (!check.ok) return { reply: `${d.address}: ${check.why}.` };
  const how = channel === "app" ? "Tap YES" : "Say or text YES";
  return {
    reply: `Approve the max offer of ${money(d.max_offer)} on ${d.address}? ${how} within 10 minutes. This only sets your ceiling: no offer goes to anyone until you make it.`,
    action: { type: "approve", deal_id: d.id, amount: d.max_offer!, address: d.address },
  };
}

/** YES: run the newest approval still waiting, after checking the deal again. */
async function confirm(userId: string, channel: Channel): Promise<string> {
  const [p] = await select<Row>(`agent_commands?user_id=${eq(userId)}&status=eq.awaiting_yes&select=id,status,action,expires_at&order=created_at.desc&limit=1`);
  if (!p || !p.action) return "There's nothing waiting for a yes.";
  if (!p.expires_at || Date.parse(p.expires_at) < Date.now()) {
    await update("agent_commands", `id=${eq(p.id)}`, { status: "expired" });
    return "That approval timed out. Ask again if you still want it.";
  }
  const a = p.action;
  const d = await oneDeal(userId, a.deal_id);
  if (a.type === "pass") {
    if (!d || !PASSABLE.includes(d.stage)) {
      await update("agent_commands", `id=${eq(p.id)}`, { status: "cancelled" });
      return `Not moved: ${d ? `${a.address} is at ${stageName(d.stage)} now` : "that deal is gone"}.`;
    }
    // the same change and log line the deal screen makes, so the desk's memory learns from it the same way
    await update("deals", `id=${eq(d.id)}&user_id=${eq(userId)}`, { stage: "dead", next_step: null, updated_at: new Date().toISOString() });
    await insert("deal_events", { user_id: userId, deal_id: d.id, kind: "stage", agent: "closer", body: "Moved to Dead" }, { returning: false });
    if (a.reason) await insert("deal_events", { user_id: userId, deal_id: d.id, kind: "note", agent: "logger", body: `Passed: ${a.reason}` }, { returning: false });
    await update("agent_commands", `id=${eq(p.id)}`, { status: "done" });
    return `Done. ${d.address} is off your pipeline. You can move it back from the deal screen.`;
  }
  const check = d ? approvalCheck({ stage: d.stage, maxOffer: d.max_offer, comps: comps(d), alreadyApproved: await approvedAlready(userId, d.id) }) : { ok: false as const, why: "That deal is gone" };
  if (!d || !check.ok || d.max_offer !== a.amount) {
    await update("agent_commands", `id=${eq(p.id)}`, { status: "cancelled" });
    return `Not approved: ${!d ? "that deal is gone" : !check.ok ? check.why : "its max offer changed since you asked"}. Ask again to see the new number.`;
  }
  // the same event the deal screen writes when the user taps APPROVE, so the MAO gate opens the same way
  const how = channel === "app" ? "from the Talk panel" : channel === "voice" ? "by voice from your phone" : "by text from your phone";
  await insert("deal_events", { user_id: userId, deal_id: d.id, kind: "offer", agent: "offer", body: `Max offer approved: ${money(a.amount)} (YES ${how})` }, { returning: false });
  await update("agent_commands", `id=${eq(p.id)}`, { status: "done" });
  return `Approved. ${d.address} has a max offer of ${money(a.amount)}. Make the offer by phone when you're ready, never above that.`;
}

async function cancel(userId: string): Promise<string> {
  const [p] = await select<Row>(`agent_commands?user_id=${eq(userId)}&status=eq.awaiting_yes&select=id,status,action,expires_at&order=created_at.desc&limit=1`);
  if (!p) return "Nothing to cancel.";
  await update("agent_commands", `id=${eq(p.id)}`, { status: "cancelled" });
  return "Cancelled. Nothing was changed.";
}

async function addNote(userId: string, q: string, text: string, channel: Channel): Promise<string> {
  const f = await find(userId, q);
  if (!f.deal) return f.reply!;
  await insert("deal_events", { user_id: userId, deal_id: f.deal.id, kind: "note", agent: "logger", body: `${text.slice(0, 1000)} (${channel === "app" ? "from the Talk panel" : channel === "voice" ? "by voice" : "by text"})` }, { returning: false });
  return `Noted on ${f.deal.address}.`;
}

const PASSABLE = ["lead", "analyzing", "offer_sent"];
const said = (channel: Channel) => (channel === "app" ? "from the Talk panel" : channel === "voice" ? "by voice" : "by text");

/**
 * Carry out what Hestia set in motion, after her answer passed every check (packages/rellm `act`). Reminders, notes and
 * a run of the agents happen now; an approval or a pass waits for the user's YES. Each line says only what happened.
 */
async function carryOut(userId: string, actions: DeskAction[], channel: Channel): Promise<{ lines: string[]; action?: Pending }> {
  const lines: string[] = [];
  let action: Pending | undefined;
  for (const a of actions) {
    try {
      if (a.kind === "run_agents") lines.push(await runAgents(userId));
      else if (a.kind === "approve") {
        const r = await askApprovalOf(userId, a.dealId, channel);
        lines.push(r.reply);
        action = r.action ?? action;
      } else {
        const d = await oneDeal(userId, a.dealId); // the desk's own deal, checked again before anything is written
        if (!d) lines.push(`${a.address} is gone, so nothing was saved on it.`);
        else if (a.kind === "note") {
          await insert("deal_events", { user_id: userId, deal_id: d.id, kind: "note", agent: "logger", body: `${a.text} (${said(channel)})` }, { returning: false });
          lines.push(`Noted on ${d.address}.`);
        } else if (a.kind === "reminder") {
          await insert("deal_events", { user_id: userId, deal_id: d.id, kind: "followup", agent: "envoy", body: a.text, due_at: a.due }, { returning: false });
          const when = new Date(a.due).toLocaleDateString("en-US", { timeZone: "America/Detroit", weekday: "short", month: "short", day: "numeric" });
          lines.push(`Reminder set for ${when} on ${d.address}.`);
        } else if (PASSABLE.includes(d.stage)) {
          action = { type: "pass", deal_id: d.id, address: d.address, reason: a.reason };
          lines.push(`Pass on ${d.address} and move it to Dead? ${channel === "app" ? "Tap YES" : "Say or text YES"} within 10 minutes.`);
        }
      }
    } catch (e) {
      console.error("hestia action", a.kind, e instanceof Error ? e.message : String(e));
      lines.push(`${a.kind === "run_agents" ? "The agents didn't start" : `That didn't save on ${a.address}`}. Try again in a minute.`);
    }
  }
  return { lines, action };
}

/**
 * An order the rules didn't read goes to Hestia (Hestia Spec §6a). Her refusals always answer; her model answers and
 * acts only when it is on and under budget. Anything else, or any failure before she acts, returns null.
 */
async function askHestiaFor(userId: string, text: string, channel: Channel): Promise<{ reply: string; action?: Pending } | null> {
  if (!worthAskingHestia(text)) return null;
  let a: Awaited<ReturnType<typeof askHestia>>;
  try {
    const since = new Date(Date.now() - HESTIA_MEMORY.ms).toISOString();
    const recent = await select<{ body: string; reply: string | null }>(
      `agent_commands?user_id=${eq(userId)}&channel=${eq(channel)}&created_at=gt.${since}&select=body,reply&order=created_at.desc&limit=${HESTIA_MEMORY.turns * 2}`,
    ).catch(() => []);
    a = await askHestia(userId, { task: "question", text, history: conversation(recent) });
  } catch (e) {
    console.error("hestia for command", e instanceof Error ? e.message : String(e));
    return null;
  }
  if (!hestiaReply(a, channel)) return null;
  const did = a.path === "model" ? await carryOut(userId, a.actions ?? [], channel) : { lines: [] };
  const reply = hestiaReply(a, channel, did.lines);
  return reply ? { reply, action: "action" in did ? did.action : undefined } : null;
}

/** Run one order and save it, with the reply, in agent_commands. Never throws: a failure becomes a plain reply. */
export async function runCommand(userId: string, channel: Channel, text: string, providerId: string | null = null): Promise<CommandResult> {
  const body = (text ?? "").trim().slice(0, 500);
  const intent = parseCommand(body);
  let reply = "";
  let action: Pending | undefined;
  try {
    const first = hestiaFirst(body, intent) ? await askHestiaFor(userId, body, channel) : null;
    if (first) ({ reply, action } = first);
    else switch (intent.kind) {
      case "help":
        reply = `I can read you your deals, run your agents, look up a deal, approve a max offer after your yes, and add notes. ${COMMAND_HELP}`;
        break;
      case "today":
        reply = await today(userId);
        break;
      case "pipeline":
        reply = await pipeline(userId);
        break;
      case "run":
        reply = await runAgents(userId);
        break;
      case "deal":
        reply = await dealLine(userId, intent.q);
        break;
      case "approve": {
        const r = await askApproval(userId, intent.q, channel);
        reply = r.reply;
        action = r.action;
        break;
      }
      case "note":
        reply = await addNote(userId, intent.q, intent.text, channel);
        break;
      case "yes":
        reply = await confirm(userId, channel);
        break;
      case "no":
        reply = await cancel(userId);
        break;
      case "bye":
        reply = "Talk soon. Your agents keep working.";
        break;
      default: {
        const h = await askHestiaFor(userId, body, channel);
        reply = h?.reply ?? `I didn't catch that. ${COMMAND_HELP}`;
        action = h?.action;
      }
    }
  } catch (e) {
    console.error("command failed", intent.kind, e instanceof Error ? e.message : String(e));
    reply = "Something went wrong on my side. Try again in a minute.";
    action = undefined;
  }
  if (body) {
    // a new approval replaces any older one still waiting
    if (action) await update("agent_commands", `user_id=${eq(userId)}&status=eq.awaiting_yes`, { status: "cancelled" }).catch(() => null);
    await insert(
      "agent_commands",
      {
        user_id: userId,
        channel,
        body,
        reply,
        status: action ? "awaiting_yes" : "answered",
        action: action ?? null,
        expires_at: action ? new Date(Date.now() + YES_WINDOW_MS).toISOString() : null,
        provider_id: providerId,
      },
      { returning: false },
    ).catch((e) => console.error("command not saved", e instanceof Error ? e.message : String(e)));
  }
  return { reply, awaitingYes: !!action, bye: intent.kind === "bye" };
}
