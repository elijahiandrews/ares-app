/**
 * SCOUT: off-market leads from City of Detroit open data, plus Land Bank houses listed for sale.
 * Signals come straight from county records; nothing is guessed.
 */
const BASE = "https://services2.arcgis.com/qvkbeam7Wirps6zC/ArcGIS/rest/services";
export const LEAD_SOURCES = {
  parcels: `${BASE}/parcel_file_current/FeatureServer/0/query`,
  blight: `${BASE}/blight_tickets/FeatureServer/0/query`,
  vacant: `${BASE}/bseed_vacant_property_registrations/FeatureServer/0/query`,
  landBank: `${BASE}/DLBA_For_Sale/FeatureServer/0/query`,
} as const;

export type Signal = "out_of_state" | "absentee" | "long_held" | "blight" | "vacant" | "land_bank" | "several_homes";

export const SIGNAL_POINTS: Record<Signal, number> = {
  out_of_state: 3,
  absentee: 2,
  long_held: 2,
  blight: 3,
  vacant: 3,
  land_bank: 2,
  several_homes: 2,
};

export interface ParcelRow {
  parcel_id: string;
  address: string;
  zip_code: string;
  taxpayer_1?: string | null;
  taxpayer_address?: string | null;
  taxpayer_city?: string | null;
  taxpayer_state?: string | null;
  taxpayer_zip_code?: string | null;
  sale_date?: number | string | null;
  property_class_description?: string | null;
  tax_status_description?: string | null;
}

export interface ScoutLead {
  parcel_id: string;
  address: string;
  zip: string;
  owner: string | null;
  owner_mailing: string | null;
  signals: Signal[];
  score: number;
  market: "off" | "on";
  lat: number | null;
  lng: number | null;
}

export const clean = (s?: string | null) => (s ?? "").toUpperCase().replace(/[^A-Z0-9 ]/g, " ").replace(/\s+/g, " ").trim();
export const NOT_PRIVATE = /\b(CITY OF|COUNTY|STATE OF|LAND BANK|HOUSING COMMISSION|HUD|SECRETARY OF HOUSING|FANNIE|FREDDIE|FEDERAL|BOARD OF EDUCATION|CHURCH|MINISTR)\b/;

/** "937 CHICAGO BLVD" mails to the house at "937 CHICAGO": the county drops suffixes on parcel addresses. */
export function sameStreetAddress(mailing: string, address: string): boolean {
  const m = clean(mailing), a = clean(address);
  return m === a || m.startsWith(a + " ");
}

/** Which signals the parcel record itself shows. */
export function parcelSignals(p: ParcelRow, today = new Date()): Signal[] {
  const out: Signal[] = [];
  const state = clean(p.taxpayer_state);
  if (state && state !== "MI") out.push("out_of_state");
  else if (p.taxpayer_address && !sameStreetAddress(p.taxpayer_address, p.address)) out.push("absentee");
  const cutoff = new Date(today);
  cutoff.setFullYear(cutoff.getFullYear() - 15);
  if (p.sale_date == null || new Date(p.sale_date) < cutoff) out.push("long_held");
  return out;
}

export const scoreSignals = (signals: Signal[]) => signals.reduce((a, s) => a + SIGNAL_POINTS[s], 0);

/**
 * Merge parcel records with blight, vacancy and land bank sets into ranked leads.
 * Off-market leads need at least two signals (score >= 4); land bank listings always show.
 */
export function buildLeads(
  parcels: ParcelRow[],
  extra: { blight: Set<string>; vacant: Set<string>; landBank: Map<string, { lat: number | null; lng: number | null }> },
  today = new Date(),
  limit = Infinity, // no cap: every lead that qualifies
): ScoutLead[] {
  const leads: ScoutLead[] = [];
  const seen = new Set<string>();
  for (const p of parcels) {
    if (!p.parcel_id || seen.has(p.parcel_id)) continue;
    seen.add(p.parcel_id);
    if (NOT_PRIVATE.test(clean(p.taxpayer_1))) continue;
    if (p.property_class_description && !/RESIDENTIAL-IMPROVED/i.test(p.property_class_description)) continue;
    const signals = parcelSignals(p, today);
    if (extra.blight.has(p.parcel_id)) signals.push("blight");
    if (extra.vacant.has(p.parcel_id)) signals.push("vacant");
    const lb = extra.landBank.get(p.parcel_id);
    if (lb) signals.push("land_bank");
    const score = scoreSignals(signals);
    if (!lb && score < 4) continue;
    // the ZIP makes it an address the post office can use (letters to owners); a ZIP that isn't one is left off
    const mailZip = /^\d{5}(-\d{4})?$/.test(String(p.taxpayer_zip_code ?? "").trim()) ? String(p.taxpayer_zip_code).trim() : null;
    const mailing = [p.taxpayer_address, p.taxpayer_city, p.taxpayer_state, mailZip].filter(Boolean).join(", ");
    leads.push({
      parcel_id: p.parcel_id,
      address: p.address,
      zip: String(p.zip_code ?? ""),
      owner: lb ? "Detroit Land Bank" : p.taxpayer_1 ?? null,
      owner_mailing: lb ? null : mailing || null,
      signals,
      score,
      market: lb ? "on" : "off",
      lat: lb?.lat ?? null,
      lng: lb?.lng ?? null,
    });
  }
  return leads.sort((a, b) => b.score - a.score).slice(0, limit);
}

