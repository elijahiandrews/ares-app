// Reads the Fulton County, GA assessor's yearly Sales Ratio Report (a PDF a person saved; needs pdftotext). No names in it.
import { execFileSync } from "node:child_process";
export interface ReportSale { id: string; luc: string; address: string; price: number; day: string; sqft: number | null; yearBuilt: number | null; market: boolean }
const MONTHS = "JAN FEB MAR APR MAY JUN JUL AUG SEP OCT NOV DEC".split(" ");
const num = (s: string) => Number(s.replace(/,/g, "")) || 0;
const ROW = /^(\S.{0,17}?)\s{2,}(\S+)\s+(\d{3})\s+[\d.,]*\s*[A-Z]\d\s+(.*?)\s+([\d,]+)\s+(\d\d)-([A-Z]{3})-(\d\d)\s+([\d,]+)\s*([\d.,]*)\s+(\d+)\s*([0-9A-Z]*)\s*$/;
export function readReport(pdf: string): ReportSale[] {
  const lines = execFileSync("pdftotext", ["-layout", pdf, "-"], { maxBuffer: 1 << 28 }).toString().split("\n").map((l) => l.replace(/\f/g, "").trimEnd()).filter((l) => /\d\d-[A-Z]{3}-\d\d/.test(l));
  const out: ReportSale[] = [];
  for (const l of lines) {
    const m = l.match(ROW);
    if (!m) continue;
    // year built, stories and living area are the last such trio before the grade
    const house = [...` ${m[4]} `.matchAll(/\s(\d{4})\s+([\d.]+)\s+([\d,]+)(?=\s)/g)].at(-1);
    out.push({
      id: m[1].replace(/\s+/g, ""), luc: m[3], address: m[4].split(/\s{2,}/)[0].trim(), price: num(m[9]), day: `20${m[8]}-${String(MONTHS.indexOf(m[7]) + 1).padStart(2, "0")}-${m[6]}`,
      sqft: house ? num(house[3]) || null : null, yearBuilt: house ? Number(house[1]) : null,
      // a ratio of exactly 1 is printed against the next column ("12   0"): the last code is still the validity code
      market: (m[12] !== "" ? m[12] : m[11]) === "0",
    });
  }
  console.log(pdf.split("/").pop(), "rows", lines.length, "unread", lines.length - out.length);
  if (lines.length - out.length > lines.length * 0.01) throw new Error("the report's layout has changed");
  return out;
}
