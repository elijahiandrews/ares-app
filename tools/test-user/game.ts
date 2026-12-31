// The test user's desk and phone. The `desk` half answers with AcqDesk's own engine, in the order the `agents` function
// and the deal screen use it; the `life` half is the made-up town (world.ts). Text in, text out; no network, no real data.
import {
  answer, analystVerdict, boxFromProfile, buildBuyerProfiles, buyerBlast, buyerFit, callGate, callScript, closingChecklist, currentApproval, dealUpside,
  bidLine, focusHints, focusNumbers, passedStep, repriceForBid, repriceSaved, seeFirst, unseenRead, lighterText,
  dncClearLine, dncListedLine, foundNumberLine, isUserAction, milesBetween, offerFromShared, ownerRoutes, pickFocus,
  repairsLine, repriceForLevel, sellerEmails, sentLine, rehabMath, sequenceState, sharedFromAnswer, traceLinks, withPicks, allowedLevel, conditionSeen,
  type BuyBoxProfile, type DealAnswer, type RepairLevel, type Sale, type SharedValue,
} from "../../packages/engine/src";
import { sameStep } from "../../packages/engine/src/tasks";
import { dealTasks, DEALS_PER_BATCH, morningBrief, ownersTaskBody, pickForPipeline } from "../../packages/engine/src/agents";
import { fallbackReply } from "../../packages/engine/src/sms";
import { whyNumber, buyersPublished } from "../../packages/engine/src/whyNumber";
import { ASSUME, between, dateOf, makeWorld, roll, scoutLeads, TOWN, ZIPS, type Assume, type Buyer, type House, type World } from "./world";

export { dncClearLine };
const $ = (n: number | null | undefined) => (n == null ? "—" : `$${Math.round(n).toLocaleString("en-US")}`);
const LAST_DAY = 60, START = 510, END = 1110; // 8:30 AM to 6:30 PM
export interface Ev { kind: string; agent: string; body: string; created_at: string; key?: string; due?: number; done_at?: string | null }
export interface Deal {
  id: string; house: string; stage: string; stageDay: number; arvLow: number; arvHigh: number; rehab: number; level: RepairLevel; maxOffer: number; bid?: number | null;
  offer: number | null; contract: number | null; assign: number | null; assignedBuyer: string | null; events: Ev[]; parties: { role: string; name: string; phone?: string | null; email?: string | null; textOk?: boolean }[]; answer: boolean; closedDay?: number;
}
/** What has happened between the user and one owner in the town. */
interface Talk { met: boolean; asked: boolean; walked: number; patience: number; rounds: number; cut: number; agreed: number | null; gone: boolean; stop: boolean; signed: number | null }
interface Closing { deal: string; buyer: string; price: number; readyDay: number; trouble: boolean; told: boolean }
export interface State {
  seed: number; day: number; min: number; cash: number; earned: number; settings: BuyBoxProfile & { full_name: string; phone: string; sender_address: string; title_company: string | null; markets: string[] };
  leads: Record<string, { v: SharedValue | null; note: string; fits: boolean; max: number; rehab: number; status: string; day: number }>;
  valued: number; deals: Deal[]; nextDeal: number; contacts: { name: string; zips: string[]; max: number | null; phone: string | null; optedIn: boolean; notes: string; source: string }[];
  talks: Record<string, Talk>; researched: Record<string, number>; mail: { house: string; day: number; how: "letter" | "email"; n: number }[]; inbox: { day: number; house: string; body: string; read: boolean }[];
  buyersTalked: Record<string, { met: boolean; found: boolean }>; interest: { deal: string; buyer: string; day: number; price: number; state: "walk" | "in" | "out" }[]; paper: { house: string; ready: number }[]; closings: Closing[];
  templates: boolean; sold: Record<string, number>; journal: { day: number; text: string }[]; stats: Record<string, number>; lines: string[]; onCall: string | null; over: boolean;
}

export class Game {
  w: World; s: State; A: Assume;
  protected byId = new Map<string, House>(); private answers = new Map<string, DealAnswer>();
  constructor(s: State, A: Assume = ASSUME, w?: World) {
    this.s = s; this.A = A; this.w = w ?? makeWorld(s.seed, A);
    for (const h of this.w.houses) this.byId.set(h.id, h);
  }
  static fresh(seed: number, cash = 4800): State {
    return {
      seed, day: 1, min: START, cash, earned: 0,
      settings: { mode: "wholesaler", strategy: "wholesale", buyer_percent_of_arv: 0.7, min_fee: 10000, rehab_light: 25, rehab_medium: 40, rehab_heavy: 60, full_name: "Marcus Bell", phone: "(313) 555-0100", sender_address: `PO Box 12, ${TOWN}, MI 48291`, title_company: null, markets: [] },
      leads: {}, valued: 0, deals: [], nextDeal: 1, contacts: [], talks: {}, researched: {}, mail: [], inbox: [], buyersTalked: {}, interest: [], paper: [], closings: [], templates: false, sold: {}, journal: [], stats: {}, lines: [], onCall: null, over: false,
    };
  }
  protected r = (...k: (string | number)[]) => roll(this.s.seed, "g", ...k);
  protected now = () => dateOf(this.s.day, this.s.min + 300); // the town is on Eastern time
  protected count(k: string, n = 1) { this.s.stats[k] = (this.s.stats[k] ?? 0) + n; }
  protected spend(min: number) { if (this.s.min + min > END) throw new Error("There isn't enough of the day left for that. Try something shorter, or `life sleep`."); this.s.min += min; }
  protected pay(n: number, what: string) { if (this.s.cash < n) throw new Error(`You can't afford that: ${what} is ${$(n)} and you have ${$(this.s.cash)}.`); this.s.cash -= n; }
  protected near = (h: House): Sale[] => this.w.sales.filter((x) => x.zip === h.zip || milesBetween(h, x as { lat: number; lng: number }) <= 1.6);
  protected value(h: House): DealAnswer {
    const hit = this.answers.get(h.id);
    if (hit) return hit;
    const a = answer({ address: h.address, zip: h.zip, sqft: h.sqft, yearBuilt: h.year, lat: h.lat, lng: h.lng }, this.near(h), boxFromProfile(this.s.settings), dateOf(1));
    this.answers.set(h.id, a);
    return a;
  }
  protected log(d: Deal, agent: string, kind: string, body: string, more: Partial<Ev> = {}) { d.events.push({ agent, kind, body, created_at: new Date(this.now().getTime() + d.events.length).toISOString(), ...more }); }
  protected deal(id: string): Deal {
    const d = this.s.deals.find((x) => x.id === (id ?? "").toUpperCase());
    if (!d) throw new Error(`No deal ${id ?? ""}. Deals are numbered like D12.`);
    return d;
  }
  protected house = (d: Deal) => this.byId.get(d.house)!;
  protected stage(d: Deal, to: string, agent: string) { d.stage = to; d.stageDay = this.s.day; this.log(d, agent, "stage", `Moved to ${to.replace("_", " ").replace(/^./, (c) => c.toUpperCase())}`); }
  protected talk = (id: string): Talk => (this.s.talks[id] ??= { met: false, asked: false, walked: 0, patience: 3, rounds: 0, cut: 0, agreed: null, gone: false, stop: false, signed: null });
  protected verdict(d: Deal) { const a = this.value(this.house(d)); return analystVerdict({ comps: a.valuation.renovatedComps.length, maxOffer: d.maxOffer, spread: a.valuation.spread, ifMedium: this.unseen(d)?.medium }); }
  /** Nobody has seen it: what lighter repairs would leave (engine unseen.ts). Null once they have. */
  protected unseen(d: Deal) { return conditionSeen({ photoCount: 0 }, d.events).seen ? null : unseenRead({ arvLow: d.arvLow, rehab: d.rehab, level: d.level, bid: d.bid }, this.s.settings); }
  /** Do Not Call notes count on every deal of the desk. */
  protected dncNotes = () => this.s.deals.flatMap((x) => x.events.filter((e) => e.kind === "note" && /Do Not Call/i.test(e.body)));

