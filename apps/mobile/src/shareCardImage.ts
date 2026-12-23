import { Share } from "react-native";
import type { ShareCard } from "@ares/engine/src/shareCard";

export type ShareResult = "shared" | "saved" | "cancelled";

/** Phones: hand the card's words to the share sheet. The picture is drawn on the web (shareCardImage.web.ts). */
export async function shareDealCard(card: ShareCard): Promise<ShareResult> {
  const r = await Share.share({ message: card.caption });
  return r.action === Share.dismissedAction ? "cancelled" : "shared";
}
