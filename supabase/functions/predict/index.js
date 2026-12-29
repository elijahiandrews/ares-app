// packages/engine/src/sources/fulton.ts
var FULTON_ZIPS = ["30004", "30005", "30009", "30022", "30075", "30076", "30097", "30213", "30268", "30291", "30296", "30305", "30308", "30309", "30310", "30311", "30312", "30314", "30315", "30318", "30327", "30328", "30331", "30337", "30342", "30344", "30349", "30350", "30354"];

// packages/engine/src/sources/cityZips.ts
var zips = (s) => s.split(" ");
var CITY_ZIPS = {
  "cook-suburbs": zips("60004 60005 60007 60008 60010 60016 60018 60022 60025 60026 60043 60053 60056 60062 60067 60068 60070 60074 60076 60077 60090 60091 60093 60104 60107 60120 60130 60131 60153 60154 60155 60160 60162 60163 60164 60165 60169 60171 60173 60176 60192 60193 60194 60195 60201 60202 60203 60302 60304 60305 60402 60406 60409 60411 60415 60418 60419 60422 60425 60426 60428 60429 60430 60438 60439 60443 60445 60452 60453 60455 60456 60457 60458 60459 60461 60462 60463 60464 60465 60466 60467 60469 60471 60472 60473 60475 60476 60477 60478 60480 60482 60487 60501 60513 60525 60526 60534 60546 60558 60706 60707 60712 60714 60803 60804 60805 60827"),
  "ny-nyc": zips("10301 10302 10303 10304 10305 10306 10307 10308 10309 10310 10312 10314 10451 10452 10453 10454 10455 10456 10457 10458 10459 10460 10461 10462 10463 10464 10465 10466 10467 10468 10469 10470 10471 10472 10473 10474 10475 11004 11101 11102 11103 11104 11105 11106 11201 11203 11204 11205 11206 11207 11208 11209 11210 11211 11212 11213 11214 11215 11216 11217 11218 11219 11220 11221 11222 11223 11224 11225 11226 11228 11229 11230 11231 11232 11233 11234 11235 11236 11237 11238 11249 11354 11355 11356 11357 11358 11360 11361 11362 11363 11364 11365 11366 11367 11368 11369 11370 11372 11373 11374 11375 11377 11378 11379 11385 11411 11412 11413 11414 11415 11416 11417 11418 11419 11420 11421 11422 11423 11426 11427 11428 11429 11432 11433 11434 11435 11436 11691 11692 11693 11694"),
  "co-denver": zips("80202 80203 80204 80205 80206 80207 80209 80210 80211 80212 80216 80218 80219 80220 80222 80223 80224 80230 80231 80236 80237 80238 80239 80246 80247 80249"),
  "oh-franklin": zips("43004 43016 43017 43026 43054 43081 43085 43119 43123 43125 43201 43202 43203 43204 43205 43206 43207 43209 43211 43212 43213 43214 43215 43219 43220 43221 43222 43223 43224 43227 43228 43229 43230 43231 43232 43235"),
  "pa-allegheny": zips("15014 15015 15017 15018 15024 15025 15030 15031 15034 15035 15037 15044 15045 15046 15049 15051 15056 15064 15065 15071 15076 15084 15086 15088 15090 15101 15102 15104 15106 15108 15110 15112 15116 15120 15122 15126 15129 15131 15132 15133 15135 15136 15137 15139 15140 15142 15143 15144 15145 15146 15147 15148 15201 15202 15203 15204 15205 15206 15207 15208 15209 15210 15211 15212 15213 15214 15215 15216 15217 15218 15219 15220 15221 15222 15223 15224 15225 15226 15227 15228 15229 15232 15233 15234 15235 15236 15237 15238 15239 15241 15243"),
  "wi-milwaukee": zips("53202 53204 53205 53206 53207 53208 53209 53210 53211 53212 53213 53214 53215 53216 53218 53219 53220 53221 53222 53223 53224 53225 53226 53227 53228"),
  "dc-washington": zips("20001 20002 20003 20005 20007 20008 20009 20010 20011 20012 20015 20016 20017 20018 20019 20020 20024 20032 20036 20037")
};