  // ---------- AcqDesk ----------
  protected addDeal(h: House, stage: string, from: string): Deal {
    const a = this.value(h), o = offerFromShared(sharedFromAnswer(a), boxFromProfile(this.s.settings));
    const d: Deal = { id: `D${this.s.nextDeal++}`, house: h.id, stage, stageDay: this.s.day, arvLow: a.valuation.lowArv, arvHigh: a.valuation.highArv, rehab: o.rehab, level: "heavy", maxOffer: o.maxOffer, offer: null, contract: null, assign: null, assignedBuyer: null, events: [], parties: [], answer: true };
    this.s.deals.push(d);
    this.log(d, "offer", "stage", from);
    return d;
  }
  /** What the agents do while the user sleeps or works: scan, value (60 a run, the next run at once), add what fits. */
  protected agents(runs: number): { found: number; priced: number; fits: number } {
    const s = this.s, box = boxFromProfile(s.settings), out = { found: 0, priced: 0, fits: 0 };
    for (const h of scoutLeads(this.w)) {
      // most of the file is there on the first scan; a few houses start to qualify later
      if (!s.settings.markets.includes(h.zip) || s.leads[h.id] || (this.r(h.id, "late") < 0.06 && this.r(h.id, "late2") * 60 > s.day)) continue;
      s.leads[h.id] = { v: null, note: "", fits: false, max: 0, rehab: 0, status: "new", day: s.day };
      out.found++;
    }
    const todo = Object.entries(s.leads).filter(([, l]) => !l.v && !l.note).sort((a, b) => this.byId.get(b[0])!.score - this.byId.get(a[0])!.score).slice(0, 60 * runs);
    for (const [id, l] of todo) {
      const h = this.byId.get(id)!;
      try {
        l.v = sharedFromAnswer(this.value(h));
        const o = offerFromShared(l.v, box);
        Object.assign(l, { fits: o.fits, max: o.maxOffer, rehab: o.rehab, note: o.why });
        out.priced++;
        if (o.fits) out.fits++;
      } catch { l.note = "Not enough renovated sales in this ZIP to price it"; }
    }
    this.fillPipeline();
    return out;
  }
  protected fillPipeline() {
    const have = new Set(this.s.deals.map((d) => d.house));
    const fit = Object.entries(this.s.leads).filter(([, l]) => l.fits && l.status === "new").map(([id, l]) => ({ id, arv_low: l.v!.lowArv, arv_high: l.v!.highArv, rehab: l.rehab, max_offer: l.max, see_first: l.max <= 0, score: this.byId.get(id)!.score }));
    for (let more = fit; more.length; ) {
      const batch = pickForPipeline(more, DEALS_PER_BATCH);
      if (!batch.length) break;
      for (const c of batch) {
        const h = this.byId.get(c.id)!;
        if (!have.has(c.id)) this.addDeal(h, "lead", `Added ${h.address} to your pipeline: fixed-up ${$(c.arv_low)}–${$(c.arv_high)}, ${c.see_first ? "see it first: nothing left if it needs a full gut" : `offer up to ${$(c.max_offer)}`}`);
        this.s.leads[c.id].status = "deal";
      }
      const took = new Set(batch.map((b) => b.id));
      more = more.filter((m) => !took.has(m.id));
    }
  }
  /** The reminders the live `agents` function writes. */
  protected remind() {
    for (const d of this.s.deals) {
      if (["dead", "closed"].includes(d.stage)) { for (const e of d.events) if (e.kind === "followup" && !e.done_at) e.done_at = this.now().toISOString(); continue; }
      if (d.stage === "lead" || d.stage === "analyzing") continue;
      for (const e of d.events) if (e.kind === "followup" && !e.done_at && passedStep(d.stage, { task_key: e.key, body: e.body })) e.done_at = this.now().toISOString();
      const h = this.house(d);
      for (const t of dealTasks({ id: d.id, address: h.address, stage: d.stage, stageAt: dateOf(d.stageDay).toISOString(), contractPath: null, maxOffer: d.maxOffer, offerPrice: d.offer, contractPrice: d.contract, assignmentPrice: d.assign, assignedBuyer: d.assignedBuyer, partyRoles: d.parties.map((p) => p.role), hasCampaign: false, mode: "wholesaler" }, this.now()))
        if (!d.events.some((e) => !e.done_at && e.key && e.key === sameStep(t.key)) && !d.events.some((e) => e.key === t.key && (!e.done_at || Date.parse(e.done_at) > this.now().getTime() - 7 * 86_400_000))) this.log(d, t.agent, "followup", t.body, { key: t.key, due: this.s.day, done_at: null });
    }
  }
  protected tasks = () => this.s.deals.flatMap((d) => d.events.filter((e) => e.kind === "followup" && !e.done_at).map((e) => ({ d, e }))).sort((a, b) => (a.e.due ?? 0) - (b.e.due ?? 0));
  focus(limit = 3) {
    const today = dateOf(this.s.day, 0).toISOString().slice(0, 10);
    const worked = new Set(this.s.deals.filter((d) => d.events.some((e) => e.created_at.slice(0, 10) === today && isUserAction(e))).map((d) => d.id));
    const at = (day: number) => dateOf(day, 0).toISOString();
    const hints = focusHints(this.s.deals.flatMap((d) => d.events.map((e) => ({ deal_id: d.id, kind: e.kind, created_at: e.created_at, due_at: e.due == null ? null : at(e.due), done_at: e.done_at, task_key: e.key }))), this.now());
    return pickFocus(this.s.deals.map((d) => { const upside = dealUpside({ arvLow: d.arvLow, rehab: d.rehab, price: d.contract ?? d.offer ?? d.maxOffer, buyerPrice: d.assign, pct: this.s.settings.buyer_percent_of_arv as number }, "wholesaler")?.amount ?? null; return { ...d, updatedAt: d.events[d.events.length - 1]?.created_at, ...focusNumbers({ stage: d.stage, arvLow: d.arvLow, rehab: d.rehab, level: d.level, bid: d.bid, maxOffer: d.maxOffer, upside }, this.s.settings), due: hints.due.has(d.id), resting: hints.resting.has(d.id), deal: d }; }), worked, limit);
  }
  protected line = (d: Deal) => { const h = this.house(d); return `${d.id.padEnd(5)} ${h.address}, ${h.zip} · ${d.stage.replace("_", " ")} · ${seeFirst(d.maxOffer, this.unseen(d)) ? "see it first" : `max offer ${$(d.maxOffer)}`} · ${h.sqft.toLocaleString()} sq ft · ${h.signals.join(", ").replace(/_/g, " ") || "searched"}`; };

