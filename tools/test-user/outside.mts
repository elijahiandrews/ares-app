// The town, for a test user who works in the real app: everything that isn't AcqDesk (game.ts `life`). It keeps its own
// file, reads the app's database only to see which deals the user has dropped, and never writes to it. Houses go by address.
// Usage: node_modules/.bin/tsx tools/test-user/outside.mts <command> [...]   (TEST_USER_DIR, PORT)
import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import * as game from "./game";
import type { Deal, State } from "./game";
import { ASSUME, dateOf, roll } from "./world";

const { Game, dncClearLine } = ((game as { default?: typeof game }).default ?? game) as typeof game;

const DIR = process.env.TEST_USER_DIR ?? "/tmp/sim", FILE = join(DIR, "town.json"), SIM = `http://127.0.0.1:${process.env.PORT ?? 5600}/__sim`;
const pg = (await import(pathToFileURL(process.env.PG_MODULE ?? "/tmp/sim/node_modules/pg/lib/index.js").href)).default;
const app = async <T,>(sql: string, p: unknown[] = []): Promise<T[]> => { const c = new pg.Client({ host: "127.0.0.1", port: 5499, user: "postgres", database: "app" }); await c.connect(); try { return (await c.query(sql, p)).rows; } finally { await c.end(); } };
const sim = async (path: string, body?: unknown) => (await fetch(`${SIM}/${path}`, body === undefined ? {} : { method: "POST", body: JSON.stringify(body) })).json() as Promise<Record<string, number>>;
const END = 1110;

export const HELP = `Everything outside AcqDesk. Put addresses and names in quotes, like "1234 ALDER ST".
  time | wallet
  search "ADDRESS" ["ADDRESS"..]     look for the owner's phone number and email online (8 minutes each)
  dnc "ADDRESS" ["ADDRESS"..]        check the number you found on the Do Not Call registry
  call "ADDRESS"                     call the owner          visit "ADDRESS"   knock on the owner's door
     while you're talking to an owner:  ask | say-offer AMOUNT | bye
  walk "ADDRESS"                     see the inside with the owner, after they've agreed to talk
  letter "ADDRESS" ["ADDRESS"..]     mail them a letter ($1.10 each)
  email "ADDRESS"                    send the email AcqDesk opened in your mail app
  title "COMPANY"                    pick your title company (in town: Lakefront Title, Harbor Title)
  paper "ADDRESS"                    have their attorney write the purchase agreement at the price you agreed
  sign "ADDRESS"                     meet the owner and sign it
  search-buyer "NAME"                look for a cash buyer's phone number
  call-buyer "NAME" ["ADDRESS" PRICE]     introduce yourself, or offer them a house you have under contract
  text-buyer "NAME" "ADDRESS" PRICE  send the text AcqDesk opened on your phone
  assign "ADDRESS" "NAME"            sign the assignment with a buyer who said yes
  journal "TEXT"                     your own diary
  sleep [days]                       go to bed; mornings start at 8:30`;

