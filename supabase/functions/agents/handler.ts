// Source for the `agents` Edge Function. Bundled into index.js by `npm run build:functions`.
// The agent runtime, fed by the job queue `agent_jobs` (migration 0073). The database queues an account when something its
// agents act on changes or comes due, and a ZIP when houses there wait for a value; its clock calls {"action":"tick"} only
// when a job is ready. A tick claims the ready jobs and runs each in its own request. With nothing changed, nothing runs.
// A signed-in user can also call {"action":"run"} to run their own agents now.
// Agents find, price, match, draft and remind. They never send, sign or spend: every text waits for the user.
import { answer, type BuyBox, type DealAnswer, type NetworkBuyer } from "../../../packages/engine/src";
import { boxFromProfile, DEFAULT_REPAIR_LEVEL, dealTasks, OWNERS_TASK_KEY, ownersTaskBody, pickForPipeline, pipelineRoom, morningBrief, networkTasks, offerFromShared, sharedFromAnswer, type AgentName, type AgentTask, type SharedValue } from "../../../packages/engine/src/agents";
import { learn, lessonFromRow, lessonLine, lessonPlan, lessonToRow, reviewRun, runOutcome, RUN_STEPS, type Lesson, type LessonRow, type RunStep, type StepPlan, type StepResult } from "../../../packages/engine/src/lessons";
import { autoMarketFor, HOUSE_NOTES, isDetroit, NOT_HERE, noValueWhy } from "../../../packages/engine/src/autoValues";
import { maxOffer } from "../../../packages/engine/src/offer";
import { REACH_OWNER_STEP } from "../../../packages/engine/src/nextStep";
import { APPROVAL_EVENTS, REPRICE_STAGES, repairsNow, repriceSaved, savedOffer } from "../../../packages/engine/src/repriceSaved";
import { scoutDetroit } from "../../../packages/engine/src/sources/detroitLeads";
import { passedStep, sameStep } from "../../../packages/engine/src/tasks";
import { deskIdFrom, viewerRefusal } from "../_shared/auth";
import { countyFetch, type Kept } from "../_shared/countyCache";
import { detroitParcel, detroitParcelById, detroitSales } from "../_shared/detroitCopy";
import { timed, workSpent } from "../_shared/workBudget";
import { scoutZip } from "../_shared/marketLeads";
import { fromCron } from "../_shared/cron";
import { valueHouses, type HouseValue } from "../_shared/autoValues";
import { countOf, env, eq, hasAccess, insert, NO_ACCESS, remove, rpc, select, update } from "../_shared/db";
import { makeDraft } from "../_shared/drafts";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });

const HOUR = 3_600_000;
const TICK_BUDGET_MS = 110_000; // stay well inside the function's time limit
const JOBS_PER_TICK = 50;
const LEASE_SECONDS = 200; // longer than a run can take: a job still leased after this lost its worker
const SCAN_EVERY_MS = 20 * 3_600_000; // Scout: each ZIP once a day
const LEADS_PER_RUN = 60; // up to this many leads valued per run (houses already valued by any account cost no county calls)...
const PRICE_AT_ONCE = 3; // ...3 at a time, so big accounts work through their backlog in a day or two
const DEALS_PER_RUN = 8; // was 2 while each house meant dozens of city requests; `workSpent` still stops a run early

interface Profile {
  id: string;
  markets: string[] | null;
  strategy: "wholesale" | "flip" | "rental" | null;
  buyer_percent_of_arv: number | null;
  min_fee: number | null;
  price_min: number | null;
  price_max: number | null;
  mode: string | null;
  max_budget: number | null;
  sqft_min: number | null;
  sqft_max: number | null;
  year_built_min: number | null;
  rehab_light: number | null;
  rehab_medium: number | null;
  rehab_heavy: number | null;
  scout_ran_at: string | null;
  brief_on: string | null;
}
interface Contact { id: string; name: string; phone: string | null; email: string | null; zips: string[] | null; max_price: number | null; do_not_contact: boolean; opted_in: boolean }
interface Deal {
  id: string; address: string; zip: string | null; stage: string; created_at: string; contract_path: string | null; max_offer: number | null; offer_price: number | null;
  contract_price: number | null; assignment_price: number | null; buyer_price: number | null; assigned_buyer: string | null; sqft: number | null; year_built: number | null;
  lat: number | null; lng: number | null; arv_low: number | null; arv_high: number | null; rehab: number | null; rehab_level: "light" | "medium" | "heavy" | null; repair_bid: number | null;
  share_id: string | null; priced_at: string | null;
  /** Whether the deal has its county sales saved (`answer`), without downloading them (about 14 kB each). */
  has_comps: number | null;
}

const ACTIVE = "(lead,analyzing,offer_sent,under_contract,marketing,assigned,at_title)";
const WORKED = "(analyzing,offer_sent,under_contract,marketing,assigned,at_title)";
const money = (n: number) => "$" + Math.round(n).toLocaleString("en-US");

// one buy box for the agents, the search and the Buy box screen (packages/engine)
const boxFor = (p: Profile, level: "light" | "medium" | "heavy" = DEFAULT_REPAIR_LEVEL): BuyBox => boxFromProfile(p, level);

const toNetwork = (cs: Contact[]): NetworkBuyer[] => cs.map((c) => ({ id: c.id, name: c.name, phone: c.phone, email: c.email, zips: c.zips ?? [], maxPrice: c.max_price, doNotContact: c.do_not_contact }));

/** One line in the account's activity feed (what lights up the agent network). */
async function log(userId: string, agent: AgentName, kind: string, body: string, ref: { deal_id?: string | null; lead_id?: string | null } = {}) {
  await insert("deal_events", { user_id: userId, agent, kind, body, deal_id: ref.deal_id ?? null, lead_id: ref.lead_id ?? null }, { returning: false });
}

/** Add reminders to "Due today", never twice: skips keys that are open, or were done in the last 7 days. */
async function addTasks(userId: string, tasks: (AgentTask & { deal_id?: string | null; lead_id?: string | null })[]) {
  if (!tasks.length) return 0;
  const since = new Date(Date.now() - 7 * 24 * HOUR).toISOString();
  const existing = await select<{ task_key: string }>(`deal_events?user_id=${eq(userId)}&task_key=not.is.null&or=(done_at.is.null,done_at.gt.${since})&select=task_key`);
  const have = new Set(existing.map((e) => e.task_key));
  let added = 0;
  for (const t of tasks) {
    if (have.has(t.key) || have.has(sameStep(t.key) ?? "")) continue; // Closer's checklist may already carry the same step
    const due = new Date();
    due.setUTCDate(due.getUTCDate() + t.dueInDays);
    try {
      await insert("deal_events", { user_id: userId, agent: t.agent, kind: "followup", body: t.body, task_key: t.key, due_at: due.toISOString(), deal_id: t.deal_id ?? null, lead_id: t.lead_id ?? null }, { returning: false });
      have.add(t.key);
      added++;
    } catch {
      // another run added it first (unique open-task index)
    }
  }
  return added;
}

