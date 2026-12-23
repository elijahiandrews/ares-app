import { describe, expect, it } from "vitest";
import { sellChanceWith } from "../../engine/src/sellLikelihood";
import {
  LEAK_LIMIT, bands, calibration, cellFacts, fitSellModel, isLead, pointsScore, rank, runSell, sellMarkdown, tenureBand, verdict,
  type SellCell, type SellSnapshot,
} from "../bench/sell";
import { CookSellBuilder, cookKind, nameWords, sameHouse, sharesName } from "../bench/sell-cook";

const cell = (p: Partial<SellCell>): SellCell => ({ kind: "house", oos: 0, abs: 0, biz: 0, homes: 0, tenure: 12, n: 1000, sold: 40, soldBiz: 4, ...p });

describe("Scout's points on a cell", () => {
  it("scores the signals Scout scores, and nothing else", () => {
    expect(pointsScore(cell({}))).toBe(0);
    expect(pointsScore(cell({ abs: 1 }))).toBe(2);
    expect(pointsScore(cell({ oos: 1 }))).toBe(3);
    expect(pointsScore(cell({ oos: 1, abs: 1 }))).toBe(3);
    expect(pointsScore(cell({ tenure: 15 }))).toBe(2);
    expect(pointsScore(cell({ tenure: -1 }))).toBe(2);
    expect(pointsScore(cell({ abs: 1, tenure: 20 }))).toBe(4);
    expect(pointsScore(cell({ oos: 1, tenure: 20 }))).toBe(5);
    expect(pointsScore(cell({ biz: 1, homes: 2 }))).toBe(0);
  });
  it("a lead is two signals", () => {
    expect(isLead(cell({ oos: 1 }))).toBe(false);
    expect(isLead(cell({ abs: 1, tenure: 30 }))).toBe(true);
  });
});

describe("rank", () => {
  const cells = [cell({ oos: 1, n: 100, sold: 20 }), cell({ abs: 1, n: 300, sold: 30 }), cell({ n: 600, sold: 12 })];
  it("counts houses, sales and the base rate", () => {
    const r = rank(cells, pointsScore);
    expect(r.houses).toBe(1000);
    expect(r.sold).toBe(62);
    expect(r.base).toBeCloseTo(0.062, 9);
  });
  it("a score that orders perfectly beats one that says nothing", () => {
    const good = rank(cells, pointsScore), flat = rank(cells, () => 1);
    expect(flat.auc).toBeCloseTo(0.5, 9);
    expect(flat.lift10).toBeCloseTo(1, 9);
    expect(good.auc).toBeGreaterThan(0.6);
    // top 10% is exactly the out-of-state cell: 20% sold against 6.2%
    expect(good.lift10).toBeCloseTo(0.2 / 0.062, 6);
    // top 20% takes 100 more from the next group at its own rate
    expect(good.lift20).toBeCloseTo((20 + 10) / 200 / 0.062, 6);
  });
  it("a backwards score is worse than a coin", () => {
    expect(rank(cells, (c) => -pointsScore(c)).auc).toBeLessThan(0.4);
  });
  it("AUC matches a count of every sold-unsold pair", () => {
    const tiny = [cell({ oos: 1, n: 2, sold: 1 }), cell({ n: 3, sold: 1 })];
    // sold: one scored 3, one scored 0. unsold: one scored 3, two scored 0. wins: (2 + 0.5) + (0 + 1) of 6 pairs
    expect(rank(tiny, pointsScore).auc).toBeCloseTo(3.5 / 6, 9);
  });
  it("can grade sales to companies on their own", () => {
    expect(rank(cells, pointsScore, "soldBiz").sold).toBe(12);
  });
});

describe("bands", () => {
  it("gives each group its rate beside the base", () => {
    const cells = [cell({ tenure: 1, n: 100, sold: 10 }), cell({ tenure: 30, n: 300, sold: 6 }), cell({ tenure: -1, n: 100, sold: 2 })];
    const b = bands(cells, tenureBand, ["under 2", "25 or more", "5 to 10"]);
    expect(b.map((x) => x.name)).toEqual(["under 2", "25 or more"]);
    expect(b[0]).toMatchObject({ houses: 100, sold: 10 });
    expect(b[0].lift).toBeCloseTo(0.1 / (18 / 500), 9);
    expect(b[1]).toMatchObject({ houses: 400, sold: 8 });
    expect(b[1].ofAllSales).toBeCloseTo(8 / 18, 9);
  });
});

