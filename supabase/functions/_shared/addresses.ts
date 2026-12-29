// Every address in the system (migration 0062): loaded properties and recorded sales, found by house number and street.
import { addressKeys, readAddress, type House, type TypedAddress } from "../../../packages/engine/src/addressSearch";
import { estimated } from "./estimate";
import { recordFromDeal, recordFromParcel, type CountyRecord } from "../../../packages/engine/src/countyRecord";
import { eq, rpc, select } from "./db";

/** The market a parcel source belongs to where houses are valued; the parcel files use their own names. */
const VALUED: Record<string, string> = { "pa-philadelphia": "philadelphia", cook: "cook", "oh-cleveland": "cuyahoga", "oh-franklin": "oh-franklin", "dc-washington": "dc-washington" };
export const valuedMarket = (source: string) => VALUED[source] ?? null;

interface Found { kind: "p" | "d"; market: string; id: string; n: number; address: string; zip: string | null; state: string | null }

/** Records that could be what was typed. Empty when the index isn't there yet, so a search still answers. */
export async function addressesLike(t: TypedAddress, near: string[] = []): Promise<House[]> {
  const { exact, loose } = addressKeys(t);
  if (!exact.length) return [];
  try {
    const rows = await rpc<Found[]>("find_addresses", { p_exact: exact, p_loose: loose, p_zip: t.zip, p_state: t.zip ? null : t.state ?? null, p_near: near.slice(0, 50) });
    return rows.map((r) => ({
      address: r.address.trim(), zip: (r.zip ?? "").slice(0, 5), market: r.market, state: r.state,
      ref: r.kind === "p" ? `p|${r.market}|${r.id}` : `d|${r.market}|${r.id}|${r.n}`,
    }));
  } catch (e) {
    console.error("find_addresses failed", String(e).slice(0, 200));
    return [];
  }
}

/** One record by its reference, or null. */
export async function recordByRef(ref: string): Promise<CountyRecord | null> {
  const [kind, market, ...rest] = ref.split("|");
  if (!market || !rest.length) return null;
  if (kind === "p") {
    const [row] = await select<Parameters<typeof recordFromParcel>[0]>(`market_parcels?market=${eq(market)}&parcel_id=${eq(rest.join("|"))}&select=market,parcel_id,owner,zip,use_kind,year_built,data,source_as_of&limit=1`);
    return row ? estimated(recordFromParcel(row)) : null;
  }
  if (kind !== "d" || rest.length < 2) return null;
  const n = Number(rest[rest.length - 1]), key = rest.slice(0, -1).join("|"); // deal keys hold "|" themselves
  if (!Number.isInteger(n)) return null;
  const [[deal], [at]] = await Promise.all([
    select<Parameters<typeof recordFromDeal>[0]>(`market_deals?market=${eq(market)}&deal_key=${eq(key)}&select=market,deal_key,sale_date,price,buyer,zip,data,source_as_of&limit=1`),
    select<{ address: string }>(`market_deal_addresses?market=${eq(market)}&deal_key=${eq(key)}&n=eq.${n}&select=address&limit=1`),
  ]);
  return deal && at ? recordFromDeal(deal, at.address, n, null) : null;
}
export { readAddress };
