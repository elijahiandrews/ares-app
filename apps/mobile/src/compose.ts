import { Linking, Platform } from "react-native";
import * as SMS from "expo-sms";
import type { DealRow } from "./data";
import { dealPageLink, zillowUrl } from "./deal";
import { money } from "./data";
import { niceDate } from "./format";

/** What happened when the user tapped Text/Call/Email, so the screen can say so and the log stays honest. */
export interface Outcome {
  ok: boolean;
  /** "sent" only when the phone confirms it (iPhone); otherwise "opened" */
  status: "sent" | "opened" | "cancelled" | "copied" | "failed" | "queued";
  note?: string;
}

const isWeb = Platform.OS === "web";
const isMobileWeb = () => isWeb && typeof navigator !== "undefined" && /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);
const digits = (p: string) => p.replace(/[^\d+]/g, "");

/** Open a tel:/sms:/mailto: link in place. On the web this must not open a new tab (that's the "open in Chrome" popup). */
async function openInPlace(url: string): Promise<boolean> {
  if (isWeb) {
    try {
      window.location.href = url;
      return true;
    } catch {
      return false;
    }
  }
  try {
    await Linking.openURL(url);
    return true;
  } catch {
    return false;
  }
}

async function copy(text: string): Promise<boolean> {
  try {
    if (isWeb && navigator.clipboard) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // fall through
  }
  return false;
}

/** Text someone with the message filled in. The user always hits send. */
export async function openText(phone: string, body: string): Promise<Outcome> {
  const num = digits(phone);
  if (!num) return { ok: false, status: "failed", note: "No phone number for this contact." };

  if (!isWeb && (await SMS.isAvailableAsync().catch(() => false))) {
    // the phone's own message screen, over the app
    const r = await SMS.sendSMSAsync([num], body).catch(() => null);
    if (!r) return { ok: false, status: "failed", note: "Couldn't open Messages." };
    if (r.result === "cancelled") return { ok: false, status: "cancelled" };
    return { ok: true, status: r.result === "sent" ? "sent" : "opened" };
  }
  if (isMobileWeb()) {
    const sep = /iPhone|iPad|iPod/i.test(navigator.userAgent) ? "&" : "?";
    return (await openInPlace(`sms:${num}${sep}body=${encodeURIComponent(body)}`)) ? { ok: true, status: "opened" } : { ok: false, status: "failed" };
  }
  // a computer can't text: copy the message so it can be sent from the phone
  const copied = body ? await copy(body) : false;
  return { ok: true, status: "copied", note: `${copied ? "Message copied. " : ""}Text it to ${phone} from your phone, or open Acq. Desk AI on your phone to send it in one tap.` };
}

export async function openCall(phone: string): Promise<Outcome> {
  const num = digits(phone);
  if (!num) return { ok: false, status: "failed", note: "No phone number for this contact." };
  if (isWeb && !isMobileWeb()) return { ok: true, status: "copied", note: `Call ${phone} from your phone. Calls started in the Acq. Desk AI app on your phone are logged automatically.` };
  return (await openInPlace(`tel:${num}`)) ? { ok: true, status: "opened" } : { ok: false, status: "failed", note: "This device can't place calls." };
}

/** Email with the message filled in, in the user's own mail app. */
export async function openEmail(to: string, subject: string, body: string): Promise<Outcome> {
  const ok = await openInPlace(`mailto:${to}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`);
  if (ok) return { ok: true, status: "opened" };
  const copied = await copy(body);
  return { ok: copied, status: copied ? "copied" : "failed", note: copied ? `No mail app found. Message copied; email it to ${to}.` : "No mail app found on this device." };
}

/** Words for the log and the screen. */
export const outcomeVerb = (o: Outcome, what: "text" | "email" | "call") =>
  o.status === "sent" ? (what === "text" ? "texted" : "emailed") : o.status === "copied" ? "copied for" : what === "call" ? "called" : "opened a " + what + " to";

const where = (d: DealRow) => `${d.address}, Detroit${d.zip ? `, MI ${d.zip}` : ", MI"}`;

const first = (name?: string | null) => (name ? name.trim().split(/\s+/)[0] : "");

/** The deal, written for a cash buyer: numbers, the county sales behind them, contract and photo links. */
export function buyerPitch(d: DealRow, name?: string) {
  const a = d.answer;
  const price = d.assignment_price ?? d.buyer_price;
  const comps = (a?.valuation.renovatedComps ?? []).slice(0, 3).map((c) => `${c.address} ${money(c.price)} (sold ${niceDate(c.saleDate)})`).join("; ");
  return [
    name ? `Hi ${first(name)}, I have an off-market house you may want.` : "Off-market house you may want:",
    `${where(d)}.${d.sqft ? ` ${d.sqft.toLocaleString("en-US")} sq ft${d.year_built ? `, built ${d.year_built}` : ""}.` : d.year_built ? ` Built ${d.year_built}.` : ""}`,
    d.arv_low != null ? `Fixed-up value ${money(d.arv_low)}–${money(d.arv_high)}, based on recent county sales${comps ? `: ${comps}` : ""}.` : "",
    d.rehab != null ? `Repairs: about ${money(d.rehab)}.` : "",
    price != null ? `Your price: ${money(price)}.` : "",
    d.share_id ? `Photos and details: ${dealPageLink(d)}` : "",
    `Zillow: ${zillowUrl(d.address, d.zip ?? "")}`,
    "Want to walk it? Just reply here.",
    "Reply STOP to opt out.",
  ]
    .filter(Boolean)
    .join("\n");
}

/** Paperwork for title, an attorney, the seller or the assigned buyer. */
export function paperwork(d: DealRow, role: string, name?: string) {
  const fee = d.assignment_price != null && d.contract_price != null ? d.assignment_price - d.contract_price : null;
  return [
    `Hi ${first(name) || "there"},`,
    "",
    role === "title" || role === "attorney"
      ? `Please open a file for ${where(d)}. The documents and deal terms are below.`
      : `Here are the documents for ${where(d)}.`,
    "",
    d.contract_path ? "Signed purchase agreement: attached at the link below" : "Signed purchase agreement: to follow",
    d.contract_price != null ? `Contract price (seller): ${money(d.contract_price)}` : "",
    d.assigned_buyer ? `Assigned buyer: ${d.assigned_buyer}` : "",
    d.assignment_price != null ? `Buyer price: ${money(d.assignment_price)}` : "",
    fee != null && (role === "title" || role === "attorney") ? `Assignment fee: ${money(fee)}` : "",
    d.share_id ? `Documents and photos: ${dealPageLink(d)}` : "",
    "",
    "Let me know what else you need to close.",
  ]
    .filter((l, i, arr) => l !== "" || (arr[i - 1] ?? "") !== "")
    .join("\n");
}
