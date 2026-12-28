// Illinois recorded sales, read live from the state's open data when someone searches a house (2014 on, every county,
// no key; one street answers in 1 to 3 seconds). Nothing is stored. Engine `lastSales.ts` and `nearBuyers.ts` do the sums.
import { keyOf, readAddress } from "../../../packages/engine/src/addressSearch";
import type { CountyRecord } from "../../../packages/engine/src/countyRecord";
import { SALE_VALUE_PLACES, saleValueState, valueFromSales, type RecordedSale } from "../../../packages/engine/src/lastSales";
import { ENOUGH_BUYERS, nearBuyers, type NearBuyer } from "../../../packages/engine/src/nearBuyers";
import { ILLINOIS_SOURCES, mydecHomeSales, type MyDecSale } from "../../../packages/engine/src/sources/illinois";

type F = typeof fetch;
const HOMES = "status = 'Deed Recorded' AND line_8_current_use in ('B','C','D')";
/** Every column the reader needs, and no more: the file also holds preparers' and agents' details. */
const COLUMNS = ["status", "declaration_id", "document_number", "date_recorded", "line_1_county", "line_1_street", "line_1_zip_code", "line_1_primary_pin", "line_2_total_parcels", "line_6_principal_residence",
  "line_8_current_use", "line_9_major_remodeling", "line_9_new_construction", "line_10b_sale_between_related", "line_10c_transfer_of_100", "line_10d_court_ordered_sale", "line_10e_sale_in_lieu_of", "line_10f_condemnation",
  "line_10g_short_sale", "line_10h_bank_reo", "line_10i_auction_sale", "line_10j_seller_buyer_is", "line_10k_seller_buyer_is", "line_10l_buyer_is_a_real", "line_10m_buyer_is_a_pension", "line_10n_buyer_is_an_adjacent",
  "line_10o_buyer_is_exercising", "line_10p_trade_of_property", "line_10q_sale_leaseback", "line_10r_other", "line_13_net_consideration", "step_4_buyer_name", "step_4_seller_name"];

/** ZIPs are stored as nine digits. A range reads faster than a prefix when the state's cache is cold. */
const inZip = (start: string) => `line_1_zip_code >= '${start}' AND line_1_zip_code < '${Number(start) + 1}'`;

async function read(where: string, columns: string[], limit: number, ms: number, f: F): Promise<MyDecSale[]> {
  const p = new URLSearchParams({ $select: columns.join(","), $where: `${HOMES} AND ${where}`, $order: "date_recorded DESC", $limit: String(limit) });
  // the first ask of a quiet query can hang while the second answers at once
  const ask = (wait: number) => f(`${ILLINOIS_SOURCES.mydec}?${p}`, { signal: AbortSignal.timeout(wait) });
  const r = await ask(ms / 2).catch(() => ask(ms / 2));
  if (!r.ok) throw new Error(`MyDec ${r.status}`);
  // a document number is each county's own
  const by = new Map<string, Record<string, unknown>[]>();
  for (const row of (await r.json()) as Record<string, unknown>[]) { const k = String(row.line_1_county ?? ""); (by.get(k) ?? by.set(k, []).get(k)!).push(row); }
  return [...by.values()].flatMap((rows) => mydecHomeSales(rows));
}

/** Every recorded home sale on a street in a ZIP. */
export async function streetSales(address: string, zip: string, ms = 8000, f: F = fetch): Promise<RecordedSale[]> {
  const t = readAddress(address), word = [...keyOf(t.line, t.unit).name].sort((a, b) => b.length - a.length)[0]?.replace(/[^A-Z0-9]/g, "");
  if (!word || !/^\d{5}$/.test(zip)) return [];
  const rows = await read(`${inZip(zip)} AND upper(line_1_street) like '%${word}%'`, COLUMNS.filter((c) => !c.startsWith("step_4")), 3000, ms, f);
  return rows.map((s) => ({ address: s.address, zip: s.zip, day: s.saleDate, price: s.price, market: s.armsLength, parcel: s.parcelId }));
}

/** The record with what recorded sales say about it, where that passed its test. A state that doesn't answer is said so. */
export async function withSales(rec: CountyRecord, ms = 8000, f: F = fetch, today = new Date()): Promise<CountyRecord> {
  const place = saleValueState(rec.state);
  if (!place || !rec.zip) return rec;
  try {
    const a = valueFromSales(place, { address: rec.address, zip: rec.zip }, await streetSales(rec.address, rec.zip, ms, f), today.toISOString().slice(0, 10));
    // Census alone only proves the street; a recorded sale of this very address proves the house
    if (rec.confirmedBy === "census" && !a.last) return rec;
    return { ...rec, lastSale: rec.lastSale ?? (a.last ? { date: a.last.day, price: a.last.price, buyer: null } : null), fromSales: { ...a, source: SALE_VALUE_PLACES[place].source } };
  } catch (e) {
    console.error("recorded sales didn't load", e instanceof Error ? e.message : String(e));
    return { ...rec, fromSales: { value: null, near: [], last: null, why: "The state's sales file isn't answering right now. Search this address again in a minute.", source: SALE_VALUE_PLACES[place].source } };
  }
}

const COMPANY = ["%LLC%", "%L.L.C%", "%LIMITED%", "% INC%", "% CORP%", "% LP%"].map((w) => `upper(step_4_buyer_name) like '${w}'`).join(" OR ");
/** Companies that keep buying homes around a house, best fit first. */
export async function buyersNear(zip: string, price: number | null, f: F = fetch, today = new Date()): Promise<{ buyers: NearBuyer[]; area: "zip" | "around" }> {
  const since = new Date(today.getTime() - 730 * 864e5).toISOString().slice(0, 10);
  const ask = (start: string, ms: number) => read(`${inZip(start)} AND date_recorded >= '${since}T00:00:00' AND (${COMPANY})`, COLUMNS, 12_000, ms, f);
  const own = nearBuyers({ zip, price }, await ask(zip, 12_000), today);
  // Chicago's whole 606 area takes over 10 seconds to read, and its ZIPs have plenty of buyers of their own
  if (own.length >= ENOUGH_BUYERS || zip.startsWith("606")) return { buyers: own, area: "zip" };
  const wide = await ask(zip.slice(0, 3), 15_000).then((s) => nearBuyers({ zip, price }, s, today)).catch(() => null);
  return wide && wide.length > own.length ? { buyers: wide, area: "around" } : { buyers: own, area: "zip" };
}
