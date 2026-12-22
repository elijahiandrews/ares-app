import type { Sale } from "../types";
import type { LandParcel } from "../land";
import { nextOffset } from "./georgia";

/**
 * Ohio, free county data Atlas mapped (project doc "National Coverage", researched Dec 12, PR Dec 20, 2026). Ohio is a
 * full-disclosure state (every conveyance files a DTE 100 with the price and parcel count; ORC 319.202) and assesses by
 * county. Franklin and Cuyahoga sales already ship in `atlasHomes.ts`; this file adds:
 *  - Franklin (Columbus) parcels and owners: Auditor "Parcel_Features" layer 0 "Tax Parcel" (copyright "Franklin County
 *    Auditor", no use terms posted; 3,000-row pages). Owner, mailing, class/use, owner-occupied, homestead and rental
 *    flags, living area, year built, beds, baths, condition, last sale. The last sale carries no validity flag, so it is
 *    "last sold for" context, never a comp.
 *  - Stark (Canton) sales: Auditor "StarkCountySales" layer 0 ("includes all sales in Stark County"; no copyright or
 *    license text; 2,000-row pages). Price, transfer date, arm's length yes/no, validity (new sales read "P-PENDING
 *    VALIDATION"), number of parcels, instrument, buyer and seller. No sizes or land use, so these feed the Buyer
 *    Engine and "last sold for" lines, not comps, until a Stark parcel join with sizes exists.
 * Both are keyless ArcGIS REST; paging follows what each page returns. Terms are covered by Elijah's Dec 18 standing
 * approval for free public data. Owner names may be initials for protected people (Ohio's HB 46 / ORC 319.54): keep
 * what the county shows, never try to resolve them.
 */
export const OHIO_SOURCES = {
  franklinParcels: "https://gis.franklincountyohio.gov/hosting/rest/services/ParcelFeatures/Parcel_Features/MapServer/0/query",
  starkSales: "https://scgisa.starkcountyohio.gov/arcgis/rest/services/Auditor/StarkCountySales/FeatureServer/0/query",
} as const;

/** Page caps the services advertise (maxRecordCount, read Dec 20, 2026). */
export const OHIO_PAGE = { franklin: 3000, stark: 2000 } as const;

type ArcFeature = { attributes: Record<string, any>; centroid?: { x: number; y: number }; geometry?: { x?: number; y?: number } };

const num = (v: unknown) => {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : null;
};
const clean = (v: unknown) => String(v ?? "").replace(/\s+/g, " ").trim();
const zip5 = (v: unknown) => clean(v).replace(/\D/g, "").slice(0, 5);
const iso = (v: unknown) => {
  if (v == null || v === "") return null;
  const t = typeof v === "number" ? v : Date.parse(String(v));
  return Number.isFinite(t) ? new Date(t).toISOString().slice(0, 10) : null;
};
/** First present value among candidate column names (field names read Dec 12; check once when wiring the loader). */
const pick = (a: Record<string, any>, ...names: string[]) => {
  for (const n of names) if (a[n] != null && a[n] !== "") return a[n];
  return null;
};
const yes = (v: unknown): boolean | null => {
  const s = clean(v).toUpperCase();
  if (!s) return null;
  if (["Y", "YES", "TRUE", "1", "T"].includes(s)) return true;
  if (["N", "NO", "FALSE", "0", "F"].includes(s)) return false;
  return null;
};
function point(f: ArcFeature) {
  return f.centroid ?? (f.geometry?.x != null && f.geometry?.y != null ? { x: f.geometry.x, y: f.geometry.y } : null);
}

/** Ohio land-use codes (DTE): 5xx residential (500 vacant residential land, 510 one-family, 520 two-family, 550 condo…). */
export function ohioResidential(code: unknown): boolean {
  return /^5\d\d/.test(clean(code));
}

