// packages/engine/src/valuation.ts
var BUSINESS = /\b(LLC|L L C|INC|CORP|CO|COMPANY|LTD|LP|TRUST|HOLDINGS|PROPERTIES|GROUP|INVESTMENTS?|CAPITAL|REALTY|VENTURES|ESTATES?)\b/i;
var isBusiness = (name) => BUSINESS.test(name);

// packages/engine/src/buyers.ts
var normalizeBuyer = (name) => name.toUpperCase().replace(/[.,]/g, "").replace(/\bL L C\b/g, "LLC").replace(/\s+/g, " ").trim();

// packages/engine/src/sources/cook.ts
var HOST = "https://datacatalog.cookcountyil.gov/resource";
var COOK = {
  values: `${HOST}/uzyt-m557.json`,
  addresses: `${HOST}/3723-97qp.json`,
  universe: `${HOST}/nj4t-kc8j.json`,
  sales: `${HOST}/wvhk-k5uv.json`
};
function cookLevel(cls) {
  const c = (cls ?? "").trim().toUpperCase();
  if (!c || c === "EX" || c.startsWith("4")) return null;
  if (c.startsWith("5")) return 0.25;
  return 0.1;
}
function cookClassDescription(cls) {
  const c = (cls ?? "").trim();
  if (c.startsWith("1")) return c === "100" ? "VACANT LAND" : "VACANT-MINOR IMPROVEMENT";
  if (c === "299" || c === "399") return "CONDOMINIUM";
  if (c.startsWith("2")) return "RESIDENTIAL-IMPROVED";
  if (c.startsWith("3")) return "MULTIFAMILY";
  if (/^5(5|8|9)/.test(c)) return "INDUSTRIAL-IMPROVED";
  if (c.startsWith("5")) return "COMMERCIAL-IMPROVED";
  if (/^[678]/.test(c)) return "INCENTIVE COMMERCIAL/INDUSTRIAL";
  return `CLASS ${c}`;
}
var enc = (s) => encodeURIComponent(s);
var pinList = (pins) => pins.map((p) => `'${p.replace(/\D/g, "")}'`).join(",");
function cookHighValueUrl(minValue, year, offset = 0, limit = 5e3) {
  const res = Math.floor(minValue * 0.1), com = Math.floor(minValue * 0.25);
  const where = `year='${year}' AND ((class like '5%' AND mailed_tot>=${com}) OR (class not like '5%' AND class not like '4%' AND class!='EX' AND mailed_tot>=${res}))`;
  return `${COOK.values}?$select=pin,year,class,mailed_tot,mailed_land,mailed_bldg&$where=${enc(where)}&$order=pin&$limit=${limit}&$offset=${offset}`;
}
var cookAddressesUrl = (pins, year) => `${COOK.addresses}?$where=${enc(`year='${year}' AND pin in(${pinList(pins)})`)}&$limit=${pins.length * 2}`;
var cookUniverseUrl = (pins, year) => `${COOK.universe}?$select=pin,class,lon,lat,zip_code,township_name&$where=${enc(`year='${year}' AND pin in(${pinList(pins)})`)}&$limit=${pins.length * 2}`;
function cookSalesUrl(sinceIso, minPrice = 1e6, offset = 0, limit = 5e3) {
  const where = `sale_price>=${minPrice} AND sale_date>='${sinceIso}'`;
  return `${COOK.sales}?$select=pin,sale_date,sale_price,doc_no,deed_type,class,buyer_name,seller_name,is_multisale,num_parcels_sale,sale_filter_deed_type&$where=${enc(where)}&$order=doc_no&$limit=${limit}&$offset=${offset}`;
}
var n = (v) => v == null || v === "" ? 0 : Number(v) || 0;
var clean = (s) => (s ?? "").replace(/\s+/g, " ").trim();
var usd = (v) => `$${Math.round(v).toLocaleString("en-US")}`;
function cookParcel(v, a, u) {
  const level = cookLevel(v.class);
  const assessed = n(v.mailed_tot);
  if (!level || assessed <= 0) return null;
  const market = assessed / level;
  const mailing = [a?.mail_address_full, a?.mail_address_city_name, a?.mail_address_state, a?.mail_address_zipcode_1].map(clean).filter(Boolean).join(", ");
  const lat = u?.lat ? Number(u.lat) : null, lng = u?.lon ? Number(u.lon) : null;
  const careOf = clean(a?.mail_address_name);
  const owner = clean(a?.owner_address_name) || careOf;
  return {
    parcelId: v.pin,
    address: clean(a?.prop_address_full),
    zip: clean(a?.prop_address_zipcode_1) || clean(u?.zip_code),
    owner,
    careOf: careOf && careOf !== owner ? careOf : null,
    mailing: mailing || null,
    ownerState: clean(a?.mail_address_state).toUpperCase() || null,
    propertyClass: cookClassDescription(v.class),
    use: `Cook class ${v.class}`,
    zoning: null,
    improved: !String(v.class).startsWith("1"),
    acres: 0,
    assessed,
    landValue: n(v.mailed_land) / level,
    taxable: true,
    lastSaleDate: null,
    lastSalePrice: null,
    floodZone: null,
    historicDistrict: null,
    nez: null,
    relatedParcelId: null,
    lat: Number.isFinite(lat) ? lat : null,
    lng: Number.isFinite(lng) ? lng : null,
    marketValue: market,
    marketValueSource: `Cook County assessed ${usd(assessed)} \xF7 ${level * 100}% level (class ${v.class}), ${v.year}`,
    market: "cook",
    marketState: "IL"
  };
}
var truthy = (v) => v === true || v === "true";
function cookDeals(rows, coords = /* @__PURE__ */ new Map(), minPrice = 1e6) {
  const deals = /* @__PURE__ */ new Map();
  for (const r of rows) {
    const price = n(r.sale_price);
    if (price < minPrice || truthy(r.sale_filter_deed_type)) continue;
    const buyer = normalizeBuyer(clean(r.buyer_name));
    if (!buyer) continue;
    const date = r.sale_date.slice(0, 10);
    const key = r.doc_no ? `doc:${r.doc_no}` : `${buyer}|${date}|${price}`;
    const c = coords.get(r.pin);
    const d = deals.get(key) ?? {
      date,
      price,
      buyer,
      seller: normalizeBuyer(clean(r.seller_name)),
      parcels: [],
      addresses: [],
      propertyClass: cookClassDescription(r.class),
      multiParcel: truthy(r.is_multisale) || n(r.num_parcels_sale) > 1,
      lat: c?.lat ?? null,
      lng: c?.lng ?? null
    };
    if (!d.parcels.includes(r.pin)) d.parcels.push(r.pin);
    if (d.lat == null && c) {
      d.lat = c.lat;
      d.lng = c.lng;
    }
    deals.set(key, d);
  }
  return [...deals.values()].sort((a, b) => b.date.localeCompare(a.date));
}
async function getJson(url, fetchImpl) {
  let last;
  for (let i = 0; i < 3; i++) {
    try {
      const r = await fetchImpl(url, { signal: AbortSignal.timeout(3e4) });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return await r.json();
    } catch (e) {
      last = e;
      await new Promise((res) => setTimeout(res, 1e3 * (i + 1)));
    }
  }
  throw new Error(`Cook County open data failed: ${last instanceof Error ? last.message : String(last)}`);
}
async function cookLookups(pins, year, fetchImpl = fetch) {
  const addr = /* @__PURE__ */ new Map(), uni = /* @__PURE__ */ new Map();
  const chunks3 = [];
  for (let i = 0; i < pins.length; i += 200) chunks3.push(pins.slice(i, i + 200));
  for (let i = 0; i < chunks3.length; i += 4) {
    await Promise.all(chunks3.slice(i, i + 4).map(async (chunk) => {
      const [a, u] = await Promise.all([
        getJson(cookAddressesUrl(chunk, year), fetchImpl).catch(() => []),
        getJson(cookUniverseUrl(chunk, year), fetchImpl).catch(() => [])
      ]);
      for (const r of a) addr.set(r.pin, r);
      for (const r of u) uni.set(r.pin, r);
    }));
  }
  const coords = /* @__PURE__ */ new Map();
  for (const [pin, u] of uni) if (u.lat && u.lon) coords.set(pin, { lat: Number(u.lat), lng: Number(u.lon) });
  return { addr, uni, coords };
}
async function fetchCookParcelsPage(minValue, year, offset, limit = 2e3, fetchImpl = fetch) {
  const values = await getJson(cookHighValueUrl(minValue, year, offset, limit), fetchImpl);
  const { addr, uni } = await cookLookups(values.map((v) => v.pin), year, fetchImpl);
  const parcels = values.map((v) => cookParcel(v, addr.get(v.pin), uni.get(v.pin))).filter((p) => p !== null);
  return { parcels, rows: values.length, done: values.length < limit };
}
async function fetchCookDealsPage(sinceIso, year, offset, limit = 4e3, fetchImpl = fetch) {
  const sales = await getJson(cookSalesUrl(sinceIso, 1e6, offset, limit), fetchImpl);
  const { addr, coords } = await cookLookups([...new Set(sales.map((s) => s.pin))], year, fetchImpl);
  const deals = cookDeals(sales, coords).map((d) => ({ ...d, addresses: d.parcels.map((p) => addr.get(p)?.prop_address_full ?? "").filter(Boolean), zip: addr.get(d.parcels[0])?.prop_address_zipcode_1 }));
  return { deals, rows: sales.length, done: sales.length < limit };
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

// supabase/functions/_shared/cron.ts
var token = null;
async function fromCron(req) {
  if ((req.headers.get("Authorization") ?? "") === `Bearer ${env("SUPABASE_SERVICE_ROLE_KEY")}`) return true;
  const got3 = req.headers.get("x-cron-key") ?? "";
  if (!got3) return false;
  if (!token) token = (await select("app_config?key=eq.cron_token&select=value"))[0]?.value ?? null;
  if (!token || got3.length !== token.length) return false;
  let diff = 0;
  for (let i = 0; i < got3.length; i++) diff |= got3.charCodeAt(i) ^ token.charCodeAt(i);
  return diff === 0;
}

// packages/engine/src/sources/cookHomes.ts
var COOK_HOMES = {
  sales: "https://datacatalog.cookcountyil.gov/resource/wvhk-k5uv.json",
  chars: "https://datacatalog.cookcountyil.gov/resource/x54s-btds.json",
  universe: "https://datacatalog.cookcountyil.gov/resource/pabr-t5kh.json",
  /** Parcel addresses (situs), by PIN and year. */
  addresses: "https://datacatalog.cookcountyil.gov/resource/3723-97qp.json",
  chicagoPermits: "https://data.cityofchicago.org/resource/ydr8-5enu.json"
};
var CHICAGO_TOWNSHIPS = ["70", "71", "72", "73", "74", "75", "76", "77"];
var HOUSE_CLASS = /^2(0[2-9]|10|34|78|95)$/;
var pin14 = (pin) => String(pin ?? "").replace(/\D/g, "").padStart(14, "0");
var truthy2 = (v) => v === true || v === "true" || v === "1" || v === 1;
var num = (v) => {
  const n2 = Number(v);
  return Number.isFinite(n2) && n2 > 0 ? n2 : null;
};
function quality(q) {
  const n2 = Number(q);
  if (n2 === 1) return 3;
  if (n2 === 2) return 2;
  if (n2 === 3) return 1;
  return null;
}
function cookFacts(c) {
  const full = num(c.char_fbath) ?? 0, half = num(c.char_hbath) ?? 0;
  const t = String(c.char_type_resd ?? "");
  return {
    yearBuilt: num(c.char_yrblt),
    lotSqft: num(c.char_land_sf),
    beds: num(c.char_beds),
    baths: full || half ? full + 0.5 * half : null,
    stories: /^1/.test(t) ? 1 : /^2/.test(t) ? 2 : /^3/.test(t) ? 3 : null,
    quality: quality(c.char_cnst_qlty),
    style: t || null
  };
}
function cookToSales(rows, chars, places) {
  const seen = /* @__PURE__ */ new Set();
  const out = [];
  for (const r of rows) {
    if (!HOUSE_CLASS.test(String(r.class))) continue;
    const pin = pin14(r.pin);
    const date = String(r.sale_date).slice(0, 10);
    const key = `${pin}|${date}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const c = chars.get(pin);
    const at = places.get(pin);
    const arms = !truthy2(r.is_multisale) && !truthy2(r.sale_filter_same_sale_within_365) && !truthy2(r.sale_filter_less_than_10k) && !truthy2(r.sale_filter_deed_type);
    out.push({
      address: pin,
      // houses are matched by PIN in Cook; no street address in the sales file
      zip: String(at?.zip_code ?? "").slice(0, 5),
      saleDate: date,
      price: Number(r.sale_price) || 0,
      sqft: c ? num(c.char_bldg_sf) : null,
      buyer: r.buyer_name ?? "",
      seller: r.seller_name ?? "",
      armsLength: arms,
      condition: "unknown",
      lat: num(at?.lat),
      lng: at?.lon != null ? Number(at.lon) || null : null,
      parcelId: pin,
      facts: c ? cookFacts(c) : void 0
    });
  }
  return out;
}

// packages/engine/src/sources/atlasHomes.ts
var ATLAS_SOURCES = {
  phillyCarto: "https://phl.carto.com/api/v2/sql",
  cuyahogaSales: "https://services7.arcgis.com/GXM8JipKyc0m6HBi/arcgis/rest/services/CuyahogaSalesData/FeatureServer/0/query",
  franklinSales: "https://gis.franklincountyohio.gov/hosting/rest/services/RealEstate/Sales_Information/MapServer/0/query",
  wprdcSql: "https://data.wprdc.org/api/3/action/datastore_search_sql",
  alleghenySales: "5bbe6c55-bce6-4edb-9d04-68edeb6bf7b1",
  alleghenyAssessments: "9a1c60bd-f9f7-4aba-aeb7-af8c3aaa44e5"
};
var num2 = (v) => {
  const n2 = Number(v);
  return Number.isFinite(n2) && n2 > 0 ? n2 : null;
};
var iso = (v) => {
  if (v == null || v === "") return null;
  const t = typeof v === "number" ? v : Date.parse(String(v));
  return Number.isFinite(t) ? new Date(t).toISOString().slice(0, 10) : null;
};
var zip5 = (z) => String(z ?? "").replace(/\D/g, "").slice(0, 5);
function phillySalesSql(sinceIso, limit, offset, toIso) {
  return `SELECT r.document_id, r.opa_account_num, r.street_address, r.document_date, r.recording_date, r.total_consideration, r.adjusted_total_consideration,
    r.fair_market_value, r.property_count, r.grantors, r.grantees, r.zip_code, o.zip_code AS opa_zip,
    o.total_livable_area, o.year_built, o.number_of_bedrooms, o.number_of_bathrooms, o.number_stories, o.total_area,
    o.category_code, o.interior_condition, o.building_code_description, ST_Y(o.the_geom) AS lat, ST_X(o.the_geom) AS lng
  FROM rtt_summary r JOIN opa_properties_public o ON o.parcel_number = r.opa_account_num
  WHERE r.document_type = 'DEED' AND r.recording_date >= '${sinceIso}'${toIso ? ` AND r.recording_date < '${toIso}'` : ""} AND o.category_code = '1'
  ORDER BY r.cartodb_id LIMIT ${limit} OFFSET ${offset}`;
}
function phillySaleDate(documentDate, recordingDate) {
  const doc = iso(documentDate), rec = iso(recordingDate);
  if (!rec) return doc && doc >= "1990-01-01" ? doc : null;
  if (!doc) return rec;
  const gap = (Date.parse(rec) - Date.parse(doc)) / 864e5;
  return gap >= -1 && gap <= 365 ? doc : rec;
}
function phillyToSales(rows) {
  const seen = /* @__PURE__ */ new Set();
  const out = [];
  for (const r of rows) {
    if (seen.has(r.document_id)) continue;
    seen.add(r.document_id);
    const price = num2(r.adjusted_total_consideration) ?? num2(r.total_consideration);
    const date = phillySaleDate(r.document_date, r.recording_date);
    if (!price || !date) continue;
    const fmv = num2(r.fair_market_value);
    const arms = Number(r.property_count ?? 1) <= 1 && price >= 1e4 && (!fmv || price >= 0.5 * fmv);
    out.push({
      address: String(r.street_address || r.opa_account_num),
      zip: zip5(r.zip_code) || zip5(r.opa_zip),
      saleDate: date,
      price,
      sqft: num2(r.total_livable_area),
      buyer: r.grantees ?? "",
      seller: r.grantors ?? "",
      armsLength: arms,
      condition: "unknown",
      lat: num2(r.lat),
      lng: r.lng != null ? Number(r.lng) || null : null,
      parcelId: String(r.opa_account_num),
      facts: {
        yearBuilt: num2(r.year_built),
        lotSqft: num2(r.total_area),
        beds: num2(r.number_of_bedrooms),
        baths: num2(r.number_of_bathrooms),
        stories: num2(r.number_stories),
        style: r.building_code_description?.trim() || null
      }
    });
  }
  return out;
}
function cuyahogaPageUrl(fromIso, toIso, offset) {
  const p = new URLSearchParams({
    where: `SALE_DATE >= DATE '${fromIso}' AND SALE_DATE < DATE '${toIso}'`,
    outFields: "PARCEL_ID,SALE_AMOUNT,SALE_DATE,DEED_TYPE,PAR_LOT_SZE,TOTAL_RES_LIV_AREA,MAX_RES_HEIGHTS,MIN_AGE,RES_CONDITION,RES_BEDROOMS,RES_BATHS,RES_STYLES,PCL_ADDR_FULL,PAR_CITY,TAX_LUC,TAX_LUC_DESCRIPTION",
    returnGeometry: "true",
    outSR: "4326",
    geometryPrecision: "5",
    maxAllowableOffset: "0.0002",
    orderByFields: "SALE_DATE",
    resultRecordCount: "2000",
    resultOffset: String(offset),
    f: "json"
  });
  return `${ATLAS_SOURCES.cuyahogaSales}?${p}`;
}
var NON_MARKET_DEED = /^(QC|QUIT|SH|SHER|AF|AFF|LC|EX|TR|TRUST|CT|COURT|EA|ES|PROB|DC)/i;
function featurePoint(f) {
  if (f.centroid) return { lat: f.centroid.y, lng: f.centroid.x };
  const g = f.geometry;
  if (g?.x != null && g?.y != null) return { lat: g.y, lng: g.x };
  const ring = g?.rings?.[0];
  if (!ring?.length) return { lat: null, lng: null };
  const pts = ring.length > 1 ? ring.slice(0, -1) : ring;
  return { lat: pts.reduce((t, p) => t + p[1], 0) / pts.length, lng: pts.reduce((t, p) => t + p[0], 0) / pts.length };
}
function cuyahogaStreet(a) {
  const full = String(a.PCL_ADDR_FULL ?? "").trim();
  if (!full) return String(a.PARCEL_ID ?? "");
  const city = String(a.PAR_CITY ?? "").trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const noState = full.replace(/,?\s*OH\s+\d{5}(-\d{4})?\s*$/i, "");
  return (city ? noState.replace(new RegExp(`\\s+${city}\\s*$`, "i"), "") : noState).trim();
}
var oneFamily = (a) => [510, 5100].includes(Number(a.TAX_LUC)) || /ONE.?FAMILY|SINGLE.?FAMILY|1.?FAMILY/i.test(String(a.TAX_LUC_DESCRIPTION ?? ""));
function cuyahogaToSales(features) {
  features = features.filter((f) => oneFamily(f.attributes));
  const bundle = /* @__PURE__ */ new Map();
  for (const f of features) {
    const k = `${iso(f.attributes.SALE_DATE)}|${f.attributes.SALE_AMOUNT}`;
    bundle.set(k, (bundle.get(k) ?? 0) + 1);
  }
  const out = [];
  for (const f of features) {
    const a = f.attributes;
    const date = iso(a.SALE_DATE), price = num2(a.SALE_AMOUNT);
    if (!date || !price) continue;
    const arms = price >= 1e4 && !NON_MARKET_DEED.test(String(a.DEED_TYPE ?? "")) && (bundle.get(`${date}|${a.SALE_AMOUNT}`) ?? 1) === 1;
    const age = num2(a.MIN_AGE);
    const at = featurePoint(f);
    out.push({
      // no ZIP field: the ZIP in the address when there is one, else the city (the area comps fall back to)
      address: cuyahogaStreet(a),
      zip: String(a.PCL_ADDR_FULL ?? "").match(/\b(4[34]\d{3})\b/)?.[1] ?? String(a.PAR_CITY ?? "").trim().toUpperCase(),
      saleDate: date,
      price,
      sqft: num2(a.TOTAL_RES_LIV_AREA),
      buyer: "",
      seller: "",
      armsLength: arms,
      condition: "unknown",
      lat: at.lat,
      lng: at.lng,
      parcelId: String(a.PARCEL_ID),
      facts: {
        yearBuilt: age ? Number(date.slice(0, 4)) - age : null,
        lotSqft: num2(a.PAR_LOT_SZE),
        beds: num2(a.RES_BEDROOMS),
        baths: num2(a.RES_BATHS),
        stories: num2(a.MAX_RES_HEIGHTS),
        style: a.RES_STYLES?.trim() || null
      }
    });
  }
  return out;
}

// packages/engine/src/addressSearch.ts
var SUFFIX = {
  STREET: "ST",
  STR: "ST",
  ST: "ST",
  AVENUE: "AVE",
  AVE: "AVE",
  AV: "AVE",
  ROAD: "RD",
  RD: "RD",
  BOULEVARD: "BLVD",
  BLVD: "BLVD",
  DRIVE: "DR",
  DR: "DR",
  COURT: "CT",
  CT: "CT",
  PLACE: "PL",
  PL: "PL",
  LANE: "LN",
  LN: "LN",
  PARKWAY: "PKWY",
  PKWY: "PKWY",
  TERRACE: "TER",
  TER: "TER",
  CIRCLE: "CIR",
  CIR: "CIR",
  TRAIL: "TRL",
  TRL: "TRL",
  HIGHWAY: "HWY",
  HWY: "HWY",
  BL: "BLVD",
  WY: "WAY",
  TRACE: "TRCE",
  TRCE: "TRCE",
  WAY: "WAY",
  LOOP: "LOOP",
  PIKE: "PIKE",
  SQUARE: "SQ",
  SQ: "SQ"
};
var DIRECTION = {
  NORTH: "N",
  SOUTH: "S",
  EAST: "E",
  WEST: "W",
  N: "N",
  S: "S",
  E: "E",
  W: "W",
  NORTHEAST: "NE",
  NORTHWEST: "NW",
  SOUTHEAST: "SE",
  SOUTHWEST: "SW",
  NE: "NE",
  NW: "NW",
  SE: "SE",
  SW: "SW"
};
var WORD = {
  SAINT: "ST",
  MOUNT: "MT",
  FORT: "FT",
  FIRST: "1",
  SECOND: "2",
  THIRD: "3",
  FOURTH: "4",
  FIFTH: "5",
  SIXTH: "6",
  SEVENTH: "7",
  EIGHTH: "8",
  NINTH: "9",
  TENTH: "10"
};
var STATE = /* @__PURE__ */ new Set(["MI", "IL", "PA", "OH", "MICHIGAN", "ILLINOIS", "PENNSYLVANIA", "OHIO"]);
var STATE_CODES = new Set("AL AK AZ AR CA CO CT DE DC FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY".split(" "));
var STATE_NAMES = {
  ALABAMA: "AL",
  ALASKA: "AK",
  ARIZONA: "AZ",
  ARKANSAS: "AR",
  CALIFORNIA: "CA",
  COLORADO: "CO",
  CONNECTICUT: "CT",
  DELAWARE: "DE",
  FLORIDA: "FL",
  GEORGIA: "GA",
  HAWAII: "HI",
  IDAHO: "ID",
  ILLINOIS: "IL",
  INDIANA: "IN",
  IOWA: "IA",
  KANSAS: "KS",
  KENTUCKY: "KY",
  LOUISIANA: "LA",
  MAINE: "ME",
  MARYLAND: "MD",
  MASSACHUSETTS: "MA",
  MICHIGAN: "MI",
  MINNESOTA: "MN",
  MISSISSIPPI: "MS",
  MISSOURI: "MO",
  MONTANA: "MT",
  NEBRASKA: "NE",
  NEVADA: "NV",
  OHIO: "OH",
  OKLAHOMA: "OK",
  OREGON: "OR",
  PENNSYLVANIA: "PA",
  TENNESSEE: "TN",
  TEXAS: "TX",
  UTAH: "UT",
  VERMONT: "VT",
  VIRGINIA: "VA",
  WASHINGTON: "WA",
  WISCONSIN: "WI",
  WYOMING: "WY",
  "NEW HAMPSHIRE": "NH",
  "NEW JERSEY": "NJ",
  "NEW MEXICO": "NM",
  "NEW YORK": "NY",
  "NORTH CAROLINA": "NC",
  "NORTH DAKOTA": "ND",
  "RHODE ISLAND": "RI",
  "SOUTH CAROLINA": "SC",
  "SOUTH DAKOTA": "SD",
  "WEST VIRGINIA": "WV"
};
var stateOf = (x) => x ? STATE_CODES.has(x) ? x : STATE_NAMES[x] ?? null : null;
var HOUSE_NO = /^\d+(-\d+)?[A-Z]?$/;
function suffixAt(w) {
  for (let i = w.length - 1; i >= 2; i--) if (SUFFIX[w[i]]) return w[i] === "ST" && i > 2 && SUFFIX[w[i - 1]] ? i - 1 : i;
  return -1;
}
function dropCity(w) {
  const i = suffixAt(w);
  if (i < 0 || i === w.length - 1) return w;
  const end = DIRECTION[w[i + 1]] ? i + 2 : i + 1;
  return end >= w.length || /^(APT|UNIT|STE|SUITE|#|\d+[A-Z]?|[A-Z])$/.test(w[end]) ? w : w.slice(0, end);
}
var CITY = { DETROIT: "detroit", CHICAGO: "cook", PHILADELPHIA: "philadelphia", PHILLY: "philadelphia", CLEVELAND: "cuyahoga" };
var PLACE = { detroit: "Detroit, MI", cook: "Chicago, IL", philadelphia: "Philadelphia, PA", cuyahoga: "Cuyahoga County, OH" };
var words = (s) => s.toUpperCase().replace(/[.#,]/g, (c) => c === "#" ? " # " : " ").split(/\s+/).filter(Boolean);
var hasStreet = (w) => w.slice(1).some((x) => !DIRECTION[x]);
function readAddress(input) {
  const parts = input.split(",");
  let w = words(parts[0] ?? "");
  const isNumber = HOUSE_NO.test(w[0] ?? "");
  let zip = null, market = null, unit = null, state = null, elsewhere = false;
  const zipOf = (x) => /^(\d{5})(?:-\d{4})?$/.exec(x ?? "")?.[1] ?? null;
  for (const part2 of parts.slice(1)) {
    let r = words(part2);
    if (zipOf(r[r.length - 1])) zip = zipOf(r.pop());
    const two = STATE_NAMES[r.slice(-2).join(" ")];
    const st = two ?? stateOf(r[r.length - 1]);
    if (st) {
      state = st;
      r = r.slice(0, two ? -2 : -1);
    }
    if (/^(APT|UNIT|STE|SUITE|#)$/.test(r[0] ?? "")) unit = r.filter((x) => x !== "#").slice(r[0] === "#" ? 0 : 1).join(" ") || null;
    else if (r.length) {
      const c = CITY[r[r.length - 1]];
      if (c) market = c;
      else elsewhere = true;
    }
  }
  const loose = zipOf(w[w.length - 1]);
  if (loose && w.length > 1 && (!isNumber || w.length > 2)) {
    zip = zip ?? loose;
    w = w.slice(0, -1);
  }
  let sawState = false;
  const last = w[w.length - 1], pair = STATE_NAMES[w.slice(-2).join(" ")];
  const ended = suffixAt(w.slice(0, -1)) > 0;
  if (w.length > 2 && STATE.has(last) && hasStreet(w.slice(0, -1)) && (last.length === 2 || CITY[w[w.length - 2]] || ended && isNumber)) {
    state = state ?? stateOf(last);
    w = w.slice(0, -1);
    sawState = true;
  } else if (isNumber && pair && suffixAt(w.slice(0, -2)) > 0) {
    state = state ?? pair;
    w = w.slice(0, -2);
    sawState = true;
  } else if (isNumber && ended && stateOf(last) && !(DIRECTION[last] && SUFFIX[w[w.length - 2]])) {
    state = state ?? stateOf(last);
    w = w.slice(0, -1);
    sawState = true;
  }
  const city = CITY[w[w.length - 1]];
  if (city && w.length > 2 && hasStreet(w.slice(0, -1)) && (sawState || w[w.length - 1] === "DETROIT" || SUFFIX[w[w.length - 2]] || loose)) {
    market = market ?? city;
    w = w.slice(0, -1);
  }
  const u = w.findIndex((x, i) => i > 1 && /^(APT|UNIT|STE|SUITE|#)$/.test(x));
  if (u > 0) {
    unit = w.slice(u + 1).find((x) => x !== "#") ?? null;
    w = w.slice(0, u);
  }
  if (isNumber && (sawState || loose)) {
    const cut = dropCity(w);
    if (cut.length < w.length) elsewhere = true;
    w = cut;
  }
  if (isNumber) w[0] = w[0].replace(/^0+(?=\d)/, "");
  return { number: isNumber ? w[0] : null, line: w.join(" "), zip, market, unit, state, elsewhere };
}
function countyLine(t, longSaint = false) {
  const w = words(t.line);
  if (w.length > 2 && DIRECTION[w[1]] && !(w.length === 3 && SUFFIX[w[2]])) w[1] = DIRECTION[w[1]];
  if (w.length > 2 && SUFFIX[w[w.length - 1]]) w.pop();
  const at = w.length > 3 && DIRECTION[w[1]] ? 2 : 1;
  if (at < w.length - 1) {
    if (/^(ST|SAINT)$/.test(w[at])) w[at] = longSaint ? "SAINT" : "ST";
    if (/^(MT|MOUNT)$/.test(w[at])) w[at] = longSaint ? "MOUNT" : "MT";
  }
  return w.join(" ");
}
function streetWords(line) {
  const [first, ...more] = line.split(",");
  const w = words(first);
  const tail = more.length ? words(more[more.length - 1]) : w.slice(-2);
  const placed = more.length < 2 && /^\d{5}(-\d{4})?$/.test(tail[tail.length - 1] ?? "") && STATE_CODES.has(tail[tail.length - 2] ?? "");
  if (!placed) return w;
  const s = more.length ? w : w.slice(0, -2);
  const u = s.findIndex((x, i) => i > 1 && /^(APT|UNIT|STE|SUITE)$/.test(x));
  return u > 0 ? s.slice(0, u + 2) : dropCity(s);
}
function numberFirst(w) {
  const last = w[w.length - 1] ?? "";
  if (w.length < 2 || last[0] !== "0" || !/^\d+$/.test(last) || w.slice(0, -1).some((x) => !/^[A-Za-z]+$/.test(x))) return null;
  const n2 = Number(last);
  return n2 > 0 && Number.isSafeInteger(n2) ? [String(n2), ...w.slice(0, -1)] : null;
}
function keyOf(line, unit = null) {
  let w = streetWords(line);
  w = numberFirst(w) ?? w;
  const number = (w[0] ?? "").replace(/^0+(?=\d)/, "");
  w = w.slice(1);
  let own2 = unit ?? "";
  const u = w.findIndex((x, i) => i > 0 && /^(APT|UNIT|STE|SUITE|#)$/.test(x));
  if (u > 0) {
    own2 = own2 || (w.slice(u + 1).find((x) => x !== "#") ?? "");
    w = w.slice(0, u);
  }
  if (w.length > 2 && /^(\d+[A-Z]?|[A-Z])$/.test(w[w.length - 1]) && SUFFIX[w[w.length - 2]] && !DIRECTION[w[w.length - 1]] && !(w.length === 3 && DIRECTION[w[0]])) {
    own2 = own2 || w[w.length - 1];
    w = w.slice(0, -1);
  }
  if (w.length > 2 && w[w.length - 1] === "HSE") w = w.slice(0, -1);
  let dir = "";
  if (w.length > 2 && DIRECTION[w[w.length - 1]] && SUFFIX[w[w.length - 2]]) dir = DIRECTION[w.pop()];
  if (w.length > 1 && DIRECTION[w[0]] && !(w.length === 2 && SUFFIX[w[1]])) {
    dir = dir || DIRECTION[w[0]];
    w = w.slice(1);
  }
  let suffix = "";
  if (w.length > 1 && SUFFIX[w[w.length - 1]]) {
    suffix = SUFFIX[w[w.length - 1]];
    w = w.slice(0, -1);
  }
  const name = w.map((x) => {
    const n2 = WORD[x] ?? x;
    return /^\d+(ST|ND|RD|TH)?$/.test(n2) ? n2.replace(/(ST|ND|RD|TH)$/, "").replace(/^0+(?=\d)/, "") : n2;
  });
  return { number, dir, name, suffix, unit: own2 };
}
function edits(a, b) {
  if (Math.abs(a.length - b.length) > 2) return 3;
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++)
    for (let j = 1; j <= b.length; j++) {
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
    }
  return Math.min(3, d[a.length][b.length]);
}
function matchScore(typed, house2) {
  if (!typed.number) {
    const t = typed.line, h = words(house2.address.split(",")[0]).join(" ");
    if (t.length < 4 || /^\d/.test(h) || !h.startsWith(t)) return 0;
    return Math.max(0, (h === t ? 100 : 70) - (typed.zip && house2.zip && typed.zip !== house2.zip.slice(0, 5) ? 25 : 0));
  }
  const a = keyOf(typed.line, typed.unit), b = keyOf(house2.address);
  const lead = (x) => x.split("-")[0];
  if (lead(a.number) !== lead(b.number) || a.number.includes("-") && b.number.includes("-") && a.number !== b.number || !b.name.length) return 0;
  const an = a.name.join(" "), bn = b.name.join(" ");
  if (!an) return a.dir && a.dir !== b.dir ? 0 : 40;
  let s;
  if (an === bn) s = 100;
  else if (bn.startsWith(an)) s = 80;
  else if (/^\d+$/.test(an) || /^\d+$/.test(bn)) return 0;
  else {
    const e = edits(an, bn);
    const part2 = an.length >= 4 && bn.length > an.length ? edits(an, bn.slice(0, an.length)) : 3;
    if (e <= (an.length >= 7 ? 2 : an.length >= 4 ? 1 : 0)) s = 60 - e * 5;
    else if (part2 <= 1) s = 45;
    else return 0;
  }
  if (a.dir !== b.dir) s -= a.dir && b.dir ? 35 : 10;
  if (a.suffix && b.suffix && a.suffix !== b.suffix) s -= 15;
  if (a.unit && b.unit && a.unit !== b.unit) s -= 15;
  if (a.number !== b.number) s -= 10;
  if (typed.zip && house2.zip && typed.zip !== house2.zip.slice(0, 5)) s -= 25;
  return Math.max(0, s);
}
var sameHouse = (h) => {
  const k = keyOf(h.address);
  return k.name.length && /^\d/.test(k.number) ? `${k.number}|${k.dir}|${k.name.join(" ")}|${k.suffix}|${k.unit}|${h.zip.slice(0, 5)}` : `${h.address}|${h.zip}`;
};
function rankHouses(typed, houses, max = 6, near = []) {
  const seen = /* @__PURE__ */ new Set();
  const mine = new Set(near);
  return houses.map((h) => ({ h, s: matchScore(typed, h), v: PLACE[h.market] ? 0 : 1, n: mine.has(h.zip) ? 0 : 1 })).filter((x) => x.s > 0).sort((a, b) => b.s - a.s || a.n - b.n || a.v - b.v || a.h.address.length - b.h.address.length || a.h.address.localeCompare(b.h.address) || a.h.zip.localeCompare(b.h.zip)).filter(({ h }) => {
    const k = sameHouse(h);
    return !seen.has(k) && !!seen.add(k);
  }).slice(0, max).map((x) => x.h);
}
function pickHouse(typed, houses) {
  const all = rankHouses(typed, houses.filter((h) => matchScore(typed, h) === 100), 20);
  const whole = typed.unit ? all : all.filter((h) => !keyOf(h.address).unit);
  const exact = whole.length ? whole : all;
  if (exact.length <= 1) return exact[0] ?? null;
  return null;
}

// packages/engine/src/sources/detroit.ts
function normalizeAddress(input) {
  const first = input.split(",")[0] ?? "";
  return first.toUpperCase().replace(/[.#]/g, " ").replace(/\b(STREET|ST|AVENUE|AVE|ROAD|RD|BOULEVARD|BLVD|DRIVE|DR|COURT|CT|PLACE|PL|LANE|LN|PARKWAY|PKWY|TERRACE|TER)\b\s*$/, "").replace(/\s+/g, " ").trim();
}
var SALES_MONTHS = 24;

// packages/engine/src/markets.ts
async function getJson2(url, f, timeoutMs = 2e4, tries = 2) {
  let last;
  for (let i = 0; i < tries; i++) {
    try {
      const r = await f(url, { signal: AbortSignal.timeout(timeoutMs) });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const b = await r.json();
      if (b && b.error) throw new Error("service error");
      return b;
    } catch (e) {
      last = e;
      if (i < tries - 1) await new Promise((res) => setTimeout(res, 800));
    }
  }
  throw new Error(`county service failed: ${last instanceof Error ? last.message : String(last)}`);
}
var num3 = (v) => {
  const n2 = Number(v);
  return Number.isFinite(n2) && n2 > 0 ? n2 : null;
};
var chunks = (xs, n2) => Array.from({ length: Math.ceil(xs.length / n2) }, (_, i) => xs.slice(i * n2, i * n2 + n2));
var sqlText = (s) => s.replace(/'/g, "''");
function splitAddress(input) {
  const t = readAddress(input);
  return { street: countyLine(t, true), zip: t.zip };
}
var philly = {
  id: "philadelphia",
  source: "Philadelphia Department of Records deed transfers, with OPA property records",
  async load(fromIso, toIso, f = fetch) {
    const rows = [];
    for (let off = 0; off < 2e5; off += 1e4) {
      const b = await getJson2(`${ATLAS_SOURCES.phillyCarto}?q=${encodeURIComponent(phillySalesSql(fromIso, 1e4, off, toIso))}`, f, 6e4);
      rows.push(...b.rows ?? []);
      if ((b.rows ?? []).length < 1e4) break;
    }
    return phillyToSales(rows);
  },
  async findParcel(address, zip, f = fetch) {
    const { street } = splitAddress(address);
    if (!/^\d+\s+\S/.test(street)) return null;
    const cols = "parcel_number, location, zip_code, total_livable_area, year_built, total_area, number_of_bedrooms, number_of_bathrooms, number_stories, ST_Y(the_geom) AS lat, ST_X(the_geom) AS lng";
    const zipSql = zip ? ` AND left(zip_code, 5) = '${zip}'` : "";
    const q = `SELECT ${cols} FROM opa_properties_public WHERE (location = '${sqlText(street)}' OR location LIKE '${sqlText(street)} %')${zipSql} AND category_code = '1' LIMIT 50`;
    const rows = (await getJson2(`${ATLAS_SOURCES.phillyCarto}?q=${encodeURIComponent(q)}`, f)).rows ?? [];
    const houses = rows.map((r2) => ({ address: String(r2.location).trim(), zip: String(r2.zip_code ?? "").slice(0, 5), market: "philadelphia" }));
    const picked = pickHouse(readAddress(address), houses);
    const r = picked && rows[houses.findIndex((h) => h.address === picked.address && h.zip === picked.zip)];
    if (r) return {
      parcelId: String(r.parcel_number),
      address: String(r.location).trim(),
      zip: String(r.zip_code ?? "").slice(0, 5),
      sqft: num3(r.total_livable_area),
      yearBuilt: num3(r.year_built),
      location: r.lat != null && r.lng != null ? { lat: Number(r.lat), lng: Number(r.lng) } : null,
      facts: { yearBuilt: num3(r.year_built), lotSqft: num3(r.total_area), beds: num3(r.number_of_bedrooms), baths: num3(r.number_of_bathrooms), stories: num3(r.number_stories) }
    };
    return null;
  }
};
async function cookPlaces(pins, f, strict = false) {
  const miss = (e) => {
    if (strict) throw e;
    return [];
  };
  const chars = /* @__PURE__ */ new Map();
  const places = /* @__PURE__ */ new Map();
  const streets = /* @__PURE__ */ new Map();
  const years = [(/* @__PURE__ */ new Date()).getUTCFullYear() - 2, (/* @__PURE__ */ new Date()).getUTCFullYear() - 1];
  const one = async (b) => {
    const list = b.map((p) => `'${p}'`).join(",");
    const q = (base3, p) => `${base3}?${new URLSearchParams({ ...p, $limit: "5000" })}`;
    const [c, u, a] = await Promise.all([
      getJson2(q(COOK_HOMES.chars, { $select: "pin,year,card,char_yrblt,char_bldg_sf,char_land_sf,char_beds,char_fbath,char_hbath,char_cnst_qlty,char_type_resd", $where: `pin in (${list}) AND year >= 2023` }), f).catch(miss),
      getJson2(q(COOK_HOMES.universe, { $select: "pin,lat,lon,zip_code", $where: `pin in (${list})` }), f).catch(miss),
      getJson2(q(COOK_HOMES.addresses, { $select: "pin,year,prop_address_full", $where: strict ? `row_id in (${b.flatMap((p) => years.map((y) => `'${p}${y}'`)).join(",")})` : `pin in (${list}) AND year >= 2023` }), f).catch(miss)
    ]);
    for (const r of c) {
      const k = pin14(r.pin), prev = chars.get(k);
      if (!prev || Number(r.year) > Number(prev.year) || Number(r.year) === Number(prev.year) && Number(r.card) < Number(prev.card)) chars.set(k, r);
    }
    for (const r of u) places.set(pin14(r.pin), r);
    for (const r of a) if (r.prop_address_full) streets.set(pin14(r.pin), r.prop_address_full.trim());
  };
  for (const some of chunks(chunks(pins, 200), strict ? 3 : 1)) await Promise.all(some.map(one));
  return { chars, places, streets };
}
var cook = {
  id: "cook",
  source: "Cook County Assessor sales and house characteristics",
  async load(fromIso, toIso, f = fetch) {
    const twp = CHICAGO_TOWNSHIPS.map((t) => `'${t}'`).join(",");
    const rows = [];
    for (let off = 0; off < 5e5; off += 5e4) {
      const p = new URLSearchParams({
        $select: "pin,sale_date,sale_price,class,township_code,seller_name,buyer_name,deed_type,is_multisale,sale_filter_same_sale_within_365,sale_filter_less_than_10k,sale_filter_deed_type",
        $where: `sale_date >= '${fromIso}T00:00:00' AND sale_date < '${toIso}T00:00:00' AND township_code in (${twp}) AND starts_with(class, '2')`,
        $order: "sale_date",
        $limit: "50000",
        $offset: String(off)
      });
      const page = await getJson2(`${COOK_HOMES.sales}?${p}`, f, 6e4);
      rows.push(...page);
      if (page.length < 5e4) break;
    }
    const { chars, places, streets } = await cookPlaces([...new Set(rows.map((r) => pin14(r.pin)))], f);
    return cookToSales(rows, chars, places).map((s) => ({ ...s, address: streets.get(s.parcelId) ?? s.address }));
  },
  async findParcel(address, zip, f = fetch) {
    const { street } = splitAddress(address);
    if (!/^\d+\s+\S/.test(street)) return null;
    const p = new URLSearchParams({
      $select: "pin,prop_address_full,prop_address_zipcode_1,year",
      $where: `(upper(prop_address_full) = '${sqlText(street)}' OR starts_with(upper(prop_address_full), '${sqlText(street)} '))${zip ? ` AND prop_address_zipcode_1 = '${zip}'` : ""}`,
      $order: "year DESC",
      $limit: "200"
    });
    const rows = await getJson2(`${COOK_HOMES.addresses}?${p}`, f) ?? [];
    const houses = rows.map((r) => ({ address: String(r.prop_address_full).trim(), zip: String(r.prop_address_zipcode_1 ?? "").slice(0, 5), market: "cook" }));
    const picked = pickHouse(readAddress(address), houses);
    const hit = picked && rows[houses.findIndex((h) => h.address === picked.address && h.zip === picked.zip)];
    if (!hit) return null;
    const pin = pin14(hit.pin);
    const { chars, places } = await cookPlaces([pin], f);
    const c = chars.get(pin), u = places.get(pin);
    const sale = cookToSales([{ pin, sale_date: "1900-01-01", sale_price: 1, class: "202" }], chars, places)[0];
    return {
      parcelId: pin,
      address: String(hit.prop_address_full).trim(),
      zip: String(u?.zip_code ?? hit.prop_address_zipcode_1 ?? "").slice(0, 5),
      sqft: c ? num3(c.char_bldg_sf) : null,
      yearBuilt: c ? num3(c.char_yrblt) : null,
      location: u?.lat != null && u?.lon != null ? { lat: Number(u.lat), lng: Number(u.lon) } : null,
      facts: sale?.facts
    };
  }
};
var cuyahoga = {
  id: "cuyahoga",
  source: "Cuyahoga County Fiscal Office sales",
  async load(fromIso, toIso, f = fetch) {
    const feats = [];
    for (let off = 0; off < 2e5; off += 2e3) {
      const b = await getJson2(cuyahogaPageUrl(fromIso, toIso, off), f, 6e4);
      feats.push(...b.features ?? []);
      if (!b.exceededTransferLimit && (b.features ?? []).length < 2e3) break;
    }
    return cuyahogaToSales(feats);
  },
  // The county's parcel service now needs a token, so a house is found from its own sale since 2021 (market_sales).
  findParcel: null
};
var LIVE_MARKETS = { philadelphia: philly, cook, cuyahoga };
function toMarketRows(market, sales) {
  const seen = /* @__PURE__ */ new Set();
  const out = [];
  for (const s of sales) {
    const sale_key = `${s.parcelId ?? s.address}|${s.saleDate}|${Math.round(s.price)}`;
    if (seen.has(sale_key)) continue;
    seen.add(sale_key);
    out.push({
      market,
      sale_key,
      parcel_id: s.parcelId ?? null,
      address: s.address,
      street: normalizeAddress(s.address),
      zip: s.zip,
      sale_date: s.saleDate,
      price: Math.round(s.price),
      sqft: s.sqft,
      lat: s.lat ?? null,
      lng: s.lng ?? null,
      arms_length: s.armsLength,
      buyer_business: isBusiness(s.buyer ?? ""),
      seller_business: isBusiness(s.seller ?? ""),
      facts: s.facts ?? null
    });
  }
  return out;
}

// packages/engine/src/sources/georgia.ts
var GEORGIA_SOURCES = {
  dekalbParcels: "https://dcgis.dekalbcountyga.gov/hosted/rest/services/PropertyAppraisal/Parcels_IASWorld/FeatureServer/0/query",
  augustaSales: "https://gismap.augustaga.gov/arcgis/rest/services/QueryLayers/MapServer/4/query"
};
var GEORGIA_PAGE = { dekalb: 1e3, augusta: 1e3 };
var num4 = (v) => {
  const n2 = Number(v);
  return Number.isFinite(n2) && n2 > 0 ? n2 : null;
};
var clean2 = (v) => String(v ?? "").replace(/\s+/g, " ").trim();
var iso2 = (v) => {
  if (v == null || v === "") return null;
  const t = typeof v === "number" ? v : Date.parse(String(v));
  return Number.isFinite(t) ? new Date(t).toISOString().slice(0, 10) : null;
};
var usd2 = (v) => `$${Math.round(v).toLocaleString("en-US")}`;
function nextOffset(offset, returned, exceeded, asked) {
  if (returned <= 0) return null;
  if (exceeded === false && asked != null && returned < asked) return null;
  return offset + returned;
}
var DEKALB_FIELDS = [
  "PARCELID",
  "SITEADDRESS",
  "ZIP",
  "CITY",
  "CLASSCD",
  "CLASSDSCRP",
  "USECD",
  "USEDSCRP",
  "OWNERNME1",
  "OWNERNME2",
  "PSTLADDRESS",
  "PSTLCITY",
  "PSTLSTATE",
  "PSTLZIP5",
  "RESFLRAREA",
  "RESYRBLT",
  "CONDITION",
  "LNDVALUE",
  "CNTASSDVAL",
  "TOTAPR1",
  "ACREAGE",
  "ZONING"
];
function dekalbPageUrl(offset, limit = GEORGIA_PAGE.dekalb) {
  const p = new URLSearchParams({
    // DeKalb keeps the digest class code (R3 = residential) in CLASSDSCRP; CLASSCD is empty. Filter server-side and
    // send generalized shapes: full polygons for 1,000+ parcels ran the function out of memory.
    where: "CLASSDSCRP LIKE 'R%'",
    outFields: DEKALB_FIELDS.join(","),
    returnGeometry: "true",
    outSR: "4326",
    maxAllowableOffset: "0.0002",
    geometryPrecision: "5",
    orderByFields: "OBJECTID",
    resultOffset: String(offset),
    resultRecordCount: String(limit),
    f: "json"
  });
  return `${GEORGIA_SOURCES.dekalbParcels}?${p}`;
}
function dekalbResidential(a) {
  const code = clean2(a.CLASSCD) || clean2(a.CLASSDSCRP);
  return /^R\d?$/i.test(code) || /RESID/i.test(clean2(a.CLASSDSCRP));
}
function pointOf(f) {
  if (f.centroid) return f.centroid;
  const g = f.geometry;
  if (g?.x != null && g?.y != null) return { x: g.x, y: g.y };
  const ring = g?.rings?.[0];
  if (!ring?.length) return null;
  const pts = ring.length > 1 ? ring.slice(0, -1) : ring;
  return { x: pts.reduce((t, p) => t + p[0], 0) / pts.length, y: pts.reduce((t, p) => t + p[1], 0) / pts.length };
}
function dekalbParcel(f) {
  const a = f.attributes;
  const id = clean2(a.PARCELID);
  const owner = [clean2(a.OWNERNME1), clean2(a.OWNERNME2)].filter(Boolean).join(" & ");
  if (!id || !owner) return null;
  const st = clean2(a.PSTLSTATE).toUpperCase();
  const mailing = [clean2(a.PSTLADDRESS), clean2(a.PSTLCITY), st, clean2(a.PSTLZIP5)].filter(Boolean).join(", ");
  const appr = num4(a.TOTAPR1);
  const pt = pointOf(f);
  const res = dekalbResidential(a);
  return {
    parcelId: id,
    address: clean2(a.SITEADDRESS),
    zip: clean2(a.ZIP).replace(/\D/g, "").slice(0, 5),
    owner,
    careOf: null,
    mailing: mailing || null,
    ownerState: st.length === 2 ? st : null,
    propertyClass: res ? "RESIDENTIAL" : (clean2(a.CLASSCD) || clean2(a.CLASSDSCRP)).toUpperCase() || "UNKNOWN",
    use: clean2(a.USEDSCRP) || (clean2(a.CLASSDSCRP) ? `DeKalb class ${clean2(a.CLASSDSCRP)}` : null),
    zoning: clean2(a.ZONING) || null,
    improved: num4(a.RESFLRAREA) != null || appr != null && num4(a.LNDVALUE) != null && appr > (num4(a.LNDVALUE) ?? 0),
    acres: num4(a.ACREAGE) ?? 0,
    assessed: num4(a.CNTASSDVAL) ?? 0,
    landValue: num4(a.LNDVALUE) ?? 0,
    taxable: (num4(a.CNTASSDVAL) ?? 0) > 0,
    lastSaleDate: null,
    lastSalePrice: null,
    floodZone: null,
    historicDistrict: null,
    nez: null,
    relatedParcelId: null,
    lat: pt ? pt.y : null,
    lng: pt ? pt.x : null,
    ...appr ? { marketValue: appr, marketValueSource: `DeKalb County appraisal ${usd2(appr)} (current tax digest)` } : {},
    market: "ga-dekalb",
    marketState: "GA",
    yearBuilt: num4(a.RESYRBLT)
  };
}
function dekalbParcels(features, residentialOnly = true) {
  const out = /* @__PURE__ */ new Map();
  for (const f of features) {
    if (residentialOnly && !dekalbResidential(f.attributes)) continue;
    const p = dekalbParcel(f);
    if (p && !out.has(p.parcelId)) out.set(p.parcelId, p);
  }
  return [...out.values()];
}
function augustaSalesUrl(sinceIso, offset, limit = GEORGIA_PAGE.augusta) {
  const p = new URLSearchParams({
    where: sinceIso ? `SALEDATE >= DATE '${sinceIso}'` : "1=1",
    outFields: "PIN,SALEDATE,SALEPRICE,GRANTEE,GRANTOR,SALECLASS,REASON,DEEDPAGE,MKTVAL",
    orderByFields: "SALEDATE",
    resultOffset: String(offset),
    resultRecordCount: String(limit),
    f: "json"
  });
  return `${GEORGIA_SOURCES.augustaSales}?${p}`;
}
var NON_MARKET = /FAMIL|RELAT|GIFT|LOVE|AFFECTION|ESTATE|EXECUT|PROBATE|DIVORCE|FORECL|SHERIFF|TAX\s*SALE|BANK|LENDER|REO|QUIT|QC|GOV|HUD|VA\b|EXEMPT|PARTIAL|INTEREST|MULTI|ASSEMB|CORRECT|LEASE|TRADE|EXCHANGE|CHURCH|LAND\s*BANK|UNQUAL|NOT\s*QUAL|INVALID/i;
function augustaToSales(rows) {
  const seen = /* @__PURE__ */ new Set();
  const uniq = [];
  for (const r of rows) {
    const k = `${clean2(r.PIN)}|${iso2(r.SALEDATE)}|${num4(r.SALEPRICE) ?? 0}`;
    if (seen.has(k)) continue;
    seen.add(k);
    uniq.push(r);
  }
  const bundle = /* @__PURE__ */ new Map();
  for (const r of uniq) {
    const k = `${iso2(r.SALEDATE)}|${num4(r.SALEPRICE) ?? 0}|${clean2(r.GRANTEE).toUpperCase()}`;
    bundle.set(k, (bundle.get(k) ?? 0) + 1);
  }
  const out = [];
  for (const r of uniq) {
    const date = iso2(r.SALEDATE), price = num4(r.SALEPRICE);
    if (!date || !price) continue;
    const why = `${clean2(r.REASON)} ${clean2(r.SALECLASS)}`;
    const bundled = (bundle.get(`${date}|${price}|${clean2(r.GRANTEE).toUpperCase()}`) ?? 1) > 1;
    out.push({
      address: clean2(r.PIN),
      zip: "",
      saleDate: date,
      price,
      sqft: null,
      buyer: clean2(r.GRANTEE),
      seller: clean2(r.GRANTOR),
      armsLength: price >= 1e4 && !NON_MARKET.test(why) && !bundled,
      condition: "unknown",
      parcelId: clean2(r.PIN)
    });
  }
  return out;
}
async function getArc(url, fetchImpl) {
  let last;
  for (let i = 0; i < 3; i++) {
    try {
      const r = await fetchImpl(url, { signal: AbortSignal.timeout(45e3) });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const j = await r.json();
      if (j?.error) throw new Error(j.error.message ?? "ArcGIS error");
      return j;
    } catch (e) {
      last = e;
      await new Promise((res) => setTimeout(res, 1500 * (i + 1)));
    }
  }
  throw new Error(`Georgia county service failed: ${last instanceof Error ? last.message : String(last)}`);
}
async function fetchDekalbPage(offset, fetchImpl = fetch) {
  const j = await getArc(dekalbPageUrl(offset), fetchImpl);
  const feats = j.features ?? [];
  return { parcels: dekalbParcels(feats), rows: feats.length, next: nextOffset(offset, feats.length, j.exceededTransferLimit ?? false, GEORGIA_PAGE.dekalb) };
}
async function fetchAugustaSalesPage(sinceIso, offset, dateFilter = true, fetchImpl = fetch) {
  const j = await getArc(augustaSalesUrl(dateFilter ? sinceIso : null, offset), fetchImpl);
  const rows = (j.features ?? []).map((f) => f.attributes);
  const sales = augustaToSales(rows).filter((s) => s.saleDate >= sinceIso);
  return { sales, rows: rows.length, next: nextOffset(offset, rows.length, j.exceededTransferLimit ?? false, GEORGIA_PAGE.augusta) };
}

// packages/engine/src/sources/fulton.ts
var FULTON_PAGES = 4;
var fultonPageUrl = (n2) => `https://raw.githubusercontent.com/elijahiandrews/ares-app/foundations/data/ga-fulton-sales/${n2}.json`;
var FULTON_ZIPS = ["30004", "30005", "30009", "30022", "30075", "30076", "30097", "30213", "30268", "30291", "30296", "30305", "30308", "30309", "30310", "30311", "30312", "30314", "30315", "30318", "30327", "30328", "30331", "30337", "30342", "30344", "30349", "30350", "30354"];
var fultonSales = (page) => (Array.isArray(page) ? page : []).map(([parcelId, address, zip, saleDate, price, sqft, yearBuilt, lat, lng]) => ({
  parcelId,
  address,
  zip,
  saleDate,
  price,
  sqft,
  lat,
  lng,
  buyer: "",
  seller: "",
  armsLength: true,
  condition: "unknown",
  facts: { yearBuilt, style: "SINGLE FAMILY" }
}));

// packages/engine/src/sources/detroitLeads.ts
var BASE = "https://services2.arcgis.com/qvkbeam7Wirps6zC/ArcGIS/rest/services";
var LEAD_SOURCES = {
  parcels: `${BASE}/parcel_file_current/FeatureServer/0/query`,
  blight: `${BASE}/blight_tickets/FeatureServer/0/query`,
  vacant: `${BASE}/bseed_vacant_property_registrations/FeatureServer/0/query`,
  landBank: `${BASE}/DLBA_For_Sale/FeatureServer/0/query`
};
var SIGNAL_POINTS = {
  out_of_state: 3,
  absentee: 2,
  long_held: 2,
  blight: 3,
  vacant: 3,
  land_bank: 2,
  several_homes: 2
};
var clean3 = (s) => (s ?? "").toUpperCase().replace(/[^A-Z0-9 ]/g, " ").replace(/\s+/g, " ").trim();
var NOT_PRIVATE = /\b(CITY OF|COUNTY|STATE OF|LAND BANK|HOUSING COMMISSION|HUD|SECRETARY OF HOUSING|FANNIE|FREDDIE|FEDERAL|BOARD OF EDUCATION|CHURCH|MINISTR)\b/;
var scoreSignals = (signals) => signals.reduce((a, s) => a + SIGNAL_POINTS[s], 0);

// packages/engine/src/marketLeads.ts
var LEAD_MIN_SCORE = { withSaleDates: 4, withoutSaleDates: 3 };
var NO_OWNER_NAME = "Owner name not published";
var PUBLIC_OFFICE = /\b(PUBLIC WORKS|CIVIC CENTER|CITY HALL|TOWNSHIP HALL|MUNICIPAL)\b/;
var SEVERAL_HOMES = { min: 2, max: 9 };
var RESIDENTIAL = /RESIDENTIAL|CONDOMINIUM|MULTIFAMILY/i;
function mailsToHouse(mailing, address) {
  const m = clean3(mailing.split(",")[0]).split(" ");
  const a = clean3(address).split(" ");
  if (!m[0] || !a[0]) return true;
  if (!/^\d/.test(m[0])) return false;
  return m[0] === a[0] && (m[1] ?? "") === (a[1] ?? "");
}
function marketParcelSignals(p, today = /* @__PURE__ */ new Date()) {
  const out = [];
  const st = clean3(p.ownerState);
  const home = clean3(p.marketState);
  if (st && home && st !== home) out.push("out_of_state");
  else if (p.mailing && p.address && !mailsToHouse(p.mailing, p.address)) out.push("absentee");
  if (p.lastSaleDate) {
    const cutoff = new Date(today);
    cutoff.setFullYear(cutoff.getFullYear() - 15);
    if (new Date(p.lastSaleDate) < cutoff) out.push("long_held");
  }
  return out;
}
var unnamedAbsentee = (p) => p.owner === NO_OWNER_NAME && p.improved !== false && !!p.address && !!p.mailing && !mailsToHouse(p.mailing, p.address) && !PUBLIC_OFFICE.test(clean3(p.mailing));
function marketLeads(parcels, today = /* @__PURE__ */ new Date()) {
  const seen = /* @__PURE__ */ new Set();
  const out = [];
  const homesAt = /* @__PURE__ */ new Map();
  for (const p of parcels) {
    if (!p.parcelId || !unnamedAbsentee(p) || p.propertyClass && !RESIDENTIAL.test(p.propertyClass)) continue;
    const k = clean3(p.mailing);
    homesAt.set(k, (homesAt.get(k) ?? /* @__PURE__ */ new Set()).add(p.parcelId));
  }
  for (const p of parcels) {
    if (!p.parcelId || seen.has(p.parcelId)) continue;
    seen.add(p.parcelId);
    if (!p.owner || NOT_PRIVATE.test(clean3(p.owner))) continue;
    if (p.propertyClass && !RESIDENTIAL.test(p.propertyClass)) continue;
    if (!p.address) continue;
    const signals = marketParcelSignals(p, today);
    const homes = unnamedAbsentee(p) ? homesAt.get(clean3(p.mailing))?.size ?? 0 : 0;
    if (homes >= SEVERAL_HOMES.min && homes <= SEVERAL_HOMES.max) signals.push("several_homes");
    const score = scoreSignals(signals);
    if (score < (p.lastSaleDate ? LEAD_MIN_SCORE.withSaleDates : LEAD_MIN_SCORE.withoutSaleDates)) continue;
    out.push({
      parcel_id: p.parcelId,
      address: p.address,
      zip: p.zip,
      owner: p.owner,
      owner_mailing: p.mailing,
      signals,
      score,
      market: "off",
      lat: p.lat,
      lng: p.lng
    });
  }
  return out.sort((a, b) => b.score - a.score);
}

// packages/engine/src/sources/michigan.ts
var MICHIGAN_SOURCES = {
  oaklandParcels: "https://gisservices.oakgov.com/arcgis/rest/services/Enterprise/EnterpriseOpenParcelDataMapService/MapServer/1/query",
  ottawaParcels: "https://gis.miottawa.org/arcgis/rest/services/HostedServices/ParcelsPublic/MapServer/0/query"
};
var MICHIGAN_PAGE = { oakland: 2e3, ottawa: 2e3 };
var num5 = (v) => {
  const n2 = Number(v);
  return Number.isFinite(n2) && n2 > 0 ? n2 : null;
};
var clean4 = (v) => String(v ?? "").replace(/\s+/g, " ").trim();
var zip52 = (v) => clean4(v).replace(/\D/g, "").slice(0, 5);
function michiganResidential(classCode, description) {
  const c = clean4(classCode);
  return /^4\d\d/.test(c) || /RESIDENTIAL/i.test(clean4(description));
}
var vacantClass = (c) => /^(402|102|202|302|602|702)$/.test(c);
function mailingState(mailing) {
  const m = clean4(mailing).toUpperCase().match(/\b([A-Z]{2})(?:, ?| )\d{5}(?:-\d{4})?$/);
  return m ? m[1] : null;
}
function point(f) {
  return f.centroid ?? (f.geometry?.x != null && f.geometry?.y != null ? { x: f.geometry.x, y: f.geometry.y } : null);
}
function pageUrl(base3, fields, offset, limit, order) {
  const p = new URLSearchParams({
    where: "1=1",
    outFields: fields.join(","),
    returnGeometry: "true",
    returnCentroid: "true",
    outSR: "4326",
    orderByFields: order,
    resultOffset: String(offset),
    resultRecordCount: String(limit),
    f: "json"
  });
  return `${base3}?${p}`;
}
var OAKLAND_FIELDS = [
  "KEYPIN",
  "PIN",
  "CLASSCODE",
  "NAME1",
  "NAME2",
  "SITEADDRESS",
  "SITECITY",
  "SITEZIP5",
  "POSTALADDRESS",
  "ASSESSEDVALUE",
  "TAXABLEVALUE",
  "NUM_BEDS",
  "NUM_BATHS",
  "STRUCTURE_DESC",
  "LIVING_AREA_SQFT"
];
function oaklandPageUrl(offset, limit = MICHIGAN_PAGE.oakland) {
  return pageUrl(MICHIGAN_SOURCES.oaklandParcels, OAKLAND_FIELDS, offset, limit, "KEYPIN");
}
function oaklandParcel(f) {
  const a = f.attributes;
  const id = clean4(a.PIN) || clean4(a.KEYPIN);
  const mailing = clean4(a.POSTALADDRESS);
  const owner = [clean4(a.NAME1), clean4(a.NAME2)].filter(Boolean).join(" & ") || NO_OWNER_NAME;
  if (!id || !mailing) return null;
  const cls = clean4(a.CLASSCODE);
  const assessed = num5(a.ASSESSEDVALUE) ?? 0;
  const sqft = num5(a.LIVING_AREA_SQFT);
  const pt = point(f);
  return {
    parcelId: id,
    address: clean4(a.SITEADDRESS),
    zip: zip52(a.SITEZIP5),
    owner,
    careOf: null,
    mailing: mailing || null,
    ownerState: mailing ? mailingState(mailing) : null,
    propertyClass: michiganResidential(cls) ? "RESIDENTIAL" : cls ? `MI class ${cls}` : "UNKNOWN",
    use: clean4(a.STRUCTURE_DESC) || (cls ? `Michigan class ${cls}` : null),
    zoning: null,
    improved: sqft != null || cls !== "" && !vacantClass(cls),
    acres: 0,
    assessed,
    landValue: 0,
    taxable: (num5(a.TAXABLEVALUE) ?? 0) > 0,
    lastSaleDate: null,
    lastSalePrice: null,
    floodZone: null,
    historicDistrict: null,
    nez: null,
    relatedParcelId: null,
    lat: pt ? pt.y : null,
    lng: pt ? pt.x : null,
    market: "mi-oakland",
    marketState: "MI",
    yearBuilt: null,
    ownerOccupied: null,
    livingSqft: sqft,
    beds: num5(a.NUM_BEDS),
    baths: num5(a.NUM_BATHS)
  };
}
var OTTAWA_FIELDS = [
  "FinalPIN",
  "ParentPIN",
  "IsCondo",
  "OwnerName",
  "PropertyAddress",
  "PropertyCity",
  "PropertyZip",
  "MailingAddress",
  "MailingCity",
  "MailingState",
  "MailingZip",
  "PropertyClass",
  "PropertyClassDescription",
  "AssessedValue",
  "SEVValue",
  "TaxableValue",
  "PrincipalResidenceExemption",
  "Acreage"
];
function ottawaPageUrl(offset, limit = MICHIGAN_PAGE.ottawa) {
  return pageUrl(MICHIGAN_SOURCES.ottawaParcels, OTTAWA_FIELDS, offset, limit, "OBJECTID");
}
function ottawaParcel(f) {
  const a = f.attributes;
  const id = clean4(a.FinalPIN) || clean4(a.ParentPIN);
  const owner = clean4(a.OwnerName);
  if (!id || !owner) return null;
  const st = clean4(a.MailingState).toUpperCase();
  const mailing = [clean4(a.MailingAddress), clean4(a.MailingCity), st, zip52(a.MailingZip)].filter(Boolean).join(", ");
  const cls = clean4(a.PropertyClass);
  const pre = a.PrincipalResidenceExemption;
  const preN = pre == null || pre === "" ? null : Number(pre);
  const pt = point(f);
  return {
    parcelId: id,
    address: clean4(a.PropertyAddress),
    zip: zip52(a.PropertyZip),
    owner,
    careOf: null,
    mailing: mailing || null,
    ownerState: st.length === 2 ? st : null,
    propertyClass: michiganResidential(cls, a.PropertyClassDescription) ? "RESIDENTIAL" : clean4(a.PropertyClassDescription).toUpperCase() || (cls ? `MI class ${cls}` : "UNKNOWN"),
    use: clean4(a.PropertyClassDescription) || null,
    zoning: null,
    improved: cls !== "" && !vacantClass(cls),
    acres: num5(a.Acreage) ?? 0,
    assessed: num5(a.AssessedValue) ?? 0,
    landValue: 0,
    taxable: (num5(a.TaxableValue) ?? 0) > 0,
    lastSaleDate: null,
    lastSalePrice: null,
    floodZone: null,
    historicDistrict: null,
    nez: null,
    relatedParcelId: clean4(a.ParentPIN) && clean4(a.ParentPIN) !== id ? clean4(a.ParentPIN) : null,
    lat: pt ? pt.y : null,
    lng: pt ? pt.x : null,
    market: "mi-ottawa",
    marketState: "MI",
    yearBuilt: null,
    ownerOccupied: preN == null || !Number.isFinite(preN) ? null : preN > 0,
    livingSqft: null,
    beds: null,
    baths: null
  };
}
function michiganParcels(county, features, residentialOnly = true) {
  const map = county === "oakland" ? oaklandParcel : ottawaParcel;
  const out = /* @__PURE__ */ new Map();
  for (const f of features) {
    const p = map(f);
    if (!p) continue;
    if (residentialOnly && p.propertyClass !== "RESIDENTIAL") continue;
    if (!out.has(p.parcelId)) out.set(p.parcelId, p);
  }
  return [...out.values()];
}

// packages/engine/src/sources/illinois.ts
var ILLINOIS_SOURCES = {
  mydec: "https://data.illinois.gov/resource/it54-y4c6.json",
  lakeParcels: "https://services3.arcgis.com/HESxeTbDliKKvec2/arcgis/rest/services/OpenData_ParcelPolygons/FeatureServer/1/query",
  winnebagoParcels: "https://rockgis.rockfordil.gov/arcgissvr/rest/services/Parcel_Ownership/FeatureServer/0/query"
};
var ILLINOIS_PAGE = { mydec: 1e3, lake: 2e3, winnebago: 2e3 };
var clean5 = (v) => String(v ?? "").replace(/\s+/g, " ").trim();
var num6 = (v) => {
  const n2 = Number(String(v ?? "").replace(/[$,]/g, ""));
  return Number.isFinite(n2) && n2 > 0 ? n2 : null;
};
var zip53 = (v) => {
  const d = clean5(v).replace(/\D/g, "");
  return d.length >= 5 ? d.slice(0, 5) : "";
};
var iso3 = (v) => {
  const s = clean5(v);
  if (!s) return null;
  const t = Date.parse(s);
  return Number.isFinite(t) ? new Date(t).toISOString().slice(0, 10) : null;
};
var flag = (v) => v === true || /^(true|t|y|yes|1|x)$/i.test(clean5(v));
function pick(a, names) {
  const lower = new Map(Object.keys(a).map((k) => [k.toLowerCase(), k]));
  for (const n2 of names) {
    const k = lower.get(n2.toLowerCase());
    if (k != null && clean5(a[k]) !== "") return a[k];
  }
  return void 0;
}
var MYDEC_CONDITIONS = [
  "line_10a",
  "line_10b",
  "line_10c",
  "line_10d",
  "line_10e",
  "line_10f",
  "line_10g",
  "line_10h",
  "line_10i",
  "line_10j",
  "line_10k",
  "line_10l",
  "line_10m",
  "line_10n",
  "line_10o",
  "line_10p",
  "line_10q",
  "line_10r"
];
var DISTRESS_LINES = ["line_10d", "line_10e", "line_10g", "line_10h", "line_10i"];
var soql = (s) => s.replace(/'/g, "''");
function mydecPageUrl(county, sinceIso, offset, limit = ILLINOIS_PAGE.mydec) {
  const p = new URLSearchParams({
    $where: `upper(line_1_county) = '${soql(county.toUpperCase())}' AND date_recorded >= '${soql(sinceIso)}T00:00:00' AND status = 'Deed Recorded'`,
    $order: ":id",
    $limit: String(limit),
    $offset: String(offset)
  });
  return `${ILLINOIS_SOURCES.mydec}?${p}`;
}
var countyKey = (s) => clean5(s).toLowerCase().replace(/ county$/, "").replace(/^saint\b/, "st").replace(/[^a-z]+/g, "");
function mydecOthersPageUrl(exceptCounties, sinceIso, offset, limit = ILLINOIS_PAGE.mydec) {
  const p = new URLSearchParams({
    $where: `upper(line_1_county) not in (${exceptCounties.map((c) => `'${soql(c.toUpperCase())}'`).join(", ")}) AND date_recorded >= '${soql(sinceIso)}T00:00:00' AND status = 'Deed Recorded'`,
    $order: ":id",
    $limit: String(limit),
    $offset: String(offset)
  });
  return `${ILLINOIS_SOURCES.mydec}?${p}`;
}
function mydecConditions(r) {
  const keys = Object.keys(r);
  return MYDEC_CONDITIONS.filter((c) => keys.some((k) => (k.toLowerCase() === c || k.toLowerCase().startsWith(`${c}_`)) && flag(r[k])));
}
var lineKey = (r, prefix) => {
  const k = Object.keys(r).find((x) => x.toLowerCase() === prefix || x.toLowerCase().startsWith(`${prefix}_`));
  return k == null ? void 0 : r[k];
};
var MYDEC_HOME_USES = /* @__PURE__ */ new Set(["B", "C", "D"]);
function mydecToSales(rows) {
  const byDoc = /* @__PURE__ */ new Map();
  for (const r of rows) {
    if (clean5(r.status) && !/deed recorded/i.test(clean5(r.status))) continue;
    const doc = clean5(r.document_number) || clean5(r.declaration_id);
    if (!doc) continue;
    const prev = byDoc.get(doc);
    if (!prev || Number(clean5(r.declaration_id)) > Number(clean5(prev.declaration_id))) byDoc.set(doc, r);
  }
  const out = [];
  for (const r of byDoc.values()) {
    const use = clean5(lineKey(r, "line_8_current_use")).toUpperCase().slice(0, 1);
    if (!use) continue;
    const date = iso3(r.date_recorded) ?? iso3(lineKey(r, "line_4_instrument_date"));
    const price = num6(lineKey(r, "line_13_net_consideration")) ?? num6(lineKey(r, "line_11_full_consideration"));
    if (!date || !price) continue;
    const parcels = num6(lineKey(r, "line_2_total_parcels")) ?? 1;
    const conditions = mydecConditions(r);
    const res = lineKey(r, "line_6_principal_residence");
    out.push({
      address: clean5(pick(r, ["line_1_street", "line_1_street_address", "address"])),
      zip: zip53(pick(r, ["line_1_zip_code", "line_1_zip", "zip"])),
      saleDate: date,
      price,
      sqft: null,
      buyer: clean5(pick(r, ["step_4_buyer_name", "buyer_name", "buyer_organization", "grantee_name"])),
      seller: clean5(pick(r, ["step_4_seller_name", "seller_name", "seller_organization", "grantor_name"])),
      armsLength: conditions.length === 0 && parcels <= 1 && price >= 1e4,
      condition: flag(lineKey(r, "line_9_major_remodeling")) || flag(lineKey(r, "line_9_new_construction")) ? "renovated" : "unknown",
      parcelId: clean5(pick(r, ["line_1_primary_pin", "primary_pin", "pin"])).replace(/\D/g, "") || void 0,
      county: clean5(pick(r, ["line_1_county", "county"])),
      documentNumber: clean5(r.document_number),
      parcels,
      use,
      buyerHome: res == null || clean5(res) === "" ? null : flag(res),
      remodeled: flag(lineKey(r, "line_9_major_remodeling")) || flag(lineKey(r, "line_9_new_construction")),
      conditions,
      distress: conditions.some((c) => DISTRESS_LINES.includes(c))
    });
  }
  return out;
}
var mydecHomeSales = (rows) => mydecToSales(rows).filter((s) => MYDEC_HOME_USES.has(s.use));
function mydecOtherHomeSales(rows, exceptCounties) {
  const skip = new Set(exceptCounties.map(countyKey));
  const byCounty = /* @__PURE__ */ new Map();
  for (const r of rows) {
    const k = countyKey(r.line_1_county);
    if (!k || skip.has(k) || !iso3(r.date_recorded) || !clean5(r.document_number)) continue;
    const list = byCounty.get(k);
    if (list) list.push(r);
    else byCounty.set(k, [r]);
  }
  return [...byCounty.values()].flatMap(mydecHomeSales).map((s) => ({ ...s, parcelId: void 0 }));
}
function nextSodaOffset(offset, returned, asked) {
  if (returned <= 0 || returned < asked) return null;
  return offset + returned;
}

// packages/engine/src/sources/ohio.ts
var OHIO_SOURCES = {
  franklinParcels: "https://gis.franklincountyohio.gov/hosting/rest/services/ParcelFeatures/Parcel_Features/MapServer/0/query",
  starkSales: "https://scgisa.starkcountyohio.gov/arcgis/rest/services/Auditor/StarkCountySales/FeatureServer/0/query"
};
var OHIO_PAGE = { franklin: 3e3, stark: 2e3 };
var num7 = (v) => {
  const n2 = Number(v);
  return Number.isFinite(n2) && n2 > 0 ? n2 : null;
};
var clean6 = (v) => String(v ?? "").replace(/\s+/g, " ").trim();
var zip54 = (v) => clean6(v).replace(/\D/g, "").slice(0, 5);
var iso4 = (v) => {
  if (v == null || v === "") return null;
  const t = typeof v === "number" ? v : Date.parse(String(v));
  return Number.isFinite(t) ? new Date(t).toISOString().slice(0, 10) : null;
};
var pick2 = (a, ...names) => {
  for (const n2 of names) if (a[n2] != null && a[n2] !== "") return a[n2];
  return null;
};
var yes = (v) => {
  const s = clean6(v).toUpperCase();
  if (!s) return null;
  if (["Y", "YES", "TRUE", "1", "T"].includes(s)) return true;
  if (["N", "NO", "FALSE", "0", "F"].includes(s)) return false;
  return null;
};
function point2(f) {
  return f.centroid ?? (f.geometry?.x != null && f.geometry?.y != null ? { x: f.geometry.x, y: f.geometry.y } : null);
}
function ohioResidential(code) {
  return /^5\d\d/.test(clean6(code));
}
function cityStateZipState(v) {
  const m = clean6(v).toUpperCase().match(/\b([A-Z]{2}),? \d{5}(?:-?\d{4})?$/);
  return m ? m[1] : null;
}
var FRANKLIN_FIELDS = [
  "OBJECTID",
  "PARCELID",
  "SITEADDRESS",
  "ZIPCD",
  "OWNERNME1",
  "OWNERNME2",
  "OWNERNME3",
  "MAILNME1",
  "MAILNME2",
  "CLASSCD",
  "CLASSDSCRP",
  "USECD",
  "ACRES",
  "LNDVALUEBASE",
  "TOTVALUEBASE",
  "SALEDATE",
  "SALEPRICE",
  "OWNEROCCUPIED",
  "HOMSTD",
  "RENTAL",
  "RESFLRAREA",
  "RESYRBLT",
  "BEDRMS",
  "BATHS",
  "COND",
  "GRADE"
];
function franklinParcelPageUrl(offset, limit = OHIO_PAGE.franklin) {
  const p = new URLSearchParams({
    where: "1=1",
    outFields: FRANKLIN_FIELDS.join(","),
    returnGeometry: "false",
    outSR: "4326",
    orderByFields: "OBJECTID",
    resultOffset: String(offset),
    resultRecordCount: String(limit),
    f: "json"
  });
  return `${OHIO_SOURCES.franklinParcels}?${p}`;
}
function franklinParcel(f) {
  const a = f.attributes;
  const id = clean6(pick2(a, "PARCELID", "PARCEL_ID"));
  const owner = [a.OWNERNME1, a.OWNERNME2, a.OWNERNME3].map(clean6).filter(Boolean).join(" & ");
  if (!id || !owner) return null;
  const street = clean6(a.MAILNME1);
  const csz = clean6(a.MAILNME2);
  const mailing = [street, csz].filter(Boolean).join(", ");
  const cls = clean6(pick2(a, "CLASSCD", "CLASS"));
  const use = clean6(pick2(a, "USECD", "LUC"));
  const useText = clean6(pick2(a, "USEDSCRP", "USEDESC", "CLASSDSCRP"));
  const sqft = num7(pick2(a, "RESFLRAREA"));
  const total = num7(pick2(a, "APPRTOT", "TOTVALUEBASE", "TOTAPPR", "CNTASSDVAL", "TOTVALUE"));
  const land = num7(pick2(a, "APPRLAND", "LNDVALUEBASE", "LNDVALUE", "LANDVALUE"));
  const pt = point2(f);
  const x = Number(pick2(a, "X", "LONGITUDE") ?? NaN), y = Number(pick2(a, "Y", "LATITUDE") ?? NaN);
  const lonLat = Number.isFinite(x) && Number.isFinite(y) && x !== 0 && Math.abs(x) <= 180 && y > 0 && y < 90;
  const lat = pt ? pt.y : lonLat ? y : null;
  const lng = pt ? pt.x : lonLat ? x : null;
  const residential = ohioResidential(use) || ohioResidential(cls) || /^R$|RESIDENTIAL/i.test(cls);
  return {
    parcelId: id,
    address: clean6(pick2(a, "SITEADDRESS", "SITEADDR")),
    zip: zip54(pick2(a, "ZIPCD", "ZIP")),
    owner,
    careOf: null,
    mailing: mailing || null,
    ownerState: cityStateZipState(csz),
    propertyClass: residential ? "RESIDENTIAL" : cls ? `OH class ${cls}` : "UNKNOWN",
    use: useText || (use ? `Ohio land use ${use}` : null),
    zoning: null,
    improved: sqft != null || use !== "" && use !== "500",
    acres: num7(pick2(a, "ACRES", "ACREAGE")) ?? 0,
    assessed: total ?? 0,
    landValue: land ?? 0,
    taxable: !/^(6|EX)/i.test(cls),
    lastSaleDate: iso4(pick2(a, "SALEDATE")),
    lastSalePrice: num7(pick2(a, "SALEPRICE")),
    floodZone: null,
    historicDistrict: null,
    nez: null,
    relatedParcelId: null,
    lat,
    lng,
    market: "oh-franklin",
    marketState: "OH",
    yearBuilt: num7(pick2(a, "RESYRBLT")),
    ownerOccupied: yes(pick2(a, "OWNEROCCUPIED", "OWNOCC")),
    homestead: yes(pick2(a, "HOMSTD", "HOMESTEAD")),
    rental: yes(pick2(a, "RENTAL")),
    livingSqft: sqft,
    beds: num7(pick2(a, "BEDRMS")),
    baths: num7(pick2(a, "BATHS")),
    condition: clean6(pick2(a, "COND", "CONDITION")) || null,
    grade: clean6(pick2(a, "GRADE")) || null
  };
}
function franklinParcels(features, residentialOnly = true) {
  const out = /* @__PURE__ */ new Map();
  for (const f of features) {
    const p = franklinParcel(f);
    if (!p) continue;
    if (residentialOnly && p.propertyClass !== "RESIDENTIAL") continue;
    if (!out.has(p.parcelId)) out.set(p.parcelId, p);
  }
  return [...out.values()];
}
function starkSalesPageUrl(sinceIso, offset, limit = OHIO_PAGE.stark) {
  const p = new URLSearchParams({
    where: `TRANSFER_DATE >= DATE '${sinceIso}' AND SALE_PRICE > 0`,
    outFields: "PARID,SITE_ADDRESS,TRANSFER_DATE,FORMER_OWNER,NEW_OWNER,SALE_PRICE,NUMBER_OF_PARCELS,ARMS_LENGTH,INSTR_TYPE_DESC,SALE_VALIDITY,SALE_TYPE,CONVEYANCE_NUMBER,INSTRUMENT_NUMBER",
    returnGeometry: "false",
    returnCentroid: "true",
    outSR: "4326",
    orderByFields: "OBJECTID",
    resultOffset: String(offset),
    resultRecordCount: String(limit),
    f: "json"
  });
  return `${OHIO_SOURCES.starkSales}?${p}`;
}
var MARKET_DEED = /WARRANTY|SURVIVORSHIP|FIDUCIARY|LIMITED WARRANTY|GENERAL/i;
var NON_MARKET_DEED2 = /QUIT|AFFIDAVIT|CERTIFICATE|SHERIFF|EXECUTOR|EASEMENT|LAND CONTRACT|LEASE/i;
function starkPending(r) {
  return /PENDING/i.test(clean6(r.SALE_VALIDITY));
}
function starkToSales(rows, opts = {}) {
  const groups = /* @__PURE__ */ new Map();
  for (const r of rows) {
    const date = iso4(r.TRANSFER_DATE), price = num7(r.SALE_PRICE);
    if (!date || !price) continue;
    const conv = clean6(r.CONVEYANCE_NUMBER) || clean6(r.INSTRUMENT_NUMBER);
    const key = conv ? `c|${conv}|${date}` : `d|${date}|${price}|${clean6(r.NEW_OWNER).toUpperCase()}`;
    const g = groups.get(key) ?? [];
    if (!g.some((x) => clean6(x.PARID) === clean6(r.PARID))) g.push(r);
    groups.set(key, g);
  }
  const out = [];
  for (const g of groups.values()) {
    const r = g[0];
    const date = iso4(r.TRANSFER_DATE), price = num7(r.SALE_PRICE);
    const parcels = Math.max(g.length, Number(r.NUMBER_OF_PARCELS) || 1);
    const deed4 = clean6(r.INSTR_TYPE_DESC);
    const arms = yes(r.ARMS_LENGTH);
    const single = parcels <= 1 && price >= 1e4;
    const armsLength = single && (arms === true || !!opts.includePending && arms !== false && starkPending(r) && MARKET_DEED.test(deed4) && !NON_MARKET_DEED2.test(deed4));
    const addr = clean6(r.SITE_ADDRESS);
    const pt = r.__centroid;
    out.push({
      address: addr || clean6(r.PARID),
      zip: addr.match(/\b(44[0-9]{3})\b/)?.[1] ?? "",
      saleDate: date,
      price,
      sqft: null,
      buyer: clean6(r.NEW_OWNER),
      seller: clean6(r.FORMER_OWNER),
      armsLength,
      condition: "unknown",
      lat: pt?.y ?? null,
      lng: pt?.x ?? null,
      parcelId: clean6(r.PARID)
    });
  }
  return out;
}
function starkFeaturesToSales(features, opts = {}) {
  return starkToSales(features.map((f) => ({ ...f.attributes, __centroid: f.centroid })), opts);
}

// packages/engine/src/sources/arcCountyList.ts
var ARC_COUNTY_LIST = [
  {
    id: "il-lake",
    state: "IL",
    label: "Lake County (IL) parcels, taxpayer name and mailing",
    layer: "https://services3.arcgis.com/HESxeTbDliKKvec2/arcgis/rest/services/OpenData_ParcelPolygons/FeatureServer/1",
    page: 2e3,
    order: "OBJECTID",
    fields: { id: "PIN", address: "situs_ad_1", zip: "situs_ad_5", owner: ["taxpayer_n"], mail: ["taxpayer_2", "taxpayer_a", "taxpayer_6", "taxpayer_7"], mailState: "taxpayer_6" },
    terms: "Free for personal or business use (county license). No land-use column, so some leads are land or commercial.",
    checked: "2026-12-21"
  },
  {
    id: "il-winnebago",
    state: "IL",
    label: "City of Rockford / WinGIS parcel ownership (Winnebago County, IL)",
    layer: "https://rockgis.rockfordil.gov/arcgissvr/rest/services/Parcel_Ownership/FeatureServer/0",
    page: 2e3,
    order: "OBJECTID",
    optOut: "OptOut",
    fields: {
      id: "PIN",
      address: ["LOPHouseNumber", "LOPPrefixDirectional", "LOPStreetName", "LOPStreetSuffix", "LOPPostDirectional"],
      owner: ["OwnerFirstName", "OwnerLastName"],
      ownerParts: true,
      mail: ["OwnerAddress1", "OwnerCity", "OwnerState", "OwnerZip"],
      mailState: "OwnerState"
    },
    zipFromStreet: { street: ["LOPPrefixDirectional", "LOPStreetName", "LOPStreetSuffix"], town: "LOPCommunityName", mailZip: "OwnerZip" },
    terms: "None posted. People who opted out of public display are never stored. No land-use column.",
    checked: "2026-12-21"
  },
  // ---- researched Dec 21, 2026 ----
  { id: "oh-stark-parcels", state: "OH", label: "Stark County (Canton), OH", layer: "https://scgisa.starkcountyohio.gov/arcgis/rest/services/Auditor/StarkCountyParcels/FeatureServer/0", page: 2e3, where: "LAND_USE_CODE>='510' AND LAND_USE_CODE<'600'", order: "OBJECTID", fields: { id: "PIN", address: ["SITE_ADDRESS1", "SITE_ADDRESS2", "SITE_ADDRESS3"], owner: ["OWNER"], mail: ["OWNER_ADDR1", "OWNER_ADDR2", "OWNER_ADDR3"], value: "APPRAISED_TOTAL_VALUE", saleDate: "MOST_RECENT_SALE_DATE", salePrice: "MOST_RECENT_SALE_PRICE", use: "LAND_USE_DESCRIPTION" }, terms: "none posted (copyright and description blank); free public data, keyless", checked: "2026-12-21" },
  { id: "oh-lake", state: "OH", label: "Lake County (Mentor, Willoughby), OH", layer: "https://gis.lakecountyohio.gov/arcgis/rest/services/GIS/GIS_Parcels_WGS84/FeatureServer/0", page: 1e3, where: "A_PROP_CLASS>=510 AND A_PROP_CLASS<600", order: "OBJECTID", fields: { id: "PIN", address: "G_FULLADDRESS", zip: "A_ZIPCODE", owner: ["A_OWNER_NAME"], mail: ["G_O_FLADDRESS", "G_O_FLCITY"], mailState: "A_O_STATE", yearBuilt: "A_YEAR_BUILT", value: "A_VAL_TOTAL", saleDate: "A_SALE_DATE", salePrice: "A_SALE_AMOUNT", use: "A_PROP_CLASS" }, terms: "none posted (copyright and description blank); free public data, keyless", checked: "2026-12-21" },
  { id: "oh-cleveland", state: "OH", label: "Cleveland (Cuyahoga County), OH", layer: "https://services3.arcgis.com/dty2kHktVXHrqO8i/ArcGIS/rest/services/Cleveland_Parcels_for_Salesforce/FeatureServer/0", page: 2e3, where: "tax_luc IN ('5100','5200','5300') AND (mail_name IS NULL OR (UPPER(mail_name) NOT LIKE '%MORTGAGE%' AND UPPER(mail_name) NOT LIKE '%BANK%' AND UPPER(mail_name) NOT LIKE '%TAX DEP%' AND UPPER(mail_name) NOT LIKE '%TAX SERV%'))", order: "OBJECTID", fields: { id: "parcelpin", address: "par_addr_all", zip: "par_zip", owner: ["parcel_owner"], mail: ["mail_addr_street", "mail_unit", "mail_city", "mail_state", "mail_zip"], mailState: "mail_state", sqft: "total_res_liv_area", value: "certified_tax_total", saleDate: "transfer_date", salePrice: "sales_amount", use: "tax_luc_description", yearBuilt: "AGE" }, terms: "none posted (copyright and description blank); published by the City of Cleveland, keyless", checked: "2026-12-21" },
  { id: "nj-statewide", state: "NJ", label: "New Jersey parcels and MOD-IV tax list (statewide)", layer: "https://services2.arcgis.com/XVOqAjTOJ5P6ngMu/arcgis/rest/services/Parcels_Composite_NJ_WM/FeatureServer/0", page: 2e3, where: "PROP_CLASS='2'", order: "OBJECTID", fields: { id: "PAMS_PIN", address: "PROP_LOC", mail: ["ST_ADDRESS", "CITY_STATE", "ZIP_CODE"], yearBuilt: "YR_CONSTR", value: "NET_VALUE", saleDate: "DEED_DATE", saleDateYYMMDD: true, salePrice: "SALE_PRICE", use: "PROP_CLASS" }, zipFromStreet: { street: ["PROP_LOC"], town: "CD_CODE", mailZip: "ZIP_CODE", withNumber: true }, terms: "Free use, commercial included; credit NJ Office of GIS. Owner names withheld (Daniel's Law).", checked: "2026-12-21" },
  { id: "oh-clermont", state: "OH", label: "Clermont County (Cincinnati's east suburbs), OH", layer: "https://maps.clermontcountyohio.gov/server/rest/services/WMAS/Parcels/MapServer/0", page: 2e3, where: "LAND_USE>='510' AND LAND_USE<'560'", order: "OBJECTID", fields: { id: "PIN", address: ["ADRNO", "ADRADD", "ADRDIR", "ADRSTR", "ADRSUF"], owner: ["OWN1", "OWN2"], mail: ["MADDR1", "MADDR2", "MADDR3"], sqft: "SQ_FT", yearBuilt: "YRBLT", value: "APRTOT", saleDate: "SALESDATE", salePrice: "PRICE", use: "LAND_USE" }, zipFromStreet: { street: ["ADRDIR", "ADRSTR", "ADRSUF"], town: "DISTRICT", mailZip: "MADDR3" }, terms: "None posted.", checked: "2026-12-21" },
  { id: "ga-fulton", state: "GA", label: "Fulton County (Atlanta), GA", layer: "https://gismaps.fultoncountyga.gov/arcgispub/rest/services/OpenData/Tax_Parcels/MapServer/0", page: 2e3, where: "LUCode='101'", order: "OBJECTID", fields: { id: "ParcelID", address: "Address", owner: ["Owner"], mail: ["OwnerAddr1", "OwnerAddr2"], use: "LUCode" }, zipFromStreet: { street: ["AddrPreDir", "AddrStreet", "AddrSuffix", "AddrPosDir"], town: "TaxDist", mailZip: "OwnerAddr2" }, terms: "None posted.", checked: "2026-12-21" },
  { id: "tx-dallas-city", state: "TX", label: "City of Dallas tax parcels", layer: "https://gis.dallascityhall.com/arcgis/rest/services/Crm_public/CrmLayers/MapServer/13", page: 2e3, where: "SPTBCODE='A11'", order: "OBJECTID", fields: { id: "ACCT", address: ["ST_NUM", "ST_DIR", "ST_NAME", "ST_TYPE"], owner: ["TAXPANAME1"], mail: ["TAXPAADD2", "TAXPACITY", "TAXPASTA", "TAXPAZIP"], mailState: "TAXPASTA", use: "SPTBCODE" }, zipFromStreet: { street: ["ST_DIR", "ST_NAME", "ST_TYPE"], town: "CITY", mailZip: "TAXPAZIP" }, terms: "None posted. Only the taxpayer's address is published.", checked: "2026-12-21" },
  { id: "al-madison", state: "AL", label: "Madison County (Huntsville), AL", layer: "https://maps.madisonal.gov/server/rest/services/Development_Dashboard_Base_MIL1/MapServer/1", page: 2e3, where: "TotalBuildingValue>0", order: "OBJECTID", fields: { id: "ParcelNum", address: "PropertyAddress", owner: ["PropertyOwner"], mail: ["MailingAddress"], value: "TotalAppraisedValue", saleDate: "DeedDate" }, mixed: true, zipFromStreet: { street: ["PropertyAddress"], town: "NeighborhoodName", mailZip: "MailingAddress", withNumber: true }, terms: "None posted. Includes some commercial buildings.", checked: "2026-12-21" },
  { id: "vt-statewide", state: "VT", label: "Vermont parcels with the Grand List (statewide)", layer: "https://services1.arcgis.com/BkFxaEFNwHqX3tAw/ArcGIS/rest/services/FS_VCGI_OPENDATA_Cadastral_VTPARCELS_poly_standardized_parcels_SP_v1/FeatureServer/0", page: 2e3, where: "CAT IN ('R1','R2')", order: "OBJECTID", fields: { id: "SPAN", address: "E911ADDR", owner: ["OWNER1", "OWNER2"], mail: ["ADDRGL1", "ADDRGL2", "CITYGL", "STGL", "ZIPGL"], mailState: "STGL", value: "REAL_FLV", use: "DESCPROP" }, zipFromStreet: { street: ["E911ADDR"], town: "TNAME", mailZip: "ZIPGL", withNumber: true }, terms: "None posted. Copyright: Vermont municipalities.", checked: "2026-12-21" },
  { id: "wy-statewide", state: "WY", label: "Wyoming parcels 2025 (statewide)", layer: "https://gis2.statelands.wyo.gov/arcgis/rest/services/oslisde/Parcels2025/MapServer/0", page: 2e3, order: "OBJECTID", fields: { id: "parcelnb", address: "locationad", owner: ["ownername1", "ownername2"], mail: ["mailaddres", "mailcity", "mailstate", "mailzipcod"], mailState: "mailstate", value: "actualvalu" }, zipFromStreet: { street: ["locationad"], town: "DEFAULTTAX", mailZip: "mailzipcod", withNumber: true }, terms: "None posted. No land-use column, so some leads are land or commercial.", checked: "2026-12-21" },
  { id: "nc-wake", state: "NC", label: "Wake County (Raleigh), NC", layer: "https://services.nconemap.gov/secure/rest/services/NC1Map_Parcels/FeatureServer/1", page: 2e3, where: "cntyname='Wake' AND siteadd>'0' AND structyear>1800", order: "objectid", fields: { id: "nparno", address: "siteadd", owner: ["ownname", "ownname2"], mail: ["mailadd", "mcity"], yearBuilt: "structyear", value: "parval" }, mixed: true, zipFromStreet: { street: ["saddstr", "saddsttyp"], town: "scity", mailZip: "mcity" }, terms: "Free to use by anyone without restriction (NC OneMap disclaimer). Includes some commercial buildings.", checked: "2026-12-21" },
  { id: "nc-more", state: "NC", label: "Cumberland, Union, Gaston, Brunswick, Pitt and Iredell counties, NC", layer: "https://services.nconemap.gov/secure/rest/services/NC1Map_Parcels/FeatureServer/1", page: 2e3, where: "cntyname IN ('Cumberland','Union','Gaston','Brunswick','Pitt','Iredell') AND siteadd>'0' AND mstate>'A' AND improvval>0", order: "objectid", fields: { id: "nparno", address: "siteadd", owner: ["ownname", "ownname2"], mail: ["mailadd", "mcity", "mstate", "mzip"], mailState: "mstate", value: "parval", use: "parusedesc" }, mixed: true, zipFromStreet: { street: ["siteadd"], town: "scity", mailZip: "mzip", withNumber: true }, terms: "Free to use by anyone without restriction (NC OneMap disclaimer). Includes some commercial buildings.", checked: "2026-12-21" },
  { id: "nc-guilford", state: "NC", label: "Guilford County (Greensboro, High Point), NC", layer: "https://gcgis.guilfordcountync.gov/arcgis/rest/services/GC_Cadastral_Current/Parcels_Ownership/FeatureServer/0", page: 2e3, where: "HEATED_AREA>0 AND BEDROOMS>0 AND PROPERTY_OWNER IS NOT NULL AND PHYADDR_STR IS NOT NULL AND PHYADDR_ZIP IS NOT NULL", order: "OBJECTID", fields: { id: "REID", address: ["PHYADDR_STR_NUM", "PHYADDR_DIR_PFX", "PHYADDR_STR", "PHYADDR_STR_TYPE", "PHYADDR_STR_SFX"], zip: "PHYADDR_ZIP", owner: ["PROPERTY_OWNER"], mail: ["OWNER_MAIL_1", "OWNER_MAIL_2", "OWNER_MAIL_3", "OWNER_MAIL_CITY", "OWNER_MAIL_STATE", "OWNER_MAIL_ZIP"], mailState: "OWNER_MAIL_STATE", sqft: "HEATED_AREA", yearBuilt: "YEAR_BUILT", value: "TOTAL_PROP_VALUE", saleDate: "PKG_SALE_DATE", salePrice: "PKG_SALE_PRICE", use: "LAND_CLASS" }, terms: "None posted on this layer (copyright and description blank). The county's own Parcel Boundaries item on the same server says its parcel data is for public use and considered public domain, as is. Sale price is the deed package price (can cover several parcels): last-sale context only, keep it out of ARC_SALES.", checked: "2026-12-25" },
  { id: "ia-scott", state: "IA", label: "Scott County (Davenport), IA", layer: "https://services.arcgis.com/ovln19YRWV44nBqV/ArcGIS/rest/services/Cadastral/FeatureServer/3", page: 2e3, where: "PropClass='R' AND DwellVal>0", order: "OBJECTID", fields: { id: "PIN", address: "PropertyAddress", owner: ["DeedHold"], mail: ["DeedAddr1", "DeedAddr2", "DeedAddr3"], value: "TotVal", saleDate: "SaleDate", salePrice: "SalePrice" }, zipFromStreet: { street: ["PropertyAddress"], town: "TaxJuris", mailZip: "DeedZip", withNumber: true }, terms: "None posted.", checked: "2026-12-21" },
  { id: "tx-harris", state: "TX", label: "Harris County (Houston), TX", layer: "https://www.gis.hctx.net/arcgis/rest/services/HCAD/Parcels/MapServer/0", page: 1e3, where: "state_class='A1'", order: "OBJECTID", fields: { id: "HCAD_NUM", address: ["site_str_num", "site_str_pfx", "site_str_name", "site_str_sfx", "site_str_sfx_dir"], zip: "site_zip", owner: ["owner_name_1", "owner_name_2"], mail: ["mail_addr_1", "mail_addr_2", "mail_city", "mail_state", "mail_zip"], mailState: "mail_state", value: "total_market_val", saleDate: "new_owner_date", use: "state_class" }, terms: "None posted (credit: Harris County Appraisal District, GIS Division).", checked: "2026-12-21" },
  { id: "tx-bexar", state: "TX", label: "Bexar County (San Antonio), TX", layer: "https://maps.bexar.org/arcgis/rest/services/Parcels/MapServer/0", page: 1e3, where: "PropUse='001'", order: "OBJECTID", fields: { id: "PropID", address: "Situs", owner: ["Owner"], mail: ["AddrLn2", "AddrCity", "AddrSt", "Zip"], mailState: "AddrSt", sqft: "GBA", yearBuilt: "YrBlt", value: "TotVal", use: "State_cd" }, terms: "None posted (credit: Bexar County Appraisal District).", checked: "2026-12-21" },
  { id: "fl-statewide", state: "FL", label: "Florida (statewide, all 67 counties)", layer: "https://services9.arcgis.com/Gh9awoU677aKree0/arcgis/rest/services/Florida_Statewide_Cadastral/FeatureServer/0", page: 2e3, where: "DOR_UC='001' AND (JV<750000 OR ACT_YR_BLT<2023)", order: "OBJECTID", fields: { id: "STATE_PAR_", address: "PHY_ADDR1", zip: "PHY_ZIPCD", owner: ["OWN_NAME"], mail: ["OWN_ADDR1", "OWN_ADDR2", "OWN_CITY", "OWN_STATE", "OWN_ZIPCD"], mailState: "OWN_STATE", sqft: "TOT_LVG_AR", yearBuilt: "ACT_YR_BLT", value: "JV", use: "DOR_UC" }, terms: "No use limit posted. Homes built 2023+ worth $750k+ are left out: florida:* already holds them.", checked: "2026-12-21" },
  { id: "tx-tarrant", state: "TX", label: "Tarrant County (Fort Worth), TX", layer: "https://testmapit.fortworthtexas.gov/ags/rest/services/Basemaps/CAD_PARCELS_VIEW/MapServer/0", page: 2e3, where: "STATE_USE_CODE='A' AND COUNTY='220' AND SENSITIVE<>'YES'", order: "OBJECTID", fields: { id: "ACCOUNT", address: "SITUS_ADDR", zip: "Situs_ZipCode", owner: ["OWNER_NAME"], mail: ["OWNER_ADDRESS", "OWNER_CITY_ST", "OWNER_ZIP_CODE"], sqft: "LIVING_AREA", yearBuilt: "YR_BUILT", value: "MARKET_VALUE", saleDate: "DEED_DATE", use: "STATE_USE_CODE" }, terms: "None posted (credit: City of Fort Worth IT Solutions and Tarrant Appraisal District).", checked: "2026-12-21" },
  { id: "ne-lancaster", state: "NE", label: "Lancaster County (Lincoln), NE", layer: "https://gis.lincoln.ne.gov/public/rest/services/Assessor/ParcelInformation/MapServer/0", page: 2e3, where: "RESYRBLT>0 AND CLASSCD='R1'", order: "OBJECTID", fields: { id: "PARCELID", address: "SITEADDRESS", owner: ["OWNERNME1", "OWNERNME2"], mail: ["PSTLADDRESS", "PSTLCITY", "PSTLSTATE", "PSTLZIP5"], mailState: "PSTLSTATE", sqft: "RESFLRAREA", yearBuilt: "RESYRBLT", value: "CNTASSDVAL", use: "CLASSDSCRP" }, terms: "None posted.", checked: "2026-12-21" },
  { id: "nd-cass", state: "ND", label: "Cass County (Fargo), ND", layer: "https://gisweb.casscountynd.gov/arcgis/rest/services/OpenData/OpenData/MapServer/7", page: 2e3, where: "CommRes='R' AND LandZip NOT LIKE '99999%'", order: "OBJECTID", fields: { id: "PIN", address: "PropertyAddress", zip: "LandZip", owner: ["Name"], mail: ["MailAddr", "MailCity", "MailState", "MailZip"], mailState: "MailState", use: "CommRes" }, terms: "None posted.", checked: "2026-12-21" },
  { id: "sd-minnehaha", state: "SD", label: "Minnehaha County (Sioux Falls), SD", layer: "https://gis.minnehahacounty.gov/minnemap/rest/services/Parcels/MapServer/0", page: 1e3, order: "OBJECTID", fields: { id: "TAG", address: "FULL_ADDRESS", owner: ["MRTNM1", "MRTNM2"], mail: ["MRTADR", "MRTCTY", "MRTSTATE", "MRTZPC"], mailState: "MRTSTATE" }, zipFromStreet: { street: ["NWPRED", "NWLOCS", "NWSTYP", "NWPOSD"], town: "SCHOOLDESC", mailZip: "MRTZPC" }, terms: "None posted.", checked: "2026-12-21" },
  { id: "wi-statewide", state: "WI", label: "Wisconsin (statewide, V12)", layer: "https://services3.arcgis.com/n6uYoouQZW75n5WI/ArcGIS/rest/services/Wisconsin_Statewide_Parcels_DB/FeatureServer/0", page: 2e3, where: "PROPCLASS='1' AND IMPVALUE>0 AND PSTLADRESS IS NOT NULL AND ZIPCODE IS NOT NULL AND CONAME<>'WAUKESHA'", order: "OBJECTID", fields: { id: "STATEID", address: "SITEADRESS", zip: "ZIPCODE", owner: ["OWNERNME1", "OWNERNME2"], mail: ["PSTLADRESS"], value: "ESTFMKVALUE", use: "PROPCLASS" }, terms: "Public domain, no use restrictions (V12 schema document). Waukesha is left out: wi-waukesha reads the county's own, fresher roll.", checked: "2026-12-21" },
  // ---- researched Dec 22, 2026 (Atlas, Wisconsin) ----
  { id: "wi-waukesha", state: "WI", label: "Waukesha County, WI", layer: "https://gis.waukeshacounty.gov/host/rest/services/Web_Tax_Parcel/FeatureServer/2", page: 3e3, where: "PROPCLASS='1' AND IMPVALUE>0 AND PSTLADRESSLINE1 IS NOT NULL AND ZIPCODE IS NOT NULL", order: "OBJECTID", fields: { id: "TAXKEY", address: "SITEADRESS", zip: "ZIPCODE", owner: ["OWNERNME1", "OWNERNME2"], mail: ["PSTLADRESSLINE1", "PSTLADRESSLINE2"], value: "ESTFMKVALUE", use: "PROPCLASS" }, terms: "None posted (copyright: Waukesha County LIS; service says it is for display and download). Fresher than the statewide V12 roll; no sales, sq ft or year built.", checked: "2026-12-22" },
  { id: "in-st-joseph", state: "IN", label: "St. Joseph County (South Bend), IN", layer: "https://gis.southbendin.gov/arcgis/rest/services/LandRecords/Parcels/FeatureServer/1", page: 1e3, where: "CLASSCODE BETWEEN '510' AND '534'", order: "OBJECTID", fields: { id: "PARCELID", address: "PROP_ADDR", zip: "PROP_ZIP", owner: ["NAME_1"], mail: ["MAILINGADD", "MAILINGCIT", "MAILINGSTA", "MAILINGZIP"], mailState: "MAILINGSTA", sqft: "Total_Fini", value: "REALIMPROV", saleDate: "TRANSFERDA", salePrice: "SALESPRICE", use: "PROPTYPE" }, terms: "None posted", checked: "2026-12-21" },
  { id: "tn-davidson", state: "TN", label: "Davidson County (Nashville), TN", layer: "https://maps.nashville.gov/arcgis/rest/services/Cadastral/Parcels/MapServer/0", page: 2e3, where: "LUCode IN ('011','012','013','014','016','081','082')", order: "OBJECTID", fields: { id: "STANPAR", address: "PropAddr", zip: "PropZip", owner: ["Owner"], mail: ["OwnAddr1", "OwnAddr2", "OwnAddr3", "OwnCity", "OwnState", "OwnZip"], mailState: "OwnState", value: "TotlAppr", saleDate: "OwnDate", salePrice: "SalePrice", use: "LUDesc" }, terms: "None posted", checked: "2026-12-21" },
  // ---- researched Dec 24, 2026 (Atlas, Tennessee) ----
  { id: "tn-montgomery", state: "TN", label: "Montgomery County (Clarksville), TN", layer: "https://apnsgis4.apsu.edu/arcgis/rest/services/CMCGIS/Parcels/MapServer/0", page: 2e3, where: "bldgmktvalue>0 AND owner IS NOT NULL AND propertyaddress IS NOT NULL", order: "objectid", fields: { id: "gislink", address: "propertyaddress", owner: ["owner", "owner2"], mail: ["mailingaddress", "mailcity", "mailstate", "mailzip"], mailState: "mailstate", yearBuilt: "yearbuilt", value: "appraisedvalue", saleDate: "salesdate", salePrice: "salesprice", use: "landusedesc" }, mixed: true, zipFromStreet: { street: ["propertyaddress"], town: "propertycity", mailZip: "mailzip", withNumber: true }, terms: "None posted (Clarksville-Montgomery County GIS, hosted by the APSU GIS Center; layer says last updated 2026-11-30). No site ZIP column. Land-use values weren't seen, so every building with a value is read and some leads are commercial.", checked: "2026-12-24" },
  { id: "mn-open-parcels", state: "MN", label: "Minnesota open parcels (44 counties: Ramsey, Dakota, Anoka, Washington, St. Louis and more; not Hennepin)", layer: "https://enterprise.gisdata.mn.gov/aghost/rest/services/us_mn_state_mngeo/plan_parcels_open/FeatureServer/0", page: 2e3, where: "own_add_l1 IS NOT NULL AND zip IS NOT NULL AND emv_bldg>0 AND (homestead IS NULL OR homestead<>'Yes') AND ((UPPER(useclass1) LIKE '%RESID%' AND UPPER(useclass1) NOT LIKE '%SEASON%') OR (co_name='Washington' AND useclass1='100'))", order: "objectid", fields: { id: "state_pin", address: ["anumber", "anumbersuf", "st_pre_dir", "st_pre_typ", "st_name", "st_pos_typ", "st_pos_dir"], zip: "zip", owner: ["owner_name", "owner_more"], mail: ["own_add_l1", "own_add_l2", "own_add_l3", "own_add_l4"], sqft: "fin_sq_ft", yearBuilt: "year_built", value: "emv_total", saleDate: "sale_date", salePrice: "sale_value", use: "useclass1" }, terms: "None posted on the layer (copyright and description blank); state-compiled from counties that opted in to open data. The dataset's catalog page could not be rea", checked: "2026-12-21" },
  { id: "mn-hennepin", state: "MN", label: "Hennepin County (Minneapolis), MN: taxpayer mailing address", layer: "https://enterprise.gisdata.mn.gov/aghost/rest/services/us_mn_state_mngeo/plan_parcels_open/FeatureServer/0", page: 2e3, where: "co_name='Hennepin' AND tax_add_l1 IS NOT NULL AND emv_bldg>0 AND homestead<>'Yes' AND useclass1 IN ('Residential','Residential Lake Shore','Residential-Zero Lot Line-DB','Double Bungalow','Triplex','Townhouse')", order: "objectid", fields: { id: "state_pin", address: ["anumber", "anumbersuf", "st_pre_dir", "st_pre_typ", "st_name", "st_pos_typ", "st_pos_dir"], zip: "zip", owner: ["owner_name"], mail: ["tax_add_l1", "tax_add_l2", "tax_add_l3", "tax_add_l4"], yearBuilt: "year_built", value: "emv_total", saleDate: "sale_date", salePrice: "sale_value", use: "useclass1" }, terms: "None posted on the layer (copyright and description blank); same state layer as mn-open-parcels, catalog terms not seen.", checked: "2026-12-21" },
  { id: "in-marion", state: "IN", label: "Marion County (Indianapolis), IN", layer: "https://gis.indy.gov/server/rest/services/MapIndy/MapIndyProperty/MapServer/10", page: 1e3, where: "PROPERTY_SUB_CLASS BETWEEN 510 AND 531", order: "OBJECTID", fields: { id: "STATEPARCELNUMBER", address: ["STNUMBER", "PRE_DIR", "FULL_STNAME", "SUF_DIR"], zip: "ZIPCODE", owner: ["FULLOWNERNAME"], mail: ["OWNERADDRESS", "OWNERADDRESS2", "OWNERCITY", "OWNERSTATE", "OWNERZIP"], mailState: "OWNERSTATE", value: "ASSESSORYEAR_TOTALAV", use: "PROPERTY_SUB_CLASS_DESCRIPTION" }, terms: "None posted (layer copyright blank; service copyright line names City of Indianapolis & Marion County)", checked: "2026-12-21" },
  { id: "in-delaware", state: "IN", label: "Delaware County (Muncie), IN", layer: "https://services.arcgis.com/VyRjdyMziYNF5Bwe/ArcGIS/rest/services/ParcelWebpublish/FeatureServer/0", page: 2e3, where: "PropertyClassNum >= '510' AND PropertyClassNum < '560' AND (Confidential IS NULL OR Confidential = 0)", order: "OBJECTID", fields: { id: "PIN", address: "StreetAddress", zip: "Zip", owner: ["OwnerName", "OwnerName2"], mail: ["OwnerAddress", "OwnerAddress2", "OwnerCity", "OwnerState", "OwnerZip"], mailState: "OwnerState", use: "PropertyClassDesc" }, terms: "County GIS disclaimer only: as is, no warranty, a convenience copy (the item says it is an endpoint for external applications; no use restriction); updated weekly. Rows marked Confidential are filtered out at the server.", checked: "2026-12-23" },
  { id: "ok-tulsa", state: "OK", label: "Tulsa County, OK", layer: "https://map11.incog.org/arcgis11wa/rest/services/Parcels_TulsaCo/FeatureServer/0", page: 2e3, where: "AcctType='Residential' AND PropertyAddress IS NOT NULL", order: "OBJECTID", fields: { id: "AccountNo", address: "PropertyAddress", zip: "PropertyZIP", owner: ["Name1", "Name2"], mail: ["Address1", "Address2", "City", "State", "ZIPCode"], mailState: "State", sqft: "SF", yearBuilt: "YearBuilt", value: "TotalAcctValue", saleDate: "SaleDate", salePrice: "SalePrice", use: "OccCode" }, terms: "None posted; copyright line: Tulsa County Assessor. Hosted by INCOG.", checked: "2026-12-21" },
  { id: "mo-st-charles", state: "MO", label: "St. Charles County, MO", layer: "https://maps.sccmo.org/scc_gis/rest/services/appservices/JS_taxinformation/MapServer/2", page: 2e3, where: "PropType LIKE 'SINGLE FAMILY%'", order: "OBJECTID", fields: { id: "Account", address: "SiteAddress", zip: "SitusZip", owner: ["Owner"], mail: ["MailingAddress"], sqft: "TotalArea", yearBuilt: "YearBuilt", value: "TotalMarketValue", saleDate: "SaleDate1", salePrice: "SalePrice1", use: "PropType" }, terms: "None posted; copyright text is empty", checked: "2026-12-21" },
  { id: "mo-jackson", state: "MO", label: "Jackson County, MO (Kansas City)", layer: "https://jcgis.jacksongov.org/arcgis/rest/services/ParcelViewer/ParcelsAscendRelate/MapServer/2", page: 2e3, where: "landuse_cd='1110'", order: "parcel_number", byOffset: true, fields: { id: "parcel_number", address: "situs_address", zip: "situs_zip", owner: ["owner_info"], mail: ["address_compl"], sqft: "tot_sqf_l_area", yearBuilt: "year_built", value: "Market_Value_Total", use: "landuse_cd_descr" }, terms: "None posted", checked: "2026-12-22" },
  { id: "mo-st-louis-county", state: "MO", label: "St. Louis County, MO", layer: "https://maps.stlouisco.com/hosting/rest/services/Maps/AGS_Parcels/MapServer/0", page: 2e3, where: "LUC='110' AND RESQFT>0", order: "OBJECTID", fields: { id: "LOCATOR", address: "PROP_ADD", zip: "PROP_ZIP", owner: ["OWNER_NAME"], mail: ["OWN_ADD", "OWN_CITY", "OWN_STATE", "OWN_ZIP"], mailState: "OWN_STATE", sqft: "RESQFT", yearBuilt: "YEARBLT", value: "TOTAPVAL", use: "LUCODE" }, terms: "None posted on the layer or its ArcGIS item (description, copyright and license blank). The county's other GIS items say: no warranty, validate with the agency before business decisions. The server is behind a firewall that blocks IS NULL / IS NOT NULL in a where clause: don't use them here. No sale price or date on the layer (the county's sales are one parcel at a time on its Revenue site), so leads only. Replaces the Feb 2024 jurisdiction layer; LOCATOR ids are the same, so rows update in place.", checked: "2026-12-27" },
  { id: "al-jefferson", state: "AL", label: "Jefferson County, AL (Birmingham)", layer: "https://jccgis.jccal.org/server/rest/services/Basemap/Parcels/MapServer/0", page: 2e3, where: "Cls='R' AND BLDG_IND='YES'", order: "OBJECTID", fields: { id: "PARCELID", address: "ADDR_APR", zip: "ZIP", owner: ["OWNERNAME"], mail: ["PROP_MAIL", "CITYMAIL", "STATE_Mail", "ZIP_MAIL"], mailState: "STATE_Mail", value: "AssdValue", use: "Cls" }, terms: "None posted; copyright line: Jefferson County Commission, IT Services GIS Division", checked: "2026-12-21" },
  { id: "al-montgomery", state: "AL", label: "Montgomery County, AL (Montgomery)", layer: "https://mgmgis.montgomeryal.gov/arcgis/rest/services/Parcels/FeatureServer/0", page: 2e3, where: "TotalImpValue>0 AND OwnerName IS NOT NULL", order: "OBJECTID", fields: { id: "ParcelNo", address: "PropertyAddr1", zip: "PropertyZip", owner: ["OwnerName", "OwnerName2"], mail: ["MailAddress1", "MailAddress2", "MailCity", "MailState", "MailZip"], mailState: "MailState", value: "TotalValue", use: "AssessmentClass" }, mixed: true, terms: "None posted on the layer or in the City of Montgomery open data catalog (copyright and description blank). Countywide 2026 roll (RecordYear 2026); Alabama class 2 holds rentals and commercial buildings alike, so some leads are commercial. No sale price, size or year built; InstDate is empty.", checked: "2026-12-28" },
  { id: "mo-st-louis-city", state: "MO", label: "St. Louis City, MO", layer: "https://maps8.stlouis-mo.gov/arcgis/rest/services/ASSESSOR/Assessor_Public_Parcels/MapServer/11", page: 2e3, where: "AsrLandUse1 IN (1110,1120,1130,1140)", order: "OBJECTID", fields: { id: "ParcelId", address: "SITEADDR", zip: "ZIP", owner: ["OwnerName", "OwnerName2"], mail: ["OwnerAddr", "OwnerCity", "OwnerState", "OwnerZIP"], mailState: "OwnerState", yearBuilt: "FirstYearBuilt", saleDate: "ResSaleDate", salePrice: "ResSalePrice", use: "AsrLandUse1" }, terms: "None posted; copyright text is empty", checked: "2026-12-21" },
  { id: "al-limestone", state: "AL", label: "Limestone County, AL (Athens, partial)", layer: "https://maps.madisonal.gov/server/rest/services/Development_Dashboard_Base_MIL1/MapServer/2", page: 2e3, where: "TotalImpValue>0", order: "OBJECTID", fields: { id: "ParcelNo", address: "PropertyAddr1", zip: "PropertyZip", owner: ["OwnerName", "OwnerName2"], mail: ["MailAddress1", "MailAddress2", "MailCity", "MailState", "MailZip"], mailState: "MailState", value: "TotalValue", use: "AssessmentClass" }, mixed: true, terms: "None posted that was seen; copyright line not read. Hosted by the City of Madison.", checked: "2026-12-21" },
  { id: "wv-statewide", state: "WV", label: "West Virginia (statewide)", layer: "https://services.wvgis.wvu.edu/arcgis/rest/services/Planning_Cadastre/WV_Parcels/MapServer/11", page: 2e3, where: "LandUseCode IN ('101','102','103','104','107') AND SAMSZip>'2' AND PhysicalNumber>0", order: "ID", fields: { id: "CleanParcelID", address: ["PhysicalNumber", "PhysicalDirection", "PhysicalStreet", "PhysicalSuffix"], zip: "SAMSZip", owner: ["FullOwnerName"], mail: ["FullOwnerAddress"], mailState: "OwnerStateCode", sqft: "StructureArea", yearBuilt: "YearBuilt", value: "TotalAppraisal", use: "LandUse" }, terms: "none posted", checked: "2026-12-21" },
  { id: "nc-statewide", state: "NC", label: "North Carolina (NC OneMap, part of the state)", layer: "https://services.nconemap.gov/secure/rest/services/NC1Map_Parcels/FeatureServer/1", page: 2e3, where: "(cntyname IS NULL OR cntyname<>'Guilford') AND siteadd>'0' AND mstate>'A' AND (szip>'2' OR saddstr>'A') AND improvval>0 AND (UPPER(parusedesc) LIKE '%RESID%' OR UPPER(parusedesc) LIKE '%FAMILY%' OR UPPER(parusedesc) LIKE '%RES/%' OR UPPER(parusedesc) LIKE '%SFD%' OR UPPER(parusedesc) LIKE '%TOWN%HO%' OR UPPER(parusedesc) LIKE '%DUPLEX%' OR UPPER(parusedesc) LIKE 'CONDOMINIUM%' OR UPPER(parusedesc) LIKE '%PATIO HOME%') AND UPPER(parusedesc) NOT LIKE '%VAC%' AND UPPER(parusedesc) NOT LIKE '%COMMON%' AND UPPER(parusedesc) NOT LIKE '%COMMERC%' AND UPPER(parusedesc) NOT LIKE '%MULTI FAM%' AND UPPER(parusedesc) NOT LIKE '%APARTMENT%'", order: "objectid", fields: { id: "nparno", address: "siteadd", zip: "szip", owner: ["ownname", "ownname2"], mail: ["mailadd", "mcity", "mstate", "mzip"], mailState: "mstate", yearBuilt: "structyear", value: "parval", saleDate: "saledate", use: "parusedesc" }, zipFromStreet: { street: ["saddstr", "saddsttyp"], town: "scity", mailZip: "mzip" }, terms: "free to use by anyone without restriction (NC OneMap disclaimer)", checked: "2026-12-21" },
  { id: "va-york", state: "VA", label: "York County, VA (Yorktown, Williamsburg area)", layer: "https://maps.yorkcounty.gov/arcgis/rest/services/AGOservices/Landrecords_Service/MapServer/7", page: 2e3, where: "useCode IN ('SI','TI','WI','XI','DI','LI','MD')", order: "OBJECTID", fields: { id: "GPIN", address: "ADDRESS", zip: "propertyZipCode", owner: ["ownerName"], mail: ["ownerAddress1", "ownerCity", "ownerState", "ownerZip"], mailState: "ownerState", sqft: "livingArea", yearBuilt: "yearBuilt", value: "currTotalVal", saleDate: "transferDate", salePrice: "consideration", use: "useDescription" }, terms: "none posted", checked: "2026-12-21" },
  { id: "sc-greenville", state: "SC", label: "Greenville, SC (city and surrounding area)", layer: "https://citygis.greenvillesc.gov/arcgis/rest/services/AddressSearch/Property/MapServer/3", page: 2500, where: "LANDUSE='1100' AND SQFEET>0", order: "OBJECTID", fields: { id: "PIN", address: ["STRNUM", "LOCATE"], owner: ["OWNAM1", "OWNAM2"], mail: ["STREET", "CITY", "STATE", "ZIP5"], mailState: "STATE", sqft: "SQFEET", value: "FAIRMKTVAL", saleDate: "DEEDTE", salePrice: "SLPRICE", use: "LANDUSE" }, zipFromStreet: { street: ["LOCATE"], town: "DIST", mailZip: "ZIP5" }, terms: "none posted", checked: "2026-12-21" },
  { id: "md-statewide", state: "MD", label: "Maryland (statewide, SDAT parcel points; Baltimore City leads come from its own roll)", layer: "https://mdgeodata.md.gov/imap/rest/services/PlanningCadastre/MD_PropertyData/MapServer/0", page: 2e3, location: "point", where: "LU = 'R' AND SQFTSTRC > 0", leadsWhere: "ACCTID NOT LIKE '03%'", order: "OBJECTID", fields: { id: "ACCTID", address: "ADDRESS", zip: "ZIPCODE", mail: ["OWNADD1", "OWNADD2", "OWNCITY", "OWNSTATE", "OWNERZIP"], mailState: "OWNSTATE", sqft: "SQFTSTRC", yearBuilt: "YEARBLT", value: "NFMTTLVL", saleDate: "TRADATE", salePrice: "CONSIDR1", use: "DESCLU" }, terms: "None posted on the layer. Copyright: MD iMAP, SDAT, MDP.", checked: "2026-12-21" },
  { id: "md-baltimore-city", state: "MD", label: "Baltimore City, MD (city real property roll, with owner names)", layer: "https://baltegis.baltimorecity.gov/mapping/rest/services/CityView/RealProperty_OB/FeatureServer/0", page: 2e3, where: "USEGROUP = 'R' AND STRUCTAREA > 0 AND OWNER_1 IS NOT NULL", order: "OBJECTID", fields: { id: "BLOCKLOT", address: "FULLADDR", zip: "ZIP_CODE", owner: ["OWNER_1", "OWNER_2"], mail: ["MAILTOADD"], mailStateCommas: true, sqft: "STRUCTAREA", yearBuilt: "YEAR_BUILD", value: "FULLCASH", saleDate: "SALEDATE", saleDateMDY: true, salePrice: "SALEPRIC", use: "USEGROUP" }, terms: "Open Baltimore, Creative Commons Attribution 3.0 (credit Baltimore City); updated weekly. Sales stay in md-statewide-sales, so this entry is leads only.", checked: "2026-12-26" },
  { id: "ct-statewide", state: "CT", label: "Connecticut (statewide, 2026 parcels and CAMA)", layer: "https://services3.arcgis.com/3FL1kr7L4LvwA2Kb/arcgis/rest/services/Connecticut_CAMA_and_Parcel_Layer/FeatureServer/0", page: 2e3, where: "State_Use LIKE '10%' AND State_Use NOT LIKE '102%' AND Living_Area > 0", order: "OBJECTID", fields: { id: "CAMA_Link", address: "Location", zip: "ZIP_CODE", owner: ["Owner", "Co_Owner"], mail: ["Mailing_Address", "Mailing_City", "Mailing_State"], mailState: "Mailing_State", sqft: "Living_Area", yearBuilt: "AYB", saleDate: "Sale_Date", salePrice: "Sale_Price", priorSaleDate: "Prior_Sale_Date", priorSalePrice: "Prior_Sale_Price", use: "State_Use_Description" }, location: "centroid", terms: "None on the layer. The state's 2025 edition is CC0 (public domain) on data.gov; not confirmed for this 2026 edition.", checked: "2026-12-21" },
  { id: "dc-washington", state: "DC", label: "Washington, DC (Owner Polygons)", layer: "https://maps2.dcgis.dc.gov/dcgis/rest/services/DCGIS_DATA/Property_and_Land/MapServer/40", page: 2e3, where: "USECODE IN ('011','012','013')", order: "OBJECTID", fields: { id: "SSL", address: "PREMISEADD", owner: ["OWNERNAME"], mail: ["ADDRESS1", "ADDRESS2", "CITYSTZIP"], value: "ASSESSMENT", saleDate: "SALEDATE", salePrice: "SALEPRICE", use: "USECODE" }, terms: "None posted. Copyright: District of Columbia.", checked: "2026-12-21" },
  { id: "ny-statewide", state: "NY", label: "New York (participating counties outside NYC, tax parcel centroids)", layer: "https://nysgeohub.ny.gov/arcgis/rest/services/Parcels/NYS_Tax_Parcel_Centroid_Points/MapServer/0", page: 2e3, where: "PROP_CLASS IN ('210','215','220','230') AND MAIL_STATE IS NOT NULL", order: "OBJECTID", fields: { id: "SWIS_SBL_ID", address: "PARCEL_ADDR", zip: "LOC_ZIP", owner: ["PRIMARY_OWNER"], mail: ["MAIL_ADDR", "PO_BOX", "MAIL_CITY", "MAIL_STATE", "MAIL_ZIP"], mailState: "MAIL_STATE", sqft: "SQFT_LIVING", yearBuilt: "YR_BLT", value: "FULL_MARKET_VAL", use: "PROP_CLASS" }, zipFromStreet: { street: ["LOC_STREET"], town: "SWIS", mailZip: "MAIL_ZIP" }, terms: "No license posted; the layer says it 'is available to the public', as is. Counties that did not authorize redistribution are left out of it.", checked: "2026-12-21" },
  { id: "co-statewide", state: "CO", label: "Colorado (state parcel composite)", layer: "https://gis.colorado.gov/Public/rest/services/Address_and_Parcel/Colorado_Public_Parcels/MapServer/0", page: 1e3, where: "sitAddZip LIKE '8%' AND (landUseDsc LIKE 'Res%' OR landUseDsc LIKE 'S%F%')", order: "OBJECTID", fields: { id: "parcel_id", address: "situsAdd", zip: "sitAddZip", owner: ["owner", "owner2"], mail: ["ownerAdd", "ownAddCty", "ownAddStt", "ownAddZip"], mailState: "ownAddStt", value: "apprValTot", saleDate: "saleDate", salePrice: "salePrice", use: "landUseDsc" }, terms: "none posted (layer copyright and description are empty)", checked: "2026-12-21" },
  { id: "nv-washoe", state: "NV", label: "Washoe County, NV (Reno, Sparks)", layer: "https://gisenterprise.washoecounty.gov/server/rest/services/WashoeGIS/Parcels/MapServer/0", page: 2e3, where: "LAND_USE IN ('200','210')", order: "OBJECTID", fields: { id: "PIN", address: "FullAddress", zip: "SITUSZIP", owner: ["FIRSTNAME", "LASTNAME"], mail: ["MAILING1", "MAILING2", "MAILCITY", "MAILSTATE", "MAILZIP"], mailState: "MAILSTATE", sqft: "SQFEET", yearBuilt: "YEARBLT", value: "TOTALAPR", saleDate: "SALEDATE", salePrice: "SALEPRICE", use: "LAND_USE", ownerParts: true }, terms: "none posted; copyright line: Washoe County GIS, Washoe County Assessor's Office", checked: "2026-12-21" },
  { id: "az-pima", state: "AZ", label: "Pima County, AZ (Tucson)", layer: "https://gis.tucsonaz.gov/arcgis/rest/services/IT/ZoomTucson/MapServer/32", page: 2e3, where: "PARCEL_USE LIKE '01%'", order: "OBJECTID", fields: { id: "PARCEL", address: "SITE_ADDRESS", zip: "SITE_ZIP", owner: ["MAIL1"], mail: ["ADDRESS", "CITY", "STATE_PROVINCE", "POSTAL_CODE"], mailState: "STATE_PROVINCE", value: "FCV", use: "USE_DESC" }, terms: "none posted (copyright empty); description says maintained daily by Pima County GIS, hosted by the City of Tucson", checked: "2026-12-21" },
  { id: "nv-clark", state: "NV", label: "Clark County, NV (Las Vegas, Henderson)", layer: "https://services1.arcgis.com/F1v0ufATbBQScMtY/ArcGIS/rest/services/CC_PARCELS_SHP/FeatureServer/1", page: 2e3, where: "LUCODE = '110'", order: "OBJECTID_1", fields: { id: "PARCEL", address: ["STRNO", "STRDIR", "STRNAME", "STRTYPE"], zip: "ZIP", owner: ["OWNER"], mail: ["ADDRESS1", "ADDRESS2", "ADDRESS3", "ADDRESS4", "ADDRESS5"], yearBuilt: "CONSTYR", saleDate: "SALEDATE", salePrice: "SALEPRICE", use: "LUCODE" }, terms: "none posted (layer copyright and description are empty)", checked: "2026-12-21" },
  { id: "nm-bernalillo", state: "NM", label: "Bernalillo County, NM (Albuquerque)", layer: "https://abqgis01.cabq.gov/arcgis/rest/services/agis/BaseMapLayers/MapServer/5", page: 2e3, where: "PROPCLASS='R' AND IMPTVALUE>0", order: "OBJECTID", fields: { id: "UPC", address: "SITUSADD", zip: "SITUSZIP", owner: ["OWNER"], mail: ["OWNADD", "OWNADD2"], mailState: "OWNSTATE", value: "TOTVALUE", use: "PROPCLASS" }, terms: "none posted; copyright line: Bernalillo County Assessor", checked: "2026-12-21" },
  { id: "mt-statewide", state: "MT", label: "Montana (statewide cadastral)", layer: "https://gis.dnrc.mt.gov/arcgis/rest/services/DNRALL/Cadastral/MapServer/0", page: 2e3, where: "PropType IN ('Improved Property','Condominium','Townhouse')", order: "OBJECTID", fields: { id: "PARCELID", address: ["AddressLine1", "CityStateZip"], owner: ["OwnerName"], mail: ["OwnerAddress1", "OwnerAddress2", "OwnerCity", "OwnerState", "OwnerZipCode"], mailState: "OwnerState", value: "TotalValue", use: "PropType" }, terms: "none posted", checked: "2026-12-21" },
  { id: "or-jackson", state: "OR", label: "Jackson County, OR (Medford)", layer: "https://jcportal.jacksoncountyor.gov/server/rest/services/Property/Taxlots2/MapServer/1", page: 2e3, where: "PROPCLASS IN ('101','102','109','401','409')", order: "OBJECTID", fields: { id: "ACCOUNT", address: "SITEADD", owner: ["FEEOWNER"], mail: ["ADDRESS1", "ADDRESS2", "CITY", "STATE", "ZIPCODE"], mailState: "STATE", value: "ASSESSEDVALUE", use: "PROPCLASS" }, zipFromStreet: { street: ["STREETNAME"], town: "TAXCODE", mailZip: "ZIPCODE" }, terms: "none posted", checked: "2026-12-21" },
  { id: "ma-statewide", state: "MA", label: "Massachusetts (statewide, MassGIS)", layer: "https://services1.arcgis.com/hGdibHYSPO59RG1h/arcgis/rest/services/Massachusetts_Property_Tax_Parcels/FeatureServer/0", page: 2e3, where: "USE_CODE LIKE '101%' OR USE_CODE LIKE '104%' OR USE_CODE LIKE '105%' OR USE_CODE LIKE '109%'", order: "OBJECTID", fields: { id: "LOC_ID", address: "SITE_ADDR", zip: "ZIP", owner: ["OWNER1"], mail: ["OWN_ADDR", "OWN_CITY", "OWN_STATE", "OWN_ZIP"], mailState: "OWN_STATE", sqft: "RES_AREA", yearBuilt: "YEAR_BUILT", value: "TOTAL_VAL", saleDate: "LS_DATE", salePrice: "LS_PRICE", use: "USE_DESC" }, location: "centroid", terms: "None posted. Copyright: Commonwealth of Massachusetts Bureau of Geographic Information (MassGIS). MassGIS calls the assessing data an 'as is' copy and not an au", checked: "2026-12-21" },
  // Dec 27, 2026: the states that had no leads (Elijah: leads in every state before launch)
  { id: "ms-west", state: "MS", label: "Mississippi, west half of the state (county assessors' rolls compiled by MDEQ, August 2024)", layer: "https://gis.mississippi.edu/server/rest/services/Cadastral/MS_Parcels_August_2024/MapServer/1", page: 2e3, noCount: true, where: "SITEADD>'1' AND MSTATE1>'A' AND IMPVAL1>0", order: "FID", fields: { id: "PARNO", idScope: "CNTYNAME", address: "SITEADD", zip: "SZIP", owner: ["OWNNAME"], mail: ["MAILADD1", "MCITY1", "MSTATE1", "MZIP1"], mailState: "MSTATE1", value: "TOTVAL" }, mixed: true, terms: "None posted beyond credit (each county's tax assessor, Tristate Consulting, TabMap, Spatial Net, Sanders and Associates; hosted by MARIS). Rolls are from 2024, so some owners have changed. No land-use column: some leads are commercial.", checked: "2026-12-27" },
  { id: "ms-east", state: "MS", label: "Mississippi, east half of the state (county assessors' rolls compiled by MDEQ, August 2024)", layer: "https://gis.mississippi.edu/server/rest/services/Cadastral/MS_Parcels_August_2024/MapServer/2", page: 2e3, noCount: true, where: "SITEADD>'1' AND MSTATE1>'A' AND IMPVAL1>0", order: "FID", fields: { id: "PARNO", idScope: "CNTYNAME", address: "SITEADD", zip: "SZIP", owner: ["OWNNAME"], mail: ["MAILADD1", "MCITY1", "MSTATE1", "MZIP1"], mailState: "MSTATE1", value: "TOTVAL" }, mixed: true, terms: "None posted beyond credit (each county's tax assessor, Tristate Consulting, TabMap, Spatial Net, Sanders and Associates; hosted by MARIS). Rolls are from 2024, so some owners have changed. No land-use column: some leads are commercial.", checked: "2026-12-27" },
  { id: "ak-anchorage", state: "AK", label: "Municipality of Anchorage, AK", layer: "https://services2.arcgis.com/Ce3DhLRthdwbHlfF/ArcGIS/rest/services/PropertyInformation_Hosted/FeatureServer/0", page: 2e3, where: "Property_Type IN ('RESIDENTIAL','CONDO') AND Appraised_Building_Value>0", order: "OBJECTID", fields: { id: "Parcel_ID", address: "Parcel_Address", zip: "GIS_Site_Zipcode", owner: ["Owner_Name"], mail: ["Owner_Address", "Owner_City", "Owner_State", "Owner_Zip"], mailState: "Owner_State", yearBuilt: "YearBuilt", value: "Appraised_Total_Value", saleDate: "Deed_Date", use: "Land_Use" }, terms: "None posted.", checked: "2026-12-27" },
  { id: "id-statewide", state: "ID", label: "Idaho public parcels (13 counties that share them with the state)", layer: "https://services1.arcgis.com/CNPdEkvnGl65jCX8/arcgis/rest/services/Public_Idaho_Parcels_/FeatureServer/0", page: 2e3, where: "SITE_ADD>'0' AND MAIL_STATE>'A' AND VAL_IMPVTS>0", order: "OBJECTID", fields: { id: "PARCEL_ID", idScope: "County", address: "SITE_ADD", zip: "SITE_ZIP", owner: ["OWNER1", "OWNER2"], mail: ["MAIL_ADD1", "MAIL_ADD2", "MAIL_CITY", "MAIL_STATE", "MAIL_ZIP"], mailState: "MAIL_STATE", value: "VAL_TOTAL" }, mixed: true, zipFromStreet: { street: ["SITE_ADD"], town: "County", mailZip: "MAIL_ZIP", withNumber: true }, terms: "None posted (published by the State of Idaho as its public parcel layer). No land-use names: some leads are commercial.", checked: "2026-12-27" },
  { id: "la-east-baton-rouge", state: "LA", label: "East Baton Rouge Parish (Baton Rouge), LA", layer: "https://services.arcgis.com/KYvXadMcgf0K1EzK/arcgis/rest/services/Tax_Parcels_2026/FeatureServer/0", page: 2e3, where: "PHYSICAL_ADDRESS>'0' AND STATUS<>'EX'", order: "ID", fields: { id: "ASSESSMENT_NUM", address: "PHYSICAL_ADDRESS", owner: ["OWNER"], mail: ["OWNER_ADDRESS", "OWNER_CITY_STATE_ZIP"], value: "SUM_FAIR_MARKET_VALUE" }, mixed: true, zipFromStreet: { street: ["PHYSICAL_ADDRESS"], town: "WARD_SECTION", mailZip: "OWNER_CITY_STATE_ZIP", withNumber: true }, terms: "None posted. No land-use column: some leads are land or commercial.", checked: "2026-12-27" },
  { id: "ks-butler", state: "KS", label: "Butler County (Wichita's east side), KS", layer: "https://ww1.bucoks.com/bucogis1/rest/services/PublicOutreach/Parcels_Data_BldgLL_Condos_v2/FeatureServer/0", page: 2e3, where: "Class='R' AND Situs_No>'0'", order: "FID", fields: { id: "PropertyNu", address: ["Situs_No", "Situs_Dir", "Situs_St", "Situs_Type", "Situs_Sfx"], zip: "Situs_Zip", owner: ["Owner"], mail: ["Mail_Add1", "Mail_Add2", "Mail_City", "Mail_St", "Mail_Zip"], mailState: "Mail_St", use: "Class" }, terms: "None posted.", checked: "2026-12-27" },
  { id: "ky-campbell", state: "KY", label: "Campbell County (Newport, Cincinnati's south side), KY", layer: "https://maps.linkgis.org/server/rest/services/Parcel_QueryOnly/MapServer/0", page: 2e3, where: "PROPERTY_CLASS='RESIDENTIAL' AND IMPROVEMENT_VALUE>0", order: "OBJECTID", fields: { id: "PIDN", address: "LOC_ADD", zip: "PROPERTY_LOCATION_ZIP", owner: ["OWNER_NAME_1", "OWNER_NAME_2"], mail: ["OWNER_ADDRESS_1", "OWNER_ADDRESS_2", "OWNER_CITY", "OWNER_STATE", "OWNER_ZIP_CODE"], mailState: "OWNER_STATE", value: "TOTAL_ASSESSMENT", saleDate: "SALE_DATE", salePrice: "SALE_PRICE", use: "LAND_USE" }, terms: "None posted (credit: LINK-GIS, Planning and Development Services of Kenton County, Campbell County PVA).", checked: "2026-12-27" },
  { id: "ky-kenton", state: "KY", label: "Kenton County (Covington), KY", layer: "https://maps.linkgis.org/server/rest/services/Parcel_QueryOnly/MapServer/1", page: 2e3, where: "CLASS_TEXT='Residential' AND LANDUSE_TE<>'VACANT LAND'", order: "OBJECTID", fields: { id: "PIDN", address: "ADDRESS", owner: ["OWNER", "OWNER2"], mail: ["MAIL_ADD", "MAIL_ADD2", "MAIL_CITY", "MAIL_ST", "MAIL_ZIP"], mailState: "MAIL_ST", use: "LANDUSE_TE" }, zipFromStreet: { street: ["STREET", "SUFFIX"], town: "CITY_TEXT", mailZip: "MAIL_ZIP" }, terms: "None posted (LINK-GIS server).", checked: "2026-12-27" },
  { id: "ar-fayetteville", state: "AR", label: "Fayetteville, Springdale and nearby (Washington County), AR", layer: "https://maps.fayetteville-ar.gov/server/rest/services/Public_Notification/MapServer/0", page: 2e3, where: "HOMESTEAD='No' AND SITEADDRESS>'0'", order: "OBJECTID", fields: { id: "PARCELID", address: "SITEADDRESS", zip: "SITEZIP5", owner: ["OWNERNME1"], mail: ["PSTLADDRESS", "PSTLCITY", "PSTLSTATE", "PSTLZIP5"], mailState: "PSTLSTATE" }, mixed: true, terms: "None posted (credit: City of Fayetteville, AR). Homes with a homestead credit are left out. No land-use column: some leads are land or commercial.", checked: "2026-12-27" },
  { id: "de-kent", state: "DE", label: "Kent County (Dover), DE", layer: "https://gis.kentcountyde.gov/server/rest/services/Parcels/Parcels/FeatureServer/0", page: 2e3, where: "PropertyUse IN ('Single Family Dwelling','Multi Family Dwelling','Mobile Home') AND IMPROVE>0", order: "OBJECTID", fields: { id: "Name", address: "LOCATION", owner: ["OWNERNAME", "SECONDARYOWNER"], mail: ["MAILINGADDRESS", "MAILINGADDRESS2", "OWNERCITY", "OWNERSTATE", "OWNERZIP"], mailState: "OWNERSTATE", yearBuilt: "YearBuilt", value: "TOTALASSESSMENT", use: "PropertyUse" }, zipFromStreet: { street: ["LOCATION"], town: "Combine", mailZip: "OWNERZIP", withNumber: true }, terms: "None posted.", checked: "2026-12-27" },
  { id: "me-portland", state: "ME", label: "Portland, ME", layer: "https://gis.portlandmaine.gov/maps/rest/services/planningCadastre/Tax_Parcels/FeatureServer/11", page: 2e3, where: "LAND_USE IN ('SINGLE FAMILY','CONDOMINIUMS','TWO FAMILY','THREE FAMILY','FOUR FAMILY','SEASONAL') AND ST_NUM>'0'", order: "OBJECTID", fields: { id: "IAS_PARCEL_ID", address: ["ST_NUM", "ST_NAME"], owner: ["OWN"], mail: ["OWN_ADDR", "OWN_CITY", "OWN_ST", "OWN_ZIP"], mailState: "OWN_ST", yearBuilt: "YRBLT", use: "LAND_USE" }, zipFromStreet: { street: ["ST_NAME"], town: "TYPE", mailZip: "OWN_ZIP" }, terms: "None posted.", checked: "2026-12-27" },
  { id: "me-bangor", state: "ME", label: "Bangor, ME", layer: "https://mapping.bangormaine.gov/server/rest/services/ParcelViewer/Parcels/FeatureServer/2", page: 2e3, where: "LAND_TYPE='Residential' AND VALUE_BLDG>0", order: "OBJECTID", fields: { id: "MAP_LOT", address: "PROP_LOC", owner: ["OWNER", "OWNER2"], mail: ["OWN_ADD1", "OWN_ADD2"], sqft: "RES_SF", yearBuilt: "RES_YR_BLT", value: "VALUE_TOT", saleDate: "SALE_DATE", salePrice: "SALE_PRICE", use: "BLDG_TYPE" }, zipFromStreet: { street: ["PROP_LOC"], town: "LAND_TYPE", mailZip: "OWN_ADD2", withNumber: true }, terms: "None posted.", checked: "2026-12-27" },
  { id: "ri-cranston", state: "RI", label: "Cranston, RI", layer: "https://arcgisserver.cranstonri.org/arcgis/rest/services/Parcels/FeatureServer/54", page: 2e3, where: "CAMAExtract_StateUse IN ('01','02','23') AND CAMAExtract_LivingArea>0", order: "OBJECTID", fields: { id: "CAMAExtract_PropID", address: "CAMAExtract_ParcAddress", owner: ["CAMAExtract_Owner1", "CAMAExtract_Owner2"], mail: ["CAMAExtract_OwnerAddress", "CAMAExtract_OwnerCity", "CAMAExtract_OwnerState", "CAMAExtract_OwnerZip"], mailState: "CAMAExtract_OwnerState", sqft: "CAMAExtract_LivingArea", yearBuilt: "CAMAExtract_YearBuilt", value: "CAMAExtract_AssessedValueTotal", saleDate: "CAMAExtract_LastSaleDate", salePrice: "CAMAExtract_LastSalePrice", use: "CAMAExtract_MuniUseCodeDesc" }, zipFromStreet: { street: ["CAMAExtract_ParcAddress"], town: "Parcels_MuniName", mailZip: "CAMAExtract_OwnerZip", withNumber: true }, terms: "None posted.", checked: "2026-12-27" },
  { id: "ut-millcreek", state: "UT", label: "Millcreek (Salt Lake County), UT", layer: "https://services9.arcgis.com/XRrSFvEwSsReIxuA/arcgis/rest/services/Millcreek_Parcels/FeatureServer/0", page: 2e3, where: "lot_use='R' AND abv_grnd_sf>0", order: "OBJECTID", fields: { id: "parcel_id", address: "prop_location", zip: "prop_zip", owner: ["own_name"], mail: ["own_addr", "own_citystate", "own_zip"], sqft: "abv_grnd_sf", yearBuilt: "year_built", value: "total_full_mkt", use: "property_type" }, terms: "None posted (credit: Salt Lake County Recorder's Office; Millcreek).", checked: "2026-12-27" },
  { id: "ut-tooele", state: "UT", label: "Tooele County, UT", layer: "https://tcgisws.tooeleco.gov/server/rest/services/Parcels/MapServer/0", page: 1e3, where: "YEARBUILT>'0' AND SitusAddress>'1' AND CONFIDENTIAL=0", order: "OBJECTID", fields: { id: "PARCELNUMBER", address: "SitusAddress", owner: ["PrimaryOwnerName"], mail: ["MailToAdd1", "MailToAdd2", "MailToCity", "MailToState", "MailToZip"], mailState: "MailToState", yearBuilt: "YEARBUILT", value: "TotalMarket" }, mixed: true, zipFromStreet: { street: ["StreetName"], town: "CITY", mailZip: "MailToZip" }, terms: "None posted. Rows the county marks confidential are filtered out at the server. No land-use column: some leads are commercial.", checked: "2026-12-27" },
  { id: "nh-keene", state: "NH", label: "Keene, NH (assessing data, January 2025)", layer: "https://services2.arcgis.com/QKs1u1Zs6RQO4G4r/arcgis/rest/services/AxisParcels1_23_25/FeatureServer/0", page: 2e3, where: "Land_Use_C IN ('101','1010','102','1020','103','1030','104','1040','105','1050')", order: "OBJECTID", fields: { id: "CamaFullNu", address: "LOCATION", owner: ["OWNER_NAME"], mail: ["MAILING_AD", "CITY", "STATE", "ZIP"], mailState: "STATE", value: "TOTAL_ASSE", saleDate: "SALE_DATE", use: "Land_Use_D" }, zipFromStreet: { street: ["LOCATION"], town: "MUNICIP", mailZip: "ZIP", withNumber: true }, terms: "None posted. A dated copy: a newer one will have a new name.", checked: "2026-12-27" },
  { id: "ca-murrieta", state: "CA", label: "Murrieta (Riverside County), CA", layer: "https://services8.arcgis.com/EezLLt1gRjomqb1n/arcgis/rest/services/City_Parcels_Sept2026/FeatureServer/15", page: 2e3, where: "CLASS_CODE IN ('Single Family Dwelling','Condo or PUD','SFD with Secondary Unit(s)','Fourplex','MH on Foundation (MF)') AND STRUCTURES>0", order: "OBJECTID", fields: { id: "APN", address: "SITUS_STREET", zip: "ZIP_CODE", owner: ["PRIMARY_OWNER"], mail: ["MAIL_STREET", "MAIL_CITY"], use: "CLASS_CODE" }, terms: "None posted (credit: RCIT). A dated copy the city replaces a few times a year under a new name: check the name when it stops answering.", checked: "2026-12-27" }
];

// packages/engine/src/sources/arcCounties.ts
var text = (v) => String(v ?? "").replace(/\s+/g, " ").trim();
var num8 = (v) => {
  const n2 = Number(v);
  return Number.isFinite(n2) && n2 > 0 ? n2 : null;
};
var STATES = { ALABAMA: "AL", ALASKA: "AK", ARIZONA: "AZ", ARKANSAS: "AR", CALIFORNIA: "CA", COLORADO: "CO", CONNECTICUT: "CT", DELAWARE: "DE", "DISTRICT OF COLUMBIA": "DC", FLORIDA: "FL", GEORGIA: "GA", HAWAII: "HI", IDAHO: "ID", ILLINOIS: "IL", INDIANA: "IN", IOWA: "IA", KANSAS: "KS", KENTUCKY: "KY", LOUISIANA: "LA", MAINE: "ME", MARYLAND: "MD", MASSACHUSETTS: "MA", MICHIGAN: "MI", MINNESOTA: "MN", MISSISSIPPI: "MS", MISSOURI: "MO", MONTANA: "MT", NEBRASKA: "NE", NEVADA: "NV", "NEW HAMPSHIRE": "NH", "NEW JERSEY": "NJ", "NEW MEXICO": "NM", "NEW YORK": "NY", "NORTH CAROLINA": "NC", "NORTH DAKOTA": "ND", OHIO: "OH", OKLAHOMA: "OK", OREGON: "OR", PENNSYLVANIA: "PA", "RHODE ISLAND": "RI", "SOUTH CAROLINA": "SC", "SOUTH DAKOTA": "SD", TENNESSEE: "TN", TEXAS: "TX", UTAH: "UT", VERMONT: "VT", VIRGINIA: "VA", WASHINGTON: "WA", "WEST VIRGINIA": "WV", WISCONSIN: "WI", WYOMING: "WY" };
var TAX_SERVICE = /\bPO BOX 9202\b.*\bCOPPELL\b|\b901 CORPORATE CENTER DR\b.*\bPOMONA\b|\b3001 HACKBERRY R(?:OA)?D\b.*\bIRVING\b/;
function stateOfMailing(mailing) {
  return text(mailing).toUpperCase().match(/\b([A-Z]{2})[ ,]+\d{5}(?:[- ]?\d{4})?$/)?.[1] ?? null;
}
var STATE_CODES2 = /* @__PURE__ */ new Set([...Object.values(STATES), "PR", "VI", "GU"]);
function stateAfterCity(mailing) {
  const st = text(mailing).toUpperCase().match(/,\s*([A-Z]{2})\s*,\s*\d{5}(?:[- ]?\d{4})?$/)?.[1];
  return st && STATE_CODES2.has(st) ? st : null;
}
function dayOf(v, today = /* @__PURE__ */ new Date()) {
  if (v == null || v === "") return null;
  const s = text(v);
  const ymd = s.match(/^((?:19|20)\d\d)(\d\d)(\d\d)$/);
  if (!ymd && typeof v !== "number" && !/(?:19|20)\d\d/.test(s)) return null;
  const t = ymd ? Date.parse(`${ymd[1]}-${ymd[2]}-${ymd[3]}`) : typeof v === "number" ? v : Date.parse(s);
  if (!Number.isFinite(t)) return null;
  const d = new Date(t);
  if (d.getUTCFullYear() <= 1900 || t === 0 || d > today) return null;
  return d.toISOString().slice(0, 10);
}
function yymmdd(v, today = /* @__PURE__ */ new Date()) {
  const m = text(v).padStart(6, "0").match(/^(\d\d)(\d\d)(\d\d)$/);
  if (!m || m[2] === "00" || m[3] === "00") return null;
  return dayOf(`${Number(m[1]) > today.getUTCFullYear() % 100 ? 19 : 20}${m[1]}${m[2]}${m[3]}`, today);
}
function mmddyyyy(v, today = /* @__PURE__ */ new Date()) {
  const m = text(v).match(/^(\d\d)(\d\d)((?:19|20)\d\d)$/);
  if (!m || Number(m[1]) < 1 || Number(m[1]) > 12 || Number(m[2]) < 1 || Number(m[2]) > 31) return null;
  const iso7 = dayOf(`${m[3]}${m[1]}${m[2]}`, today);
  return iso7 && iso7.slice(5) === `${m[1]}-${m[2]}` ? iso7 : null;
}
var saleDayOf = (f, v, today = /* @__PURE__ */ new Date()) => f.saleDateYYMMDD ? yymmdd(v, today) : f.saleDateMDY ? mmddyyyy(v, today) : dayOf(v, today);
function arcCountyPageUrl(c, afterId, forSales = false) {
  const f = c.fields;
  const filter = [c.where, forSales ? void 0 : c.leadsWhere].filter(Boolean).map((w) => `(${w})`).join(" AND ");
  const where = forSales && c.location ? c.location === "point" ? { returnGeometry: "true", outSR: "4326" } : { returnGeometry: "false", returnCentroid: "true", outSR: "4326" } : { returnGeometry: "false" };
  const cols = [c.order, f.id, f.idScope, f.address, f.zip, f.owner, f.mail, f.mailState, f.sqft, f.yearBuilt, f.value, f.saleDate, f.salePrice, ...forSales ? [f.priorSaleDate, f.priorSalePrice] : [], f.use, c.residential?.field, c.optOut, c.zipFromStreet?.street, c.zipFromStreet?.town, c.zipFromStreet?.mailZip].flat().filter(Boolean);
  const p = new URLSearchParams({
    where: c.byOffset ? c.leadsWhere && !forSales ? filter : c.where || "1=1" : `${filter ? `${filter} AND ` : ""}${c.order} > ${afterId}`,
    ...c.byOffset ? { resultOffset: String(afterId) } : {},
    outFields: [...new Set(cols)].join(","),
    ...where,
    orderByFields: c.order,
    ...c.noCount ? {} : { resultRecordCount: String(c.page) },
    f: "json"
  });
  return `${c.layer}/query?${p}`;
}
function arcCountyParcel(c, a, streetZips) {
  const f = c.fields;
  const get = (k) => k ? text(a[k]) : "";
  if (c.residential && !new RegExp(c.residential.match, "i").test(get(c.residential.field))) return null;
  if (get(c.optOut)) return null;
  const id = get(f.id) && [get(f.idScope), get(f.id)].filter(Boolean).join("|");
  const address = [f.address].flat().map(get).filter(Boolean).join(" ").replace(/^0+(?=[1-9]\d*\s)/, "");
  const zip = (f.zip ? get(f.zip) : address).match(f.zip ? /^\d{5}/ : /\b\d{5}(?=(?:-\d{4})?$)/)?.[0] ?? streetZips?.get(streetKey(c, a)) ?? "";
  if (!id || !address || !zip || zip === "00000") return null;
  const names = [...new Set((f.owner ?? []).map(get).filter(Boolean))].join(f.ownerParts ? " " : " & ");
  if (f.owner && !names) return null;
  const mailing = f.mail.map(get).filter(Boolean).join(", ");
  const st = get(f.mailState).toUpperCase();
  const sqft = num8(a[f.sqft ?? ""]);
  return {
    parcelId: id,
    address,
    zip,
    owner: names || NO_OWNER_NAME,
    careOf: null,
    mailing: mailing || null,
    ownerState: /^[A-Z]{2}$/.test(st) ? st : STATES[st] ?? (f.mailStateCommas ? stateAfterCity(mailing) : stateOfMailing(mailing)),
    // a layer with no land-use column can't say the parcel is a house, so its class stays blank
    propertyClass: !c.mixed && (c.where || c.residential) ? "RESIDENTIAL" : "",
    use: get(f.use) || null,
    zoning: null,
    improved: sqft != null || !!num8(a[f.yearBuilt ?? ""]),
    acres: 0,
    assessed: num8(a[f.value ?? ""]) ?? 0,
    landValue: 0,
    taxable: true,
    lastSaleDate: f.saleDate ? saleDayOf(f, a[f.saleDate]) : null,
    lastSalePrice: num8(a[f.salePrice ?? ""]),
    floodZone: null,
    historicDistrict: null,
    nez: null,
    relatedParcelId: null,
    lat: null,
    lng: null,
    market: c.id,
    marketState: c.state,
    yearBuilt: num8(a[f.yearBuilt ?? ""]),
    ...f.sqft ? { livingSqft: sqft ?? 0 } : {}
  };
}
var SHARED_ADDRESS_OWNERS = 20;
function serviceAddresses(parcels) {
  const who = /* @__PURE__ */ new Map();
  for (const p of parcels) {
    if (!p.mailing) continue;
    const s = who.get(p.mailing) ?? /* @__PURE__ */ new Set();
    s.add(p.owner === NO_OWNER_NAME ? p.parcelId : p.owner);
    who.set(p.mailing, s);
  }
  return new Set([...who].filter(([, s]) => s.size >= SHARED_ADDRESS_OWNERS).map(([m]) => m));
}
var streetKey = (c, a) => {
  const z = c.zipFromStreet;
  if (!z) return "";
  let street = z.street.map((k) => text(a[k]).toUpperCase()).filter(Boolean).join(" ");
  if (z.withNumber) street = street.replace(/^\d+[A-Z]?(?:-\d+)?\s+/, "");
  const town = text(a[z.town]).toUpperCase();
  return street && town ? `${street}|${town}` : "";
};
function streetZipsOf(c, rows) {
  const out = /* @__PURE__ */ new Map();
  if (!c.zipFromStreet) return out;
  const seen = /* @__PURE__ */ new Map();
  for (const a of rows) {
    const zip = text(a[c.zipFromStreet.mailZip]).match(/^\d{5}|\b\d{5}(?=(?:[- ]?\d{4})?$)/)?.[0];
    const mail = text(a[c.fields.mail[0]]);
    const site = [c.fields.address].flat().map((k2) => text(a[k2])).filter(Boolean).join(" ");
    if (!zip || !/^\d/.test(mail) || !/^\d/.test(site) || !mailsToHouse(mail, site)) continue;
    const k = streetKey(c, a);
    if (!k) continue;
    const m = seen.get(k) ?? /* @__PURE__ */ new Map();
    m.set(zip, (m.get(zip) ?? 0) + 1);
    seen.set(k, m);
  }
  for (const [k, m] of seen) {
    const [zip, n2] = [...m].sort((x, y) => y[1] - x[1])[0];
    if (n2 / [...m.values()].reduce((x, y) => x + y, 0) >= 0.9) out.set(k, zip);
  }
  return out;
}
function arcCountyLeads(c, rows, today = /* @__PURE__ */ new Date()) {
  const all = /* @__PURE__ */ new Map();
  const zips2 = streetZipsOf(c, rows);
  for (const a of rows) {
    const p = arcCountyParcel(c, a, zips2);
    if (p && !all.has(p.parcelId)) all.set(p.parcelId, p);
  }
  const service = serviceAddresses([...all.values()]);
  const keep = marketLeads([...all.values()].filter((p) => !service.has(p.mailing ?? "") && !TAX_SERVICE.test((p.mailing ?? "").toUpperCase())).map((p) => ({ ...p, marketState: p.marketState ?? null, lastSaleDate: p.lastSaleDate })), today);
  return keep.map((l) => all.get(l.parcel_id));
}
function arcPoint(feature) {
  const g = feature?.centroid ?? feature?.geometry;
  const lng = typeof g?.x === "number" ? g.x : NaN, lat = typeof g?.y === "number" ? g.y : NaN;
  return lat >= 17 && lat <= 72 && lng >= -180 && lng <= -64 ? { lat, lng } : null;
}
var money = (v) => num8(typeof v === "string" ? v.replace(/[$,\s]/g, "") : v);
var MIN_SALE_PRICE = 1e4;
function arcCountySales(c, rows, sinceIso, today = /* @__PURE__ */ new Date(), points = []) {
  if (!c.fields.saleDate || !c.fields.salePrice) return [];
  const zips2 = streetZipsOf(c, rows);
  const seen = /* @__PURE__ */ new Set();
  const out = [];
  const until = today.toISOString().slice(0, 10);
  const f = c.fields;
  rows.forEach((a, i) => {
    const p = arcCountyParcel(c, a, zips2);
    if (!p || seen.has(p.parcelId)) return;
    const at = points[i] ?? null;
    const prior = f.priorSaleDate && f.priorSalePrice ? { date: saleDayOf(f, a[f.priorSaleDate], today), price: money(a[f.priorSalePrice]) } : null;
    const last = { date: p.lastSaleDate, price: p.lastSalePrice };
    let any = false;
    for (const s of [last, prior]) {
      if (!s || !s.date || !s.price || s.date < sinceIso || s.date > until || s.price < MIN_SALE_PRICE) continue;
      if (s === prior && (!last.date || s.date >= last.date)) continue;
      any = true;
      out.push({
        address: p.address,
        zip: p.zip,
        saleDate: s.date,
        price: s.price,
        sqft: num8(a[f.sqft ?? ""]),
        buyer: "",
        seller: "",
        armsLength: true,
        condition: "unknown",
        parcelId: p.parcelId,
        facts: { yearBuilt: p.yearBuilt ?? null },
        lat: at?.lat ?? null,
        lng: at?.lng ?? null
      });
    }
    if (any) seen.add(p.parcelId);
  });
  const deed4 = (s) => `${s.saleDate}|${Math.round(s.price)}|${s.zip}`;
  const n2 = /* @__PURE__ */ new Map();
  for (const s of out) n2.set(deed4(s), (n2.get(deed4(s)) ?? 0) + 1);
  return out.map((s) => n2.get(deed4(s)) > 1 ? { ...s, armsLength: false } : s);
}
var ARC_COUNTIES = ARC_COUNTY_LIST;

// packages/engine/src/sources/florida.ts
var FL_SALES_LAYER = "https://services9.arcgis.com/Gh9awoU677aKree0/arcgis/rest/services/Florida_Statewide_Cadastral/FeatureServer/0";
var FL_SALES_PAGE = 2e3;
var FL_SALE_MIN = 1e4;
var FL_SALE_MAX = 2e6;
var FL_HOME = { "001": "SINGLE FAMILY", "002": "MOBILE HOME", "004": "CONDOMINIUM", "005": "COOPERATIVE", "008": "2 TO 9 UNITS" };
var FL_SALE_COLS = (n2) => [`M_PAR_SAL${n2}`, `QUAL_CD${n2}`, `VI_CD${n2}`, `SALE_PRC${n2}`, `SALE_YR${n2}`, `SALE_MO${n2}`, `OR_BOOK${n2}`, `OR_PAGE${n2}`, `CLERK_NO${n2}`, `S_CHNG_CD${n2}`];
function floridaSalesPageUrl(afterId, sinceIso) {
  const year = Number(sinceIso.slice(0, 4));
  const sale = (n2) => `(SALE_PRC${n2}>=${FL_SALE_MIN} AND SALE_PRC${n2}<${FL_SALE_MAX} AND SALE_YR${n2}>=${year})`;
  const p = new URLSearchParams({
    where: `DOR_UC IN (${Object.keys(FL_HOME).map((c) => `'${c}'`).join(",")}) AND (${sale(1)} OR ${sale(2)}) AND OBJECTID > ${afterId}`,
    outFields: ["OBJECTID", "CO_NO", "STATE_PAR_", "DOR_UC", "PHY_ADDR1", "PHY_ZIPCD", "ACT_YR_BLT", "TOT_LVG_AR", ...FL_SALE_COLS(1), ...FL_SALE_COLS(2)].join(","),
    // each parcel's centroid in degrees, so comps can be picked by distance
    returnGeometry: "false",
    returnCentroid: "true",
    outSR: "4326",
    orderByFields: "OBJECTID",
    resultRecordCount: String(FL_SALES_PAGE),
    f: "json"
  });
  return `${FL_SALES_LAYER}/query?${p}`;
}
function floridaHomeSales(rows, sinceIso, today = /* @__PURE__ */ new Date(), points = []) {
  const text6 = (v) => String(v ?? "").replace(/\s+/g, " ").trim();
  const num13 = (v) => {
    const n2 = Number(v);
    return Number.isFinite(n2) && n2 > 0 ? n2 : null;
  };
  const until = today.toISOString().slice(0, 10);
  const seen = /* @__PURE__ */ new Set();
  const out = [];
  for (const [i, a] of rows.entries()) {
    const at = points[i] ?? null;
    const style = FL_HOME[text6(a.DOR_UC)];
    const parcelId = text6(a.STATE_PAR_);
    const address = text6(a.PHY_ADDR1);
    if (!style || !parcelId || !address) continue;
    const zip = /^\d{5}$/.test(text6(a.PHY_ZIPCD)) ? text6(a.PHY_ZIPCD) : "";
    for (const n2 of [1, 2]) {
      const price = num13(a[`SALE_PRC${n2}`]);
      const year = num13(a[`SALE_YR${n2}`]);
      const month = num13(a[`SALE_MO${n2}`]);
      if (!price || price < FL_SALE_MIN || price >= FL_SALE_MAX || !year || !month || !Number.isInteger(year) || !Number.isInteger(month) || month > 12) continue;
      const saleDate = `${year}-${String(month).padStart(2, "0")}-01`;
      if (saleDate < sinceIso || saleDate > until) continue;
      if (text6(a[`VI_CD${n2}`]).toUpperCase() === "V") continue;
      const qual = text6(a[`QUAL_CD${n2}`]).padStart(2, "0");
      const bundled = /^[CD]$/i.test(text6(a[`M_PAR_SAL${n2}`])) || qual === "05";
      const record = text6(a[`CLERK_NO${n2}`]) || [text6(a[`OR_BOOK${n2}`]), text6(a[`OR_PAGE${n2}`])].filter(Boolean).join("-");
      const deedKey = bundled ? `deed:${text6(a.CO_NO)}:${record}` : void 0;
      const key = `${deedKey ?? parcelId}|${saleDate}|${Math.round(price)}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const change = text6(a[`S_CHNG_CD${n2}`]);
      const resized = change !== "" && change !== "0" && change !== "7";
      out.push({
        address,
        zip,
        saleDate,
        price,
        sqft: bundled || resized ? null : num13(a.TOT_LVG_AR),
        buyer: "",
        seller: "",
        armsLength: !bundled && (qual === "01" || qual === "02"),
        condition: "unknown",
        parcelId,
        facts: { yearBuilt: num13(a.ACT_YR_BLT), style },
        lat: at?.lat ?? null,
        lng: at?.lng ?? null,
        ...deedKey ? { deedKey } : {}
      });
    }
  }
  return out;
}

// packages/engine/src/sources/inflate.ts
var WINDOW = 32768;
var BLOCK = 262144;
var LONGEST = 258;
var FULL = WINDOW + BLOCK;
var LEN_BASE = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258];
var LEN_BITS = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0];
var DIST_BASE = [1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577];
var DIST_BITS = [0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13];
var ORDER = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];
function build(lengths, n2, table) {
  const count = new Uint16Array(16);
  let bits = 1;
  for (let i = 0; i < n2; i++) if (lengths[i]) {
    count[lengths[i]]++;
    if (lengths[i] > bits) bits = lengths[i];
  }
  const next = new Uint32Array(16);
  let code = 0;
  for (let l = 1; l <= 15; l++) {
    code = code + count[l - 1] << 1;
    next[l] = code;
    if (code + count[l] > 1 << l) throw new Error("packed data has a bad code table");
  }
  const size2 = 1 << bits;
  table.fill(0, 0, size2);
  for (let s = 0; s < n2; s++) {
    const l = lengths[s];
    if (!l) continue;
    let c = next[l]++;
    let r = 0;
    for (let i = 0; i < l; i++) {
      r = r << 1 | c & 1;
      c >>= 1;
    }
    for (let i = r; i < size2; i += 1 << l) table[i] = s << 4 | l;
  }
  return bits;
}
function inflateRange(src, from, to) {
  const out = new Uint8Array(to - from);
  inflateBlocks(src, to, (block, at) => {
    const lo = Math.max(from - at, 0);
    const hi = Math.min(to - at, block.length);
    if (hi > lo) out.set(block.subarray(lo, hi), at + lo - from);
    return true;
  });
  return out;
}
function inflateBlocks(src, to, each) {
  const win = new Uint8Array(WINDOW + BLOCK + LONGEST);
  const lit = new Uint16Array(WINDOW);
  const dist = new Uint16Array(WINDOW);
  const lengths = new Uint8Array(320);
  let pos = 0;
  let hold = 0;
  let have = 0;
  let w = 0;
  let fresh = 0;
  let base3 = 0;
  let on = true;
  const flush = () => {
    if (w > fresh) on = each(win.subarray(fresh, w), base3 + fresh);
    const drop = Math.max(w - WINDOW, 0);
    win.copyWithin(0, drop, w);
    base3 += drop;
    w -= drop;
    fresh = w;
  };
  const need = (n2) => {
    while (have < n2) {
      if (pos >= src.length + 4) throw new Error("packed data ended early");
      hold |= (pos < src.length ? src[pos] : 0) << have;
      pos++;
      have += 8;
    }
  };
  const take = (n2) => {
    if (!n2) return 0;
    need(n2);
    const v = hold & (1 << n2) - 1;
    hold >>>= n2;
    have -= n2;
    return v;
  };
  const symbol = (table, bits) => {
    if (have < bits) need(bits);
    const e = table[hold & (1 << bits) - 1];
    if (!e) throw new Error("packed data has a bad code");
    hold >>>= e & 15;
    have -= e & 15;
    return e >> 4;
  };
  while (on && base3 + w < to) {
    const last = take(1);
    const kind = take(2);
    if (kind === 3) throw new Error("packed data has a bad block");
    if (kind === 0) {
      const spare = have & 7;
      hold >>>= spare;
      have -= spare;
      const n2 = take(16);
      if ((take(16) ^ 65535) !== n2) throw new Error("packed data has a bad block");
      for (let i = 0; i < n2 && on; i++) {
        win[w++] = take(8);
        if (w >= FULL) flush();
      }
    } else {
      let nl = 288, nd = 30;
      if (kind === 1) {
        lengths.fill(8, 0, 144).fill(9, 144, 256).fill(7, 256, 280).fill(8, 280, 288).fill(5, 288, 318);
      } else {
        nl = take(5) + 257;
        nd = take(5) + 1;
        const nc = take(4) + 4;
        lengths.fill(0);
        for (let i = 0; i < nc; i++) lengths[ORDER[i]] = take(3);
        const cb = build(lengths, 19, lit);
        lengths.fill(0);
        for (let i = 0; i < nl + nd; ) {
          const s = symbol(lit, cb);
          if (s < 16) {
            lengths[i++] = s;
            continue;
          }
          if (s === 16 && i === 0) throw new Error("packed data has a bad code table");
          const v = s === 16 ? lengths[i - 1] : 0;
          let r = s === 16 ? 3 + take(2) : s === 17 ? 3 + take(3) : 11 + take(7);
          if (i + r > nl + nd) throw new Error("packed data has a bad code table");
          while (r--) lengths[i++] = v;
        }
      }
      const lb = build(lengths, nl, lit);
      const db = build(lengths.subarray(nl, nl + nd), nd, dist);
      while (on && base3 + w < to) {
        let p = pos, h = hold, n2 = have, q = w;
        const lm = (1 << lb) - 1, dm = (1 << db) - 1, safe2 = src.length - 8, room = Math.min(FULL, to - base3);
        let ended = false;
        while (p < safe2 && q < room) {
          while (n2 < 15) {
            h |= src[p++] << n2;
            n2 += 8;
          }
          let e = lit[h & lm];
          if (!e) throw new Error("packed data has a bad code");
          h >>>= e & 15;
          n2 -= e & 15;
          const s2 = e >> 4;
          if (s2 < 256) {
            win[q++] = s2;
            continue;
          }
          if (s2 === 256) {
            ended = true;
            break;
          }
          if (s2 > 285) throw new Error("packed data has a bad code");
          let x = LEN_BITS[s2 - 257];
          while (n2 < 20) {
            h |= src[p++] << n2;
            n2 += 8;
          }
          const len2 = LEN_BASE[s2 - 257] + (h & (1 << x) - 1);
          h >>>= x;
          n2 -= x;
          e = dist[h & dm];
          if (!e || e >> 4 > 29) throw new Error("packed data has a bad code");
          h >>>= e & 15;
          n2 -= e & 15;
          x = DIST_BITS[e >> 4];
          while (n2 < x) {
            h |= src[p++] << n2;
            n2 += 8;
          }
          const d2 = DIST_BASE[e >> 4] + (h & (1 << x) - 1);
          h >>>= x;
          n2 -= x;
          if (d2 > base3 + q) throw new Error("packed data has a bad distance");
          if (len2 > 40 && d2 >= len2) {
            win.copyWithin(q, q - d2, q - d2 + len2);
            q += len2;
          } else for (const end = q + len2; q < end; q++) win[q] = win[q - d2];
        }
        pos = p;
        hold = h;
        have = n2;
        w = q;
        if (w >= FULL) flush();
        if (ended) break;
        if (!on || base3 + w >= to || pos < safe2) continue;
        const s = symbol(lit, lb);
        if (s < 256) {
          win[w++] = s;
          if (w >= FULL) flush();
          continue;
        }
        if (s === 256) break;
        if (s > 285) throw new Error("packed data has a bad code");
        const len = LEN_BASE[s - 257] + take(LEN_BITS[s - 257]);
        const ds = symbol(dist, db);
        if (ds > 29) throw new Error("packed data has a bad code");
        const d = DIST_BASE[ds] + take(DIST_BITS[ds]);
        if (d > base3 + w) throw new Error("packed data has a bad distance");
        if (len > 24 && d >= len) {
          win.copyWithin(w, w - d, w - d + len);
          w += len;
        } else for (const end = w + len; w < end; w++) win[w] = win[w - d];
        if (w >= FULL) flush();
      }
    }
    if (pos - (have >> 3) > src.length) throw new Error("packed data ended early");
    if (on && last && base3 + w < to) throw new Error("packed data ended early");
  }
  if (on) flush();
}

// packages/engine/src/sources/newJersey.ts
var NJ_SR1A = "https://www.nj.gov/treasury/taxation/lpt/statdata/";
var NJ_LINE = 663;
var STRIDE = NJ_LINE + 2;
var NJ_PAGE = 1e4;
var FILE_STEP = 1e7;
var NJ_MIN_PRICE = 1e4;
function njFiles(at) {
  const month = at.getUTCMonth() + 1;
  const open2 = at.getUTCFullYear() + (month >= 7 ? 1 : 0);
  return [
    { names: [`Sales${open2 - 2}`], optional: false },
    { names: [`Sales${open2 - 1}`, `YTDSR1A${open2 - 1}`], optional: false },
    { names: [`YTDSR1A${open2}`], optional: month >= 7 && month < 12 }
  ];
}
function zipEntry(b) {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  let e = b.length - 22;
  while (e >= 0 && v.getUint32(e, true) !== 101010256) e--;
  if (e < 0) throw new Error("not a zip file");
  if (v.getUint16(e + 10, true) !== 1) throw new Error("zip holds more than one file");
  const c = v.getUint32(e + 16, true);
  if (v.getUint32(c, true) !== 33639248 || v.getUint16(c + 10, true) !== 8) throw new Error("zip isn't in the expected form");
  const local = v.getUint32(c + 42, true);
  const start = local + 30 + v.getUint16(local + 26, true) + v.getUint16(local + 28, true);
  return { start, end: start + v.getUint32(c + 20, true), size: v.getUint32(c + 24, true) };
}
function njLines(zip, from, count) {
  const { start, end, size: size2 } = zipEntry(zip);
  if (size2 % STRIDE !== 0) throw new Error("SR1A file isn't in 663-character lines");
  const total = size2 / STRIDE;
  const a = Math.min(from, total) * STRIDE;
  const z = Math.min(from + count, total) * STRIDE;
  if (a >= z) return { lines: [], total };
  const buf = inflateRange(zip.subarray(start, end), a, z);
  const text6 = new TextDecoder("latin1").decode(buf);
  const lines = [];
  for (let i = 0; i < text6.length; i += STRIDE) {
    if (text6.slice(i + NJ_LINE, i + STRIDE) !== "\r\n") throw new Error("SR1A line isn't 663 characters");
    lines.push(text6.slice(i, i + NJ_LINE));
  }
  return { lines, total };
}
async function njSalesPage(offset, at, f = fetch) {
  const files = njFiles(at);
  const i = Math.floor(offset / FILE_STEP);
  const file = files[i];
  if (!file) return { lines: [], returned: 0, next: null };
  const nextFile = i + 1 < files.length ? (i + 1) * FILE_STEP : null;
  const line = offset % FILE_STEP;
  let zip = null;
  for (const name of file.names) {
    const r = await f(`${NJ_SR1A}${name}.zip`, { signal: AbortSignal.timeout(6e4) });
    if (r.status === 404) {
      await r.body?.cancel();
      continue;
    }
    if (!r.ok) throw new Error(`HTTP ${r.status} for ${name}`);
    zip = new Uint8Array(await r.arrayBuffer());
    break;
  }
  if (!zip) {
    if (file.optional) return { lines: [], returned: 0, next: nextFile };
    throw new Error(`HTTP 404 for ${file.names.join(" and ")}`);
  }
  const { lines, total } = njLines(zip, line, NJ_PAGE);
  const more = line + lines.length < total;
  return { lines, returned: lines.length, next: more ? offset + lines.length : nextFile };
}
function day(v) {
  const m = /^(\d\d)(\d\d)(\d\d)$/.exec(v);
  if (!m) return null;
  const iso7 = `20${m[1]}-${m[2]}-${m[3]}`;
  const t = Date.parse(`${iso7}T00:00:00Z`);
  return Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === iso7 ? iso7 : null;
}
var part = (main, suffix) => {
  const a = main.trim().replace(/^0+(?=.)/, "");
  const b = suffix.trim();
  return b ? `${a}.${b}` : a;
};
var moreLots = (s) => [0, 1, 2, 3, 4].some((n2) => s.slice(369 + n2 * 50, 387 + n2 * 50).trim() !== "");
function njHomeSales(lines, sinceIso, today = /* @__PURE__ */ new Date()) {
  const until = today.toISOString().slice(0, 10);
  const byDeed = /* @__PURE__ */ new Map();
  const several = /* @__PURE__ */ new Set();
  for (const s of lines) {
    const at = (a, b) => s.slice(a - 1, b);
    if (at(627, 629).trim() !== "2") continue;
    const price = Number(at(38, 46));
    if (!Number.isInteger(price) || price < NJ_MIN_PRICE) continue;
    const saleDate = day(at(339, 344));
    if (!saleDate || saleDate < sinceIso || saleDate > until) continue;
    const address = at(298, 322).replace(/ +/g, " ").trim();
    const block = part(at(351, 355), at(356, 359));
    const lot = part(at(360, 364), at(365, 368));
    if (!address || !block || !lot) continue;
    const qualifier = at(620, 624).trim();
    const parcelId = [at(1, 4), block, lot, ...qualifier ? [qualifier] : []].join("_");
    const deed4 = `${at(1, 2)}|${at(329, 338)}|${saleDate}|${price}`;
    const prev = byDeed.get(deed4);
    byDeed.delete(deed4);
    if (prev && (several.has(deed4) || prev.parcelId !== parcelId)) {
      several.add(deed4);
      byDeed.set(deed4, { ...prev, armsLength: false, sqft: null });
      continue;
    }
    const bundled = moreLots(s);
    const size2 = Number(at(657, 663));
    const built = Number(at(653, 656));
    byDeed.set(deed4, {
      address,
      zip: "",
      saleDate,
      price,
      buyer: "",
      seller: "",
      condition: "unknown",
      parcelId,
      // a few lines carry a size like 12 or 150000, or a year like 0195: blank, not guessed
      sqft: !bundled && size2 >= 300 && size2 <= 15e3 ? size2 : null,
      armsLength: !bundled && at(34, 34) === "U",
      facts: { yearBuilt: built >= 1650 && built <= today.getUTCFullYear() ? built : null }
    });
  }
  return [...new Map([...byDeed.values()].map((x) => [`${x.parcelId}|${x.saleDate}|${x.price}`, x])).values()];
}

// packages/engine/src/sources/newYorkCity.ts
var NYC_YEARLY = "https://data.cityofnewyork.us/resource/w2pb-icbu.json";
var NYC_ROLLING = "https://data.cityofnewyork.us/resource/usep-8jbt.json";
var NYC_PAGE = 1e4;
var NYC_MIN_PRICE = 1e4;
var HOMES = ["01", "02", "03", "04", "09", "10", "12", "13", "15", "17"];
var HOUSES = ["01", "02", "03"];
var COLUMNS = [
  "borough",
  "block",
  "lot",
  "address",
  "zip_code",
  "building_class_category",
  "gross_square_feet",
  "year_built",
  "sale_price",
  "sale_date"
];
function nycPageUrl(resource, sinceIso, offset) {
  const select2 = resource === NYC_YEARLY ? [...COLUMNS, "latitude", "longitude"] : COLUMNS;
  const p = new URLSearchParams({
    $select: select2.join(","),
    $where: `sale_date >= '${sinceIso}T00:00:00' AND sale_price >= ${NYC_MIN_PRICE}`,
    $order: "borough,sale_date,sale_price,block,lot,address,:id",
    $limit: String(NYC_PAGE),
    $offset: String(offset)
  });
  return `${resource}?${p}`;
}
var text2 = (v) => String(v ?? "").replace(/ +/g, " ").trim();
var num9 = (v) => {
  const t = text2(v).replace(/,/g, "");
  return /^-?\d+(\.\d+)?$/.test(t) ? Number(t) : null;
};
var slot = (r) => `${text2(r.borough)}|${text2(r.sale_date).slice(0, 10)}`;
function nycWhole(rows) {
  if (rows.length < NYC_PAGE) return rows;
  const last = slot(rows[rows.length - 1]);
  let n2 = rows.length;
  while (n2 > 0 && slot(rows[n2 - 1]) === last) n2--;
  return n2 > 0 ? rows.slice(0, n2) : rows;
}
function deedOf(r, price) {
  const wide = price % 1e3 !== 0 || price >= 1e7;
  return `deed:${text2(r.borough)}${wide ? "" : `-${text2(r.block)}`}|${text2(r.sale_date).slice(0, 10)}|${price}`;
}
function bbl(r) {
  const [b, k, l] = [text2(r.borough), text2(r.block), text2(r.lot)];
  return /^[1-5]$/.test(b) && /^\d{1,5}$/.test(k) && /^\d{1,4}$/.test(l) ? b + k.padStart(5, "0") + l.padStart(4, "0") : null;
}
function day2(v) {
  const iso7 = text2(v).slice(0, 10);
  const t = /^\d{4}-\d{2}-\d{2}$/.test(iso7) ? Date.parse(`${iso7}T00:00:00Z`) : NaN;
  return Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === iso7 ? iso7 : null;
}
function nycHomeSales(rows, sinceIso, today = /* @__PURE__ */ new Date()) {
  const until = today.toISOString().slice(0, 10);
  const deeds = /* @__PURE__ */ new Map();
  for (const r of rows) {
    const price = num9(r.sale_price);
    const date = day2(r.sale_date);
    if (price == null || price < NYC_MIN_PRICE || !date || date < sinceIso || date > until) continue;
    const key = deedOf(r, price);
    deeds.set(key, [...deeds.get(key) ?? [], r]);
  }
  const out = /* @__PURE__ */ new Map();
  for (const [deedKey, lots] of deeds) {
    const r = lots.find((x) => HOMES.includes(text2(x.building_class_category).slice(0, 2)) && text2(x.address) && bbl(x));
    if (!r) continue;
    const kind = text2(r.building_class_category);
    const one = lots.length === 1;
    const size2 = num9(r.gross_square_feet);
    const built = num9(r.year_built);
    const zip = text2(r.zip_code);
    const [lat, lng] = [num9(r.latitude), num9(r.longitude)];
    const home = `${bbl(r)}|${text2(r.address)}|${day2(r.sale_date)}`;
    const twin = out.get(home);
    if (twin) twin.armsLength = false;
    if (twin && twin.price >= num9(r.sale_price)) continue;
    out.set(home, {
      deedKey,
      address: text2(r.address),
      zip: /^\d{5}$/.test(zip) ? zip : "",
      saleDate: day2(r.sale_date),
      price: num9(r.sale_price),
      buyer: "",
      seller: "",
      condition: "unknown",
      parcelId: bbl(r),
      armsLength: one && !twin,
      sqft: one && HOUSES.includes(kind.slice(0, 2)) && size2 != null && size2 >= 300 && size2 <= 15e3 ? size2 : null,
      facts: { yearBuilt: built != null && built >= 1650 && built <= today.getUTCFullYear() ? built : null, style: kind.slice(2).trim() || null },
      lat: lat && lng ? lat : null,
      lng: lat && lng ? lng : null
    });
  }
  return [...out.values()];
}

// packages/engine/src/sources/indiana.ts
var INDIANA_SDF = "https://www.stats.indiana.edu/sdfdata/";
var INDIANA_ROWS = 6e3;
var INDIANA_MIN_PRICE = 1e4;
var FAR = 20;
var FORM = [
  "SDF_ID",
  "Unique_Sales_ID",
  "B1_Valuable_Consider",
  "B3_Vacant_Land",
  "B4_Trade",
  "B5_Land_Contract",
  "B6_Partial_Interest",
  "B8_Court_Order",
  "B9_Partition",
  "B10_Charity",
  "C1_Sheriff_Sale",
  "C2_Short_Sale",
  "C3_Quitclaim",
  "C4_Auction",
  "C6_Multiple_Forms",
  "C7_Conveyance_Date",
  "C9_Num_Parcels",
  "E1_Sales_Price",
  "E4_Relationship_Discount",
  "G1_Sales_Price",
  "P2_16_Valid_Trending",
  "P2_17_Validation_Complete"
];
var PARCEL = ["SDF_ID", "A1_Parcel_Number", "A5_Street1", "A5_ZipCode", "P2_5_Total_AV", "P2_6_Prop_Class_Code"];
var NOT_ORDINARY = ["B4_Trade", "B5_Land_Contract", "B6_Partial_Interest", "B8_Court_Order", "B9_Partition", "B10_Charity", "C1_Sheriff_Sale", "C2_Short_Sale", "C3_Quitclaim", "C4_Auction"];
function indianaHome(code) {
  const c = code.trim();
  if (/^5[1-4][0-5]$/.test(c)) return ["one family", "two family", "three family", "mobile home"][Number(c[1]) - 1];
  return /^55[0-6]$/.test(c) ? "condo" : null;
}
var offsetOf = (id) => Number(id.slice(4, 8) + id.slice(1, 3));
var startAt = (offset) => {
  const s = String(offset);
  return `C${s.slice(4)}-${s.slice(0, 4)}-`;
};
function indianaYears(at) {
  const first = new Date(Date.UTC(at.getUTCFullYear(), at.getUTCMonth() - 23, 1)).getUTCFullYear();
  return Array.from({ length: at.getUTCFullYear() - first + 1 }, (_, i) => first + i);
}
function zipDirectory(tail, length) {
  const v = new DataView(tail.buffer, tail.byteOffset, tail.byteLength);
  let e = tail.length - 22;
  while (e >= 0 && v.getUint32(e, true) !== 101010256) e--;
  if (e < 0) throw new Error("not a zip file");
  let c = v.getUint32(e + 16, true) - (length - tail.length);
  const out = /* @__PURE__ */ new Map();
  for (let n2 = v.getUint16(e + 10, true); n2 > 0; n2--) {
    if (c < 0 || c + 46 > tail.length || v.getUint32(c, true) !== 33639248) throw new Error("zip directory isn't in the expected form");
    const name = v.getUint16(c + 28, true);
    if (v.getUint16(c + 10, true) === 8) {
      out.set(new TextDecoder().decode(tail.subarray(c + 46, c + 46 + name)), { at: v.getUint32(c + 42, true), packed: v.getUint32(c + 20, true), size: v.getUint32(c + 24, true) });
    }
    c += 46 + name + v.getUint16(c + 30, true) + v.getUint16(c + 32, true);
  }
  return out;
}
async function bytes(url, range, f, etag) {
  const r = await f(url, { headers: { Range: `bytes=${range}` }, signal: AbortSignal.timeout(6e4) });
  if (r.status === 404) {
    await r.body?.cancel();
    return null;
  }
  if (r.status !== 206) {
    await r.body?.cancel();
    throw new Error(`HTTP ${r.status} for ${url.slice(INDIANA_SDF.length)}`);
  }
  if (etag !== void 0 && r.headers.get("etag") !== etag) {
    await r.body?.cancel();
    throw new Error("the file was replaced while it was read");
  }
  return { data: new Uint8Array(await r.arrayBuffer()), etag: r.headers.get("etag"), length: Number(/\/(\d+)$/.exec(r.headers.get("content-range") ?? "")?.[1]) };
}
async function entry(url, e, etag, f) {
  if (!e) throw new Error("a file is missing from the zip");
  const got3 = await bytes(url, `${e.at}-${e.at + e.packed + 1e3}`, f, etag);
  if (!got3) throw new Error("the file was replaced while it was read");
  const v = new DataView(got3.data.buffer, got3.data.byteOffset, got3.data.byteLength);
  if (v.getUint32(0, true) !== 67324752) throw new Error("zip isn't in the expected form");
  const start = 30 + v.getUint16(26, true) + v.getUint16(28, true);
  if (got3.data.length < start + e.packed) throw new Error("the file came back short");
  return got3.data.subarray(start, start + e.packed);
}
var RECORD = /\r\n(?="C\d\d-\d{4}-[^"\t]{1,12}"\t)/;
var START = /^"(C\d\d-\d{4}-[^"\t]{1,12})"\t/;
var own = (s) => s.length < 13 ? s : s.split("").join("");
function eachRecord(packed, size2, from, columns, take) {
  let wide = false;
  let decoder = new TextDecoder("windows-1252");
  let place = [];
  let width = 0;
  let before = null;
  let rest = "";
  let reading = false;
  let last = "";
  const row = (text6) => {
    const id = START.exec(text6)?.[1];
    if (!id || id < from) return true;
    if (id < last) throw new Error("the file isn't sorted by form number");
    last = own(id);
    const cells3 = text6.slice(1, text6.endsWith("\r\n") ? -3 : -1).split('"	"');
    if (cells3.length !== width) return true;
    return take(Object.fromEntries(columns.map((k, i) => [k, own(cells3[place[i]].replaceAll('""', '"').trim())])), id);
  };
  const lastStart = (b) => {
    const step = wide ? 2 : 1;
    const span = 19 * step;
    for (let i = b.length - span - step; i >= 0; i--) {
      if (b[i] !== 10 || b[i + step] !== 34 || b[i + 2 * step] !== 67) continue;
      let id = "";
      for (let j = 1; j <= 19; j++) id += String.fromCharCode(b[i + j * step]);
      const m = START.exec(id);
      if (m) return { at: i + step, id: m[1] };
    }
    return null;
  };
  inflateBlocks(packed, size2, (block, at) => {
    if (at === 0) {
      wide = block[0] === 255 && block[1] === 254;
      if (wide) decoder = new TextDecoder("utf-16le");
      const top = new TextDecoder(wide ? "utf-16le" : "windows-1252").decode(block.subarray(0, 16e3)).split("\r\n")[0].slice(1, -1).split('"	"');
      place = columns.map((k) => top.indexOf(k));
      width = top.length;
      const gone = columns.filter((_, i) => place[i] < 0);
      if (gone.length) throw new Error(`the file has no column ${gone[0]}`);
    }
    if (!reading) {
      const l = lastStart(block);
      if (l && l.id < from) {
        before = block.slice(l.at);
        return true;
      }
      if (!l && before) {
        const both = new Uint8Array(before.length + block.length);
        both.set(before);
        both.set(block, before.length);
        before = both;
        return true;
      }
      reading = true;
      if (before) {
        rest = decoder.decode(before, { stream: true });
        before = null;
      }
    }
    const parts = (rest + decoder.decode(block, { stream: true })).split(RECORD);
    rest = parts.pop();
    for (const p of parts) if (!row(p)) {
      rest = "";
      return false;
    }
    return true;
  });
  if (!reading && before) rest = decoder.decode(before);
  if (rest) row(rest);
}
async function indianaPage(offset, at, f = fetch) {
  const years = indianaYears(at);
  const from = startAt(offset || years[0] * 100);
  const year = Number(from.slice(4, 8));
  const nextYear = years.includes(year + 1) ? (year + 1) * 100 : null;
  const url = `${INDIANA_SDF}SDF_${year}.zip`;
  const tail = await bytes(url, "-65536", f);
  if (!tail) {
    if (year === at.getUTCFullYear() && at.getUTCMonth() < 2) return { forms: [], parcels: [], returned: 0, next: nextYear };
    throw new Error(`HTTP 404 for SDF_${year}.zip`);
  }
  const files = zipDirectory(tail.data, tail.length);
  const forms = [];
  let end = "";
  let next = nextYear;
  let packed = await entry(url, files.get("SALEDISC.txt"), tail.etag, f);
  eachRecord(packed, files.get("SALEDISC.txt").size, from, FORM, (r, id) => {
    if (forms.length >= INDIANA_ROWS && id.slice(0, 3) !== end.slice(0, 3)) {
      next = offsetOf(id);
      return false;
    }
    forms.push(r);
    end = r.SDF_ID;
    return true;
  });
  const parcels = [];
  packed = new Uint8Array(0);
  packed = await entry(url, files.get("SALEPARCEL.txt"), tail.etag, f);
  eachRecord(packed, files.get("SALEPARCEL.txt").size, from, PARCEL, (r, id) => {
    if (id > end) return false;
    parcels.push(r);
    return true;
  });
  const known = new Set(parcels.map((p) => p.SDF_ID));
  if (!forms.length || forms.filter((x) => known.has(x.SDF_ID)).length < forms.length / 2) throw new Error("the forms and their parcels don't match");
  return { forms, parcels, returned: forms.length, next };
}
var dollars = (v) => {
  const n2 = Number(v);
  return Number.isFinite(n2) && n2 > 0 ? n2 / 100 : 0;
};
var priceOf = (r) => dollars(r.E1_Sales_Price) || dollars(r.G1_Sales_Price);
var day3 = (v) => {
  const iso7 = v.slice(0, 10);
  const t = /^\d{4}-\d{2}-\d{2}$/.test(iso7) ? Date.parse(`${iso7}T00:00:00Z`) : NaN;
  return Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === iso7 ? iso7 : null;
};
var NONE = [];
var WHOLE = /^C\d\d-\d{4}-\d{7}$/;
function filing(rows, parcels) {
  const checked = rows.filter((r2) => r2.P2_17_Validation_Complete === "Y");
  const r = checked[checked.length - 1] ?? rows[rows.length - 1];
  const homes = parcels.filter((p) => indianaHome(p.P2_6_Prop_Class_Code) && p.A1_Parcel_Number).sort((a, b) => a.A1_Parcel_Number < b.A1_Parcel_Number ? -1 : 1);
  const [price, date] = [priceOf(r), day3(r.C7_Conveyance_Date)];
  const home = homes[0];
  const other = rows.map((x) => x.Unique_Sales_ID).find((x) => x && x !== r.SDF_ID);
  const assessed = Number(home?.P2_5_Total_AV) || 0;
  const one = new Set(parcels.map((p) => p.A1_Parcel_Number)).size === 1 && !(Number(r.C9_Num_Parcels) > 1) && !other && rows.every((x) => x.C6_Multiple_Forms !== "Y");
  const against = !one || checked.some((x) => x.P2_16_Valid_Trending !== "Y") || new Set(rows.map(priceOf)).size > 1 || rows.some((x) => x.B1_Valuable_Consider === "N" || NOT_ORDINARY.some((k) => x[k] === "Y") || dollars(x.E4_Relationship_Discount) > 0) || assessed > 0 && (price > assessed * FAR || price < assessed / FAR);
  const zip = home?.A5_ZipCode.slice(0, 5) ?? "";
  return {
    home: !!home && r.B3_Vacant_Land !== "Y" && price >= INDIANA_MIN_PRICE && date != null,
    parcels: homes.length === 1 && parcels.length === 1 ? NONE : parcels.map((p) => p.A1_Parcel_Number).filter(Boolean),
    id: r.SDF_ID,
    sale: other && WHOLE.test(other) ? other : null,
    parcel: home?.A1_Parcel_Number ?? "",
    date: date ?? "",
    price,
    market: !against && checked.length > 0,
    against,
    style: (home && indianaHome(home.P2_6_Prop_Class_Code)) ?? "",
    address: home?.A5_Street1.replace(/ +/g, " ").trim() || (home?.A1_Parcel_Number ?? ""),
    zip: /^4[67]\d{3}$/.test(zip) ? zip : ""
  };
}
var days = (a, b) => Math.abs(Date.parse(a) - Date.parse(b)) / 864e5;
var serial = (id) => Number(id.slice(9));
function indianaHomeSales(page, sinceIso, today = /* @__PURE__ */ new Date()) {
  const until = today.toISOString().slice(0, 10);
  const group = (rows) => {
    const m = /* @__PURE__ */ new Map();
    for (const r of rows) {
      const g = m.get(r.SDF_ID);
      if (g) g.push(r);
      else m.set(r.SDF_ID, [r]);
    }
    return m;
  };
  const parcels = group(page.parcels);
  const all = [...group(page.forms)].map(([id, rows]) => filing(rows, parcels.get(id) ?? [])).sort((a, b) => a.id < b.id ? -1 : 1);
  const filings = all.filter((x) => x.home);
  const numbered = /* @__PURE__ */ new Map();
  const refused = /* @__PURE__ */ new Map();
  const put = (m, k, x) => {
    const g = m.get(k);
    if (g) g.push(x);
    else m.set(k, [x]);
  };
  for (const x of all) if (!x.home) {
    put(numbered, x.sale ?? x.id, x);
    if (x.against) for (const p of x.parcels.length ? x.parcels : [x.parcel]) put(refused, `${p}|${x.price}`, x);
  }
  const spoilt = (x) => (numbered.get(x.sale ?? x.id) ?? []).some((y) => y.date === x.date || y.price === x.price || (y.parcel === x.parcel || y.parcels.includes(x.parcel))) || (refused.get(`${x.parcel}|${x.price}`) ?? []).some((y) => days(y.date, x.date) <= 365);
  const lead = filings.map((_, i) => i);
  const root = (i) => {
    while (lead[i] !== i) i = lead[i];
    return i;
  };
  const join = (i, j) => {
    const [a, b] = [root(i), root(j)];
    lead[Math.max(a, b)] = Math.min(a, b);
  };
  const bySale = /* @__PURE__ */ new Map();
  const byPrice = /* @__PURE__ */ new Map();
  const byParcel = /* @__PURE__ */ new Map();
  filings.forEach((x, i) => {
    const key = x.sale ?? x.id;
    const tied = bySale.get(key) ?? [];
    for (const j of tied) if (filings[j].date === x.date || filings[j].price === x.price || filings[j].parcel === x.parcel) join(j, i);
    bySale.set(key, [...tied, i]);
    const deal = (p) => `${x.id.slice(0, 3)}|${x.date}|${p}`;
    const price = Math.round(x.price);
    for (const p of price % 100 ? [price - 1, price, price + 1].filter((n2) => n2 % 100) : [price]) {
      const j = byPrice.get(deal(p));
      if (j != null && (price % 100 || serial(x.id) - serial(filings[j].id) <= 2)) join(j, i);
    }
    byPrice.set(deal(price), i);
    const same = byParcel.get(x.parcel) ?? [];
    for (const j of same) if (filings[j].date === x.date || filings[j].price === x.price && days(filings[j].date, x.date) <= 365) join(j, i);
    byParcel.set(x.parcel, [...same, i]);
  });
  const sales = /* @__PURE__ */ new Map();
  filings.forEach((x, i) => {
    const g = sales.get(root(i));
    if (g) g.push(x);
    else sales.set(root(i), [x]);
  });
  return [...sales.values()].flatMap((g) => {
    const x = g[g.length - 1];
    if (x.date < sinceIso || x.date > until) return [];
    return [{
      saleKey: `sdf:${g[0].id}`,
      address: x.address,
      zip: x.zip,
      saleDate: x.date,
      price: x.price,
      buyer: "",
      seller: "",
      condition: "unknown",
      parcelId: x.parcel,
      armsLength: x.market && g.every((y) => !y.against && !spoilt(y) && y.price === x.price && y.parcel === x.parcel),
      sqft: null,
      facts: { style: x.style }
    }];
  });
}

// packages/engine/src/sources/summit.ts
var SUMMIT_PAGE = "https://fiscaloffice.summitoh.net/data-downloads";
var SUMMIT_MIN_PRICE = 1e4;
var SALES = { file: "SC706_SALES", columns: ["PARCEL", "TRANSNO", "OLDOWN", "OWN1", "SALEDATE", "PRICE", "SALEVAL"] };
var PARCELS = { file: "SC731_PARDATMTD", columns: ["PARCEL", "ADRNO", "ADRDIR", "ADRSTR", "ADRSUF", "CLASS", "LUC", "ZIPCD"] };
var SUMMIT_LEAST = { sales: 12e7, parcels: 41e6 };
function summitHome(cls, use) {
  if (cls !== "R") return null;
  if (use === "550") return "condo";
  if (/^53[01]$/.test(use)) return "three family";
  return /^5[12][0-5]$/.test(use) ? use[1] === "1" ? "one family" : "two family" : null;
}
var MONTHS = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];
function summitDay(v) {
  const m = /^(\d\d)-([A-Z]{3})-(\d{4})$/.exec(v);
  const month = m ? MONTHS.indexOf(m[2]) + 1 : 0;
  if (!m || !month) return null;
  const iso7 = `${m[3]}-${String(month).padStart(2, "0")}-${m[1]}`;
  const t = Date.parse(`${iso7}T00:00:00Z`);
  return Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === iso7 ? iso7 : null;
}
var yearBefore = (iso7) => new Date(Date.parse(iso7) - 366 * 864e5).toISOString().slice(0, 10);
function cells(line, width) {
  const quick = line.slice(1, -1).split('","');
  if (quick.length === width) return quick;
  const out = [...line.matchAll(/"((?:[^"]|"")*)"(?:,|$)/g)].map((m) => m[1].replaceAll('""', '"'));
  return out.length === width ? out : null;
}
function since(month, lastYear) {
  const first = Number(month.slice(0, 4));
  const at = [0, 0, 0];
  return (b, start, end) => {
    let q = end;
    for (let quotes = 1; quotes <= 15; quotes++) {
      do
        q--;
      while (b[q] !== 34 && q > start);
      if (quotes === 7) at[0] = q;
      else if (quotes === 13) at[1] = q;
      else if (quotes === 15) at[2] = q;
    }
    const [code, price, day6] = at;
    if (b[day6 - 1] === 34) return false;
    if (b[day6 - 5] !== 45) return true;
    const year = (b[day6 - 4] - 48) * 1e3 + (b[day6 - 3] - 48) * 100 + (b[day6 - 2] - 48) * 10 + b[day6 - 1] - 48;
    if (year < first || year > lastYear || b[price - 1] === 34 && b[code - 1] === 126) return false;
    return year > first || MONTHS.indexOf(String.fromCharCode(b[day6 - 8], b[day6 - 7], b[day6 - 6])) + 1 >= Number(month.slice(5, 7));
  };
}
function ofParcels(ids2) {
  const on = new Uint8Array(1e7);
  for (const id of ids2) if (/^\d{7}$/.test(id)) on[Number(id)] = 1;
  return (b, start) => {
    let n2 = 0;
    for (let i = start + 15; i < start + 22; i++) n2 = n2 * 10 + b[i] - 48;
    return on[n2] === 1;
  };
}
function summitRecords(packed, size2, columns, want) {
  const decoder = new TextDecoder("latin1");
  const out = [];
  let rest = new Uint8Array(0);
  let place = null;
  let width = 0;
  const line = (b, start, end) => {
    if (place && !want(b, start, end)) return;
    const text6 = decoder.decode(b.subarray(start, end));
    if (!place) {
      const top = text6.slice(1, -1).split('","');
      place = columns.map((k) => top.indexOf(k));
      const gone = columns.find((_, i) => place[i] < 0);
      if (gone) throw new Error(`the file has no column ${gone}`);
      width = top.length;
      return;
    }
    const c = cells(text6, width);
    if (!c) return;
    const o = {};
    for (let i = 0; i < columns.length; i++) o[columns[i]] = (columns[i] === "ZIPCD" && /^44\d{3}$/.test(c[width - 1]) ? c[width - 1] : c[place[i]]).trim();
    out.push(o);
  };
  inflateBlocks(packed, size2, (block) => {
    let a = 0;
    for (let n2 = block.indexOf(10); n2 >= 0; n2 = block.indexOf(10, n2 + 1)) {
      if ((n2 ? block[n2 - 1] : rest[rest.length - 1]) !== 13) continue;
      if (a || !rest.length) line(block, a, n2 - 1);
      else {
        const whole = new Uint8Array(rest.length + n2);
        whole.set(rest);
        whole.set(block.subarray(0, n2), rest.length);
        line(whole, 0, whole.length - 1);
        rest = new Uint8Array(0);
      }
      a = n2 + 1;
    }
    const tail = new Uint8Array((a ? 0 : rest.length) + block.length - a);
    if (!a) tail.set(rest);
    tail.set(block.subarray(a), tail.length - (block.length - a));
    rest = tail;
    return true;
  });
  if (rest.length) line(rest, 0, rest.length);
  return out;
}
function summitLink(page, file) {
  const m = new RegExp(`href="(/sites/default/files/[^"]*/${file}(?:_\\d{1,3})?\\.zip)"`).exec(page);
  if (!m) throw new Error(`no link to ${file} on the county's page`);
  return new URL(m[1], SUMMIT_PAGE).href;
}
async function got(url, f) {
  const r = await f(url, { signal: AbortSignal.timeout(6e4) });
  if (!r.ok) {
    await r.body?.cancel();
    throw new Error(`HTTP ${r.status} for ${url.slice(url.lastIndexOf("/") + 1)}`);
  }
  return r;
}
async function records(page, t, least, want, f) {
  const zip = new Uint8Array(await (await got(summitLink(page, t.file), f)).arrayBuffer());
  const [entry2, ...more] = [...zipDirectory(zip, zip.length).values()];
  if (!entry2 || more.length) throw new Error(`${t.file} isn't a zip of one file`);
  if (entry2.size < least) throw new Error(`${t.file} is far shorter than usual`);
  const v = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
  const start = entry2.at + 30 + v.getUint16(entry2.at + 26, true) + v.getUint16(entry2.at + 28, true);
  return summitRecords(zip.subarray(start, start + entry2.packed), entry2.size, t.columns, want);
}
async function summitData(from, year, f = fetch, least = SUMMIT_LEAST) {
  const page = await (await got(SUMMIT_PAGE, f)).text();
  const transfers = await records(page, SALES, least.sales, since(yearBefore(from).slice(0, 7), year), f);
  const parcels = new Map((await records(page, PARCELS, least.parcels, ofParcels(transfers.map((t) => t.PARCEL)), f)).map((p) => [p.PARCEL, p]));
  return { transfers, parcels };
}
function deed(key, rows, parcels, dayOf2) {
  const priced = rows.filter((r) => Number(r.PRICE) >= SUMMIT_MIN_PRICE && dayOf2(r.SALEDATE));
  const use = (r) => {
    const p = parcels.get(r.PARCEL);
    return p ? summitHome(p.CLASS, p.LUC) : null;
  };
  const homes = priced.filter(use).sort((a, b) => a.PARCEL < b.PARCEL ? -1 : 1);
  if (!homes.length || rows.some((r) => r.SALEVAL === "V")) return null;
  const all = [...new Set(rows.map((r) => r.PARCEL))];
  const [first] = homes;
  return {
    key,
    no: Number(first.TRANSNO),
    date: priced.map((r) => dayOf2(r.SALEDATE)).sort()[0],
    price: Math.max(...priced.map((r) => Number(r.PRICE))),
    parcels: all,
    home: first.PARCEL,
    use: use(first),
    buyer: first.OWN1,
    seller: first.OLDOWN,
    market: rows.every((r) => r.SALEVAL === "1"),
    mixed: all.length > 1 || new Set(rows.map((r) => r.PRICE)).size > 1
  };
}
function summitHomeSales(data, sinceIso, today = /* @__PURE__ */ new Date()) {
  const until = today.toISOString().slice(0, 10);
  const from = yearBefore(sinceIso);
  const days2 = /* @__PURE__ */ new Map();
  const dayOf2 = (v) => {
    let d = days2.get(v);
    if (d === void 0) days2.set(v, d = summitDay(v));
    return d;
  };
  const rows = /* @__PURE__ */ new Map();
  for (const t of data.transfers) {
    const day6 = dayOf2(t.SALEDATE);
    if (!day6 || day6 < from || day6 > until || !t.TRANSNO || !t.PARCEL) continue;
    const key = `${day6.slice(0, 4)}|${t.TRANSNO}`;
    const g = rows.get(key);
    if (g) g.push(t);
    else rows.set(key, [t]);
  }
  const deeds = [...rows].flatMap(([key, g]) => deed(key, g, data.parcels, dayOf2) ?? []).sort((a, b) => a.date < b.date ? -1 : a.date > b.date ? 1 : a.no - b.no);
  const sameDay = /* @__PURE__ */ new Map();
  const samePrice = /* @__PURE__ */ new Map();
  const put = (m, k, d) => {
    const g = m.get(k);
    if (g) {
      if (g[g.length - 1] !== d) g.push(d);
    } else m.set(k, [d]);
    return m.get(k);
  };
  const near = deeds.map((d) => {
    const day6 = d.parcels.map((p) => put(sameDay, `${d.date}|${p}`, d));
    if (d.buyer) day6.push(put(sameDay, `${d.date}|${d.price}|${d.buyer}`, d));
    const price = d.parcels.map((p) => put(samePrice, `${d.price}|${p}`, d));
    price.push(put(samePrice, `${d.price}|#${d.no}`, d));
    return { day: day6, price };
  });
  return deeds.flatMap((d, i) => {
    if (d.date < sinceIso) return [];
    const mates = near[i].day.flatMap((g) => g.length > 1 ? g.filter((x) => x !== d) : []);
    if (mates.some((x) => x.price > d.price || x.price === d.price && x.no < d.no)) return [];
    if (near[i].price.some((g) => g.length > 1 && g.some((x) => x.date < d.date && x.date >= yearBefore(d.date)))) return [];
    const p = data.parcels.get(d.home);
    return [{
      saleKey: d.key,
      address: [p.ADRNO, p.ADRDIR, p.ADRSTR, p.ADRSUF].filter(Boolean).join(" ").replace(/ +/g, " "),
      zip: /^44\d{3}$/.test(p.ZIPCD) ? p.ZIPCD : "",
      saleDate: d.date,
      price: d.price,
      buyer: d.buyer,
      seller: d.seller,
      condition: "unknown",
      parcelId: d.home,
      armsLength: d.market && !d.mixed && !mates.length,
      sqft: null,
      facts: { style: d.use }
    }];
  });
}
async function summitPage(offset, sinceIso, today, f = fetch, least = SUMMIT_LEAST) {
  const year = Math.max(offset, Number(sinceIso.slice(0, 4)));
  const last = today.getUTCFullYear();
  const from = year > Number(sinceIso.slice(0, 4)) ? `${year}-01-01` : sinceIso;
  const data = await summitData(from, year, f, least);
  const placed = [...data.parcels.values()].filter((p) => /^44\d{3}$/.test(p.ZIPCD)).length;
  if (placed <= data.parcels.size / 2 || !data.transfers.some((t) => t.SALEVAL === "1")) throw new Error("the county's files aren't in the expected form");
  return { sales: summitHomeSales(data, from, today), next: year < last ? year + 1 : null };
}

// packages/engine/src/sources/cityHomes.ts
var text3 = (v) => String(v ?? "").replace(/\s+/g, " ").trim();
var num10 = (v) => {
  const n2 = Number(String(v ?? "").replace(/[$,]/g, ""));
  return Number.isFinite(n2) && n2 > 0 ? n2 : null;
};
var size = (v) => {
  const n2 = num10(v);
  return n2 != null && n2 >= 300 && n2 <= 15e3 ? n2 : null;
};
var zip55 = (v) => text3(v).match(/^\d{5}/)?.[0] ?? "";
var day4 = (ms) => new Date(Number(ms)).toISOString().slice(0, 10);
var chunks2 = (xs, n2) => Array.from({ length: Math.ceil(xs.length / n2) }, (_, i) => xs.slice(i * n2, i * n2 + n2));
var ids = (xs) => xs.filter((i) => /^[\w .:/-]{1,60}$/.test(i)).map((i) => `'${i}'`).join(",");
var MIN_PRICE = 1e4;
async function getJson3(url, f, init = {}, ms = 4e4) {
  const r = await f(url, { ...init, signal: AbortSignal.timeout(ms) });
  if (!r.ok) throw new Error(`county service failed: HTTP ${r.status}`);
  const b = await r.json();
  if (b?.error) throw new Error("county service failed: service error");
  return b;
}
var arc = async (layer, q, f, ms) => (await getJson3(`${layer}/query`, f, { method: "POST", body: new URLSearchParams({ f: "json", returnGeometry: "false", ...q }) }, ms)).features ?? [];
async function byId(layer, col, list, fields, f, where = "1=1") {
  const parts = chunks2([...new Set(list)], 200), out = [];
  for (const three of chunks2(parts, 3)) out.push(...(await Promise.all(three.map(async (part2) => {
    const l = ids(part2);
    return l ? (await arc(layer, { where: `${col} IN (${l}) AND (${where})`, outFields: fields }, f)).map((x) => x.attributes) : [];
  }))).flat());
  return out;
}
async function pageOf(layer, where, fields, after, f, n2 = 2e3) {
  const rows = (await arc(layer, { where: `(${where}) AND OBJECTID>${after}`, outFields: `OBJECTID,${fields}`, orderByFields: "OBJECTID", resultRecordCount: String(n2) }, f)).map((x) => x.attributes);
  const last = Number(rows.at(-1)?.OBJECTID);
  return { rows, next: rows.length && last > after ? last : null };
}
var made = (h, saleDate, price, armsLength, deedKey) => ({
  address: h.address,
  zip: h.zip,
  saleDate,
  price,
  sqft: h.sqft,
  buyer: "",
  seller: "",
  armsLength,
  condition: "unknown",
  parcelId: h.parcelId,
  lat: null,
  lng: null,
  facts: { yearBuilt: h.yearBuilt },
  ...deedKey ? { deedKey } : {}
});
var house = (o) => {
  const yearBuilt = num10(o.built);
  return { parcelId: o.id, address: text3(o.address), zip: o.zip, sqft: size(o.sqft), yearBuilt, location: o.at?.x != null && o.at?.y != null ? { lat: o.at.y, lng: o.at.x } : null, facts: { yearBuilt } };
};
var safe = (a) => /^\d{1,6}$/.test(a.number) && /^\d{5}$/.test(a.zip);
var DENVER = "https://services1.arcgis.com/zdB7qR0BtYrg0Xpl/arcgis/rest/services";
var DENVER_LOTS = `${DENVER}/ODC_PROP_PARCELS_A/FeatureServer/245`;
var DENVER_HOUSES = "RES_ABOVE_GRADE_AREA>0 AND TOT_UNITS=1 AND (D_CLASS_CN LIKE 'SFR%' OR D_CLASS_CN='RESIDENTIAL-ROWHOUSE')";
var DENVER_COLS = "SCHEDNUM,SITUS_ADDRESS_LINE1,SITUS_ZIP,RES_ABOVE_GRADE_AREA,RES_ORIG_YEAR_BUILT";
var denverHouse = (a, at) => house({ id: text3(a.SCHEDNUM), address: a.SITUS_ADDRESS_LINE1, zip: zip55(a.SITUS_ZIP), sqft: a.RES_ABOVE_GRADE_AREA, built: a.RES_ORIG_YEAR_BUILT, at });
var DENVER_DEEDS = /^(WD|SW|GW|BS)\b/;
var denver = {
  id: "co-denver",
  state: "CO",
  /** The parcel file itself: each house's newest sale. The list of every transfer needs a join that can take minutes (it graded 11.7%, this 12.6%). */
  async page(after, since2, f = fetch) {
    const { rows, next } = await pageOf(DENVER_LOTS, `${DENVER_HOUSES} AND SALE_YEAR>=${since2.slice(0, 4)} AND SALE_PRICE>=${MIN_PRICE}`, `${DENVER_COLS},SALE_YEAR,SALE_MONTHDAY,SALE_PRICE,ASAL_INSTR,RECEPTION_NUM`, after, f);
    const lots = /* @__PURE__ */ new Map();
    for (const r of rows) lots.set(text3(r.RECEPTION_NUM), (lots.get(text3(r.RECEPTION_NUM)) ?? 0) + 1);
    return { returned: rows.length, next, sales: rows.flatMap((r) => {
      const h = denverHouse(r), md = text3(r.SALE_MONTHDAY).padStart(4, "0"), date = `${r.SALE_YEAR}-${md.slice(0, 2)}-${md.slice(2)}`, price = num10(r.SALE_PRICE), deed4 = text3(r.RECEPTION_NUM);
      if (!h.zip || !price || date < since2 || !Number.isFinite(Date.parse(date))) return [];
      return [made(h, date, price, DENVER_DEEDS.test(text3(r.ASAL_INSTR)) && (!deed4 || lots.get(deed4) === 1), deed4 ? `deed:${deed4}|${date}|${Math.round(price)}` : void 0)];
    }) };
  },
  async houses(ask, f = fetch) {
    if ("ids" in ask) return (await byId(DENVER_LOTS, "SCHEDNUM", ask.ids, DENVER_COLS, f, DENVER_HOUSES)).map((a) => denverHouse(a));
    if (!safe(ask)) return [];
    return (await arc(DENVER_LOTS, { where: `(${DENVER_HOUSES}) AND SITUS_ZIP LIKE '${ask.zip}%' AND SITUS_ADDRESS_LINE1 LIKE '${ask.number} %'`, outFields: DENVER_COLS, returnCentroid: "true", outSR: "4326" }, f, 15e3)).map((x) => denverHouse(x.attributes, x.centroid));
  }
};
var COLUMBUS_SALES = "https://services1.arcgis.com/7r2Wl09a1Apy459r/arcgis/rest/services/ValidSalePoints_CYHV/FeatureServer/0";
var COLUMBUS_LOTS = "https://gis.franklincountyohio.gov/hosting/rest/services/ParcelFeatures/Parcel_Features/MapServer/0";
var COLUMBUS_HOUSES = "CLASSCD IN ('510','511')";
var COLUMBUS_COLS = "PARCELID,SITEADDRESS,ZIPCD,RESFLRAREA_AG,RESYRBLT";
var columbusHouse = (a) => house({ id: text3(a.PARCELID), address: a.SITEADDRESS, zip: zip55(a.ZIPCD), sqft: a.RESFLRAREA_AG, built: a.RESYRBLT });
var columbus = {
  id: "oh-franklin",
  state: "OH",
  /** The Auditor's own list of valid sales of one property: every row is a market sale. Each house's newest only. */
  async page(after, since2, f = fetch) {
    const { rows, next } = await pageOf(COLUMBUS_SALES, `SALE_DATE>=DATE '${since2}' AND SALE_PRICE>=${MIN_PRICE}`, "PARCELID,SALE_DATE,SALE_PRICE", after, f);
    const at = new Map((await byId(COLUMBUS_LOTS, "PARCELID", rows.map((r) => text3(r.PARCELID)), COLUMBUS_COLS, f, COLUMBUS_HOUSES)).map((a) => [text3(a.PARCELID), columbusHouse(a)]));
    return { returned: rows.length, next, sales: rows.flatMap((r) => {
      const h = at.get(text3(r.PARCELID)), p = num10(r.SALE_PRICE);
      return h && p ? [made(h, day4(r.SALE_DATE), p, true)] : [];
    }) };
  },
  async houses(ask, f = fetch) {
    if ("ids" in ask) return (await byId(COLUMBUS_LOTS, "PARCELID", ask.ids, COLUMBUS_COLS, f, COLUMBUS_HOUSES)).map(columbusHouse);
    if (!safe(ask)) return [];
    return (await arc(COLUMBUS_LOTS, { where: `${COLUMBUS_HOUSES} AND ZIPCD LIKE '${ask.zip}%' AND SITEADDRESS LIKE '${ask.number} %'`, outFields: COLUMBUS_COLS }, f, 15e3)).map((x) => columbusHouse(x.attributes));
  }
};
var DC = "https://maps2.dcgis.dc.gov/dcgis/rest/services/DCGIS_DATA";
var DC_SALES = `${DC}/Property_and_Land_WebMercator/FeatureServer/57`;
var DC_SIZES = `${DC}/Property_and_Land_WebMercator/FeatureServer/25`;
var DC_LOTS = `${DC}/Property_and_Land/MapServer/40`;
var DC_HOUSES = "USECODE IN ('011','012','013')";
var dcParcel = (id) => {
  const [a, b, ...rest] = text3(id).split(" ");
  return b && !rest.length ? a.padEnd(12 - b.length) + b : text3(id);
};
async function dcHouses(lots, f) {
  const sized = /* @__PURE__ */ new Map();
  for (const a of await byId(DC_SIZES, "SSL", lots.map((x) => dcParcel(x.SSL)), "SSL,GBA,AYB,BLDG_NUM", f, "BLDG_NUM=1")) sized.set(text3(a.SSL), a);
  if (lots.length && !sized.size && !(await arc(DC_SIZES, { where: "GBA>0", outFields: "SSL", resultRecordCount: "1" }, f, 15e3)).length) throw new Error("county service failed: the city's size file is empty");
  return lots.map((x) => {
    const a = text3(x.PREMISEADD), z = a.match(/^(.*?) WASHINGTON DC (\d{5})/), s = sized.get(text3(x.SSL));
    return house({ id: text3(x.SSL), address: z?.[1] ?? a, zip: z?.[2] ?? "", sqft: s?.GBA, built: s?.AYB });
  });
}
var dc = {
  id: "dc-washington",
  state: "DC",
  /** Every recorded sale, with the tax office's mark: Q is a sale it uses as a market price. */
  async page(after, since2, f = fetch) {
    const { rows, next } = await pageOf(DC_SALES, `SALE_DATE>=DATE '${since2}' AND SALE_PRICE>=${MIN_PRICE}`, "SSL,SALE_DATE,SALE_PRICE,QUALIFIED", after, f, 1e3);
    const lots = await byId(DC_LOTS, "SSL", rows.map((r) => String(r.SSL ?? "")), "SSL,PREMISEADD", f, DC_HOUSES);
    const at = new Map((await dcHouses(lots, f)).map((h) => [h.parcelId, h]));
    return { returned: rows.length, next, sales: rows.flatMap((r) => {
      const h = at.get(text3(r.SSL)), p = num10(r.SALE_PRICE);
      return h?.zip && p ? [made(h, day4(r.SALE_DATE), p, r.QUALIFIED === "Q")] : [];
    }) };
  },
  async houses(ask, f = fetch) {
    if (!("ids" in ask) && !safe(ask)) return [];
    const lots = "ids" in ask ? await byId(DC_LOTS, "SSL", ask.ids.map(dcParcel), "SSL,PREMISEADD", f, DC_HOUSES) : (await arc(DC_LOTS, { where: `${DC_HOUSES} AND PREMISEADD LIKE '${ask.number} %' AND PREMISEADD LIKE '% ${ask.zip}%'`, outFields: "SSL,PREMISEADD" }, f, 15e3)).map((x) => x.attributes);
    return dcHouses(lots, f);
  }
};
var MKE = "https://data.milwaukee.gov/api/3/action/package_show?id=property-sales-data";
var MKE_LOTS = "https://milwaukeemaps.milwaukee.gov/arcgis/rest/services/property/parcels_mprop/MapServer/2";
var MKE_HOUSES = "C_A_CLASS='1' AND NR_UNITS=1 AND BLDG_AREA>0";
var MKE_COLS = "TAXKEY,HOUSE_NR_LO,HOUSE_NR_SFX,SDIR,STREET,STTYPE,GEO_ZIP_CODE,BLDG_AREA,YR_BUILT";
var mkeId = (key) => `079${text3(key).padStart(10, "0")}`;
var mkeHouse = (a) => house({ id: mkeId(a.TAXKEY), address: [a.HOUSE_NR_LO, a.HOUSE_NR_SFX, a.SDIR, a.STREET, a.STTYPE].map(text3).filter(Boolean).join(" "), zip: zip55(a.GEO_ZIP_CODE), sqft: a.BLDG_AREA, built: a.YR_BUILT });
function csvRows(s) {
  const lines = s.replace(/^\uFEFF/, "").split(/\r?\n/).filter(Boolean).map((l) => (l.match(/("([^"]|"")*"|[^,]*)(,|$)/g) ?? []).slice(0, l.endsWith(",") ? void 0 : -1).map((c) => c.replace(/,$/, "").replace(/^"|"$/g, "").replace(/""/g, '"').trim()));
  const head = lines[0] ?? [];
  return lines.slice(1).map((r) => Object.fromEntries(head.map((h, i) => [h, r[i] ?? ""])));
}
var mkeDay = (v) => {
  const m = text3(v).match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  return m ? `${m[3]}-${m[1].padStart(2, "0")}-${m[2].padStart(2, "0")}` : text3(v).slice(0, 10);
};
var milwaukee = {
  id: "wi-milwaukee",
  state: "WI",
  /** One file a year, every row an arm's-length sale by the Assessor's check. A page is a year, oldest first. */
  async page(year, since2, f = fetch) {
    const from = Number(since2.slice(0, 4)), y = Math.max(year, from);
    const all = (await getJson3(MKE, f)).result?.resources ?? [], years = all.filter((r2) => /^20\d\d$/.test(text3(r2.name)) && Number(r2.name) >= y).sort((a, b) => Number(a.name) - Number(b.name));
    if (!years.length) throw new Error("no sales file on the city's page");
    const r = await f(years[0].url, { signal: AbortSignal.timeout(4e4) });
    if (!r.ok) throw new Error(`county service failed: HTTP ${r.status}`);
    const rows = csvRows(await r.text()).filter((x) => x.PropType === "Residential" && Number(x.Units) === 1);
    if (!rows.length) throw new Error("no sales in the city's file");
    const lots = new Map((await byId(MKE_LOTS, "TAXKEY", rows.map((x) => text3(x.taxkey).padStart(10, "0")), MKE_COLS, f)).map((a) => [mkeId(a.TAXKEY), mkeHouse(a)]));
    return { returned: rows.length, next: years[1] ? Number(years[1].name) : null, sales: rows.flatMap((x) => {
      const h = lots.get(mkeId(x.taxkey)), p = num10(x.Sale_price), d = mkeDay(x.Sale_date);
      return h?.zip && p && p >= MIN_PRICE && d >= since2 ? [made({ ...h, address: text3(x.Address) || h.address, sqft: size(x.FinishedSqft), yearBuilt: num10(x.Year_Built) }, d, p, true)] : [];
    }) };
  },
  async houses(ask, f = fetch) {
    if ("ids" in ask) return (await byId(MKE_LOTS, "TAXKEY", ask.ids.map((i) => i.replace(/^079(?=\d{10}$)/, "")), MKE_COLS, f, MKE_HOUSES)).map(mkeHouse);
    if (!safe(ask)) return [];
    return (await arc(MKE_LOTS, { where: `${MKE_HOUSES} AND GEO_ZIP_CODE LIKE '${ask.zip}%' AND HOUSE_NR_LO=${ask.number}`, outFields: MKE_COLS }, f, 15e3)).map((x) => mkeHouse(x.attributes));
  }
};
var COOK_PAGE = 1e3;
var suburbs = {
  id: "cook-suburbs",
  state: "IL",
  /** The same Assessor files and rules as Chicago (`markets.ts` cook), for the 30 townships outside it. */
  async page(offset, since2, f = fetch) {
    const rows = await getJson3(`${COOK_HOMES.sales}?${new URLSearchParams({
      $select: "pin,sale_date,sale_price,class,township_code,is_multisale,sale_filter_same_sale_within_365,sale_filter_less_than_10k,sale_filter_deed_type",
      $where: `sale_date >= '${since2}T00:00:00' AND township_code < '70' AND class in ('202','203','204','205','206','207','208','209','210','234','278','295')`,
      $order: "sale_date,pin,sale_price",
      $limit: String(COOK_PAGE),
      $offset: String(offset)
    })}`, f);
    const { chars, places, streets } = await cookPlaces([...new Set(rows.map((r) => pin14(r.pin)))], f, true);
    return { returned: rows.length, next: rows.length >= COOK_PAGE ? offset + rows.length : null, sales: cookToSales(rows, chars, places).filter((s) => s.price >= MIN_PRICE).map((s) => ({ ...s, address: streets.get(s.parcelId) ?? s.address })) };
  },
  async houses(ask, f = fetch) {
    if (!("ids" in ask)) return [];
    const { chars, places, streets } = await cookPlaces(ask.ids.map(pin14), f, true);
    return ask.ids.flatMap((id) => {
      const p = pin14(id), s = cookToSales([{ pin: p, sale_date: "1900-01-01", sale_price: 1, class: "202" }], chars, places)[0];
      return s ? [{ parcelId: id, address: streets.get(p) ?? p, zip: s.zip, sqft: s.sqft, yearBuilt: s.facts?.yearBuilt ?? null, location: s.lat != null && s.lng != null ? { lat: s.lat, lng: s.lng } : null, facts: s.facts }] : [];
    });
  }
};
var CITY_HOMES = [milwaukee, columbus, denver, dc, suburbs];

// packages/engine/src/sources/franklin.ts
var FRANKLIN_FILES = "https://apps.franklincountyauditor.com/Outside_User_Files/";
var FRANKLIN_MIN_PRICE = 1e4;
var FRANKLIN_SALES = [
  { name: "Sales010.txt", least: 107e6 },
  { name: "Sales020-277.txt", least: 87e6 },
  { name: "Sales410-610.txt", least: 51e6 }
];
var COLUMNS2 = ["PARCEL ID", "SALEDT", "NOPAR", "INSTRUNO", "VALID", "SALETYPE", "PRICE"];
function franklinHome(use) {
  const m = /^5([123])[0-5]$/.exec(use ?? "");
  if (m) return ["one family", "two family", "three family"][Number(m[1]) - 1];
  return /^55[0-3]$/.test(use ?? "") ? "condo" : null;
}
function franklinDay(v) {
  const m = /^(\d\d)\/(\d\d)\/(\d{4})$/.exec(v);
  if (!m) return null;
  const iso7 = `${m[3]}-${m[1]}-${m[2]}`;
  const t = Date.parse(`${iso7}T00:00:00Z`);
  return Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === iso7 ? iso7 : null;
}
var franklinParcelId = (id) => id.replace(/-00$/, "");
var yearBefore2 = (iso7) => new Date(Date.parse(iso7) - 366 * 864e5).toISOString().slice(0, 10);
var TAB = 9;
var LF = 10;
var CR = 13;
var SLASH = 47;
var DAY = [7, 8, 9, 10, 1, 2, 4, 5];
function franklinTransfers(packed, size2, fromIso) {
  const from = Number(fromIso.replaceAll("-", ""));
  const decoder = new TextDecoder("latin1");
  const out = [];
  let place = null;
  let width = 0;
  let rest = new Uint8Array(0);
  const line = (b, start, stop) => {
    const end = b[stop - 1] === CR ? stop - 1 : stop;
    if (place) {
      let i = b.indexOf(TAB, start);
      i = i < 0 ? i : b.indexOf(TAB, i + 1);
      if (i < 0 || i + 11 > end || b[i + 3] !== SLASH || b[i + 6] !== SLASH) return;
      let day6 = 0;
      for (const k of DAY) day6 = day6 * 10 + b[i + k] - 48;
      if (day6 < from) return;
    }
    const c = decoder.decode(b.subarray(start, end)).split("	");
    if (!place) {
      c[0] = c[0].replace(/^[^A-Z]+/, "");
      place = COLUMNS2.map((k) => c.indexOf(k));
      const gone = COLUMNS2.find((_, k) => place[k] < 0);
      if (gone) throw new Error(`the sales file has no column ${gone}`);
      width = c.length;
      return;
    }
    if (c.length !== width || !(Number(c[place[COLUMNS2.indexOf("PRICE")]].replaceAll('"', "")) >= FRANKLIN_MIN_PRICE)) return;
    const r = {};
    COLUMNS2.forEach((k, n2) => {
      r[k] = c[place[n2]].replaceAll('"', "").trim();
    });
    out.push(r);
  };
  inflateBlocks(packed, size2, (block) => {
    let a = 0;
    for (let n2 = block.indexOf(LF); n2 >= 0; n2 = block.indexOf(LF, a)) {
      if (rest.length) {
        const whole = new Uint8Array(rest.length + n2);
        whole.set(rest);
        whole.set(block.subarray(0, n2), rest.length);
        rest = new Uint8Array(0);
        line(whole, 0, whole.length);
      } else if (n2 > a) line(block, a, n2);
      a = n2 + 1;
    }
    const tail = new Uint8Array(rest.length + block.length - a);
    tail.set(rest);
    tail.set(block.subarray(a), rest.length);
    rest = tail;
    return true;
  });
  if (rest.length) line(rest, 0, rest.length);
  return out;
}
var folders = (page, name) => [...new Set([...page.matchAll(/">([^<>]{1,60})<\/A>/gi)].map((m) => m[1]).filter((n2) => name.test(n2)))].sort().reverse();
async function got2(url, f, range) {
  const r = await f(url, { ...range ? { headers: { Range: `bytes=${range}` } } : {}, signal: AbortSignal.timeout(6e4) });
  if (r.status !== (range ? 206 : 200)) {
    await r.body?.cancel();
    throw new Error(`HTTP ${r.status} for ${decodeURI(url.slice(FRANKLIN_FILES.length)) || "the file list"}`);
  }
  return r;
}
async function franklinZip(f = fetch) {
  for (const year of folders(await (await got2(FRANKLIN_FILES, f)).text(), /^20\d\d$/).slice(0, 2)) {
    for (const month of folders(await (await got2(`${FRANKLIN_FILES}${year}/`, f)).text(), /^20\d\d-\d\d-\d\d Appraisal$/).slice(0, 2)) {
      const at = `${FRANKLIN_FILES}${year}/${encodeURIComponent(month)}/`;
      if ((await (await got2(at, f)).text()).includes(">Tab-Delimited.zip<")) return `${at}Tab-Delimited.zip`;
    }
  }
  throw new Error("no monthly file in the county's list");
}
async function packedFile(url, want, least, f) {
  const end = await got2(url, f, "-65536");
  const length = Number(/\/(\d+)$/.exec(end.headers.get("content-range") ?? "")?.[1]);
  const e = zipDirectory(new Uint8Array(await end.arrayBuffer()), length).get(want.name);
  if (!e) throw new Error(`${want.name} isn't in the zip`);
  if (e.size < least) throw new Error(`${want.name} is far shorter than usual`);
  const r = await got2(url, f, `${e.at}-${e.at + e.packed + 1e3}`);
  if (r.headers.get("etag") !== end.headers.get("etag")) {
    await r.body?.cancel();
    throw new Error("the file was replaced while it was read");
  }
  const b = new Uint8Array(await r.arrayBuffer());
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  if (v.getUint32(0, true) !== 67324752) throw new Error("zip isn't in the expected form");
  const start = 30 + v.getUint16(26, true) + v.getUint16(28, true);
  if (b.length < start + e.packed) throw new Error("the file came back short");
  return { packed: b.subarray(start, start + e.packed), size: e.size };
}
function deed2(key, date, rows, lots, held, away) {
  const price = Math.max(...rows.map((r) => Number(r.PRICE) || 0));
  if (price < FRANKLIN_MIN_PRICE) return null;
  const parcels = [...new Set(rows.map((r) => franklinParcelId(r["PARCEL ID"])))].sort();
  const built = new Set(rows.filter((r) => !r.SALETYPE.startsWith("1")).map((r) => franklinParcelId(r["PARCEL ID"])));
  const id = parcels.find((p) => built.has(p) && franklinHome(lots.get(p)?.CLASSCD ?? null));
  if (!id) return null;
  const home = lots.get(id);
  const more = rows.some((r) => Number(r.NOPAR) > parcels.length || parcels.length === 1 && r.VALID.startsWith("17 "));
  return {
    key,
    no: Number(rows[0].INSTRUNO) || 0,
    date,
    held: parcels.some((p) => /^51[01]$/.test(lots.get(p)?.CLASSCD ?? "") && held.has(`${p}|${date}`)) || more && away.has(`${date}|${price}`),
    price,
    parcels,
    home,
    use: franklinHome(home.CLASSCD),
    market: parcels.length === 1 && rows.every((r) => r.VALID === "0 - VALID" && r.SALETYPE.startsWith("2") && Number(r.NOPAR) === 1 && Number(r.PRICE) === price)
  };
}
var WHOLE2 = /^(\d{7}|\d{9})$/;
var beside = (a, b) => a.slice(0, 4) === b.slice(0, 4) && Math.abs(Number(a.slice(4)) - Number(b.slice(4))) <= 50;
function franklinHomeSales(transfers, lots, held, sinceIso, today = /* @__PURE__ */ new Date()) {
  const until = today.toISOString().slice(0, 10);
  const from = yearBefore2(sinceIso);
  const rows = /* @__PURE__ */ new Map();
  for (const t of transfers) {
    const date = franklinDay(t.SALEDT);
    if (!date || date < from || date > until) continue;
    const key = WHOLE2.test(t.INSTRUNO) ? `${date.slice(0, 4)}|${t.INSTRUNO}` : `${franklinParcelId(t["PARCEL ID"])}|${date}|${Number(t.PRICE) || 0}`;
    const g = rows.get(key);
    if (g) {
      g.rows.push(t);
      if (date < g.date) g.date = date;
    } else rows.set(key, { date, rows: [t] });
  }
  const here = new Set(transfers.map((t) => t["PARCEL ID"].slice(0, 3)));
  const away = new Set([...held].filter(([k]) => !here.has(k.slice(0, 3))).map(([k, price]) => `${k.split("|")[1]}|${price}`));
  const deeds = [...rows].flatMap(([key, g]) => deed2(key, g.date, g.rows, lots, held, away) ?? []).sort((a, b) => a.date < b.date ? -1 : a.date > b.date ? 1 : a.no - b.no || (a.key < b.key ? -1 : 1));
  const byHouse = /* @__PURE__ */ new Map();
  const byPrice = /* @__PURE__ */ new Map();
  const put = (m, k, d) => {
    const g = m.get(k);
    if (g) g.push(d);
    else m.set(k, [d]);
  };
  const order = /* @__PURE__ */ new Map();
  for (const d of deeds) {
    order.set(d, order.size);
    for (const p of d.parcels) put(byHouse, p, d);
    put(byPrice, `${d.date}|${d.price}`, d);
  }
  return deeds.flatMap((d) => {
    if (d.date < sinceIso || d.held) return [];
    const same = d.parcels.flatMap((p) => byHouse.get(p)).filter((x) => x !== d);
    const day6 = same.filter((x) => x.date === d.date);
    const again = same.filter((x) => x.price === d.price && x.date >= yearBefore2(d.date) && d.date >= yearBefore2(x.date));
    const pack = byPrice.get(`${d.date}|${d.price}`).filter((x) => x !== d && d.no > 0 && x.no > 0 && Math.abs(x.no - d.no) <= 3 && beside(x.home.PARCELID, d.home.PARCELID));
    if ([...day6, ...again, ...pack].some((x) => x.held)) return [];
    if (day6.some((x) => x.price > d.price || x.price === d.price && order.get(x) < order.get(d)) || pack.some((x) => x.no < d.no)) return [];
    if (again.some((x) => x.date < d.date)) return [];
    const zip = (d.home.ZIPCD ?? "").slice(0, 5);
    return [{
      saleKey: d.key,
      address: (d.home.SITEADDRESS ?? "").replace(/ +/g, " ").trim() || d.home.PARCELID,
      zip: /^4[345]\d{3}$/.test(zip) ? zip : "",
      saleDate: d.date,
      price: d.price,
      buyer: "",
      seller: "",
      condition: "unknown",
      parcelId: d.home.PARCELID,
      armsLength: d.market && !day6.length && !pack.length,
      sqft: null,
      facts: { style: d.use }
    }];
  });
}
async function heldSales(sinceIso, f) {
  const held = /* @__PURE__ */ new Map();
  for (let after = 0; after != null; ) {
    const p = await pageOf(COLUMBUS_SALES, `SALE_DATE>=DATE '${sinceIso}' AND SALE_PRICE>=${FRANKLIN_MIN_PRICE}`, "PARCELID,SALE_DATE,SALE_PRICE", after, f);
    for (const r of p.rows) held.set(`${String(r.PARCELID).trim()}|${new Date(Number(r.SALE_DATE)).toISOString().slice(0, 10)}`, Math.round(Number(r.SALE_PRICE)));
    after = p.next;
  }
  return held;
}
async function franklinPage(offset, sinceIso, today, f = fetch, least) {
  const file = FRANKLIN_SALES[offset];
  if (!file) throw new Error("no such sales file");
  const held = await heldSales(sinceIso, f);
  if (!held.size && (await arc(COLUMBUS_SALES, { where: "1=1", outFields: "OBJECTID", resultRecordCount: "1" }, f)).length === 0) throw new Error("the list of valid sales is empty");
  const { packed, size: size2 } = await packedFile(await franklinZip(f), file, least ?? file.least, f);
  const priced = franklinTransfers(packed, size2, yearBefore2(sinceIso));
  const recent = new Set(priced.filter((t) => (franklinDay(t.SALEDT) ?? "") >= sinceIso).map((t) => t["PARCEL ID"]));
  const transfers = priced.filter((t) => recent.has(t["PARCEL ID"]));
  const ids2 = [...recent].map(franklinParcelId);
  const lots = new Map((await byId(COLUMBUS_LOTS, "PARCELID", ids2, "PARCELID,SITEADDRESS,ZIPCD,CLASSCD", f)).map((a) => [String(a.PARCELID).trim(), a]));
  if (lots.size <= ids2.length / 2 || !transfers.some((t) => t.VALID === "0 - VALID")) throw new Error("the county's files aren't in the expected form");
  return { sales: franklinHomeSales(transfers, lots, held, sinceIso, today), next: offset + 1 < FRANKLIN_SALES.length ? offset + 1 : null };
}

// packages/engine/src/sources/hamilton.ts
var HAMILTON_FILES = "https://www.hamiltontn.gov/_downloadsAssessor/";
var HAMILTON_MIN_PRICE = 1e4;
var HAMILTON_LEAST = { parcels: 97e6, buildings: 115e6 };
var HAMILTON_LOT_PPSF = 60;
var HAMILTON_LAND = 7e4;
var HAMILTON_COURT_BOOKS = 1e3;
var COLUMNS3 = ["OWNER_NAME_1", "ST_ADDRESS", "MAP", "GROUP", "PARCEL", "STATE_GRID", "MAIL_ST_NAME", "MAIL_STATE", "MAIL_ZIP", "LAND_USE_CODE", "LAND_VALUE"];
var SLOTS = [1, 2, 3, 4];
var DEED = ["DATE", "CONSIDERATION", "BOOK", "PAGE", "TYPE", "CONF"];
function hamiltonHome(use, building) {
  switch (Number(use)) {
    case 111:
      return "one family";
    case 112:
    case 114:
      return "two family";
    case 115:
      return "three family";
    case 116:
      return "condo";
    case 118:
      return { "Town Home": "town home", "Condominium": "condo", "Single - Family Residence": "one family" }[building ?? ""] ?? null;
    default:
      return null;
  }
}
function hamiltonDay(v) {
  const m = /^(\d\d)-(\d\d)-(\d{4})$/.exec(v);
  if (!m) return null;
  const iso7 = `${m[3]}-${m[1]}-${m[2]}`;
  const t = Date.parse(`${iso7}T00:00:00Z`);
  return Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === iso7 ? iso7 : null;
}
var yearBefore3 = (iso7) => new Date(Date.parse(iso7) - 366 * 864e5).toISOString().slice(0, 10);
function cells2(line, want) {
  const out = [];
  const put = (from, to) => out.push(!want || want.has(out.length) ? line.slice(from, to).replaceAll('""', '"').trim() : "");
  for (let i = 0; i <= line.length; ) {
    let end;
    if (line.charCodeAt(i) === QUOTE) {
      end = line.indexOf('"', i + 1);
      while (end >= 0 && line.charCodeAt(end + 1) === QUOTE) end = line.indexOf('"', end + 2);
      if (end < 0) break;
      put(i + 1, end);
      end++;
    } else {
      end = line.indexOf(",", i);
      if (end < 0) end = line.length;
      put(i, end);
    }
    i = end + 1;
  }
  return out;
}
var QUOTE = 34;
var DASH = 45;
var CR2 = 13;
var LF2 = 10;
var LAST_DAY = 10;
var FIRST_DAY = 25;
function soldIn(b, start, end, first, last) {
  let q = end;
  for (let field = 1; field <= FIRST_DAY; field++) {
    do
      q--;
    while (q > start && b[q] !== QUOTE);
    if (q <= start) return true;
    if (field >= LAST_DAY && field % 5 === 0) {
      if (b[q - 5] !== DASH) {
        if (b[q - 1] !== QUOTE) return true;
      } else {
        const year = (b[q - 4] - 48) * 1e3 + (b[q - 3] - 48) * 100 + (b[q - 2] - 48) * 10 + b[q - 1] - 48;
        if (year >= first && year <= last) return true;
      }
    }
    do
      q--;
    while (q > start && b[q] !== QUOTE);
  }
  return false;
}
function hamiltonParcels(packed, size2, first, last) {
  const decoder = new TextDecoder("latin1");
  const kept = [];
  let top = null;
  let rest = new Uint8Array(0);
  const line = (b, start, end) => {
    if (!soldIn(b, start, end, first, last)) return;
    const text6 = decoder.decode(b.subarray(start, end));
    if (text6.startsWith('"GISLINK"')) top = cells2(text6);
    else kept.push(text6);
  };
  inflateBlocks(packed, size2, (block) => {
    let a = 0;
    for (let n2 = block.indexOf(LF2); n2 >= 0; n2 = block.indexOf(LF2, n2 + 1)) {
      if ((n2 ? block[n2 - 1] : rest[rest.length - 1]) !== CR2) continue;
      if (a || !rest.length) line(block, a, n2 - 1);
      else {
        const whole = new Uint8Array(rest.length + n2);
        whole.set(rest);
        whole.set(block.subarray(0, n2), rest.length);
        line(whole, 0, whole.length - 1);
        rest = new Uint8Array(0);
      }
      a = n2 + 1;
    }
    const tail = new Uint8Array((a ? 0 : rest.length) + block.length - a);
    if (!a) tail.set(rest);
    tail.set(block.subarray(a), tail.length - (block.length - a));
    rest = tail;
    return true;
  });
  if (rest.length) line(rest, 0, rest.length);
  if (!top) throw new Error("the parcel file has no line of column names");
  const names = top;
  const at = (name) => {
    const i = names.indexOf(name);
    if (i < 0) throw new Error(`the parcel file has no column ${name}`);
    return i;
  };
  const place = COLUMNS3.map(at);
  const deedAt = SLOTS.map((n2) => DEED.map((k) => at(`SALE_${n2}_${k}`)));
  const want = /* @__PURE__ */ new Set([...place, ...deedAt.flat()]);
  return kept.flatMap((text6) => {
    const c = cells2(text6, want);
    if (c.length < names.length || c.length > names.length + 2) return [];
    const p = { deeds: [] };
    COLUMNS3.forEach((k, i) => {
      p[k] = c[place[i]];
    });
    for (const d of deedAt) {
      if (!(Number(c[d[0]].slice(-4)) >= first - 1)) continue;
      const [DATE, CONSIDERATION, BOOK, PAGE, TYPE, CONF] = d.map((i) => c[i]);
      p.deeds.push({ DATE, CONSIDERATION, BOOK, PAGE, TYPE, CONF });
    }
    return [p];
  });
}
var RECORD2 = 1002;
var idOf = (p) => p.MAP.padEnd(12) + p.GROUP.padEnd(12) + p.PARCEL.padEnd(12);
function hash(b, a) {
  let h = 0;
  for (let i = a; i < a + 36; i++) h = Math.imul(h, 31) + b[i] | 0;
  return h;
}
function hamiltonBuildings(packed, size2, ids2) {
  if (size2 % RECORD2) throw new Error("the building file isn't in the expected form");
  const decoder = new TextDecoder("latin1");
  const out = /* @__PURE__ */ new Map();
  const encoder = new TextEncoder();
  const hashes = new Set([...ids2].map((id) => hash(encoder.encode(id), 0)));
  const record = (b, a) => {
    if (b[a + RECORD2 - 2] !== CR2 || b[a + RECORD2 - 1] !== LF2) throw new Error("the building file isn't in the expected form");
    if (!hashes.has(hash(b, a))) return;
    const id = decoder.decode(b.subarray(a, a + 36));
    if (!ids2.has(id)) return;
    const text6 = decoder.decode(b.subarray(a, a + 530));
    const card = Number(text6.slice(520, 530));
    if ((out.get(id)?.card ?? Infinity) <= card) return;
    const year = Number(text6.slice(156, 160)), sqft = Math.round(Number(text6.slice(180, 200)) / 1e5);
    out.set(id, { card, type: text6.slice(46, 96).trim(), yearBuilt: year >= 1700 ? year : null, sqft: sqft >= 300 && sqft <= 2e4 ? sqft : null });
  };
  const part2 = new Uint8Array(RECORD2);
  let have = 0;
  inflateBlocks(packed, size2, (block) => {
    let a = 0;
    if (have) {
      a = Math.min(RECORD2 - have, block.length);
      part2.set(block.subarray(0, a), have);
      have += a;
      if (have < RECORD2) return true;
      record(part2, 0);
      have = 0;
    }
    for (; a + RECORD2 <= block.length; a += RECORD2) record(block, a);
    part2.set(block.subarray(a));
    have = block.length - a;
    return true;
  });
  return out;
}
async function packedFile2(name, least, f) {
  const r = await f(`${HAMILTON_FILES}${name}.zip`, { signal: AbortSignal.timeout(6e4) });
  if (!r.ok) {
    await r.body?.cancel();
    throw new Error(`HTTP ${r.status} for ${name}.zip`);
  }
  const zip = new Uint8Array(await r.arrayBuffer());
  const [entry2, ...more] = [...zipDirectory(zip, zip.length).values()];
  if (!entry2 || more.length) throw new Error(`${name}.zip isn't a zip of one file`);
  if (entry2.size < least) throw new Error(`${name} is far shorter than usual`);
  const v = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
  const start = entry2.at + 30 + v.getUint16(entry2.at + 26, true) + v.getUint16(entry2.at + 28, true);
  return { packed: zip.subarray(start, start + entry2.packed), size: entry2.size };
}
async function hamiltonData(from, year, f = fetch, least = HAMILTON_LEAST) {
  let file = await packedFile2("AssessorExportCSV", least.parcels, f);
  const parcels = hamiltonParcels(file.packed, file.size, Number(from.slice(0, 4)), year);
  file = { packed: new Uint8Array(0), size: 0 };
  const homes = parcels.filter((p) => hamiltonHome(p.LAND_USE_CODE, "Town Home"));
  if (!homes.length) return { parcels: [], buildings: /* @__PURE__ */ new Map() };
  file = await packedFile2("AssessorBuildingExport", least.buildings, f);
  const buildings = hamiltonBuildings(file.packed, file.size, new Set(homes.map(idOf)));
  if (buildings.size <= homes.length / 2) throw new Error("the county's files don't match each other");
  return { parcels, buildings };
}
var priceOf2 = (d) => {
  const n2 = Number(d.CONSIDERATION);
  return Number.isFinite(n2) ? n2 : 0;
};
function lotOnly(p, b, date, price) {
  return !!b?.yearBuilt && !!b.sqft && b.yearBuilt >= Number(date.slice(0, 4)) && price - (Number(p.LAND_VALUE) || HAMILTON_LAND) < HAMILTON_LOT_PPSF * b.sqft;
}
function transfer(key, date, rows, buildings, court) {
  const use = (r) => hamiltonHome(r.parcel.LAND_USE_CODE, buildings.get(idOf(r.parcel))?.type);
  const homes = rows.filter((r) => priceOf2(r.deed) >= HAMILTON_MIN_PRICE && use(r)).sort((a, b) => a.parcel.STATE_GRID < b.parcel.STATE_GRID ? -1 : 1);
  if (!homes.length || rows.some((r) => r.deed.TYPE === "D" || r.deed.CONF === "V")) return null;
  const price = Math.max(...homes.map((r) => priceOf2(r.deed)));
  const [{ parcel: home, deed: deed4, buyer }] = homes;
  const building = buildings.get(idOf(home));
  const parcels = [...new Set(rows.map((r) => r.parcel.STATE_GRID))];
  if (!court && parcels.length === 1 && lotOnly(home, building, date, price)) return null;
  return {
    key,
    book: deed4.BOOK,
    page: Number(deed4.PAGE),
    date,
    price,
    parcels,
    home,
    use: use(homes[0]),
    building,
    buyer,
    court,
    // the codes are blank on recent sales; W is a warranty deed and C a confirmed sale, anything else is not an ordinary one
    market: parcels.length === 1 && rows.every((r) => /^W?$/.test(r.deed.TYPE) && /^C?$/.test(r.deed.CONF))
  };
}
function hamiltonHomeSales(data, sinceIso, toIso) {
  const from = yearBefore3(sinceIso);
  const days2 = /* @__PURE__ */ new Map();
  const dayOf2 = (v) => {
    let d = days2.get(v);
    if (d === void 0) days2.set(v, d = hamiltonDay(v));
    return d;
  };
  const keyOf2 = (deed4) => {
    const date = dayOf2(deed4.DATE);
    return date && date >= from && date <= toIso && deed4.BOOK && deed4.PAGE ? `${date.slice(0, 4)}|${deed4.BOOK}|${deed4.PAGE}` : null;
  };
  const rows = /* @__PURE__ */ new Map();
  const books = /* @__PURE__ */ new Map();
  for (const parcel of data.parcels) {
    const home = hamiltonHome(parcel.LAND_USE_CODE, "Town Home");
    for (const deed4 of parcel.deeds) {
      const key = keyOf2(deed4);
      if (!key) continue;
      const year = key.slice(0, 4);
      const l = books.get(year);
      if (l) l.push(Number(deed4.BOOK) || 0);
      else books.set(year, [Number(deed4.BOOK) || 0]);
      if (home && priceOf2(deed4) >= HAMILTON_MIN_PRICE) rows.set(key, { date: dayOf2(deed4.DATE), rows: [] });
    }
  }
  for (const parcel of data.parcels) {
    parcel.deeds.forEach((deed4, slot2) => {
      const key = keyOf2(deed4);
      const g = key ? rows.get(key) : void 0;
      if (!g) return;
      g.rows.push({ parcel, deed: deed4, buyer: slot2 === 0 ? parcel.OWNER_NAME_1 : "" });
      const date = dayOf2(deed4.DATE);
      if (date < g.date) g.date = date;
    });
  }
  const order = (a, b) => a.date < b.date ? -1 : a.date > b.date ? 1 : Number(a.book) - Number(b.book) || a.page - b.page;
  const middle = new Map([...books].map(([y, l]) => [y, l.sort((a, b) => a - b)[l.length >> 1]]));
  const court = (key, book) => Number(book) < (middle.get(key.slice(0, 4)) ?? 0) - HAMILTON_COURT_BOOKS;
  const all = [...rows].flatMap(([key, g]) => transfer(key, g.date, g.rows, data.buildings, court(key, g.rows[0].deed.BOOK)) ?? []).sort(order);
  const beside2 = /* @__PURE__ */ new Map();
  const put = (k, t) => {
    const g = beside2.get(k);
    if (g) g.push(t);
    else beside2.set(k, [t]);
    return beside2.get(k);
  };
  const near = all.map((t) => ({
    house: t.parcels.map((p) => put(`${t.date}|${p}`, t)),
    price: put(`${t.date}|${t.price}`, t),
    again: t.parcels.map((p) => put(`${t.price}|${p}`, t))
  }));
  return all.flatMap((t, i) => {
    if (t.date < sinceIso || t.court) return [];
    const { house: house2, price, again } = near[i];
    const mates = [...house2.flat(), ...price.filter((x) => t.buyer && x.buyer === t.buyer || x.book === t.book && Math.abs(x.page - t.page) <= 3)].filter((x) => x !== t);
    if (house2.some((g) => g.some((x) => x.court))) return [];
    if (mates.some((x) => x.price > t.price || x.price === t.price && order(x, t) < 0)) return [];
    if (again.some((g) => g.some((x) => x.date < t.date && x.date >= yearBefore3(t.date)))) return [];
    const { home, building } = t;
    const zip = /^(37[34]\d\d)/.exec(home.MAIL_ZIP)?.[1];
    return [{
      saleKey: t.key,
      address: home.ST_ADDRESS.replace(/ +/g, " "),
      zip: zip && home.MAIL_STATE === "TN" && home.MAIL_ST_NAME === home.ST_ADDRESS ? zip : "",
      saleDate: t.date,
      price: t.price,
      buyer: t.buyer,
      seller: "",
      condition: "unknown",
      parcelId: home.STATE_GRID.replace(/ +/g, " "),
      armsLength: t.market && !mates.length,
      sqft: building?.sqft ?? null,
      facts: { yearBuilt: building?.yearBuilt ?? null, style: t.use }
    }];
  });
}
async function hamiltonPage(offset, sinceIso, today, f = fetch, least = HAMILTON_LEAST) {
  const year = Math.max(offset, Number(sinceIso.slice(0, 4)));
  const last = today.getUTCFullYear();
  const from = year > Number(sinceIso.slice(0, 4)) ? `${year}-01-01` : sinceIso;
  const until = year < last ? `${year}-12-31` : today.toISOString().slice(0, 10);
  const data = await hamiltonData(from, year, f, least);
  if (!data.parcels.length && year < last) throw new Error(`the parcel file has no home sold in ${year}`);
  return { sales: hamiltonHomeSales(data, from, until), next: year < last ? year + 1 : null };
}

// packages/engine/src/sources/allegheny.ts
var ALLEGHENY_SQL = "https://data.wprdc.org/api/3/action/datastore_search_sql";
var SALES2 = '"5bbe6c55-bce6-4edb-9d04-68edeb6bf7b1"';
var ROLL = '"9a1c60bd-f9f7-4aba-aeb7-af8c3aaa44e5"';
var ALLEGHENY_PAGE = 1e4;
var ALLEGHENY_FULL = 505e3;
var ALLEGHENY_MIN_PRICE = 1e4;
var HOMES2 = ["SINGLE FAMILY", "TOWNHOUSE", "ROWHOUSE", "CONDOMINIUM", "TWO FAMILY", "THREE FAMILY", "FOUR FAMILY", "MOBILE HOME", "MOBILE HOME (IN PARK)"];
var NOT_A_SALE = ["CO", "CF", "ML"];
var VALID = "0";
function alleghenyPageUrl(sinceIso, offset) {
  const rank = (t) => `(CASE WHEN ${t}."SALECODE" = '99' THEN 1 ELSE 0 END, ${t}."SALEDATE", ${t}."DEEDBOOK", ${t}."DEEDPAGE")`;
  const sql = `SELECT s."PARID", s."FULL_ADDRESS", s."PROPERTYZIP", s."SALEDATE", s."PRICE", s."DEEDBOOK", s."DEEDPAGE", s."SALECODE", s."INSTRTYP",
 a."USEDESC", a."FINISHEDLIVINGAREA", a."YEARBLT", a."LOTAREA", a."BEDROOMS", a."FULLBATHS", a."HALFBATHS", a."STORIES", a."STYLEDESC",
 EXISTS (SELECT 1 FROM ${SALES2} o WHERE o."PARID" = s."PARID" AND o."PRICE" >= ${ALLEGHENY_MIN_PRICE} AND o."INSTRTYP" NOT IN (${NOT_A_SALE.map((x) => `'${x}'`).join(", ")})
  AND (o."DEEDBOOK", o."DEEDPAGE") <> (s."DEEDBOOK", s."DEEDPAGE")
  AND (o."SALEDATE" = s."SALEDATE" OR (o."PRICE" = s."PRICE" AND o."SALEDATE" BETWEEN s."SALEDATE" - 365 AND s."SALEDATE" + 365))
  AND ${rank("o")} < ${rank("s")}) AS again,
 (SELECT count(*) FROM ${SALES2}) AS in_file
 FROM ${SALES2} s LEFT JOIN ${ROLL} a ON a."PARID" = s."PARID"
 WHERE s."SALEDATE" >= '${sinceIso}'
 ORDER BY s."DEEDBOOK", s."DEEDPAGE", s."SALEDATE", s."PARID", s."PRICE", s."_id" LIMIT ${ALLEGHENY_PAGE} OFFSET ${offset}`;
  return `${ALLEGHENY_SQL}?${new URLSearchParams({ sql: sql.replace(/\n */g, " ") })}`;
}
var text4 = (v) => String(v ?? "").replace(/ +/g, " ").trim();
var num11 = (v) => {
  const n2 = v == null || v === "" ? NaN : Number(v);
  return Number.isFinite(n2) && n2 > 0 ? n2 : null;
};
var day5 = (v) => {
  const iso7 = text4(v).slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(iso7) && Number.isFinite(Date.parse(`${iso7}T00:00:00Z`)) ? iso7 : null;
};
var deed3 = (r) => {
  const [b, p] = [text4(r.DEEDBOOK), text4(r.DEEDPAGE)];
  return /[^0]/.test(b) && /[^0]/.test(p) ? `deed:${b}-${p}` : `${text4(r.PARID)}|${day5(r.SALEDATE)}|${num11(r.PRICE)}`;
};
function alleghenyRows(page) {
  const rows = page?.result?.records;
  if (!Array.isArray(rows) || !rows.length) throw new Error("no rows in the answer");
  if (!(Number(rows[0].in_file) >= ALLEGHENY_FULL)) throw new Error(`the sales file is being written again (${rows[0].in_file} rows)`);
  return rows;
}
function alleghenyWhole(rows) {
  if (rows.length < ALLEGHENY_PAGE) return rows;
  const last = deed3(rows[rows.length - 1]);
  let n2 = rows.length;
  while (n2 > 0 && deed3(rows[n2 - 1]) === last) n2--;
  return n2 > 0 ? rows.slice(0, n2) : rows;
}
function salesOn(rows) {
  const out = [];
  for (const r of rows) {
    const same = out.filter((g) => g.some((x) => day5(x.SALEDATE) === day5(r.SALEDATE) || num11(x.PRICE) === num11(r.PRICE)));
    for (const g of same) out.splice(out.indexOf(g), 1);
    out.push([...same.flat(), r]);
  }
  return out;
}
function alleghenyHomeSales(rows, sinceIso, today = /* @__PURE__ */ new Date()) {
  const until = today.toISOString().slice(0, 10);
  const deeds = /* @__PURE__ */ new Map();
  for (const r of rows) deeds.set(deed3(r), [...deeds.get(deed3(r)) ?? [], r]);
  const out = [];
  for (const [key, all] of deeds) {
    for (const lots of salesOn(all)) {
      const homes = lots.filter((x) => {
        const [p, d] = [num11(x.PRICE), day5(x.SALEDATE)];
        return HOMES2.includes(text4(x.USEDESC)) && !NOT_A_SALE.includes(text4(x.INSTRTYP)) && x.again !== true && text4(x.PARID) && p != null && p >= ALLEGHENY_MIN_PRICE && d != null && d >= sinceIso && d <= until;
      });
      if (!homes.length) continue;
      const r = homes.reduce((a, b) => {
        const [x, y] = [day5(a.SALEDATE), day5(b.SALEDATE)];
        return y > x || y === x && num11(b.PRICE) > num11(a.PRICE) ? b : a;
      });
      const saleDate = day5(r.SALEDATE);
      const zip = text4(r.PROPERTYZIP);
      const built = num11(r.YEARBLT);
      const size2 = num11(r.FINISHEDLIVINGAREA);
      const one = lots.length === 1;
      const newer = built != null && built > Number(saleDate.slice(0, 4));
      out.push({
        deedKey: key.startsWith("deed:") ? `${key}|${saleDate}|${num11(r.PRICE)}` : key,
        // "1 TEST ST, UNIT 5, PITTSBURGH, PA 15200": the last two parts are the city and the state with its ZIP
        address: text4(r.FULL_ADDRESS).split(",").slice(0, -2).map((x) => x.trim()).join(", ") || text4(r.PARID),
        zip: /^\d{5}$/.test(zip) ? zip : "",
        saleDate,
        price: num11(r.PRICE),
        buyer: "",
        seller: "",
        condition: "unknown",
        parcelId: text4(r.PARID),
        armsLength: one && !newer && text4(r.SALECODE) === VALID,
        sqft: one && !newer && size2 != null && size2 >= 300 && size2 <= 15e3 ? size2 : null,
        facts: {
          yearBuilt: built,
          lotSqft: num11(r.LOTAREA),
          beds: num11(r.BEDROOMS),
          baths: (num11(r.FULLBATHS) ?? 0) + 0.5 * (num11(r.HALFBATHS) ?? 0) || null,
          stories: num11(r.STORIES),
          style: text4(r.STYLEDESC) || null
        }
      });
    }
  }
  return out;
}

// packages/engine/src/sources/cityZips.ts
var zips = (s) => s.split(" ");
var CITY_ZIPS = {
  "cook-suburbs": zips("60004 60005 60007 60008 60010 60016 60018 60022 60025 60026 60043 60053 60056 60062 60067 60068 60070 60074 60076 60077 60090 60091 60093 60104 60107 60120 60130 60131 60153 60154 60155 60160 60162 60163 60164 60165 60169 60171 60173 60176 60192 60193 60194 60195 60201 60202 60203 60302 60304 60305 60402 60406 60409 60411 60415 60418 60419 60422 60425 60426 60428 60429 60430 60438 60439 60443 60445 60452 60453 60455 60456 60457 60458 60459 60461 60462 60463 60464 60465 60466 60467 60469 60471 60472 60473 60475 60476 60477 60478 60480 60482 60487 60501 60513 60525 60526 60534 60546 60558 60706 60707 60712 60714 60803 60804 60805 60827"),
  "co-denver": zips("80202 80203 80204 80205 80206 80207 80209 80210 80211 80212 80216 80218 80219 80220 80222 80223 80224 80230 80231 80236 80237 80238 80239 80246 80247 80249"),
  "oh-franklin": zips("43004 43016 43017 43026 43054 43081 43085 43119 43123 43125 43201 43202 43203 43204 43205 43206 43207 43209 43211 43212 43213 43214 43215 43219 43220 43221 43222 43223 43224 43227 43228 43229 43230 43231 43232 43235"),
  "wi-milwaukee": zips("53202 53204 53205 53206 53207 53208 53209 53210 53211 53212 53213 53214 53215 53216 53218 53219 53220 53221 53222 53223 53224 53225 53226 53227 53228"),
  "dc-washington": zips("20001 20002 20003 20005 20007 20008 20009 20010 20011 20012 20015 20016 20017 20018 20019 20020 20024 20032 20036 20037")
};

// packages/engine/src/coverage.ts
var MARKETS = [
  { id: "detroit", name: "Detroit", state: "MI", zips: ["482"], tier: "A", status: "live", prices: "City of Detroit sales records", sizes: true },
  { id: "cook", name: "Chicago", state: "IL", zips: ["606"], tier: "A", status: "bench", prices: "Cook County Assessor sales", sizes: true, note: "Graded on the City of Chicago townships", value: { lowCushion: 0.15 } },
  { id: "philadelphia", name: "Philadelphia", state: "PA", zips: ["191"], tier: "A", status: "bench", prices: "Philadelphia Department of Records transfers", sizes: true, note: "No county validity code: non-market deeds dropped by rule", value: { lowCushion: 0.15 } },
  { id: "pa-allegheny", name: "Pittsburgh and Allegheny County", state: "PA", zips: ["150", "151", "152"], tier: "A", status: "bench", prices: "Allegheny County sales (WPRDC)", sizes: true, note: "No owner names (county ordinance)", value: { lowCushion: 0.2 } },
  { id: "ny-nyc", name: "New York City outside Manhattan", state: "NY", zips: ["103", "104", "111", "112", "113", "114", "116", "11004"], tier: "A", status: "bench", prices: "New York City Department of Finance sales", sizes: true, note: "Manhattan had too few houses to grade; Queens ZIPs shared with Nassau County are left out", value: { lowCushion: 0.15 } },
  { id: "cuyahoga", name: "Cleveland and Cuyahoga County", state: "OH", zips: ["440", "441"], tier: "A", status: "bench", prices: "Cuyahoga County Fiscal Office sales", sizes: true, note: "No validity flag or buyer names" },
  { id: "va-york", name: "York County", state: "VA", zips: ["23690", "23692", "23693", "23696", "23185", "23188"], tier: "A", status: "bench", prices: "York County property records", sizes: true, note: "Williamsburg ZIPs 23185 and 23188 are shared with James City County, whose houses aren't on York's records", value: { lowCushion: 0.15 } },
  { id: "ga-fulton", name: "Fulton County", state: "GA", zips: FULTON_ZIPS, tier: "A", status: "bench", prices: "Fulton County assessor's yearly sales reports", sizes: true, note: "Sales are published once a year; ZIPs shared with DeKalb are left out", value: { lowCushion: 0.15 } },
  { id: "oh-franklin", name: "Columbus and Franklin County", state: "OH", zips: CITY_ZIPS["oh-franklin"], tier: "A", status: "bench", prices: "Franklin County Auditor validated sales", sizes: true, note: "Valid sales are published by whole years" },
  { id: "cook-suburbs", name: "Chicago's suburbs (Cook County)", state: "IL", zips: CITY_ZIPS["cook-suburbs"], tier: "A", status: "bench", prices: "Cook County Assessor sales", sizes: true },
  { id: "co-denver", name: "Denver", state: "CO", zips: CITY_ZIPS["co-denver"], tier: "A", status: "bench", prices: "City and County of Denver property transfers", sizes: true },
  { id: "wi-milwaukee", name: "Milwaukee", state: "WI", zips: CITY_ZIPS["wi-milwaukee"], tier: "A", status: "bench", prices: "City of Milwaukee Assessor sales", sizes: true },
  { id: "dc-washington", name: "Washington", state: "DC", zips: CITY_ZIPS["dc-washington"], tier: "A", status: "bench", prices: "DC Office of Tax and Revenue sales", sizes: true }
];
var ZIP3 = [
  [5, 5, "NY"],
  [6, 9, "PR"],
  [10, 27, "MA"],
  [28, 29, "RI"],
  [30, 38, "NH"],
  [39, 49, "ME"],
  [50, 59, "VT"],
  [60, 69, "CT"],
  [70, 89, "NJ"],
  [100, 149, "NY"],
  [150, 196, "PA"],
  [197, 199, "DE"],
  [200, 200, "DC"],
  [201, 201, "VA"],
  [202, 205, "DC"],
  [206, 219, "MD"],
  [220, 246, "VA"],
  [247, 268, "WV"],
  [270, 289, "NC"],
  [290, 299, "SC"],
  [300, 319, "GA"],
  [320, 349, "FL"],
  [350, 369, "AL"],
  [370, 385, "TN"],
  [386, 397, "MS"],
  [398, 399, "GA"],
  [400, 427, "KY"],
  [430, 459, "OH"],
  [460, 479, "IN"],
  [480, 499, "MI"],
  [500, 528, "IA"],
  [530, 549, "WI"],
  [550, 567, "MN"],
  [569, 569, "DC"],
  [570, 577, "SD"],
  [580, 588, "ND"],
  [590, 599, "MT"],
  [600, 629, "IL"],
  [630, 658, "MO"],
  [660, 679, "KS"],
  [680, 693, "NE"],
  [700, 714, "LA"],
  [716, 729, "AR"],
  [730, 749, "OK"],
  [750, 799, "TX"],
  [800, 816, "CO"],
  [820, 831, "WY"],
  [832, 838, "ID"],
  [840, 847, "UT"],
  [850, 865, "AZ"],
  [870, 884, "NM"],
  [885, 885, "TX"],
  [889, 898, "NV"],
  [900, 961, "CA"],
  [967, 968, "HI"],
  [970, 979, "OR"],
  [980, 994, "WA"],
  [995, 999, "AK"]
];
function stateForZip(zip) {
  const p = Number(String(zip).replace(/\D/g, "").slice(0, 3));
  if (!Number.isFinite(p)) return null;
  return ZIP3.find(([a, b]) => p >= a && p <= b)?.[2] ?? null;
}
var BORDER_ZIPS = {
  WY: ["83414", "57717", "57783", "59311"],
  NY: ["06390", "06831", "07458", "18840"],
  VT: ["12816"],
  WV: ["22611", "20135"],
  IL: ["53511"],
  NC: ["29710", "29707", "29708", "29715", "29716", "29323"]
};
function zipFitsState(zip, state) {
  if (!zip) return true;
  return stateForZip(zip) === state || (BORDER_ZIPS[state] ?? []).includes(zip.slice(0, 5));
}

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
  // graded 2026-12-28 on the sales the loader keeps, matched by ZIP (`bench/auto-values.ts` ny, pa)
  {
    id: "ny-nyc",
    name: "New York City outside Manhattan",
    state: "NY",
    size: { from: "roll" },
    area: "zip",
    find: { layer: "ny-nyc", by: "roll" },
    searchOnly: true,
    source: "New York City Department of Finance sales",
    value: { lowCushion: 0.15 },
    grade: { flips: 851, medianError: 0.114, lowOver15: 0.066, on: "one to three family houses in the Bronx, Brooklyn, Queens and Staten Island" }
  },
  {
    id: "pa-allegheny",
    name: "Pittsburgh and Allegheny County",
    state: "PA",
    size: { from: "roll" },
    area: "zip",
    find: { layer: "pa-allegheny", by: "roll" },
    searchOnly: true,
    source: "Allegheny County sales (WPRDC)",
    value: { lowCushion: 0.2 },
    grade: { flips: 236, medianError: 0.133, lowOver15: 0.119, on: "single-family houses, townhouses and rowhouses in the county" }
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
var open = (m, at) => m && (!m.goodUntil || at.toISOString().slice(0, 10) <= m.goodUntil) ? m : null;
var autoMarketById = (id, at = /* @__PURE__ */ new Date()) => open(AUTO_MARKETS.find((m) => m.id === id), at);

// packages/engine/src/sources/arcDistress.ts
var ARC_DISTRESS_LIST = [];
var PERSON_COLUMN = /owner|taxpayer|tax_payer|payer|defendant|plaintiff|violator|respondent|grantee|grantor|occupant|tenant|contact|mail|(^|_)name$|name\d*$/i;
var text5 = (v) => v == null ? "" : String(v).replace(/\s+/g, " ").trim();
function distressDate(v) {
  if (v == null || v === "") return null;
  let iso7 = null;
  if (typeof v === "number") {
    if (!Number.isFinite(v)) return null;
    iso7 = new Date(v).toISOString().slice(0, 10);
  } else {
    const s = text5(v);
    const ymd = s.match(/^(\d{4})-(\d{2})-(\d{2})/) ?? null;
    const mdy = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/) ?? null;
    if (ymd) iso7 = `${ymd[1]}-${ymd[2]}-${ymd[3]}`;
    else if (mdy) iso7 = `${mdy[3]}-${mdy[1].padStart(2, "0")}-${mdy[2].padStart(2, "0")}`;
    else if (/^\d{11,14}$/.test(s)) iso7 = new Date(Number(s)).toISOString().slice(0, 10);
    if (iso7 && Number.isNaN(Date.parse(`${iso7}T00:00:00Z`))) return null;
  }
  if (!iso7) return null;
  const year = Number(iso7.slice(0, 4));
  return year <= 1900 || year === 1970 || year > 2100 ? null : iso7;
}
function distressAmount(v) {
  if (v == null || v === "") return null;
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  const s = text5(v).replace(/[$,\s]/g, "");
  return /^-?\d+(\.\d+)?$/.test(s) ? Number(s) : null;
}
function arcDistressPageUrl(c, after) {
  const f = c.fields;
  const cols = [c.order, f.key, f.parcel, f.address, f.zip, f.date, f.amount, f.status, ...c.keep ?? []].flat().filter((k) => !!k && (!PERSON_COLUMN.test(k) || k === c.order));
  const p = new URLSearchParams({
    where: c.byOffset ? c.where || "1=1" : `${c.where ? `(${c.where}) AND ` : ""}${c.order} > ${after}`,
    ...c.byOffset ? { resultOffset: String(after) } : {},
    outFields: [...new Set(cols)].join(","),
    returnGeometry: "false",
    orderByFields: c.order,
    resultRecordCount: String(c.page),
    f: "json"
  });
  return `${c.layer}/query?${p}`;
}
function distressColumns(c) {
  const f = c.fields;
  return [...new Set([f.key, f.parcel, f.address, f.zip, f.date, f.amount, f.status, ...c.keep ?? []].flat().filter((k) => !!k && !PERSON_COLUMN.test(k)))];
}
function arcDistressRecord(c, a) {
  const f = c.fields;
  const get = (k) => k ? text5(a[k]) : "";
  const keyParts = [f.key].flat().map(get);
  if (keyParts.some((k) => !k)) return null;
  const parcel = get(f.parcel);
  const zip = get(f.zip).match(/^\d{5}/)?.[0] ?? null;
  const data = {};
  for (const k of c.keep ?? []) {
    if (PERSON_COLUMN.test(k)) continue;
    const v = a[k];
    if (v != null && text5(v) !== "") data[k] = typeof v === "string" ? text5(v) : v;
  }
  return {
    kind: c.kind,
    recordKey: keyParts.join("|"),
    parcelId: parcel ? c.parcelRule ? c.parcelRule(parcel) : parcel : null,
    address: [f.address ?? []].flat().map(get).filter(Boolean).join(" ") || null,
    zip: zip === "00000" ? null : zip,
    eventDate: distressDate(f.date ? a[f.date] : null),
    amount: distressAmount(f.amount ? a[f.amount] : null),
    status: (c.statusWords?.[get(f.status)] ?? get(f.status)) || null,
    data
  };
}
function arcDistressRecords(c, rows) {
  const seen = /* @__PURE__ */ new Map();
  for (const a of rows) {
    const r = arcDistressRecord(c, a);
    if (r) seen.set(r.recordKey, r);
  }
  return [...seen.values()];
}

// packages/engine/src/sources/sodaDistress.ts
var cookPin = (id) => {
  const digits = id.replace(/\D/g, "");
  return digits.length === 14 ? digits : id;
};
var SODA_DISTRESS_LIST = [
  {
    // Read Dec 25, 2026 from the dataset's own page: 20,786 rows, one per PIN (id and pin both unique), updated daily.
    // Land the City of Chicago owns, leases, has sold or no longer owns, with its status: sold and "Not City Owned"
    // rows are kept with that status. No column holds a person's name. ZIP is "0" on some rows (saved as null).
    id: "cook-chicago-city-land",
    market: "cook",
    state: "IL",
    kind: "land_bank",
    label: "City of Chicago City-Owned Land Inventory (Chicago Data Portal aksk-kvfp)",
    resource: "https://data.cityofchicago.org/resource/aksk-kvfp.json",
    page: 1e3,
    fields: { key: "id", parcel: "pin", address: "address", zip: "zip_code", date: "date_of_acquisition", status: "property_status" },
    keep: ["managing_organization", "date_of_disposition", "sales_status", "sale_offering_status", "sale_offering_reason", "times_listed", "last_listed", "sq_ft", "land_value", "valuation_date", "zoning_classification", "grouped_parcels", "last_update"],
    parcelRule: cookPin,
    terms: "City of Chicago Data Terms of Use (chicago.gov/city/en/narr/foia/data_disclaimer.html): provided as is; no limit on automated or commercial use; an application that shows the data must carry the City's disclaimer; the user indemnifies the City",
    checked: "2026-12-25"
  },
  {
    // Read Dec 26, 2026 from the dataset's own page: 200,915 rows, the Cook County Treasurer's Annual Tax Sale for tax
    // years 2011 to 2014 (about 50,000 PINs a year), last changed Dec 6, 2016, so this is history, not a current list.
    // One row per PIN and tax year; 6 pairs are written two or three times with the same figures (kept once).
    // 64,534 rows sold at the sale, 136,381 not sold (those carry the amount forfeited). Every row has a PIN, with dashes.
    // The amount is the taxes and penalty offered at the sale. The file gives no sale date, address or ZIP: those stay
    // null, and the tax year is kept as stated in `data`. `classification` is the Assessor's property class (100 vacant
    // land, 2xx homes, 5xx commercial): land and commercial rows are kept. Left out: `buyer_name` (the tax buyer) and
    // `township_name` (a place, but its column name reads as a name).
    id: "cook-annual-tax-sale",
    market: "cook",
    state: "IL",
    kind: "tax_sale",
    label: "Cook County Treasurer Annual Tax Sale, tax years 2011 to 2014 (Cook County Open Data 55ju-2fs9)",
    resource: "https://datacatalog.cookcountyil.gov/resource/55ju-2fs9.json",
    page: 2e3,
    restDays: 180,
    fields: { key: ["pin", "tax_sale_year"], parcel: "pin", amount: "total_tax_and_penalty_amount_offered", status: "sold_at_sale" },
    statusWords: { true: "sold at sale", false: "not sold at sale" },
    keep: ["tax_sale_year", "classification", "tax_amount_offered", "penalty_amount_offered", "cost", "total_amount_paid", "total_amount_forfeited", "winning_bid_percent"],
    parcelRule: cookPin,
    terms: "Cook County Terms of Use (cookcountyil.gov/terms-use): provided as is, no warranty; use must follow applicable laws and not violate third parties' rights; nothing forbids automated or commercial use of the data; the dataset states no license",
    checked: "2026-12-26"
  }
];
function sodaDistressPageUrl(c, offset) {
  const p = new URLSearchParams({ $select: distressColumns(c).join(","), $order: ":id", $limit: String(c.page), $offset: String(offset) });
  if (c.where) p.set("$where", c.where);
  return `${c.resource}?${p}`;
}

// packages/engine/src/sources/pennsylvania.ts
var PA_SOURCES = {
  phillyCarto: "https://phl.carto.com/api/v2/sql",
  montgomeryParcels: "https://services.pasda.psu.edu/server/rest/services/pasda/MontgomeryCounty/MapServer/14/query",
  alleghenyAssessmentsCsv: "https://data.wprdc.org/datastore/dump/9a1c60bd-f9f7-4aba-aeb7-af8c3aaa44e5"
};
var PA_PAGE = { philly: 5e3, montgomery: 2e3 };
var num12 = (v) => {
  const n2 = Number(v);
  return Number.isFinite(n2) && n2 > 0 ? n2 : null;
};
var clean7 = (v) => String(v ?? "").replace(/\s+/g, " ").trim();
var zip56 = (v) => clean7(v).replace(/\D/g, "").slice(0, 5);
var iso5 = (v) => {
  if (v == null || v === "") return null;
  const s = String(v).trim();
  const m = s.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})$/);
  if (m) return `${m[3]}-${m[1].padStart(2, "0")}-${m[2].padStart(2, "0")}`;
  const t = typeof v === "number" ? v : Date.parse(s);
  if (!Number.isFinite(t)) return null;
  const d = new Date(t).toISOString().slice(0, 10);
  return d >= "1900-01-01" ? d : null;
};
function paCityStateZipState(v) {
  const m = clean7(v).toUpperCase().match(/\b([A-Z]{2}),? \d{5}(?:-?\d{4})?$/);
  return m ? m[1] : null;
}
var base2 = (market) => ({
  zoning: null,
  floodZone: null,
  historicDistrict: null,
  nez: null,
  relatedParcelId: null,
  market,
  marketState: "PA"
});
var PHILLY_COLUMNS = [
  "parcel_number",
  "location",
  "unit",
  "zip_code",
  "owner_1",
  "owner_2",
  "mailing_care_of",
  "mailing_street",
  "mailing_address_1",
  "mailing_address_2",
  "mailing_city_state",
  "mailing_zip",
  "category_code",
  "category_code_description",
  "building_code_description",
  "zoning",
  "total_livable_area",
  "total_area",
  "year_built",
  "number_of_bedrooms",
  "number_of_bathrooms",
  "exterior_condition",
  "interior_condition",
  "market_value",
  "taxable_land",
  "taxable_building",
  "exempt_land",
  "exempt_building",
  "homestead_exemption",
  "sale_date",
  "sale_price"
];
function phillyOpaSql(limit, offset, residentialOnly = true) {
  return `SELECT ${PHILLY_COLUMNS.join(", ")}, ST_Y(the_geom) AS lat, ST_X(the_geom) AS lng FROM opa_properties_public${residentialOnly ? " WHERE category_code = '1'" : ""} ORDER BY cartodb_id LIMIT ${limit} OFFSET ${offset}`;
}
function phillyOpaPageUrl(offset, limit = PA_PAGE.philly) {
  return `${PA_SOURCES.phillyCarto}?${new URLSearchParams({ q: phillyOpaSql(limit, offset) })}`;
}
function phillyParcel(r) {
  const id = clean7(r.parcel_number);
  const owner = [r.owner_1, r.owner_2].map(clean7).filter(Boolean).join(" & ");
  if (!id || !owner) return null;
  const street = clean7(r.mailing_street) || [r.mailing_address_1, r.mailing_address_2].map(clean7).filter(Boolean).join(" ");
  const csz = [clean7(r.mailing_city_state), zip56(r.mailing_zip)].filter(Boolean).join(" ");
  const mailing = street ? [street, csz].filter(Boolean).join(", ") : "";
  const cat = clean7(r.category_code);
  const market = num12(r.market_value);
  const exempt = (num12(r.exempt_land) ?? 0) + (num12(r.exempt_building) ?? 0);
  const sqft = num12(r.total_livable_area);
  const lat = Number(r.lat), lng = Number(r.lng);
  const hasPt = Number.isFinite(lat) && Number.isFinite(lng) && lat !== 0 && lng !== 0;
  const homestead = Number(r.homestead_exemption);
  return {
    ...base2("pa-philadelphia"),
    parcelId: id,
    address: [clean7(r.location), clean7(r.unit) ? `UNIT ${clean7(r.unit)}` : ""].filter(Boolean).join(" "),
    zip: zip56(r.zip_code),
    owner,
    careOf: clean7(r.mailing_care_of) || null,
    mailing: mailing || null,
    ownerState: paCityStateZipState(csz) ?? (clean7(r.mailing_city_state).toUpperCase().match(/\b([A-Z]{2})$/)?.[1] ?? null),
    propertyClass: cat === "1" ? "RESIDENTIAL" : cat === "6" ? "VACANT" : cat ? `PA Philadelphia category ${cat}` : "UNKNOWN",
    use: clean7(r.building_code_description) || clean7(r.category_code_description) || null,
    zoning: clean7(r.zoning) || null,
    improved: sqft != null,
    acres: (num12(r.total_area) ?? 0) / 43560,
    assessed: market ?? 0,
    marketValue: market ?? void 0,
    marketValueSource: market ? "Philadelphia OPA market value (county appraisal, not an ARV)" : void 0,
    landValue: num12(r.taxable_land) ?? 0,
    taxable: !(market != null && exempt >= market),
    lastSaleDate: iso5(r.sale_date),
    lastSalePrice: num12(r.sale_price),
    lat: hasPt ? lat : null,
    lng: hasPt ? lng : null,
    yearBuilt: num12(r.year_built),
    ownerOccupied: Number.isFinite(homestead) ? homestead > 0 : null,
    livingSqft: sqft,
    beds: num12(r.number_of_bedrooms),
    baths: num12(r.number_of_bathrooms),
    condition: [clean7(r.interior_condition) && `interior ${clean7(r.interior_condition)}`, clean7(r.exterior_condition) && `exterior ${clean7(r.exterior_condition)}`].filter(Boolean).join(", ") || null
  };
}
function phillyParcels(rows, residentialOnly = true) {
  return dedupe(rows.map(phillyParcel), residentialOnly);
}
function nextCartoOffset(offset, returned, asked) {
  return returned <= 0 || returned < asked ? null : offset + returned;
}
function montgomeryPageUrl(offset, limit = PA_PAGE.montgomery) {
  const p = new URLSearchParams({
    where: "1=1",
    outFields: "*",
    returnGeometry: "false",
    returnCentroid: "true",
    outSR: "4326",
    orderByFields: "OBJECTID",
    resultOffset: String(offset),
    resultRecordCount: String(limit),
    f: "json"
  });
  return `${PA_SOURCES.montgomeryParcels}?${p}`;
}
var MONT_RES_USE = /^1\d\d|RES|DWELL|SINGLE|TWIN|ROW|CONDO|APART/i;
function montgomeryParcel(f) {
  const a = f.attributes;
  const id = clean7(a.PARCEL) || clean7(a.TAXPIN);
  const owner = [a.OWN1, a.OWN2].map(clean7).filter(Boolean).join(" & ");
  if (!id || !owner) return null;
  const lines = [a.ADDR1, a.ADDR2, a.ADDR3].map(clean7).filter(Boolean);
  const zip = clean7(a.ZIP1_ZIP2).replace(/[^\d-]/g, "");
  const last = lines[lines.length - 1] ?? "";
  const hasZip = /\b\d{5}(-?\d{4})?$/.test(last);
  const mailing = [...lines, hasZip ? "" : zip].filter(Boolean).join(", ");
  const ownerState = paCityStateZipState(hasZip ? last : `${last} ${zip.slice(0, 5)}`) ?? (last.toUpperCase().match(/\b([A-Z]{2})$/)?.[1] ?? null);
  const cls = clean7(a.CLASS).toUpperCase();
  const use = clean7(a.LAND_USE);
  const sqft = num12(a.SFLA);
  const site = clean7(a.LOCATION1) || [a.LOC_NO, a.LOC_DIR, a.LOC_STR, a.LOC_SUF].map(clean7).filter(Boolean).join(" ");
  const appr = num12(a.TOTAL_APPR);
  const residential = cls === "R" || !cls && MONT_RES_USE.test(use);
  const pt = f.centroid;
  const baths = (num12(a.BATHS) ?? 0) + 0.5 * (num12(a.HALF_BATHS) ?? 0);
  return {
    ...base2("pa-montgomery"),
    parcelId: id,
    address: site,
    zip: zip56(a.LOC_ZIP1_Z),
    owner,
    careOf: clean7(a.CAREOF) || null,
    mailing: mailing || null,
    ownerState,
    propertyClass: residential ? "RESIDENTIAL" : cls === "E" ? "EXEMPT" : cls ? `PA Montgomery class ${cls}` : "UNKNOWN",
    use: use ? `Montgomery land use ${use}` : null,
    improved: sqft != null || num12(a.YEAR_BUILT) != null,
    acres: num12(a.LAND_ACRES) ?? 0,
    assessed: num12(a.TOTAL_ASSE) ?? num12(a.ASSESSMENT) ?? 0,
    marketValue: appr ?? void 0,
    marketValueSource: appr ? "Montgomery County total appraisal (county value, not an ARV)" : void 0,
    landValue: 0,
    taxable: cls !== "E",
    lastSaleDate: iso5(a.SALE_DATE),
    lastSalePrice: num12(a.CONSIDERAT),
    lat: pt?.y ?? null,
    lng: pt?.x ?? null,
    yearBuilt: num12(a.YEAR_BUILT),
    ownerOccupied: null,
    livingSqft: sqft,
    beds: num12(a.BEDROOMS),
    baths: baths || null,
    condition: clean7(a.CONDITION) || null
  };
}
function montgomeryParcels(features, residentialOnly = true) {
  return dedupe(features.map(montgomeryParcel), residentialOnly);
}
function dedupe(ps, residentialOnly) {
  const out = /* @__PURE__ */ new Map();
  for (const p of ps) {
    if (!p) continue;
    if (residentialOnly && p.propertyClass !== "RESIDENTIAL") continue;
    if (!out.has(p.parcelId)) out.set(p.parcelId, p);
  }
  return [...out.values()];
}

// packages/engine/src/atlasLoad.ts
var now = () => (/* @__PURE__ */ new Date()).toISOString();
function parcelRow(market, p, asOf) {
  return {
    market,
    parcel_id: p.parcelId,
    value: Math.round(p.marketValue ?? p.assessed ?? 0),
    owner: p.owner || null,
    zip: p.zip || null,
    use_kind: p.propertyClass,
    year_built: p.yearBuilt ?? null,
    data: p,
    source_as_of: asOf,
    updated_at: now()
  };
}
function saleDealRow(market, s, key, source, asOf) {
  return {
    market,
    deal_key: key,
    sale_date: s.saleDate,
    price: Math.round(s.price),
    buyer: s.buyer || "",
    zip: s.zip || null,
    data: { ...s, source },
    source_as_of: asOf,
    updated_at: now()
  };
}
function distressRow(market, source, r, asOf) {
  return {
    market,
    kind: r.kind,
    record_key: r.recordKey,
    parcel_id: r.parcelId,
    address: r.address,
    zip: r.zip,
    event_date: r.eventDate,
    amount: r.amount,
    status: r.status,
    source,
    data: r.data,
    source_as_of: asOf,
    updated_at: now()
  };
}
var arcNext = (asked) => (offset, returned, exceeded) => nextOffset(offset, returned, exceeded ?? false, asked);
function arcParcels(id, state, label, url, asked, map) {
  return {
    id,
    state,
    table: "market_parcels",
    label,
    restDays: 30,
    pageUrl: (o) => url(o),
    read(page, asOf) {
      const p = page;
      const feats = p.features ?? [];
      return { returned: feats.length, exceeded: p.exceededTransferLimit, rows: map(feats).map((x) => parcelRow(id, x, asOf)) };
    },
    next: arcNext(asked)
  };
}
var MYDEC_COUNTIES = ["Boone", "Winnebago", "Lake", "DuPage", "Will", "Kane", "McHenry", "Kendall", "Madison", "St. Clair", "Sangamon", "Peoria", "Champaign"];
var slug = (s) => s.toLowerCase().replace(/[^a-z]+/g, "-").replace(/^-|-$/g, "");
function mydecSource(county) {
  const id = `il-mydec-${slug(county)}`;
  const label = `Illinois Department of Revenue MyDec (PTAX-203), ${county} County`;
  return {
    id,
    state: "IL",
    table: "market_deals",
    label,
    restDays: 7,
    months: 24,
    pageUrl: (o, since2) => mydecPageUrl(county, since2, o),
    read(page, asOf) {
      const rows = Array.isArray(page) ? page : [];
      const sales = mydecHomeSales(rows);
      return { returned: rows.length, rows: sales.map((s) => saleDealRow(id, s, s.documentNumber || `${s.parcelId}|${s.saleDate}|${Math.round(s.price)}`, label, asOf)) };
    },
    next: (o, n2) => nextSodaOffset(o, n2, ILLINOIS_PAGE.mydec)
  };
}
var MYDEC_HELD = ["Cook", ...MYDEC_COUNTIES];
var mydecOtherLabel = "Illinois Department of Revenue MyDec (PTAX-203), all other counties";
var mydecOthers = {
  id: "il-mydec-other",
  state: "IL",
  table: "market_deals",
  label: mydecOtherLabel,
  restDays: 7,
  months: 24,
  pageUrl: (o, since2) => mydecOthersPageUrl(MYDEC_HELD, since2, o),
  read(page, asOf) {
    const rows = Array.isArray(page) ? page : [];
    return {
      returned: rows.length,
      // the county is part of the key: recorders number their own documents
      rows: mydecOtherHomeSales(rows, MYDEC_HELD).map((s) => saleDealRow(
        "il-mydec-other",
        { ...s, zip: s.zip && zipFitsState(s.zip, "IL") ? s.zip : "" },
        `${countyKey(s.county)}|${s.documentNumber}`,
        mydecOtherLabel,
        asOf
      ))
    };
  },
  next: (o, n2) => nextSodaOffset(o, n2, ILLINOIS_PAGE.mydec)
};
var starkLabel = "Stark County Auditor sales (Canton, OH)";
var stark = {
  id: "oh-stark",
  state: "OH",
  table: "market_deals",
  label: starkLabel,
  restDays: 7,
  months: 24,
  pageUrl: (o, since2) => starkSalesPageUrl(since2, o),
  read(page, asOf) {
    const p = page;
    const feats = p.features ?? [];
    const sales = starkFeaturesToSales(feats);
    return { returned: feats.length, exceeded: p.exceededTransferLimit, rows: sales.map((s) => saleDealRow("oh-stark", s, `${s.parcelId}|${s.saleDate}|${Math.round(s.price)}`, starkLabel, asOf)) };
  },
  next: arcNext(OHIO_PAGE.stark)
};
var phillyOpa = {
  id: "pa-philadelphia",
  state: "PA",
  table: "market_parcels",
  label: "Philadelphia OPA properties (owners, mailing, homestead)",
  restDays: 30,
  pageUrl: (o) => phillyOpaPageUrl(o),
  read(page, asOf) {
    const rows = page?.rows ?? [];
    return { returned: rows.length, rows: phillyParcels(rows).map((x) => parcelRow("pa-philadelphia", x, asOf)) };
  },
  next: (o, n2) => nextCartoOffset(o, n2, PA_PAGE.philly)
};
var arcCountySource = (c) => ({
  id: c.id,
  state: c.state,
  table: "market_parcels",
  label: c.label,
  restDays: 30,
  pageUrl: (o) => arcCountyPageUrl(c, o),
  read(page, asOf) {
    const p = page;
    const feats = p.features ?? [];
    const last = feats.reduce((m, f) => Math.max(m, Number(f.attributes[c.order]) || 0), 0);
    return { returned: feats.length, exceeded: p.exceededTransferLimit, last, rows: arcCountyLeads(c, feats.map((f) => f.attributes)).map((x) => parcelRow(c.id, x, asOf)) };
  },
  // an empty page ends it; an id that doesn't move forward would loop forever, so it ends it too
  next: (o, returned, _exceeded, last) => c.byOffset ? returned > 0 ? o + returned : null : returned > 0 && last != null && last > o ? last : null
});
var arcDistressSource = (c) => ({
  id: c.id,
  state: c.state,
  table: "market_distress",
  label: c.label,
  restDays: 7,
  pageUrl: (o) => arcDistressPageUrl(c, o),
  read(page, asOf) {
    const p = page;
    const feats = p.features ?? [];
    const last = feats.reduce((m, f) => Math.max(m, Number(f.attributes[c.order]) || 0), 0);
    return { returned: feats.length, exceeded: p.exceededTransferLimit, last, rows: arcDistressRecords(c, feats.map((f) => f.attributes)).map((r) => distressRow(c.market, c.id, r, asOf)) };
  },
  next: (o, returned, _exceeded, last) => c.byOffset ? returned > 0 ? o + returned : null : returned > 0 && last != null && last > o ? last : null
});
var sodaDistressSource = (c) => ({
  id: c.id,
  state: c.state,
  table: "market_distress",
  label: c.label,
  restDays: c.restDays ?? 7,
  pageUrl: (o) => sodaDistressPageUrl(c, o),
  read(page, asOf) {
    const rows = Array.isArray(page) ? page : [];
    return { returned: rows.length, rows: arcDistressRecords(c, rows).map((r) => distressRow(c.market, c.id, r, asOf)) };
  },
  // a short or empty page ends it
  next: (o, returned) => returned >= c.page ? o + returned : null
});
var LOAD_KEY = { market_parcels: "parcel_id", market_deals: "deal_key", market_sales: "sale_key", market_distress: "kind,record_key" };
var loadKeyOf = (table, row) => LOAD_KEY[table].split(",").map((k) => String(row[k])).join("|");
var ARC_SALES = [
  "md-statewide",
  "ma-statewide",
  "ct-statewide",
  "sc-greenville",
  "ok-tulsa",
  "nv-washoe",
  "nv-clark",
  "oh-clermont",
  "va-york",
  "tn-davidson",
  "co-statewide"
];
var arcSalesSource = (c) => ({
  ...arcCountySource(c),
  id: `${c.id}-sales`,
  table: "market_sales",
  label: `${c.label}: recorded sales`,
  months: 24,
  pageUrl: (o) => arcCountyPageUrl(c, o, true),
  read(page, asOf) {
    const p = page;
    const feats = p.features ?? [];
    const last = feats.reduce((m, f) => Math.max(m, Number(f.attributes[c.order]) || 0), 0);
    const at = /* @__PURE__ */ new Date(`${asOf}T12:00:00Z`);
    const sales = arcCountySales(c, feats.map((f) => f.attributes), sinceFor(24, at), at, feats.map(arcPoint));
    return { returned: feats.length, exceeded: p.exceededTransferLimit, last, rows: toMarketRows(c.id, sales).map((r) => ({ ...r, loaded_at: now() })) };
  }
});
var floridaSales = {
  id: "fl-statewide-sales",
  state: "FL",
  table: "market_sales",
  label: "Florida Department of Revenue tax roll, statewide parcel layer: home sales under $2M",
  restDays: 30,
  months: 24,
  pageUrl: (o, since2) => floridaSalesPageUrl(o, since2),
  read(page, asOf) {
    const p = page;
    const feats = p.features ?? [];
    const last = feats.reduce((m, f) => Math.max(m, Number(f.attributes.OBJECTID) || 0), 0);
    const at = /* @__PURE__ */ new Date(`${asOf}T12:00:00Z`);
    const sales = floridaHomeSales(feats.map((f) => f.attributes), sinceFor(24, at), at, feats.map(arcPoint));
    const rows = sales.flatMap((s) => toMarketRows("fl-statewide", [s]).map((r) => ({ ...r, ...s.deedKey ? { sale_key: `${s.deedKey}|${s.saleDate}|${Math.round(s.price)}` } : {}, loaded_at: now() })));
    return { returned: feats.length, exceeded: p.exceededTransferLimit, last, rows };
  },
  next: (o, returned, _exceeded, last) => returned > 0 && last != null && last > o ? last : null
};
var njSales = {
  id: "nj-sr1a-sales",
  state: "NJ",
  table: "market_sales",
  label: "New Jersey Division of Taxation SR1A sales files: home sales",
  restDays: 30,
  months: 24,
  onePagePerRun: true,
  pageUrl: () => NJ_SR1A,
  getPage: (o, at) => njSalesPage(o, at),
  read(page, asOf) {
    const p = page;
    const at = /* @__PURE__ */ new Date(`${asOf}T12:00:00Z`);
    const rows = toMarketRows("nj-statewide", njHomeSales(p.lines, sinceFor(24, at), at)).map(({ zip: _z, lat: _a, lng: _g, ...r }) => ({ ...r, loaded_at: now() }));
    return { returned: p.returned, last: p.next ?? void 0, rows };
  },
  next: (o, _returned, _exceeded, last) => last != null && last > o ? last : null
};
var nycSales = (id, resource, label) => ({
  id,
  state: "NY",
  table: "market_sales",
  label,
  restDays: 30,
  months: 24,
  onePagePerRun: true,
  pageUrl: (o, since2) => nycPageUrl(resource, since2, o),
  read(page, asOf) {
    const all = Array.isArray(page) ? page : [];
    const whole = nycWhole(all);
    const at = /* @__PURE__ */ new Date(`${asOf}T12:00:00Z`);
    const rows = nycHomeSales(whole, sinceFor(24, at), at).flatMap((s) => toMarketRows("ny-nyc", [s]).map(({ lat, lng, ...r }) => ({
      ...r,
      sale_key: s.deedKey,
      ...resource === NYC_YEARLY ? { lat, lng } : {},
      loaded_at: now()
    })));
    return { returned: whole.length, exceeded: all.length >= NYC_PAGE, rows };
  },
  next: (o, returned, exceeded) => exceeded && returned > 0 ? o + returned : null
});
var fultonSalesSource = {
  id: "ga-fulton-sales",
  state: "GA",
  table: "market_sales",
  label: "Fulton County Board of Assessors sales ratio reports: house sales",
  restDays: 30,
  pageUrl: (n2) => fultonPageUrl(n2),
  read(page) {
    const s = fultonSales(page);
    return { returned: s.length, rows: toMarketRows("ga-fulton", s).map((r) => ({ ...r, loaded_at: now() })) };
  },
  next: (n2) => n2 + 1 < FULTON_PAGES ? n2 + 1 : null
};
var alleghenySales = {
  id: "pa-allegheny-sales",
  state: "PA",
  table: "market_sales",
  label: "Allegheny County (Pittsburgh) property sale transactions, WPRDC: home sales",
  restDays: 30,
  months: 24,
  onePagePerRun: true,
  pageUrl: (o, since2) => alleghenyPageUrl(since2, o),
  read(page, asOf) {
    const all = alleghenyRows(page);
    const whole = alleghenyWhole(all);
    const at = /* @__PURE__ */ new Date(`${asOf}T12:00:00Z`);
    const rows = alleghenyHomeSales(whole, sinceFor(24, at), at).flatMap((s) => toMarketRows("pa-allegheny", [s]).map((r) => ({ ...r, sale_key: s.deedKey, loaded_at: now() })));
    return { returned: whole.length, exceeded: all.length >= ALLEGHENY_PAGE, rows };
  },
  next: (o, returned, exceeded) => exceeded && returned > 0 ? o + returned : null
};
var indianaSales = {
  id: "in-sdf-sales",
  state: "IN",
  table: "market_sales",
  label: "Indiana sales disclosure forms, STATS Indiana and the Department of Local Government Finance: home sales",
  restDays: 30,
  months: 24,
  onePagePerRun: true,
  pageUrl: () => INDIANA_SDF,
  getPage: (o, at) => indianaPage(o, at),
  read(page, asOf) {
    const p = page;
    const at = /* @__PURE__ */ new Date(`${asOf}T12:00:00Z`);
    const rows = indianaHomeSales(p, sinceFor(24, at), at).flatMap((s) => toMarketRows("in-statewide", [s]).map((r) => ({ ...r, sale_key: s.saleKey, loaded_at: now() })));
    return { returned: p.returned, last: p.next ?? void 0, rows };
  },
  next: (o, _returned, _exceeded, last) => last != null && last > o ? last : null
};
var summitSales = {
  id: "oh-summit-sales",
  state: "OH",
  table: "market_sales",
  label: "Summit County Fiscal Office (Akron, OH) sales and parcel files: home sales",
  restDays: 30,
  months: 24,
  onePagePerRun: true,
  pageUrl: () => SUMMIT_PAGE,
  getPage: (o, at) => summitPage(o, sinceFor(24, at), at),
  read(page) {
    const { sales, next } = page;
    return { returned: sales.length, last: next ?? void 0, rows: sales.flatMap((s) => toMarketRows("oh-summit", [s]).map((r) => ({ ...r, sale_key: s.saleKey, loaded_at: now() }))) };
  },
  next: (o, _returned, _exceeded, last) => last != null && last > o ? last : null
};
var franklinSales = {
  id: "franklin-oh-sales",
  state: "OH",
  table: "market_sales",
  label: "Franklin County Auditor (Columbus, OH) monthly appraisal files: home sales the valued list doesn't hold",
  restDays: 30,
  months: 24,
  onePagePerRun: true,
  pageUrl: () => FRANKLIN_FILES,
  getPage: (o, at) => franklinPage(o, sinceFor(24, at), at),
  read(page) {
    const { sales, next } = page;
    return { returned: sales.length, last: next ?? void 0, rows: sales.flatMap((s) => toMarketRows("franklin-oh", [s]).map((r) => ({ ...r, sale_key: s.saleKey, loaded_at: now() }))) };
  },
  next: (o, _returned, _exceeded, last) => last != null && last > o ? last : null
};
var hamiltonSales = {
  id: "tn-hamilton-sales",
  state: "TN",
  table: "market_sales",
  label: "Hamilton County Assessor of Property (Chattanooga, TN) parcel and building files: home sales",
  restDays: 30,
  months: 24,
  onePagePerRun: true,
  pageUrl: () => HAMILTON_FILES,
  getPage: (o, at) => hamiltonPage(o, sinceFor(24, at), at),
  read(page) {
    const { sales, next } = page;
    return { returned: sales.length, last: next ?? void 0, rows: sales.flatMap((s) => toMarketRows("tn-hamilton", [s]).map((r) => ({ ...r, sale_key: s.saleKey, loaded_at: now() }))) };
  },
  next: (o, _returned, _exceeded, last) => last != null && last > o ? last : null
};
var citySales = (c, months = 24) => ({
  id: `${c.id}-sales`,
  state: c.state,
  table: "market_sales",
  label: `${autoMarketById(c.id)?.source ?? c.id}: house sales with sizes`,
  restDays: 30,
  months,
  pagesPerRun: 6,
  pageUrl: () => c.id,
  getPage: (o, at) => c.page(o, sinceFor(months, at)),
  read(page) {
    const p = page;
    const rows = p.sales.flatMap((s) => toMarketRows(c.id, [s]).map((r) => ({ ...r, ...s.deedKey ? { sale_key: s.deedKey } : {}, loaded_at: now() })));
    return { returned: p.returned, last: p.next ?? void 0, rows };
  },
  next: (o, _returned, _exceeded, last) => last != null && last > o ? last : null
});
var LOADS = [
  // Guilford County, NC is out: its rows have no house numbers in the state file (Dec 22, 2026)
  // Oakland publishes no owner names; Scout reads where the owner's mail goes instead (`several_homes` in marketLeads.ts)
  arcParcels("mi-oakland", "MI", "OC Tax Parcels (Public)", (o) => oaklandPageUrl(o), MICHIGAN_PAGE.oakland, (f) => michiganParcels("oakland", f)),
  arcParcels("mi-ottawa", "MI", "Ottawa County Parcels (Public)", (o) => ottawaPageUrl(o), MICHIGAN_PAGE.ottawa, (f) => michiganParcels("ottawa", f)),
  arcParcels("oh-franklin", "OH", "Franklin County Auditor tax parcels (Columbus)", (o) => franklinParcelPageUrl(o), OHIO_PAGE.franklin, (f) => franklinParcels(f)),
  phillyOpa,
  arcParcels("pa-montgomery", "PA", "Montgomery County (PA) parcels via PASDA", (o) => montgomeryPageUrl(o), PA_PAGE.montgomery, (f) => montgomeryParcels(f)),
  ...MYDEC_COUNTIES.map(mydecSource),
  mydecOthers,
  stark,
  ...ARC_COUNTIES.map(arcCountySource),
  floridaSales,
  // the biggest sale source goes first
  ...ARC_SALES.map((id) => arcSalesSource(ARC_COUNTIES.find((c) => c.id === id))),
  // distress records last: they wait behind parcels and sales, and nothing reads them yet
  ...ARC_DISTRESS_LIST.map(arcDistressSource),
  ...SODA_DISTRESS_LIST.map(sodaDistressSource),
  njSales,
  // the only source that unpacks a file: last, one page a run
  // also one page a run each; yearly first, so the newer file has the last word
  nycSales("ny-nyc-yearly-sales", NYC_YEARLY, "NYC Department of Finance annualized sales (NYC Open Data w2pb-icbu): home sales"),
  nycSales("ny-nyc-rolling-sales", NYC_ROLLING, "NYC Department of Finance rolling sales, last twelve months (NYC Open Data usep-8jbt): home sales"),
  alleghenySales,
  indianaSales,
  summitSales,
  franklinSales,
  hamiltonSales,
  fultonSalesSource,
  // Columbus is valued as of the end of 2025, from the two years before it
  ...CITY_HOMES.map((c) => citySales(c, c.id === "oh-franklin" ? 38 : 24))
];
var ATLAS_LOADS = LOADS.map((s) => s.table === "market_deals" ? s : {
  ...s,
  read(page, asOf) {
    const r = s.read(page, asOf);
    return { ...r, rows: r.rows.filter((x) => zipFitsState(x.zip, s.state)) };
  }
});
function sinceFor(months, at = /* @__PURE__ */ new Date()) {
  return new Date(Date.UTC(at.getUTCFullYear(), at.getUTCMonth() - months, 1)).toISOString().slice(0, 10);
}
function dueSources(state, at = /* @__PURE__ */ new Date(), sources = ATLAS_LOADS) {
  return sources.filter((s) => {
    const p = state[s.id];
    if (!p) return true;
    if (p.finished) return at.getTime() - Date.parse(p.finished) > s.restDays * 864e5;
    if ((p.errors ?? 0) >= 3 && p.error) return at.getTime() - Date.parse(p.started) > 6 * 36e5;
    return true;
  });
}
function advance(p, s, returned, saved, exceeded, at = /* @__PURE__ */ new Date(), last) {
  const cur = p && !p.finished ? { ...p } : { offset: 0, rows: 0, pages: 0, started: at.toISOString() };
  delete cur.error;
  cur.errors = 0;
  cur.rows += saved;
  cur.pages += 1;
  const nxt = s.next(cur.offset, returned, exceeded, last);
  if (nxt == null) cur.finished = at.toISOString();
  else cur.offset = nxt;
  return cur;
}
function failed(p, err, at = /* @__PURE__ */ new Date()) {
  const cur = p && !p.finished ? { ...p } : { offset: 0, rows: 0, pages: 0, started: at.toISOString() };
  cur.error = String(err instanceof Error ? err.message : err).slice(0, 200);
  cur.errors = (cur.errors ?? 0) + 1;
  if (cur.errors >= 3) cur.started = at.toISOString();
  return cur;
}

// supabase/functions/markets/handler.ts
var json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
var MIN_VALUE = 2e6;
var REFRESH_DAYS = 7;
var BUDGET_MS = 11e4;
async function getProgress() {
  const r = await select("app_config?key=eq.cook_refresh&select=value");
  try {
    return r[0] ? JSON.parse(r[0].value) : null;
  } catch {
    return null;
  }
}
var setProgress = (p) => insert("app_config", [{ key: "cook_refresh", value: JSON.stringify(p) }], { upsert: "key", returning: false });
var parcelRow2 = (p, asOf) => ({
  market: "cook",
  parcel_id: p.parcelId,
  value: Math.round(p.marketValue ?? 0),
  owner: p.owner || null,
  zip: p.zip || null,
  use_kind: p.propertyClass,
  year_built: p.yearBuilt ?? null,
  data: p,
  source_as_of: asOf,
  updated_at: (/* @__PURE__ */ new Date()).toISOString()
});
var dealRow = (d, key, asOf) => ({
  market: "cook",
  deal_key: key,
  sale_date: d.date,
  price: d.price,
  buyer: d.buyer,
  zip: d.zip ?? null,
  data: d,
  source_as_of: asOf,
  updated_at: (/* @__PURE__ */ new Date()).toISOString()
});
async function saveBatches(table, rows, key) {
  for (let i = 0; i < rows.length; i += 500) await insert(table, rows.slice(i, i + 500), { upsert: key, returning: false });
}
async function cookRefresh(now2 = /* @__PURE__ */ new Date()) {
  const t0 = Date.now();
  let p = await getProgress();
  if (!p || p.phase === "rest" && p.finished && now2.getTime() - Date.parse(p.finished) > REFRESH_DAYS * 864e5) {
    p = { phase: "parcels", offset: 0, year: now2.getUTCFullYear(), started: now2.toISOString(), saved: 0 };
  }
  if (p.phase === "rest") return { resting: true, finished: p.finished, saved: p.saved };
  const asOf = now2.toISOString().slice(0, 10);
  const since2 = new Date(now2);
  since2.setUTCFullYear(since2.getUTCFullYear() - 3);
  let pages = 0;
  while (Date.now() - t0 < BUDGET_MS && p.phase !== "rest") {
    if (p.phase === "parcels") {
      const page = await fetchCookParcelsPage(MIN_VALUE, p.year, p.offset, 2e3);
      if (p.offset === 0 && page.rows === 0 && p.year === now2.getUTCFullYear()) {
        p.year -= 1;
        continue;
      }
      await saveBatches("market_parcels", page.parcels.map((x) => parcelRow2(x, asOf)), "market,parcel_id");
      p.saved += page.parcels.length;
      p.offset += 2e3;
      if (page.done) {
        p.phase = "deals";
        p.offset = 0;
      }
    } else {
      const page = await fetchCookDealsPage(since2.toISOString().slice(0, 10), p.year, p.offset, 4e3);
      const rows = new Map(page.deals.map((d) => [`${d.buyer}|${d.date}|${d.price}|${d.parcels[0]}`, d]));
      await saveBatches("market_deals", [...rows].map(([k, d]) => dealRow(d, k, asOf)), "market,deal_key");
      p.saved += page.deals.length;
      p.offset += 4e3;
      if (page.done) {
        p.phase = "rest";
        p.finished = (/* @__PURE__ */ new Date()).toISOString();
      }
    }
    pages++;
    await setProgress(p);
  }
  return { phase: p.phase, offset: p.offset, pages, saved: p.saved, seconds: Math.round((Date.now() - t0) / 1e3) };
}
var GA_REST_DAYS = 30;
async function gaProgress() {
  const r = await select("app_config?key=eq.ga_refresh&select=value");
  try {
    return r[0] ? JSON.parse(r[0].value) : null;
  } catch {
    return null;
  }
}
var setGaProgress = (p) => insert("app_config", [{ key: "ga_refresh", value: JSON.stringify(p) }], { upsert: "key", returning: false });
var gaParcelRow = (p, asOf) => ({
  market: "ga-dekalb",
  parcel_id: p.parcelId,
  value: Math.round(p.marketValue ?? 0),
  owner: p.owner || null,
  zip: p.zip || null,
  use_kind: p.propertyClass,
  year_built: p.yearBuilt ?? null,
  data: p,
  source_as_of: asOf,
  updated_at: (/* @__PURE__ */ new Date()).toISOString()
});
var gaSaleRow = (s, asOf) => ({
  market: "ga-augusta",
  deal_key: `${s.parcelId}|${s.saleDate}|${s.price}`,
  sale_date: s.saleDate,
  price: s.price,
  buyer: s.buyer || "",
  zip: null,
  data: { ...s, source: "Augusta-Richmond County sales (Augusta GIS)" },
  source_as_of: asOf,
  updated_at: (/* @__PURE__ */ new Date()).toISOString()
});
async function gaRefresh(now2 = /* @__PURE__ */ new Date()) {
  const t0 = Date.now();
  let p = await gaProgress();
  if (!p || p.phase === "rest" && p.finished && now2.getTime() - Date.parse(p.finished) > GA_REST_DAYS * 864e5) {
    p = { phase: "dekalb", offset: 0, started: now2.toISOString(), parcels: 0, sales: 0 };
  }
  if (p.phase === "rest") return { resting: true, finished: p.finished, parcels: p.parcels, sales: p.sales };
  const asOf = now2.toISOString().slice(0, 10);
  const since2 = new Date(Date.UTC(now2.getUTCFullYear(), now2.getUTCMonth() - SALES_MONTHS, 1)).toISOString().slice(0, 10);
  let pages = 0;
  while (Date.now() - t0 < BUDGET_MS && p.phase !== "rest") {
    if (p.phase === "dekalb") {
      const page = await fetchDekalbPage(p.offset);
      await saveBatches("market_parcels", page.parcels.map((x) => gaParcelRow(x, asOf)), "market,parcel_id");
      p.parcels += page.parcels.length;
      if (page.next == null) {
        p.phase = "augusta";
        p.offset = 0;
      } else p.offset = page.next;
    } else {
      let page;
      try {
        page = await fetchAugustaSalesPage(since2, p.offset, !p.noDateFilter);
      } catch (e) {
        if (p.noDateFilter || p.offset > 0) throw e;
        p.noDateFilter = true;
        page = await fetchAugustaSalesPage(since2, 0, false);
      }
      const rows = new Map(page.sales.map((s) => [`${s.parcelId}|${s.saleDate}|${s.price}`, s]));
      await saveBatches("market_deals", [...rows.values()].map((s) => gaSaleRow(s, asOf)), "market,deal_key");
      p.sales += rows.size;
      if (page.next == null) {
        p.phase = "rest";
        p.finished = (/* @__PURE__ */ new Date()).toISOString();
      } else p.offset = page.next;
    }
    pages++;
    await setGaProgress(p);
  }
  return { phase: p.phase, offset: p.offset, pages, parcels: p.parcels, sales: p.sales, seconds: Math.round((Date.now() - t0) / 1e3) };
}
var iso6 = (d) => d.toISOString().slice(0, 10);
function saleQuarters(now2 = /* @__PURE__ */ new Date(), months = SALES_MONTHS) {
  const s = new Date(Date.UTC(now2.getUTCFullYear(), now2.getUTCMonth() - months, 1));
  let y = s.getUTCFullYear(), q = Math.floor(s.getUTCMonth() / 3);
  const out = [];
  while (Date.UTC(y, q * 3, 1) <= now2.getTime()) {
    out.push({ from: iso6(new Date(Date.UTC(y, q * 3, 1))), to: iso6(new Date(Date.UTC(y, q * 3 + 3, 1))) });
    if (++q === 4) {
      q = 0;
      y++;
    }
  }
  return out;
}
function nextQuarter(qs, loads, now2 = /* @__PURE__ */ new Date()) {
  const done = new Set(loads.filter((l) => l.complete).map((l) => l.quarter_start));
  const open2 = qs.find((q) => !done.has(q.from) && Date.parse(q.to) + 60 * 864e5 < now2.getTime());
  if (open2) return open2;
  const last = qs[qs.length - 1];
  const prev = loads.find((l) => l.quarter_start === last?.from);
  if (last && (!prev || now2.getTime() - Date.parse(prev.loaded_at) > 20 * 36e5)) return last;
  const recent = qs.filter((q) => Date.parse(q.to) + 60 * 864e5 >= now2.getTime() && q !== last);
  return recent.find((q) => {
    const l = loads.find((x) => x.quarter_start === q.from);
    return !l || now2.getTime() - Date.parse(l.loaded_at) > 20 * 36e5;
  }) ?? null;
}
async function loadSales(only, now2 = /* @__PURE__ */ new Date()) {
  const t0 = Date.now();
  const qs = saleQuarters(now2);
  const out = {};
  for (const [id, m] of Object.entries(LIVE_MARKETS)) {
    if (only && id !== only) continue;
    if (Date.now() - t0 > BUDGET_MS) {
      out[id] = "out of time";
      continue;
    }
    const loads = await select(`market_sales_loads?market=eq.${id}&select=market,quarter_start,complete,loaded_at`);
    const q = nextQuarter(qs, loads, now2);
    if (!q) {
      out[id] = "up to date";
      continue;
    }
    try {
      const rows = toMarketRows(id, await m.load(q.from, q.to));
      await saveBatches("market_sales", rows.map((r) => ({ ...r, loaded_at: now2.toISOString() })), "market,sale_key");
      const complete = Date.parse(q.to) + 60 * 864e5 < now2.getTime();
      await insert("market_sales_loads", { market: id, quarter_start: q.from, rows: rows.length, complete, loaded_at: now2.toISOString() }, { upsert: "market,quarter_start", returning: false });
      out[id] = { quarter: q.from, rows: rows.length, complete };
    } catch (e) {
      out[id] = { quarter: q.from, error: String(e instanceof Error ? e.message : e).slice(0, 200) };
    }
  }
  return { ...out, seconds: Math.round((Date.now() - t0) / 1e3) };
}
async function atlasState() {
  const r = await select("app_config?key=eq.atlas_refresh&select=value");
  try {
    return r[0] ? JSON.parse(r[0].value) : {};
  } catch {
    return {};
  }
}
var setAtlasState = (s) => insert("app_config", [{ key: "atlas_refresh", value: JSON.stringify(s) }], { upsert: "key", returning: false });
async function getPage(url) {
  const r = await fetch(url, { signal: AbortSignal.timeout(45e3), headers: { Accept: "application/json" } });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  const b = await r.json();
  if (b && !Array.isArray(b) && b.error) throw new Error(`service error ${JSON.stringify(b.error).slice(0, 120)}`);
  return b;
}
async function atlasRefresh(only, at = /* @__PURE__ */ new Date()) {
  const t0 = Date.now();
  const state = await atlasState();
  const asOf = at.toISOString().slice(0, 10);
  const worked = {};
  for (const s of dueSources(state, at, only ? ATLAS_LOADS.filter((x) => x.id === only) : ATLAS_LOADS)) {
    if ((s.onePagePerRun || s.pagesPerRun) && Object.keys(worked).length) continue;
    for (let pages = 1; Date.now() - t0 < (s.pagesPerRun ? 6e4 : BUDGET_MS); pages++) {
      const p = state[s.id];
      const offset = p && !p.finished ? p.offset : 0;
      try {
        const page = s.read(s.getPage ? await s.getPage(offset, at) : await getPage(s.pageUrl(offset, sinceFor(s.months ?? 24, at))), asOf);
        const key = LOAD_KEY[s.table];
        const seen = new Map(page.rows.map((r) => [loadKeyOf(s.table, r), r]));
        await saveBatches(s.table, [...seen.values()], `market,${key}`);
        state[s.id] = advance(p, s, page.returned, seen.size, page.exceeded, /* @__PURE__ */ new Date(), page.last);
      } catch (e) {
        state[s.id] = failed(p, e, /* @__PURE__ */ new Date());
      }
      await setAtlasState(state);
      worked[s.id] = state[s.id];
      if (state[s.id].finished || state[s.id].error || s.onePagePerRun || s.pagesPerRun && pages >= s.pagesPerRun) break;
    }
    if (Date.now() - t0 >= BUDGET_MS) break;
  }
  return { worked, seconds: Math.round((Date.now() - t0) / 1e3) };
}
async function handle(req) {
  if (req.method !== "POST") return json({ error: "POST only" }, 405);
  if (!await fromCron(req)) return json({ error: "Not allowed" }, 403);
  const body = await req.json().catch(() => ({}));
  try {
    if (body.action === "cook_refresh") return json(await cookRefresh());
    if (body.action === "ga_refresh") return json(await gaRefresh());
    if (body.action === "atlas_refresh") return json(await atlasRefresh(body.source));
    if (body.action === "load_sales") return json(await loadSales(body.market));
    if (body.action === "status") {
      const [progress, parcels, deals] = await Promise.all([
        getProgress(),
        select("market_parcels?select=count&market=eq.cook"),
        select("market_deals?select=count&market=eq.cook")
      ]);
      return json({ cook: { progress, parcels: parcels[0]?.count ?? 0, deals: deals[0]?.count ?? 0 } });
    }
    return json({ error: "Unknown action" }, 400);
  } catch (e) {
    console.error("markets failed", e instanceof Error ? e.message : String(e));
    return json({ error: e instanceof Error ? e.message : String(e) }, 502);
  }
}

// supabase/functions/markets/entry.ts
globalThis.Deno.serve(handle);