/** Keep one open owner-outreach task with the current count of Lead-stage deals; close the old per-lead ones. */
async function rollOwnersTask(userId: string): Promise<void> {
  const leads = await countOf(`deals?user_id=${eq(userId)}&stage=eq.lead&select=id`);
  const body = ownersTaskBody(leads);
  const open = await select<{ id: string; body: string }>(`deal_events?user_id=${eq(userId)}&kind=eq.followup&task_key=eq.${OWNERS_TASK_KEY}&done_at=is.null&select=id,body&limit=1`);
  const now = new Date().toISOString();
  if (!body) {
    if (open[0]) await update("deal_events", `id=${eq(open[0].id)}`, { done_at: now });
  } else if (open[0]) {
    if (open[0].body !== body) await update("deal_events", `id=${eq(open[0].id)}`, { body });
  } else {
    await insert("deal_events", { user_id: userId, agent: "offer", kind: "followup", body, task_key: OWNERS_TASK_KEY, due_at: now }, { returning: false });
  }
  // the per-lead tasks this replaces (they named mailing addresses)
  await update("deal_events", `user_id=${eq(userId)}&kind=eq.followup&done_at=is.null&task_key=like.lead-offer:*`, { done_at: now });
}


/** A row of the shared `parcel_values` table (one per house, for every account). */
interface ParcelValue {
  parcel_id: string; address: string; zip: string; sqft: number | null; year_built: number | null; lat: number | null; lng: number | null;
  low_arv: number | null; high_arv: number | null; comps: number | null; buyers_nearby: number | null; top_buyer: string | null; note: string | null; priced_at: string;
}
const SHARED_FRESH_MS = 7 * 24 * HOUR;
/** Notes that are about the house, not the account, so every account can reuse them. */
const SHAREABLE_NOTES: readonly string[] = ["Not found in Detroit parcel records", ...Object.values(HOUSE_NOTES)];
const pgList = (ids: string[]) => `(${ids.map((i) => `"${i.replace(/["\\]/g, "")}"`).join(",")})`;

/** Shared values still fresh for these parcels, by parcel id. */
async function sharedValues(parcelIds: string[]): Promise<Map<string, ParcelValue>> {
  const ids = [...new Set(parcelIds.filter(Boolean))];
  if (!ids.length) return new Map();
  const since = new Date(Date.now() - SHARED_FRESH_MS).toISOString();
  const rows = await select<ParcelValue>(`parcel_values?parcel_id=in.${encodeURIComponent(pgList(ids))}&priced_at=gt.${since}&select=*`).catch(() => [] as ParcelValue[]);
  return new Map(rows.map((r) => [r.parcel_id, r]));
}

/** Save what this run learned about a house, for every account. Best effort: a failure here never stops the run. */
async function shareValue(parcelId: string | null, r: { a: DealAnswer } | { note: string }, fallback: { address: string; zip?: string | null }) {
  if (!parcelId) return;
  const now = new Date().toISOString();
  let row: Partial<ParcelValue>;
  if ("note" in r) {
    if (!SHAREABLE_NOTES.includes(r.note)) return;
    row = { parcel_id: parcelId, address: fallback.address, zip: fallback.zip ?? "", note: r.note, priced_at: now };
  } else {
    const v = sharedFromAnswer(r.a);
    row = {
      parcel_id: parcelId, address: v.address, zip: v.zip, sqft: v.sqft, year_built: v.yearBuilt ?? null, lat: r.a.subject.lat ?? null, lng: r.a.subject.lng ?? null,
      low_arv: v.lowArv, high_arv: v.highArv, comps: v.comps, buyers_nearby: v.buyersNearby, top_buyer: v.topBuyer, note: null, priced_at: now,
    };
  }
  await insert("parcel_values", row, { upsert: "parcel_id", returning: false }).catch(() => null);
}

/**
 * The shared valuing worker (jobs of kind `value_zip`): values the best houses any account is waiting on in one ZIP, once
 * each, and saves them for everyone. The value doesn't depend on a buy box, so a default box is used here; each account
 * applies its own on its next run (offerFromShared). Detroit reads our copy of the city's records house by house; every other graded
 * place reads the sales already loaded (`valueHouses`).
 */
const VALUES_PER_RUN = 80;
const VALUE_AT_ONCE = 4;
async function valueZip(zip: string, deadline: number) {
  const todo = (await rpc<{ parcel_id: string; address: string; zip: string; waiting: number }[]>("zip_to_value", { p_zip: zip, n: VALUES_PER_RUN })) ?? [];
  const box = boxFromProfile({});
  const out = { picked: todo.length, valued: 0, noted: 0, failed: 0 };
  const save = async (t: (typeof todo)[number], r: HouseValue) => {
    await shareValue(t.parcel_id, r, { address: t.address, zip: t.zip });
    if ("note" in r) out.noted++;
    else out.valued++;
  };
  const missed = async (t: (typeof todo)[number], e: unknown) => {
    out.failed++;
    await insert("parcel_value_tries", { parcel_id: t.parcel_id, tried_at: new Date().toISOString(), error: String(e).slice(0, 200) }, { upsert: "parcel_id", returning: false }).catch(() => null);
  };
  if (!todo.length) return out;
  if (!isDetroit(zip)) {
    const m = autoMarketFor(zip);
    // no graded market here: each account's own run writes the reason on its leads
    if (!m) return out;
    const got = await valueHouses(m, todo, box, [], deadline);
    for (const t of todo) {
      const r = got.get(t.parcel_id);
      if (r) await save(t, r);
    }
    return out;
  }
  const county = countyFetch(12000, new Map());
  let misses = 0;
  const queue = [...todo];
  await Promise.all(
    Array.from({ length: VALUE_AT_ONCE }, async () => {
      while (queue.length && !workSpent() && deadline - Date.now() > 20_000 && misses < 6) {
        const t = queue.shift()!;
        try {
          await save(t, await priceAddress(t.address, box, [], county, t.parcel_id, t.zip));
          misses = 0;
        } catch (e) {
          misses++;
          await missed(t, e);
        }
      }
    }),
  );
  return out;
}