// packages/engine/src/coverage.ts
var MARKETS = [
  { id: "detroit", name: "Detroit", state: "MI", zips: ["482"], tier: "A", status: "live", prices: "City of Detroit sales records", sizes: true },
  { id: "cook", name: "Chicago", state: "IL", zips: ["606"], tier: "A", status: "bench", prices: "Cook County Assessor sales", sizes: true, note: "Graded on the City of Chicago townships", value: { lowCushion: 0.15 } },
  { id: "philadelphia", name: "Philadelphia", state: "PA", zips: ["191"], tier: "A", status: "bench", prices: "Philadelphia Department of Records transfers", sizes: true, note: "No county validity code: non-market deeds dropped by rule", value: { lowCushion: 0.15 } },
  { id: "pa-allegheny", name: "Pittsburgh and Allegheny County", state: "PA", zips: CITY_ZIPS["pa-allegheny"], tier: "A", status: "bench", prices: "Allegheny County sales (WPRDC)", sizes: true, note: "No owner names (county ordinance)", value: { lowCushion: 0.2 } },
  { id: "cuyahoga", name: "Cleveland and Cuyahoga County", state: "OH", zips: ["440", "441"], tier: "A", status: "bench", prices: "Cuyahoga County Fiscal Office sales", sizes: true, note: "No validity flag or buyer names" },
  { id: "va-york", name: "York County", state: "VA", zips: ["23690", "23692", "23693", "23696", "23185", "23188"], tier: "A", status: "bench", prices: "York County property records", sizes: true, note: "Williamsburg ZIPs 23185 and 23188 are shared with James City County, whose houses aren't on York's records", value: { lowCushion: 0.15 } },
  { id: "ga-fulton", name: "Fulton County", state: "GA", zips: FULTON_ZIPS, tier: "A", status: "bench", prices: "Fulton County assessor's yearly sales reports", sizes: true, note: "Sales are published once a year; ZIPs shared with DeKalb are left out", value: { lowCushion: 0.15 } },
  { id: "oh-franklin", name: "Columbus and Franklin County", state: "OH", zips: CITY_ZIPS["oh-franklin"], tier: "A", status: "bench", prices: "Franklin County Auditor validated sales", sizes: true, note: "Valid sales are published by whole years" },
  { id: "cook-suburbs", name: "Chicago's suburbs (Cook County)", state: "IL", zips: CITY_ZIPS["cook-suburbs"], tier: "A", status: "bench", prices: "Cook County Assessor sales", sizes: true },
  { id: "ny-nyc", name: "New York City outside Manhattan", state: "NY", zips: CITY_ZIPS["ny-nyc"], tier: "A", status: "bench", prices: "NYC Department of Finance sales", sizes: true, note: "One to three family houses only; Manhattan had too few flips to grade" },
  { id: "co-denver", name: "Denver", state: "CO", zips: CITY_ZIPS["co-denver"], tier: "A", status: "bench", prices: "City and County of Denver property transfers", sizes: true },
  { id: "wi-milwaukee", name: "Milwaukee", state: "WI", zips: CITY_ZIPS["wi-milwaukee"], tier: "A", status: "bench", prices: "City of Milwaukee Assessor sales", sizes: true },
  { id: "dc-washington", name: "Washington", state: "DC", zips: CITY_ZIPS["dc-washington"], tier: "A", status: "bench", prices: "DC Office of Tax and Revenue sales", sizes: true }
];

