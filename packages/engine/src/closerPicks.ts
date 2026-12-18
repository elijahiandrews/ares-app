/**
 * Closer's picks (from the retired Detroit desk; Elijah Dec 7: "the app replaces the desk"):
 * - back taxes and liens on the deal, as the user found them at the county treasurer or on the title commitment,
 * - the user's own title company and lender, named in Closer's checklist.
 *
 * Closer still makes checklists only: no contracts, no legal, tax or lending advice. Amounts are what the user
 * typed from a named source and date; Acq.Desk never estimates back taxes.
 */
import type { ChecklistItem } from "./agents";

export type TaxStatus = "current" | "delinquent" | "forfeited" | "unknown";

export interface CloserPicks {
  titleCompany?: string | null;
  titleContact?: string | null;
  lender?: string | null;
  lenderContact?: string | null;
  taxStatus?: TaxStatus | null;
  taxOwed?: number | null;
}

const money = (n: number) => `$${Math.round(n).toLocaleString("en-US")}`;
const named = (name?: string | null, contact?: string | null) => {
  const n = (name ?? "").trim();
  if (!n) return null;
  const c = (contact ?? "").trim();
  return c ? `${n} (${c})` : n;
};

/** Closer's checklist with the user's own title company, lender and the deal's back taxes filled in. Keys don't change. */
export function withPicks(items: ChecklistItem[], picks: CloserPicks = {}): ChecklistItem[] {
  const title = named(picks.titleCompany, picks.titleContact);
  const lender = named(picks.lender, picks.lenderContact);
  return items.map((i) => {
    let body = i.body;
    if (title && (i.key === "title" || i.key === "date" || i.key === "state" || i.key === "liens"))
      body = body.replace("your title company or real estate attorney", title).replace("your title company or attorney", title).replace(/^Ask title\b/, `Ask ${title}`).replace(/\bwith title\b/, `with ${title}`);
    if (lender && (i.key === "lender" || i.key === "funds"))
      body = body.replace("your lender", lender).replace("your cash or lender", `your cash or ${lender}`);
    if (i.key === "liens") {
      if (picks.taxStatus === "delinquent" || picks.taxStatus === "forfeited")
        body += `. You recorded back taxes${picks.taxOwed ? ` of ${money(picks.taxOwed)}` : ""}${picks.taxStatus === "forfeited" ? " (forfeited to the county)" : ""}: confirm the payoff on the title commitment and who pays it at closing`;
      else if (picks.taxStatus == null || picks.taxStatus === "unknown")
        body += ". Back taxes not checked on this deal yet: look them up at the county treasurer (TAXES AND LIENS on the deal)";
    }
    return body === i.body ? i : { ...i, body };
  });
}

/** Michigan's claim for money left after a tax-foreclosure sale (MCL 211.78t). Not legal advice. */
export const MI_SURPLUS_LINE =
  "If the owner loses this house to tax foreclosure, Michigan law lets them claim any money left over after the county's sale: they file Form 5743 with the county treasurer by July 1 after the foreclosure takes effect (MCL 211.78t). This isn't legal advice: the State Bar of Michigan Lawyer Referral Service is (800) 968-0738.";

/** What the deal screen says about taxes and liens, from what the user recorded. */
export function taxLines(
  t: { status: TaxStatus | null; owed: number | null; source?: string | null; checkedAt?: string | null },
  state: string | null | undefined,
): { headline: string; lines: string[] } {
  const st = (state ?? "").trim().toUpperCase();
  const when = t.checkedAt ? new Date(t.checkedAt).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }) : null;
  const src = [t.source?.trim(), when].filter(Boolean).join(", ");
  const lines: string[] = [];
  let headline: string;
  switch (t.status) {
    case "current":
      headline = "Taxes current";
      lines.push(`No back taxes on record${src ? ` (${src})` : ""}. Title still confirms liens, water bills and anything else owed.`);
      break;
    case "delinquent":
      headline = t.owed ? `Back taxes: ${money(t.owed)}` : "Back taxes owed";
      lines.push(`${t.owed ? `${money(t.owed)} in back taxes` : "Back taxes"} on record${src ? ` (${src})` : ""}. They are usually paid from the sale at closing; title confirms the payoff.`);
      lines.push("Ask the owner whether they're on a payment plan; it changes the payoff, not your max offer.");
      break;
    case "forfeited":
      headline = t.owed ? `Forfeited for taxes: ${money(t.owed)}` : "Forfeited for taxes";
      lines.push(`The house is forfeited to the county for unpaid taxes${t.owed ? ` (${money(t.owed)} owed)` : ""}${src ? ` (${src})` : ""}. Until foreclosure, the owner can still redeem it by paying, so a sale can still close; title confirms the payoff and the deadline.`);
      if (st === "MI") lines.push(MI_SURPLUS_LINE);
      break;
    default:
      headline = "Back taxes not checked";
      lines.push("Look the house up at the county treasurer and record what it says. Closer adds the payoff to the checklist.");
  }
  return { headline, lines };
}