const toShared = (r: ParcelValue): SharedValue | null =>
  r.low_arv != null && r.high_arv != null && r.sqft ? { address: r.address, zip: r.zip, sqft: r.sqft, yearBuilt: r.year_built, lowArv: r.low_arv, highArv: r.high_arv, comps: r.comps ?? 0, buyersNearby: r.buyers_nearby ?? 0, topBuyer: r.top_buyer } : null;

/** New leads only: rows that already exist are left alone. */
async function insertNewLeads(rows: unknown[]): Promise<{ market: string }[]> {
  const key = env("SUPABASE_SERVICE_ROLE_KEY");
  const out: { market: string }[] = [];
  for (let i = 0; i < rows.length; i += 500) {
    const r = await fetch(`${env("SUPABASE_URL")}/rest/v1/leads?on_conflict=user_id,parcel_id&select=market`, {
      method: "POST",
      headers: { apikey: key, Authorization: `Bearer ${key}`, "Content-Type": "application/json", Prefer: "resolution=ignore-duplicates,return=representation" },
      body: JSON.stringify(rows.slice(i, i + 500)),
      signal: AbortSignal.timeout(15000),
    });
    if (!r.ok) throw new Error(`leads insert ${r.status} ${await r.text()}`);
    out.push(...((await r.json()) as { market: string }[]));
  }
  return out;
}

/** Saved leads get today's owner and mailing address. Before migration 0084, or on trouble, they keep what they had. */
async function refreshOwners(userId: string, rows: { parcel_id: string; owner: string | null; owner_mailing: string | null }[]): Promise<void> {
  for (let i = 0; i < rows.length; i += 1000)
    await rpc("refresh_lead_owners", { p_user: userId, p_rows: rows.slice(i, i + 1000).map((r) => ({ parcel_id: r.parcel_id, owner: r.owner, owner_mailing: r.owner_mailing })) }).catch((e) => console.error("owners", e instanceof Error ? e.message : e));
}

/**
 * Price one address with the user's buy box: Detroit from our copy of the city's records (the same numbers a search uses), any other graded place from its loaded sales
 * (which needs the parcel id). A note, not a value, when the records can't price it.
 */
async function priceAddress(address: string, box: BuyBox, network: NetworkBuyer[], county: ReturnType<typeof countyFetch>, parcelId?: string | null, zip?: string | null): Promise<HouseValue> {
  if (zip && !isDetroit(zip)) {
    const m = autoMarketFor(zip);
    if (!m) return { note: noValueWhy(zip) };
    if (!parcelId) return { note: "No county parcel number on file for this house" };
    return (await valueHouses(m, [{ parcel_id: parcelId, address, zip }], box, network)).get(parcelId) ?? { note: "This house's size isn't loaded yet" }; // not shareable: it is tried again
  }
  const parcel = (parcelId ? await detroitParcelById(parcelId, county) : null) ?? (await detroitParcel(address, county));
  if (!parcel) return { note: "Not found in Detroit parcel records" };
  if (!parcel.sqft) return { note: "The county has no size on file" };
  const { sales } = await detroitSales(parcel.zip, new Date(), county, parcel.location);
  try {
    const a = timed(() => answer(
      { address: parcel.address, zip: parcel.zip, sqft: parcel.sqft, yearBuilt: parcel.yearBuilt ?? undefined, lat: parcel.location?.lat ?? null, lng: parcel.location?.lng ?? null },
      sales,
      box,
      new Date(),
      network,
    ));
    return { a };
  } catch (e) {
    if (/No renovated county sales/.test(String(e))) return { note: "Not enough renovated sales in this ZIP to price it" };
    throw e;
  }
}

type Summary = Record<string, number | string>;

/** What a run carries from step to step: its report, this account's lesson file, and what each step did. */
interface Run { s: Summary; plan: Record<RunStep, StepPlan>; results: StepResult[] }

/**
 * One step of a run, and the only way a step may run (engine `lessons.ts`; test "every step keeps the lesson file").
 * It reads the lesson file first: a step the lessons hold back is skipped and says why. A slow or failed call stops
 * only that step: the run still finishes the others, and what happened is kept for the lesson file.
 */
async function phase(run: Run, name: RunStep, fn: () => Promise<void>) {
  const { s } = run;
  if (run.plan[name].skip) {
    s[`${name}Held`] = String(run.plan[name].why ?? "held by a lesson").slice(0, 200);
    run.results.push({ step: name, ran: false, held: true });
    return;
  }
  try {
    await fn();
    // Analyst also reports county trouble on single leads as `pricerError` without failing the step
    const soft = name === "analyst" && s.pricerError != null ? String(s.pricerError) : null;
    run.results.push({ step: name, ran: true, error: soft });
  } catch (e) {
    s[`${name}Error`] = String(e instanceof Error ? e.message : e).slice(0, 200);
    console.error("agents step failed", name, s[`${name}Error`]);
    run.results.push({ step: name, ran: true, error: String(s[`${name}Error`]) });
  }
}

/** This account's lesson file. Best effort: no table or no answer reads as an empty file, and the run goes on. */
async function loadLessons(userId: string): Promise<Lesson[]> {
  const rows = await select<LessonRow>(`agent_lessons?user_id=${eq(userId)}&select=user_id,step,kind,seen,streak,first_seen,last_seen`).catch(() => [] as LessonRow[]);
  return rows.map(lessonFromRow).filter((l): l is Lesson => l != null);
}

/**
 * The end of every run: the reviewer pass over the run's report, the outcome label, and the lesson file written
 * back. Best effort: a failure here never fails the run. Nothing kept holds a message, an address or a name.
 */
async function closeRun(userId: string, run: Run, before: Lesson[], gateAllowed = true): Promise<void> {
  const { s } = run;
  try {
    for (const step of RUN_STEPS) if (!run.results.some((r) => r.step === step)) run.results.push({ step, ran: false });
    const problems = reviewRun(s, run.results);
    if (problems.length) {
      s.review = problems.join("; ").slice(0, 300);
      console.error("agents run failed review", userId, s.review);
    }
    const after = learn(before, run.results, new Date());
    const outcome = runOutcome(run.results, after.all, gateAllowed);
    s.outcome = problems.length && outcome === "done" ? "partial" : outcome; // a run that fails review is never "done"
    const live = after.all.filter((l) => l.streak > 0);
    if (live.length) s.lessons = live.map(lessonLine).join(" | ").slice(0, 600);
    if (after.save.length) await insert("agent_lessons", after.save.map((l) => lessonToRow(userId, l)), { upsert: "user_id,step,kind", returning: false });
    for (const l of after.drop) await remove("agent_lessons", `user_id=${eq(userId)}&step=${eq(l.step)}&kind=${eq(l.kind)}`);
  } catch (e) {
    console.error("agents lesson file not saved", userId, String(e instanceof Error ? e.message : e).slice(0, 200));
  }
}