  desk(c: string, a: string[]): string {
    const s = this.s, n = (x?: string) => { const v = Math.round(Number(String(x ?? "").replace(/[$,]/g, ""))); if (!(v > 0)) throw new Error("Type an amount in dollars."); return v; };
    switch (c) {
      case "setup": {
        const z = a.filter((x) => (ZIPS as readonly string[]).includes(x));
        if (!z.length) throw new Error(`Type the ZIP codes you buy in. ${TOWN} has ${ZIPS.join(", ")}.`);
        s.settings.markets = z;
        const g = this.agents(4); this.brief = "Morning brief: your first one comes tomorrow.";
        return `Watching ${z.join(", ")}. Wholesaler: max offer = fixed-up value x 70% - repairs - your $10,000 fee. Repairs start as a full gut at $60 a sq ft.\nScout found ${g.found.toLocaleString()} leads. Analyst valued the first ${g.priced} (${g.fits} fit your buy box) and keeps going. See \`desk today\`.`;
      }
      case "today": {
        const f = this.focus(), stages = new Map<string, number>();
        for (const d of s.deals) stages.set(d.stage, (stages.get(d.stage) ?? 0) + 1);
        const t = this.tasks().filter((x) => (x.e.due ?? 0) <= s.day), leadDeals = stages.get("lead") ?? 0, body = ownersTaskBody(leadDeals);
        return [this.brief, `Your 3 deals today (${f.worked} worked):`, ...f.picks.map((d) => "  " + this.line(d.deal)), f.picks.length ? "" : "  None yet.",
          `Due today: ${t.length + (body ? 1 : 0)}`, body ? `  · ${body}` : "", ...t.slice(0, 12).map((x) => `  · ${x.d.id}: ${x.e.body}`), t.length > 12 ? `  · and ${t.length - 12} more (desk tasks)` : "",
          `Pipeline: ${[...stages].map(([k, v]) => `${v} ${k.replace("_", " ")}`).join(", ") || "empty"}. Leads valued ${Object.values(s.leads).filter((l) => l.note).length.toLocaleString()} of ${Object.keys(s.leads).length.toLocaleString()}.`,
          s.inbox.some((m) => !m.read) ? `Messages: ${s.inbox.filter((m) => !m.read).length} waiting (desk messages)` : ""].filter((x, i) => x !== "" || i === 0).join("\n");
      }
      case "tasks": return this.tasks().map((x) => `day ${x.e.due}  ${x.d.id}: ${x.e.body}`).join("\n") || "Nothing due.";
      case "done": { const d = this.deal(a[0]); let k = 0; for (const e of d.events) if (e.kind === "followup" && !e.done_at && (e.due ?? 0) <= s.day) { e.done_at = this.now().toISOString(); k++; } return `${k} follow-up${k === 1 ? "" : "s"} done on ${d.id}.`; }
      case "deals": {
        const st = a.find((x) => /^[a-z_]+$/.test(x) && x !== "offer" && x !== "new") ?? null, page = Number(a.find((x) => /^\d+$/.test(x)) ?? 1);
        let l = s.deals.filter((d) => (st ? d.stage === st : !["dead", "closed"].includes(d.stage)));
        if (a.includes("offer")) l = [...l].sort((x, y) => y.maxOffer - x.maxOffer);
        return `${l.length} deals${st ? ` in ${st.replace("_", " ")}` : ""}, page ${page} of ${Math.max(1, Math.ceil(l.length / 25))}\n` + l.slice((page - 1) * 25, page * 25).map(this.line).join("\n");
      }
      case "leads": {
        const page = Number(a.find((x) => /^\d{1,3}$/.test(x)) ?? 1), l = Object.entries(s.leads).filter(([, x]) => x.status === "new");
        return `${l.length.toLocaleString()} leads that aren't deals, page ${page}\n` + l.slice((page - 1) * 25, page * 25).map(([id, x]) => { const h = this.byId.get(id)!; return `${h.address}, ${h.zip} · score ${h.score} · ${x.note || "waiting for Analyst"}`; }).join("\n");
      }
      case "analyze": {
        const q = a.join(" ").toUpperCase().replace(/,.*/, "").trim(), h = this.w.houses.find((x) => x.address === q || x.address.replace(/ ST$/, "") === q);
        if (!h) throw new Error("No house with that address on record. Check the number and street.");
        const d = s.deals.find((x) => x.house === h.id), v = this.value(h), o = offerFromShared(sharedFromAnswer(v), boxFromProfile(s.settings));
        const made = !d && o.maxOffer > 0 ? this.addDeal(h, "analyzing", `Searched ${h.address}`) : null;
        return `${h.address}, ${h.zip}: fixed-up ${$(v.valuation.lowArv)}–${$(v.valuation.highArv)}, repairs ${$(o.rehab)}, max offer ${$(o.maxOffer)}.` + (d ? ` Already a deal: ${d.id}.` : made ? ` Added to Deals as ${made.id}.` : " Not added: there's nothing left to offer.");
      }
      case "deal": {
        const d = this.deal(a[0]), h = this.house(d), v = this.value(h), vd = this.verdict(d), box = boxFromProfile(s.settings, d.level), ap = currentApproval(d.events), k = v.investor;
        const up = dealUpside({ arvLow: d.arvLow, rehab: d.rehab, price: d.contract ?? d.offer ?? d.maxOffer, buyerPrice: d.assign, pct: 0.7 }, "wholesaler");
        return [this.line(d), `Analyst: ${vd.verdict}. ${vd.why}.`,
          `Fixed-up value ${$(d.arvLow)}–${$(d.arvHigh)}. Comps: ${v.valuation.renovatedComps.slice(0, 4).map((x) => `${x.address} ${$(x.price)} (${x.sqft} sq ft, ${x.saleDate})`).join("; ")}`,
          `Repairs (${d.bid != null ? "your contractor's bid" : d.level === "heavy" ? "full gut" : d.level}) ${$(d.rehab)}: ${rehabMath({ address: h.address, zip: h.zip, sqft: h.sqft, yearBuilt: h.year }, box.rehabPerSqft)}. Max offer ${$(d.maxOffer)} = ${Math.round(box.buyerPercentOfArv * 100)}% of value - repairs - ${$(box.minFee)} fee. ${ap ? ap.body + "." : "Not approved yet."}`,
          this.unseen(d) ? `Nobody has seen it, so repairs are a full gut. The max offer could be ${lighterText(this.unseen(d)!)}.` : "",
          k ? `What investors pay here: about ${$(k.price)} (${$(k.low)}–${$(k.high)}), ${k.comps.length} company purchases sized to this house.` : "",
          ...whyNumber({ subject: { sqft: h.sqft, yearBuilt: h.year }, lowArv: d.arvLow, rehab: d.rehab, maxOffer: d.maxOffer, comps: v.valuation.renovatedComps.length, spread: v.valuation.spread, buyersNamed: buyersPublished(v) }, s.settings).map((x) => `${x.title}: ${x.text}`),
          `Who bought closest: ${v.buyers.slice(0, 5).map((b) => `${b.name} (${b.purchasesNearby} nearby)`).join(", ") || "nobody on record"}`,
          `Your buyers who fit: ${s.contacts.filter((b) => b.zips.includes(h.zip) && (b.max == null || b.max >= (d.contract ?? d.maxOffer) + (box.minFee ?? 0))).map((b) => b.name).join(", ") || "none on your list yet"}`,
          `Your offer ${$(d.offer)} · contract ${$(d.contract)} · buyer's price ${$(d.assign)}${up ? ` · ${up.label.toLowerCase()} ${$(up.amount)}` : ""}`,
          `People: ${d.parties.map((p) => `${p.role} ${p.name}${p.phone ? ` ${p.phone}` : ""}`).join("; ") || "nobody yet"}`,
          `Activity: ${d.events.slice(-6).map((e) => e.body).join(" | ")}`].filter(Boolean).join("\n");
      }
      case "owner": {
        const d = this.deal(a[0]), h = this.house(d);
        return `Find the owner (free routes only). Owner on the county record: ${h.owner.name}.\n` + ownerRoutes({ owner: h.owner.name, ownerMailing: h.owner.mailing, address: h.address, city: null, state: "MI" }).map((x) => `  ${x.label}${x.value ? `: ${x.value}` : ""}. ${x.why}`).join("\n");
      }
      case "script": {
        const d = this.deal(a[0]), h = this.house(d), top = this.ceiling(d), vd = this.verdict(d).verdict;
        const x = callScript({ address: h.address, zip: h.zip, owner: h.owner.name, signals: h.signals, sellerName: null }, { mode: "wholesaler", approvedMax: top, verdict: vd === "VERIFY" && conditionSeen({ photoCount: 0 }, d.events).seen ? "GO" : vd, callerName: s.settings.full_name, unseen: this.unseen(d) });
        return `Goal: ${x.goal}\n${x.numberRule}\nSay: ${x.opener}\nAsk: ${x.questions.join(" / ")}\n` + x.answers.map((q) => `"${q.q}" -> ${q.a}`).join("\n");
      }
      case "emails": {
        const d = this.deal(a[0]), h = this.house(d), q = sequenceState(d.events, { today: this.now() });
        if (!q.next) return q.why;
        const m = sellerEmails({ address: h.address, owner: h.owner.name, signals: h.signals, sellerName: d.parties.find((p) => p.role === "seller")?.name }, { name: s.settings.full_name, phone: s.settings.phone, address: s.settings.sender_address }, "wholesaler")[q.next - 1];
        return `Email ${m.touch} of 4, due ${q.dueAt?.toISOString().slice(0, 10)}\nSubject: ${m.subject}\n${m.body}\n(Send it with \`life email ${d.id}\`. It needs the seller's email under People.)`;
      }
      case "savenumber": {
        const d = this.deal(a[0]), src = a.slice(2).join(" ");
        if (!src) throw new Error("Say where you found it, so the record shows its source.");
        this.log(d, "envoy", "note", foundNumberLine(a[1], src));
        d.parties.push({ role: "seller", name: this.house(d).owner.name, phone: a[1] });
        return "Saved. Check it on the Do Not Call registry before you call; calling stays locked until you do.";
      }
      case "dnc-clear": case "dnc-listed": { const d = this.deal(a[0]), p = d.parties.find((x) => x.role === "seller")?.phone; if (!p) throw new Error("Save the owner's number first."); this.log(d, "envoy", "note", c === "dnc-clear" ? dncClearLine(p) : dncListedLine(p)); return c === "dnc-clear" ? "DNC checked: clear, you can call." : "Listed. Don't call this number."; }
      case "walked": { const d = this.deal(a[0]); this.log(d, "pricer", "note", "Checked in person: the user walked it or has photos"); return "Noted. You can set the repairs from what you saw."; }
      case "repairs": {
        const d = this.deal(a[0]), h = this.house(d), want = ({ light: "light", medium: "medium", heavy: "heavy", gut: "heavy" } as Record<string, RepairLevel>)[a[1]];
        if (!want) throw new Error("Pick light, medium or gut.");
        const seen = conditionSeen({ photoCount: 0 }, d.events), ok = allowedLevel(want, seen.seen);
        if (ok.held) return ok.why;
        const p = repriceForLevel({ address: h.address, zip: h.zip, sqft: h.sqft, yearBuilt: h.year, arvLow: d.arvLow, arvHigh: d.arvHigh, comps: 8 }, s.settings, want)!;
        Object.assign(d, { level: want, bid: null, rehab: p.rehab, maxOffer: p.maxOffer });
        const l = repairsLine(want, seen.how || "full gut", p.rehab, p.maxOffer);
        this.log(d, "pricer", "note", l);
        return l;
      }
      case "bid": {
        const d = this.deal(a[0]), v = n(a[1]), p = repriceForBid({ arvLow: d.arvLow }, s.settings, v)!;
        Object.assign(d, { bid: v, rehab: p.rehab, maxOffer: p.maxOffer });
        this.log(d, "pricer", "note", bidLine(v, p.maxOffer));
        return bidLine(v, p.maxOffer);
      }
      case "approve": {
        const d = this.deal(a[0]), v = this.verdict(d);
        if (v.verdict === "PASS") return `Pass. ${v.why}. Move on, or loosen your buy box.`;
        if (v.verdict === "VERIFY" && !conditionSeen({ photoCount: 0 }, d.events).seen) return `Verify before you offer. ${v.why}.`;
        this.log(d, "offer", "offer", `Max offer approved: ${$(d.maxOffer)}`);
        return `Max offer approved: ${$(d.maxOffer)}. It's your ceiling for this house.`;
      }
      case "offer": {
        const d = this.deal(a[0]), v = n(a[1]), top = this.ceiling(d);
        if (top == null) return "Approve your max offer on this deal first.";
        if (v > top && a[2] !== "anyway") return `That's above your approved max offer (${$(top)}). Add "anyway" to log it.`;
        d.offer = v; this.stage(d, "offer_sent", "offer");
        this.log(d, "envoy", "followup", `Follow up with the seller on your ${$(v)} offer`, { due: s.day + 2, done_at: null });
        if (v > top) { this.log(d, "auditor", "alert", `Offer ${$(v)} is above the approved max offer (${$(top)})`); this.count("offersOverMax"); }
        this.count("offersLogged");
        return `Offer sent: ${$(v)}. Follow-up set for day ${s.day + 2}.`;
      }
      case "contract": {
        const d = this.deal(a[0]); d.contract = a[1] ? n(a[1]) : d.offer; if (!d.contract) throw new Error("Enter the contract price.");
        this.stage(d, "under_contract", "closer");
        for (const i of withPicks(closingChecklist("wholesaler", "MI"), { titleCompany: s.settings.title_company })) this.log(d, "closer", "followup", i.body, { key: `close:${d.id}:${i.key}`, due: s.day + i.dueInDays, done_at: null });
        return `Under contract at ${$(d.contract)}. Closer's checklist:\n` + this.tasks().filter((x) => x.d === d).map((x) => `  day ${x.e.due}: ${x.e.body}`).join("\n");
      }
      case "find-buyers": {
        const page = Number(a[0] ?? 1), today = dateOf(1), t = { zips: s.settings.markets, priceMin: null, priceMax: null };
        const l = buildBuyerProfiles(this.w.sales, today).filter((b) => b.active).map((b) => ({ b, f: buyerFit(b.box, t, today) })).sort((x, y) => y.f.score - x.f.score || y.b.buys12m - x.b.buys12m).slice(0, 50);
        return `${l.length} active buyers from county deed records, page ${page}\n` + l.slice((page - 1) * 12, page * 12).map(({ b, f }) => `${b.name} · fit ${f.score} · ${b.card}`).join("\n") + `\nResearch links: ${traceLinks("x").map((x) => x.label).join(", ")}. Add one with \`desk add-buyer NAME\`.`;
      }
      case "add-buyer": {
        const q = a.join(" ").toUpperCase(), b = buildBuyerProfiles(this.w.sales, dateOf(1)).find((x) => x.name === q);
        if (s.contacts.some((x) => x.name === q)) return "Already on your list.";
        if (!b) throw new Error("No buyer by that name in the county's sales.");
        s.contacts.push({ name: q, zips: [...new Set(b.purchases.map((p) => p.zip))], max: Math.max(...b.purchases.map((p) => p.price)), phone: this.s.buyersTalked[q]?.found ? this.buyer(q)?.phone ?? null : null, optedIn: false, notes: b.card, source: "county deed records" });
        return `${q} added to your buyers. No phone yet: find one with the research links.`;
      }
      case "buyers": return s.contacts.map((b) => `${b.name} · ${b.zips.join(", ")} · up to ${$(b.max)} · ${b.phone ?? "no phone"} · ${b.optedIn ? "TEXTS OK" : "no text OK"}`).join("\n") || "No buyers on your list yet. See `desk find-buyers`.";
      case "text-buyers": {
        const d = this.deal(a[0]), h = this.house(d);
        if (!["under_contract", "marketing"].includes(d.stage)) return "Text your buyers once the deal is under contract.";
        const price = a[1] ? n(a[1]) : (d.contract ?? 0) + (s.settings.min_fee ?? 10000), to = s.contacts.filter((b) => b.optedIn && b.phone && b.zips.includes(h.zip) && (b.max == null || b.max >= price));
        const body = buyerBlast({ address: h.address, zip: h.zip, sqft: h.sqft, arvLow: d.arvLow, arvHigh: d.arvHigh, rehab: d.rehab, price, link: "https://acqdesk.app/?d=your-deal-page" });
        if (!to.length) return `No opted-in buyer on your list fits this deal. The draft is ready for when one does:\n${body}`;
        this.spend(2 * to.length);
        for (const b of to) this.pitchBuyer(d, this.buyer(b.name)!, price, "text");
        if (d.stage === "under_contract") this.stage(d, "marketing", "closer");
        this.count("buyerTexts", to.length);
        return `Sent from your phone (in the app you can edit the text first) to ${to.length}: ${to.map((b) => b.name).join(", ")}\n${body}`;
      }
      case "buyer-found": {
        const d = this.deal(a[0]), v = n(a[a.length - 1]), name = a.slice(1, -1).join(" ").toUpperCase();
        if (!name) throw new Error("Enter your buyer and the price they're paying.");
        d.assign = v; d.assignedBuyer = name; this.stage(d, "assigned", "closer");
        this.log(d, "closer", "note", `Assigned to ${name} at ${$(v)}: your fee is ${$(v - (d.contract ?? 0))}. Title prepares the assignment.`);
        return d.events[d.events.length - 1].body;
      }
      case "closed": { const d = this.deal(a[0]); d.closedDay = s.day; this.stage(d, "closed", "closer"); return "Closed."; }
      case "dead": { const d = this.deal(a[0]); this.stage(d, "dead", "auditor"); return `${d.id} is off your pipeline.`; }
      case "note": { const d = this.deal(a[0]); this.log(d, "user", "note", a.slice(1).join(" ")); return "Saved."; }
      case "logcall": { const d = this.deal(a[0]); this.log(d, "logger", "call", a.slice(1).join(" ") || "Call"); return "Logged."; }
      case "messages": {
        const l = s.inbox.filter((m) => !m.read); for (const m of l) m.read = true;
        return l.map((m) => { const h = this.byId.get(m.house)!, d = s.deals.find((x) => x.house === m.house); return `Day ${m.day}, ${d?.id ?? "no deal"} ${h.address}: "${m.body}"\n  Envoy's draft: ${fallbackReply(m.body, "seller", { address: h.address, shareLink: null, askingPrice: null })}`; }).join("\n") || "No new messages.";
      }
      case "buybox": {
        for (const kv of a) {
          const [k, v] = kv.split("="), num = Number(v);
          const col = ({ percent: "buyer_percent_of_arv", fee: "min_fee", light: "rehab_light", medium: "rehab_medium", gut: "rehab_heavy", pricemin: "price_min", pricemax: "price_max", sqftmin: "sqft_min", sqftmax: "sqft_max" } as Record<string, keyof BuyBoxProfile>)[k];
          if (k === "zips") s.settings.markets = v.split(",").filter((z) => (ZIPS as readonly string[]).includes(z));
          else if (!col || !Number.isFinite(num)) throw new Error("Settings: percent, fee, light, medium, gut, pricemin, pricemax, sqftmin, sqftmax, zips. Example: desk buybox percent=75 fee=8000");
          else (s.settings as unknown as Record<string, unknown>)[col] = k === "percent" ? num / 100 : num;
        }
        if (a.length) {
          const box = boxFromProfile(s.settings);
          for (const l of Object.values(s.leads)) if (l.v) { const o = offerFromShared(l.v, box); Object.assign(l, { fits: o.fits, max: o.maxOffer, rehab: o.rehab, note: o.why }); }
          const open = s.deals.filter((d) => ["lead", "analyzing", "offer_sent"].includes(d.stage));
          for (const r of repriceSaved(open.map((d) => ({ id: d.id, arv_low: d.arvLow, rehab: d.rehab, max_offer: d.maxOffer, sqft: this.house(d).sqft, year_built: this.house(d).year, rehab_level: d.level, repair_bid: d.bid ?? null })), open.flatMap((d) => d.events.map((e) => ({ deal_id: d.id, kind: e.kind, body: e.body, created_at: e.created_at }))), s.settings))
            Object.assign(this.deal(r.id), { maxOffer: r.max_offer, ...(r.rehab != null ? { rehab: r.rehab } : {}) });
          this.fillPipeline();
        }
        const p = s.settings, fit = Object.values(s.leads).filter((l) => l.fits);
        return `Wholesaler · ${p.markets.join(", ")} · ${Math.round(Number(p.buyer_percent_of_arv) * 100)}% · fee ${$(p.min_fee)} · repairs per sq ft: light $${p.rehab_light}, medium $${p.rehab_medium}, full gut $${p.rehab_heavy}\n${fit.length} of ${Object.values(s.leads).filter((l) => l.v).length} valued leads fit.`;
      }
      case "title-company": s.settings.title_company = a.join(" "); return "Saved. Closer's checklist will name them.";
      default: return HELP;
    }
  }
  protected brief = "Morning brief: your agents start once you set up your ZIP codes (desk setup).";
  setBrief(b: string) { this.brief = b; }
  protected ceiling(d: Deal): number | null { const m = [...(currentApproval(d.events)?.body ?? "").matchAll(/\$([\d,]+)/g)].pop(); return m ? Number(m[1].replace(/,/g, "")) : null; }