/** A made-up county where the true odds are known, to check the fit recovers them. */
function world(seedShift = 0): SellCell[] {
  const out: SellCell[] = [];
  const truth = (c: SellCell) => {
    let z = Math.log(0.04 / 0.96);
    if (c.oos) z += 0.7;
    if (c.abs) z += 0.3;
    if (c.biz) z += 0.5;
    if (c.tenure >= 0 && c.tenure < 2) z += 0.9;
    if (c.tenure < 0) z -= 0.6;
    if (c.kind === "condo") z += 0.4;
    return 1 / (1 + Math.exp(-z));
  };
  for (const kind of ["house", "condo"] as const)
    for (const oos of [0, 1] as const)
      for (const abs of oos ? ([0] as const) : ([0, 1] as const))
        for (const biz of [0, 1] as const)
          for (const tenure of [0, 3, 7, 12, 20, -1]) {
            const c = cell({ kind, oos, abs, biz, tenure, n: 20000 + seedShift });
            c.sold = Math.round(c.n * truth(c));
            c.soldBiz = Math.round(c.sold * (biz ? 0.5 : 0.1));
            out.push(c);
          }
  return out;
}

describe("fitSellModel", () => {
  const model = fitSellModel(world(), { market: "testville", source: "Test County records", labelYear: 2024 });
  it("recovers the weights the made-up county was built with", () => {
    expect(model.weights.out_of_state).toBeCloseTo(0.7, 1);
    expect(model.weights.absentee).toBeCloseTo(0.3, 1);
    expect(model.weights.owner_business).toBeCloseTo(0.5, 1);
    expect(model.weights.held_under_2).toBeCloseTo(0.9, 1);
    expect(model.weights.held_25_plus).toBeCloseTo(-0.6, 1);
    expect(model.weights.condo).toBeCloseTo(0.4, 1);
    expect(Math.abs(model.weights.held_5_to_10)).toBeLessThan(0.05);
    expect(model.intercept).toBeCloseTo(Math.log(0.04 / 0.96), 1);
  });
  it("records what it was fitted on", () => {
    expect(model).toMatchObject({ market: "testville", trainedOnYear: 2024, houses: 72 * 20000 });
    expect(model.baseRate).toBeGreaterThan(0.04);
  });
  it("its numbers are honest on the data it saw", () => {
    const c = calibration(world(), model);
    expect(c.top10.predicted).toBeCloseTo(c.top10.actual, 2);
    expect(c.bottom50.predicted).toBeCloseTo(c.bottom50.actual, 2);
  });
  it("a fact seen on almost no houses can't take a wild weight", () => {
    const cells = [...world(), cell({ homes: 2, n: 3, sold: 3 })];
    const m = fitSellModel(cells, { market: "t", source: "s", labelYear: 2024 });
    expect(Math.abs(m.weights.homes_10_plus)).toBeLessThan(1.5);
  });
  it("orders a second year better than the points do, when the facts carry more than the points use", () => {
    const next = world(500);
    const mine = rank(next, (c) => sellChanceWith(model, cellFacts(c))), pts = rank(next, pointsScore);
    expect(mine.auc).toBeGreaterThan(pts.auc + 0.01);
  });
});

describe("verdict", () => {
  const r = (auc: number, lift10: number) => ({ houses: 1, sold: 1, base: 0.04, auc, lift5: lift10, lift10, lift20: lift10 });
  const clean = { checked: 1000, seller: 900, buyerOnly: 10 };
  it("ships only when the model beats the points on a trusted snapshot", () => {
    expect(verdict(r(0.55, 1.4), r(0.62, 2.1), clean).ships).toBe(true);
  });
  it("stays off on a tie, a top-tenth loss, a rewritten snapshot or an unchecked one", () => {
    expect(verdict(r(0.55, 1.4), r(0.555, 2.1), clean).ships).toBe(false);
    expect(verdict(r(0.55, 1.4), r(0.62, 1.4), clean).ships).toBe(false);
    expect(verdict(r(0.55, 1.4), r(0.62, 2.1), { checked: 1000, seller: 800, buyerOnly: 1000 * LEAK_LIMIT + 1 }).ships).toBe(false);
    expect(verdict(r(0.55, 1.4), r(0.62, 2.1), undefined).ships).toBe(false);
    expect(verdict(r(0.55, 1.4), r(0.62, 2.1), { checked: 0, seller: 0, buyerOnly: 0 }).ships).toBe(false);
  });
});

