import type { Lead } from "../data";

/** Phones: the leads map is web only for now (the map library is web only). */
export default function LeadsMap(_: { leads: Lead[]; onPick: (l: Lead) => void }) {
  return null;
}
/** Whether this build can show the leads map. */
export const HAS_LEADS_MAP = false;
