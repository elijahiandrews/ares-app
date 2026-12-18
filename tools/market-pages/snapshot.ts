// Nightly snapshot for the public market and homeowner pages (Scale Plan 10M §2 engine 1 and §7.3, phase A).
// Runs in GitHub Actions (the deploy job), never in the app or Supabase: anonymous visitors only ever get static
// files from Cloudflare. Reads 24 months of City of Detroit sales per ZIP (public, no key), finds active cash buyers
// with the Buyer Engine, and keeps ZIP-level aggregates only (engine zipPublicStats): no address, owner, buyer name
// or per-house number leaves this script.
//
//   node tools/market-pages/snapshot.mjs <out.json> [previous-snapshot-url]
//
// A ZIP the county doesn't answer keeps last night's numbers (read from the live site) with their own dates.
import { writeFileSync } from "node:fs";
import { buildBuyerProfiles, quarters } from "../../packages/engine/src/buyerEngine";
import { marketTrend, toBuyerLite, zipPublicStats, type ZipPublicStats, type ZipTrend } from "../../packages/engine/src/market";
import type { Sale } from "../../packages/engine/src/types";
import { DETROIT, floorAreaQueryUrl, toSales } from "../../packages/engine/src/sources/detroit";

const FIELDS = "parcel_id,address,sale_date,amt_sale_price,grantor,grantee,term_of_sale,property_class_description,zip_code,latitude,longitude";
const SOURCE = "City of Detroit Office of the Assessor, property sales";
/** Detroit's ZIP codes. ZIPs with too few sales get no page. */
const ZIPS = Array.from({ length: 43 }, (_, i) => String(48201 + i));
/** Fewest arm's-length sales in 12 months before a ZIP gets a page at all. */
const MIN_SALES = 25;

type Row = Parameters<typeof toSales>[0][number];

async function getJson<T>(url: string, tries = 3): Promise<T> {
  let last: unknown;
  for (let i = 0; i < tries; i++) {
    try {
      const r = await fetch(url, { signal: AbortSignal.timeout(60000) });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const b = (await r.json()) as T & { error?: unknown };
      if ((b as { error?: unknown }).error) throw new Error("service error");
      return b;
    } catch (e) {
      last = e;
      await new Promise((res) => setTimeout(res, 2000 * (i + 1)));
    }
  }
  throw new Error(`county: ${last instanceof Error ? last.message : String(last)}`);
}

/** Every sale in a ZIP since a date, a calendar quarter at a time, paged by what each page returns (pages cap at 1,000). */
async function zipRows(zip: string, sinceIso: string, today: Date): Promise<Row[]> {
  const rows: Row[] = [];
  for (const q of quarters(sinceIso, today)) {
    for (let offset = 0; offset < 20000; ) {
      const p = new URLSearchParams({
        where: `sale_date>=DATE '${q.from}' AND sale_date<DATE '${q.to}' AND zip_code='${zip}'`,
        outFields: FIELDS,
        returnGeometry: "false",
        orderByFields: "sale_date",
        resultRecordCount: "2000",
        resultOffset: String(offset),
        f: "json",
      });
      const body = await getJson<{ features?: { attributes: Row }[]; exceededTransferLimit?: boolean }>(`${DETROIT.sales}?${p}`);
      const page = (body.features ?? []).map((f) => f.attributes);
      rows.push(...page);
      if (page.length === 0 || !body.exceededTransferLimit) break;
      offset += page.length;
    }
  }
  return rows;
}

/** Floor areas for the parcels sold in the last 12 months (the trend and the investor/renovated split need sizes). */
async function floorAreas(ids: string[]): Promise<Record<string, number>> {
  const out: Record<string, number> = {};
  for (let i = 0; i < ids.length; i += 100) {
    try {
      const b = await getJson<{ features?: { attributes: { parcel_id: string; total_floor_area: number } }[] }>(floorAreaQueryUrl(ids.slice(i, i + 100)), 2);
      for (const f of b.features ?? []) if (f.attributes.total_floor_area > 0) out[f.attributes.parcel_id] = f.attributes.total_floor_area;
    } catch {
      // missing sizes only leave those sales out of the per-square-foot numbers
    }
  }
  return out;
}

export interface Snapshot {
  market: "detroit";
  label: string;
  state: "MI";
  builtAt: string;
  source: string;
  zips: (ZipPublicStats & { asOf: string })[];
  /** The whole market's price trend from houses sold twice (null under 20 recent pairs or when a ZIP fell back to last night). */
  trend?: ZipTrend | null;
  /** Market-wide counts for the homepage's proof numbers (counts only; buyers counted once across ZIPs). */
  totals?: { zips: number; sales: number; renovatedSales: number; investorBuys: number; activeBuyers: number; from: string; to: string };
}