/** "COLUMBUS OH 43215" / "COLUMBUS, OH 43215-1234" → "OH". */
export function cityStateZipState(v: unknown): string | null {
  const m = clean(v).toUpperCase().match(/\b([A-Z]{2}),? \d{5}(?:-?\d{4})?$/);
  return m ? m[1] : null;
}

// ---------- Franklin (Columbus) parcels ----------

/** Extra facts Franklin's parcel layer carries beyond LandParcel. */
export type FranklinParcel = LandParcel & {
  ownerOccupied: boolean | null;
  homestead: boolean | null;
  rental: boolean | null;
  livingSqft: number | null;
  beds: number | null;
  baths: number | null;
  /** The auditor's condition and grade text, as published. */
  condition: string | null;
  grade: string | null;
};

/** Read from the live layer Dec 21, 2026. Asking for all 100+ columns ran the loader out of CPU. */
const FRANKLIN_FIELDS = [
  "OBJECTID", "PARCELID", "SITEADDRESS", "ZIPCD", "OWNERNME1", "OWNERNME2", "OWNERNME3", "MAILNME1", "MAILNME2",
  "CLASSCD", "CLASSDSCRP", "USECD", "ACRES", "LNDVALUEBASE", "TOTVALUEBASE", "SALEDATE", "SALEPRICE",
  "OWNEROCCUPIED", "HOMSTD", "RENTAL", "RESFLRAREA", "RESYRBLT", "BEDRMS", "BATHS", "COND", "GRADE",
];

export function franklinParcelPageUrl(offset: number, limit: number = OHIO_PAGE.franklin): string {
  const p = new URLSearchParams({
    where: "1=1", outFields: FRANKLIN_FIELDS.join(","), returnGeometry: "false", outSR: "4326",
    orderByFields: "OBJECTID", resultOffset: String(offset), resultRecordCount: String(limit), f: "json",
  });
  return `${OHIO_SOURCES.franklinParcels}?${p}`;
}

/**
 * One Franklin "Tax Parcel" feature to a parcel lead. The layer has X/Y attribute columns (state plane or lat/long,
 * depending on the copy); a value outside lat/long range is dropped rather than guessed.
 */
export function franklinParcel(f: ArcFeature): FranklinParcel | null {
  const a = f.attributes;
  const id = clean(pick(a, "PARCELID", "PARCEL_ID"));
  const owner = [a.OWNERNME1, a.OWNERNME2, a.OWNERNME3].map(clean).filter(Boolean).join(" & ");
  if (!id || !owner) return null;
  // MAILNME1/2 are the owner's own address despite their names (aliases "Owner Address 1/2"). PSTLADDRES is where the
  // tax bill goes, usually a mortgage company's tax service in Texas or California: never use it as the owner's.
  const street = clean(a.MAILNME1);
  const csz = clean(a.MAILNME2);
  const mailing = [street, csz].filter(Boolean).join(", ");
  const cls = clean(pick(a, "CLASSCD", "CLASS"));
  const use = clean(pick(a, "USECD", "LUC"));
  const useText = clean(pick(a, "USEDSCRP", "USEDESC", "CLASSDSCRP"));
  const sqft = num(pick(a, "RESFLRAREA"));
  const total = num(pick(a, "APPRTOT", "TOTVALUEBASE", "TOTAPPR", "CNTASSDVAL", "TOTVALUE"));
  const land = num(pick(a, "APPRLAND", "LNDVALUEBASE", "LNDVALUE", "LANDVALUE"));
  const pt = point(f);
  const x = Number(pick(a, "X", "LONGITUDE") ?? NaN), y = Number(pick(a, "Y", "LATITUDE") ?? NaN);
  const lonLat = Number.isFinite(x) && Number.isFinite(y) && x !== 0 && Math.abs(x) <= 180 && y > 0 && y < 90;
  const lat = pt ? pt.y : lonLat ? y : null;
  const lng = pt ? pt.x : lonLat ? x : null;
  const residential = ohioResidential(use) || ohioResidential(cls) || /^R$|RESIDENTIAL/i.test(cls);
  return {
    parcelId: id,
    address: clean(pick(a, "SITEADDRESS", "SITEADDR")),
    zip: zip5(pick(a, "ZIPCD", "ZIP")),
    owner,
    careOf: null,
    mailing: mailing || null,
    ownerState: cityStateZipState(csz),
    propertyClass: residential ? "RESIDENTIAL" : cls ? `OH class ${cls}` : "UNKNOWN",
    use: useText || (use ? `Ohio land use ${use}` : null),
    zoning: null,
    improved: sqft != null || (use !== "" && use !== "500"),
    acres: num(pick(a, "ACRES", "ACREAGE")) ?? 0,
    assessed: total ?? 0,
    landValue: land ?? 0,
    taxable: !/^(6|EX)/i.test(cls),
    lastSaleDate: iso(pick(a, "SALEDATE")),
    lastSalePrice: num(pick(a, "SALEPRICE")),
    floodZone: null,
    historicDistrict: null,
    nez: null,
    relatedParcelId: null,
    lat,
    lng,
    market: "oh-franklin",
    marketState: "OH",
    yearBuilt: num(pick(a, "RESYRBLT")),
    ownerOccupied: yes(pick(a, "OWNEROCCUPIED", "OWNOCC")),
    homestead: yes(pick(a, "HOMSTD", "HOMESTEAD")),
    rental: yes(pick(a, "RENTAL")),
    livingSqft: sqft,
    beds: num(pick(a, "BEDRMS")),
    baths: num(pick(a, "BATHS")),
    condition: clean(pick(a, "COND", "CONDITION")) || null,
    grade: clean(pick(a, "GRADE")) || null,
  };
}

