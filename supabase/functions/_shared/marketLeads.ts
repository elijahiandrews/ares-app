// Scout for one ZIP, wherever it is: Detroit asks the city's open data (scoutDetroit); any other ZIP reads the parcel
// records already loaded into `market_parcels` (service role; customers never read that table directly).
import { coverageFor } from "../../../packages/engine/src/coverage";
import { MARKET_LEAD_COLUMNS, marketLeads, type MarketParcelRow } from "../../../packages/engine/src/marketLeads";
import { scoutDetroit, type ScoutLead } from "../../../packages/engine/src/sources/detroitLeads";
import { select } from "./db";

export const isDetroitZip = (zip: string) => coverageFor(zip).market?.id === "detroit";

/** The database never answers with more than 1,000 rows, whatever `limit` asks for; a bigger page looks like the last one. */
const PAGE = 1000;

/** Every loaded parcel in one ZIP. */
export async function parcelsInZip(zip: string, max = 60_000): Promise<MarketParcelRow[]> {
  const out: MarketParcelRow[] = [];
  for (let off = 0; off < max; off += PAGE) {
    const page = await select<MarketParcelRow>(`market_parcels?zip=eq.${encodeURIComponent(zip)}&select=${MARKET_LEAD_COLUMNS}&order=parcel_id,market&limit=${PAGE}&offset=${off}`);
    out.push(...page);
    if (page.length < PAGE) break;
  }
  return out;
}

/** Leads for one ZIP. Outside Detroit, a ZIP with no loaded parcels gives none (nothing is guessed). */
export async function scoutZip(zip: string, county: typeof fetch, today = new Date()): Promise<ScoutLead[]> {
  if (!/^\d{5}$/.test(zip)) return [];
  if (isDetroitZip(zip)) return scoutDetroit([zip], today, county);
  return marketLeads(await parcelsInZip(zip), today);
}
