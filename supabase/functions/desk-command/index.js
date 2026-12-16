// packages/engine/src/access.ts
function signedInUserId(claims) {
  if (!claims) return null;
  if (claims.role !== "authenticated") return null;
  const sub = (claims.sub ?? "").trim();
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(sub)) return null;
  return sub;
}

// supabase/functions/_shared/db.ts
var env = (k) => (typeof Deno !== "undefined" ? Deno.env.get(k) : void 0) ?? "";
var base = () => `${env("SUPABASE_URL")}/rest/v1`;
var headers = (extra = {}) => {
  const key = env("SUPABASE_SERVICE_ROLE_KEY");
  return { apikey: key, Authorization: `Bearer ${key}`, "Content-Type": "application/json", ...extra };
};
async function select(path) {
  const r = await fetch(`${base()}/${path}`, { headers: headers(), signal: AbortSignal.timeout(8e3) });
  if (!r.ok) throw new Error(`db select ${path.split("?")[0]}: ${r.status} ${await r.text()}`);
  return await r.json();
}
async function insert(table, rows, opts = {}) {
  const prefer = [opts.returning === false ? "return=minimal" : "return=representation"];
  if (opts.upsert) prefer.push("resolution=merge-duplicates");
  const q = opts.upsert ? `?on_conflict=${opts.upsert}` : "";
  const r = await fetch(`${base()}/${table}${q}`, { method: "POST", headers: headers({ Prefer: prefer.join(",") }), body: JSON.stringify(rows), signal: AbortSignal.timeout(8e3) });
  if (!r.ok) throw new Error(`db insert ${table}: ${r.status} ${await r.text()}`);
  return opts.returning === false ? [] : await r.json();
}
async function update(table, filter, patch) {
  const r = await fetch(`${base()}/${table}?${filter}`, { method: "PATCH", headers: headers({ Prefer: "return=minimal" }), body: JSON.stringify(patch), signal: AbortSignal.timeout(8e3) });
  if (!r.ok) throw new Error(`db update ${table}: ${r.status} ${await r.text()}`);
}
async function rpc(fn, args) {
  const r = await fetch(`${base()}/rpc/${fn}`, { method: "POST", headers: headers(), body: JSON.stringify(args), signal: AbortSignal.timeout(8e3) });
  if (!r.ok) throw new Error(`db rpc ${fn}: ${r.status} ${await r.text()}`);
  const text = await r.text();
  return text ? JSON.parse(text) : null;
}
var hasAccess = (userId) => rpc("has_agent_access", { uid: userId });
var eq = (v) => `eq.${encodeURIComponent(v)}`;

// supabase/functions/_shared/auth.ts
function userIdFrom(req) {
  const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
  const part = token.split(".")[1];
  if (!part) return null;
  try {
    const json2 = atob(part.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(part.length / 4) * 4, "="));
    return signedInUserId(JSON.parse(json2));
  } catch {
    return null;
  }
}
async function deskIdFrom(req) {
  const userId = userIdFrom(req);
  if (!userId) return null;
  let deskId = userId;
  try {
    const owner = await rpc("desk_owner_of", { p_user: userId });
    deskId = owner || userId;
  } catch (e) {
    if (!/desk_owner_of|PGRST202|404/.test(String(e))) console.error("desk_owner_of failed", String(e));
  }
  let role = deskId === userId ? "owner" : "acquisitions";
  if (deskId !== userId) {
    try {
      const r = await rpc("desk_role_of", { p_user: userId });
      if (r === "viewer" || r === "acquisitions") role = r;
    } catch (e) {
      if (!/desk_role_of|PGRST202|404/.test(String(e))) console.error("desk_role_of failed", String(e));
    }
  }
  return { userId, deskId, role };
}
function viewerRefusal(who) {
  if (who?.role !== "viewer") return null;
  return new Response(JSON.stringify({ error: "You have view-only access to this desk. Ask the owner to make you Acquisitions." }), {
    status: 403,
    headers: {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
      "Access-Control-Allow-Methods": "POST, OPTIONS",
      "Content-Type": "application/json"
    }
  });
}

