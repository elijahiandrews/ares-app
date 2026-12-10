/**
 * Display formatting. County records come back in ALL CAPS ("303 MARSTON", "SMITH, ANN",
 * "DANI ZUKO USA LLC"); people read them better as "303 Marston". Raw values stay in the
 * database; these only change how they read on screen and in messages.
 */

// Words that stay upper case.
const KEEP = new Set(["LLC", "INC", "LP", "LLP", "LTD", "PLLC", "USA", "US", "PO", "NE", "NW", "SE", "SW", "II", "III", "IV", "DBA", "LLLP", "ARV", "ZIP", "PDF", "MLS", "HOA"]);
const STATES = new Set("AL AK AZ AR CA CO CT DE DC FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY".split(" "));

function word(w: string, prev: string): string {
  if (KEEP.has(w)) return w;
  // a state code right after a comma ("ATLANTA, GA")
  if (w.length === 2 && STATES.has(w) && /,\s*$/.test(prev)) return w;
  const lower = w.toLowerCase();
  let out = lower.charAt(0).toUpperCase() + lower.slice(1);
  out = out.replace(/(['-])([a-z])/g, (_, p, c) => p + c.toUpperCase()); // O'Neil, Smith-Jones
  if (/^Mc[a-z]{2,}/.test(out)) out = "Mc" + out.charAt(2).toUpperCase() + out.slice(3); // McDougall
  return out;
}

/** Title-case every ALL-CAPS word ("303 MARSTON" -> "303 Marston"), keeping LLC, PO, state codes. */
export function titleCase(s: string): string {
  return s
    .replace(/\b(\d+)(ST|ND|RD|TH)\b/g, (_, n, o) => n + o.toLowerCase())
    .replace(/[A-Z][A-Z'-]*[A-Z]|[A-Z]/g, (w, offset: number, all: string) => {
      // only touch whole words
      const before = all.charAt(offset - 1);
      const after = all.charAt(offset + w.length);
      if (/[a-z]/.test(before) || /[a-z]/.test(after)) return w;
      return w.length === 1 ? w : word(w, all.slice(Math.max(0, offset - 3), offset));
    });
}

/** Fix a value only if it's shouting (no lower-case letters at all). Leaves "Motor City Rehab" alone. */
export const nice = <T extends string | null | undefined>(s: T): T => (s && !/[a-z]/.test(s) ? (titleCase(s) as T) : s);

/** Fix ALL-CAPS runs inside a sentence ("Follow up on 303 MARSTON") without touching single acronyms like ASAP. */
export function niceRuns(s: string | null | undefined): string {
  if (!s) return s ?? "";
  return s.replace(/\b(\d{4}-\d{2}-\d{2})\b/g, (d) => niceDate(d)).replace(/\b[A-Z0-9][A-Z0-9'&.,-]*(?:\s+[A-Z0-9][A-Z0-9'&.,-]*)+\b/g, (run) => (/[A-Z]{3,}/.test(run) ? titleCase(run) : run));
}

/** "2026-08-27" -> "Aug 27, 2026" */
export function niceDate(iso: string | null | undefined): string {
  if (!iso) return "";
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  if (!m) return iso;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
}

/** "3135550111" -> "(313) 555-0111". Anything that isn't a 10-digit US number is shown as typed. */
export function nicePhone(p: string | null | undefined): string {
  if (!p) return "";
  const d = p.replace(/\D/g, "").replace(/^1(?=\d{10}$)/, "");
  return d.length === 10 ? `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}` : p;
}

/** Detroit ZIPs (48201-48243, 48288) read "Detroit, MI 48202"; other ZIPs read "ZIP 12345" until their county's place names are loaded. */
export const cityLine = (zip?: string | null) => {
  if (!zip) return "";
  const n = Number(zip.slice(0, 5));
  return (n >= 48201 && n <= 48243) || n === 48288 ? `Detroit, MI ${zip}` : `ZIP ${zip}`;
};

/** The address with its place, for links and subjects: "1450 Main St, Detroit, MI 48202" or "1450 Main St 33139". */
export const fullAddress = (address: string, zip?: string | null) => {
  const c = cityLine(zip);
  return c.startsWith("ZIP ") ? `${address} ${c.slice(4)}` : c ? `${address}, ${c}` : address;
};

/** "$83,900" for placeholders and hints. */
export const dollars = (n: number | null | undefined) => (n == null ? "" : "$" + Math.round(n).toLocaleString("en-US"));

/** AbortSignal.timeout isn't on every phone's JavaScript engine; build it by hand. */
export function timeoutSignal(ms: number): AbortSignal {
  const c = new AbortController();
  setTimeout(() => c.abort(), ms);
  return c.signal;
}
