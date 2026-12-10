import { fullAddress } from "./format";
import { Linking, Platform } from "react-native";
import * as SMS from "expo-sms";
import type { DealRow } from "./data";
import { dealPageLink } from "./deal";
import { money } from "./data";

/**
 * What happened when the user tapped Text/Call/Email, so the screen can say so and the log stays honest.
 * "logged": a call placed through the Acq.Desk number; the server writes its summary to the deal itself.
 */
export interface Outcome {
  ok: boolean;
  /** "sent" only when the phone confirms it (iPhone); otherwise "opened" */
  status: "sent" | "opened" | "cancelled" | "copied" | "failed" | "queued" | "logged";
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
  return { ok: true, status: "copied", note: `${copied ? "Message copied. " : ""}Text it to ${phone} from your phone, or open Acq.Desk on your phone to send it in one tap.` };
}

export async function openCall(phone: string): Promise<Outcome> {
  const num = digits(phone);
  if (!num) return { ok: false, status: "failed", note: "No phone number for this contact." };
  if (isWeb && !isMobileWeb()) return { ok: true, status: "copied", note: `Call ${phone} from your phone. Calls started in the Acq.Desk app on your phone are logged automatically.` };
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

const where = (d: DealRow) => fullAddress(d.address, d.zip);

const first = (name?: string | null) => (name ? name.trim().split(/\s+/)[0] : "");

/** The deal summary for title, an attorney, a lender or the seller. Closer never drafts contracts. */
export function paperwork(d: DealRow, role: string, name?: string) {
  return [
    `Hi ${first(name) || "there"},`,
    "",
    role === "title" || role === "attorney"
      ? `I have an accepted offer on ${where(d)}. Please open a file and prepare the purchase agreement. The deal terms are below.`
      : `Here are the documents for ${where(d)}.`,
    "",
    d.contract_price != null ? `Accepted price: ${money(d.contract_price)}` : d.offer_price != null ? `Offer: ${money(d.offer_price)}` : "",
    d.contract_path ? "Signed purchase agreement: at the link below" : "",
    d.share_id ? `Documents and photos: ${dealPageLink(d)}` : "",
    "",
    "Let me know what else you need to close.",
  ]
    .filter((l, i, arr) => l !== "" || (arr[i - 1] ?? "") !== "")
    .join("\n");
}