// packages/engine/src/autoValues.ts
var AUTO_MARKETS = [
  // graded on the sales the live table holds, matched by ZIP, on 2026-12-26 (`bench/auto-values.ts`)
  {
    id: "fl-statewide",
    name: "Florida",
    state: "FL",
    size: { from: "parcels", market: "fl-statewide", filling: true },
    area: "zip",
    find: { layer: "fl-statewide", by: "place", where: "DOR_UC='001'" },
    only: "SINGLE FAMILY",
    source: "Florida Department of Revenue tax roll sales",
    value: { lowCushion: 0.15 },
    grade: { flips: 1379, medianError: 0.091, lowOver15: 0.066, on: "five counties: Hillsborough, Duval, Orange, Pinellas, Polk" }
  },
  {
    id: "md-statewide",
    name: "Maryland",
    state: "MD",
    size: { from: "layer", layer: "md-statewide" },
    area: "zip",
    find: { layer: "md-statewide", by: "zip" },
    source: "Maryland SDAT property sales",
    value: { lowCushion: 0.15 },
    grade: { flips: 3637, medianError: 0.124, lowOver15: 0.15, on: "the whole state" }
  },
  {
    id: "nj-statewide",
    name: "New Jersey",
    state: "NJ",
    size: { from: "own-sale" },
    area: "town",
    find: { layer: "nj-statewide", by: "place" },
    source: "New Jersey Division of Taxation SR1A sales",
    value: { lowCushion: 0.15 },
    grade: { flips: 1103, medianError: 0.126, lowOver15: 0.13, on: "the whole state" }
  },
  {
    id: "ct-statewide",
    name: "Connecticut",
    state: "CT",
    size: { from: "layer", layer: "ct-statewide" },
    area: "zip",
    find: { layer: "ct-statewide", by: "zip" },
    source: "Connecticut assessors' sales (state CAMA file)",
    value: { lowCushion: 0.15 },
    grade: { flips: 402, medianError: 0.133, lowOver15: 0.132, on: "resales through September 2025" }
  },
  // graded 2026-12-27 on York's own three sales a house (`bench/auto-values.ts` va), arm's length by the county's code
  {
    id: "va-york",
    name: "York County, VA",
    state: "VA",
    size: { from: "layer", layer: "va-york" },
    area: "zip",
    find: { layer: "va-york", by: "zip" },
    source: "York County, Virginia property records",
    value: { lowCushion: 0.15 },
    grade: { flips: 212, medianError: 0.107, lowOver15: 0.081, on: "the whole county, resales since mid-2024" }
  },
  // graded by the "Hestia bench" workflow, last posted 2026-12-23; `value` matches `coverage.ts`
  {
    id: "cook",
    name: "Chicago",
    state: "IL",
    size: { from: "cook" },
    area: "zip",
    source: "Cook County Assessor sales",
    value: { lowCushion: 0.15 },
    grade: { flips: 1117, medianError: 0.111, lowOver15: 0.094, on: "City of Chicago" }
  },
  {
    id: "philadelphia",
    name: "Philadelphia",
    state: "PA",
    size: { from: "parcels", market: "pa-philadelphia" },
    area: "zip",
    source: "Philadelphia Department of Records transfers",
    value: { lowCushion: 0.15 },
    grade: { flips: 1686, medianError: 0.128, lowOver15: 0.144, on: "the city" }
  },
  {
    id: "cuyahoga",
    name: "Cleveland and Cuyahoga County",
    state: "OH",
    size: { from: "layer", layer: "oh-cleveland" },
    area: "zip",
    source: "Cuyahoga County Fiscal Office sales",
    grade: { flips: 712, medianError: 0.116, lowOver15: 0.076, on: "Cuyahoga County" }
  },
  // graded 2026-12-28 the way it runs (`bench/fulton-sales.ts`): only sales up to the December before each resale, sizes from
  // the building file, in the ZIPs listed. With sales a year older still (12 to 24 months old): 17.3% and 3.4% on 59.
  {
    id: "ga-fulton",
    name: "Fulton County, GA",
    state: "GA",
    size: { from: "fulton" },
    area: "zip",
    find: { layer: "ga-fulton-digest", by: "place", where: "LUCode='101'" },
    only: "SINGLE FAMILY",
    source: "Fulton County Board of Assessors sales ratio reports",
    value: { lowCushion: 0.15 },
    salesThrough: "2025-12-31",
    goodUntil: "2027-07-04",
    grade: { flips: 127, medianError: 0.157, lowOver15: 0.055, on: "29 ZIPs, resales in 2024 and 2025" }
  },
  // graded together 2026-12-28, the way they run: matched by ZIP, nothing on or after the resale (`bench/every-market.ts`)
  {
    id: "cook-suburbs",
    name: "Chicago's suburbs (Cook County)",
    state: "IL",
    size: { from: "records" },
    area: "zip",
    source: "Cook County Assessor sales",
    value: { lowCushion: 0.15 },
    grade: { flips: 1118, medianError: 0.131, lowOver15: 0.087, on: "the 30 townships outside Chicago" }
  },
  {
    id: "ny-nyc",
    name: "New York City outside Manhattan",
    state: "NY",
    size: { from: "records" },
    area: "zip",
    noLeads: true,
    source: "NYC Department of Finance sales",
    value: { lowCushion: 0.15 },
    grade: { flips: 807, medianError: 0.118, lowOver15: 0.073, on: "one to three family houses in the Bronx, Brooklyn, Queens and Staten Island" }
  },
  {
    id: "co-denver",
    name: "Denver",
    state: "CO",
    size: { from: "records" },
    area: "zip",
    source: "City and County of Denver property transfers",
    value: { lowCushion: 0.15 },
    grade: { flips: 245, medianError: 0.126, lowOver15: 0.037, on: "houses and rowhouses in the city" }
  },
  {
    id: "oh-franklin",
    name: "Columbus and Franklin County",
    state: "OH",
    size: { from: "records" },
    area: "zip",
    source: "Franklin County Auditor valid sales",
    value: { lowCushion: 0.15 },
    salesThrough: "2025-12-31",
    goodUntil: "2027-07-04",
    grade: { flips: 852, medianError: 0.111, lowOver15: 0.095, on: "resales to July 2025, sales up to the December before (13.7% and 10.1% with sales a year older)" }
  },
  {
    id: "pa-allegheny",
    name: "Pittsburgh and Allegheny County",
    state: "PA",
    size: { from: "records" },
    area: "zip",
    noLeads: true,
    source: "Allegheny County property sales (WPRDC)",
    value: { lowCushion: 0.2 },
    grade: { flips: 234, medianError: 0.136, lowOver15: 0.137, on: "the county" }
  },
  {
    id: "wi-milwaukee",
    name: "Milwaukee",
    state: "WI",
    size: { from: "records" },
    area: "zip",
    source: "City of Milwaukee Assessor arm's-length sales",
    value: { lowCushion: 0.15 },
    grade: { flips: 200, medianError: 0.124, lowOver15: 0.07, on: "the city, two years of resales" }
  },
  {
    id: "dc-washington",
    name: "Washington, DC",
    state: "DC",
    size: { from: "records" },
    area: "zip",
    source: "DC Office of Tax and Revenue sales",
    value: { lowCushion: 0.15 },
    grade: { flips: 197, medianError: 0.114, lowOver15: 0.02, on: "the District" }
  }
];

// packages/engine/src/addressSearch.ts
var STATE_CODES = new Set("AL AK AZ AR CA CO CT DE DC FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY".split(" "));