class Outside extends Game {
  constructor(s: State) { super(s); }
  /** The town's own card for a house. The user's deal lives in the app. */
  card(address: string): Deal | null {
    const q = address.toUpperCase().replace(/,.*/, "").replace(/\s+/g, " ").trim(), h = this.w.houses.find((x) => x.address === q || x.address === `${q} ST`);
    if (!h) return null;
    const old = this.s.deals.find((d) => d.house === h.id);
    if (old) return old;
    const d: Deal = { id: `D${this.s.nextDeal++}`, house: h.id, stage: "lead", stageDay: this.s.day, arvLow: 0, arvHigh: 0, rehab: 0, level: "heavy", maxOffer: 0, offer: null, contract: null, assign: null, assignedBuyer: null, events: [], parties: [], answer: false };
    this.s.deals.push(d);
    return d;
  }
  plain(s: string): string {
    const name = (id: string) => { const d = this.s.deals.find((x) => x.id === id); return d ? this.byId.get(d.house)!.address : id; };
    return s.replace(/ ?\(On the desk:[^\n]*?`\.?\)\.?/g, "").replace(/ \(They aren't on your buyer list in AcqDesk\.\)/, "").replace(/\(life [^)]*\)/g, (m) => m.replace(/\bD\d+\b/g, (x) => `"${name(x)}"`)).replace(/ \((D\d+)\)$/gm, "").replace(/\bD\d+\b/g, name);
  }
  outside(c: string, a: string[]): string {
    const s = this.s, args = a.map((x) => (/\d+ [a-z]/i.test(x) && !["journal", "title"].includes(c) ? this.card(x)?.id ?? ((): never => { throw new Error(`There's no house at ${x} in town.`); })() : x));
    if (!["time", "wallet", "journal"].includes(c) && s.min >= END) throw new Error("It's past 6:30 PM. Sleep, and go on tomorrow.");
    if (c === "title") { if (!/lakefront|harbor/i.test(a.join(" "))) throw new Error("In town there's Lakefront Title and Harbor Title."); s.settings.title_company = a.join(" "); return `You use ${a.join(" ")} now. They have an attorney who writes purchase agreements and assignments.`; }
    if (c === "call") {
      const d = this.deal(args[0]), h = this.house(d), t = this.talk(h.id);
      if (!t.met && !(h.phone && s.researched[h.id])) throw new Error("You don't have a number for this owner.");
      if (!t.met) { d.parties = [{ role: "seller", name: h.owner.name, phone: h.phone }]; if (!d.events.some((e) => /Do Not Call/.test(e.body))) this.log(d, "envoy", "note", dncClearLine(h.phone!)); if (h.dnc) this.count("calledDnc"); }
    }
    if (c === "paper" && !s.settings.title_company) return "You need a title company or attorney to write the purchase agreement first (`life title \"COMPANY\"`).";
    if (c === "text-buyer") {
      const b = this.buyer(args[0]), d = this.deal(args[1]), price = Number(String(args[2]).replace(/[$,]/g, ""));
      if (!b || !s.buyersTalked[b.name]?.found) return "You have no number for them.";
      if (!(price > 0)) throw new Error("What price did the text say?");
      if (!this.talk(d.house).signed) return "You don't have that house under contract.";
      this.spend(2); this.count("buyerTexts");
      if (!s.buyersTalked[b.name].met || !b.optIn) return "Sent. No reply.";
      const said = this.pitchBuyer(d, b, price, "text"); const wrote = s.lines.splice(0);
      return `Sent. ${said ? `${b.name}: ${said}` : wrote.length ? wrote.join("\n") : "No reply yet."}`;
    }
    if (c === "help") return HELP;
    const out = this.life(c, args);
    return out.startsWith("desk: AcqDesk") ? HELP : out;
  }
  /** Owners who wrote back: a person gets a text or a voicemail, not a line in a program. */
  mail(): string[] {
    return this.s.inbox.filter((m) => !m.read).map((m) => { m.read = true; const h = this.byId.get(m.house)!; return `A text to your phone from (313) 555-0${100 + Math.floor(roll(this.s.seed, "wrote", h.id) * 99)}, the owner of ${h.address}: "${m.body}"`; });
  }
}

const [c = "help", ...a] = process.argv.slice(2);
if (c === "new") {
  const s = Game.fresh(Number(a[0] ?? 7)); s.settings.markets = [];
  writeFileSync(FILE, JSON.stringify(s)); console.log("A new town."); process.exit(0);
}
if (!existsSync(FILE)) { console.error("Start with: outside.mts new 7"); process.exit(1); }
const g = new Outside(JSON.parse(readFileSync(FILE, "utf8"))), s = g.s;
const minutes = async () => (((await sim("now")).now as number) - dateOf(s.day, 0).getTime()) / 60_000 - 300;
s.min = Math.max(s.min, Math.round(await minutes())); // time in the app counts too
let out: string;
if (s.over && !["wallet", "journal", "time"].includes(c)) out = "The 60 days are over.";
else try {
  if (c === "sleep") {
    const lines: string[] = [];
    for (let i = 0, k = Math.min(7, Math.max(1, Number(a[0] ?? 1))); i < k && !s.over; i++) {
      const dead = new Set((await app<{ address: string }>("select address from deals where stage='dead'")).map((x) => x.address));
      for (const d of s.deals) d.stage = dead.has(g.byId.get(d.house)!.address) ? "dead" : "lead";
      const news = g.night(); await sim("night", { to: dateOf(s.day, s.min + 300).getTime() });
      const wrote = g.mail(); lines.push([news.replace(/\n?\d+ new messages? \(desk messages\)\./, ""), ...wrote].join("\n"));
      if (wrote.length || news.split("\n").length > 1) break;
    }
    out = lines.join("\n");
  } else out = g.outside(c, a);
} catch (e) { out = e instanceof Error ? e.message : String(e); }
out = g.plain(out);
if (c !== "sleep") { const to = dateOf(s.day, s.min + 300).getTime(); if (to > ((await sim("now")).now as number)) await sim("clock", { to }); }
writeFileSync(FILE, JSON.stringify(s));
appendFileSync(join(DIR, "life.log"), JSON.stringify({ day: s.day, min: s.min, cmd: [c, ...a], out }) + "\n");
console.log(out);
void ASSUME;
