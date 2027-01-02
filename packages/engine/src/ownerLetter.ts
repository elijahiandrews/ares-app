/**
 * Letters to owners, which the user prints and mails (Dec 30, 2026: the AI test user got 9 of 13 contracts from letters,
 * and the app had none). AcqDesk mails nothing and buys nothing. The rules are the seller emails' (sellerOutreach.ts):
 * no price, range or value in writing; only public-record facts, never tickets, taxes or condition notices; a way to stop.
 * A letter also says who it is from and that it isn't from a government office or a lender.
 * One owner gets one letter, however many houses they have on the list. `letters_due` (migration 0084) picks who is due.
 */
import { NO_OWNER_NAME } from "./marketLeads";
import { cityForZip } from "./place";
import { greeting, openerLine, senderMissing, streetLine, type OutreachMode, type OutreachSender } from "./sellerOutreach";

export interface LetterLead {
  id: string;
  address: string;
  zip: string | null;
  owner: string | null;
  owner_mailing: string | null;
  signals: string[] | null;
}

export interface OwnerLetter {
  /** The leads this letter is about. */
  ids: string[];
  /** The address block: name, street, city state ZIP. */
  to: string[];
  houses: string[];
  body: string;
}

const COMPANY = /\b(LLC|L L C|INC|CORP|CORPORATION|LP|LLP|LTD|TRUST|HOLDINGS|PROPERTIES|INVESTMENTS|COMPANY|CO|BANK|ESTATE)\b/i;
const KEEP = /^(LLC|LP|LLP|INC|II|III|IV|PO|NE|NW|SE|SW|USA)$/i;
const title = (s: string) => s.toLowerCase().replace(/[a-z0-9']+/g, (w) => (KEEP.test(w) ? w.toUpperCase() : w[0].toUpperCase() + w.slice(1)));

/** "LOCKHART, KENDRA" reads "Kendra Lockhart" on an envelope; a company stays as recorded. */
export function envelopeName(owner: string | null): string {
  const n = (owner ?? "").trim();
  if (!n || n === NO_OWNER_NAME || /^OWNER\b/i.test(n)) return "Property Owner";
  const parts = n.split(",").map((x) => x.trim()).filter(Boolean);
  return title(parts.length === 2 && !COMPANY.test(n) ? `${parts[1]} ${parts[0]}` : n);
}

/** The mailing address as an envelope wants it, or null when the county's record can't be mailed to (no street or no ZIP). */
export function mailLines(mailing: string | null): string[] | null {
  const parts = (mailing ?? "").split(",").map((x) => x.replace(/\s+/g, " ").trim()).filter(Boolean);
  if (parts.length < 2 || !/^(\d|P\.? ?O\.? ?BOX)/i.test(parts[0])) return null;
  // Spaces are single and commas are ", " by now, so the end is matched exactly: no pattern here can run long on odd input.
  const all = parts.join(", "), last = all.match(/(?:, | )([A-Za-z]{2})(?:, | )(\d{5})(?:-?(\d{4}))?$/);
  if (!last) return null;
  const [end, st, zip, plus4] = last, head = all.slice(0, -end.length).split(", ");
  if (head.length < 2) return null; // the street and the town came as one piece: a person has to read it
  const city = head.pop()!;
  return [title(head.join(", ")), `${title(city)}, ${st.toUpperCase()} ${zip}${plus4 && plus4 !== "0000" ? `-${plus4}` : ""}`];
}

/** What a letter still needs from the user: a name, an address and a phone number to call. */
export const letterMissing = (s: OutreachSender): string[] => [...senderMissing(s), ...(s.phone?.trim() ? [] : ["your phone number"])];

const list = (x: string[]) => (x.length < 2 ? x.join("") : `${x.slice(0, -1).join(", ")} and ${x[x.length - 1]}`);

/** One letter for one owner's houses, or null when it can't be mailed. */
export function ownerLetter(leads: LetterLead[], sender: OutreachSender, mode: OutreachMode): OwnerLetter | null {
  const first = leads[0], lines = first && mailLines(first.owner_mailing);
  if (!first || !lines || letterMissing(sender).length) return null;
  const many = leads.length > 1, houses = leads.map((l) => streetLine(l.address));
  const city = cityForZip(first.zip), signals = [...new Set(leads.flatMap((l) => l.signals ?? []))];
  const named = first.owner?.includes(",") ? first.owner : null; // "SMITH JOHN" doesn't say which is the first name
  const shown = houses.length > 4 ? `${houses.slice(0, 4).join(", ")} and ${houses.length - 4} more` : list(houses);
  const it = many ? "any of them" : "it";
  const what = mode === "wholesaler"
    ? "I put houses under contract as they are. I may buy yours myself or pass the contract to another investor; a title company handles the closing either way."
    : "I buy houses as they are, and a title company handles the closing.";
  const opener = many ? null : openerLine({ address: first.address, signals });
  const body = [
    greeting({ address: first.address, sellerName: named }),
    "",
    `My name is ${sender.name!.trim()}, and I'm writing about your ${many ? "houses" : "house"} at ${shown}${city ? ` in ${city}` : ""}. ${what} No repairs, no cleaning, no agent fees.`,
    ...(opener ? ["", opener] : []),
    "",
    `Would you consider an offer on ${it}? Call me at ${phone(sender.phone!)}, or write to me at the address above. If you're not interested, there's nothing you need to do.`,
    "",
    "Sincerely,",
    "",
    "",
    sender.name!.trim(),
    "",
    `If you'd rather not hear from me again, call or write and I'll take you off my list. If ${many ? "a house is" : "the house is"} listed with an agent, please disregard this letter. This is a private letter. It isn't from a government office or a lender.`,
  ].join("\n");
  return { ids: leads.map((l) => l.id), to: [envelopeName(first.owner), ...lines], houses, body };
}

function phone(p: string): string {
  const d = p.replace(/\D/g, "").slice(-10);
  return d.length === 10 ? `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}` : p.trim();
}

/** One letter an owner, in the order the leads came in. `skipped` are leads whose address can't be mailed to. */
export function ownerLetters(leads: LetterLead[], sender: OutreachSender, mode: OutreachMode): { letters: OwnerLetter[]; skipped: number } {
  const by = new Map<string, LetterLead[]>();
  for (const l of leads) { const k = `${l.owner ?? ""}|${l.owner_mailing ?? ""}`.toUpperCase(); (by.get(k) ?? by.set(k, []).get(k)!).push(l); }
  const letters: OwnerLetter[] = [];
  let skipped = 0;
  for (const g of by.values()) { const x = ownerLetter(g, sender, mode); if (x) letters.push(x); else skipped += g.length; }
  return { letters, skipped };
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** The sender's address as two lines when it ends in "Town, ST 12345". */
function fromLines(sender: OutreachSender): string[] {
  const whole = sender.address!.trim();
  const parts = whole.split(",").map((x) => x.replace(/\s+/g, " ").trim());
  const end = parts.length > 2 && parts.every(Boolean) && /^[A-Za-z]{2}\.? \d{5}(-\d{4})?$/.test(parts[parts.length - 1]);
  return [sender.name!.trim(), ...(end ? [parts.slice(0, -2).join(", "), parts.slice(-2).join(", ")] : [whole])];
}

/** Address labels, 30 to a letter-size sheet (1 by 2 5/8 inches), in the letters' order. */
export function labelsHtml(letters: OwnerLetter[]): string {
  const sheets: string[] = [];
  for (let i = 0; i < letters.length; i += 30) sheets.push(`<section>${letters.slice(i, i + 30).map((l) => `<div>${l.to.map(esc).join("<br>")}</div>`).join("")}</section>`);
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Address labels</title><style>@page{size:letter;margin:0}*{box-sizing:border-box}body{margin:0;font:9.5pt/1.25 Arial,Helvetica,sans-serif;color:#000}section{height:11in;padding:.5in .1875in 0;display:grid;grid-template-columns:repeat(3,2.625in);column-gap:.125in;grid-auto-rows:1in;align-content:start;break-after:page}section:last-child{break-after:auto}div{padding:.14in .15in}</style></head><body>${sheets.join("")}</body></html>`;
}

/** A page a letter: your address, theirs, the date and the words. */
export function lettersHtml(letters: OwnerLetter[], sender: OutreachSender, today = new Date()): string {
  const day = today.toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" });
  const from = fromLines(sender);
  const page = (l: OwnerLetter) => `<section><div class="from">${from.map(esc).join("<br>")}</div><div class="to">${l.to.map(esc).join("<br>")}</div><p class="day">${esc(day)}</p><div class="body">${esc(l.body)}</div></section>`;
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Letters to owners</title><style>@page{size:letter;margin:0}*{box-sizing:border-box}body{margin:0;font:12pt/1.45 Georgia,"Times New Roman",serif;color:#000}section{position:relative;min-height:11in;padding:3.4in 1in .75in;break-after:page}section:last-child{break-after:auto}.from{position:absolute;top:.6in;left:.5in;font-size:10pt;line-height:1.3}.to{position:absolute;top:2.05in;left:.75in;line-height:1.3}.day{margin:0 0 .25in}.body{white-space:pre-wrap}</style></head><body>${letters.map(page).join("")}</body></html>`;
}