// packages/engine/src/sources/detroit.ts
var DETROIT = {
  sales: "https://services2.arcgis.com/qvkbeam7Wirps6zC/ArcGIS/rest/services/assessor_property_sales_view/FeatureServer/0/query",
  parcels: "https://services2.arcgis.com/qvkbeam7Wirps6zC/ArcGIS/rest/services/parcel_file_current/FeatureServer/0/query",
  /** BSEED building permits, 2019 on. */
  permits: "https://services2.arcgis.com/qvkbeam7Wirps6zC/ArcGIS/rest/services/bseed_building_permits/FeatureServer/0/query"
};
var ARMS_LENGTH = /^(03|19)-/;
var BUSINESS = /\b(LLC|L L C|INC|CORP|CO|COMPANY|LTD|LP|TRUST|HOLDINGS|PROPERTIES|GROUP|INVESTMENTS?|CAPITAL|REALTY|VENTURES)\b/i;
var isBusiness = (name) => BUSINESS.test(name);
function classify(buyer, seller) {
  if (isBusiness(buyer)) return "as-is";
  if (isBusiness(seller)) return "renovated";
  return "unknown";
}
var isoDate = (v) => new Date(v).toISOString().slice(0, 10);
function toSales(rows, floorArea = {}) {
  const seen = /* @__PURE__ */ new Set();
  return rows.filter((r) => /RESIDENTIAL/i.test(r.property_class_description ?? "RESIDENTIAL")).filter((r) => !/CONDO/i.test(r.property_class_description ?? "")).filter((r) => !/\bUNIT\b|#/i.test(r.address ?? "")).filter((r) => {
    const key = `${r.address}|${r.amt_sale_price}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  }).map((r) => ({
    address: r.address,
    zip: String(r.zip_code),
    saleDate: isoDate(r.sale_date),
    price: Number(r.amt_sale_price) || 0,
    sqft: floorArea[r.parcel_id] ?? null,
    buyer: r.grantee ?? "",
    seller: r.grantor ?? "",
    armsLength: ARMS_LENGTH.test(r.term_of_sale ?? ""),
    condition: classify(r.grantee ?? "", r.grantor ?? ""),
    lat: typeof r.latitude === "number" ? r.latitude : null,
    lng: typeof r.longitude === "number" ? r.longitude : null,
    parcelId: r.parcel_id
  }));
}
async function getJson(url, fetchImpl, tries = 2) {
  let last;
  for (let i = 0; i < tries; i++) {
    try {
      const res = await fetchImpl(url, { signal: AbortSignal.timeout(15e3) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const body = await res.json();
      if (body && body.error) throw new Error("service error");
      return body;
    } catch (e) {
      last = e;
      if (i < tries - 1) await new Promise((r) => setTimeout(r, 800));
    }
  }
  throw new Error(`Detroit county service failed: ${last instanceof Error ? last.message : String(last)}`);
}
var SALES_MONTHS = 24;
function salesQuarters(sinceIso, today) {
  const out = [];
  const s = /* @__PURE__ */ new Date(`${sinceIso}T00:00:00Z`);
  let y = s.getUTCFullYear(), q = Math.floor(s.getUTCMonth() / 3);
  const iso = (yy, m) => `${yy + Math.floor(m / 12)}-${String(m % 12 + 1).padStart(2, "0")}-01`;
  const end = today.toISOString().slice(0, 10);
  while (iso(y, q * 3) <= end) {
    out.push({ from: out.length ? iso(y, q * 3) : sinceIso, to: iso(y, q * 3 + 3) });
    if (++q === 4) {
      q = 0;
      y++;
    }
  }
  return out;
}
function gradeSalesPageUrl(fromIso, toIso, offset = 0) {
  const p = new URLSearchParams({
    where: `sale_date>=DATE '${fromIso}' AND sale_date<DATE '${toIso}' AND amt_sale_price>=1000`,
    outFields: "parcel_id,address,sale_date,amt_sale_price,term_of_sale",
    returnGeometry: "false",
    orderByFields: "sale_date,parcel_id",
    resultRecordCount: "2000",
    resultOffset: String(offset),
    f: "json"
  });
  return `${DETROIT.sales}?${p}`;
}
async function fetchDetroitGradeSales(today = /* @__PURE__ */ new Date(), fetchImpl = fetch) {
  const since = new Date(today);
  since.setUTCMonth(since.getUTCMonth() - SALES_MONTHS);
  const quarters = salesQuarters(isoDate(since.getTime()), today);
  const rows = [];
  let next = 0;
  await Promise.all(Array.from({ length: 3 }, async () => {
    while (next < quarters.length) {
      const q = quarters[next++];
      for (let got = 0, page = 0; ; page++) {
        if (page >= 40) throw new Error("Detroit sales: too many pages in a quarter");
        const b = await getJson(gradeSalesPageUrl(q.from, q.to, got), fetchImpl);
        if (!b.features) throw new Error("Detroit sales service returned no rows");
        for (const f of b.features) rows.push(f.attributes);
        got += b.features.length;
        if (!b.exceededTransferLimit || b.features.length === 0) break;
      }
    }
  }));
  rows.sort((x, y) => isoDate(x.sale_date) < isoDate(y.sale_date) ? -1 : 1);
  return toSales(rows, {}).filter((s) => s.parcelId).map((s) => ({ p: s.parcelId, d: s.saleDate, pr: s.price, a: s.armsLength }));
}

// packages/engine/src/priceIndex.ts
var monthIndex = (iso, start) => {
  const [y, m] = iso.split("-").map(Number);
  const [y0, m0] = start.split("-").map(Number);
  return (y - y0) * 12 + (m - m0);
};
var houseKey = (s) => s.parcelId ?? `${s.address.toUpperCase().replace(/\s+/g, " ").trim()}|${s.zip}`;
function repeatSalesPairs(sales) {
  const byHouse = /* @__PURE__ */ new Map();
  for (const s of sales) {
    if (!s.armsLength || !(s.price > 0)) continue;
    const k = houseKey(s);
    const l = byHouse.get(k);
    if (l) l.push(s);
    else byHouse.set(k, [s]);
  }
  const pairs = [];
  for (const list of byHouse.values()) {
    if (list.length < 2) continue;
    list.sort((x, y) => x.saleDate.localeCompare(y.saleDate));
    for (let i = 1; i < list.length; i++) {
      const a = list[i - 1], b = list[i];
      const years = (Date.parse(b.saleDate) - Date.parse(a.saleDate)) / (365.25 * 864e5);
      if (years < 0.5) continue;
      const ratio = b.price / a.price;
      if ((b.rehabSpend ?? 0) > 0) continue;
      if (ratio > Math.pow(1.6, Math.max(1, years)) || ratio < 0.5) continue;
      pairs.push({ a, b });
    }
  }
  return pairs;
}
function solve(A, b) {
  const n = b.length;
  const L = A.map(() => new Array(n).fill(0));
  for (let i = 0; i < n; i++) {
    for (let j = 0; j <= i; j++) {
      let s = A[i][j];
      for (let k = 0; k < j; k++) s -= L[i][k] * L[j][k];
      L[i][j] = i === j ? Math.sqrt(Math.max(s, 1e-12)) : s / L[j][j];
    }
  }
  const y = new Array(n).fill(0);
  for (let i = 0; i < n; i++) {
    let s = b[i];
    for (let k = 0; k < i; k++) s -= L[i][k] * y[k];
    y[i] = s / L[i][i];
  }
  const x = new Array(n).fill(0);
  for (let i = n - 1; i >= 0; i--) {
    let s = y[i];
    for (let k = i + 1; k < n; k++) s -= L[k][i] * x[k];
    x[i] = s / L[i][i];
  }
  return x;
}
function fitPriceIndex(sales, opts = {}) {
  const usable = opts.before ? sales.filter((s) => s.saleDate < opts.before) : sales;
  const pairs = repeatSalesPairs(usable);
  if (pairs.length < (opts.minPairs ?? 30)) return null;
  const first = pairs.reduce((d, p) => p.a.saleDate < d ? p.a.saleDate : d, pairs[0].a.saleDate).slice(0, 7);
  const last = (opts.before ?? pairs.reduce((d, p) => p.b.saleDate > d ? p.b.saleDate : d, "")).slice(0, 7);
  const n = Math.max(1, monthIndex(last, first) + 1);
  const m = n - 1;
  if (m < 1) return { start: first, levels: [0], pairs: pairs.length };
  const A = Array.from({ length: m }, () => new Array(m).fill(0));
  const rhs = new Array(m).fill(0);
  for (const { a, b } of pairs) {
    const i = monthIndex(a.saleDate, first) - 1, j = monthIndex(b.saleDate, first) - 1;
    if (j > m - 1) continue;
    const y = Math.log(b.price / a.price);
    if (j >= 0) {
      A[j][j] += 1;
      rhs[j] += y;
    }
    if (i >= 0) {
      A[i][i] += 1;
      rhs[i] -= y;
    }
    if (i >= 0 && j >= 0) {
      A[i][j] -= 1;
      A[j][i] -= 1;
    }
  }
  const lam = opts.smooth ?? Math.min(1e3, Math.max(4, 4e4 / pairs.length));
  for (let k = 0; k < m; k++) {
    A[k][k] += lam * (k === m - 1 ? 1 : 2);
    if (k + 1 < m) {
      A[k][k + 1] -= lam;
      A[k + 1][k] -= lam;
    }
  }
  const x = solve(A, rhs);
  return { start: first, levels: [0, ...x], pairs: pairs.length };
}
function indexFactor(ix, fromIso, toIso) {
  if (!ix) return 1;
  const clamp = (k) => Math.max(0, Math.min(ix.levels.length - 1, k));
  const a = ix.levels[clamp(monthIndex(fromIso, ix.start))];
  const b = ix.levels[clamp(monthIndex(toIso, ix.start))];
  const f = Math.exp(b - a);
  return Math.min(1.5, Math.max(0.67, f));
}

// packages/engine/src/valuation.ts
var median = (xs) => {
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
var roundTo = (n, step = 1e3) => Math.round(n / step) * step;
var pricePerSqft = (s) => s.sqft && s.sqft > 0 && s.price > 0 ? s.price / s.sqft : null;
var BUSINESS2 = /\b(LLC|L L C|INC|CORP|CO|COMPANY|LTD|LP|TRUST|HOLDINGS|PROPERTIES|GROUP|INVESTMENTS?|CAPITAL|REALTY|VENTURES|ESTATES?)\b/i;
var isBusiness2 = (name) => BUSINESS2.test(name);
function classifySales(sales) {
  const ppsf = sales.filter((s) => s.armsLength).map(pricePerSqft).filter((v) => v !== null).sort((a, b) => a - b);
  if (ppsf.length === 0) return sales;
  const p90 = ppsf[Math.min(ppsf.length - 1, Math.ceil(0.9 * ppsf.length) - 1)];
  const tier = 0.7 * p90;
  return sales.map((s) => {
    const v = pricePerSqft(s);
    let condition;
    if (v !== null && v >= tier) condition = "renovated";
    else if (isBusiness2(s.buyer) || isBusiness2(s.seller)) condition = "as-is";
    else condition = v === null ? s.condition : "unknown";
    return condition === s.condition ? s : { ...s, condition };
  });
}
function miles(a, b) {
  if (a.lat == null || a.lng == null || b.lat == null || b.lng == null) return null;
  const toRad = (d) => d * Math.PI / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 3958.8 * 2 * Math.asin(Math.sqrt(h));
}
var VALUE_DEFAULTS = {
  monthsBack: 12,
  k: 8,
  maxMiles: 1,
  tierMiles: 1.5,
  sizeBand: 0.4,
  sizeElasticity: 0.4,
  lowPercentile: 0.25,
  highPercentile: 0.5,
  comps: "flips-first",
  flipRatio: 1.6,
  flipMinGain: 3e4,
  flipMinGainPerSqft: 20,
  lowCushion: 0.1,
  minComps: 3,
  maxSpread: 1.6,
  factsWeight: 1,
  permits: false,
  // off until permits match sales reliably (Detroit 3%, Chicago by location only); RE-Bench: neutral to slightly worse
  timeAdjust: true
};
function rehabTier(s) {
  if (s.rehabSpend == null || !s.sqft) return null;
  const per = s.rehabSpend / s.sqft;
  return per < 5 ? "none" : per < 20 ? "light" : per < 45 ? "medium" : "full";
}
var TIER_RANK = { none: 0, light: 1, medium: 2, full: 3 };
function factsDistance(a, b) {
  if (!a || !b) return 0;
  let d = 0;
  if (a.yearBuilt && b.yearBuilt) d += Math.min(1, Math.abs(a.yearBuilt - b.yearBuilt) / 40);
  if (a.lotSqft && b.lotSqft) d += 0.4 * Math.min(1.5, Math.abs(Math.log(a.lotSqft / b.lotSqft)));
  if (a.beds && b.beds) d += 0.15 * Math.min(3, Math.abs(a.beds - b.beds));
  if (a.baths && b.baths) d += 0.2 * Math.min(3, Math.abs(a.baths - b.baths));
  if (a.stories && b.stories && a.stories !== b.stories) d += 0.3;
  if (a.quality && b.quality) d += 0.3 * Math.abs(a.quality - b.quality);
  if (a.style && b.style && a.style !== b.style) d += 0.15;
  return d;
}
var DAY_MS = 864e5;
var houseKey2 = (s) => s.parcelId ?? `${s.address.toUpperCase().replace(/\s+/g, " ").trim()}|${s.zip}`;
function provenFlips(sales, ratio = 1.6, minGain = 3e4, minGainPerSqft = 20) {
  const byHouse = /* @__PURE__ */ new Map();
  for (const s of sales) {
    if (!(s.price > 0)) continue;
    const k = houseKey2(s);
    const l = byHouse.get(k);
    if (l) l.push(s);
    else byHouse.set(k, [s]);
  }
  const out = /* @__PURE__ */ new Set();
  for (const list of byHouse.values()) {
    if (list.length < 2) continue;
    for (const s of list) {
      if (!s.armsLength) continue;
      const t = Date.parse(s.saleDate);
      const gainNeeded = Math.max(minGain, minGainPerSqft * (s.sqft ?? 0));
      if (list.some((b) => {
        const days = (t - Date.parse(b.saleDate)) / DAY_MS;
        return b !== s && b.price * ratio <= s.price && s.price - b.price >= gainNeeded && days >= 60 && days <= 730;
      })) out.add(s);
    }
  }
  return out;
}
function weightedPercentile(pairs, p) {
  const s = [...pairs].sort((a, b) => a.v - b.v);
  const total = s.reduce((t, x) => t + x.w, 0);
  let run = 0;
  for (const x of s) {
    run += x.w;
    if (run >= p * total) return x.v;
  }
  return s[s.length - 1].v;
}
function valueFromSales(subject, sales, opts = {}) {
  const o = { ...VALUE_DEFAULTS, ...opts };
  const usableAll = sales.filter((s) => s.armsLength && pricePerSqft(s) !== null && (!o.before || s.saleDate < o.before));
  const newest = o.before ?? usableAll.reduce((d, s) => s.saleDate > d ? s.saleDate : d, "");
  const from = newest ? isoMonthsBefore(newest, o.monthsBack) : "";
  const hasXY = subject.lat != null && subject.lng != null;
  const withMiles = usableAll.filter((s) => !from || s.saleDate >= from).map((s) => ({ ...s, miles: miles(subject, s) }));
  const near = (s, r) => hasXY && s.miles != null ? s.miles <= r : s.zip === subject.zip;
  const tierPool = withMiles.filter((s) => near(s, o.tierMiles));
  const classified = classifySales(tierPool.length >= 10 ? tierPool : withMiles.filter((s) => s.zip === subject.zip));
  const flips = o.comps === "flips-first" ? provenFlips(sales.filter((s) => !o.before || s.saleDate < o.before), o.flipRatio, o.flipMinGain, o.flipMinGainPerSqft) : /* @__PURE__ */ new Set();
  const flipKeys = new Set([...flips].map((s) => `${houseKey2(s)}|${s.saleDate}|${s.price}`));
  const isFlip = (s) => flipKeys.has(`${houseKey2(s)}|${s.saleDate}|${s.price}`);
  const nearFlips = withMiles.filter((s) => isFlip(s) && near(s, o.maxMiles)).map((s) => ({ ...s, condition: "renovated" }));
  const permitted = (s) => o.permits && (rehabTier(s) === "medium" || rehabTier(s) === "full");
  const tierRenovated = classified.filter((s) => (s.condition === "renovated" || permitted(s)) && near(s, o.maxMiles) && !isFlip(s));
  const renovatedAll = nearFlips.length >= 3 ? [...nearFlips, ...tierRenovated.map((s) => ({ ...s, flipPenalty: true }))] : [...nearFlips, ...tierRenovated];
  const asIs = classified.filter((s) => s.condition === "as-is" && near(s, o.maxMiles));
  const renovated = renovatedAll.length ? renovatedAll : classifySales(withMiles.filter((s) => s.zip === subject.zip)).filter((s) => s.condition === "renovated");
  if (renovated.length === 0) {
    throw new Error(`No renovated county sales with a known size in ${subject.zip}`);
  }
  const ageMonths = (d) => newest ? (Date.parse(newest) - Date.parse(d)) / (30.44 * 864e5) : 0;
  const ix = !o.timeAdjust || !newest ? null : o.index !== void 0 ? o.index : fitPriceIndex(sales.filter((s) => !o.before || s.saleDate < o.before), { before: o.before });
  const plan = subject.rehab ?? null;
  const subjectFacts = { yearBuilt: subject.yearBuilt, beds: subject.beds, baths: subject.baths, ...subject.facts };
  const scored = renovated.map((s) => {
    const ratio = s.sqft / subject.sqft;
    const inBand = ratio >= 1 - o.sizeBand && ratio <= 1 + o.sizeBand;
    const dist = s.miles ?? (s.zip === subject.zip ? 0.75 : 2);
    const penalty = s.flipPenalty ? 0.75 : 0;
    const t = o.permits && plan ? rehabTier(s) : null;
    const tierGap = t ? Math.abs(TIER_RANK[t] - TIER_RANK[plan]) * 0.4 : 0;
    const score = dist + 0.05 * ageMonths(s.saleDate) + 0.5 * Math.abs(Math.log(ratio)) + (inBand ? 0 : 1) + penalty + o.factsWeight * factsDistance(subjectFacts, s.facts) + tierGap;
    const timeF = newest ? indexFactor(ix, s.saleDate.slice(0, 7), newest.slice(0, 7)) : 1;
    return { s, score, adj: pricePerSqft(s) * Math.pow(ratio, o.sizeElasticity) * timeF };
  });
  scored.sort((a, b) => a.score - b.score);
  const picked = scored.slice(0, Math.max(1, o.k));
  const pairs = picked.map((p) => ({ v: p.adj, w: 1 / (p.score + 0.25) }));
  const high = weightedPercentile(pairs, o.highPercentile) * subject.sqft;
  const low = Math.min(high * (1 - o.lowCushion), weightedPercentile(pairs, o.lowPercentile) * subject.sqft);
  const spread = weightedPercentile(pairs, 0.75) / weightedPercentile(pairs, 0.25);
  const closeComps = picked.filter((p) => p.s.miles == null || p.s.miles <= o.maxMiles).length;
  const nearAsIs = asIs.map((s) => ({ s, d: s.miles ?? 0.75 })).sort((a, b) => a.d - b.d).slice(0, 10).map((x) => x.s);
  return {
    lowArv: roundTo(low),
    highArv: roundTo(high),
    asIsMedian: nearAsIs.length ? roundTo(median(nearAsIs.map((s) => s.price))) : null,
    renovatedComps: picked.map((p) => {
      const { flipPenalty: _f, ...c } = p.s;
      return c;
    }),
    asIsComps: nearAsIs,
    confidence: closeComps >= o.minComps && spread <= o.maxSpread ? "county-verified" : "thin",
    spread: Math.round(spread * 100) / 100,
    flipShare: picked.length ? Math.round(picked.filter((p) => isFlip(p.s)).length / picked.length * 100) / 100 : 0,
    trend12: ix && newest ? Math.round(indexFactor(ix, isoMonthsBefore(newest, 12).slice(0, 7), newest.slice(0, 7)) * 1e3) / 1e3 : void 0
  };
}
function isoMonthsBefore(iso, months) {
  const d = /* @__PURE__ */ new Date(`${iso.slice(0, 10)}T00:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() - months);
  return d.toISOString().slice(0, 10);
}

