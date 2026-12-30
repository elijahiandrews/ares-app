// Detroit's parcels and sales from our own copy (migration 0080), so a search doesn't wait on the city. Until a first full
// pass is in, or if our database fails, every reader asks the city through `county` as before.
import { countyLine, pickHouse, readAddress, type House } from "../../../packages/engine/src/addressSearch";
import {
  COPY_PAGE, copiedSales, detroitHousesAt, fetchDetroitSales, findDetroitParcel, findDetroitParcelById, parcelCopyRow, parcelCopyUrl, parcelTotalsUrl, SALES_MONTHS, saleCopyRow,
  salesCopyMonths, salesCopyUrl, salesTotalUrl, type ArcgisSale, type CopiedSale, type DetroitParcel,
} from "../../../packages/engine/src/sources/detroit";
import type { Sale } from "../../../packages/engine/src/types";
import type { CountyFetch } from "./countyCache";
import { rpc, select } from "./db";
import { timed } from "./workBudget";

const DAY = 86_400_000;
interface Ready { parcels: string | null; sales: string | null }
let known: { at: number; ready: Ready } | null = null;
export const forgetCopy = () => { known = null; };

/** When each file was last copied in full (null = not yet). Kept 5 minutes. */
async function ready(): Promise<Ready> {
  if (known && Date.now() - known.at < 300_000) return known.ready;
  const rows = await select<{ kind: keyof Ready; finished_at: string | null }>("detroit_copy?select=kind,finished_at");
  const at = (k: keyof Ready) => rows.find((r) => r.kind === k)?.finished_at ?? null;
  known = { at: Date.now(), ready: { parcels: at("parcels"), sales: at("sales") } };
  return known.ready;
}

/** Ours when it's complete and our database answers; otherwise the city's. */
async function ours<T>(needs: (keyof Ready)[], read: (r: Ready) => Promise<T>, city: () => Promise<T>): Promise<T> {
  try {
    const r = await ready();
    if (needs.every((k) => r[k])) return await read(r);
  } catch (e) {
    console.error("detroit copy", String(e).slice(0, 200));
  }
  return city();
}

interface Row { parcel_id: string; address: string; zip: string | null; sqft: number | null; year_built: number | null; lat: number | null; lng: number | null }
const COLS = "parcel_id,address,zip,sqft,year_built,lat,lng";
const parcelOf = (r: Row): DetroitParcel => ({ parcelId: r.parcel_id, address: r.address, zip: r.zip ?? "", sqft: r.sqft, yearBuilt: r.year_built, location: r.lat != null && r.lng != null ? { lat: r.lat, lng: r.lng } : null });
const atNumber = (number: string) => select<Row>(`detroit_parcels?address=like.${encodeURIComponent(`${number.replace(/[^0-9A-Z]/gi, "")} *`)}&select=${COLS}&limit=1000`);
const houseOf = (r: Row): House => ({ address: r.address, zip: (r.zip ?? "").slice(0, 5), market: "detroit", parcelId: r.parcel_id });

export const detroitHouses = (number: string, county: typeof fetch): Promise<House[]> =>
  ours(["parcels"], async () => (await atNumber(number)).map(houseOf), () => detroitHousesAt(number, county));

/** Same rules as `findDetroitParcel`: the exact line first, else the one house that says what was typed. */
export const detroitParcel = (input: string, county: typeof fetch): Promise<DetroitParcel | null> =>
  ours(["parcels"], async () => {
    const typed = readAddress(input), line = countyLine(typed);
    if (!typed.number || !/^\d+[A-Z]?\s+\S/.test(line)) return null;
    const rows = await atNumber(typed.number);
    const exact = typed.unit ? undefined : rows.find((r) => r.address === line && (!typed.zip || !r.zip || r.zip.slice(0, 5) === typed.zip));
    const id = exact?.parcel_id ?? pickHouse(typed, rows.map(houseOf))?.parcelId;
    const hit = rows.find((r) => r.parcel_id === id);
    return hit ? parcelOf(hit) : null;
  }, () => findDetroitParcel(input, county));

/** The house with this city parcel number (what a lead carries). */
export const detroitParcelById = (parcelId: string, county: typeof fetch): Promise<DetroitParcel | null> =>
  ours(["parcels"], async () => {
    const [hit] = await select<Row>(`detroit_parcels?parcel_id=eq.${encodeURIComponent(parcelId)}&select=${COLS}&limit=1`);
    return hit ? parcelOf(hit) : null;
  }, () => findDetroitParcelById(parcelId, county));

