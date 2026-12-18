/**
 * State wholesaling rules for Closer's wholesale checklist (claude/Strategy.md Part 1 §3, checked Dec 7, 2026).
 * States regulate wholesaling; none here bans it. Each line is dated and sourced and says "not legal advice":
 * the user's title company or attorney confirms what applies. Re-checked by Command; a state not listed gets no line.
 */
export interface WholesaleRule {
  state: string;
  rule: string;
  source: string;
  /** When the rule was last checked (ISO date). */
  checked: string;
}

export const WHOLESALE_RULES: Record<string, WholesaleRule> = {
  CT: { state: "CT", rule: "wholesalers must register with the Department of Consumer Protection (from July 1, 2026) and give a disclosure report signed by you and the seller", source: "portal.ct.gov/wholesaling", checked: "2026-12-07" },
  MO: { state: "MO", rule: "give the seller a written disclosure at least 14 days before closing (2026 law)", source: "States Newsroom, Sep 28, 2026", checked: "2026-12-07" },
  LA: { state: "LA", rule: "Act 807 (2026): written disclosures before signing, the mandatory cancellation notice form, and the deposit returned on rescission; the bill text sets earnest money of at least 1% held in escrow", source: "legis.la.gov, HB 468", checked: "2026-12-07" },
  OH: { state: "OH", rule: "give a clear written statement that you are acting as a wholesaler", source: "Marshall Dennehey summary", checked: "2026-12-07" },
  OR: { state: "OR", rule: "register as a wholesaler (or hold a broker license) and disclose it in all advertising (since July 1, 2025)", source: "oregon.gov/rea", checked: "2026-12-07" },
  IL: { state: "IL", rule: "only one assignment per 12 months without a real estate broker license", source: "Illinois Real Estate License Act, attorney summary Apr 2026", checked: "2026-12-07" },
  MI: { state: "MI", rule: "no wholesaling law yet; HB 5366 (in committee) would add licensing, disclosures and a 5-business-day seller cancellation right", source: "michiganvotes.org", checked: "2026-12-07" },
};

const nice = (iso: string) => new Date(`${iso}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });

/** One line for the user's state, or null when we have nothing checked for it. */
export function wholesaleRuleLine(state: string | null | undefined): string | null {
  const r = WHOLESALE_RULES[(state ?? "").trim().toUpperCase()];
  if (!r) return null;
  return `${r.state}: ${r.rule} (source: ${r.source}, checked ${nice(r.checked)}). Not legal advice; confirm with your title company or attorney.`;
}