// packages/engine/src/valuation.ts
var VALUE_DEFAULTS = {
  monthsBack: 12,
  k: 8,
  maxMiles: 1,
  tierMiles: 1.5,
  sizeBand: 0.4,
  sizeElasticity: 0.4,
  lowPercentile: 0.25,
  highPercentile: 0.5,
  comps: "flips-first",
  flipRatio: 1.6,
  flipMinGain: 3e4,
  flipMinGainPerSqft: 20,
  lowCushion: 0.1,
  minComps: 3,
  maxSpread: 1.6,
  factsWeight: 1,
  permits: false,
  // off until permits match sales reliably (Detroit 3%, Chicago by location only); RE-Bench: neutral to slightly worse
  timeAdjust: true
};

// packages/engine/src/agents.ts
function dealUpside(d, mode) {
  if (mode === "wholesaler") {
    if (d.price == null) return null;
    if (d.buyerPrice != null) return { label: "Assignment fee", amount: d.buyerPrice - d.price };
    if (d.arvLow == null) return null;
    const buyer = Math.floor((d.arvLow * (d.pct || 0.7) - (d.rehab ?? 0)) / 100) * 100;
    return { label: "Projected fee", amount: buyer - d.price };
  }
  if (d.arvLow == null || d.price == null) return null;
  if (mode === "homebuyer") {
    const room = d.arvLow - (d.rehab ?? 0) - d.price;
    return { label: room >= 0 ? "Under fair value by" : "Over fair value by", amount: Math.abs(room) };
  }
  const line = Math.floor((d.arvLow * (d.pct || 0.7) - (d.rehab ?? 0)) / 100) * 100;
  return { label: "Projected profit", amount: line - d.price };
}
function analystVerdict(n) {
  const comps2 = n.comps ?? 0;
  if (!comps2) return { verdict: "VERIFY", why: "No renovated county sales to value it from yet" };
  if (n.maxOffer != null && n.maxOffer <= 0) return { verdict: "PASS", why: "Repairs eat the whole value at your numbers" };
  if (comps2 < 3) return { verdict: "VERIFY", why: `Only ${comps2} renovated county sale${comps2 === 1 ? "" : "s"} nearby; walk it or get photos before you offer` };
  if (n.spread != null && n.spread > VALUE_DEFAULTS.maxSpread)
    return { verdict: "VERIFY", why: `The ${comps2} nearby renovated sales disagree (the top quarter sold for ${n.spread.toFixed(1)}x the bottom quarter per sq ft); walk it or get photos before you offer` };
  return { verdict: "GO", why: `${comps2} renovated county sales back the value` };
}