// packages/engine/src/markets.ts
function boxAround(lat, lng, miles2) {
  const dLat = miles2 / 69;
  const dLng = miles2 / (69 * Math.cos(lat * Math.PI / 180));
  return { minLat: lat - dLat, maxLat: lat + dLat, minLng: lng - dLng, maxLng: lng + dLng };
}

// packages/engine/src/predictions.ts
var toSale = (w, area) => ({
  // the area stands in for the ZIP on both sides (New Jersey's file has towns, not ZIPs)
  address: w.p,
  zip: area,
  saleDate: w.d,
  price: Number(w.pr),
  sqft: w.s == null ? null : Number(w.s),
  buyer: w.b ? "BUSINESS LLC" : "PERSON",
  seller: w.v ? "BUSINESS LLC" : "PERSON",
  armsLength: w.a,
  condition: "unknown",
  lat: w.lat,
  lng: w.lng,
  parcelId: w.p,
  facts: w.f ?? void 0
});
var kind = (f) => f?.style ?? "";
function predictHomes(w) {
  const opts = AUTO_MARKETS.find((m) => m.id === w.market)?.value ?? { lowCushion: 0.15 };
  const sales = w.sales.map((s) => toSale(s, w.area));
  const pools = /* @__PURE__ */ new Map();
  const poolFor = (k) => {
    if (!pools.has(k)) {
      const list = w.same_kind ? sales.filter((s) => kind(s.facts) === k) : sales;
      pools.set(k, { sales: list, index: fitPriceIndex(list, {}) });
    }
    return pools.get(k);
  };
  const out = [];
  for (const h of w.houses) {
    const sqft = Number(h.s);
    if (!(sqft > 0)) continue;
    const pool = poolFor(w.same_kind ? kind(h.f) : "");
    const box = h.lat != null && h.lng != null ? boxAround(h.lat, h.lng, 1.6) : null;
    const near = pool.sales.filter((s) => s.parcelId !== h.p && (!box || s.lat == null || s.lng == null || s.lat >= box.minLat && s.lat <= box.maxLat && s.lng >= box.minLng && s.lng <= box.maxLng));
    let v;
    try {
      v = valueFromSales({ address: h.p, zip: w.area, sqft, yearBuilt: h.f?.yearBuilt ?? void 0, lat: h.lat, lng: h.lng, facts: h.f ?? void 0 }, near, { ...opts, index: pool.index });
    } catch (e) {
      if (/No renovated county sales/.test(String(e))) continue;
      throw e;
    }
    if (v.confidence !== "county-verified" || !(v.highArv > 0)) continue;
    const newestSale = near.reduce((d, s) => s.armsLength && s.saleDate > d ? s.saleDate : d, "");
    out.push({ parcel_id: h.p, bought: h.d, low: v.lowArv, mid: v.highArv, basis: { paid: Math.round(Number(h.pr)), comps: v.renovatedComps.length, spread: v.spread, flipShare: v.flipShare, newestSale } });
  }
  return out;
}