const zipList = (zips: string[]) => zips.map((z) => `'${z.replace(/\D/g, "")}'`).join(",");
const q = (url: string, params: Record<string, string>) => `${url}?${new URLSearchParams({ returnGeometry: "false", f: "json", ...params })}`;
const isoDay = (d: Date) => d.toISOString().slice(0, 10);

export function leadQueryUrls(zips: string[], today = new Date()) {
  const fifteen = new Date(today);
  fifteen.setFullYear(fifteen.getFullYear() - 15);
  const two = new Date(today);
  two.setFullYear(two.getFullYear() - 2);
  const parcelFields = "parcel_id,address,zip_code,taxpayer_1,taxpayer_address,taxpayer_city,taxpayer_state,taxpayer_zip_code,sale_date,property_class_description,tax_status_description";
  return {
    parcels: q(LEAD_SOURCES.parcels, {
      where: `zip_code IN (${zipList(zips)}) AND property_class_description='RESIDENTIAL-IMPROVED' AND tax_status_description='TAXABLE' AND (taxpayer_state<>'MI' OR sale_date<DATE '${isoDay(fifteen)}' OR sale_date IS NULL)`,
      outFields: parcelFields,
      resultRecordCount: "2000",
    }),
    blight: q(LEAD_SOURCES.blight, {
      where: `zip_code IN (${zipList(zips)}) AND ticket_issued_date>=DATE '${isoDay(two)}'`,
      outFields: "parcel_id",
      resultRecordCount: "2000",
    }),
    vacant: q(LEAD_SOURCES.vacant, {
      where: `zip_code IN (${zipList(zips)})`,
      outFields: "parcel_id",
      resultRecordCount: "2000",
    }),
    landBank: q(LEAD_SOURCES.landBank, { where: "1=1", outFields: "parcel_id,address,latitude,longitude,program", resultRecordCount: "2000" }),
    parcelsById: (ids: string[]) =>
      q(LEAD_SOURCES.parcels, {
        where: `parcel_id IN (${ids.map((i) => `'${i.replace(/'/g, "")}'`).join(",")}) AND zip_code IN (${zipList(zips)})`,
        outFields: parcelFields,
      }),
    parcelFields,
  };
}

type Rows<T> = { features?: { attributes: T }[]; error?: unknown };

type Page<T> = Rows<T> & { exceededTransferLimit?: boolean };

async function getPage<T>(url: string, fetchImpl: typeof fetch): Promise<Page<T>> {
  for (let i = 0; i < 2; i++) {
    try {
      const r = await fetchImpl(url, { signal: AbortSignal.timeout(20000) });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const b = (await r.json()) as Page<T>;
      if (b.error) throw new Error("service error");
      return b;
    } catch (e) {
      if (i === 1) throw e;
      await new Promise((r) => setTimeout(r, 800));
    }
  }
  return {};
}

/** Every row a county query matches: the service hands back 2,000 at a time, so page through them all. */
async function get<T>(url: string, fetchImpl: typeof fetch, maxPages = 100): Promise<T[]> {
  const out: T[] = [];
  for (let page = 0; page < maxPages; page++) {
    const b = await getPage<T>(page ? `${url}&orderByFields=parcel_id&resultOffset=${out.length}` : `${url}&orderByFields=parcel_id`, fetchImpl);
    const rows = (b.features ?? []).map((f) => f.attributes);
    out.push(...rows);
    if (!b.exceededTransferLimit || !rows.length) break;
  }
  return out;
}

/** Run Scout for a set of Detroit ZIPs. */
export async function scoutDetroit(zips: string[], today = new Date(), fetchImpl: typeof fetch = fetch): Promise<ScoutLead[]> {
  const z = zips.filter((x) => /^\d{5}$/.test(x));
  if (!z.length) return [];
  const u = leadQueryUrls(z, today);
  const [parcels, blight, vacant, landBank] = await Promise.all([
    get<ParcelRow>(u.parcels, fetchImpl),
    get<{ parcel_id: string }>(u.blight, fetchImpl).catch(() => []),
    get<{ parcel_id: string }>(u.vacant, fetchImpl).catch(() => []),
    get<{ parcel_id: string; latitude: number | null; longitude: number | null }>(u.landBank, fetchImpl).catch(() => []),
  ]);
  const blightSet = new Set(blight.map((b) => b.parcel_id).filter(Boolean));
  const vacantSet = new Set(vacant.map((v) => v.parcel_id).filter(Boolean));
  const lbMap = new Map(landBank.filter((l) => l.parcel_id).map((l) => [l.parcel_id, { lat: l.latitude ?? null, lng: l.longitude ?? null }]));

  // blight, vacant and land bank parcels the first query didn't return: look them up (limited to the user's ZIPs)
  const have = new Set(parcels.map((p) => p.parcel_id));
  const missing = [...new Set([...blightSet, ...vacantSet, ...lbMap.keys()])].filter((id) => !have.has(id));
  const more: ParcelRow[] = [];
  for (let i = 0; i < missing.length; i += 100) {
    more.push(...(await get<ParcelRow>(u.parcelsById(missing.slice(i, i + 100)), fetchImpl).catch(() => [])));
  }
  return buildLeads([...parcels, ...more], { blight: blightSet, vacant: vacantSet, landBank: lbMap }, today);
}
