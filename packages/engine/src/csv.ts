/**
 * CSV export (Desk Pro, Dec 7). Pure: rows in, one CSV string out (RFC 4180 quoting, CRLF line ends).
 * Cells that start with = + - @ (or a tab/CR) get a leading apostrophe so a spreadsheet never runs them
 * as formulas (CSV injection). Numbers stay numbers; null and undefined become empty cells.
 */
export type CsvColumn<T> = { label: string; value: (row: T) => string | number | boolean | null | undefined };

const RISKY = /^[=+\-@\t\r]/;

export function csvCell(v: string | number | boolean | null | undefined): string {
  if (v === null || v === undefined) return "";
  if (typeof v === "number") return Number.isFinite(v) ? String(v) : "";
  let s = String(v);
  if (RISKY.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function toCsv<T>(rows: T[], columns: CsvColumn<T>[]): string {
  const head = columns.map((c) => csvCell(c.label)).join(",");
  const body = rows.map((r) => columns.map((c) => csvCell(c.value(r))).join(","));
  return [head, ...body].join("\r\n") + "\r\n";
}

/** A dated file name, e.g. "acq-desk-leads-2026-12-07.csv". */
export const csvFileName = (what: string, today = new Date()) => `acq-desk-${what}-${today.toISOString().slice(0, 10)}.csv`;