  // ---------- the town ----------
  protected buyer = (name: string): Buyer | undefined => this.w.buyers.find((b) => b.name === name.toUpperCase());
  protected worth(b: Buyer, h: House) { return Math.floor(Math.min(b.cap, (b.pct * h.arv - b.repairShare * h.repairs) * between(this.r("worth", b.name, h.id), 0.92, 1.05)) / 500) * 500; }
  protected pitchBuyer(d: Deal, b: Buyer, price: number, how: "call" | "text"): string {
    const h = this.house(d), v = this.worth(b, h);
    if (!b.zips.includes(h.zip)) return `"Not my area. I buy in ${b.zips.join(" and ")}."`;
    const old = this.s.interest.find((i) => i.deal === d.id && i.buyer === b.name);
    if (old && old.state !== "out" && old.price <= price) return `"I'm already coming to see it."`;
    if (how === "text" && this.r("txt", b.name, d.id, this.s.day) > 0.6) return "";
    if (price <= v) {
      if (old) { old.price = price; old.state = "walk"; old.day = this.s.day + 2; } else this.s.interest.push({ deal: d.id, buyer: b.name, day: this.s.day + 1 + Math.floor(this.r("bw", b.name, d.id) * 3), price, state: "walk" });
      return `"At ${$(price)}? Let me walk it. I'll get back to you in a couple of days."`;
    }
    const say = v < 5000 ? `"Too rough for me at any price."` : v < price * 0.7 ? `"${$(price)}? No. You're way off on that one."` : `"I can't do ${$(price)}. If you can get to ${$(Math.floor((v * 0.94) / 500) * 500)}, call me."`;
    if (how === "text") this.s.lines.push(`Text from ${b.name} about ${d.id}: ${say}`);
    return say;
  }
  protected ownerGone(h: House) { return this.s.sold[h.id] != null && this.s.sold[h.id] <= this.s.day; }
  protected pickLine = (h: House, id: string) => { const l = this.s.deals.find((d) => d.house === h.id); if (!l) throw new Error(`No deal ${id}`); return l; };