type PlanGate = { allow?: boolean; zip_scans?: number | null; mao?: boolean; brief?: boolean; checklists?: boolean; scout?: boolean };

async function planGate(userId: string, action: string, used = 0): Promise<PlanGate> {
  try {
    return await rpc<PlanGate>("plan_gate", { p_user: userId, p_action: action, p_used: used });
  } catch {
    return { allow: true, mao: true, brief: true, checklists: true, scout: true, zip_scans: null };
  }
}

async function runUser(p: Profile, deadline: number): Promise<Summary> {
  const s: Summary = {};
  // the lesson file is read before any step works (engine lessons.ts)
  const lessons = await loadLessons(p.id);
  const run: Run = { s, plan: lessonPlan(lessons, new Date()), results: [] };
  const gate = await planGate(p.id, "agents");
  if (gate.allow === false) {
    await closeRun(p.id, run, lessons, false);
    return s;
  }
  const markets = (p.markets ?? []).filter((z) => /^\d{5}$/.test(z)).slice(0, gate.zip_scans == null ? 10 : gate.zip_scans);
  const contacts = await select<Contact>(`buyer_contacts?user_id=${eq(p.id)}&select=id,name,phone,email,zips,max_price,do_not_contact,opted_in`);
  const network = toNetwork(contacts);
  const left = () => deadline - Date.now();
  const kept: Kept = new Map(); // each ZIP's county answers, read once per run

  // SCOUT: scan each of the user's ZIPs once a day. Every ZIP is saved as it finishes, so a scan cut short carries on.
  const scans = new Map((await select<{ zip: string; scanned_at: string }>(`scout_scans?user_id=${eq(p.id)}&select=zip,scanned_at`)).map((x) => [x.zip, Date.parse(x.scanned_at)]));
  const dueZips = markets.filter((z) => Date.now() - (scans.get(z) ?? 0) > SCAN_EVERY_MS).sort((a, b) => (scans.get(a) ?? 0) - (scans.get(b) ?? 0));
  if (gate.scout !== false && dueZips.length && left() > 40_000) {
    await phase(run, "scout", async () => {
      const done: string[] = [];
      let found = 0, land = 0;
      try {
        // One ZIP at a time: the county answers are cached per query, so accounts that share a ZIP share the scan.
        for (const zip of dueZips) {
          if (left() < 40_000 || workSpent()) break;
          const scanned = await scoutZip(zip, countyFetch(20000));
          const fresh = await insertNewLeads(scanned.map((l) => ({ ...l, user_id: p.id })));
          await refreshOwners(p.id, scanned);
          await insert("scout_scans", { user_id: p.id, zip, scanned_at: new Date().toISOString() }, { upsert: "user_id,zip", returning: false });
          done.push(zip);
          found += fresh.length;
          land += fresh.filter((l) => l.market === "on").length;
        }
      } finally {
        s.scout = found;
        s.scanned = done.length;
        if (done.length) {
          await log(
            p.id,
            "scout",
            "scan",
            found
              ? `Scanned ${done.join(", ")} and found ${found} new lead${found === 1 ? "" : "s"}${land ? ` (${found - land} off-market, ${land} land bank)` : ""}`
              : `Scanned ${done.join(", ")}: no new leads since the last scan`,
          );
          if (done.length === dueZips.length) await update("profiles", `id=${eq(p.id)}`, { scout_ran_at: new Date().toISOString() });
        }
      }
    });
  }

  // ANALYST + OFFER + MATCHMAKER on the best unpriced leads.
  await phase(run, "analyst", async () => {
    let priced = 0, fits = 0, added = 0, misses = 0, noted = 0;
    // a place added since these leads were set aside: value them now
    const opened = markets.filter((z) => autoMarketFor(z));
    if (opened.length) await update("leads", `user_id=${eq(p.id)}&zip=in.(${opened.join(",")})&priced_at=not.is.null&price_note=like.${encodeURIComponent(`${NOT_HERE}*`)}`, { priced_at: null, price_note: null });
    // Leads the county didn't answer for last time (price_note set) go to the back of the line.
    const leads = await select<{ id: string; address: string; zip: string | null; parcel_id: string | null; owner_mailing: string | null }>(
      `leads?user_id=${eq(p.id)}&priced_at=is.null&status=in.(new,saved)&select=id,address,zip,parcel_id,owner_mailing&order=price_note.nullsfirst,score.desc,found_at.desc&limit=${run.plan.analyst.gentle ? Math.ceil(LEADS_PER_RUN / 2) : LEADS_PER_RUN}`,
    );
    const box = boxFor(p);
    const shared = await sharedValues(leads.map((l) => l.parcel_id ?? ""));
    let reused = 0;
    // leads with a shared value need no county calls, so they go first
    const queue = [...leads].sort((x, y) => Number(shared.has(y.parcel_id ?? "")) - Number(shared.has(x.parcel_id ?? "")));
    // keep time for the deal checks, tasks and drafts after this; stop early if the county stops answering
    const priceLead = async (l: (typeof leads)[number]) => {
      try {
        // ANALYST: reuse the shared value when any account priced this house in the last 7 days; otherwise ask the county once and share it
        const hit = l.parcel_id ? shared.get(l.parcel_id) : undefined;
        let v: SharedValue;
        let a: DealAnswer | null = null;
        let lat: number | null, lng: number | null;
        if (hit) {
          reused++;
          if (hit.note || !toShared(hit)) {
            await update("leads", `id=${eq(l.id)}`, { priced_at: new Date().toISOString(), price_note: hit.note ?? HOUSE_NOTES.noSales });
            noted++;
            return;
          }
          v = toShared(hit)!;
          lat = hit.lat;
          lng = hit.lng;
        } else {
          // outside Detroit a house is valued with the rest of its ZIP (job `value_zip`, queued when this run ends)
          if (l.zip && !isDetroit(l.zip) && autoMarketFor(l.zip) && l.parcel_id) return;
          const r = await priceAddress(l.address, box, network, countyFetch(12000, kept), l.parcel_id, l.zip);
          misses = 0;
          await shareValue(l.parcel_id, r, { address: l.address });
          if ("note" in r) {
            await update("leads", `id=${eq(l.id)}`, { priced_at: new Date().toISOString(), price_note: r.note });
            noted++;
            return;
          }
          a = r.a;
          v = sharedFromAnswer(a);
          lat = a.subject.lat ?? null;
          lng = a.subject.lng ?? null;
        }
        // OFFER: this account's own repairs, max offer and fit (identical to a full valuation; engine test "shared values")
        const o = offerFromShared(v, box);
        await update("leads", `id=${eq(l.id)}`, {
          arv_low: v.lowArv,
          arv_high: v.highArv,
          rehab: o.rehab,
          max_offer: o.maxOffer,
          sqft: v.sqft,
          comps: v.comps,
          buyers_nearby: v.buyersNearby,
          top_buyer: v.topBuyer,
          fits_box: o.fits,
          priced_at: new Date().toISOString(),
          price_note: o.why,
        });
        priced++;
        await log(p.id, "pricer", "price", o.line, { lead_id: l.id });
        if (o.fits && gate.mao !== false) {
          fits++;
          await log(p.id, "offer", "offer", o.maxOffer > 0 ? `${l.address} fits your buy box: offer up to ${money(o.maxOffer)}` : `${l.address}: ${o.why.charAt(0).toLowerCase()}${o.why.slice(1)}`, { lead_id: l.id });
          if (v.buyersNearby && v.topBuyer) {
            await log(p.id, "matchmaker", "match", `${v.buyersNearby} cash buyer${v.buyersNearby === 1 ? "" : "s"} bought near ${l.address}, led by ${v.topBuyer}`, { lead_id: l.id });
          }
          // OFFER: fitting leads join the pipeline below, best upside first
        }
      } catch (e) {
        s.pricerError = String(e).slice(0, 200);
        misses++;
        await update("leads", `id=${eq(l.id)}`, { price_note: "The county didn't answer; Analyst will try again" }).catch(() => null); // county trouble: skip this one, try the next; it comes back next run
      }
    };
    await Promise.all(
      // a lesson that keeps coming back makes Analyst ask the county for one house at a time
      Array.from({ length: run.plan.analyst.gentle ? 1 : PRICE_AT_ONCE }, async () => {
        while (queue.length && !workSpent() && left() > 35_000 && misses < 4) await priceLead(queue.shift()!);
      }),
    );
    // OFFER: fitting leads join the pipeline, best projected upside first, all of them (Elijah, Dec 28:
    // Deals is the big list), a batch a run; homebuyers a few a day (`pipelineRoom`). Covers new fits and buy box changes.
    if (left() > 30_000 && gate.mao !== false) {
      const fitting = await select<{ id: string; address: string; zip: string | null; lat: number | null; lng: number | null; parcel_id: string | null; sqft: number | null; arv_low: number | null; arv_high: number | null; rehab: number | null; max_offer: number | null; score: number | null }>(
        `leads?user_id=${eq(p.id)}&fits_box=is.true&status=in.(new,saved)&priced_at=not.is.null&max_offer=gte.0&select=id,parcel_id,address,zip,lat,lng,sqft,arv_low,arv_high,rehab,max_offer,score&order=score.desc&limit=200`,
      );
      const addedToday = fitting.length && p.mode === "homebuyer"
        ? (await select<{ id: string }>(`deal_events?user_id=${eq(p.id)}&agent=eq.offer&kind=eq.stage&created_at=gt.${new Date(Date.now() - 24 * HOUR).toISOString()}&select=id`)).length
        : 0;
      const joining = pickForPipeline(fitting.map((l) => ({ ...l, see_first: (l.max_offer ?? 0) <= 0 })), pipelineRoom(p.mode, addedToday));
      // the year built comes along: without it, repairs set after a walkthrough lose the 15% for a pre-1950 house
      const known = await sharedValues(joining.map((l) => l.parcel_id ?? ""));
      for (const l of joining) {
        if (left() < 25_000) break;
        try {
          const existing = await select<{ id: string }>(`deals?user_id=${eq(p.id)}&address=ilike.${encodeURIComponent(l.address.replace(/[%_*,()]/g, ""))}${l.zip ? `&or=(zip.eq.${encodeURIComponent(l.zip)},zip.is.null)` : ""}&select=id&order=created_at.desc&limit=1`);
          let dealId = existing[0]?.id ?? null;
          if (!dealId) {
            const [d] = await insert<{ id: string }>("deals", {
              user_id: p.id, address: l.address, zip: l.zip, lat: l.lat, lng: l.lng, sqft: l.sqft, year_built: known.get(l.parcel_id ?? "")?.year_built ?? null,
              arv_low: l.arv_low, arv_high: l.arv_high, rehab: l.rehab, rehab_level: DEFAULT_REPAIR_LEVEL, max_offer: l.max_offer,
              buyer_price: (l.max_offer ?? 0) + (box.mode === "homebuyer" ? 0 : box.minFee), stage: "lead",
              next_step: REACH_OWNER_STEP,
            });
            dealId = d?.id ?? null;
            if (dealId) {
              added++;
              await log(p.id, "offer", "stage", `Added ${l.address} to your pipeline: fixed-up ${money(l.arv_low ?? 0)}–${money(l.arv_high ?? l.arv_low ?? 0)}, ${l.see_first ? "see it first: nothing left if it needs a full gut" : `offer up to ${money(l.max_offer ?? 0)}`}`, { deal_id: dealId, lead_id: l.id });
            }
          }
          await update("leads", `id=${eq(l.id)}`, { status: "deal" });
        } catch (e) {
          s.pricerError = `add to deals: ${String(e).slice(0, 180)}`; // one lead that won't save doesn't hold up the rest
        }
      }
    }
    // one rolling "reach the owners" task per account instead of one per lead (Command request 20261201-rolling-owner-task)
    if (left() > 15_000) await rollOwnersTask(p.id);
    s.priced = priced;
    s.noted = noted;
    s.reused = reused;
    s.fits = fits;
    s.added = added;
  });

  // ANALYST on active deals: re-check against new county sales once a week.
  await phase(run, "deals", async () => {
    const weekAgo = new Date(Date.now() - 7 * 24 * HOUR).toISOString();
    // Deals the user is working come first, all of them: every fitting lead is a deal now, so the 50 newest are all leads
    // and an offer or a contract got no reminders (AI test user, Dec 30, 2026).
    const COLS = "id,address,zip,stage,created_at,contract_path,max_offer,offer_price,contract_price,assignment_price,buyer_price,assigned_buyer,sqft,year_built,lat,lng,arv_low,arv_high,rehab,rehab_level,share_id,priced_at,has_comps:answer->valuation->lowArv";
    const [worked, fresh] = await Promise.all([
      select<Deal>(`deals?user_id=${eq(p.id)}&stage=in.${WORKED}&select=${COLS}&order=updated_at.desc&limit=200`),
      select<Deal>(`deals?user_id=${eq(p.id)}&stage=eq.lead&select=${COLS}&order=created_at.desc&limit=50`),
    ]);
    const deals = [...worked, ...fresh];
    let repriced = 0, checked = 0;
    // deals added from a shared value have numbers but no comps yet: they go first, so their county sales show up within minutes
    // Deals due a re-check, at any age (the list above holds only the 50 newest). Same rule as account_next_due (migration 0073):
    // never priced, priced over a week ago, or still without its county sales a day after the last try.
    const dayAgo = new Date(Date.now() - 24 * HOUR).toISOString();
    const due = await select<Deal>(
      `deals?user_id=${eq(p.id)}&stage=in.${ACTIVE}&or=(priced_at.is.null,priced_at.lt.${weekAgo},and(answer.is.null,priced_at.lt.${dayAgo}))&select=id,address,zip,stage,sqft,year_built,rehab,max_offer,rehab_level,repair_bid,arv_low,arv_high,priced_at,has_comps:answer->valuation->lowArv&order=priced_at.asc.nullsfirst&limit=${DEALS_PER_RUN}`,
    );
    for (const d of due.slice(0, DEALS_PER_RUN)) {
      if (left() < 15_000 || workSpent()) break;
      try {
        // outside Detroit the house is found by its parcel number, kept on the lead the deal came from
        const away = d.zip != null && !isDetroit(d.zip);
        const from = away ? (await select<{ parcel_id: string }>(`leads?user_id=${eq(p.id)}&address=${eq(d.address)}&zip=${eq(d.zip!)}&select=parcel_id&limit=1`))[0] : undefined;
        const r = await priceAddress(d.address, boxFor(p, d.rehab_level ?? DEFAULT_REPAIR_LEVEL), network, countyFetch(12000, kept), from?.parcel_id, away ? d.zip : null);
        const now = new Date().toISOString();
        checked++;
        if ("note" in r) {
          await update("deals", `id=${eq(d.id)}`, { priced_at: now });
          continue;
        }
        const a = r.a;
        // a contractor's bid is this house's own number: a new value moves the max offer, never the repairs
        const o = d.repair_bid != null ? maxOffer(a.valuation.lowArv, d.repair_bid, boxFor(p, d.rehab_level ?? DEFAULT_REPAIR_LEVEL)) : a.offer;
        const moved = d.arv_low != null && Math.abs(a.valuation.lowArv - d.arv_low) / d.arv_low >= 0.03;
        if (d.arv_low == null || moved) {
          await update("deals", `id=${eq(d.id)}`, { arv_low: a.valuation.lowArv, arv_high: a.valuation.highArv, rehab: o.rehab, max_offer: o.maxOffer, answer: a, priced_at: now, ...(d.year_built == null && a.subject.yearBuilt ? { year_built: a.subject.yearBuilt } : {}) });
          await log(
            p.id,
            "pricer",
            "price",
            d.arv_low == null
              ? `Priced ${d.address} from county sales: fixed-up ${money(a.valuation.lowArv)}–${money(a.valuation.highArv)}, max offer ${money(o.maxOffer)}`
              : `New county sales moved ${d.address}: fixed-up value now ${money(a.valuation.lowArv)}–${money(a.valuation.highArv)} (was ${money(d.arv_low)}–${money(d.arv_high ?? d.arv_low)}), max offer ${money(o.maxOffer)}`,
            { deal_id: d.id },
          );
          repriced++;
        } else {
          // same value: keep the numbers, and attach the county sales behind them if the deal has none yet
          await update("deals", `id=${eq(d.id)}`, { priced_at: now, ...(d.has_comps != null ? {} : { answer: a }), ...(d.year_built == null && a.subject.yearBuilt ? { year_built: a.subject.yearBuilt } : {}) });
          // but the max offer must still be the desk's formula on those numbers (unless the user approved it)
          if ((REPRICE_STAGES as readonly string[]).includes(d.stage) && (repairsNow({ ...d, year_built: d.year_built ?? a.subject.yearBuilt ?? null }, p) !== d.rehab || savedOffer(d, p)?.maxOffer !== d.max_offer)) {
            const evs = await select<{ deal_id: string; kind: string; body: string; created_at: string }>(`deal_events?deal_id=${eq(d.id)}&${encodeURI(APPROVAL_EVENTS)}`);
            const [fix] = repriceSaved([{ ...d, year_built: d.year_built ?? a.subject.yearBuilt ?? null }], evs, p);
            if (fix) {
              await update("deals", `id=${eq(d.id)}`, { max_offer: fix.max_offer, buyer_price: fix.buyer_price, ...(fix.rehab != null ? { rehab: fix.rehab } : {}) });
              await log(p.id, "pricer", "note", `Max offer on ${d.address} brought in line with your buy box: ${money(fix.max_offer)} (was ${money(d.max_offer ?? 0)})`, { deal_id: d.id });
              repriced++;
            }
          }
        }
      } catch (e) {
        s.repriceError = String(e).slice(0, 200);
      }
    }
    s.repriced = repriced;
    s.checked = checked;

    // CLOSER: tasks on deals that are now dead or closed are no longer due.
    const finished = await select<{ id: string }>(`deals?user_id=${eq(p.id)}&stage=in.(closed,dead)&select=id&order=updated_at.desc&limit=150`); // the newest: a list of every dead deal outgrows the address line
    if (finished.length) await update("deal_events", `user_id=${eq(p.id)}&kind=eq.followup&done_at=is.null&deal_id=in.(${finished.map((d) => d.id).join(",")})`, { done_at: new Date().toISOString() });

    // CLOSER: so are steps a deal has already moved past (the offer is signed, the buyer is found).
    const signed = deals.filter((d) => ["under_contract", "marketing", "assigned", "at_title"].includes(d.stage));
    if (signed.length) {
      const open = await select<{ id: string; deal_id: string; task_key: string | null; body: string }>(`deal_events?user_id=${eq(p.id)}&kind=eq.followup&done_at=is.null&deal_id=in.(${signed.map((d) => d.id).join(",")})&select=id,deal_id,task_key,body`);
      const passed = open.filter((t) => passedStep(signed.find((d) => d.id === t.deal_id)!.stage, t)).map((t) => t.id);
      if (passed.length) await update("deal_events", `id=in.(${passed.join(",")})`, { done_at: new Date().toISOString() });
    }

    // Facts the deal checks need.
    const ids = deals.map((d) => d.id);
    const inList = `(${ids.join(",")})`;
    const [stageEvents, parties, campaigns] = ids.length
      ? await Promise.all([
          select<{ deal_id: string; created_at: string }>(`deal_events?deal_id=in.${inList}&kind=eq.stage&select=deal_id,created_at&order=created_at.desc`),
          select<{ deal_id: string; role: string }>(`deal_parties?deal_id=in.${inList}&select=deal_id,role`),
          select<{ deal_id: string }>(`sms_campaigns?user_id=${eq(p.id)}&deal_id=in.${inList}&status=neq.draft&select=deal_id`),
        ])
      : [[], [], []];

    // Buyer-as-user flow (Agent Re-point Spec, Nov 29): no text blasts to buyers and no Marketing stage.
    // Matchmaker is market evidence only (shown on the deal); Closer gives checklists (engine dealTasks / closingChecklist).

    // CLOSER, ENVOY, MATCHMAKER and AUDITOR reminders for every active deal, plus checks on the buyer list.
    const tasks: (AgentTask & { deal_id?: string })[] = [];
    if (gate.checklists !== false) {
      for (const d of deals) {
        const stageAt = stageEvents.find((e) => e.deal_id === d.id)?.created_at ?? d.created_at;
        for (const t of dealTasks({
          id: d.id,
          address: d.address,
          stage: d.stage,
          stageAt,
          contractPath: d.contract_path,
          maxOffer: d.max_offer,
          offerPrice: d.offer_price,
          contractPrice: d.contract_price,
          assignmentPrice: d.assignment_price,
          assignedBuyer: d.assigned_buyer,
          partyRoles: parties.filter((x) => x.deal_id === d.id).map((x) => x.role),
          hasCampaign: campaigns.some((x) => x.deal_id === d.id),
          mode: p.mode === "wholesaler" || p.mode === "homebuyer" ? p.mode : "investor",
        }))
          tasks.push({ ...t, deal_id: d.id });
      }
      tasks.push(...networkTasks(contacts));
      s.tasks = await addTasks(p.id, tasks);
    } else s.tasks = 0;
  });

  // ENVOY: every unanswered text gets a draft reply waiting.
  await phase(run, "envoy", async () => {
    let drafts = 0;
    const threads = await select<{ id: string; user_id: string; name: string | null; deal_id: string | null; last_at: string; opted_out: boolean }>(
      `sms_threads?user_id=${eq(p.id)}&opted_out=eq.false&unread=gt.0&select=id,user_id,name,deal_id,last_at,opted_out&order=last_at.desc&limit=5`,
    );
    for (const t of threads) {
      if (left() < 10_000) break;
      const last = await select<{ direction: string; status: string }>(`sms_messages?thread_id=${eq(t.id)}&status=neq.cancelled&select=direction,status&order=created_at.desc&limit=1`);
      if (last[0]?.direction === "in") {
        await makeDraft(t).catch(() => null);
        await log(p.id, "envoy", "draft", `Drafted a reply to ${t.name ?? "a contact"}. It's waiting for your OK in Messages.`, { deal_id: t.deal_id });
        drafts++;
      }
    }
    s.drafts = drafts;
  });

  // LOGGER: the morning brief, once a day between 6am and noon in Detroit.
  await phase(run, "logger", async () => {
    const local = new Date(new Date().toLocaleString("en-US", { timeZone: "America/Detroit" }));
    const today = `${local.getFullYear()}-${String(local.getMonth() + 1).padStart(2, "0")}-${String(local.getDate()).padStart(2, "0")}`;
    if (gate.brief !== false && local.getHours() >= 6 && local.getHours() < 12 && p.brief_on !== today) {
      const since = new Date(Date.now() - 24 * HOUR).toISOString();
      const mine = `user_id=${eq(p.id)}`;
      const [valued, fitsToday, matched, newLeads] = await Promise.all([
        countOf(`leads?${mine}&priced_at=gt.${since}&max_offer=not.is.null&select=id`),
        countOf(`leads?${mine}&fits_box=is.true&priced_at=gt.${since}&select=id`),
        countOf(`deal_events?${mine}&agent=eq.matchmaker&kind=neq.followup&created_at=gt.${since}&select=id`),
        countOf(`leads?${mine}&found_at=gt.${since}&select=id`),
      ]);
      const counts: Partial<Record<AgentName, number>> = { pricer: valued, matchmaker: matched };
      const end = new Date();
      end.setUTCHours(23, 59, 59, 999);
      const due = await countOf(`deal_events?${mine}&kind=eq.followup&done_at=is.null&due_at=lte.${end.toISOString()}&select=id`);
      const waiting = await countOf(`sms_messages?${mine}&status=eq.draft&select=id`);
      await log(p.id, "logger", "brief", morningBrief(counts, newLeads, fitsToday, due, waiting));
      await update("profiles", `id=${eq(p.id)}`, { brief_on: today });
      s.brief = 1;
    }
  });

  // reviewer pass, outcome label, and the lesson file written back
  await closeRun(p.id, run, lessons);
  return s;
}

