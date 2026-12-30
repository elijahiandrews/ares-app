// A made-up town for the AI test user (tools/test-user/README.md). Everything here is invented: streets, owners, buyers,
// phone numbers (555-01xx) and prices. The hidden facts (what a house is really worth, who will sell, at what price) are
// never printed by the desk; the test user only finds them out the way a person would.
import type { Sale } from "../../packages/engine/src/types";
import { scoreSignals, type Signal } from "../../packages/engine/src/sources/detroitLeads";

export const TOWN = "Port Ellery";
export const ZIPS = ["48291", "48292", "48293"] as const; // not assigned to any real place
export const DAY0 = Date.parse("2027-01-04T00:00:00Z"); // a Monday
export const dateOf = (day: number, minute = 720) => new Date(DAY0 + (day - 1) * 86_400_000 + minute * 60_000);
export const iso = (d: Date) => d.toISOString().slice(0, 10);

/** One number in 0..1 for a name: the same question always has the same answer in one world, whatever order it's asked in. */
export function roll(seed: number, ...key: (string | number)[]): number {
  let h = 2166136261 ^ seed;
  for (const c of key.join("|")) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  h = Math.imul(h ^ (h >>> 15), 2246822507);
  h = Math.imul(h ^ (h >>> 13), 3266489909);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
export const between = (r: number, a: number, b: number) => a + r * (b - a);
const pick = <T,>(r: number, l: readonly T[]) => l[Math.min(l.length - 1, Math.floor(r * l.length))];
const normal = (a: number, b: number) => Math.sqrt(-2 * Math.log(Math.max(1e-9, a))) * Math.cos(2 * Math.PI * b);
const to = (n: number, step: number) => Math.round(n / step) * step;

/** The guesses the world runs on. Those marked "live" were set to match AcqDesk's own Detroit records (README). */
export const ASSUME = {
  housesPerZip: 2400,
  motivated: 0.05, // owners who would take a discount in these 60 days
  open: 0.13, // owners who would sell, but near what investors pay
  phoneFound: { person: 0.38, company: 0.62 },
  phoneRight: { person: 0.65, company: 0.8 },
  onDnc: { person: 0.5, company: 0.1 },
  emailFound: { person: 0.07, company: 0.3 },
  pickup: { person: 0.22, company: 0.4 },
  letterReply: { motivated: 0.1, open: 0.025, no: 0.004 },
  emailReply: { motivated: 0.12, open: 0.04, no: 0.004 },
  soldToSomeoneElse: { motivated: 0.01, open: 0.003, no: 0 }, // a day
  buyerPhoneFound: 0.6,
  buyerPickup: 0.5,
  buyerFallsThrough: 0.12,
  sellerBacksOut: 0.07,
  titleTrouble: 0.15,
};
export type Assume = typeof ASSUME;

export interface Owner { name: string; kind: "person" | "company"; mailing: string; local: boolean }
export interface House {
  id: string; address: string; zip: string; lat: number; lng: number; sqft: number; year: number;
  signals: Signal[]; score: number; owner: Owner;
  // hidden from the test user
  arv: number; tier: "light" | "medium" | "heavy"; repairs: number; asIs: number;
  seller: "motivated" | "open" | "no"; floor: number; reason: string; coOwner: boolean; owed: number;
  phone: string | null; phoneRight: boolean; dnc: boolean; email: string | null;
}
export interface Buyer { name: string; zips: string[]; kind: "flip" | "hold"; pct: number; repairShare: number; cap: number; phone: string | null; optIn: boolean; fussy: number }
export interface World { seed: number; houses: House[]; sales: Sale[]; buyers: Buyer[] }

const STREETS = "Alder,Bancroft,Calder,Delmar,Easton,Fenwick,Garnet,Hadley,Ivory,Juniper,Kessler,Lorimer,Marlow,Norcross,Orchard,Pembroke,Quincy,Redfern,Stanhope,Thornton,Upland,Vernon,Wexford,Yarrow,Ashby,Birchard,Corliss,Dunmore,Elwood,Farnham".split(",");
const FIRST = "Alma,Bernard,Carla,Dwight,Edna,Floyd,Gloria,Harold,Inez,Jerome,Kendra,Lionel,Marva,Nolan,Opal,Percy,Rhonda,Silas,Tamika,Vernell,Wendell,Yolanda".split(",");
const LAST = "Abbot,Bexley,Corwin,Dabney,Everhart,Fairley,Goodwyn,Hollins,Ingram,Jessup,Kittrell,Lockhart,Mabry,Nettles,Oakes,Pruitt,Rainey,Sorrell,Tisdale,Upchurch,Vickers,Winfrey".split(",");
const CO_A = "Bluegate,Copperline,Harbor Oak,Northlight,Redwing,Silverpine,Stonebridge,Tidewater,Westmark,Ironwood,Lakeshore,Maple Row,Keystone Row,Granite Bay,Falcon Ridge,Summit View,Cedar Point,Old Mill,Prairie Star,Anchor Bay".split(",");
const CO_B = "Homes LLC,Properties LLC,Holdings LLC,Capital LLC,Investments LLC".split(",");
const REASONS = {
  motivated: ["the last tenant wrecked it and moved out", "it was my mother's and none of us want it", "I moved away and I'm tired of paying on it", "the taxes are behind and I can't catch up", "the furnace quit and I'm not fixing it", "I'm too old to be a landlord"],
  open: ["I'd sell if it made sense", "I get calls every week, so bring a real number", "I've thought about it", "I'm not in a hurry"],
};

export function makeWorld(seed: number, A: Assume = ASSUME): World {
  const r = (...k: (string | number)[]) => roll(seed, ...k);
  const buyers: Buyer[] = [];
  const names = CO_A.flatMap((a) => CO_B.map((b) => `${a} ${b}`)).sort((a, b) => r("bn", a) - r("bn", b));
  for (let i = 0; i < 48; i++) {
    const k = r("b", i, 1) < 0.45 ? "flip" : "hold";
    buyers.push({
      name: names[i].toUpperCase(), kind: k,
      zips: ZIPS.filter((_, z) => r("bz", i, z) < 0.5).concat(pick(r("bz", i), ZIPS)).filter((z, n, l) => l.indexOf(z) === n),
      pct: k === "flip" ? between(r("b", i, 2), 0.74, 0.88) : between(r("b", i, 2), 0.64, 0.84),
      repairShare: k === "flip" ? between(r("b", i, 3), 0.85, 1.05) : between(r("b", i, 3), 0.5, 0.8), // landlords fix less
      cap: to(between(r("b", i, 4), 55_000, 190_000), 5000),
      phone: r("b", i, 5) < A.buyerPhoneFound ? `(313) 555-01${String(i).padStart(2, "0")}` : null,
      optIn: r("b", i, 6) < 0.6, fussy: r("b", i, 7),
    });
  }
  const base = [82, 100, 132];
  const houses: House[] = [];
  const sales: Sale[] = [];
  ZIPS.forEach((zip, z) => {
    for (let i = 0; i < A.housesPerZip; i++) {
      const id = `${z}${String(i).padStart(4, "0")}`;
      const st = STREETS[(z * 10 + Math.floor(r(id, "st") * 14)) % STREETS.length];
      const x = r(id, "x"), y = r(id, "y");
      const sqft = to(Math.min(3200, Math.max(680, 1290 * Math.exp(0.3 * normal(r(id, "s1"), r(id, "s2"))))), 1);
      const year = Math.round(between(r(id, "yr"), 1912, 1958));
      // the same street can be worth 15% more or less than the next, and two like houses still differ
      const area = 1 + 0.16 * Math.sin(5 * x + z) * Math.cos(4 * y);
      const arv = to(base[z] * area * sqft * Math.pow(1290 / sqft, 0.4) * Math.exp(0.21 * normal(r(id, "n1"), r(id, "n2"))), 500);
      const signals: Signal[] = [];
      const away = r(id, "own");
      if (away < 0.09) signals.push("out_of_state"); else if (away < 0.4) signals.push("absentee");
      if (r(id, "held") < 0.55) signals.push("long_held");
      if (r(id, "bl") < 0.16) signals.push("blight");
      if (r(id, "vac") < 0.02) signals.push("vacant");
      const rough = r(id, "cond") + (signals.includes("blight") ? 0.12 : 0) + (signals.includes("vacant") ? 0.25 : 0);
      const tier = rough < 0.24 ? "light" : rough < 0.68 ? "medium" : "heavy";
      const per = tier === "light" ? between(r(id, "rp"), 8, 20) : tier === "medium" ? between(r(id, "rp"), 22, 40) : between(r(id, "rp"), 45, 68);
      const repairs = to(per * sqft, 500);
      const asIs = Math.max(to(arv * 0.09, 500), to(arv * 0.76 - repairs * 0.8, 500));
      const kind = r(id, "ok") < 0.2 && !(away >= 0.4) ? "company" : "person";
      const name = kind === "company" ? names[48 + Math.floor(r(id, "on") * 52)].toUpperCase() : `${pick(r(id, "ln"), LAST)}, ${pick(r(id, "fn"), FIRST)}`.toUpperCase();
      const local = away >= 0.4 || (away >= 0.09 && r(id, "loc") < 0.7);
      const num = 1000 + Math.floor(r(id, "num") * 8000);
      const address = `${num} ${st} St`.toUpperCase();
      const mailing = away >= 0.4 ? `${address}, ${TOWN}, MI ${zip}` : signals.includes("out_of_state") ? `${100 + (num % 900)} Sample Ave, ${pick(r(id, "os"), ["Tampa, FL", "Atlanta, GA", "Phoenix, AZ", "Dallas, TX"])}`
        : `${200 + (num % 700)} ${STREETS[(num * 7) % 30]} Ave, ${local ? TOWN : "Another Town"}, MI`;
      // the owner's wish to sell goes up a little with what the record shows (Cook backtest: out of state 2.3x, held long under 1x)
      const push = (signals.includes("out_of_state") ? 2 : signals.includes("absentee") ? 1.1 : 0.8) * (signals.includes("vacant") ? 1.5 : 1);
      const m = r(id, "mot");
      const seller = m < A.motivated * push ? "motivated" : m < (A.motivated + A.open) * push ? "open" : "no";
      const owed = r(id, "tax") < 0.22 ? to(between(r(id, "tax2"), 1500, 11_000), 100) : 0;
      const want = seller === "motivated" ? between(r(id, "fl"), 0.42, 0.82) : seller === "open" ? between(r(id, "fl"), 0.88, 1.2) : between(r(id, "fl"), 1.4, 2);
      const digits = String(100 + Math.floor(r(id, "ph") * 99)).padStart(4, "0");
      houses.push({
        id, address, zip, lat: 42.4 + z * 0.02 + y * 0.022, lng: -83.1 + x * 0.03, sqft, year, signals, score: scoreSignals(signals), owner: { name, kind, mailing, local },
        arv, tier, repairs, asIs, seller, floor: Math.max(to(asIs * want, 500), to(owed + 1500, 500)), coOwner: r(id, "co") < 0.18, owed,
        reason: seller === "no" ? "" : pick(r(id, "why"), REASONS[seller]),
        phone: r(id, "pf") < A.phoneFound[kind] ? `(${200 + Math.floor(r(id, "ac") * 700)}) 555-${digits}` : null, phoneRight: r(id, "pr") < A.phoneRight[kind], dnc: r(id, "dnc") < A.onDnc[kind],
        email: r(id, "em") < A.emailFound[kind] ? `owner${id}@example.com` : null,
      });
      // what the county has recorded in the last two years
      const h = houses[houses.length - 1];
      if (r(id, "sold") < 0.17) {
        const back = between(r(id, "when"), 5, 730);
        const how = r(id, "how");
        const facts = { yearBuilt: year };
        const sale = (daysAgo: number, price: number, buyer: string, from: string): Sale =>
          ({ address, zip, saleDate: iso(new Date(DAY0 - daysAgo * 86_400_000)), price: to(price, 100), sqft, buyer, seller: from, armsLength: true, condition: "unknown", lat: h.lat, lng: h.lng, parcelId: id, facts });
        const person = `${pick(r(id, "p1"), LAST)}, ${pick(r(id, "p2"), FIRST)}`.toUpperCase();
        const noise = Math.exp(0.09 * normal(r(id, "q1"), r(id, "q2")));
        const fits = buyers.filter((b) => b.zips.includes(zip));
        const co = pick(r(id, "co1") ** 1.6, fits);
        const pays = Math.max(10_000, Math.min(co.cap, co.pct * arv - co.repairShare * repairs) * between(r(id, "bar"), 0.85, 1.05));
        if (how < 0.3) sales.push(sale(back, arv * noise, person, "OWNER"));
        else if (how < 0.42 && back > 150) {
          sales.push(sale(back, pays, co.name, "OWNER"));
          sales.push(sale(back - between(r(id, "hold"), 90, Math.min(300, back - 5)), arv * noise, person, co.name));
        } else if (how < 0.75) sales.push(sale(back, pays, co.name, "OWNER"));
        else sales.push(sale(back, (tier === "light" ? 0.9 : tier === "medium" ? 0.66 : 0.4) * arv * noise, person, "OWNER"));
        h.signals = h.signals.filter((s) => s !== "long_held");
        h.score = scoreSignals(h.signals);
      }
    }
  });
  return { seed, houses, sales, buyers };
}
export const scoutLeads = (w: World) => w.houses.filter((h) => h.score >= 4).sort((a, b) => b.score - a.score);