// supabase/functions/_shared/db.ts
var env = (k) => (typeof Deno !== "undefined" ? Deno.env.get(k) : void 0) ?? "";
var base = () => `${env("SUPABASE_URL")}/rest/v1`;
var headers = (extra = {}) => {
  const key = env("SUPABASE_SERVICE_ROLE_KEY");
  return { apikey: key, Authorization: `Bearer ${key}`, "Content-Type": "application/json", ...extra };
};
async function select(path) {
  const r = await fetch(`${base()}/${path}`, { headers: headers(), signal: AbortSignal.timeout(8e3) });
  if (!r.ok) throw new Error(`db select ${path.split("?")[0]}: ${r.status} ${await r.text()}`);
  return await r.json();
}
async function insert(table, rows, opts = {}) {
  const prefer = [opts.returning === false ? "return=minimal" : "return=representation"];
  if (opts.upsert) prefer.push("resolution=merge-duplicates");
  const q = opts.upsert ? `?on_conflict=${opts.upsert}` : "";
  const r = await fetch(`${base()}/${table}${q}`, { method: "POST", headers: headers({ Prefer: prefer.join(",") }), body: JSON.stringify(rows), signal: AbortSignal.timeout(8e3) });
  if (!r.ok) throw new Error(`db insert ${table}: ${r.status} ${await r.text()}`);
  return opts.returning === false ? [] : await r.json();
}
async function rpc(fn, args) {
  const r = await fetch(`${base()}/rpc/${fn}`, { method: "POST", headers: headers(), body: JSON.stringify(args), signal: AbortSignal.timeout(8e3) });
  if (!r.ok) throw new Error(`db rpc ${fn}: ${r.status} ${await r.text()}`);
  const text = await r.text();
  return text ? JSON.parse(text) : null;
}

