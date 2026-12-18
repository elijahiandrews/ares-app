import { describe, expect, it } from "vitest";
import {
  BID_NOTE, DEAL_FILE_NOTE, SELLER_CONSENT, SELLER_CONSENT_VERSION, TWINS_NOTE,
  buildDealFile, cleanBox, cleanQuote, cleanSellerRequest, dealFileIntact, dealFileStageOk, dealTwins, deskRecord, fingerprint, flipPairs,
  OPEN_TO_LENDERS_NOTE, cleanEmail, cleanFunder, confirmEmail, funderSees, mergeConfirmed, hestiaLive, quoteCost, routeSellerRequest, sortQuotes, standingBid, trackRecord, twinLine, zipBidPublic,
  type BidBuyer, type DealFileInput,
} from "../src/marketLoop";
import type { Sale, Subject } from "../src/types";

// Invented names, streets and prices only.
const TODAY = new Date("2026-12-18T12:00:00Z");
const sale = (o: Partial<Sale>): Sale => ({
  address: "100 SAMPLE", zip: "48224", saleDate: "2026-06-01", price: 50000, sqft: 1000, buyer: "SAMPLE HOMES LLC", seller: "JANE SAMPLE",
  armsLength: true, condition: "as-is", lat: 42.4, lng: -82.95, ...o,
});
const subject: Subject = { address: "500 SUBJECT", zip: "48224", sqft: 1000, lat: 42.4, lng: -82.95 };

