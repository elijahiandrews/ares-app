/**
 * Bulk analyze (Acq.Desk Pro, 2026-12-16; migration 0047, `lookup` actions `bulk_work`). Paste or upload a list of
 * addresses and every one gets the same answer as a single analysis: value range from dated county sales, repairs,
 * max offer and the Analyst's verdict. Pure helpers: reading the list the user pasted, and one result row per house.
 */
import { analystVerdict, type Verdict } from "./agents";
import type { DealAnswer } from "./types";

export interface BulkRow {
  /** The street address as typed, trimmed (house number and street, maybe a unit). */
  address: string;
  /** A 5-digit ZIP when the line had one. */
  zip: string | null;
}

/** Rows per run on Acq.Desk Pro. The database holds the same numbers (plan_entitlements.bulk_rows). */
export const PRO_BULK_ROWS = 500;

const ZIP = /\b(\d{5})(?:-\d{4})?\b\s*$/;
const HEADER = /^(address|street|property|site|location)\b/i;

function cells(line: string): string[] {
  // CSV with quotes, or tab-separated (pasted from a spreadsheet)
  if (line.includes("\t")) return line.split("\t").map((c) => c.trim());
  const out: string[] = [];
  let cur = "";
  let q = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (q) {
      if (ch === '"' && line[i + 1] === '"') { cur += '"'; i++; }
      else if (ch === '"') q = false;
      else cur += ch;
    } else if (ch === '"') q = true;
    else if (ch === ",") { out.push(cur.trim()); cur = ""; }
    else cur += ch;
  }
  out.push(cur.trim());
  return out;
}

/**
 * Read a pasted list or a CSV: one house per line. Takes "123 Main St, Detroit, MI 48202", "123 Main St 48202",
 * a spreadsheet row with the address in the first column and a ZIP in any column, or a bare street address.
 * Skips blank lines, a header row and repeats (same address and ZIP). Keeps at most `max` rows and says how many it dropped.
 */
export function parseAddressList(text: string, max = PRO_BULK_ROWS): { rows: BulkRow[]; skipped: number; over: number } {
  const rows: BulkRow[] = [];
  const seen = new Set<string>();
  let skipped = 0;
  let over = 0;
  const lines = String(text ?? "").replace(/\r\n?/g, "\n").split("\n");
  lines.forEach((raw, i) => {
    const line = raw.trim();
    if (!line) return;
    if (i === 0 && HEADER.test(line)) return;
    const parts = cells(line).filter(Boolean);
    if (!parts.length) return;
    let zip: string | null = null;
    // a ZIP in its own column, or at the end of the last address piece
    for (const p of parts) if (/^\d{5}(-\d{4})?$/.test(p)) zip = p.slice(0, 5);
    if (!zip) {
      const m = parts.join(" ").match(ZIP);
      if (m) zip = m[1];
    }
    let street = parts[0].replace(ZIP, "").trim();
    // "123 Main St Detroit MI" typed without commas: keep only up to the street
    street = street.replace(/\s+(detroit|mi|michigan)\b.*$/i, "").replace(/[,\s]+$/, "");
    if (!/^\d+[a-z]?\s+\S/i.test(street)) { skipped++; return; }
    const key = `${street.toLowerCase().replace(/\s+/g, " ")}|${zip ?? ""}`;
    if (seen.has(key)) { skipped++; return; }
    seen.add(key);
    if (rows.length >= max) { over++; return; }
    rows.push({ address: street, zip });
  });
  return { rows, skipped, over };
}

/** One house's line in a bulk run: the numbers a list sorts on, plus the verdict. */
export interface BulkResult {
  address: string;
  zip: string;
  sqft: number;
  lowArv: number;
  highArv: number;
  rehab: number;
  maxOffer: number;
  /** The assignment fee built in (Wholesaler mode), else 0. */
  fee: number;
  comps: number;
  verdict: Verdict;
  why: string;
  /** Cash buyers with a purchase within a mile in the last 12 months. */
  buyersNearby: number;
}

export function bulkResult(a: DealAnswer): BulkResult {
  const comps = a.valuation.renovatedComps.length;
  const v = analystVerdict({ comps, maxOffer: a.offer.maxOffer, spread: a.valuation.spread ?? null });
  return {
    address: a.subject.address,
    zip: a.subject.zip,
    sqft: a.subject.sqft,
    lowArv: a.valuation.lowArv,
    highArv: a.valuation.highArv,
    rehab: a.offer.rehab,
    maxOffer: a.offer.maxOffer,
    fee: a.offer.fee ?? 0,
    comps,
    verdict: v.verdict,
    why: v.why,
    buyersNearby: a.buyers.filter((b) => (b.purchasesWithinMile ?? b.purchasesNearby) > 0).length,
  };
}

const ORDER: Record<Verdict, number> = { GO: 0, VERIFY: 1, PASS: 2 };

/** Best first: GO before VERIFY before PASS, then the highest max offer. Rows still waiting or failed go last. */
export function sortBulk<T extends { result: BulkResult | null; status: string }>(items: T[]): T[] {
  return [...items].sort((x, y) => {
    const a = x.result, b = y.result;
    if (!a && !b) return 0;
    if (!a) return 1;
    if (!b) return -1;
    return ORDER[a.verdict] - ORDER[b.verdict] || b.maxOffer - a.maxOffer;
  });
}