/** Franklin parcels from pages: residential only unless asked, each parcel id once. */
export function franklinParcels(features: ArcFeature[], residentialOnly = true): FranklinParcel[] {
  const out = new Map<string, FranklinParcel>();
  for (const f of features) {
    const p = franklinParcel(f);
    if (!p) continue;
    if (residentialOnly && p.propertyClass !== "RESIDENTIAL") continue;
    if (!out.has(p.parcelId)) out.set(p.parcelId, p);
  }
  return [...out.values()];
}

// ---------- Stark (Canton) sales ----------

export function starkSalesPageUrl(sinceIso: string, offset: number, limit: number = OHIO_PAGE.stark): string {
  const p = new URLSearchParams({
    where: `TRANSFER_DATE >= DATE '${sinceIso}' AND SALE_PRICE > 0`,
    outFields: "PARID,SITE_ADDRESS,TRANSFER_DATE,FORMER_OWNER,NEW_OWNER,SALE_PRICE,NUMBER_OF_PARCELS,ARMS_LENGTH,INSTR_TYPE_DESC,SALE_VALIDITY,SALE_TYPE,CONVEYANCE_NUMBER,INSTRUMENT_NUMBER",
    returnGeometry: "false", returnCentroid: "true", outSR: "4326",
    orderByFields: "OBJECTID", resultOffset: String(offset), resultRecordCount: String(limit), f: "json",
  });
  return `${OHIO_SOURCES.starkSales}?${p}`;
}

/** Deed types that convey a market sale (quit claims, affidavits, certificates of transfer and sheriff's deeds don't). */
const MARKET_DEED = /WARRANTY|SURVIVORSHIP|FIDUCIARY|LIMITED WARRANTY|GENERAL/i;
const NON_MARKET_DEED = /QUIT|AFFIDAVIT|CERTIFICATE|SHERIFF|EXECUTOR|EASEMENT|LAND CONTRACT|LEASE/i;

/** New sales the auditor hasn't reviewed yet. */
export function starkPending(r: Record<string, any>): boolean {
  return /PENDING/i.test(clean(r.SALE_VALIDITY));
}

