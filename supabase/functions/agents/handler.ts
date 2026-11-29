// Source for the `agents` Edge Function. Bundled into index.js by `npm run build:functions`.
// The agent runtime: pg_cron calls {"action":"tick"} every 10 minutes, and each tick works the accounts that
// have waited longest. A signed-in user can also call {"action":"run"} to run their own agents now.
// Agents find, price, match, draft and remind. They never send, sign or spend: every text waits for the user.
import { answer, matchNetwork, type BuyBox, type DealAnswer, type NetworkBuyer } from "../../../packages/engine/src";
import { boxFromProfile, buyerBlast, dealTasks, leadVerdict, morningBrief, networkTasks, offerFromShared, pricedLine, sharedFromAnswer, type AgentName, type AgentTask, type SharedValue } from "../../../packages/engine/src/agents";
import { fetchDetroitSales, findDetroitParcel, findDetroitParcelById } from "../../../packages/engine/src/sources/detroit";
import { scoutDetroit } from "../../../packages/engine/src/sources/detroitLeads";
import { userIdFrom } from "../_shared/auth";
import { countyFetch } from "../_shared/countyCache";
import { fromCron } from "../_shared/cron";
import { env, eq, hasAccess, insert, NO_ACCESS, rpc, select, update } from "../_shared/db";
import { makeDraft } from "../_shared/drafts";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });

const HOUR = 3_600_000;
const TICK_BUDGET_MS = 110_000; // stay well inside the function's time limit
const USERS_PER_TICK = 50;
const LEADS_PER_RUN = 60; // up to this many leads valued per run (houses already valued by any account cost no county calls)...
const PRICE_AT_ONCE = 3; // ...3 at a time, so big accounts work through their backlog in a day or two
const DEALS_PER_RUN = 2;
const site = () => env("SITE_URL") || "https://acqdesk.app";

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
  lat: number | null; lng: number | null; arv_low: number | null; arv_high: number | null; rehab: number | null; rehab_level: "light" | "medium" | "heavy" | null;
  share_id: string | null; priced_at: string | null;
  /** Whether the deal has its county sales saved (`answer`), without downloading them (about 14 kB each). */
  has_comps: number | null;
}

const ACTIVE = "(lead,analyzing,offer_sent,under_contract,marketing,assigned,at_title)";
const money = (n: number) => "$" + Math.round(n).toLocaleString("en-US");

// one buy box for the agents, the search and the Buy box screen (packages/engine)
const boxFor = (p: Profile, level: "light" | "medium" | "heavy" = "medium"): BuyBox => boxFromProfile(p, level);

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
    if (have.has(t.key)) continue;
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

/** A deal in the pipeline (stage "lead") for a lead that fits the buy box. When the address is already a deal, returns that one. */
interface PipelineDeal {
  address: string; zip: string; lat: number | null; lng: number | null; sqft: number; yearBuilt: number | null;
  lowArv: number; highArv: number; rehab: number; maxOffer: number;
  /** The full answer with comps, when this run priced it; null when the value came from the shared table (the deal page fetches comps on open). */
  answer: DealAnswer | null;
}
async function addToPipeline(userId: string, d: PipelineDeal, fee: number, address: string): Promise<{ id: string; created: boolean } | null> {
  const existing = await select<{ id: string }>(`deals?user_id=${eq(userId)}&address=ilike.${encodeURIComponent(address.replace(/[%_*,()]/g, ""))}&select=id&order=created_at.desc&limit=1`);
  if (existing.length) return { id: existing[0].id, created: false };
  const [row] = await insert<{ id: string }>("deals", {
    user_id: userId,
    address: d.address,
    zip: d.zip,
    lat: d.lat,
    lng: d.lng,
    sqft: d.sqft,
    year_built: d.yearBuilt,
    arv_low: d.lowArv,
    arv_high: d.highArv,
    rehab: d.rehab,
    rehab_level: "medium",
    max_offer: d.maxOffer,
    buyer_price: d.maxOffer + fee,
    answer: d.answer,
    priced_at: new Date().toISOString(),
    stage: "lead",
    next_step: `Reach the owner: offer up to ${money(d.maxOffer)}`,
  });
  return row?.id ? { id: row.id, created: true } : null;
}

