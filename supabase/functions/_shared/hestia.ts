// Hestia, the brain behind AcqDesk (project doc "Hestia Spec"), as one call the server functions share:
// the `brain` function (the app) and Talk to your agents (`_shared/commands.ts`: the Talk panel, calls and texts to
// the user's own AcqDesk number). Read-only: it never sends, signs or spends.
// The model runs only for open questions, and only when app_config.brain_model_enabled = 'true', brain_model names a
// model, brain_model_price has its price, brain_model_budget_usd is above $0 and the ANTHROPIC_API_KEY secret is set.
// Every model call first reserves its worst-case cost under the monthly budget (brain_reserve, migration 0050) and is
// settled at its real token cost afterwards. Past the budget or the desk's daily allowance, answers come from rules.
import { ask, anthropicAdapter, costUsd, inputTokensAll, parsePrice, worstCaseUsd, type AccountBrain, type BrainAnswer, type BrainRequest, type Desk, type DeskDeal, type Memory, type ModelPrice, type Outcome } from "../../../packages/rellm/src";
import { boxFromProfile, dealUpside, type BuyBoxProfile } from "../../../packages/engine/src/agents";
import { samePhone } from "../../../packages/engine/src/commands";
import { focusNumbers, unseenRead } from "../../../packages/engine/src/unseen";
import { needsBuyer } from "../../../packages/engine/src/focus";
import { deskFocusHints } from "./focus";
import { callGate, phoneDigits } from "../../../packages/engine/src/ownerResearch";
import { currentApproval } from "../../../packages/engine/src/rehabCondition";
import { nextStepText } from "../../../packages/engine/src/nextStep";
import { fetchDetroitSales } from "../../../packages/engine/src/sources/detroit";
import { coverageFor } from "../../../packages/engine/src/coverage";
import { countyFetch } from "./countyCache";
import { liveMarkets, marketSalesNear, marketSource, valueOptionsFor } from "./markets";
import { env, eq, NO_BUYERS, rpc, seesBuyers, select } from "./db";

const PROFILE_COLS = "id,strategy,mode,buyer_percent_of_arv,min_fee,price_min,price_max,max_budget,sqft_min,sqft_max,year_built_min,rehab_light,rehab_medium,rehab_heavy,sender_name,full_name";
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
  arv_low: number | null; arv_high: number | null; rehab: number | null; rehab_level: string | null; max_offer: number | null; offer_price: number | null;
  next_step: string | null; updated_at: string; priced_at: string | null;
};
const DEAL_COLS = "id,user_id,address,zip,stage,sqft,year_built,arv_low,arv_high,rehab,rehab_level,max_offer,offer_price,next_step,updated_at,priced_at";
type DeskProfile = Partial<BuyBoxProfile> & { sender_name?: string | null; full_name?: string | null };
const PAGE = 1000; // the database returns at most this many rows a read
const MAX_DEALS = 20000;