const PROFILE_COLS = "id,markets,strategy,mode,buyer_percent_of_arv,min_fee,price_min,price_max,max_budget,sqft_min,sqft_max,year_built_min,rehab_light,rehab_medium,rehab_heavy,scout_ran_at,brief_on";

const COUNTS = ["scout", "scanned", "priced", "noted", "added", "repriced", "checked", "tasks", "drafts", "brief"];
/** What the queue needs to know about a run: did it get anything done, and did a step fail. */
export const jobReport = (s: Summary) => ({
  trouble: Object.keys(s).some((k) => k.endsWith("Error")),
  progress: COUNTS.some((k) => Number(s[k] ?? 0) > 0),
});

/** End a job: the database works out when this account or ZIP is due next. Tried twice; if both fail its lease runs out and it comes back. */
async function finishJob(id: number, ok: boolean, more: { trouble?: boolean; progress?: boolean; result?: unknown; error?: string } = {}) {
  const args = { p_id: id, p_ok: ok, p_trouble: more.trouble ?? false, p_progress: more.progress ?? true, p_result: more.result ?? null, p_error: more.error ?? null };
  await rpc("finish_agent_job", args).catch(() => rpc("finish_agent_job", args)).catch((e) => console.error("job not finished", id, String(e).slice(0, 200)));
}

