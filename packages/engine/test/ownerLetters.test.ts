import { describe, expect, it } from "vitest";
import { askFloor, askPrice, askWhy, startAsk } from "../src/buyerAsk";
import { envelopeName, labelsHtml, letterMissing, lettersHtml, mailLines, ownerLetter, ownerLetters, type LetterLead } from "../src/ownerLetter";
import { hasNumberForSeller } from "../src/sellerOutreach";
import { buildLeads } from "../src/sources/detroitLeads";

const me = { name: "Sam Sample", phone: "3135550100", address: "PO Box 12, Testville, MI 48299" };
const lead = (o: Partial<LetterLead> = {}): LetterLead => ({ id: "1", address: "123 TEST ST", zip: "12345", owner: "SAMPLE, PAT", owner_mailing: "9 EXAMPLE AVE, TESTVILLE, MI, 48299", signals: ["absentee"], ...o });

describe("an address the post office can use", () => {
  it("reads the shapes counties publish", () => {
    expect(mailLines("9 EXAMPLE AVE, TESTVILLE, MI, 48299")).toEqual(["9 Example Ave", "Testville, MI 48299"]);
    expect(mailLines("PO BOX 77, TESTVILLE, FL 33000-1234")).toEqual(["PO Box 77", "Testville, FL 33000-1234"]);
    expect(mailLines("9 EXAMPLE AVE, APT 2, TESTVILLE, MI, 482991234")).toEqual(["9 Example Ave, Apt 2", "Testville, MI 48299-1234"]);
  });
  it("prints nothing it can't be sure of", () => {
    for (const bad of [null, "", "9 EXAMPLE AVE, TESTVILLE, MI", "9 EXAMPLE AVE TESTVILLE MI 48299", "C/O SAMPLE, TESTVILLE, MI, 48299"]) expect(mailLines(bad), String(bad)).toBeNull();
  });
  it("puts a person's first name first and leaves a company alone", () => {
    expect(envelopeName("SAMPLE, PAT")).toBe("Pat Sample");
    expect(envelopeName("EXAMPLE HOLDINGS, LLC")).toBe("Example Holdings, LLC");
    expect(envelopeName(null)).toBe("Property Owner");
  });
  it("comes with the ZIP from Scout, and only a real one", () => {
    const row = { parcel_id: "1", address: "123 TEST", zip_code: "48202", taxpayer_1: "SAMPLE, PAT", taxpayer_address: "9 EXAMPLE AVE", taxpayer_city: "TESTVILLE", taxpayer_state: "FL", taxpayer_zip_code: "33000", sale_date: null, property_class_description: "RESIDENTIAL-IMPROVED" };
    const none = { blight: new Set<string>(), vacant: new Set<string>(), landBank: new Map() };
    expect(mailLines(buildLeads([row], none)[0].owner_mailing)).toEqual(["9 Example Ave", "Testville, FL 33000"]);
    expect(buildLeads([{ ...row, taxpayer_zip_code: "0" }], none)[0].owner_mailing).toBe("9 EXAMPLE AVE, TESTVILLE, FL");
  });
});

