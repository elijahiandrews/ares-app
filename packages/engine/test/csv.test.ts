import { describe, expect, it } from "vitest";
import { csvCell, csvFileName, toCsv } from "../src/csv";

describe("csv export", () => {
  it("quotes commas, quotes and line breaks", () => {
    expect(csvCell('12 Main St, Detroit')).toBe('"12 Main St, Detroit"');
    expect(csvCell('say "hi"')).toBe('"say ""hi"""');
    expect(csvCell("a\nb")).toBe('"a\nb"');
  });
  it("blocks spreadsheet formulas", () => {
    expect(csvCell("=HYPERLINK(1)")).toBe("'=HYPERLINK(1)");
    expect(csvCell("+1")).toBe("'+1");
    expect(csvCell("@x")).toBe("'@x");
    expect(csvCell(-5)).toBe("-5");
  });
  it("keeps numbers and empties", () => {
    expect(csvCell(12000)).toBe("12000");
    expect(csvCell(null)).toBe("");
    expect(csvCell(undefined)).toBe("");
    expect(csvCell(NaN)).toBe("");
  });
  it("builds a file with a header row", () => {
    const out = toCsv([{ a: "x", b: 1 }, { a: "y, z", b: null }], [
      { label: "A", value: (r) => r.a },
      { label: "B", value: (r) => r.b },
    ]);
    expect(out).toBe('A,B\r\nx,1\r\n"y, z",\r\n');
  });
  it("names the file by date", () => {
    expect(csvFileName("leads", new Date("2026-12-07T12:00:00Z"))).toBe("acq-desk-leads-2026-12-07.csv");
  });
});