/** One account run as a job. */
async function runAccountJob(id: number, p: Profile, deadline: number) {
  await update("profiles", `id=${eq(p.id)}`, { agents_ran_at: new Date().toISOString() }).catch(() => null);
  const { out, summary, error } = await runOne(p, deadline);
  await finishJob(id, !error, { ...(summary ? jobReport(summary) : { progress: false }), result: out, error });
  return out;
}

/** One claimed job, start to finish. */
async function workJob(id: number, deadline: number) {
  const [j] = await select<{ id: number; kind: string; key: string }>(`agent_jobs?id=eq.${id}&state=eq.working&select=id,kind,key`);
  if (!j) return { skipped: "not working" };
  if (workSpent()) {
    // this worker has nothing left to give: the job waits five minutes and gets a new one
    await finishJob(id, true, { trouble: true, progress: false, result: { skipped: "worker spent" } });
    return { skipped: "worker spent" };
  }
  try {
    if (j.kind === "value_zip") {
      const r = await valueZip(j.key, deadline);
      await finishJob(id, true, { trouble: r.failed > 0, progress: r.valued + r.noted > 0, result: r });
      return r;
    }
    const [p] = await select<Profile>(`profiles?id=${eq(j.key)}&select=${PROFILE_COLS}`);
    if (!p || !(await hasAccess(p.id))) {
      await update("profiles", `id=${eq(j.key)}`, { agents_ran_at: new Date().toISOString() }); // checked today; a plan change queues it again
      await finishJob(id, true, { progress: false, result: { skipped: "no access" } });
      return { skipped: "no access" };
    }
    return await runAccountJob(id, p, deadline);
  } catch (e) {
    const msg = String(e instanceof Error ? e.message : e);
    console.error("job failed", id, j.kind, msg.slice(0, 200));
    await finishJob(id, false, { progress: false, error: msg });
    return { error: "failed" };
  }
}