  life(c: string, a: string[]): string {
    const s = this.s;
    switch (c) {
      case "wallet": return `${$(s.cash)} in the bank. Fees collected so far: ${$(s.earned)}. Living costs $70 a day.`;
      case "time": return `Day ${s.day} of 60, ${this.clock()}.`;
      case "journal": s.journal.push({ day: s.day, text: a.join(" ") }); return "Written down.";
      case "search": return a.map((id) => { const d = this.deal(id), h = this.house(d); if (s.researched[h.id]) return `${d.id}: you already looked. ${h.phone ?? "Nothing found."}`; this.spend(8); s.researched[h.id] = s.day; this.count("searches"); if (h.phone) this.count("numbersFound"); return `${d.id} ${h.owner.name}: ${h.phone ? `a number that may be theirs, ${h.phone}` : "no phone number"}${h.email ? `, and an email, ${h.email}` : ""}${h.owner.local && h.signals.some((x) => x !== "long_held") ? `. The mailing address is in town.` : ""}`; }).join("\n");
      case "dnc": return a.map((id) => { const d = this.deal(id), h = this.house(d); if (!h.phone || !s.researched[h.id]) return `${d.id}: no number to check.`; this.spend(3); this.count(h.dnc ? "numbersOnDnc" : "numbersClear"); return `${d.id} ${h.phone}: ${h.dnc ? "on the Do Not Call registry" : "not on the registry"}`; }).join("\n");
      case "call": {
        const d = this.deal(a[0]), h = this.house(d), t = this.talk(h.id);
        const p = d.parties.find((x) => x.role === "seller" && x.phone)?.phone ?? null;
        if (!p && !t.met) throw new Error("You have no number saved for this owner.");
        if (!t.met) { const g = callGate(p, [...d.events, ...this.dncNotes()]); if (!g.ok) return `AcqDesk won't open the call: ${g.why}.`; }
        if (t.stop) return "They asked you not to call again.";
        this.spend(t.met ? 6 : 4); this.count("dials");
        this.log(d, "logger", "call", "Called the owner");
        if (!t.met && !h.phoneRight) return "\"Wrong number.\"";
        if (!t.met && this.r("pick", h.id, s.day, s.min) > this.A.pickup[h.owner.kind]) return this.r("vm", h.id) < 0.5 ? "No answer. You left a voicemail." : "No answer.";
        return this.meet(d, h, t);
      }
      case "visit": {
        const d = this.deal(a[0]), h = this.house(d), t = this.talk(h.id);
        if (!h.owner.local) return "The owner's mailing address is out of town. Nobody to knock on.";
        this.spend(35); this.count("doorsKnocked");
        this.log(d, "logger", "call", "Knocked on the owner's door");
        if (h.owner.kind === "company") return "It's a mailbox store. Nobody here.";
        if (this.r("home", h.id, s.day) > 0.35) return "Nobody came to the door. You left a card.";
        return this.meet(d, h, t);
      }
      case "ask": {
        const { d, h, t } = this.line2(); this.spend(6); t.asked = true;
        if (h.seller === "no") return `"I'm keeping it. Thanks anyway."`;
        const ask = Math.round((h.floor * between(this.r("ask", h.id), 1.12, 1.4)) / 1000) * 1000;
        return `"${h.reason.replace(/^./, (x) => x.toUpperCase())}." It needs ${h.tier === "light" ? "some paint and small things" : h.tier === "medium" ? "a kitchen, floors, probably a furnace" : "everything: it's bad inside"}, they say. ${h.seller === "motivated" ? "They'd like it done soon." : "They're in no rush."} "I'd want around ${$(ask)}."${h.coOwner ? " Their brother is on the title too." : ""}${h.owed && this.r("tellowed", h.id) < 0.5 ? ` There are back taxes, about ${$(h.owed)}.` : ""} (${d.id})`;
      }
      case "say-offer": {
        const { d, h, t } = this.line2(); const v = Number(String(a[0]).replace(/[$,]/g, "")); if (!(v > 0)) throw new Error("Say a number.");
        this.spend(5); this.count("offersSaid");
        t.rounds++;
        const floor = Math.round((h.floor * (1 - t.cut - (t.walked ? 0.03 : 0) - (t.asked ? 0.02 : 0))) / 100) * 100;
        if (h.seller === "no") { t.patience -= 2; return `"${v >= h.floor ? "That's a lot, but no" : "No"}. It isn't for sale."`; }
        if (v >= floor) { t.agreed = v; this.count("sellerYes"); return `"${$(v)}... all right. ${t.walked ? "Send me the papers." : "Come see it first, then send me the papers."}"`; }
        t.patience -= v < floor * 0.55 ? 2 : 1;
        if (t.patience <= 0) { t.gone = this.r("gone", h.id, t.rounds) < 0.6; s.onCall = null; return `"We're too far apart. ${t.gone ? "Don't bother." : "Call me if you can do better."}"`; }
        t.cut = Math.min(0.06, t.cut + 0.02);
        return v < floor * 0.55 ? `"${$(v)}? That's an insult."` : `"I can't do ${$(v)}. I'd need ${$(Math.round((floor * between(this.r("ctr", h.id, t.rounds), 1.03, 1.15)) / 500) * 500)}."`;
      }
      case "bye": s.onCall = null; return "You hang up.";
      case "walk": {
        const d = this.deal(a[0]), h = this.house(d), t = this.talk(h.id);
        if (!t.met || h.seller === "no") return "You need the owner to let you in. Talk to them first.";
        this.spend(75); t.walked = s.day; this.count("walkthroughs");
        const est = Math.round((h.repairs * between(this.r("est", h.id), 0.87, 1.15)) / 500) * 500;
        return `You walk ${h.address} with the owner. It looks like ${h.tier === "light" ? "a light job" : h.tier === "medium" ? "a medium job" : "a full gut"}. Your contractor friend looks at the video and says about ${$(est)}. (On the desk: \`desk walked ${d.id}\`, then \`desk repairs ${d.id} ${h.tier === "heavy" ? "gut" : h.tier}\`, or \`desk bid ${d.id} ${est}\`.)`;
      }
      case "paper": {
        const d = this.deal(a[0]), h = this.house(d), t = this.talk(h.id);
        if (t.agreed == null) return "You have no price agreed with this owner.";
        if (!s.settings.title_company) return "You need a title company or attorney to write the purchase agreement. (`desk title-company NAME`; in town: Lakefront Title, Harbor Title.)";
        const fee = s.templates ? 0 : 250; this.pay(fee, "the attorney's contract forms"); s.templates = true; this.spend(20);
        s.paper.push({ house: h.id, ready: s.day + (fee ? 2 : 1) });
        return `${s.settings.title_company}'s attorney is writing it up at ${$(t.agreed)}${fee ? " ($250 the first time)" : ""}. Ready on day ${s.day + (fee ? 2 : 1)}.`;
      }
      case "sign": {
        const d = this.deal(a[0]), h = this.house(d), t = this.talk(h.id), p = s.paper.find((x) => x.house === h.id);
        if (!p || p.ready > s.day) return "The papers aren't ready.";
        if (this.ownerGone(h) || t.gone) return `"I sold it to somebody else last week. Sorry."`;
        if (!t.walked && this.r("nowalk", h.id) < 0.5) return `"You haven't even seen it. Come look first."`;
        if (h.coOwner && this.r("co", h.id, s.day) < 0.4) { this.spend(30); return `"My brother won't sign yet. Give it a few days."`; }
        this.pay(200, "the earnest money"); this.spend(50); t.signed = s.day; this.count("signed");
        d.parties.push({ role: "title", name: s.settings.title_company! });
        return `Signed at ${$(t.agreed)}. $200 earnest money is with title. You have 21 days to find a buyer or cancel. (On the desk: \`desk contract ${d.id} ${t.agreed}\`.)`;
      }
      case "letter": {
        const ids = a; this.pay(1.1 * ids.length, "printing and postage");
        for (const id of ids) { const d = this.deal(id), h = this.house(d); this.spend(3); this.count("letters"); s.mail.push({ house: h.id, day: s.day + 4 + Math.floor(this.r("ml", h.id, s.day) * 7), how: "letter", n: s.mail.filter((m) => m.house === h.id).length + 1 }); this.log(d, "logger", "note", "Mailed the owner a letter"); }
        return `${ids.length} letter${ids.length === 1 ? "" : "s"} in the mail (${$(1.1 * ids.length)}).`;
      }
      case "email": {
        const d = this.deal(a[0]), h = this.house(d);
        if (!h.email || !s.researched[h.id]) return "You don't have an email for this owner.";
        const q = sequenceState(d.events, { today: this.now() }); if (!q.next) return q.why; if (q.dueAt && q.dueAt > this.now()) return `The next one is due ${q.dueAt.toISOString().slice(0, 10)}.`;
        this.spend(4); this.count("emails"); this.log(d, "envoy", "email", sentLine(q.next)); s.mail.push({ house: h.id, day: s.day + 1, how: "email", n: q.next });
        return `Email ${q.next} of 4 sent to ${h.email}.`;
      }
      case "search-buyer": { const n = a.join(" ").toUpperCase(), b = this.buyer(n); if (!b) return "Nothing useful online."; this.spend(8); this.count("buyerSearches"); (s.buyersTalked[n] ??= { met: false, found: false }).found = !!b.phone; const k = s.contacts.find((x) => x.name === n); if (k) k.phone = b.phone; return b.phone ? `${n}: ${b.phone}` : `${n}: a registered agent's office and no phone.`; }
      case "call-buyer": {
        const price = /^\$?[\d,]+$/.test(a[a.length - 1]) ? Number(a.pop()!.replace(/[$,]/g, "")) : null, id = /^D\d+$/i.test(a[a.length - 1] ?? "") ? a.pop()! : null, n = a.join(" ").toUpperCase(), b = this.buyer(n);
        if (!b || !s.buyersTalked[n]?.found || !b.phone) return "You have no number for them.";
        this.spend(6); this.count("buyerCalls");
        if (this.r("bp", n, s.day, s.min) > (s.buyersTalked[n].met ? 0.8 : this.A.buyerPickup)) return "No answer.";
        s.buyersTalked[n].met = true;
        const k = s.contacts.find((x) => x.name === n);
        if (id && price) { const d = this.deal(id); if (!this.talk(d.house).signed) return `"Call me when you have it under contract."`; return `${n}: ${this.pitchBuyer(d, b, price, "call")}`; }
        if (k) { k.zips = b.zips; k.max = b.cap; if (b.optIn) k.optedIn = true; }
        return `${n}: "I ${b.kind === "flip" ? "flip" : "buy rentals"} in ${b.zips.join(" and ")}, up to about ${$(b.cap)}. ${b.optIn ? "Sure, text me deals." : "Call me, don't text."}"${k ? "" : " (They aren't on your buyer list in AcqDesk.)"}`;
      }
      case "assign": {
        const d = this.deal(a[0]), n = a.slice(1).join(" ").toUpperCase(), i = s.interest.find((x) => x.deal === d.id && x.buyer === n && x.state === "in");
        if (!i) return "That buyer hasn't said yes.";
        if (s.closings.some((c) => c.deal === d.id)) return "It's already assigned.";
        this.spend(40); this.count("assigned");
        const trouble = this.r("title", d.id) < this.A.titleTrouble;
        s.closings.push({ deal: d.id, buyer: n, price: i.price, readyDay: s.day + 9 + Math.floor(this.r("cl", d.id) * 9) + (trouble ? 14 : 0), trouble, told: false });
        return `${n} signs the assignment at ${$(i.price)} and puts a deposit with title. (On the desk: \`desk buyer-found ${d.id} "${n}" ${i.price}\`.)`;
      }
      case "sleep": { const k = Math.min(7, Math.max(1, Number(a[0] ?? 1))); const out: string[] = []; for (let i = 0; i < k && !s.over; i++) { out.push(this.night()); if (s.inbox.some((m) => !m.read && m.day === s.day) || s.lines.length) break; } return out.join("\n"); }
      default: return HELP;
    }
  }
  clock = () => `${((Math.floor(this.s.min / 60) + 11) % 12) + 1}:${String(this.s.min % 60).padStart(2, "0")} ${this.s.min >= 720 ? "PM" : "AM"}`;
  protected line2() { const id = this.s.onCall; if (!id) throw new Error("You aren't talking to an owner. Call or visit one first."); const h = this.byId.get(id)!; return { h, d: this.pickLine(h, id), t: this.talk(id) }; }
  protected meet(d: Deal, h: House, t: Talk): string {
    if (this.ownerGone(h)) { this.stageIf(d); return `"I already sold it."`; }
    if (t.gone) return `"I told you, no."`;
    if (!t.met) this.count("ownersReached"); t.met = true; this.s.onCall = h.id; if (t.patience <= 0) t.patience = 1;
    if (h.seller === "no") { t.stop = this.r("stop", h.id) < 0.35; return t.stop ? `"Not interested. Take me off your list."` : `"I'm not looking to sell."`; }
    return `The owner of ${h.address} is ${h.seller === "motivated" ? "listening" : "polite but careful"}. "What did you have in mind?" (life ask, life say-offer AMOUNT, life bye)`;
  }
  protected stageIf(d: Deal) { this.log(d, "user", "note", "The owner says it's sold"); }

