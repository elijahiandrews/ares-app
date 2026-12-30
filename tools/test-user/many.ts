// The same 60 days in many different towns, with a plain rule-following user, to tell luck from the product.
//   npx tsx tools/test-user/many.ts [towns=30]
// The rules: work deals in the order the desk gives them, never offer above the approved max offer, always walk before
// changing repairs. `variants` change one thing at a time. The user only acts on what the desk and the town said.
import { Game, type Deal } from "./game";
import { ASSUME, makeWorld, type Assume } from "./world";

interface Variant { name: string; box?: string[]; A?: Partial<Assume>; order?: "desk" | "offer"; fee?: number; noBid?: boolean; skipUnseen?: boolean }
export function play(seed: number, v: Variant) {
  const A = { ...ASSUME, ...v.A } as Assume;
  const g = new Game(Game.fresh(seed), A, makeWorld(seed, A)), s = g.s;
  const desk = (...a: string[]) => g.run(["desk", ...a]), life = (...a: string[]) => g.run(["life", ...a]);
  const room = (m: number) => s.min + m <= 1110;
  desk("setup", "48291", "48292", "48293"); desk("title-company", "Lakefront Title");
  if (v.box) desk("buybox", ...v.box);
  const names = [1, 2].flatMap((p) => desk("find-buyers", String(p)).split("\n").slice(1, 13).map((l) => l.split(" · ")[0]));
  for (const n of names) if (room(20)) { desk("add-buyer", n); life("search-buyer", n); }
  const tries = new Map<string, number>(), met = new Set<string>(), done = new Set<string>();
  const haggle = (d: Deal) => {
    if (!/life say-offer/.test(lastTalk)) return;
    met.add(d.id);
    // hear their price first; a number far under it only ends the talk, so see the house before saying one
    const wants = Number((life("ask").match(/around \$([\d,]+)/)?.[1] ?? "0").replace(/,/g, ""));
    desk("approve", d.id);
    const cap = () => { const m = desk("script", d.id).match(/approved max offer \(\$([\d,]+)\)/); return m ? Number(m[1].replace(/,/g, "")) : 0; };
    const bid = () => { const top = cap(); for (const f of [0.7, 0.85, 1]) { if (top <= 0) return; const r = life("say-offer", String(Math.floor(top * f))); if (/all right/.test(r)) return; if (/too far apart|isn't for sale|aren't talking/.test(r)) return; } };
    if (cap() > 0 && cap() >= wants * 0.7) bid();
    if (s.talks[d.house].agreed == null && s.onCall) {
      life("bye");
      const w = life("walk", d.id), cost = w.match(v.noBid ? /desk repairs \S+ (\w+)/ : /desk bid \S+ (\d+)/)?.[1];
      if (cost) { desk("walked", d.id); desk(v.noBid ? "repairs" : "bid", d.id, cost); desk("approve", d.id); if (room(6)) { lastTalk = life("call", d.id); if (/life say-offer/.test(lastTalk) && cap() >= wants * 0.45) bid(); } }
    }
    life("bye");
  };
  let lastTalk = "";
  // the desk's own ranking, carried on past its first three
  const open = () => (v.order === "offer" ? [...s.deals].sort((a, b) => b.maxOffer - a.maxOffer) : g.focus(s.deals.length).picks.map((x) => x.deal)).filter((d) => d.stage === "lead" && !done.has(d.id) && !(v.skipUnseen && d.maxOffer <= 0));
  while (!s.over) {
    // people who wrote back, first
    for (const m of [...s.inbox].filter((x) => !x.read)) { const d = s.deals.find((x) => x.house === m.house); if (d && !/Not selling/.test(m.body) && room(100)) { lastTalk = life("call", d.id); haggle(d); } m.read = true; }
    for (const d of s.deals) {
      const t = s.talks[d.house]; if (!t || d.stage === "dead" || d.stage === "closed") continue;
      if (t.agreed != null && !t.signed && !s.paper.some((p) => p.house === d.house) && !d.contract) { if (!t.walked && room(80)) { const w = life("walk", d.id), cost = w.match(v.noBid ? /desk repairs \S+ (\w+)/ : /desk bid \S+ (\d+)/)?.[1]; if (cost) { desk("walked", d.id); desk(v.noBid ? "repairs" : "bid", d.id, cost); } } if (room(30)) { life("paper", d.id); desk("offer", d.id, String(t.agreed), "anyway"); } }
      if (t.agreed != null && !t.signed && !d.contract && s.paper.some((p) => p.house === d.house && p.ready <= s.day) && room(60)) { const r = life("sign", d.id); if (/^Signed/.test(r)) desk("contract", d.id, String(t.agreed)); else if (/sold it/.test(r)) desk("dead", d.id); }
      if (t.signed && d.contract && !s.closings.some((c) => c.deal === d.id)) {
        const yes = s.interest.find((i) => i.deal === d.id && i.state === "in");
        if (yes && room(45)) { life("assign", d.id, yes.buyer); desk("buyer-found", d.id, yes.buyer, String(yes.price)); continue; }
        if (s.interest.some((i) => i.deal === d.id && i.state === "walk")) continue;
        const wait = s.day - t.signed, want = d.contract + (wait < 5 ? 10000 : wait < 10 ? 6000 : 3000);
        desk("text-buyers", d.id, String(want));
        for (const n of names) if (room(20) && s.buyersTalked[n]?.found && !s.interest.some((i) => i.deal === d.id && i.state === "walk")) {
          const r = life("call-buyer", n, d.id, String(want)), c = r.match(/get to \$([\d,]+)/);
          if (c && Number(c[1].replace(/,/g, "")) >= d.contract + 2500) life("call-buyer", n, d.id, c[1]);
        }
      }
    }
    if (s.day <= 12) for (const n of names) if (room(20) && s.buyersTalked[n]?.found && !s.buyersTalked[n].met) life("call-buyer", n);
    // new owners: look them up, check the registry, call; mail the ones with no number while there's money
    const todo = open();
    const post = todo.filter((d) => s.researched[d.house] && !s.mail.some((m) => m.house === d.house) && !s.talks[d.house]?.met).slice(0, 20);
    if (post.length && s.cash > 1500 && room(3 * post.length)) life("letter", ...post.map((d) => d.id));
    for (const d of todo) {
      if (!room(16)) break;
      const n = tries.get(d.id) ?? 0;
      if (met.has(d.id) || n >= 3) { continue; }
      if (!s.researched[d.house]) {
        const r = life("search", d.id), ph = r.match(/theirs, (\(\d{3}\) \d{3}-\d{4})/)?.[1];
        if (!ph) { tries.set(d.id, 3); continue; }
        desk("savenumber", d.id, ph, "web search");
        const clear = /not on the registry/.test(life("dnc", d.id)); desk(clear ? "dnc-clear" : "dnc-listed", d.id);
        if (!clear) { tries.set(d.id, 3); continue; }
      }
      if (/D/.test(d.id) && d.parties.length) {
        lastTalk = life("call", d.id); tries.set(d.id, n + 1);
        if (/life say-offer/.test(lastTalk) && room(20)) haggle(d);
        else if (/Wrong|not looking|Not interested|already sold/.test(lastTalk)) { tries.set(d.id, 3); }
      }
    }
    life("sleep");
  }
  return { earned: s.earned, ...s.stats } as Record<string, number>;
}
const VARIANTS: Variant[] = [
  { name: "As the app is today" },
  { name: "Without the contractor's bid (light, medium or gut only)", noBid: true },
  { name: "Without the houses to see first", skipUnseen: true },
  { name: "Working the highest max offer first, not today's list", order: "offer" },
  { name: "Repairs priced at $40 a sq ft", box: ["gut=40"] },
  { name: "80% of value instead of 70%", box: ["percent=80"] },
  { name: "$5,000 fee instead of $10,000", box: ["fee=5000"] },
  { name: "Twice as many owners reachable", A: { phoneFound: { person: 0.76, company: 0.95 }, phoneRight: { person: 0.8, company: 0.9 } } },
  { name: "Both: reachable owners and $40 repairs", box: ["gut=40"], A: { phoneFound: { person: 0.76, company: 0.95 }, phoneRight: { person: 0.8, company: 0.9 } } },
  { name: "Harsher town (half the willing sellers)", A: { motivated: 0.025, open: 0.065 } },
  { name: "Kinder town (twice the willing sellers)", A: { motivated: 0.1, open: 0.2 } },
];
if (process.argv[1]?.endsWith("many.ts")) {
  const towns = Number(process.argv[2] ?? 30);
  const only = process.argv[3];
  for (const v of VARIANTS.filter((_, i) => only == null || only.split(",").includes(String(i)))) {
    const out = Array.from({ length: towns }, (_, i) => play(1000 + i, v));
    const avg = (k: string) => out.reduce((a, x) => a + (x[k] ?? 0), 0) / towns, q = (k: string, p: number) => out.map((x) => x[k] ?? 0).sort((a, b) => a - b)[Math.floor(p * (towns - 1))];
    console.log(JSON.stringify({ v: v.name, towns, closedAvg: +avg("closed").toFixed(2), noDeal: out.filter((x) => !x.closed).length / towns, feesAvg: Math.round(avg("earned")), feesMedian: q("earned", 0.5), ...Object.fromEntries(["searches", "numbersFound", "numbersClear", "dials", "letters", "ownersReached", "ownersWroteBack", "walkthroughs", "sellerYes", "signed", "assigned", "contractsLost"].map((k) => [k, +avg(k).toFixed(1)])) }));
  }
}