async function runOne(p: Profile, deadline: number): Promise<{ out: Record<string, unknown>; summary?: Summary; error?: string }> {
  const [run] = await insert<{ id: number }>("agent_runs", { user_id: p.id });
  try {
    const summary = await runUser(p, deadline);
    await update("agent_runs", `id=eq.${run.id}`, { finished_at: new Date().toISOString(), summary });
    // the caller gets the counts; what went wrong in a step stays in agent_runs and the function log
    const n = (k: string) => Number(summary[k] ?? 0) || 0;
    return { summary, out: { scout: n("scout"), priced: n("priced"), reused: n("reused"), fits: n("fits"), added: n("added"), repriced: n("repriced"), tasks: n("tasks"), drafts: n("drafts"), brief: n("brief") } };
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    console.error("agents run failed", p.id, msg);
    await update("agent_runs", `id=eq.${run.id}`, { finished_at: new Date().toISOString(), error: msg.slice(0, 500) }).catch(() => null);
    return { out: { error: "failed" }, error: msg };
  }
}

export async function handle(req: Request): Promise<Response> {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  let b: { action?: string; id?: string | number } = {};
  try {
    b = await req.json();
  } catch {
    return json({ error: "Send JSON." }, 400);
  }
  const deadline = Date.now() + TICK_BUDGET_MS;
  try {
    if (b.action === "tick") {
      // Only pg_cron (x-cron-key) or the service role may start a tick; the anon key in the cron command is public.
      if (!(await fromCron(req))) return json({ error: "Not allowed." }, 403);
      // Fan out: each job runs in its own request, so one busy account can't starve the rest.
      const jobs = (await rpc<{ id: number; kind: string }[]>("claim_agent_jobs", { p_n: JOBS_PER_TICK, p_lease_seconds: LEASE_SECONDS })) ?? [];
      const results = await Promise.allSettled(
        jobs.map(async (j) => {
          const r = await fetch(`${env("SUPABASE_URL")}/functions/v1/agents`, {
            method: "POST",
            headers: { Authorization: `Bearer ${env("SUPABASE_SERVICE_ROLE_KEY")}`, "Content-Type": "application/json" },
            body: JSON.stringify({ action: "job", id: j.id }),
            signal: AbortSignal.timeout(140_000),
          });
          return r.status;
        }),
      );
      return json({ ran: jobs.length, ok: results.filter((r) => r.status === "fulfilled" && r.value === 200).length });
    }
    if (b.action === "job" || b.action === "user") {
      // Only the server itself (holding the service role key) can start a job or an account this way.
      if ((req.headers.get("Authorization") ?? "") !== `Bearer ${env("SUPABASE_SERVICE_ROLE_KEY")}`) return json({ error: "Not allowed." }, 403);
      if (b.action === "job") return json(await workJob(Number(b.id), deadline));
      const [p] = await select<Profile>(`profiles?id=${eq(String(b.id ?? ""))}&select=${PROFILE_COLS}`);
      if (!p) return json({ error: "No such account." }, 404);
      if (!(await hasAccess(p.id))) return json({ skipped: "no access" });
      const job = await rpc<number | null>("start_account_job", { p_user: p.id, p_lease_seconds: LEASE_SECONDS });
      return json(job ? await runAccountJob(job, p, deadline) : { busy: true });
    }
    if (b.action === "run") {
      const who = await deskIdFrom(req);
      if (!who) return json({ error: "Sign in again to run your agents." }, 401);
      const viewOnly = viewerRefusal(who);
      if (viewOnly) return viewOnly;
      const userId = who.deskId; // a teammate runs the desk they joined
      const [p] = await select<Profile>(`profiles?id=${eq(userId)}&select=${PROFILE_COLS}`);
      if (!p) return json({ error: "Finish setting up your account first." }, 400);
      if (!(await hasAccess(p.id))) return json({ error: NO_ACCESS });
      // one run at a time, and at most one manual run every 2 minutes
      const [lastRun] = await select<{ started_at: string; finished_at: string | null }>(`agent_runs?user_id=${eq(p.id)}&select=started_at,finished_at&order=started_at.desc&limit=1`);
      const since = lastRun ? Date.now() - new Date(lastRun.started_at).getTime() : Infinity;
      if (since < 120_000 || (lastRun && !lastRun.finished_at && since < 180_000)) {
        return json({ busy: true, error: lastRun && !lastRun.finished_at ? "Your agents are working right now. Their results show up in the log as they land." : "Your agents just ran. Give them a couple of minutes." });
      }
      const job = await rpc<number | null>("start_account_job", { p_user: p.id, p_lease_seconds: LEASE_SECONDS });
      if (!job) return json({ busy: true, error: "Your agents are working right now. Their results show up in the log as they land." });
      return json(await runAccountJob(job, p, deadline));
    }
    return json({ error: "Unknown action." }, 400);
  } catch (e) {
    console.error("agents failed", e instanceof Error ? e.message : String(e));
    return json({ error: "Your agents hit a snag. They'll try again shortly." }, 500);
  }
}
