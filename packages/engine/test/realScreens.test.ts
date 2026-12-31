// Found by the AI test user working in the real app (Dec 30, 2026; project doc "Test User").
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { analystVerdict } from "../src/agents";
import { needsBuyer, pickFocus } from "../src/focus";
import { estimateRehab } from "../src/offer";
import { unseenRead } from "../src/unseen";
import { whyNumber } from "../src/whyNumber";

const p = { mode: "wholesaler", strategy: "wholesale", buyer_percent_of_arv: 0.7, min_fee: 10000, rehab_light: 25, rehab_medium: 40, rehab_heavy: 60 };
const src = (f: string) => readFileSync(new URL(`../../../supabase/functions/${f}`, import.meta.url), "utf8");

describe("one house, one set of numbers", () => {
  it("says the same light and medium max offers in the approve step and in Why this number", () => {
    for (const [sqft, yearBuilt] of [[1287, 1931], [1406, 1953], [977, 1948]] as const) {
      const rehab = estimateRehab({ address: "", zip: "", sqft, yearBuilt }, 60), arvLow = 211000;
      const u = unseenRead({ arvLow, rehab, level: "heavy", sqft, yearBuilt }, p)!;
      const walk = whyNumber({ subject: { sqft, yearBuilt }, lowArv: arvLow, rehab, maxOffer: Math.max(0, Math.floor((arvLow * 0.7 - rehab - 10000) / 100) * 100), comps: 8, buyersNamed: true }, p).find((x) => x.key === "walk")!.text;
      expect(walk).toContain(`$${u.medium.toLocaleString("en-US")} with medium repairs`);
      expect(walk).toContain(`$${u.light.toLocaleString("en-US")} with light repairs`);
    }
  });
  it("doesn't say there are no county sales when they just aren't attached yet", () => {
    expect(analystVerdict({ comps: null, maxOffer: 43700 }).why).not.toMatch(/No renovated/);
    expect(analystVerdict({ comps: 0, maxOffer: 43700 }).why).toMatch(/No renovated/);
  });
});

describe("a desk with thousands of deals", () => {
  const agents = src("agents/handler.ts");
  it("checks every deal being worked, not only the newest ones", () => {
    expect(agents).toMatch(/const WORKED = "\(analyzing,offer_sent,under_contract,marketing,assigned,at_title\)"/);
    expect(agents).toMatch(/stage=in\.\$\{WORKED\}&select=\$\{COLS\}&order=updated_at\.desc/);
  });
  it("counts for the morning brief in the database, not from a page of 1,000 rows", () => {
    const brief = agents.slice(agents.indexOf('phase(run, "logger"'));
    expect(brief.slice(0, brief.indexOf("morningBrief("))).not.toMatch(/\)\)\.length/);
  });
});

describe("today's deals", () => {
  const lead = (id: string) => ({ id, stage: "lead", upside: 10000, maxOffer: 50000 });
  it("puts a wholesaler's signed house with no buyer before any lead", () => {
    const signed = { id: "s", stage: "under_contract", upside: 0, maxOffer: 0, resting: true, clock: needsBuyer("under_contract", "wholesaler") };
    expect(pickFocus([lead("a"), lead("b"), lead("c"), signed], new Set()).picks.map((d) => d.id)).toEqual(["s", "a", "b"]);
  });
  it("leaves investors, homebuyers and houses with a buyer to their checklist", () => {
    expect([needsBuyer("under_contract", "investor"), needsBuyer("under_contract", "homebuyer"), needsBuyer("assigned", "wholesaler")]).toEqual([false, false, false]);
    expect(pickFocus([lead("a"), { id: "x", stage: "under_contract", upside: 9, clock: false }], new Set()).picks.map((d) => d.id)).toEqual(["a"]);
  });
});
