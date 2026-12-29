// Fulton County, GA house sales for the app, and the grade behind its max offers (2026-12-28, "continue with fulton").
//   npx tsx packages/rellm/bench/fulton-sales.ts <2024.pdf> <2025.pdf> <2026.pdf>     (reports a person saved; see fulton-report.ts)
// Writes the newest two years to data/ga-fulton-sales/ (the `ga-fulton-sales` source loads them) and grades real flips with
// only what the app has: sales up to the December before the resale, and the size from the county's building file. When the
// next report comes: run this, move `salesThrough` and `goodUntil` in autoValues.ts, put the printed grade there.
//
// A flip is a house bought and resold for 1.6x+, $30,000+ and $20+/sq ft more. Purchases come from the reports, and from the
// county's 2022 price list, which has the year but no day or validity code: it only decides which resales to look at. A
// wrong one is an ordinary sale graded against a fixed-up value, which makes the test harder, never easier.
import { mkdirSync, writeFileSync } from "node:fs";
import { FULTON_PAGES, FULTON_PER_AREA, FULTON_ZIPS, fultonParcelId, fultonSize, type FultonBuilding, type FultonRow } from "../../engine/src/sources/fulton";
import type { Sale } from "../../engine/src/types";
import { currentValuer, LocalPools, targetsOf } from "./arv";
import { GIS, post, zipAt } from "./fulton-gis";
import { readReport } from "./fulton-report";

const key = (s: unknown) => String(s ?? "").replace(/\s+/g, "");
async function layer<T>(url: string, where: string, fields: string, centroid = false): Promise<{ a: T; x: number; y: number }[]> {
  const meta = await (await fetch(`${url}?f=json`)).json() as { objectIdField: string }, oid = meta.objectIdField;
  const ids = ((await post(url, { where, returnIdsOnly: "true" })).objectIds as number[]).sort((a, b) => a - b), parts: [number, number][] = [], out: { a: T; x: number; y: number }[] = [];
  for (let i = 0; i < ids.length; i += 2000) parts.push([ids[i], ids[Math.min(i + 1999, ids.length - 1)]]);
  await Promise.all([1, 2, 3, 4].map(async () => { for (let p; (p = parts.shift()); ) for (const f of (await post(url, { where: `(${where}) AND ${oid}>=${p[0]} AND ${oid}<=${p[1]}`, outFields: fields, returnGeometry: "false", ...(centroid ? { returnCentroid: "true", outSR: "4326" } : {}) })).features) out.push({ a: f.attributes, x: f.centroid?.x ?? 0, y: f.centroid?.y ?? 0 }); }));
  if (out.length < ids.length) throw new Error(`${url}: ${out.length} of ${ids.length} rows`);
  return out;
}
// the digest writes addresses in full (the report cuts them at 25 letters) and the way a search finds them
const place = new Map<string, { x: number; y: number; address: string }>();
for (const v of ["2024/FeatureServer/0", "2025/FeatureServer/0", "2026/FeatureServer/1"]) for (const r of await layer<{ ParcelID: string; Address: string | null }>(`${GIS}/Tax_Parcels_${v}`, "LUCode='101'", "ParcelID,Address", true)) place.set(key(r.a.ParcelID), { x: r.x, y: r.y, address: String(r.a.Address ?? "").replace(/\s+/g, " ").trim() });

const seen = new Set<string>(), sales: Sale[] = [];
for (const r of process.argv.slice(2).flatMap(readReport)) {
  const at = place.get(r.id), zip = at ? zipAt(at.x, at.y) : "", k = `${r.id}|${r.day}|${r.price}`;
  if (!r.market || r.luc !== "101" || !zip || !/^\d+ \S/.test(at!.address) || !(r.sqft && r.sqft >= 400 && r.sqft <= 10_000) || r.price < 20_000 || seen.has(k)) continue;
  seen.add(k);
  sales.push({ parcelId: r.id, address: at!.address, zip, lat: at!.y, lng: at!.x, price: r.price, saleDate: r.day, sqft: r.sqft, buyer: "", seller: "", armsLength: true, condition: "unknown", facts: { yearBuilt: r.yearBuilt } });
}
sales.sort((a, b) => a.saleDate.localeCompare(b.saleDate));
const years = [...new Set(sales.map((s) => s.saleDate.slice(0, 4)))].sort(), newest = years.at(-1)!;