/** This desk's own deals, and the people on them, read only when Hestia opens them. Messages are not read. */
export function deskReader(deskId: string, profile: DeskProfile | undefined): Desk {
  const mode = (profile?.mode ?? "investor") as "investor" | "wholesaler" | "homebuyer";
  let loaded: Promise<DeskDeal[]> | null = null;
  const load = async () => {
    const rows: DealRow[] = [];
    while (rows.length < MAX_DEALS) {
      const page = await select<DealRow>(`deals?user_id=${eq(deskId)}&select=${DEAL_COLS}&order=id&limit=${PAGE}&offset=${rows.length}`);
      rows.push(...page);
      if (page.length < PAGE) break;
    }
    const hints = await deskFocusHints(deskId).catch(() => null);
    return rows.map((d): DeskDeal => {
      const upside = dealUpside({ arvLow: d.arv_low, rehab: d.rehab, price: d.offer_price ?? d.max_offer, pct: Number(profile?.buyer_percent_of_arv) || null }, mode)?.amount ?? null;
      return {
      id: d.id, accountId: d.user_id, address: d.address, zip: d.zip, stage: d.stage, sqft: d.sqft, yearBuilt: d.year_built,
      arvLow: d.arv_low, arvHigh: d.arv_high, rehab: d.rehab, maxOffer: d.max_offer, offerPrice: d.offer_price,
      upside,
      ifMedium: unseenRead({ arvLow: d.arv_low, rehab: d.rehab, level: d.rehab_level }, profile ?? {})?.medium ?? null,
      focus: { ...focusNumbers({ stage: d.stage, arvLow: d.arv_low, rehab: d.rehab, level: d.rehab_level, maxOffer: d.max_offer, upside }, profile ?? {}), due: !!hints?.due.has(d.id), resting: !!hints?.resting.has(d.id), clock: needsBuyer(d.stage, profile?.mode) },
      nextStep: nextStepText(d.next_step), updatedAt: d.updated_at, pricedAt: d.priced_at,
      };
    });
  };
  return {
    mode,
    callerName: profile?.sender_name || profile?.full_name || null,
    deals: () => (loaded ??= load()),
    detail: async (dealId) => {
      const mine = `user_id=${eq(deskId)}&deal_id=${eq(dealId)}`;
      const [deal, events, tasks, parties, threads] = await Promise.all([
        select<{ address: string; photo_paths: string[] | null; answer: { valuation?: { renovatedComps?: unknown[] } } | null }>(`deals?user_id=${eq(deskId)}&id=${eq(dealId)}&select=address,photo_paths,answer`),
        // calls, texts and emails hold other people's words, so they stay out
        select<{ kind: string; body: string | null; created_at: string }>(`deal_events?${mine}&kind=in.(stage,offer,price,note,doc)&select=kind,body,created_at&order=created_at.desc&limit=200`),
        select<{ body: string; due_at: string | null }>(`deal_events?${mine}&kind=eq.followup&done_at=is.null&select=body,due_at&order=due_at&limit=5`),
        select<{ role: string; name: string | null; phone: string | null; email: string | null }>(`deal_parties?${mine}&select=role,name,phone,email&order=created_at&limit=12`),
        select<Thread>(`sms_threads?${mine}&select=phone,opted_out,text_ok_at,do_not_call_at&limit=50`),
      ]);
      const address = (deal[0]?.address ?? "").replace(/[%_*\\]/g, "");
      const lead = address
        ? (await select<{ owner: string | null; owner_mailing: string | null; signals: string[] | null }>(`leads?user_id=${eq(deskId)}&address=ilike.${encodeURIComponent(address)}&select=owner,owner_mailing,signals&limit=1`))[0]
        : undefined;
      const answer = deal[0]?.answer;
      const approval = currentApproval(events);
      // a Do Not Call check on any of the desk's deals counts on all of them; if it can't be read, no number is given out
      const digits = [...new Set(parties.map((p) => phoneDigits(p.phone)).filter((d): d is string => !!d))];
      const elsewhere = digits.length
        ? await select<{ body: string | null; created_at: string }>(
            `deal_events?user_id=${eq(deskId)}&kind=eq.note&and=(${encodeURIComponent(`or(body.like.Owner number found*,body.like.Do Not Call checked*),or(${digits.map((d) => `body.like.*${d}*`).join(",")})`)})&select=body,created_at&order=created_at.desc&limit=200`,
          ).catch(() => null)
        : [];
      const notes = [...events.map((e) => ({ body: e.body, created_at: e.created_at })), ...(elsewhere ?? [])];
      return {
        owner: lead ? { name: lead.owner, mailing: lead.owner_mailing, signals: lead.signals ?? [] } : null,
        people: parties.map((p) => {
          const thread = p.phone ? threads.find((t) => samePhone(t.phone, p.phone)) : undefined;
          const gate = p.phone ? (elsewhere ? callGate(p.phone, notes) : { ok: false, why: "The Do Not Call check couldn't be read" }) : { ok: false, why: "No number saved" };
          return {
            role: p.role, name: p.name, phone: p.phone, email: p.email,
            canCall: gate.ok && !thread?.do_not_call_at, callNote: thread?.do_not_call_at ? "Asked not to be called" : gate.why,
            doNotContact: !!thread?.opted_out && !!thread?.do_not_call_at, textOk: !!thread?.text_ok_at && !thread.opted_out,
          };
        }),
        approvedMax: Number((approval?.body ?? "").match(/^Max offer approved: \$([\d,]+)/)?.[1]?.replace(/,/g, "")) || null,
        seen: !!deal[0]?.photo_paths?.length || events.some((e) => e.body?.startsWith("Checked in person")),
        comps: answer ? (answer.valuation?.renovatedComps?.length ?? 0) : null,
        tasks: tasks.map((t) => ({ text: t.body ?? "", due: t.due_at })),
        history: events.slice(0, 8).map((e) => ({ date: e.created_at, text: e.body ?? "" })),
      };
    },
    buyers: async (zip) => {
      const z = zip.replace(/\D/g, "").slice(0, 5);
      const [own, open] = await Promise.all([
        select<{ name: string | null; phone: string | null; email: string | null; zips: string[] | null; max_price: number | null; opted_in: boolean | null; do_not_contact: boolean | null }>(
          `buyer_contacts?user_id=${eq(deskId)}&strategy=eq.buyer&select=name,phone,email,zips,max_price,opted_in,do_not_contact&order=created_at.desc&limit=500`,
        ),
        // the deed buyer list comes with Pro and Ultra: when the plan can't be checked, it stays closed
        seesBuyers(deskId).catch(() => null),
      ]);
      const market = open
        ? await select<{ name: string; zips: string[]; price_low: number; price_high: number; median_price: number; buys_12m: number; last_buy_at: string | null; scanned_at: string | null }>(
            `market_buyers?active=is.true&zips=cs.{${z}}&select=name,zips,price_low,price_high,median_price,buys_12m,last_buy_at,scanned_at&order=buys_12m.desc&limit=200`,
          )
        : [];
      return {
        own: own.map((b) => ({
          role: "buyer", name: b.name, phone: b.phone, email: b.email, zips: b.zips ?? [], maxPrice: b.max_price,
          canCall: !b.do_not_contact, callNote: b.do_not_contact ? "Marked do not contact" : "", doNotContact: !!b.do_not_contact, textOk: !!b.opted_in,
        })),
        market: market.map((m) => ({
          name: m.name, zips: m.zips, priceLow: m.price_low, priceHigh: m.price_high, medianPrice: m.median_price, buys12m: m.buys_12m, lastBuy: m.last_buy_at, asOf: m.scanned_at,
        })),
        marketNote: open ? null : open === false ? NO_BUYERS : "The cash buyer list can't be opened right now.",
      };
    },
  };
}

type Thread = { phone: string; opted_out: boolean | null; text_ok_at: string | null; do_not_call_at: string | null };

export type HestiaAnswer = Omit<BrainAnswer, "modelUsage"> & { countyAsOf: string | null };

/** Ask Hestia for one desk. Only this desk's brain is loaded; the model is used only for open questions with room under the budget. */
export async function askHestia(deskId: string, request: BrainRequest): Promise<HestiaAnswer> {
  const [[profile], brain, cfg] = await Promise.all([
    select<DeskProfile>(`profiles?id=${eq(deskId)}&select=${PROFILE_COLS}`),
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
