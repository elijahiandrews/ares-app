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
  const chunks2 = [];
  for (let i = 0; i < pins.length; i += 200) chunks2.push(pins.slice(i, i + 200));
  for (let i = 0; i < chunks2.length; i += 4) {
    await Promise.all(chunks2.slice(i, i + 4).map(async (chunk) => {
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
  const got = req.headers.get("x-cron-key") ?? "";
  if (!got) return false;
  if (!token) token = (await select("app_config?key=eq.cron_token&select=value"))[0]?.value ?? null;
  if (!token || got.length !== token.length) return false;
  let diff = 0;
  for (let i = 0; i < got.length; i++) diff |= got.charCodeAt(i) ^ token.charCodeAt(i);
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
    r.fair_market_value, r.property_count, r.grantors, r.grantees, r.zip_code,
    o.total_livable_area, o.year_built, o.number_of_bedrooms, o.number_of_bathrooms, o.number_stories, o.total_area,
    o.category_code, o.interior_condition, o.building_code_description, ST_Y(o.the_geom) AS lat, ST_X(o.the_geom) AS lng
  FROM rtt_summary r JOIN opa_properties_public o ON o.parcel_number = r.opa_account_num
  WHERE r.document_type = 'DEED' AND r.recording_date >= '${sinceIso}'${toIso ? ` AND r.recording_date < '${toIso}'` : ""} AND o.category_code = '1'
  ORDER BY r.cartodb_id LIMIT ${limit} OFFSET ${offset}`;
}
function phillyToSales(rows) {
  const seen = /* @__PURE__ */ new Set();
  const out = [];
  for (const r of rows) {
    if (seen.has(r.document_id)) continue;
    seen.add(r.document_id);
    const price = num2(r.adjusted_total_consideration) ?? num2(r.total_consideration);
    const date = iso(r.document_date) ?? iso(r.recording_date);
    if (!price || !date) continue;
    const fmv = num2(r.fair_market_value);
    const arms = Number(r.property_count ?? 1) <= 1 && price >= 1e4 && (!fmv || price >= 0.5 * fmv);
    out.push({
      address: String(r.street_address || r.opa_account_num),
      zip: zip5(r.zip_code),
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
  const zip = input.match(/\b(\d{5})(?:-\d{4})?\s*$/)?.[1] ?? input.match(/\b(\d{5})\b(?!.*\b\d{5}\b)/)?.[1] ?? null;
  return { street: normalizeAddress(input), zip };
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
    for (const where of [`location = '${sqlText(street)}'`, `location LIKE '${sqlText(street)} %'`]) {
      const q = `SELECT ${cols} FROM opa_properties_public WHERE ${where}${zipSql} AND category_code = '1' LIMIT 1`;
      const r = (await getJson2(`${ATLAS_SOURCES.phillyCarto}?q=${encodeURIComponent(q)}`, f)).rows?.[0];
      if (r) return {
        parcelId: String(r.parcel_number),
        address: String(r.location).trim(),
        zip: String(r.zip_code ?? "").slice(0, 5),
        sqft: num3(r.total_livable_area),
        yearBuilt: num3(r.year_built),
        location: r.lat != null && r.lng != null ? { lat: Number(r.lat), lng: Number(r.lng) } : null,
        facts: { yearBuilt: num3(r.year_built), lotSqft: num3(r.total_area), beds: num3(r.number_of_bedrooms), baths: num3(r.number_of_bathrooms), stories: num3(r.number_stories) }
      };
    }
    return null;
  }
};
async function cookPlaces(pins, f) {
  const chars = /* @__PURE__ */ new Map();
  const places = /* @__PURE__ */ new Map();
  const streets = /* @__PURE__ */ new Map();
  for (const b of chunks(pins, 200)) {
    const list = b.map((p) => `'${p}'`).join(",");
    const q = (base2, p) => `${base2}?${new URLSearchParams({ ...p, $limit: "5000" })}`;
    const [c, u, a] = await Promise.all([
      getJson2(q(COOK_HOMES.chars, { $select: "pin,year,card,char_yrblt,char_bldg_sf,char_land_sf,char_beds,char_fbath,char_hbath,char_cnst_qlty,char_type_resd", $where: `pin in (${list}) AND year >= 2023` }), f).catch(() => []),
      getJson2(q(COOK_HOMES.universe, { $select: "pin,lat,lon,zip_code", $where: `pin in (${list})` }), f).catch(() => []),
      getJson2(q(COOK_HOMES.addresses, { $select: "pin,year,prop_address_full", $where: `pin in (${list}) AND year >= 2023` }), f).catch(() => [])
    ]);
    for (const r of c) {
      const k = pin14(r.pin), prev = chars.get(k);
      if (!prev || Number(r.year) > Number(prev.year) || Number(r.year) === Number(prev.year) && Number(r.card) < Number(prev.card)) chars.set(k, r);
    }
    for (const r of u) places.set(pin14(r.pin), r);
    for (const r of a) if (r.prop_address_full) streets.set(pin14(r.pin), r.prop_address_full.trim());
  }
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
      $where: `starts_with(upper(prop_address_full), '${sqlText(street)}')${zip ? ` AND prop_address_zipcode_1 = '${zip}'` : ""}`,
      $order: "year DESC",
      $limit: "1"
    });
    const hit = (await getJson2(`${COOK_HOMES.addresses}?${p}`, f))?.[0];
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
var parcelRow = (p, asOf) => ({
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
async function cookRefresh(now = /* @__PURE__ */ new Date()) {
  const t0 = Date.now();
  let p = await getProgress();
  if (!p || p.phase === "rest" && p.finished && now.getTime() - Date.parse(p.finished) > REFRESH_DAYS * 864e5) {
    p = { phase: "parcels", offset: 0, year: now.getUTCFullYear(), started: now.toISOString(), saved: 0 };
  }
  if (p.phase === "rest") return { resting: true, finished: p.finished, saved: p.saved };
  const asOf = now.toISOString().slice(0, 10);
  const since = new Date(now);
  since.setUTCFullYear(since.getUTCFullYear() - 3);
  let pages = 0;
  while (Date.now() - t0 < BUDGET_MS && p.phase !== "rest") {
    if (p.phase === "parcels") {
      const page = await fetchCookParcelsPage(MIN_VALUE, p.year, p.offset, 2e3);
      if (p.offset === 0 && page.rows === 0 && p.year === now.getUTCFullYear()) {
        p.year -= 1;
        continue;
      }
      await saveBatches("market_parcels", page.parcels.map((x) => parcelRow(x, asOf)), "market,parcel_id");
      p.saved += page.parcels.length;
      p.offset += 2e3;
      if (page.done) {
        p.phase = "deals";
        p.offset = 0;
      }
    } else {
      const page = await fetchCookDealsPage(since.toISOString().slice(0, 10), p.year, p.offset, 4e3);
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
async function gaRefresh(now = /* @__PURE__ */ new Date()) {
  const t0 = Date.now();
  let p = await gaProgress();
  if (!p || p.phase === "rest" && p.finished && now.getTime() - Date.parse(p.finished) > GA_REST_DAYS * 864e5) {
    p = { phase: "dekalb", offset: 0, started: now.toISOString(), parcels: 0, sales: 0 };
  }
  if (p.phase === "rest") return { resting: true, finished: p.finished, parcels: p.parcels, sales: p.sales };
  const asOf = now.toISOString().slice(0, 10);
  const since = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - SALES_MONTHS, 1)).toISOString().slice(0, 10);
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
        page = await fetchAugustaSalesPage(since, p.offset, !p.noDateFilter);
      } catch (e) {
        if (p.noDateFilter || p.offset > 0) throw e;
        p.noDateFilter = true;
        page = await fetchAugustaSalesPage(since, 0, false);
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
var iso3 = (d) => d.toISOString().slice(0, 10);
function saleQuarters(now = /* @__PURE__ */ new Date(), months = SALES_MONTHS) {
  const s = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - months, 1));
  let y = s.getUTCFullYear(), q = Math.floor(s.getUTCMonth() / 3);
  const out = [];
  while (Date.UTC(y, q * 3, 1) <= now.getTime()) {
    out.push({ from: iso3(new Date(Date.UTC(y, q * 3, 1))), to: iso3(new Date(Date.UTC(y, q * 3 + 3, 1))) });
    if (++q === 4) {
      q = 0;
      y++;
    }
  }
  return out;
}
function nextQuarter(qs, loads, now = /* @__PURE__ */ new Date()) {
  const done = new Set(loads.filter((l) => l.complete).map((l) => l.quarter_start));
  const open = qs.find((q) => !done.has(q.from) && Date.parse(q.to) + 60 * 864e5 < now.getTime());
  if (open) return open;
  const last = qs[qs.length - 1];
  const prev = loads.find((l) => l.quarter_start === last?.from);
  if (last && (!prev || now.getTime() - Date.parse(prev.loaded_at) > 20 * 36e5)) return last;
  const recent = qs.filter((q) => Date.parse(q.to) + 60 * 864e5 >= now.getTime() && q !== last);
  return recent.find((q) => {
    const l = loads.find((x) => x.quarter_start === q.from);
    return !l || now.getTime() - Date.parse(l.loaded_at) > 20 * 36e5;
  }) ?? null;
}
async function loadSales(only, now = /* @__PURE__ */ new Date()) {
  const t0 = Date.now();
  const qs = saleQuarters(now);
  const out = {};
  for (const [id, m] of Object.entries(LIVE_MARKETS)) {
    if (only && id !== only) continue;
    if (Date.now() - t0 > BUDGET_MS) {
      out[id] = "out of time";
      continue;
    }
    const loads = await select(`market_sales_loads?market=eq.${id}&select=market,quarter_start,complete,loaded_at`);
    const q = nextQuarter(qs, loads, now);
    if (!q) {
      out[id] = "up to date";
      continue;
    }
    try {
      const rows = toMarketRows(id, await m.load(q.from, q.to));
      await saveBatches("market_sales", rows.map((r) => ({ ...r, loaded_at: now.toISOString() })), "market,sale_key");
      const complete = Date.parse(q.to) + 60 * 864e5 < now.getTime();
      await insert("market_sales_loads", { market: id, quarter_start: q.from, rows: rows.length, complete, loaded_at: now.toISOString() }, { upsert: "market,quarter_start", returning: false });
      out[id] = { quarter: q.from, rows: rows.length, complete };
    } catch (e) {
      out[id] = { quarter: q.from, error: String(e instanceof Error ? e.message : e).slice(0, 200) };
    }
  }
  return { ...out, seconds: Math.round((Date.now() - t0) / 1e3) };
}
async function handle(req) {
  if (req.method !== "POST") return json({ error: "POST only" }, 405);
  if (!await fromCron(req)) return json({ error: "Not allowed" }, 403);
  const body = await req.json().catch(() => ({}));
  try {
    if (body.action === "cook_refresh") return json(await cookRefresh());
    if (body.action === "ga_refresh") return json(await gaRefresh());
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