/** A row of the shared `parcel_values` table (one per house, for every account). */
interface ParcelValue {
  parcel_id: string; address: string; zip: string; sqft: number | null; year_built: number | null; lat: number | null; lng: number | null;
  low_arv: number | null; high_arv: number | null; comps: number | null; buyers_nearby: number | null; top_buyer: string | null; note: string | null; priced_at: string;
}
const SHARED_FRESH_MS = 7 * 24 * HOUR;
/** Notes that are about the house, not the account, so every account can reuse them. */
const SHAREABLE_NOTE = /^(Not found in Detroit parcel records|The county has no size on file|Not enough renovated sales in this ZIP to price it)$/;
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
    if (!SHAREABLE_NOTE.test(r.note)) return;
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
 * The shared valuing worker (cron `value-parcels`, between ticks): values the best houses any account is waiting on,
 * once each, and saves them for everyone. The value doesn't depend on a buy box, so a default box is used here;
 * each account applies its own on its next run (offerFromShared).
 */
const VALUES_PER_RUN = 80;
const VALUE_AT_ONCE = 4;
async function valueParcels(deadline: number) {
  const todo = await rpc<{ parcel_id: string; address: string; zip: string | null; waiting: number }[]>("parcels_to_value", { n: VALUES_PER_RUN });
  const box = boxFromProfile({});
  const county = countyFetch(12000);
  let valued = 0, noted = 0, failed = 0, misses = 0;
  const queue = [...(todo ?? [])];
  await Promise.all(
    Array.from({ length: VALUE_AT_ONCE }, async () => {
      while (queue.length && deadline - Date.now() > 20_000 && misses < 6) {
        const t = queue.shift()!;
        try {
          const r = await priceAddress(t.address, box, [], county, t.parcel_id);
          misses = 0;
          await shareValue(t.parcel_id, r, { address: t.address, zip: t.zip });
          if ("note" in r) noted++;
          else valued++;
        } catch (e) {
          misses++;
          failed++;
          await insert("parcel_value_tries", { parcel_id: t.parcel_id, tried_at: new Date().toISOString(), error: String(e).slice(0, 200) }, { upsert: "parcel_id", returning: false }).catch(() => null);
        }
      }
    }),
  );
  return { picked: todo?.length ?? 0, valued, noted, failed, countyDown: county.countyDown() };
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

/** Price one address with the user's buy box. Null when the county can't price it. */
async function priceAddress(address: string, box: BuyBox, network: NetworkBuyer[], county: ReturnType<typeof countyFetch>, parcelId?: string | null): Promise<{ a: DealAnswer } | { note: string }> {
  const parcel = (parcelId ? await findDetroitParcelById(parcelId, county) : null) ?? (await findDetroitParcel(address, county));
  if (!parcel) return { note: "Not found in Detroit parcel records" };
  if (!parcel.sqft) return { note: "The county has no size on file" };
  const sales = await fetchDetroitSales(parcel.zip, new Date(), county, parcel.location ?? undefined);
  try {
    const a = answer(
      { address: parcel.address, zip: parcel.zip, sqft: parcel.sqft, yearBuilt: parcel.yearBuilt ?? undefined, lat: parcel.location?.lat ?? null, lng: parcel.location?.lng ?? null },
      sales,
      box,
      new Date(),
      network,
    );
    return { a };
  } catch (e) {
    if (/No renovated county sales/.test(String(e))) return { note: "Not enough renovated sales in this ZIP to price it" };
    throw e;
  }
}

type Summary = Record<string, number | string>;

/** One step of a run. A slow or failed call stops only that step: the run still finishes the others and records which step failed. */
async function phase(s: Summary, name: string, fn: () => Promise<void>) {
  try {
    await fn();
  } catch (e) {
    s[`${name}Error`] = String(e instanceof Error ? e.message : e).slice(0, 200);
    console.error("agents step failed", name, s[`${name}Error`]);
  }
}

async function runUser(p: Profile, deadline: number): Promise<Summary> {
  const s: Summary = {};
  const markets = (p.markets ?? []).filter((z) => /^\d{5}$/.test(z)).slice(0, 10);
  const contacts = await select<Contact>(`buyer_contacts?user_id=${eq(p.id)}&select=id,name,phone,email,zips,max_price,do_not_contact,opted_in`);
  const network = toNetwork(contacts);
  const left = () => deadline - Date.now();

  // SCOUT: scan the user's markets once a day.
  if (markets.length && (!p.scout_ran_at || Date.now() - new Date(p.scout_ran_at).getTime() > 20 * HOUR) && left() > 40_000) {
    try {
      // One ZIP at a time: the county answers are cached per query, so accounts that share a ZIP share the scan.
      const found: Awaited<ReturnType<typeof scoutDetroit>> = [];
      const seen = new Set<string>();
      let scanned = 0;
      for (const zip of markets) {
        if (left() < 40_000) break;
        for (const l of await scoutDetroit([zip], new Date(), countyFetch(20000))) {
          if (!seen.has(l.parcel_id)) {
            seen.add(l.parcel_id);
            found.push(l);
          }
        }
        scanned++;
      }
      const fresh = await insertNewLeads(found.map((l) => ({ ...l, user_id: p.id })));
      const land = fresh.filter((l) => l.market === "on").length;
      s.scout = fresh.length;
      await log(
        p.id,
        "scout",
        "scan",
        fresh.length
          ? `Scanned ${markets.join(", ")} and found ${fresh.length} new lead${fresh.length === 1 ? "" : "s"}${land ? ` (${fresh.length - land} off-market, ${land} land bank)` : ""}`
          : `Scanned ${markets.join(", ")}: no new leads since the last scan`,
      );
      // a scan cut short by time finishes on the next run
      if (scanned === markets.length) await update("profiles", `id=${eq(p.id)}`, { scout_ran_at: new Date().toISOString() });
    } catch (e) {
      s.scoutError = String(e).slice(0, 200);
    }
  }

  // ANALYST + OFFER + MATCHMAKER on the best unpriced leads.
  await phase(s, "analyst", async () => {
    let priced = 0, fits = 0, added = 0, misses = 0;
    // Leads the county didn't answer for last time (price_note set) go to the back of the line.
    const leads = await select<{ id: string; address: string; parcel_id: string | null; owner_mailing: string | null }>(
      `leads?user_id=${eq(p.id)}&priced_at=is.null&status=in.(new,saved)&select=id,address,parcel_id,owner_mailing&order=price_note.nullsfirst,score.desc,found_at.desc&limit=${LEADS_PER_RUN}`,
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
            await update("leads", `id=${eq(l.id)}`, { priced_at: new Date().toISOString(), price_note: hit.note ?? "Not enough renovated sales in this ZIP to price it" });
            return;
          }
          v = toShared(hit)!;
          lat = hit.lat;
          lng = hit.lng;
        } else {
          const r = await priceAddress(l.address, box, network, countyFetch(12000), l.parcel_id);
          misses = 0;
          await shareValue(l.parcel_id, r, { address: l.address });
          if ("note" in r) {
            await update("leads", `id=${eq(l.id)}`, { priced_at: new Date().toISOString(), price_note: r.note });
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
        if (o.fits) {
          fits++;
          await log(p.id, "offer", "offer", `${l.address} fits your buy box: offer up to ${money(o.maxOffer)}`, { lead_id: l.id });
          if (v.buyersNearby && v.topBuyer) {
            await log(p.id, "matchmaker", "match", `${v.buyersNearby} cash buyer${v.buyersNearby === 1 ? "" : "s"} bought near ${l.address}, led by ${v.topBuyer}`, { lead_id: l.id });
          }
          // OFFER puts the deal in the pipeline with its numbers (and comps, when this run fetched them), ready for the user to reach the owner.
          const deal = await addToPipeline(p.id, { address: v.address, zip: v.zip, lat, lng, sqft: v.sqft, yearBuilt: v.yearBuilt ?? null, lowArv: v.lowArv, highArv: v.highArv, rehab: o.rehab, maxOffer: o.maxOffer, answer: a }, o.fee, l.address);
          const dealId = deal?.id ?? null;
          if (deal) await update("leads", `id=${eq(l.id)}`, { status: "deal" });
          if (deal?.created) {
            added++;
            await log(p.id, "offer", "stage", `Added ${l.address} to your pipeline: fixed-up ${money(v.lowArv)}–${money(v.highArv)}, offer up to ${money(o.maxOffer)}`, { deal_id: dealId, lead_id: l.id });
          }
          await addTasks(p.id, [{ key: `lead-offer:${l.id}`, agent: "offer", body: `Reach the owner of ${l.address}${l.owner_mailing ? ` (mails to ${l.owner_mailing})` : ""}: your max offer is ${money(o.maxOffer)}`, dueInDays: 0, lead_id: l.id, deal_id: dealId }]);
        }
      } catch (e) {
        s.pricerError = String(e).slice(0, 200);
        misses++;
        await update("leads", `id=${eq(l.id)}`, { price_note: "The county didn't answer; Analyst will try again" }).catch(() => null); // county trouble: skip this one, try the next; it comes back next run
      }
    };
    await Promise.all(
      Array.from({ length: PRICE_AT_ONCE }, async () => {
        while (queue.length && left() > 35_000 && misses < 4) await priceLead(queue.shift()!);
      }),
    );
    // OFFER: leads that fit after a buy box change (re-checked from the Buy box screen) join the pipeline too
    if (left() > 30_000) {
      const fitting = await select<{ id: string; address: string; zip: string | null; lat: number | null; lng: number | null; sqft: number | null; arv_low: number | null; arv_high: number | null; rehab: number | null; max_offer: number | null; owner_mailing: string | null }>(
        `leads?user_id=${eq(p.id)}&fits_box=is.true&status=in.(new,saved)&priced_at=not.is.null&max_offer=gt.0&select=id,address,zip,lat,lng,sqft,arv_low,arv_high,rehab,max_offer,owner_mailing&order=score.desc&limit=20`,
      );
      for (const l of fitting) {
        if (left() < 25_000) break;
        const existing = await select<{ id: string }>(`deals?user_id=${eq(p.id)}&address=ilike.${encodeURIComponent(l.address.replace(/[%_*,()]/g, ""))}&select=id&order=created_at.desc&limit=1`);
        let dealId = existing[0]?.id ?? null;
        if (!dealId) {
          const [d] = await insert<{ id: string }>("deals", {
            user_id: p.id, address: l.address, zip: l.zip, lat: l.lat, lng: l.lng, sqft: l.sqft,
            arv_low: l.arv_low, arv_high: l.arv_high, rehab: l.rehab, rehab_level: "medium", max_offer: l.max_offer,
            buyer_price: (l.max_offer ?? 0) + (box.mode === "homebuyer" ? 0 : box.minFee), stage: "lead",
            next_step: `Reach the owner: offer up to ${money(l.max_offer ?? 0)}`,
          });
          dealId = d?.id ?? null;
          if (dealId) {
            added++;
            await log(p.id, "offer", "stage", `Added ${l.address} to your pipeline: it fits your new buy box, offer up to ${money(l.max_offer ?? 0)}`, { deal_id: dealId, lead_id: l.id });
          }
        }
        await update("leads", `id=${eq(l.id)}`, { status: "deal" });
        await addTasks(p.id, [{ key: `lead-offer:${l.id}`, agent: "offer", body: `Reach the owner of ${l.address}${l.owner_mailing ? ` (mails to ${l.owner_mailing})` : ""}: your max offer is ${money(l.max_offer ?? 0)}`, dueInDays: 0, lead_id: l.id, deal_id: dealId }]);
      }
    }
    s.priced = priced;
    s.reused = reused;
    s.fits = fits;
    s.added = added;
  });

  // ANALYST on active deals: re-check against new county sales once a week.
  await phase(s, "deals", async () => {
    const weekAgo = new Date(Date.now() - 7 * 24 * HOUR).toISOString();
    const deals = await select<Deal>(
      `deals?user_id=${eq(p.id)}&stage=in.${ACTIVE}&select=id,address,zip,stage,created_at,contract_path,max_offer,offer_price,contract_price,assignment_price,buyer_price,assigned_buyer,sqft,year_built,lat,lng,arv_low,arv_high,rehab,rehab_level,share_id,priced_at,has_comps:answer->valuation->lowArv&order=created_at.desc&limit=50`,
    );
    let repriced = 0;
    // deals added from a shared value have numbers but no comps yet: they go first, so their county sales show up within minutes
    // Deals due a re-check, at any age (the list above holds only the 50 newest). Same rule as agents_due (migration 0021):
    // never priced, priced over a week ago, or still without its county sales an hour after the last try.
    const hourAgo = new Date(Date.now() - HOUR).toISOString();
    const due = await select<Deal>(
      `deals?user_id=${eq(p.id)}&stage=in.${ACTIVE}&or=(priced_at.is.null,priced_at.lt.${weekAgo},and(answer.is.null,priced_at.lt.${hourAgo}))&select=id,address,zip,rehab_level,arv_low,arv_high,priced_at,has_comps:answer->valuation->lowArv&order=priced_at.asc.nullsfirst&limit=${DEALS_PER_RUN}`,
    );
    for (const d of due.slice(0, DEALS_PER_RUN)) {
      if (left() < 15_000) break;
      try {
        const r = await priceAddress(d.address, boxFor(p, d.rehab_level ?? "medium"), network, countyFetch(12000));
        const now = new Date().toISOString();
        if ("note" in r) {
          await update("deals", `id=${eq(d.id)}`, { priced_at: now });
          continue;
        }
        const a = r.a;
        const moved = d.arv_low != null && Math.abs(a.valuation.lowArv - d.arv_low) / d.arv_low >= 0.03;
        if (d.arv_low == null || moved) {
          await update("deals", `id=${eq(d.id)}`, { arv_low: a.valuation.lowArv, arv_high: a.valuation.highArv, rehab: a.offer.rehab, max_offer: a.offer.maxOffer, answer: a, priced_at: now });
          await log(
            p.id,
            "pricer",
            "price",
            d.arv_low == null
              ? `Priced ${d.address} from county sales: fixed-up ${money(a.valuation.lowArv)}–${money(a.valuation.highArv)}, max offer ${money(a.offer.maxOffer)}`
              : `New county sales moved ${d.address}: fixed-up value now ${money(a.valuation.lowArv)}–${money(a.valuation.highArv)} (was ${money(d.arv_low)}–${money(d.arv_high ?? d.arv_low)}), max offer ${money(a.offer.maxOffer)}`,
            { deal_id: d.id },
          );
          repriced++;
        } else {
          // same value: keep the numbers, and attach the county sales behind them if the deal has none yet
          await update("deals", `id=${eq(d.id)}`, d.has_comps != null ? { priced_at: now } : { answer: a, priced_at: now });
        }
      } catch (e) {
        s.repriceError = String(e).slice(0, 200);
      }
    }
    s.repriced = repriced;

    // CLOSER: tasks on deals that are now dead or closed are no longer due.
    const finished = await select<{ id: string }>(`deals?user_id=${eq(p.id)}&stage=in.(closed,dead)&select=id`);
    if (finished.length) await update("deal_events", `user_id=${eq(p.id)}&kind=eq.followup&done_at=is.null&deal_id=in.(${finished.map((d) => d.id).join(",")})`, { done_at: new Date().toISOString() });

    // Facts the deal checks need.
    const ids = deals.map((d) => d.id);
    const inList = `(${ids.join(",")})`;
    const [stageEvents, parties, campaigns] = ids.length
      ? await Promise.all([
          select<{ deal_id: string; created_at: string }>(`deal_events?deal_id=in.${inList}&kind=eq.stage&select=deal_id,created_at&order=created_at.desc`),
          select<{ deal_id: string; role: string }>(`deal_parties?deal_id=in.${inList}&select=deal_id,role`),
          select<{ id: string; deal_id: string; status: string; approved_at: string | null }>(`sms_campaigns?user_id=${eq(p.id)}&deal_id=in.${inList}&select=id,deal_id,status,approved_at`),
        ])
      : [[], [], []];

    // CLOSER: a deal under contract whose blast went out is now being marketed.
    for (const c of campaigns.filter((x) => x.status === "sending" || x.status === "done")) {
      const d = deals.find((x) => x.id === c.deal_id);
      if (d?.stage !== "under_contract") continue;
      await update("deals", `id=${eq(d.id)}`, { stage: "marketing", updated_at: new Date().toISOString() });
      await log(p.id, "closer", "stage", `Moved ${d.address} to Marketing: your blast went out to buyers`, { deal_id: d.id });
      d.stage = "marketing";
    }

    // MATCHMAKER: draft a text blast for deals being marketed (the user reviews and approves it in Messages).
    let blasts = 0;
    for (const d of deals.filter((x) => (x.stage === "marketing" || (x.stage === "under_contract" && x.contract_path)) && !campaigns.some((c) => c.deal_id === x.id))) {
      const price = d.assignment_price ?? d.buyer_price;
      if (price == null || !d.zip) continue;
      const matches = matchNetwork(network, { address: d.address, zip: d.zip, sqft: d.sqft ?? 0 }, price).filter((m) => {
        const c = contacts.find((x) => x.id === m.id);
        return c?.opted_in && c.phone && !c.do_not_contact;
      });
      if (!matches.length) continue;
      const body = buyerBlast({ address: d.address, zip: d.zip, sqft: d.sqft, arvLow: d.arv_low, arvHigh: d.arv_high, rehab: d.rehab, price, link: d.share_id ? `${site()}/?d=${d.share_id}` : null });
      const [c] = await insert<{ id: string }>("sms_campaigns", { user_id: p.id, deal_id: d.id, name: `${d.address} · ${matches.length} matching buyers`, body, status: "draft" });
      campaigns.push({ id: c.id, deal_id: d.id, status: "draft", approved_at: null });
      await log(p.id, "matchmaker", "draft", `Drafted a text blast for ${d.address} to ${matches.length} opted-in buyer${matches.length === 1 ? "" : "s"} who buy in ${d.zip}. Review and send it from Messages.`, { deal_id: d.id });
      blasts++;
    }
    s.blasts = blasts;

    // CLOSER, ENVOY, MATCHMAKER and AUDITOR reminders for every active deal, plus checks on the buyer list.
    const tasks: (AgentTask & { deal_id?: string })[] = [];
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
        hasCampaign: campaigns.some((c) => c.deal_id === d.id),
      }))
        tasks.push({ ...t, deal_id: d.id });
    }
    tasks.push(...networkTasks(contacts));

    // ENVOY: buyers who went quiet after a blast.
    const twoDaysAgo = new Date(Date.now() - 48 * HOUR).toISOString();
    for (const c of campaigns.filter((x) => x.approved_at && x.approved_at < twoDaysAgo)) {
      const sent = await select<{ thread_id: string }>(`sms_messages?campaign_id=${eq(c.id)}&direction=eq.out&status=in.(sent,delivered)&select=thread_id`);
      const threads = [...new Set(sent.map((m) => m.thread_id))];
      if (!threads.length) continue;
      const replied = await select<{ thread_id: string }>(`sms_messages?thread_id=in.(${threads.join(",")})&direction=eq.in&created_at=gt.${c.approved_at}&select=thread_id`);
      const quiet = threads.length - new Set(replied.map((m) => m.thread_id)).size;
      const d = deals.find((x) => x.id === c.deal_id);
      if (quiet > 0 && d) tasks.push({ key: `quiet:${c.id}`, agent: "envoy", body: `${quiet} buyer${quiet === 1 ? " hasn't" : "s haven't"} answered about ${d.address} in 2 days: follow up with a call, or try new buyers`, dueInDays: 0, deal_id: d.id });
    }
    s.tasks = await addTasks(p.id, tasks);
  });

  // ENVOY: every unanswered text gets a draft reply waiting.
  await phase(s, "envoy", async () => {
    let drafts = 0;
    const threads = await select<{ id: string; user_id: string; name: string | null; deal_id: string | null; last_at: string; opted_out: boolean }>(
      `sms_threads?user_id=${eq(p.id)}&opted_out=eq.false&unread=gt.0&select=id,user_id,name,deal_id,last_at,opted_out&order=last_at.desc&limit=5`,
    );
    for (const t of threads) {
      if (left() < 10_000) break;
      const last = await select<{ direction: string; status: string }>(`sms_messages?thread_id=${eq(t.id)}&status=neq.cancelled&select=direction,status&order=created_at.desc&limit=1`);
      if (last[0]?.direction === "in") {
        await makeDraft(t).catch(() => null);
        await log(p.id, "envoy", "draft", `Drafted a reply to ${t.name ?? "a buyer"}. It's waiting for your OK in Messages.`, { deal_id: t.deal_id });
        drafts++;
      }
    }
    s.drafts = drafts;
  });

  // LOGGER: the morning brief, once a day between 6am and noon in Detroit.
  await phase(s, "logger", async () => {
    const local = new Date(new Date().toLocaleString("en-US", { timeZone: "America/Detroit" }));
    const today = `${local.getFullYear()}-${String(local.getMonth() + 1).padStart(2, "0")}-${String(local.getDate()).padStart(2, "0")}`;
    if (local.getHours() >= 6 && local.getHours() < 12 && p.brief_on !== today) {
      const since = new Date(Date.now() - 24 * HOUR).toISOString();
      const recent = await select<{ agent: string; kind: string }>(`deal_events?user_id=${eq(p.id)}&created_at=gt.${since}&kind=neq.followup&select=agent,kind`);
      const counts: Partial<Record<AgentName, number>> = {};
      for (const e of recent) if (e.kind !== "brief") counts[e.agent as AgentName] = (counts[e.agent as AgentName] ?? 0) + 1;
      const newLeads = (await select<{ id: string }>(`leads?user_id=${eq(p.id)}&found_at=gt.${since}&select=id`)).length;
      const fitsToday = (await select<{ id: string }>(`leads?user_id=${eq(p.id)}&fits_box=eq.true&priced_at=gt.${since}&select=id`)).length;
      const end = new Date();
      end.setUTCHours(23, 59, 59, 999);
      const due = (await select<{ id: string }>(`deal_events?user_id=${eq(p.id)}&kind=eq.followup&done_at=is.null&due_at=lte.${end.toISOString()}&select=id`)).length;
      const waiting = (await select<{ id: string }>(`sms_messages?user_id=${eq(p.id)}&status=eq.draft&select=id`)).length + (await select<{ id: string }>(`sms_campaigns?user_id=${eq(p.id)}&status=eq.draft&select=id`)).length;
      await log(p.id, "logger", "brief", morningBrief(counts, newLeads, fitsToday, due, waiting));
      await update("profiles", `id=${eq(p.id)}`, { brief_on: today });
      s.brief = 1;
    }
  });

  return s;
}

