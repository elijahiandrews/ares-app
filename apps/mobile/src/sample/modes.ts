/**
 * The sample desk in each version (Dec 23, 2026). `data.json` is one made-up desk; here its numbers are worked out the
 * way that version works them out, with the engine's own max offer math, so a visitor sees true arithmetic on
 * made-up houses. The data rules are in backend.ts.
 */
import { boxFromProfile, estimateRehab, maxOffer, rehabMath } from "@ares/engine";
import { investorPrice } from "@ares/engine/src/investorPrice";
import { showsAgent, VERSIONS, type AppMode } from "@ares/engine/src/appMode";

type Row = Record<string, any>;
type Level = "light" | "medium" | "heavy";
const $ = (n: number) => `$${n.toLocaleString("en-US")}`;
const near = (n: number, to = 100) => Math.floor(n / to) * to;

const PROFILE: Record<AppMode, Row> = {
  homebuyer: { mode: "homebuyer", full_name: "Sample Homebuyer", sender_name: "Sample Homebuyer", strategy: "flip", min_fee: 0, price_min: null, price_max: null, max_budget: 320000 },
  investor: { mode: "investor", full_name: "Sample Investor", sender_name: "Sample Investor", strategy: "flip", min_fee: 0 },
  wholesaler: { mode: "wholesaler", full_name: "Sample Wholesaler", sender_name: "Sample Wholesaler", strategy: "wholesale", min_fee: 10000 },
};

/** The one sample house, priced at the repair level (or condition) the visitor picked. */
export function sampleAnswer(d: Row, level: Level): Row {
  const a = d.answer as Row;
  const box = boxFromProfile(d.profile, level);
  const perSqft = box.rehabPerSqft ?? 0;
  const rehab = estimateRehab(a.subject, perSqft);
  return { ...a, investor: investorPrice(a.subject, a.valuation.asIsComps), offer: { ...maxOffer(a.valuation.lowArv, rehab, box), rehabMath: rehab ? rehabMath(a.subject, perSqft, level) : "move-in ready, so nothing comes off for repairs" } };
}

