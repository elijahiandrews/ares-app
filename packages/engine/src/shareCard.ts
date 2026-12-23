// The share card (2026-12-23): a deal's numbers as a picture the user can post or send. It is the user's own
// output with Acq.Desk's name on it, so it has to be safe to show anyone and true as shown:
//   - It never carries the address, the owner, anyone's name, the price offered or accepted, or the fee.
//     This file is never given them (see CardDeal), so no caller can leak them by mistake.
//   - Only a GO deal gets a card: 3+ renovated county sales that agree. A VERIFY or PASS deal gets none.
//   - Only figures that add up: max offer + repairs + what is held back = the fixed-up value the offer was made from.
// Import it as @ares/engine/src/shareCard, not through the engine index, so function bundles don't change.

export interface CardDeal {
  zip: string | null;
  arv_low: number | null;
  arv_high: number | null;
  rehab: number | null;
  max_offer: number | null;
}

export interface CardPart {
  key: "offer" | "repairs" | "held";
  label: string;
  value: number;
  amount: string;
}

export interface ShareCard {
  /** "Max offer" */
  label: string;
  /** The max offer, as money. */
  amount: string;
  /** The fixed-up value the comps gave: a range when there is one. */
  value: string;
  /** Where the value came from, in the deal screen's own words. */
  basis: string;
  /** The max offer, the repairs and what is held back. They add up to the low fixed-up value. */
  parts: CardPart[];
  /** Words to post with the picture. */
  caption: string;
  /** The picture in words, for screen readers. */
  alt: string;
}

export const CARD_SITE = "acqdesk.app";
export const CARD_PROMISE = "Valued from dated county sales.";

const usd = (n: number) => "$" + Math.round(n).toLocaleString("en-US");
const zip5 = (z: string | null) => (z && /^\d{5}$/.test(z.trim()) ? z.trim() : null);

/** The card for a deal, or null when the deal shouldn't have one. */
export function shareCard(d: CardDeal, n: { verdict: "GO" | "VERIFY" | "PASS"; comps: number | null | undefined }): ShareCard | null {
  const comps = n.comps ?? 0;
  if (n.verdict !== "GO" || comps < 3) return null;
  if (d.arv_low == null || d.rehab == null || d.max_offer == null) return null;
  if (d.arv_low <= 0 || d.max_offer <= 0 || d.rehab < 0) return null;
  const held = d.arv_low - d.rehab - d.max_offer;
  if (held < 0) return null;

  const zip = zip5(d.zip);
  const where = zip ? ` in ${zip}` : "";
  const amount = usd(d.max_offer);
  const value = d.arv_high != null && d.arv_high > d.arv_low ? `${usd(d.arv_low)} – ${usd(d.arv_high)}` : usd(d.arv_low);
  const all: CardPart[] = [
    { key: "offer", label: "Max offer", value: d.max_offer, amount },
    { key: "repairs", label: "Repairs", value: d.rehab, amount: usd(d.rehab) },
    { key: "held", label: "Held back", value: held, amount: usd(held) },
  ];
  const parts = all.filter((p) => p.value > 0);
  const basis = `Fixed-up value from ${comps} renovated county sales${where}, last 12 months.`;
  const caption = `Max offer ${amount} on a house${where}. Fixed-up value ${value}, repairs ${usd(d.rehab)}, from ${comps} dated county sales. Priced on Acq.Desk: ${CARD_SITE}`;
  const alt = `Acq.Desk deal card. Max offer ${amount}. Fixed-up value ${value}. Repairs ${usd(d.rehab)}. ${basis}`;
  return { label: "Max offer", amount, value, basis, parts, caption, alt };
}