const PROFILE_COLS = "id,markets,strategy,mode,buyer_percent_of_arv,min_fee,price_min,price_max,max_budget,sqft_min,sqft_max,year_built_min,rehab_light,rehab_medium,rehab_heavy,scout_ran_at,brief_on";

async function runOne(p: Profile, deadline: number) {
  const [run] = await insert<{ id: number }>("agent_runs", { user_id: p.id });
  try {
    const summary = await runUser(p, deadline);
    await update("agent_runs", `id=eq.${run.id}`, { finished_at: new Date().toISOString(), summary });
    return summary;
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    console.error("agents run failed", p.id, msg);
    await update("agent_runs", `id=eq.${run.id}`, { finished_at: new Date().toISOString(), error: msg.slice(0, 500) }).catch(() => null);
    return { error: "failed" };
  }
}

export async function handle(req: Request): Promise<Response> {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  let b: { action?: string; id?: string } = {};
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
      // Fan out: each account runs in its own request, so one busy account can't starve the rest.
      // agents_due: onboarded, has markets, waited 15+ minutes, and is a paid or comped account
      const users = await rpc<{ id: string }[]>("agents_due", { n: USERS_PER_TICK });
      const key = env("SUPABASE_SERVICE_ROLE_KEY");
      const results = await Promise.allSettled(
        users.map(async (u) => {
          await update("profiles", `id=${eq(u.id)}`, { agents_ran_at: new Date().toISOString() });
          const r = await fetch(`${env("SUPABASE_URL")}/functions/v1/agents`, {
            method: "POST",
            headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
            body: JSON.stringify({ action: "user", id: u.id }),
            signal: AbortSignal.timeout(140_000),
          });
          return r.status;
        }),
      );
      return json({ ran: users.length, ok: results.filter((r) => r.status === "fulfilled" && r.value === 200).length });
    }
    if (b.action === "values") {
      if (!(await fromCron(req))) return json({ error: "Not allowed." }, 403);
      return json(await valueParcels(deadline));
    }
    if (b.action === "user") {
      // Only the tick (holding the service role key) can run an account this way.
      if ((req.headers.get("Authorization") ?? "") !== `Bearer ${env("SUPABASE_SERVICE_ROLE_KEY")}`) return json({ error: "Not allowed." }, 403);
      const [p] = await select<Profile>(`profiles?id=${eq(String((b as { id?: string }).id ?? ""))}&select=${PROFILE_COLS}`);
      if (!p) return json({ error: "No such account." }, 404);
      if (!(await hasAccess(p.id))) return json({ skipped: "no access" });
      return json(await runOne(p, deadline));
    }
    if (b.action === "run") {
      const userId = userIdFrom(req);
      if (!userId) return json({ error: "Sign in again to run your agents." }, 401);
      const [p] = await select<Profile>(`profiles?id=${eq(userId)}&select=${PROFILE_COLS}`);
      if (!p) return json({ error: "Finish setting up your account first." }, 400);
      if (!(await hasAccess(p.id))) return json({ error: NO_ACCESS });
      // one run at a time, and at most one manual run every 2 minutes
      const [lastRun] = await select<{ started_at: string; finished_at: string | null }>(`agent_runs?user_id=${eq(p.id)}&select=started_at,finished_at&order=started_at.desc&limit=1`);
      const since = lastRun ? Date.now() - new Date(lastRun.started_at).getTime() : Infinity;
      if (since < 120_000 || (lastRun && !lastRun.finished_at && since < 180_000)) {
        return json({ busy: true, error: lastRun && !lastRun.finished_at ? "Your agents are working right now. Their results show up in the log as they land." : "Your agents just ran. Give them a couple of minutes." });
      }
      await update("profiles", `id=${eq(p.id)}`, { agents_ran_at: new Date().toISOString() });
      return json(await runOne(p, deadline));
    }
    return json({ error: "Unknown action." }, 400);
  } catch (e) {
    console.error("agents failed", e instanceof Error ? e.message : String(e));
    return json({ error: "Your agents hit a snag. They'll try again shortly." }, 500);
  }
}