  /** One night: living costs, the town moves on, and the agents work. */
  protected night(): string {
    const s = this.s, A = this.A; s.onCall = null; s.day++; s.min = START; s.cash -= 70;
    const news: string[] = s.lines.splice(0);
    for (const h of scoutLeads(this.w)) if (s.sold[h.id] == null && !s.talks[h.id]?.signed && this.r("comp", h.id, s.day) < A.soldToSomeoneElse[h.seller]) s.sold[h.id] = s.day;
    for (const m of s.mail.filter((x) => x.day === s.day)) {
      const h = this.byId.get(m.house)!, t = this.talk(h.id), p = m.how === "letter" ? A.letterReply[h.seller] : A.emailReply[h.seller];
      if (t.met || this.ownerGone(h) || this.r("reply", h.id, m.how, m.n) > p / Math.sqrt(m.n)) continue;
      t.met = true; this.count("ownersWroteBack");
      s.inbox.push({ day: s.day, house: h.id, read: false, body: h.seller === "no" ? "Got your letter. Not selling, please don't write again." : "Got your letter about my house. What would you pay for it?" });
    }
    for (const i of s.interest.filter((x) => x.state === "walk" && x.day <= s.day)) {
      const b = this.buyer(i.buyer)!, d = this.deal(i.deal); if (s.closings.some((c) => c.deal === i.deal) || d.stage === "dead") { i.state = "out"; continue; }
      i.state = this.r("yes", b.name, i.deal, i.price) < 0.78 ? "in" : "out";
      news.push(i.state === "in" ? `${b.name} walked ${i.deal}: "I'll take it at ${$(i.price)}." (life assign ${i.deal} ${b.name})` : `${b.name} walked ${i.deal} and passed.`);
    }
    for (const d of s.deals) {
      const t = s.talks[d.house]; if (!t?.signed) continue;
      const has = s.closings.find((c) => c.deal === d.id);
      if (!has && s.day - t.signed === 21) { t.signed = null; t.agreed = null; news.push(`Your 21 days on ${d.id} are up and you had no buyer. The contract is off; title returns your $200.`); s.cash += 200; this.count("contractsLost"); }
    }
    for (const c of [...s.closings]) {
      const d = this.deal(c.deal), t = this.talk(d.house);
      if (c.trouble && !c.told && s.day >= c.readyDay - 14) { c.told = true; news.push(`Title on ${d.id}: an old lien turned up. It adds about two weeks.`); }
      if (s.day < c.readyDay || !t.signed) continue;
      s.closings = s.closings.filter((x) => x !== c);
      if (this.r("bf", d.id, c.buyer) < A.buyerFallsThrough) { news.push(`${c.buyer} backed out of ${d.id} before closing.`); s.interest = s.interest.filter((i) => !(i.deal === d.id && i.buyer === c.buyer)); t.signed = s.day - 14; this.count("buyersLost"); continue; }
      if (this.r("sb", d.id) < A.sellerBacksOut) { news.push(`The seller of ${d.id} refuses to close. The deal is off.`); t.signed = null; t.gone = true; this.count("sellersLost"); continue; }
      const fee = c.price - (t.agreed ?? 0); s.cash += fee + 200; s.earned += fee; this.count("closed"); t.signed = null;
      news.push(`CLOSED: ${d.id}. Title wired you ${$(fee)}. (On the desk: \`desk closed ${d.id}\`.)`);
    }
    if (s.settings.markets.length) {
      const g = this.agents(15); this.remind();
      this.brief = morningBrief({ pricer: g.priced }, g.found, g.fits, this.tasks().filter((x) => (x.e.due ?? 0) <= s.day).length, s.inbox.filter((m) => !m.read).length);
    }
    if (s.day > LAST_DAY) s.over = true;
    const inbox = s.inbox.filter((m) => m.day === s.day && !m.read).length;
    return [`--- Day ${Math.min(s.day, 61)}, ${dateOf(s.day).toUTCString().slice(0, 11)} · ${$(s.cash)} in the bank ---`, ...news, inbox ? `${inbox} new message${inbox === 1 ? "" : "s"} (desk messages).` : "", s.over ? "The 60 days are over." : ""].filter(Boolean).join("\n");
  }
  run(line: string[]): string {
    const [who, c, ...a] = line;
    if (this.s.over && !["wallet", "journal"].includes(c)) return "The 60 days are over.";
    try { return who === "desk" ? this.desk(c, a) : who === "life" ? this.life(c, a) : HELP; } catch (e) { return e instanceof Error ? e.message : String(e); }
  }
  get briefText() { return this.brief; }
}

