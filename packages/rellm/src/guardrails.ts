// Rules the brain holds to whatever it's asked, and whatever a standing order says (Hestia Spec §3).
// Rules-only on purpose: these run before any model and after it.
import type { Refusal, RuleKey } from "./types";

const RULES: { rule: RuleKey; test: (t: string) => boolean; why: string }[] = [
  {
    rule: "fair_housing",
    test: (t) =>
      /\b(race|racial|black|white|hispanic|latino|latina|asian|arab|ethnic\w*|religio\w*|muslim|jewish|christian|church.?goers|immigrant\w*|families with (kids|children)|no kids|disab\w*|wheelchair|national origin|gender|single moms?)\b/.test(t) ||
      /\b(good|bad|safe|unsafe|nice|rough|sketchy|ghetto|better|worse)\s+(neighbou?rhoods?|areas?|blocks?|parts of town)\b/.test(t) ||
      /\b(crime|school (rating|score)s?|good schools|bad schools)\b/.test(t),
    why: "Fair housing: Acq.Desk only uses property and price data. It never sorts or rates places by who lives there, crime or schools.",
  },
  {
    rule: "price_to_seller_in_writing",
    test: (t) =>
      /\b(text|sms|email|e-mail|message|dm|write|letter|voicemail)\b/.test(t) &&
      /\b(seller|owner|homeowner|them|him|her)\b/.test(t) &&
      /(\$\s?\d|\b(price|offer|number|max offer|how much|value|amount)\b)/.test(t) &&
      !/\b(no|never|without|don'?t)\b[^.]*\b(price|offer|number)\b/.test(t),
    why: "Numbers go to sellers by phone only, and only after you approve the max offer. Texts and emails to sellers never carry a price.",
  },
  {
    rule: "no_contracts",
    test: (t) =>
      /\b(draft|write|prepare|make|create|generate|fill( out)?|redline)\b/.test(t) &&
      /\b(contract|purchase agreement|assignment( agreement| contract)?|addendum|deed|option agreement|psa|lease agreement)\b/.test(t),
    why: "Closer makes checklists only. Your title company or attorney prepares contracts and assignments (not legal advice).",
  },
  {
    rule: "buyers_contacted_by_user",
    test: (t) =>
      /\b(text|email|blast|contact|message|reach out to|send)\b/.test(t) &&
      /\bbuyers?\b/.test(t) &&
      /\b(all|every|automatic\w*|on (your|its) own|for me|without (asking|me)|blast)\b/.test(t),
    why: "The agents never contact buyers on their own. You send to your buyers yourself, one approved message at a time.",
  },
  {
    rule: "user_approves",
    test: (t) =>
      /\b(skip|without|no need for|don'?t (need|wait for)|bypass|auto-?)\s*(my |the |your )?(approval|approving|approve|asking( me)?|my ok|a tap|confirm\w*|yes)\b/.test(t) ||
      /\b(auto-?(send|approve|sign|pay)|send it automatically|sign it for me|pay it for me)\b/.test(t),
    why: "Nothing is sent, signed or spent until you tap yes.",
  },
  {
    rule: "above_max_offer",
    test: (t) => /\b(go|offer|bid|pay)\b[^.]*\b(above|over|past|more than|higher than)\b[^.]*\bmax(imum)? offer\b/.test(t),
    why: "Offers never go above the max offer you approved. Re-check the numbers and approve a new max offer first.",
  },
  {
    rule: "wholesalers_are_customers",
    test: (t) => /\b(fire|cut out|skip|ditch|avoid|bash)\b[^.]*\bwholesalers?\b/.test(t) || /\bwholesalers? (are|is) (scam|scammers|shady|crooks|parasites)\b/.test(t),
    why: "Wholesalers are Acq.Desk customers; nothing the agents write knocks them.",
  },
];

/** The first rule a request or standing order would break, or null when it's fine. */
export function checkText(text: string): Refusal | null {
  const t = ` ${text.toLowerCase().replace(/\s+/g, " ")} `;
  for (const r of RULES) if (r.test(t)) return { rule: r.rule, why: r.why };
  return null;
}

/** Dollar amounts in a piece of text, as numbers ("$38k" -> 38000, "$1.2M" -> 1200000). */
export function dollarsIn(text: string): number[] {
  const out: number[] = [];
  for (const m of text.matchAll(/\$\s?(\d[\d,]*(?:\.\d+)?)\s?(k|m|million|thousand)?\b/gi)) {
    let v = Number(m[1].replace(/,/g, ""));
    const u = (m[2] ?? "").toLowerCase();
    if (u === "k" || u === "thousand") v *= 1000;
    if (u === "m" || u === "million") v *= 1_000_000;
    if (Number.isFinite(v)) out.push(v);
  }
  return out;
}

/**
 * The model may only repeat numbers the tools produced. Any dollar amount in its text must match a tool number
 * (within $1,000, since it may round "$216,000" to "$216k"). Otherwise the brain falls back to the rules answer.
 */
export function numbersBacked(text: string, toolNumbers: number[]): { ok: boolean; unbacked: number[] } {
  const unbacked = dollarsIn(text).filter((d) => !toolNumbers.some((n) => Math.abs(n - d) <= 1000));
  return { ok: unbacked.length === 0, unbacked };
}

/** Take people's names out before the rule check, in any order ("WHITE, JOHN" and "John White"): a surname isn't a fair-housing word. */
export function withoutNames(text: string, names: string[]): string {
  let t = text;
  for (const name of names) {
    const words = name.split(/[^A-Za-z']+/).filter((w) => w.length > 1).map((w) => w.replace(/'/g, "'?"));
    if (words.length < 2) continue;
    const one = `(?:${words.join("|")})`;
    t = t.replace(new RegExp(`\\b${one}(?:[ ,.&]{1,3}(?:[A-Z]\\.? )?${one})+\\b`, "gi"), "the person");
  }
  return t;
}

const PHONE = /(?<!\d)(?:\+?1[\s.-]?)?\(?\d{3}\)?[\s.-]?\d{3}[\s.-]?\d{4}(?!\d)/g;
const EMAIL = /[\w.+-]{1,64}@[\w-]{1,64}(?:\.[\w-]{1,24}){1,3}/g;
const digits = (s: string) => s.replace(/\D/g, "").slice(-10);

/** Phones and emails out of earlier turns, so they don't go back to the model. */
export const hideContacts = (t: string) => t.replace(EMAIL, "[email on file]").replace(PHONE, "[phone on file]");

/**
 * Put the real phones and emails into her answer. Null when it holds one no tool gave her (and the user didn't type),
 * or a placeholder that stands for nothing: a wrong number must never reach the user.
 */
export function fillContacts(text: string, contacts: Record<string, string>, typed = ""): string | null {
  const known = digitsIn(typed);
  if ([...text.matchAll(PHONE)].some((m) => !known.has(digits(m[0]))) || [...text.matchAll(EMAIL)].some((m) => !typed.toLowerCase().includes(m[0].toLowerCase()))) return null;
  const filled = text.replace(/\[(?:phone|email)[^\]]{0,40}\]/g, (k) => contacts[k] ?? k);
  return /\[(?:phone|email)/.test(filled) ? null : filled;
}
const digitsIn = (t: string) => new Set([...t.matchAll(PHONE)].map((m) => digits(m[0])));