describe("Cook County builder", () => {
  it("reads the class into a kind of building", () => {
    expect(cookKind("203")).toBe("house");
    expect(cookKind("2-11")).toBe("small_multi");
    expect(cookKind("299")).toBe("condo");
    expect(cookKind("241")).toBe("other");
  });
  it("knows when the tax bill goes to the house", () => {
    expect(sameHouse("3986 S SAMPLE AVE UNIT 1S", "3986 S SAMPLE AVE")).toBe(true);
    expect(sameHouse("3986 S SAMPLE", "3986 S SAMPLE AVE")).toBe(true);
    expect(sameHouse("3986 N SAMPLE AVE", "3986 S SAMPLE AVE")).toBe(false);
    expect(sameHouse("3986 S EXAMPLE AVE", "3986 S SAMPLE AVE")).toBe(false);
    expect(sameHouse("PO BOX 12", "3986 S SAMPLE AVE")).toBe(false);
    expect(sameHouse("", "3986 S SAMPLE AVE")).toBe(true);
    expect(sameHouse(null, null)).toBe(true);
  });
  it("matches names on the words that tell owners apart", () => {
    expect(nameWords("TAXPAYER OF")).toEqual([]);
    expect(sharesName("PAT Q EXAMPLE", "EXAMPLE PAT")).toBe(true);
    expect(sharesName("SAMPLE HOLDINGS LLC", "EXAMPLE HOLDINGS LLC")).toBe(false);
    expect(sharesName("", "EXAMPLE")).toBe(false);
  });

  const b = new CookSellBuilder([2025]);
  b.addUniverse([
    { pin: "1", class: "203" }, { pin: "2", class: "203" }, { pin: "3", class: "299" }, { pin: "4", class: "211" }, { pin: "5", class: "203" },
  ]);
  b.addSales([
    // house 1: bought 2010, sold in 2025 by the owner on the 2024 record
    { pin: "1", sale_date: "2010-06-01T00:00:00.000", sale_price: "100000", buyer_name: "PAT EXAMPLE", seller_name: "OLD OWNER" },
    { pin: "1", sale_date: "2025-03-01T00:00:00.000", sale_price: "250000", buyer_name: "SAMPLE HOMES LLC", seller_name: "PAT EXAMPLE" },
    // house 2: a $1 deed in 2025 is not a sale
    { pin: "2", sale_date: "2025-05-01T00:00:00.000", sale_price: "1", sale_filter_less_than_10k: true },
    // condo 3: sold in 2025, but its 2024 record already names the buyer (rewritten after the sale)
    { pin: "3", sale_date: "2025-07-01T00:00:00.000", sale_price: "180000", buyer_name: "NEW BUYER", seller_name: "FORMER SELLER" },
    // not in the universe: ignored
    { pin: "9", sale_date: "2025-07-01T00:00:00.000", sale_price: "180000" },
  ]);
  b.addAddresses(2024, [
    { pin: "1", mail_address_name: "PAT EXAMPLE", mail_address_full: "55 DEMO RD", mail_address_city_name: "DEMO CITY", mail_address_state: "OH", prop_address_full: "10 S SAMPLE ST" },
    { pin: "2", mail_address_name: "LEE MOCK", mail_address_full: "12 S SAMPLE ST", mail_address_city_name: "CHICAGO", mail_address_state: "IL", prop_address_full: "12 S SAMPLE ST" },
    { pin: "3", mail_address_name: "NEW BUYER", mail_address_full: "14 S SAMPLE ST 2A", mail_address_city_name: "CHICAGO", mail_address_state: "IL", prop_address_full: "14 S SAMPLE ST" },
    { pin: "4", mail_address_name: "TEST HOLDINGS LLC", mail_address_full: "700 W PLACEHOLDER AVE", mail_address_city_name: "CHICAGO", mail_address_state: "IL", prop_address_full: "16 S SAMPLE ST" },
    { pin: "5", mail_address_name: "TEST HOLDINGS LLC", mail_address_full: "700 W PLACEHOLDER AVE", mail_address_city_name: "CHICAGO", mail_address_state: "IL", prop_address_full: "18 S SAMPLE ST" },
  ]);
  const [fold] = b.folds([{ snapshotYear: 2024, labelYear: 2025 }, { snapshotYear: 2023, labelYear: 2025 }]);
  const find = (p: Partial<SellCell>) => fold.cells.find((c) => Object.entries(p).every(([k, v]) => (c as any)[k] === v));

  it("skips a year with no records", () => {
    expect(b.folds([{ snapshotYear: 2023, labelYear: 2025 }])).toEqual([]);
  });
  it("counts every house once, with what its record showed before the label year", () => {
    expect(fold.cells.reduce((a, c) => a + c.n, 0)).toBe(5);
    expect(find({ oos: 1, tenure: 14 })).toMatchObject({ kind: "house", abs: 0, biz: 0, homes: 0, n: 1, sold: 1, soldBiz: 1 });
    expect(find({ kind: "house", oos: 0, abs: 0, tenure: -1 })).toMatchObject({ n: 1, sold: 0 });
    expect(find({ kind: "condo" })).toMatchObject({ abs: 0, tenure: -1, n: 1, sold: 1, soldBiz: 0 });
    // two homes whose tax bill goes to the same other address, owned by a company
    expect(find({ kind: "small_multi" })).toMatchObject({ abs: 1, biz: 1, homes: 1, n: 1, sold: 0 });
    expect(find({ kind: "house", abs: 1 })).toMatchObject({ biz: 1, homes: 1, n: 1 });
  });
  it("measures how many records were rewritten after the sale", () => {
    expect(fold.leak).toEqual({ checked: 2, seller: 1, buyerOnly: 1 });
  });
});