/** Distress history worth keeping as a signal, never as a comp. */
export function starkDistress(r: Record<string, any>): boolean {
  return /SHERIFF|FORECLOS|BANK|REO|SHORT SALE|TAX/i.test(`${clean(r.INSTR_TYPE_DESC)} ${clean(r.SALE_TYPE)} ${clean(r.SALE_VALIDITY)}`);
}

/**
 * Stark rows to Sales. A deed over several parcels repeats its total price on every parcel: it is collapsed to one
 * sale (one conveyance number, else the same date + price + buyer) and never counted arm's length. Arm's length = the
 * auditor's ARMS_LENGTH "Yes", one parcel, $10,000+. Pending rows (not yet reviewed) count only with
 * `includePending` and then only on a market deed type, one parcel, $10,000+.
 */
export function starkToSales(rows: Record<string, any>[], opts: { includePending?: boolean } = {}): Sale[] {
  const groups = new Map<string, Record<string, any>[]>();
  for (const r of rows) {
    const date = iso(r.TRANSFER_DATE), price = num(r.SALE_PRICE);
    if (!date || !price) continue;
    const conv = clean(r.CONVEYANCE_NUMBER) || clean(r.INSTRUMENT_NUMBER);
    const key = conv ? `c|${conv}|${date}` : `d|${date}|${price}|${clean(r.NEW_OWNER).toUpperCase()}`;
    const g = groups.get(key) ?? [];
    // the same parcel listed twice (corrected rows) is one row
    if (!g.some((x) => clean(x.PARID) === clean(r.PARID))) g.push(r);
    groups.set(key, g);
  }
  const out: Sale[] = [];
  for (const g of groups.values()) {
    const r = g[0];
    const date = iso(r.TRANSFER_DATE)!, price = num(r.SALE_PRICE)!;
    const parcels = Math.max(g.length, Number(r.NUMBER_OF_PARCELS) || 1);
    const deed = clean(r.INSTR_TYPE_DESC);
    const arms = yes(r.ARMS_LENGTH);
    const single = parcels <= 1 && price >= 10000;
    const armsLength = single && (
      arms === true ||
      (!!opts.includePending && arms !== false && starkPending(r) && MARKET_DEED.test(deed) && !NON_MARKET_DEED.test(deed))
    );
    const addr = clean(r.SITE_ADDRESS);
    const pt = (r as any).__centroid as { x: number; y: number } | undefined;
    out.push({
      address: addr || clean(r.PARID), zip: addr.match(/\b(44[0-9]{3})\b/)?.[1] ?? "", saleDate: date, price, sqft: null,
      buyer: clean(r.NEW_OWNER), seller: clean(r.FORMER_OWNER), armsLength, condition: "unknown",
      lat: pt?.y ?? null, lng: pt?.x ?? null, parcelId: clean(r.PARID),
    });
  }
  return out;
}

/** Stark features (attributes + optional centroid) to Sales; see starkToSales. */
export function starkFeaturesToSales(features: ArcFeature[], opts: { includePending?: boolean } = {}): Sale[] {
  return starkToSales(features.map((f) => ({ ...f.attributes, __centroid: f.centroid })), opts);
}

// ---------- paging ----------

/**
 * Read every page: follows rows returned (servers can cap below what was asked) and stops on an empty or short final
 * page. `fetchJson` is injected so loaders choose timeouts and retries.
 */
export async function readAllOhio(
  pageUrl: (offset: number) => string, asked: number,
  fetchJson: (url: string) => Promise<{ features?: ArcFeature[]; exceededTransferLimit?: boolean }>, maxPages = 1000,
): Promise<ArcFeature[]> {
  const all: ArcFeature[] = [];
  let offset: number | null = 0;
  for (let i = 0; offset != null && i < maxPages; i++) {
    const page = await fetchJson(pageUrl(offset));
    const feats = page.features ?? [];
    all.push(...feats);
    offset = nextOffset(offset, feats.length, page.exceededTransferLimit ?? false, asked);
  }
  return all;
}