// packages/engine/src/commands.ts
var YES_WINDOW_MS = 10 * 60 * 1e3;
var COMMAND_HELP = 'Try: "my deals today", "pipeline", "run my agents", "tell me about 1185 Seward", "approve 1185 Seward", or "note 1185 Seward: owner wants 30 days".';
var clean = (s) => s.toLowerCase().replace(/[’']/g, "").replace(/[^a-z0-9#:,\- ]+/g, " ").replace(/\s+/g, " ").trim();
function parseCommand(raw) {
  const t = clean(raw ?? "");
  if (!t) return { kind: "unknown" };
  const bare = t.replace(/[,.:\-]+/g, " ").replace(/\s+/g, " ").trim();
  if (/^(yes|yes please|yep|yeah|y|confirm|confirmed|do it|approve it|go ahead)$/.test(bare)) return { kind: "yes" };
  if (/^(no|nope|n|cancel|cancel that|never ?mind|dont)$/.test(bare)) return { kind: "no" };
  if (/^(bye|goodbye|good bye|thats all|that is all|hang up|im done|done|thanks bye|thank you bye)$/.test(bare)) return { kind: "bye" };
  if (/^(help|commands|what can you do|what can i say|menu)\b/.test(bare)) return { kind: "help" };
  const note = t.match(/^(?:add (?:a )?)?note(?: on| for| to)? (.+?)\s*[:\-,]\s*(.+)$/);
  if (note) return { kind: "note", q: note[1].trim(), text: note[2].trim() };
  const approve = bare.match(/^approve(?: the)?(?: max)?(?: offer)?(?: on| for)? (.+)$/);
  if (approve && approve[1] !== "it") return { kind: "approve", q: approve[1].trim() };
  if (/\b(run|start|wake)( up)?( my| the)? (agents|scout|desk)\b|\bgo to work\b|\bfind (me )?(new |more )?leads\b/.test(bare)) return { kind: "run" };
  if (/\b(3|three) deals\b|\b(my )?deals (for )?today\b|\bwhat should i work( on)?\b|\btodays deals\b|^today$/.test(bare)) return { kind: "today" };
  if (/\b(pipeline|how many (deals|leads)|my numbers|status report|stats)\b|^status$/.test(bare)) return { kind: "pipeline" };
  const about = bare.match(/^(?:tell me about|what about|how is|hows|status of|look up|pull up|open|deal|show me) (.+)$/);
  if (about) return { kind: "deal", q: about[1].trim() };
  if (/^\d+ [a-z]/.test(bare)) return { kind: "deal", q: bare };
  return { kind: "unknown" };
}
var norm = (s) => clean(s).replace(/[,#:\-]/g, " ").replace(/\s+/g, " ").trim();
var STREET_WORDS = /* @__PURE__ */ new Set(["st", "street", "ave", "avenue", "rd", "road", "dr", "drive", "blvd", "ct", "court", "ln", "lane", "pl", "place", "way", "detroit", "mi", "michigan", "the", "on", "at"]);
function matchDeal(q, deals) {
  const words = norm(q).split(" ").filter(Boolean);
  const num = words.find((w) => /^\d+$/.test(w));
  const street = words.filter((w) => !/^\d+$/.test(w) && !STREET_WORDS.has(w) && w.length > 1);
  if (!num && !street.length) return { match: null, options: [] };
  const hits = deals.filter((d) => {
    const a = norm(d.address).split(" ");
    if (num && a[0] !== num) return false;
    return street.every((w) => a.some((x) => x === w || x.startsWith(w)));
  });
  if (hits.length === 1) return { match: hits[0], options: [] };
  return { match: null, options: hits.slice(0, 3) };
}
function approvalCheck(f) {
  if (!["lead", "analyzing"].includes(f.stage)) return { ok: false, why: "Its max offer can only be approved while it's a Lead or Analyzing" };
  if (f.alreadyApproved) return { ok: false, why: "Its max offer is already approved" };
  if (f.maxOffer == null) return { ok: false, why: "Analyst hasn't valued it yet" };
  const v = analystVerdict({ comps: f.comps, maxOffer: f.maxOffer });
  if (v.verdict !== "GO") return { ok: false, why: `Analyst says ${v.verdict}: ${v.why}. Approve it in the app after you've checked it` };
  return { ok: true };
}
var money = (n) => n == null ? "not valued yet" : "$" + Math.round(n).toLocaleString("en-US");
var STAGES = {
  lead: "Lead",
  analyzing: "Analyzing",
  offer_sent: "Offer sent",
  under_contract: "Under contract",
  marketing: "Marketing",
  assigned: "Assigned",
  at_title: "At title",
  closed: "Closed",
  dead: "Dead"
};
var stageName = (s) => STAGES[s] ?? s;
function pipelineLine(counts) {
  const order = ["lead", "analyzing", "offer_sent", "under_contract", "marketing", "assigned", "at_title", "closed"];
  const parts = order.filter((s) => counts[s]).map((s) => `${stageName(s)}, ${counts[s].toLocaleString("en-US")}`);
  return parts.length ? `Your pipeline: ${parts.join("; ")}.` : "Your pipeline is empty. Your agents add deals that fit your buy box.";
}

// packages/engine/src/focus.ts
var FOCUS_STAGES = ["lead", "analyzing", "offer_sent"];
function pickFocus(deals, workedToday, n = 3) {
  if (n <= 0) return { picks: [], worked: 0 };
  const open = deals.filter((d) => d.stage !== "closed" && d.stage !== "dead");
  const stageRank = (s) => Math.max(0, FOCUS_STAGES.indexOf(s));
  const byValue = (a, b) => stageRank(b.stage) - stageRank(a.stage) || (b.upside ?? 0) - (a.upside ?? 0) || (b.maxOffer ?? 0) - (a.maxOffer ?? 0) || String(b.updatedAt ?? "").localeCompare(String(a.updatedAt ?? "")) || a.id.localeCompare(b.id);
  const worked = open.filter((d) => workedToday.has(d.id)).sort(byValue).slice(0, n);
  const fill = open.filter((d) => !workedToday.has(d.id) && FOCUS_STAGES.includes(d.stage) && (d.upside ?? 0) > 0).sort(byValue).slice(0, n - worked.length);
  return { picks: [...worked, ...fill], worked: worked.length };
}

// supabase/functions/_shared/inbound.ts
function later(p) {
  const rt = globalThis.EdgeRuntime;
  const safe = p.catch((e) => console.error("background job failed", e instanceof Error ? e.message : String(e)));
  if (rt?.waitUntil) rt.waitUntil(safe);
  return safe;
}

// supabase/functions/_shared/commands.ts
var OPEN = "stage=in.(lead,analyzing,offer_sent,under_contract,marketing,assigned,at_title)";
var DEAL_COLS = "id,address,stage,arv_low,rehab,max_offer,offer_price,updated_at";
async function profileOf(userId) {
  return (await select(`profiles?id=${eq(userId)}&select=mode,buyer_percent_of_arv`))[0] ?? null;
}
async function openDeals(userId) {
  return await select(`deals?user_id=${eq(userId)}&${OPEN}&select=${DEAL_COLS}&order=updated_at.desc&limit=5000`);
}
async function oneDeal(userId, id) {
  return (await select(`deals?user_id=${eq(userId)}&id=${eq(id)}&select=${DEAL_COLS},answer`))[0] ?? null;
}
async function approvedAlready(userId, dealId) {
  const e = await select(`deal_events?user_id=${eq(userId)}&deal_id=${eq(dealId)}&kind=eq.offer&body=like.Max%20offer%20approved*&select=id&limit=1`);
  return e.length > 0;
}
var comps = (d) => d.answer ? d.answer.valuation?.renovatedComps?.length ?? 0 : null;
async function find(userId, q) {
  const { match, options } = matchDeal(q, await openDeals(userId));
  if (match) return { deal: match };
  if (options.length) return { deal: null, reply: `Which one: ${options.map((d) => d.address).join(", or ")}? Say the house number and street.` };
  return { deal: null, reply: `I couldn't find "${q}" in your open deals. Say the house number and street, like "1185 Seward".` };
}
async function today(userId) {
  const p = await profileOf(userId);
  const mode = p?.mode ?? "investor";
  const deals = (await openDeals(userId)).map((d) => ({
    ...d,
    upside: dealUpside({ arvLow: d.arv_low, rehab: d.rehab, price: d.offer_price ?? d.max_offer, pct: p?.buyer_percent_of_arv }, mode)?.amount ?? null,
    updatedAt: d.updated_at
  }));
  const { picks } = pickFocus(deals, /* @__PURE__ */ new Set());
  if (!picks.length) return "No deals to work today yet. Your agents add deals that fit your buy box as they find them.";
  return `Your ${picks.length === 1 ? "deal" : `${picks.length} deals`} today: ${picks.map((d, i) => `${i + 1}, ${d.address}, ${stageName(d.stage)}, max offer ${money(d.max_offer)}`).join(". ")}.`;
}
async function pipeline(userId) {
  const rows = await select(`deals?user_id=${eq(userId)}&${OPEN.replace(")", ",closed)")}&select=stage&limit=20000`);
  const counts = {};
  for (const r of rows) counts[r.stage] = (counts[r.stage] ?? 0) + 1;
  return pipelineLine(counts);
}
async function runAgents(userId) {
  if (!await hasAccess(userId)) return "Your agents work for subscribed accounts. Subscribe at acqdesk.app to switch them on.";
  const [last] = await select(`agent_runs?user_id=${eq(userId)}&select=started_at,finished_at&order=started_at.desc&limit=1`);
  const since = last ? Date.now() - Date.parse(last.started_at) : Infinity;
  if (since < 12e4 || last && !last.finished_at && since < 18e4) return "Your agents are already working. Their results land in the log as they come in.";
  await update("profiles", `id=${eq(userId)}`, { agents_ran_at: (/* @__PURE__ */ new Date()).toISOString() });
  later(
    fetch(`${env("SUPABASE_URL")}/functions/v1/agents`, {
      method: "POST",
      headers: { Authorization: `Bearer ${env("SUPABASE_SERVICE_ROLE_KEY")}`, "Content-Type": "application/json" },
      body: JSON.stringify({ action: "user", id: userId }),
      signal: AbortSignal.timeout(14e4)
    }).catch(() => null)
  );
  return "On it. Scout, Analyst and the rest are running now. New leads and deals show up in a couple of minutes.";
}
async function dealLine(userId, q) {
  const f = await find(userId, q);
  if (!f.deal) return f.reply;
  const d = await oneDeal(userId, f.deal.id);
  const ok = await approvedAlready(userId, d.id);
  const tasks = await select(`deal_events?user_id=${eq(userId)}&deal_id=${eq(d.id)}&kind=eq.followup&done_at=is.null&select=body&order=due_at&limit=1`);
  return [
    `${d.address}: ${stageName(d.stage)}.`,
    d.arv_low != null ? `Fixed-up value ${money(d.arv_low)}, repairs ${money(d.rehab)}, max offer ${money(d.max_offer)}${ok ? ", approved" : ""}.` : "Analyst hasn't valued it yet.",
    tasks[0] ? `Next: ${tasks[0].body.replace(/\s*\(mails to [^)]*\)/gi, "")}.` : ""
  ].filter(Boolean).join(" ");
}
async function askApproval(userId, q, channel) {
  const f = await find(userId, q);
  if (!f.deal) return { reply: f.reply };
  const d = await oneDeal(userId, f.deal.id);
  const check = approvalCheck({ stage: d.stage, maxOffer: d.max_offer, comps: comps(d), alreadyApproved: await approvedAlready(userId, d.id) });
  if (!check.ok) return { reply: `${d.address}: ${check.why}.` };
  const how = channel === "app" ? "Tap YES" : "Say or text YES";
  return {
    reply: `Approve the max offer of ${money(d.max_offer)} on ${d.address}? ${how} within 10 minutes. This only sets your ceiling: no offer goes to anyone until you make it.`,
    action: { type: "approve", deal_id: d.id, amount: d.max_offer, address: d.address }
  };
}
async function confirm(userId, channel) {
  const [p] = await select(`agent_commands?user_id=${eq(userId)}&status=eq.awaiting_yes&select=id,status,action,expires_at&order=created_at.desc&limit=1`);
  if (!p || !p.action) return "There's nothing waiting for a yes.";
  if (!p.expires_at || Date.parse(p.expires_at) < Date.now()) {
    await update("agent_commands", `id=${eq(p.id)}`, { status: "expired" });
    return "That approval timed out. Ask again if you still want it.";
  }
  const a = p.action;
  const d = await oneDeal(userId, a.deal_id);
  const check = d ? approvalCheck({ stage: d.stage, maxOffer: d.max_offer, comps: comps(d), alreadyApproved: await approvedAlready(userId, d.id) }) : { ok: false, why: "That deal is gone" };
  if (!d || !check.ok || d.max_offer !== a.amount) {
    await update("agent_commands", `id=${eq(p.id)}`, { status: "cancelled" });
    return `Not approved: ${!d ? "that deal is gone" : !check.ok ? check.why : "its max offer changed since you asked"}. Ask again to see the new number.`;
  }
  const how = channel === "app" ? "from the Talk panel" : channel === "voice" ? "by voice from your phone" : "by text from your phone";
  await insert("deal_events", { user_id: userId, deal_id: d.id, kind: "offer", agent: "offer", body: `Max offer approved: ${money(a.amount)} (YES ${how})` }, { returning: false });
  await update("agent_commands", `id=${eq(p.id)}`, { status: "done" });
  return `Approved. ${d.address} has a max offer of ${money(a.amount)}. Make the offer by phone when you're ready, never above that.`;
}
async function cancel(userId) {
  const [p] = await select(`agent_commands?user_id=${eq(userId)}&status=eq.awaiting_yes&select=id,status,action,expires_at&order=created_at.desc&limit=1`);
  if (!p) return "Nothing to cancel.";
  await update("agent_commands", `id=${eq(p.id)}`, { status: "cancelled" });
  return "Cancelled. Nothing was approved.";
}
async function addNote(userId, q, text, channel) {
  const f = await find(userId, q);
  if (!f.deal) return f.reply;
  await insert("deal_events", { user_id: userId, deal_id: f.deal.id, kind: "note", agent: "logger", body: `${text.slice(0, 1e3)} (${channel === "app" ? "from the Talk panel" : channel === "voice" ? "by voice" : "by text"})` }, { returning: false });
  return `Noted on ${f.deal.address}.`;
}
async function runCommand(userId, channel, text, providerId = null) {
  const body = (text ?? "").trim().slice(0, 500);
  const intent = parseCommand(body);
  let reply = "";
  let action;
  try {
    switch (intent.kind) {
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
      default:
        reply = `I didn't catch that. ${COMMAND_HELP}`;
    }
  } catch (e) {
    console.error("command failed", intent.kind, e instanceof Error ? e.message : String(e));
    reply = "Something went wrong on my side. Try again in a minute.";
    action = void 0;
  }
  if (body) {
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
        provider_id: providerId
      },
      { returning: false }
    ).catch((e) => console.error("command not saved", e instanceof Error ? e.message : String(e)));
  }
  return { reply, awaitingYes: !!action, bye: intent.kind === "bye" };
}

// supabase/functions/desk-command/handler.ts
var CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS"
};
var json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });
async function handle(req) {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "Send a POST." }, 405);
  const who = await deskIdFrom(req);
  if (!who) return json({ error: "Sign in again to talk to your agents." }, 401);
  const viewOnly = viewerRefusal(who);
  if (viewOnly) return viewOnly;
  const userId = who.deskId;
  let b = {};
  try {
    b = await req.json();
  } catch {
    return json({ error: "Send JSON." }, 400);
  }
  const text = String(b.text ?? "").trim();
  if (!text) return json({ error: "Say what you want your agents to do." }, 400);
  try {
    const minuteAgo = new Date(Date.now() - 6e4).toISOString();
    const recent = await select(`agent_commands?user_id=${eq(userId)}&created_at=gt.${minuteAgo}&select=id&limit=21`);
    if (recent.length >= 20) return json({ error: "That's a lot of orders in a minute. Give it a moment." }, 429);
    return json(await runCommand(userId, "app", text));
  } catch (e) {
    console.error("desk-command failed", e instanceof Error ? e.message : String(e));
    return json({ error: "Your agents didn't answer. Try again in a moment." }, 500);
  }
}

// supabase/functions/desk-command/entry.ts
globalThis.Deno.serve(handle);