describe("runSell and the report", () => {
  const snap: SellSnapshot = {
    market: "Testville", source: "Test County records", fetchedAt: "2026-12-23T12:00:00.000Z", salesSince: 2000,
    folds: [
      { labelYear: 2024, snapshotYear: 2023, cells: world(), leak: { checked: 5000, seller: 4500, buyerOnly: 20 } },
      { labelYear: 2025, snapshotYear: 2024, cells: world(500), leak: { checked: 5000, seller: 4500, buyerOnly: 20 } },
      { labelYear: 2025, snapshotYear: 2023, cells: world(250), leak: { checked: 5000, seller: 4600, buyerOnly: 5 } },
    ],
    notes: ["A note."],
  };
  const r = runSell(snap);
  it("fits on the earlier year and tests on the later one, from the freshest trusted records", () => {
    expect(r.model?.trainedOnYear).toBe(2024);
    expect(r.test).toMatchObject({ labelYear: 2025, snapshotYear: 2024 });
    expect(r.train).toMatchObject({ labelYear: 2024, snapshotYear: 2023 });
    expect(r.others.map((o) => o.snapshotYear)).toEqual([2023]);
    expect(r.verdict?.ships).toBe(true);
    expect(r.notes).toEqual(["A note."]);
  });
  it("steps back a year when the county rewrote the fresher records after the sales", () => {
    const rewritten = { checked: 5000, seller: 500, buyerOnly: 4100 }, fine = { checked: 5000, seller: 4100, buyerOnly: 20 };
    const late = runSell({
      ...snap,
      folds: [
        { labelYear: 2024, snapshotYear: 2023, cells: world(), leak: rewritten },
        { labelYear: 2024, snapshotYear: 2022, cells: world(100), leak: fine },
        { labelYear: 2025, snapshotYear: 2024, cells: world(500), leak: rewritten },
        { labelYear: 2025, snapshotYear: 2023, cells: world(250), leak: fine },
      ],
    });
    expect(late.test).toMatchObject({ labelYear: 2025, snapshotYear: 2023 });
    expect(late.train).toMatchObject({ labelYear: 2024, snapshotYear: 2022 });
    expect(late.model?.trainedOnYear).toBe(2024);
    expect(late.verdict?.ships).toBe(true);
    expect(late.others.map((o) => `${o.snapshotYear}>${o.labelYear}`)).toEqual(["2023>2024", "2024>2025"]);
    expect(late.notes[0]).toContain("set aside by the age check");
    expect(late.notes[0]).toContain("82.0%");
    const md = sellMarkdown(late);
    expect(md).toContain("Also graded, not trusted: 2024 records against 2025 sales");
    expect(md).toContain("scored from its 2023 tax-bill record");
  });
  it("when no age of record passes, it grades the freshest and ships nothing", () => {
    const bad = { checked: 5000, seller: 500, buyerOnly: 4100 };
    const none = runSell({ ...snap, folds: snap.folds.map((f) => ({ ...f, leak: bad })) });
    expect(none.test).toMatchObject({ labelYear: 2025, snapshotYear: 2024 });
    expect(none.verdict?.ships).toBe(false);
  });
  it("with one year there is nothing to fit, so no model and no verdict", () => {
    const one = runSell({ ...snap, folds: [snap.folds[1]] });
    expect(one.model).toBeUndefined();
    expect(one.verdict).toBeUndefined();
    expect(sellMarkdown(one)).toContain("Scout's points today");
  });
  it("writes a report with no house, owner or parcel in it", () => {
    const md = sellMarkdown(r);
    expect(md).toContain("## RE-Bench: sell backtest, Testville");
    expect(md).toContain("| Scout's points today, any sale |");
    expect(md).toContain("**Verdict: the learned score earns a place.**");
    expect(md).toContain("- A note.");
    expect(md).not.toMatch(/undefined|NaN|\bpin\b/i);
    // every table row has the same number of cells as its header
    const lines = md.split("\n");
    lines.forEach((l, i) => {
      if (/^\| ---/.test(l)) {
        const cols = lines[i - 1].split("|").length;
        for (let j = i + 1; j < lines.length && lines[j].startsWith("|"); j++) expect(lines[j].split("|").length).toBe(cols);
      }
    });
  });
});