// supabase/functions/_shared/cron.ts
var token = null;
async function fromCron(req) {
  if ((req.headers.get("Authorization") ?? "") === `Bearer ${env("SUPABASE_SERVICE_ROLE_KEY")}`) return true;
  const got = req.headers.get("x-cron-key") ?? "";
  if (!got) return false;
  if (!token) token = (await select("app_config?key=eq.cron_token&select=value"))[0]?.value ?? null;
  if (!token || got.length !== token.length) return false;
  let diff = 0;
  for (let i = 0; i < got.length; i++) diff |= got.charCodeAt(i) ^ token.charCodeAt(i);
  return diff === 0;
}

// supabase/functions/_shared/workBudget.ts
var used = 0;
var WORK_LIMIT_MS = 700;
function timed(fn) {
  const t = performance.now();
  try {
    return fn();
  } finally {
    used += performance.now() - t;
  }
}
var workSpent = () => used >= WORK_LIMIT_MS;

// supabase/functions/predict/handler.ts
var json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
async function handle(req) {
  if (!await fromCron(req)) return json({ error: "not allowed" }, 403);
  const body = await req.json().catch(() => ({}));
  if (body.action === "grade_detroit") {
    try {
      const sales = await fetchDetroitGradeSales();
      return json({ ok: true, sales: sales.length, graded: await rpc("grade_predictions", { p_market: "detroit", p_sales: sales }) });
    } catch (e) {
      console.error("grade_detroit", e);
      await insert("prediction_grade_runs", { market: "detroit", error: String(e).slice(0, 200) }, { returning: false }).catch(() => null);
      return json({ error: "internal error" }, 500);
    }
  }
  if (workSpent()) return json({ ok: true, idle: true, resting: true });
  try {
    const work = await rpc("prediction_work", { p_houses: 100 });
    if (!work) return json({ ok: true, idle: true });
    const rows = timed(() => predictHomes(work));
    const saved = rows.length ? await rpc("save_home_predictions", { p_market: work.market, p_rows: rows }) : 0;
    return json({ ok: true, market: work.market, area: work.area, houses: work.houses.length, saved });
  } catch (e) {
    console.error("predict", e);
    return json({ error: "internal error" }, 500);
  }
}

// supabase/functions/predict/entry.ts
globalThis.Deno.serve(handle);