// ---------- the file the app loads ----------
const keep = sales.filter((s) => s.saleDate >= `${Number(newest) - 1}`), each = Math.ceil(keep.length / FULTON_PAGES), r5 = (n: number) => Math.round(n * 1e5) / 1e5;
mkdirSync("data/ga-fulton-sales", { recursive: true });
for (let i = 0; i < FULTON_PAGES; i++) writeFileSync(`data/ga-fulton-sales/${i}.json`, `[\n${keep.slice(i * each, (i + 1) * each).map((s) => JSON.stringify([fultonParcelId(s.parcelId!), s.address, s.zip, s.saleDate, s.price, s.sqft, s.facts!.yearBuilt ?? null, r5(s.lat!), r5(s.lng!)] as FultonRow)).join(",\n")}\n]\n`);
console.log("written", keep.length, "sales,", keep[0].saleDate, "to", keep.at(-1)!.saleDate);

// ---------- the grade ----------
const buildings = new Map<string, FultonBuilding[]>();
for (const { a } of await layer<FultonBuilding>(`${GIS}/Structure_Footprints/FeatureServer/0`, "ParcelID IS NOT NULL", "ParcelID,AreaSqFt,Stories,YearBuilt")) { const k = key(a.ParcelID); (buildings.get(k) ?? buildings.set(k, []).get(k)!).push(a); }
const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)], pct = (x: number) => `${(100 * x).toFixed(1)}%`;
const alone = (s: Sale) => { const b = (buildings.get(s.parcelId!) ?? []).filter((x) => Number(x.AreaSqFt) > 0); return b.length === 1 ? b[0] : null; };
for (const n of [1, 2]) console.log(`living area per building area, ${n} stories, ${years[0]} sales:`, median(sales.filter((s) => s.saleDate < years[1] && Number(alone(s)?.Stories) === n).map((s) => s.sqft! / Number(alone(s)!.AreaSqFt))).toFixed(3), "in use", FULTON_PER_AREA[n]);

const early = new Map<string, number[]>();
for (const { a } of await layer<{ ParID: string; Price: number }>(`${GIS}/Tyler_YearlySales/FeatureServer/6`, "Price>=20000", "ParID,Price")) early.set(key(a.ParID), [...(early.get(key(a.ParID)) ?? []), a.Price]);
const dated = new Set(targetsOf(sales, "flips", 1100));
const from22 = (s: Sale) => { const p = early.get(s.parcelId!); return !dated.has(s) && p?.length === 1 && s.price >= 1.6 * p[0] && s.price - p[0] >= 30_000 && (s.price - p[0]) / s.sqft! >= 20; };
const flips = sales.filter((s) => s.saleDate >= years[1] && (dated.has(s) || from22(s))), pools = new LocalPools(sales), valuer = currentValuer({ lowCushion: 0.15 });
function grade(name: string, targets: Sale[], lag: number, size: (s: Sale) => { sqft: number; yearBuilt: number | null } | null) {
  const got = targets.flatMap((t) => {
    const z = size(t), on = `${Number(t.saleDate.slice(0, 4)) - lag}-12-31`, q = { ...t, saleDate: on };
    if (!z) return [];
    try { const v = valuer({ address: t.address, zip: t.zip, sqft: z.sqft, lat: t.lat, lng: t.lng, yearBuilt: z.yearBuilt ?? undefined, facts: { yearBuilt: z.yearBuilt } }, pools.prior(q), on, pools.index(q)); return v.confidence === "thin" ? [] : [{ high: v.highArv / t.price, low: v.lowArv / t.price }]; } catch { return []; }
  });
  console.log(name, { flips: got.length, of: targets.length, medianError: pct(median(got.map((g) => Math.abs(g.high - 1)))), lowOver15: pct(got.filter((g) => g.low > 1.15).length / got.length), lean: pct(median(got.map((g) => g.high)) - 1) });
}
const building = (s: Sale) => fultonSize(buildings.get(s.parcelId!) ?? []);
grade("as it runs: sales 0 to 12 months old, building-file size", flips, 1, building);
grade("  in the ZIPs that are switched on", flips.filter((s) => FULTON_ZIPS.includes(s.zip)), 1, building);
grade("  a year older: sales 12 to 24 months old", flips.filter((s) => s.saleDate >= years[2]), 2, building);
grade("  with the assessor's own size", flips, 1, (s) => ({ sqft: s.sqft!, yearBuilt: s.facts?.yearBuilt ?? null }));
