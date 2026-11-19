import { Linking, Platform } from "react-native";
import type { DealRow } from "./data";
import { contractLink, photoLinks, zillowUrl } from "./deal";
import { money } from "./data";

/** Open the phone's own Messages with the text filled in. The user hits send. */
export async function openText(phone: string, body: string) {
  const num = phone.replace(/[^\d+]/g, "");
  await Linking.openURL(`sms:${num}${Platform.OS === "ios" ? "&" : "?"}body=${encodeURIComponent(body)}`);
}

/** Open the user's own email app with the message filled in. */
export async function openEmail(to: string, subject: string, body: string) {
  await Linking.openURL(`mailto:${to}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`);
}

export async function openCall(phone: string) {
  await Linking.openURL(`tel:${phone.replace(/[^\d+]/g, "")}`);
}

const first = (name?: string | null) => (name ? name.trim().split(/\s+/)[0] : "");

/** The deal, written for a cash buyer: numbers, the county sales behind them, contract and photo links. */
export function buyerPitch(d: DealRow, name?: string) {
  const a = d.answer;
  const price = d.assignment_price ?? d.buyer_price;
  const comps = (a?.valuation.renovatedComps ?? []).slice(0, 3).map((c) => `${c.address} ${money(c.price)} (${c.saleDate})`).join("; ");
  return [
    name ? `Hi ${first(name)}, I have an off-market house you may want.` : "Off-market house you may want:",
    `${d.address}, Detroit ${d.zip ?? ""}. ${d.sqft?.toLocaleString("en-US") ?? "?"} sq ft${d.year_built ? `, built ${d.year_built}` : ""}.`,
    `Fixed-up value ${money(d.arv_low)}-${money(d.arv_high)} from county sales${comps ? `: ${comps}` : ""}.`,
    `Rehab est. ${money(d.rehab)}. Your price: ${money(price)}.`,
    d.contract_path ? `Signed contract: ${contractLink(d)}` : "",
    ...photoLinks(d).slice(0, 6).map((u, i) => `Photo ${i + 1}: ${u}`),
    `Zillow: ${zillowUrl(d.address, d.zip ?? "")}`,
    "Want a walkthrough? Reply STOP and I won't send more.",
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
      ? `Opening file for ${d.address}, Detroit ${d.zip ?? ""}. Documents and deal terms below.`
      : `Here are the documents for ${d.address}, Detroit ${d.zip ?? ""}.`,
    "",
    d.contract_path ? `Signed purchase agreement: ${contractLink(d)}` : "Signed purchase agreement: to follow",
    d.contract_price != null ? `Contract price (seller): ${money(d.contract_price)}` : "",
    d.assigned_buyer ? `Assigned buyer: ${d.assigned_buyer}` : "",
    d.assignment_price != null ? `Buyer price: ${money(d.assignment_price)}` : "",
    fee != null && (role === "title" || role === "attorney") ? `Assignment fee: ${money(fee)}` : "",
    ...photoLinks(d).slice(0, 6).map((u, i) => `Photo ${i + 1}: ${u}`),
    "",
    "Let me know what else you need to close.",
  ]
    .filter((l, i, arr) => l !== "" || (arr[i - 1] ?? "") !== "")
    .join("\n");
}