/** A ZIP's recorded sales since a day, as the city writes them (the buyer scan). The copy holds 25 months. */
export const detroitZipSales = (zip: string, sinceIso: string, city: () => Promise<ArcgisSale[]>): Promise<ArcgisSale[]> =>
  ours(["sales"], async () => (await rpc<ArcgisSale[]>("detroit_sales_for", { p_zip: zip, p_since: sinceIso })) ?? [], city);

/** `asOf` is set when the numbers rest on older county data than a nightly copy explains. */
export const detroitSales = (zip: string, today: Date, county: CountyFetch, near?: { lat: number; lng: number } | null): Promise<{ sales: Sale[]; asOf: string | null }> =>
  ours(["parcels", "sales"], async (r) => {
    const since = new Date(today);
    since.setUTCMonth(since.getUTCMonth() - SALES_MONTHS);
    const rows = await rpc<CopiedSale[]>("detroit_sales_for", { p_zip: zip.replace(/\D/g, "").slice(0, 5), p_since: since.toISOString().slice(0, 10), p_lat: near?.lat ?? null, p_lng: near?.lng ?? null });
    return { sales: timed(() => copiedSales(rows ?? [])), asOf: Date.now() - Date.parse(r.sales!) > 3 * DAY ? r.sales : null };
  }, async () => ({ sales: await fetchDetroitSales(zip, today, county, near), asOf: county.staleSince() }));

async function city<T>(url: string): Promise<T> {
  const r = await fetch(url, { signal: AbortSignal.timeout(30_000) });
  if (!r.ok) throw new Error(`city answered ${r.status}`);
  const b = (await r.json()) as T & { error?: unknown };
  if (b.error) throw new Error(`city error ${JSON.stringify(b.error).slice(0, 120)}`);
  return b;
}
type Page<A> = { features?: { attributes: A }[]; exceededTransferLimit?: boolean };

/** One run of the copy (cron `detroit-copy`, every minute while a pass is due): pages one at a time until `budgetMs` is up. */
export async function copyDetroit(budgetMs = 60_000): Promise<Record<string, unknown>> {
  const began = Date.now();
  const job = await rpc<{ kind: keyof Ready; cursor: string; started_at: string } | null>("detroit_copy_claim", {});
  if (!job) return { idle: true };
  let { cursor } = job, pages = 0;
  const save = async (rows: unknown[], next: string) => { await rpc("detroit_copy_page", { p_kind: job.kind, p_rows: rows, p_cursor: next }); cursor = next; pages++; };
  const finish = async (total: number) => { const done = await rpc<Record<string, unknown>>("detroit_copy_finish", { p_kind: job.kind, p_total: total }); forgetCopy(); return { kind: job.kind, pages, ...done }; };
  try {
    if (job.kind === "parcels") {
      const { top, total } = (await city<Page<{ top: number; total: number }>>(parcelTotalsUrl())).features![0].attributes;
      for (let after = Number(cursor) || 0; Date.now() - began < budgetMs; after += COPY_PAGE) {
        if (after >= top) return finish(total);
        const b = await city<Page<Parameters<typeof parcelCopyRow>[0]["attributes"]>>(parcelCopyUrl(after));
        if (!b.features) throw new Error("no rows in the answer");
        await save(b.features.map(parcelCopyRow), String(after + COPY_PAGE));
      }
    } else {
      const months = salesCopyMonths(new Date(job.started_at)); // the months stay put when a pass runs past midnight
      while (Date.now() - began < budgetMs) {
        const [month, from] = (cursor || `${months[0]}:0`).split(":");
        if (month > months[months.length - 1]) {
          const { count } = await city<{ count?: number }>(salesTotalUrl(months[0], months[months.length - 1]));
          return finish(count ?? 0);
        }
        const b = await city<Page<Parameters<typeof saleCopyRow>[0]>>(salesCopyUrl(month, Number(from)));
        if (!b.features) throw new Error("no rows in the answer");
        const more = !!b.exceededTransferLimit && b.features.length > 0;
        await save(b.features.map((f) => saleCopyRow(f.attributes)), more ? `${month}:${Number(from) + b.features.length}` : `${months[months.indexOf(month) + 1] ?? "9999-01-01"}:0`);
      }
    }
    await rpc("detroit_copy_wait", { p_kind: job.kind, p_seconds: 0, p_error: null });
    return { kind: job.kind, pages, cursor };
  } catch (e) {
    // the cursor stays where the last saved page left it; try again in two minutes
    await rpc("detroit_copy_wait", { p_kind: job.kind, p_seconds: 120, p_error: String(e).slice(0, 200) }).catch(() => null);
    return { kind: job.kind, pages, cursor, failed: true }; // why is in detroit_copy.error
  }
}