async function zipStats(zip: string, today: Date): Promise<{ stats: ZipPublicStats; activeKeys: string[]; sales: Sale[] } | null> {
  const since = new Date(today);
  since.setUTCFullYear(since.getUTCFullYear() - 2);
  const rows = await zipRows(zip, since.toISOString().slice(0, 10), today);
  const yearAgo = new Date(today.getTime() - 365 * 86400000).toISOString().slice(0, 10);
  const recentIds = [...new Set(rows.filter((r) => new Date(r.sale_date).toISOString().slice(0, 10) >= yearAgo && /^(03|19)-/.test(r.term_of_sale ?? "")).map((r) => r.parcel_id))];
  const sales = toSales(rows, await floorAreas(recentIds));
  const profiles = buildBuyerProfiles(sales, today);
  const buyers = profiles.map(toBuyerLite);
  const stats = zipPublicStats(zip, sales, buyers, today, SOURCE);
  // keys stay in memory for the market-wide count; only the number is written
  // sales stay in memory for the market-wide trend; only the trend's numbers are written
  return stats.allSales >= MIN_SALES ? { stats, activeKeys: profiles.filter((p) => p.active).map((p) => p.key), sales } : null;
}

async function main() {
  const [out, prevUrl] = process.argv.slice(2);
  if (!out) throw new Error("usage: snapshot.mjs <out.json> [previous-snapshot-url]");
  const today = new Date();
  let prev: Snapshot | null = null;
  if (prevUrl) {
    try {
      const r = await fetch(prevUrl, { signal: AbortSignal.timeout(20000) });
      if (r.ok) prev = (await r.json()) as Snapshot;
    } catch {
      prev = null;
    }
  }
  const zips: Snapshot["zips"] = [];
  let fresh = 0, kept = 0, skipped = 0;
  const activeKeys = new Set<string>();
  const allSales: Sale[] = [];
  const queue = [...ZIPS];
  await Promise.all(
    Array.from({ length: 3 }, async () => {
      for (let zip = queue.shift(); zip; zip = queue.shift()) {
        try {
          const r = await zipStats(zip, today);
          if (r) {
            r.activeKeys.forEach((k) => activeKeys.add(k));
            for (const s of r.sales) allSales.push(s);
            zips.push({ ...r.stats, asOf: today.toISOString().slice(0, 10) });
            fresh++;
          } else skipped++;
        } catch (e) {
          const old = prev?.zips.find((z) => z.zip === zip);
          if (old) {
            zips.push(old);
            kept++;
          }
          console.warn(`${zip}: ${e instanceof Error ? e.message : String(e)}${old ? " (kept last snapshot)" : ""}`);
        }
      }
    }),
  );
  zips.sort((a, b) => a.zip.localeCompare(b.zip));
  const sum = (f: (z: Snapshot["zips"][number]) => number) => zips.reduce((t, z) => t + (f(z) || 0), 0);
  const totals: Snapshot["totals"] = {
    zips: zips.length,
    sales: sum((z) => z.allSales),
    renovatedSales: sum((z) => z.renovatedSales),
    investorBuys: sum((z) => z.investorBuys),
    // a ZIP kept from last night has no buyer keys here, so never report fewer than last night's count then
    activeBuyers: kept && prev?.totals ? Math.max(activeKeys.size, prev.totals.activeBuyers) : activeKeys.size,
    from: zips.reduce((d, z) => (z.from < d ? z.from : d), zips[0]?.from ?? ""),
    to: today.toISOString().slice(0, 10),
  };
  // a ZIP kept from last night has no sales here, so the market trend would miss it: keep last night's then
  const trend = kept ? (prev?.trend ?? null) : marketTrend(allSales, today);
  const snap: Snapshot = { market: "detroit", label: "Detroit", state: "MI", builtAt: today.toISOString(), source: SOURCE, zips, totals, trend };
  // Belt and braces: the public file must never carry a street address or a deed name.
  const text = JSON.stringify(snap);
  if (/"address"|"buyer"|"seller"|"name"|"purchases"/.test(text)) throw new Error("snapshot would publish a record-level field; refusing to write");
  writeFileSync(out, text);
  console.log(`market snapshot: ${zips.length} ZIPs (${fresh} fresh, ${kept} kept from last night, ${skipped} too few sales)`);
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : String(e));
  process.exit(1);
});