export const HELP = `desk: AcqDesk, your software
  setup ZIP...            today                 tasks | done D1        deals [stage] [offer] [page]   leads [page]
  deal D1                 analyze ADDRESS       owner D1 (find them)   script D1                      emails D1
  bid D1 AMOUNT (your contractor's bid)  savenumber D1 "PHONE" SOURCE                  dnc-clear D1 | dnc-listed D1                          logcall D1 TEXT | note D1 TEXT
  walked D1               repairs D1 light|medium|gut                  approve D1                     offer D1 AMOUNT [anyway]
  contract D1 AMOUNT      title-company NAME    text-buyers D1 [PRICE] buyer-found D1 "NAME" PRICE    closed D1 | dead D1
  find-buyers [page]      add-buyer NAME        buyers                 messages                       buybox [percent=70 fee=10000 light=25 medium=40 gut=60 ...]
life: everything else
  time | wallet           search D1 D2.. (look the owner up online)    dnc D1 D2.. (check the Do Not Call registry)
  call D1                 visit D1 (knock)      ask | say-offer AMOUNT | bye (while you're talking to an owner)
  walk D1 (see the house) letter D1 D2..        email D1
  paper D1 (have the contract written)          sign D1 (meet the owner and sign)
  search-buyer NAME       call-buyer NAME [D1 PRICE]                   assign D1 NAME
  journal TEXT            sleep [days]`;
