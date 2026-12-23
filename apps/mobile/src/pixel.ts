import { Platform } from "react-native";
import { sampleOn } from "./sample/backend";

/** Tell the Meta pixel (web only) about a step in the funnel. Never sends addresses, emails or other personal details. */
export function track(event: "CompleteRegistration" | "Search" | "Purchase", params?: Record<string, string | number>) {
  if (Platform.OS !== "web" || typeof window === "undefined") return;
  if (sampleOn()) return; // a visitor clicking around the sample desk is not a sign-up, a search or a purchase
  const fbq = (window as unknown as { fbq?: (...a: unknown[]) => void }).fbq;
  try {
    fbq?.("track", event, params);
  } catch {
    // tracking must never break the app
  }
}
