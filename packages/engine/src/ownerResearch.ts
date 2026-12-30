/**
 * Finding the owner, free routes only (from the retired Detroit desk's Envoy; Elijah Dec 7: no paid data or
 * skip-trace services without his OK). Three routes, all opened by the user:
 * - the county's mailing address for the owner (the tax roll),
 * - the state's business registry for owners that are companies (officers and resident agent),
 * - a one-tap web search.
 *
 * Rules that never bend here:
 * - A number the user finds is never consent to text (Text OK comes only from the person).
 * - A found number can't be called until the user confirms a clear Do Not Call check for it.
 */
import { traceLinks } from "./buyerEngine";
import { NO_OWNER_NAME } from "./marketLeads";
import { callable, normalizePhone } from "./skiptrace";

const COMPANY = /\b(LLC|L L C|INC|CORP|CORPORATION|LP|LLP|LTD|TRUST|HOLDINGS|PROPERTIES|INVESTMENTS|COMPANY|CO)\b/i;
export const DNC_REGISTRY_URL = "https://www.donotcall.gov";
/** Most Michigan cities' own assessing records. One house at a time, opened by the user: its terms don't allow automated reading. */
export const BSA_ONLINE_URL = "https://www.bsaonline.com";
/** The federal registry businesses search before calling (registration needed; the first 5 area codes are free). */
export const DNC_BUSINESS_URL = "https://telemarketing.donotcall.gov";

export interface OwnerRecord {
  owner: string | null;
  ownerMailing: string | null;
  /** The property, for the web search. */
  address: string;
  city?: string | null;
  /** Two-letter state of the property (which business registry to open). */
  state?: string | null;
}

export interface OwnerRoute {
  label: string;
  /** A URL to open, or null for a fact to read (the mailing address). */
  url: string | null;
  value?: string;
  why: string;
}

/** The owner's name as the county shows it, or null when it publishes none. */
export const publishedOwner = (owner: string | null | undefined) => (owner && owner !== NO_OWNER_NAME ? owner : null);

export const isCompanyOwner = (owner: string | null | undefined) => !!owner && COMPANY.test(owner);

/** The free routes to the owner of one house, in the order to try them. */
export function ownerRoutes(r: OwnerRecord): OwnerRoute[] {
  const out: OwnerRoute[] = [];
  const owner = (r.owner ?? "").trim();
  const st = (r.state ?? "MI").trim().toUpperCase() || "MI";
  if (r.ownerMailing?.trim())
    out.push({ label: "Owner's mailing address (county tax roll)", url: null, value: r.ownerMailing.trim(), why: owner === NO_OWNER_NAME && !/\d{5}(-\d{4})?$/.test(r.ownerMailing.trim())
      ? "Where the tax bill goes. The county shows only the street line, so get the city and ZIP from the record below before mailing."
      : "Where the tax bill goes. A letter here reaches the owner even when no phone or email is public." });
  if (!owner) return out;
  if (owner === NO_OWNER_NAME) {
    // No name to search for: send the user to where the name is
    if (st === "MI")
      out.push({ label: "City property records (BS&A Online)", url: BSA_ONLINE_URL, why: "The county doesn't publish the owner's name. Pick the city, then search the house address: many cities show the owner and full mailing address. Some charge a small fee." });
    out.push({ label: "Find the assessor's record", url: `https://www.google.com/search?q=${encodeURIComponent(`${r.address} ${(r.city ?? "").trim() || st} property assessor record`.trim())}`, why: "The county doesn't publish the owner's name in its open data. The local assessor's office can tell you who owns the house." });
    return out;
  }
  if (isCompanyOwner(owner)) {
    const reg = traceLinks(owner, st).find((l) => /registry/i.test(l.label));
    if (reg) out.push({ label: reg.label, url: reg.url, why: `Search "${owner}" for its officers and resident agent: the people behind the company.` });
  }
  const city = (r.city ?? "").trim();
  const q = isCompanyOwner(owner) ? `"${owner}" ${city || st}` : `"${owner}" ${city || r.address}`;
  out.push({ label: "Web search", url: `https://www.google.com/search?q=${encodeURIComponent(q.trim())}`, why: isCompanyOwner(owner) ? "A company website or business listing often has a phone and email." : "Look for a public business or listing contact. Don't use paid people-search sites." });
  return out;
}

/** Activity-log lines that carry a found number and its DNC check, so the check can be read back. */
export const foundNumberLine = (phone: string, source: string) => `Owner number found (${source.replace(/[()]/g, "").trim()}): ${normalizePhone(phone)}. Not consent to text. Check Do Not Call before calling.`;
export const dncClearLine = (phone: string) => `Do Not Call checked, clear: ${normalizePhone(phone)}`;
export const dncListedLine = (phone: string) => `Do Not Call checked, listed: ${normalizePhone(phone)}. Don't call.`;

/** The ten digits to look a number up by across the desk's log, or null when it isn't a U.S. number. */
export const phoneDigits = (phone: string | null | undefined): string | null => normalizePhone(phone ?? "").slice(-10) || null;

/**
 * May the user call this number from the deal? Numbers the user found through owner research need a clear DNC check
 * first (`callable`). `events` must hold the whole desk's notes on the number, not one deal's: an owner of two houses has one
 * phone, and a number listed on one deal is listed on all of them. Numbers the person gave the user themselves (typed in under People, no "found" line) are theirs to call.
 */
export function callGate(phone: string | null | undefined, events: { body: string | null; created_at: string }[]): { ok: boolean; why: string; found: boolean } {
  const n = normalizePhone(phone ?? "");
  if (!n) return { ok: false, why: "Not a U.S. phone number", found: false };
  const mine = events.filter((e) => (e.body ?? "").includes(n)).sort((a, b) => b.created_at.localeCompare(a.created_at));
  const found = mine.some((e) => (e.body ?? "").startsWith("Owner number found"));
  if (!found) return { ok: true, why: "", found: false };
  const check = mine.find((e) => (e.body ?? "").startsWith("Do Not Call checked"));
  const dnc = check ? (check.body ?? "").startsWith("Do Not Call checked, clear") ? false : true : null;
  return { ...callable({ kind: "phone", dnc }), found: true };
}
