/**
 * Skip tracing: who to call or text about a property, and whether we may.
 *
 * Providers plug in behind one interface. Free routes (the tax roll and public lookups opened by hand) always run;
 * a paid provider runs only when the account has turned one on and set its key server-side.
 *
 * Rules that never bend here:
 * - A found number is never consent to text. Text OK comes only from the person opting in.
 * - A number is callable only after a Do Not Call check that came back clear, and never after do-not-contact.
 */
export type ContactKind = "phone" | "email" | "mailing" | "lookup";

export interface TracedContact {
  kind: ContactKind;
  value: string;
  /** The person or entity this contact belongs to. */
  name: string;
  /** Where it came from: "county tax roll", "LARA entity search", or a provider name. */
  source: string;
  /** Provider's own line type when it gives one. */
  lineType?: "mobile" | "landline" | "voip" | null;
  /** null = not checked yet. */
  dnc?: boolean | null;
}

export interface SkipTraceInput {
  owner: string;
  careOf?: string | null;
  mailing?: string | null;
  propertyAddress: string;
  zip: string;
}

export interface SkipTraceProvider {
  name: string;
  trace(input: SkipTraceInput): Promise<TracedContact[]>;
}

/** What the county and public records already give, at no cost. */
export function freeTrace(input: SkipTraceInput, entityLookupUrl: string): TracedContact[] {
  const out: TracedContact[] = [];
  if (input.mailing) out.push({ kind: "mailing", value: input.mailing, name: input.careOf || input.owner, source: "county tax roll" });
  if (/\b(LLC|L L C|INC|CORP|LP|LTD|TRUST|HOLDINGS|COMPANY|CO)\b/i.test(input.owner))
    out.push({ kind: "lookup", value: entityLookupUrl, name: input.owner, source: "LARA entity search (officers and resident agent)" });
  return out;
}

/** Run free routes, then the paid provider if one is on. A provider failure never loses the free results. */
export async function skipTrace(
  input: SkipTraceInput,
  entityLookupUrl: string,
  provider?: SkipTraceProvider | null,
): Promise<{ contacts: TracedContact[]; providerError: string | null }> {
  const contacts = freeTrace(input, entityLookupUrl);
  if (!provider) return { contacts, providerError: null };
  try {
    const found = await provider.trace(input);
    const seen = new Set(contacts.map((c) => `${c.kind}|${c.value}`));
    for (const c of found) {
      const value = c.kind === "phone" ? normalizePhone(c.value) : c.value.trim();
      if (!value || seen.has(`${c.kind}|${value}`)) continue;
      seen.add(`${c.kind}|${value}`);
      contacts.push({ ...c, value, dnc: c.dnc ?? null });
    }
    return { contacts, providerError: null };
  } catch (e) {
    return { contacts, providerError: e instanceof Error ? e.message : String(e) };
  }
}

/** "(313) 555-0199" -> "+13135550199"; anything that isn't a 10-digit U.S. number -> "". */
export function normalizePhone(raw: string): string {
  const d = raw.replace(/\D/g, "").replace(/^1(?=\d{10}$)/, "");
  return d.length === 10 ? `+1${d}` : "";
}

/** May the user tap Call on this number? Only after a clear DNC check, and never after do-not-contact. */
export function callable(c: Pick<TracedContact, "kind" | "dnc">, doNotContact = false): { ok: boolean; why: string } {
  if (c.kind !== "phone") return { ok: false, why: "Not a phone number" };
  if (doNotContact) return { ok: false, why: "Marked do not contact" };
  if (c.dnc == null) return { ok: false, why: "DNC not checked" };
  if (c.dnc) return { ok: false, why: "On the Do Not Call registry" };
  return { ok: true, why: "DNC checked: clear" };
}

/** Texting a traced number needs the person's own opt-in; tracing never grants it. */
export const textableFromTrace = (): false => false;