/** The whole sample desk for one version. */
export function sampleFor(raw: Row, mode: AppMode): Row {
  const v = VERSIONS[mode];
  const d: Row = { ...raw, profile: { ...raw.profile, ...PROFILE[mode] } };
  const box = boxFromProfile(d.profile, "medium");
  const home = mode === "homebuyer";

  // deals: the same houses, each with this version's max offer; prices keep their distance from it
  let deals = raw.deals as Row[];
  // a homebuyer is comparing a few homes, not running a pipeline
  if (home) {
    const want: Record<string, number> = { lead: 2, analyzing: 2, offer_sent: 1, under_contract: 1 };
    deals = deals.filter((x) => (want[x.stage] ?? 0) > 0 && want[x.stage]!-- > 0);
  }
  d.deals = deals.map((x, i) => {
    const level: Level = home && i % 2 === 1 ? "light" : x.rehab_level;
    const first = x.answer ? sampleAnswer(d, level) : null;
    const rehab = first ? first.offer.rehab : level === "light" && home ? 0 : x.rehab;
    // a homebuyer opens these one by one, so each shows the sample sales its value came from
    const a = raw.answer as Row;
    const answer = first ?? (home ? { ...a, subject: { ...a.subject, address: x.address, zip: x.zip, sqft: x.sqft, yearBuilt: x.year_built }, valuation: { ...a.valuation, lowArv: x.arv_low, highArv: x.arv_high }, offer: maxOffer(x.arv_low, rehab, box) } : null);
    const max = maxOffer(x.arv_low, rehab, box).maxOffer;
    const at = (price: number | null) => (price == null ? null : home ? near(max * 0.96) : max - (x.max_offer - price));
    const row: Row = { ...x, rehab, rehab_level: level, max_offer: max, offer_price: at(x.offer_price), contract_price: at(x.contract_price), answer };
    if (mode !== "wholesaler") return row;
    // a wholesaler's deals go to a buyer between the contract and the closing
    if (x.stage === "under_contract") row.stage = "marketing";
    if (x.stage === "at_title" || x.stage === "closed") {
      if (x.stage === "at_title") row.stage = "assigned";
      row.assigned_buyer = "Demo Holdings LLC";
      row.assignment_price = row.contract_price + 12000;
    }
    return row;
  });

  const byAddress = new Map((d.deals as Row[]).map((x) => [x.address, x]));
  const known = new Set((d.deals as Row[]).map((x) => x.id));
  /** An agent's note about a house, with the numbers this version saved for it. */
  const note = (e: Row): Row => {
    let body = String(e.body ?? "");
    const x = [...byAddress.values()].find((y) => body.includes(y.address));
    if (x) {
      const repairs = x.rehab ? `repairs about $${Math.round(x.rehab / 1000)}k` : "move-in ready";
      body = body.replace(/(offer up to|max offer) \$[\d,]+/g, (_m, w) => `${w} ${$(x.max_offer)}`).replace(/repairs about \$\d+k/, repairs);
    }
    if (home) body = body.replace(/^Morning brief: .*/, "Morning brief: 3 homes need a step today, 1 offer out").replace("3307 Sample Ct", "your accepted offer");
    return { ...e, body };
  };
  const mine = (e: Row) => (!e.deal_id || known.has(e.deal_id)) && showsAgent(v, e.agent);
  d.base = (raw.base as Row[]).filter(mine).map(note);
  d.live = (raw.live as Row[]).filter(mine).map(note);
  // follow-ups are the visitor's own to-do list, so they stay whoever wrote them
  d.tasks = (raw.tasks as Row[]).filter((e) => !e.deal_id || known.has(e.deal_id));

  const signal: Record<string, string> = { long_owner: "long_held", tax_delinquent: "tax_foreclosure" };
  d.leads = (raw.leads as Row[]).map((x) => {
    const l: Row = { ...x, signals: x.signals.map((k: string) => signal[k] ?? k) };
    if (l.arv_low == null || l.rehab == null) return l;
    const max = maxOffer(l.arv_low, l.rehab, box).maxOffer;
    return { ...l, max_offer: max, fits_box: l.fits_box && max > 0 };
  });

  if (mode === "wholesaler") {
    const buyers = [
      ["Demo Holdings LLC", ["12345", "12346"], 140000, "Buys as-is, flips. Closes in cash"],
      ["Example Homes Group", ["12345"], 110000, "Rentals, 3 bedrooms and up"],
      ["Mock Street Capital", ["12346", "12347"], 125000, "Any condition"],
      ["Placeholder Properties", ["12345", "12347"], 90000, "Small houses under 1,300 sq ft"],
    ] as const;
    d.contacts = [
      ...buyers.map(([name, zips, max_price, notes], i) => ({ ...(raw.contacts as Row[])[0], id: `b${i}`, name, phone: `+1555555030${i}`, email: `buyer${i + 1}@example.com`, zips: [...zips], max_price, strategy: "buyer", notes, opted_in: true })),
      ...(raw.contacts as Row[]),
    ];
  }
  if (home) {
    d.contacts = (raw.contacts as Row[]).filter((c) => c.name !== "Mock Owner");
    d.memory = [];
    d.billing = { ...raw.billing, plan: "home", founder: false };
    d.deskPlan = { ...raw.deskPlan, plan: "home", csv_export: false, bulk_rows: 0, seats: 1 };
    d.boxPreview = { ...raw.boxPreview, typical: 148000, misses: [["Bigger than your maximum size", 41], ["Repairs eat the whole value", 24]] };
  }
  if (mode === "wholesaler") d.boxPreview = { ...raw.boxPreview, typical: 51000 };
  return d;
}