describe("the letter", () => {
  it("never carries a price and always says who it's from, that it's private and how to stop", () => {
    for (const mode of ["investor", "wholesaler"] as const) for (const signals of [["out_of_state"], ["vacant", "blight"], ["long_held"], []]) {
      const b = ownerLetter([lead({ signals })], me, mode)!.body;
      expect(hasNumberForSeller(b)).toBe(false);
      expect(b).not.toMatch(/ticket|blight|tax|foreclos/i);
      expect(b).toContain("(313) 555-0100");
      expect(b).toMatch(/take you off my list/);
      expect(b).toMatch(/isn't from a government office or a lender/);
    }
  });
  it("tells the owner a wholesaler may pass the contract on", () => {
    expect(ownerLetter([lead()], me, "wholesaler")!.body).toMatch(/pass the contract to another investor/);
    expect(ownerLetter([lead()], me, "investor")!.body).not.toMatch(/another investor/);
  });
  it("greets by first name only when the record shows which name that is", () => {
    expect(ownerLetter([lead()], me, "investor")!.body).toMatch(/^Hi Pat,/);
    expect(ownerLetter([lead({ owner: "SAMPLE PAT" })], me, "investor")!.body).toMatch(/^Hello,/);
  });
  it("is one letter for an owner with several houses", () => {
    const { letters, skipped } = ownerLetters([lead(), lead({ id: "2", address: "456 DEMO ST" }), lead({ id: "3", owner: "OTHER, KIM" }), lead({ id: "4", owner: "NOZIP, LEE", owner_mailing: "1 EXAMPLE AVE, TESTVILLE, MI" })], me, "investor");
    expect(letters.map((l) => l.ids)).toEqual([["1", "2"], ["3"]]);
    expect(letters[0].body).toContain("your houses at 123 Test St and 456 Demo St");
    expect(skipped).toBe(1);
  });
  it("waits for a name, an address and a phone number", () => {
    expect(letterMissing({ name: null, phone: null, address: null })).toHaveLength(3);
    expect(ownerLetter([lead()], { ...me, phone: null }, "investor")).toBeNull();
  });
  it("prints names as text, never as code", () => {
    const l = [ownerLetter([lead({ owner: "<img src=x onerror=alert(1)>" })], me, "investor")!];
    for (const h of [lettersHtml(l, me), labelsHtml(l)]) { expect(h).not.toMatch(/<img/i); expect(h).not.toMatch(/<script/i); }
    expect(lettersHtml(l, me)).toContain("PO Box 12<br>Testville, MI 48299");
    expect(labelsHtml(Array(31).fill(l[0])).match(/<section>/g)).toHaveLength(2);
  });
});

describe("what to ask a buyer", () => {
  it("starts at what the desk's numbers leave a buyer, never under contract plus fee", () => {
    expect(startAsk({ contract: 40000, maxOffer: 69800, fee: 10000 })).toBe(79800);
    expect(startAsk({ contract: 90000, maxOffer: 73900, fee: 10000 })).toBe(100000);
    expect(startAsk({ contract: 40000, maxOffer: null, fee: 10000 })).toBe(50000);
  });
  it("keeps the user's own price, until a buyer has agreed to one", () => {
    const d = { contract: 40000, maxOffer: 69800, fee: 10000 };
    expect(askPrice({ ...d, saved: 65000 })).toBe(65000);
    expect(askPrice({ ...d, saved: 39000 })).toBe(79800);
    expect(askPrice({ ...d, saved: 65000, assignment: 75000 })).toBe(75000);
    expect(askFloor({ ...d, saved: 65000 })).toBe(50000);
    expect(askPrice({ maxOffer: 0, fee: 10000 })).toBeNull();
  });
  it("shows nearby purchases as evidence and promises nothing", () => {
    const t = askWhy({ contract: 40000, maxOffer: 69800, fee: 10000 }, { low: 67000, high: 173000, comps: Array(8).fill(0) });
    expect(t).toContain("$79,800"); expect(t).toContain("$50,000"); expect(t).toContain("ran from $67,000 to $173,000");
    expect(t).not.toMatch(/will (pay|sell)|guarantee/i);
  });

  it("reads odd input quickly", () => {
    const from = Date.now();
    expect(mailLines("1 A St, " + "\t ,".repeat(60_000) + "x")).toBeNull();
    expect(mailLines("1 A St" + ", B".repeat(60_000) + " MI")).toBeNull();
    expect(Date.now() - from).toBeLessThan(1500);
  });
  it("reads a town and state with or without commas", () => {
    expect(mailLines("12 Sample St, Tampa, FL, 33601")).toEqual(["12 Sample St", "Tampa, FL 33601"]);
    expect(mailLines("12  Sample St,Tampa FL 33601-1234")).toEqual(["12 Sample St", "Tampa, FL 33601-1234"]);
    expect(mailLines("12 Sample St Tampa FL 33601")).toBeNull();
  });
});
