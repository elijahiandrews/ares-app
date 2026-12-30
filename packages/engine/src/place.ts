/**
 * The city a ZIP is in, only where every ZIP in the range is that city's: messages to sellers and buyers used to say
 * "Detroit" for every house (found by the AI test user, Dec 30, 2026). Anywhere else there is no city, and the words
 * around it have to read well without one. Never guess a city from a county or a market.
 */
export function cityForZip(zip: string | null | undefined): string | null {
  const z = String(zip ?? "").trim().slice(0, 5);
  if (!/^\d{5}$/.test(z)) return null;
  const n = Number(z);
  if ((n >= 48201 && n <= 48243) || n === 48288) return "Detroit"; // the same rule as the app's address line (format.ts)
  if (n >= 19102 && n <= 19154) return "Philadelphia";
  return null;
}