describe("deal twins", () => {
  const flip = [
    sale({ address: "1 FLIP", saleDate: "2025-11-01", price: 38000 }),
    sale({ address: "1 FLIP", saleDate: "2026-06-01", price: 112000, condition: "renovated", buyer: "JOHN SAMPLE" }),
  ];
  it("pairs a purchase with the same house's resale", () => {
    const pairs = flipPairs(flip);
    expect(pairs).toHaveLength(1);
    expect(pairs[0].buy.price).toBe(38000);
    expect(pairs[0].resale.price).toBe(112000);
  });
  it("leaves out shells resold unfixed, quick flips and resales that aren't arm's length", () => {
    expect(flipPairs([sale({ address: "2 SHELL", saleDate: "2025-11-01", price: 10000 }), sale({ address: "2 SHELL", saleDate: "2026-06-01", price: 30000 })])).toHaveLength(0);
    expect(flipPairs([sale({ address: "3 FAST", saleDate: "2026-05-01", price: 38000 }), sale({ address: "3 FAST", saleDate: "2026-06-01", price: 112000 })])).toHaveLength(0);
    expect(flipPairs([flip[0], { ...flip[1], armsLength: false }])).toHaveLength(0);
  });
  it("uses the latest qualifying purchase as the buy", () => {
    const pairs = flipPairs([sale({ address: "1 FLIP", saleDate: "2025-02-01", price: 20000 }), ...flip]);
    expect(pairs[0].buy.saleDate).toBe("2025-11-01");
  });
  it("ranks the nearest first, keeps to a mile, and writes a plain line", () => {
    const far = [
      sale({ address: "9 FAR", saleDate: "2025-11-01", price: 40000, lat: 42.5, lng: -82.95 }),
      sale({ address: "9 FAR", saleDate: "2026-06-01", price: 120000, lat: 42.5, lng: -82.95 }),
    ];
    const close = flip.map((s) => ({ ...s, lat: 42.403, lng: -82.95 }));
    const twins = dealTwins(subject, [...far, ...close], TODAY);
    expect(twins.map((t) => t.address)).toEqual(["1 FLIP"]);
    expect(twins[0].daysHeld).toBe(212);
    expect(twins[0].spread).toBe(74000);
    expect(twins[0].line).toBe("Bought $38,000 in Nov 2025, resold $112,000 in Jun 2026 (7 months later), 0.2 miles away.");
  });
  it("falls back to the same ZIP without coordinates, and never returns the house itself", () => {
    const noGeo = flip.map((s) => ({ ...s, lat: null, lng: null }));
    expect(dealTwins(subject, noGeo, TODAY)[0].line).toContain("in 48224");
    expect(dealTwins({ ...subject, address: "1 flip" }, flip, TODAY)).toHaveLength(0);
    expect(dealTwins(subject, noGeo.map((s) => ({ ...s, zip: "48205" })), TODAY)).toHaveLength(0);
  });
  it("drops resales older than 24 months and says the gap isn't profit", () => {
    const old = [sale({ address: "4 OLD", saleDate: "2023-11-01", price: 38000 }), sale({ address: "4 OLD", saleDate: "2024-06-01", price: 112000 })];
    expect(dealTwins(subject, old, TODAY)).toHaveLength(0);
    expect(TWINS_NOTE).toMatch(/isn't profit/);
    expect(twinLine({ address: "x", zip: "48224", boughtDate: "2026-01-05", boughtPrice: 1, resoldDate: "2026-02-20", resoldPrice: 2, daysHeld: 46, spread: 1, sqft: null, miles: null })).toContain("(2 months later)");
  });
});

const buyer = (key: string, prices: number[], o: Partial<BidBuyer> = {}): BidBuyer => ({
  key, active: true, zips: ["48224"],
  purchases: prices.map((price, i) => ({ zip: "48224", saleDate: `2026-${String((i % 9) + 3).padStart(2, "0")}-10`, price, sqft: 1000, condition: "as-is" as const })),
  ...o,
});

describe("standing bid", () => {
  const three = [buyer("a", [50000, 60000]), buyer("b", [55000, 65000]), buyer("c", [58000, 70000])];
  it("states the middle half of what active buyers paid, with the count behind it", () => {
    const b = standingBid({ zip: "48224" }, three, TODAY);
    expect(b.status).toBe("bid");
    expect(b.buyers).toBe(3);
    expect(b.basis).toBe(6);
    expect(b.low).toBe(56000);
    expect(b.high).toBe(64000);
    expect(b.line).toBe("3 active cash buyers buy in 48224. They paid $56,000 to $64,000 for as-is houses there (6 purchases, newest Apr 2026).");
    expect(BID_NOTE).toMatch(/not an offer/);
  });
  it("scales to the house's size when the purchases have sizes", () => {
    const b = standingBid({ zip: "48224", sqft: 2000 }, three, TODAY);
    expect(b.sized).toBe(true);
    expect(b.low).toBe(112000);
    expect(b.line).toContain("this size");
  });
  it("says unknown, with the reason, under 3 buyers or 5 purchases", () => {
    expect(standingBid({ zip: "48224" }, [], TODAY).why).toBe("No active cash buyers have 48224 in their buy box yet.");
    expect(standingBid({ zip: "48224" }, three.slice(0, 2), TODAY).status).toBe("unknown");
    const thin = standingBid({ zip: "48224" }, [buyer("a", [50000]), buyer("b", [60000]), buyer("c", [70000])], TODAY);
    expect(thin.status).toBe("unknown");
    expect(thin.low).toBeNull();
    expect(thin.why).toContain("only 3 recent as-is purchases");
  });
  it("ignores other ZIPs, inactive buyers, portfolio deeds, fixed-up buys and old buys", () => {
    const noise = [
      buyer("d", [900000], { zips: ["48205"] }),
      buyer("e", [900000], { active: false }),
      { ...buyer("f", []), purchases: [{ zip: "48224", saleDate: "2026-06-01", price: 900000, sqft: 1000, condition: "as-is" as const, parcels: 12 }] },
      { ...buyer("g", []), purchases: [{ zip: "48224", saleDate: "2026-06-01", price: 900000, sqft: 1000, condition: "renovated" as const }] },
      { ...buyer("h", []), purchases: [{ zip: "48224", saleDate: "2024-06-01", price: 900000, sqft: 1000, condition: "as-is" as const }] },
    ];
    const b = standingBid({ zip: "48224" }, [...three, ...noise], TODAY);
    expect(b.high).toBe(64000);
    expect(b.buyers).toBe(6); // f, g and h are active in the ZIP; their odd purchases just don't price the bid
  });
  it("counts a confirmed buyer without letting their stated range move the bid", () => {
    const confirmed: BidBuyer = { key: "z", active: false, confirmed: true, zips: ["48224"], priceMin: 1, priceMax: 999999 };
    const b = standingBid({ zip: "48224" }, [...three, confirmed], TODAY);
    expect(b.buyers).toBe(4);
    expect(b.confirmed).toBe(1);
    expect(b.low).toBe(56000);
    expect(b.line).toContain("(1 confirmed their buy box)");
  });
  it("public ZIP line: no range under 8 purchases, never a name", () => {
    expect(zipBidPublic("48224", three, TODAY).low).toBeNull();
    expect(zipBidPublic("48224", three, TODAY).line).toBe("3 active cash buyers buy in 48224. Not enough recent purchases to show a price range.");
    const more = [...three, buyer("d", [52000, 61000, 66000])];
    const pub = zipBidPublic("48224", more, TODAY);
    expect(pub.low).toBe(55000);
    expect(pub.line).toMatch(/^4 active cash buyers bought as-is houses in 48224 for \$55,000 to \$65,000/);
    expect(JSON.stringify(pub)).not.toMatch(/"key"|SAMPLE/);
    expect(zipBidPublic("48205", three, TODAY).line).toBe("No active cash buyers found in 48205 in county records yet.");
  });
  it("cleans a buyer's own buy box", () => {
    expect(cleanBox({ zips: "48224, 48236 abc 48224", priceMin: "$40,000", priceMax: "90000", funds: "either" })).toEqual({ zips: ["48224", "48236"], priceMin: 40000, priceMax: 90000, asIs: true, funds: "either" });
    expect(cleanBox({ zips: [] })).toEqual({ problem: "Add at least one 5-digit ZIP you buy in." });
    expect(cleanBox({ zips: ["48224"], priceMin: 9, priceMax: 5 })).toEqual({ problem: "The lowest price is above the highest." });
  });
});

describe("seller requests", () => {
  const ok = { name: "Pat Sample", address: "123 Sample St", zip: "48224", phone: "(313) 555-0111", consent: true, consentVersion: SELLER_CONSENT_VERSION };
  it("saves the consent word for word", () => {
    const r = cleanSellerRequest(ok);
    expect(r).toMatchObject({ phone: "+13135550111", email: null, consentText: SELLER_CONSENT, consentVersion: SELLER_CONSENT_VERSION });
    expect(SELLER_CONSENT).toMatch(/up to 3 local investors/);
    expect(SELLER_CONSENT).toMatch(/not agreeing to sell/);
    expect(SELLER_CONSENT).toMatch(/STOP/);
  });
  it("refuses a request without the ticked, current consent or a way to reach the owner", () => {
    expect(cleanSellerRequest({ ...ok, consent: false })).toEqual({ problem: "Tick the box to say you want local investors to contact you." });
    expect(cleanSellerRequest({ ...ok, consent: "true" })).toHaveProperty("problem");
    expect(cleanSellerRequest({ ...ok, consentVersion: "2020-01-01" })).toEqual({ problem: "This page is out of date. Reload it and try again." });
    expect(cleanSellerRequest({ ...ok, phone: "" })).toEqual({ problem: "Add an email or a phone number so an investor can reach you." });
    expect(cleanSellerRequest({ ...ok, address: "Main St" })).toHaveProperty("problem");
    expect(cleanSellerRequest({ ...ok, phone: "", email: "pat@example.com" })).toMatchObject({ email: "pat@example.com", phone: null });
  });
  it("routes to at most 3 desks that cover the ZIP, longest wait first", () => {
    const desks = [
      { id: "a", zips: ["48224"], hasAccess: true, lastRoutedAt: "2026-12-10T00:00:00Z" },
      { id: "b", zips: ["48224"], hasAccess: true, lastRoutedAt: null },
      { id: "c", zips: ["48224"], hasAccess: false, lastRoutedAt: null },
      { id: "d", zips: ["48205"], hasAccess: true, lastRoutedAt: null },
      { id: "e", zips: ["48224"], hasAccess: true, lastRoutedAt: "2026-12-01T00:00:00Z" },
      { id: "f", zips: ["48224"], hasAccess: true, lastRoutedAt: "2026-12-15T00:00:00Z" },
    ];
    expect(routeSellerRequest("48224", desks)).toEqual(["b", "e", "a"]);
    expect(routeSellerRequest("48999", desks)).toEqual([]);
  });
});

const fileInput: DealFileInput = {
  mode: "wholesaler", address: "500 SUBJECT", zip: "48224", sqft: 1000, yearBuilt: 1948, madeOn: "2026-12-18",
  value: { low: 100000, high: 120000, confidence: "county-verified", source: "City of Detroit sales records", comps: [{ address: "7 COMP", saleDate: "2026-09-01", price: 115000, sqft: 1050, miles: 0.31 }] },
  twins: [], bid: null,
  repairs: { amount: 60000, level: "heavy", seen: true },
  contractPrice: 30000, exit: "assignment",
  taxes: { status: "behind", owed: 4200, source: "Wayne County Treasurer", checkedAt: "2026-12-17" },
  titleCompany: "Sample Title Co",
};

describe("deal file", () => {
  it("marks each section ready or says what's missing", () => {
    const f = buildDealFile(fileInput);
    expect(f.total).toBe(8);
    expect(f.ready).toBe(6);
    expect(f.missing).toEqual(["Finished flips nearby: No finished flips within a mile in the last 24 months.", "Who buys here: Buyers haven't been profiled in this market yet."]);
    expect(f.sections.find((s) => s.key === "price")?.lines[0].text).toBe("Seller accepted $30,000. The contract will be assigned.");
    expect(f.sections.find((s) => s.key === "taxes")?.lines[0]).toEqual({ text: "Property taxes are behind: $4,200 owed.", source: "Wayne County Treasurer", date: "2026-12-17" });
    expect(f.note).toBe(DEAL_FILE_NOTE);
  });
  it("isn't ready on thin comps, an unseen house, no contract or no exit", () => {
    const f = buildDealFile({ ...fileInput, value: { ...fileInput.value!, confidence: "thin" }, repairs: { amount: 60000, level: "heavy", seen: false }, exit: null, titleCompany: null });
    const not = f.sections.filter((s) => !s.ready).map((s) => s.key);
    expect(not).toEqual(["value", "twins", "bid", "repairs", "price", "closing"]);
    expect(buildDealFile({ ...fileInput, contractPrice: null }).sections.find((s) => s.key === "price")?.missing).toMatch(/Not under contract/);
    expect(buildDealFile({ ...fileInput, mode: "investor", exit: null }).sections.find((s) => s.key === "price")?.ready).toBe(true);
  });
  it("has a fingerprint that changes with any line and survives a round trip", () => {
    const f = buildDealFile(fileInput);
    expect(f.fingerprint).toMatch(/^[0-9a-f]{16}$/);
    expect(buildDealFile(fileInput).fingerprint).toBe(f.fingerprint);
    expect(buildDealFile({ ...fileInput, contractPrice: 30001 }).fingerprint).not.toBe(f.fingerprint);
    const copy = JSON.parse(JSON.stringify(f));
    expect(dealFileIntact(copy)).toBe(true);
    copy.sections[5].lines[0].text = "Seller accepted $20,000.";
    expect(dealFileIntact(copy)).toBe(false);
    expect(fingerprint("a")).not.toBe(fingerprint("b"));
  });
  it("carries no contract wording and only leaves the desk once under contract", () => {
    const text = JSON.stringify(buildDealFile(fileInput));
    expect(text).not.toMatch(/hereby|purchase agreement|binding/i);
    expect(dealFileStageOk("under_contract")).toBe(true);
    expect(dealFileStageOk("offer_sent")).toBe(false);
    expect(dealFileStageOk(null)).toBe(false);
  });
  it("checks and compares quotes", () => {
    const base = { kind: "lender", company: "Sample Lending", name: "Lee Sample", email: "lee@example.com" };
    expect(cleanQuote({ ...base, amount: "90,000", rate: "11%", points: 2, months: 6 })).toMatchObject({ amount: 90000, rate: 11, points: 2, months: 6 });
    expect(cleanQuote({ ...base, rate: 11 })).toEqual({ problem: "Add the loan amount." });
    expect(cleanQuote({ ...base, amount: 90000, rate: 80 })).toHaveProperty("problem");
    expect(cleanQuote({ ...base, kind: "title", fee: 950 })).toMatchObject({ kind: "title", fee: 950 });
    expect(cleanQuote({ ...base, kind: "broker" })).toHaveProperty("problem");
    const a = { kind: "lender" as const, amount: 100000, rate: 12, points: 1, months: 12, fee: null };
    const b = { kind: "lender" as const, amount: 100000, rate: 10, points: 2, months: 6, fee: null };
    expect(quoteCost(a)).toBe(13000);
    expect(quoteCost(b)).toBe(7000);
    expect(sortQuotes([a, b])[0]).toBe(b);
  });
});

describe("track records", () => {
  const p = (saleDate: string, o = {}) => ({ zip: "48224", saleDate, price: 50000, resoldAt: null, resoldPrice: null, ...o });
  it("reports what the deeds show", () => {
    const r = trackRecord({ name: "SAMPLE HOMES LLC", kind: "llc", buysTotal: 14, purchases: [p("2025-03-01", { resoldAt: "2025-10-01", resoldPrice: 110000 }), p("2026-02-01", { resoldAt: "2026-08-01", resoldPrice: 120000 }), p("2026-06-01"), p("2026-10-01", { zip: "48236" })] }, TODAY)!;
    expect(r.buys).toBe(14);
    expect(r.buys12m).toBe(3);
    expect(r.resales).toBe(2);
    expect(r.medianHoldDays).toBe(198);
    expect(r.standing).toBe("closes");
    expect(r.lines[0]).toBe("14 recorded purchases since Mar 2025; 3 in the last 12 months.");
    expect(r.lines[1]).toBe("2 bought and sold again, typically after 7 months.");
    expect(r.zips[0]).toBe("48224");
  });
  it("gives no record to a person with fewer than 3 purchases, or to nobody", () => {
    expect(trackRecord({ name: "JOHN SAMPLE", kind: "person", purchases: [p("2026-01-01"), p("2026-02-01")] }, TODAY)).toBeNull();
    expect(trackRecord({ name: "X LLC", kind: "llc", purchases: [] }, TODAY)).toBeNull();
    expect(trackRecord({ name: "X LLC", kind: "llc", buys12m: 7, purchases: [p("2026-01-01")] }, TODAY)?.standing).toBe("closes_often");
  });
  it("labels a desk's own closings as recorded by the user", () => {
    expect(deskRecord([], TODAY).line).toBe("No deals marked closed on Acq.Desk yet.");
    const d = deskRecord([{ closedAt: "2026-11-01T00:00:00Z" }, { closedAt: "2024-01-01T00:00:00Z" }, { closedAt: null }], TODAY);
    expect(d).toMatchObject({ closed: 2, closed12m: 1, source: "recorded by the user on Acq.Desk" });
  });
});

describe("buyers and lenders without an account", () => {
  it("writes one confirmation email that says what happens and how to undo it", () => {
    expect(cleanEmail(" Pat@Example.com ")).toBe("pat@example.com");
    expect(cleanEmail("nope")).toBeNull();
    for (const bad of ["a@b", "a@@b.co", "@b.co", "a b@c.co", "a@b.", "a@.co", `${"x".repeat(200)}@b.co`]) expect(cleanEmail(bad)).toBeNull();
    expect(cleanEmail("lee.sample+deals@mail.example.co")).toBe("lee.sample+deals@mail.example.co");
    const b = confirmEmail("buyer", "https://acqdesk.app/hestia/buy.html?c=x");
    expect(b.subject).toBe("Confirm your buy box on Hestia");
    expect(b.text).toContain("https://acqdesk.app/hestia/buy.html?c=x");
    expect(b.text).toMatch(/counted, never listed/);
    expect(b.text).toMatch(/If you didn't ask for this, ignore it/);
    expect(confirmEmail("lender", "L").text).toMatch(/waits for a person at Acq.Desk to check it/);
  });
  it("checks a lender's listing", () => {
    const base = { kind: "lender", company: "Example Lending", name: "Lee Sample", email: "lee@example.com", states: "mi, oh zz" };
    expect(cleanFunder({ ...base, loanMin: "$50,000", loanMax: "500000" })).toMatchObject({ states: ["MI", "OH"], loanMin: 50000, loanMax: 500000 });
    expect(cleanFunder({ ...base, states: "zz" })).toEqual({ problem: "Add at least one state you work in, like MI or OH." });
    expect(cleanFunder({ ...base, loanMin: 9, loanMax: 5 })).toHaveProperty("problem");
    expect(cleanFunder({ ...base, kind: "title", loanMin: 5 })).toMatchObject({ kind: "title", loanMin: null });
    expect(cleanFunder({ ...base, email: "x" })).toEqual({ problem: "Add a work email." });
  });
  it("shows a file only to a confirmed, approved lender in the house's state, once the desk opened it", () => {
    const f = { kind: "lender" as const, states: ["MI"], confirmed: true, approved: true, loanMin: 20000, loanMax: 200000 };
    const file = { open: true, state: "MI", contractPrice: 30000 };
    expect(funderSees(f, file)).toBe(true);
    expect(funderSees({ ...f, approved: false }, file)).toBe(false);
    expect(funderSees({ ...f, confirmed: false }, file)).toBe(false);
    expect(funderSees({ ...f, paused: true }, file)).toBe(false);
    expect(funderSees(f, { ...file, open: false })).toBe(false);
    expect(funderSees(f, { ...file, state: "OH" })).toBe(false);
    expect(funderSees(f, { ...file, state: null })).toBe(false);
    expect(funderSees(f, { ...file, contractPrice: 10000 })).toBe(false);
    expect(funderSees({ ...f, kind: "title" }, { ...file, contractPrice: 10000 })).toBe(true);
    expect(OPEN_TO_LENDERS_NOTE).toMatch(/the address, the accepted price/);
  });
  it("counts a buyer once when their checked claim matches a deed buyer", () => {
    const deed = [buyer("a", [50000]), buyer("b", [60000])];
    const merged = mergeConfirmed(deed, [
      { key: "box:1", active: false, confirmed: true, zips: ["48224", "48236"], claimKey: "a", claimVerified: true },
      { key: "box:2", active: false, confirmed: true, zips: ["48224"], claimKey: "b", claimVerified: false },
      { key: "box:3", active: false, confirmed: true, zips: ["48224"] },
    ]);
    expect(merged.map((m) => m.key)).toEqual(["a", "b", "box:2", "box:3"]);
    expect(merged[0].confirmed).toBe(true);
    expect(merged[0].zips).toEqual(["48224", "48236"]);
    expect(deed[0].confirmed).toBeUndefined();
  });
});

describe("switches", () => {
  it("is all off by default and ignores unknown words", () => {
    expect([...hestiaLive("")]).toEqual([]);
    expect([...hestiaLive(null)]).toEqual([]);
    expect([...hestiaLive("bids, records nonsense")]).toEqual(["bids", "records"]);
  });
  it("never has quotes on without files", () => {
    expect(hestiaLive("quotes").has("quotes")).toBe(false);
    expect(hestiaLive("files,quotes").has("quotes")).toBe(true);
    expect(hestiaLive("lenders,buyers").has("lenders")).toBe(false);
    expect([...hestiaLive("lenders,buyers,files")].sort()).toEqual(["buyers", "files", "lenders"]);
  });
});
