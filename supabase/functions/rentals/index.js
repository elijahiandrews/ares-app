// packages/engine/src/valuation.ts
var median = (xs) => {
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
var roundTo = (n, step = 1e3) => Math.round(n / step) * step;
var pricePerSqft = (s) => s.sqft && s.sqft > 0 && s.price > 0 ? s.price / s.sqft : null;
var BUSINESS = /\b(LLC|L L C|INC|CORP|CO|COMPANY|LTD|LP|TRUST|HOLDINGS|PROPERTIES|GROUP|INVESTMENTS?|CAPITAL|REALTY|VENTURES|ESTATES?)\b/i;
var isBusiness = (name) => BUSINESS.test(name);
function classifySales(sales) {
  const ppsf = sales.filter((s) => s.armsLength).map(pricePerSqft).filter((v) => v !== null).sort((a, b) => a - b);
  if (ppsf.length === 0) return sales;
  const p90 = ppsf[Math.min(ppsf.length - 1, Math.ceil(0.9 * ppsf.length) - 1)];
  const tier = 0.7 * p90;
  return sales.map((s) => {
    const v = pricePerSqft(s);
    let condition;
    if (v !== null && v >= tier) condition = "renovated";
    else if (isBusiness(s.buyer) || isBusiness(s.seller)) condition = "as-is";
    else condition = v === null ? s.condition : "unknown";
    return condition === s.condition ? s : { ...s, condition };
  });
}
function valueFromSales(subject, sales) {
  const usable = classifySales(
    sales.filter((s) => s.armsLength && s.zip === subject.zip && pricePerSqft(s) !== null)
  );
  const renovated = usable.filter((s) => s.condition === "renovated").sort((a, b) => pricePerSqft(a) - pricePerSqft(b));
  const asIs = usable.filter((s) => s.condition === "as-is");
  if (renovated.length === 0) {
    throw new Error(`No renovated county sales with a known size in ${subject.zip}`);
  }
  const ppsf = renovated.map((s) => pricePerSqft(s));
  const lowPpsf = ppsf.length >= 2 ? (ppsf[0] + ppsf[1]) / 2 : ppsf[0];
  return {
    lowArv: roundTo(lowPpsf * subject.sqft),
    highArv: roundTo(median(ppsf) * subject.sqft),
    asIsMedian: asIs.length ? roundTo(median(asIs.map((s) => s.price))) : null,
    renovatedComps: renovated,
    asIsComps: asIs,
    confidence: renovated.length >= 3 ? "county-verified" : "thin"
  };
}

// packages/engine/src/market.ts
var median2 = (xs) => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
var DAY = 864e5;
var isoDay = (d) => d.toISOString().slice(0, 10);
var TREND_MIN_SALES = 20;
function zipTrend(sales, zip, today = /* @__PURE__ */ new Date()) {
  const now = today.getTime();
  const half = now - 182 * DAY;
  const start = now - 365 * DAY;
  const recent = [];
  const prior = [];
  for (const s of sales) {
    if (!s.armsLength || s.zip !== zip) continue;
    const v = pricePerSqft(s);
    const t = Date.parse(s.saleDate);
    if (v === null || Number.isNaN(t) || t > now || t < start) continue;
    (t >= half ? recent : prior).push(v);
  }
  if (recent.length < TREND_MIN_SALES || prior.length < TREND_MIN_SALES) return null;
  const r = median2(recent);
  const p = median2(prior);
  return {
    recentPpsf: Math.round(r),
    priorPpsf: Math.round(p),
    changePct: Math.round((r - p) / p * 100),
    recentSales: recent.length,
    priorSales: prior.length,
    from: isoDay(new Date(start)),
    to: isoDay(today)
  };
}
function trendLine(t) {
  if (!t) return "Not enough sales in this ZIP in the last 12 months to show a trend.";
  const dir = t.changePct === 0 ? "flat" : t.changePct > 0 ? `up ${t.changePct}%` : `down ${Math.abs(t.changePct)}%`;
  return `Price per sq ft of homes sold in this ZIP: ${dir} over 6 months ($${t.priorPpsf} \u2192 $${t.recentPpsf}; ${t.priorSales + t.recentSales} sales). Partly reflects which houses sold, not only prices.`;
}
function buyersNear(zip, buyers) {
  const byTier = { entry: 0, mid: 0, upper: 0, luxury: 0 };
  let active = 0;
  for (const b of buyers) {
    if (!b.active || !b.zips.includes(zip)) continue;
    active++;
    if (b.tier) byTier[b.tier]++;
  }
  return { active, byTier };
}
function rentalValue(subject, sales) {
  if (!subject.sqft) return { note: "The county has no size on file for this house, so it can't be valued yet." };
  try {
    const v = valueFromSales(subject, sales);
    const comps = [...v.renovatedComps].sort((a, b) => b.saleDate.localeCompare(a.saleDate)).slice(0, 5).map((s) => ({ saleDate: s.saleDate, price: s.price, sqft: s.sqft, address: s.address }));
    return { lowArv: v.lowArv, highArv: v.highArv, asIsMedian: v.asIsMedian, comps, compsCount: v.renovatedComps.length, confidence: v.confidence };
  } catch {
    return { note: "Not enough renovated sales in this ZIP in the last year to value it." };
  }
}

// packages/engine/src/sources/detroit.ts
var DETROIT = {
  sales: "https://services2.arcgis.com/qvkbeam7Wirps6zC/ArcGIS/rest/services/assessor_property_sales_view/FeatureServer/0/query",
  parcels: "https://services2.arcgis.com/qvkbeam7Wirps6zC/ArcGIS/rest/services/parcel_file_current/FeatureServer/0/query"
};
var ARMS_LENGTH = /^(03|19)-/;
var BUSINESS2 = /\b(LLC|L L C|INC|CORP|CO|COMPANY|LTD|LP|TRUST|HOLDINGS|PROPERTIES|GROUP|INVESTMENTS?|CAPITAL|REALTY|VENTURES)\b/i;
var isBusiness2 = (name) => BUSINESS2.test(name);
function classify(buyer, seller) {
  if (isBusiness2(buyer)) return "as-is";
  if (isBusiness2(seller)) return "renovated";
  return "unknown";
}
function salesQueryUrl(zip, sinceIso) {
  const where = `sale_date>=DATE '${sinceIso}' AND zip_code='${zip.replace(/\D/g, "")}'`;
  const p = new URLSearchParams({
    where,
    outFields: "parcel_id,address,sale_date,amt_sale_price,grantor,grantee,term_of_sale,property_class_description,zip_code,latitude,longitude",
    returnGeometry: "false",
    resultRecordCount: "2000",
    f: "json"
  });
  return `${DETROIT.sales}?${p}`;
}
function nearbySalesQueryUrl(lat, lng, sinceIso, miles = 1) {
  const p = new URLSearchParams({
    where: `sale_date>=DATE '${sinceIso}'`,
    geometry: `${lng},${lat}`,
    geometryType: "esriGeometryPoint",
    inSR: "4326",
    spatialRel: "esriSpatialRelIntersects",
    distance: String(Math.round(miles * 1609.34)),
    units: "esriSRUnit_Meter",
    outFields: "parcel_id,address,sale_date,amt_sale_price,grantor,grantee,term_of_sale,property_class_description,zip_code,latitude,longitude",
    returnGeometry: "false",
    resultRecordCount: "2000",
    f: "json"
  });
  return `${DETROIT.sales}?${p}`;
}
function floorAreaQueryUrl(parcelIds) {
  const list2 = parcelIds.map((id) => `'${id.replace(/'/g, "")}'`).join(",");
  const p = new URLSearchParams({
    where: `parcel_id IN (${list2})`,
    outFields: "parcel_id,total_floor_area,year_built",
    returnGeometry: "false",
    f: "json"
  });
  return `${DETROIT.parcels}?${p}`;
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
    lng: typeof r.longitude === "number" ? r.longitude : null
  }));
}
function normalizeAddress(input) {
  const first = input.split(",")[0] ?? "";
  return first.toUpperCase().replace(/[.#]/g, " ").replace(/\b(STREET|ST|AVENUE|AVE|ROAD|RD|BOULEVARD|BLVD|DRIVE|DR|COURT|CT|PLACE|PL|LANE|LN|PARKWAY|PKWY|TERRACE|TER)\b\s*$/, "").replace(/\s+/g, " ").trim();
}
function parcelQueryUrl(normalized, exact = true) {
  const safe = normalized.replace(/'/g, "''");
  const p = new URLSearchParams({
    where: exact ? `address='${safe}'` : `address LIKE '${safe}%'`,
    outFields: "parcel_id,address,zip_code,total_floor_area,year_built,taxpayer_1",
    returnGeometry: "true",
    outSR: "4326",
    resultRecordCount: "5",
    f: "json"
  });
  return `${DETROIT.parcels}?${p}`;
}
function centerOf(geometry) {
  if (geometry?.x != null && geometry?.y != null) return { lat: geometry.y, lng: geometry.x };
  const pts = geometry?.rings?.[0];
  if (!pts?.length) return null;
  const lng = pts.reduce((a, p) => a + p[0], 0) / pts.length;
  const lat = pts.reduce((a, p) => a + p[1], 0) / pts.length;
  return Number.isFinite(lat) && Number.isFinite(lng) ? { lat, lng } : null;
}
function toParcel(body) {
  const feature = body.features?.[0];
  const hit = feature?.attributes;
  if (!hit) return null;
  return {
    parcelId: hit.parcel_id,
    address: hit.address,
    zip: String(hit.zip_code ?? ""),
    sqft: hit.total_floor_area > 0 ? hit.total_floor_area : null,
    yearBuilt: hit.year_built > 0 ? hit.year_built : null,
    location: centerOf(feature?.geometry)
  };
}
async function findDetroitParcel(input, fetchImpl = fetch) {
  const norm = normalizeAddress(input);
  if (!/^\d+\s+\S/.test(norm)) return null;
  for (const exact of [true, false]) {
    const hit = toParcel(await getJson(parcelQueryUrl(norm, exact), fetchImpl));
    if (hit) return hit;
  }
  return null;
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
async function fetchDetroitSales(zip, today = /* @__PURE__ */ new Date(), fetchImpl = fetch, near) {
  const since = new Date(today);
  since.setFullYear(since.getFullYear() - 1);
  const sinceIso = isoDate(since.getTime());
  const [body, nearBody] = await Promise.all([
    getJson(salesQueryUrl(zip, sinceIso), fetchImpl),
    near ? getJson(nearbySalesQueryUrl(near.lat, near.lng, sinceIso), fetchImpl).catch(() => ({ features: [] })) : Promise.resolve({ features: [] })
  ]);
  if (!body.features) throw new Error("Detroit sales service returned no rows");
  const rows = [...body.features, ...nearBody.features ?? []].map((f) => f.attributes);
  const ids = [...new Set(rows.map((r) => r.parcel_id))];
  const floorArea = {};
  for (let i = 0; i < ids.length; i += 100) {
    const r = await fetchImpl(floorAreaQueryUrl(ids.slice(i, i + 100)), { signal: AbortSignal.timeout(15e3) }).catch(() => null);
    if (!r) continue;
    if (!r.ok) continue;
    const b = await r.json();
    for (const f of b.features ?? []) {
      if (f.attributes.total_floor_area > 0) floorArea[f.attributes.parcel_id] = f.attributes.total_floor_area;
    }
  }
  return toSales(rows, floorArea);
}

// packages/engine/src/access.ts
function signedInUserId(claims) {
  if (!claims) return null;
  if (claims.role !== "authenticated") return null;
  const sub = (claims.sub ?? "").trim();
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(sub)) return null;
  return sub;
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
async function remove(table, filter) {
  const r = await fetch(`${base()}/${table}?${filter}`, { method: "DELETE", headers: headers({ Prefer: "return=minimal" }), signal: AbortSignal.timeout(8e3) });
  if (!r.ok) throw new Error(`db delete ${table}: ${r.status} ${await r.text()}`);
}
async function rpc(fn, args) {
  const r = await fetch(`${base()}/rpc/${fn}`, { method: "POST", headers: headers(), body: JSON.stringify(args), signal: AbortSignal.timeout(8e3) });
  if (!r.ok) throw new Error(`db rpc ${fn}: ${r.status} ${await r.text()}`);
  const text = await r.text();
  return text ? JSON.parse(text) : null;
}
var eq = (v) => `eq.${encodeURIComponent(v)}`;

// supabase/functions/_shared/auth.ts
function userIdFrom(req) {
  const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
  const part = token.split(".")[1];
  if (!part) return null;
  try {
    const json2 = atob(part.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(part.length / 4) * 4, "="));
    return signedInUserId(JSON.parse(json2));
  } catch {
    return null;
  }
}
async function deskIdFrom(req) {
  const userId = userIdFrom(req);
  if (!userId) return null;
  try {
    const owner = await rpc("desk_owner_of", { p_user: userId });
    return { userId, deskId: owner || userId };
  } catch (e) {
    if (!/desk_owner_of|PGRST202|404/.test(String(e))) console.error("desk_owner_of failed", String(e));
    return { userId, deskId: userId };
  }
}

// supabase/functions/_shared/countyCache.ts
var env2 = (k) => (typeof Deno !== "undefined" ? Deno.env.get(k) : void 0) ?? "";
var HOUR = 36e5;
function freshFor(url) {
  if (/sale_date|sales/i.test(url)) return 6 * HOUR;
  return 30 * 24 * HOUR;
}
var keyOf = (url) => url.replace(/\d{4}-\d{2}-\d{2}/g, "D").slice(0, 2e3);
function countyFetch(timeoutMs = 9e3) {
  const url = env2("SUPABASE_URL"), key = env2("SUPABASE_SERVICE_ROLE_KEY");
  const db = key ? { apikey: key, Authorization: `Bearer ${key}` } : null;
  let down = false;
  let oldest = null;
  async function read(k) {
    if (!db) return null;
    try {
      const r = await fetch(`${url}/rest/v1/county_cache?key=eq.${encodeURIComponent(k)}&select=body,fetched_at`, { headers: db, signal: AbortSignal.timeout(3e3) });
      return r.ok ? (await r.json())[0] ?? null : null;
    } catch {
      return null;
    }
  }
  async function save(k, body) {
    if (!db) return;
    try {
      await fetch(`${url}/rest/v1/county_cache?on_conflict=key`, {
        method: "POST",
        headers: { ...db, "Content-Type": "application/json", Prefer: "resolution=merge-duplicates,return=minimal" },
        body: JSON.stringify({ key: k, body, fetched_at: (/* @__PURE__ */ new Date()).toISOString() }),
        signal: AbortSignal.timeout(4e3)
      });
    } catch {
    }
  }
  const answer = (body) => new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });
  const f = async (input) => {
    const target = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    const k = keyOf(target);
    const saved = await read(k);
    if (saved && Date.now() - new Date(saved.fetched_at).getTime() < freshFor(target)) return answer(saved.body);
    const useSaved = () => {
      if (!saved) return null;
      if (!oldest || saved.fetched_at < oldest) oldest = saved.fetched_at;
      return answer(saved.body);
    };
    if (down) {
      const s = useSaved();
      if (s) return s;
      throw new Error("county unavailable");
    }
    try {
      const r = await fetch(target, { signal: AbortSignal.timeout(timeoutMs) });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const body = await r.json();
      if (body && body.error) throw new Error("service error");
      await save(k, body);
      return answer(body);
    } catch (e) {
      down = true;
      const s = useSaved();
      if (s) return s;
      throw e;
    }
  };
  f.staleSince = () => oldest;
  f.countyDown = () => down;
  return f;
}

// supabase/functions/rentals/handler.ts
var CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS"
};
var json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });
var LOADED = /^482\d{2}$/;
var SOURCE = "City of Detroit Office of the Assessor, property sales, last 12 months";
async function add(userId, b) {
  const address = String(b.address ?? "").trim();
  const zip = String(b.zip ?? "").replace(/\D/g, "").slice(0, 5);
  const note = b.note ? String(b.note).slice(0, 500) : null;
  if (!/^\d+\s+\S/.test(normalizeAddress(address))) return json({ error: "Type the house number and street, like 123 Main St." }, 400);
  if (zip && zip.length !== 5) return json({ error: "A ZIP code is five digits." }, 400);
  let row = null;
  if (!zip || LOADED.test(zip)) {
    try {
      const p = await findDetroitParcel(address, countyFetch(9e3));
      if (p && (!zip || p.zip === zip)) {
        row = { address: p.address, zip: p.zip, parcel_id: p.parcelId, sqft: p.sqft, year_built: p.yearBuilt, lat: p.location?.lat ?? null, lng: p.location?.lng ?? null, note };
      }
    } catch {
      return json({ error: "Detroit's county records aren't answering right now. Try again in a few minutes." }, 502);
    }
  }
  if (!row) {
    if (!zip) return json({ error: "We couldn't find that address in the county records we cover. Add its ZIP code and it will be saved and valued when that county is loaded." }, 404);
    if (LOADED.test(zip)) return json({ error: "Detroit's records have no house at that address in that ZIP. Check the number and street." }, 404);
    row = { address: normalizeAddress(address), zip, parcel_id: null, sqft: null, year_built: null, lat: null, lng: null, note };
  }
  try {
    const [saved] = await insert("user_rentals", { ...row, user_id: userId });
    return json({ rental: saved });
  } catch (e) {
    const msg = String(e);
    const cap = msg.match(/rentals_cap: ([^"\\]+)/);
    if (cap) return json({ error: cap[1].trim(), code: "rentals_cap" }, 409);
    if (/23505|duplicate key/.test(msg)) return json({ error: "That house is already in your rentals." }, 409);
    throw e;
  }
}
async function list(userId) {
  const rows = await select(`user_rentals?user_id=${eq(userId)}&order=created_at.asc`);
  let limit = { count: rows.length, cap: null };
  try {
    limit = { count: rows.length, cap: await rpc("rentals_cap", { p_user: userId }) };
  } catch {
  }
  const zips = [...new Set(rows.map((r) => r.zip))];
  const county = countyFetch(9e3);
  const perZip = /* @__PURE__ */ new Map();
  await Promise.all(
    zips.map(async (zip) => {
      let sales = null;
      let down = false;
      if (LOADED.test(zip)) {
        try {
          sales = await fetchDetroitSales(zip, /* @__PURE__ */ new Date(), county);
        } catch {
          down = true;
        }
      }
      let buyers = [];
      try {
        buyers = await select(`market_buyers?active=is.true&zips=cs.{${zip}}&select=active,zips,tier&limit=1000`);
      } catch {
      }
      perZip.set(zip, { sales, buyers, down });
    })
  );
  const rentals = rows.map((r) => {
    const z = perZip.get(r.zip);
    const trend = z.sales ? zipTrend(z.sales, r.zip) : null;
    const value = !LOADED.test(r.zip) ? { note: "Values come when this county is loaded. Acq.Desk is adding counties state by state." } : z.down || !z.sales ? { note: "Detroit's county records aren't answering right now. The value will show on your next visit." } : !r.parcel_id ? { note: "This house wasn't found in the county records, so it can't be valued yet." } : rentalValue({ address: r.address, zip: r.zip, sqft: r.sqft ?? 0, yearBuilt: r.year_built ?? void 0, lat: r.lat, lng: r.lng }, z.sales);
    return {
      id: r.id,
      address: r.address,
      zip: r.zip,
      note: r.note,
      sqft: r.sqft,
      yearBuilt: r.year_built,
      covered: LOADED.test(r.zip),
      value,
      trend,
      trendLine: LOADED.test(r.zip) && z.sales ? trendLine(trend) : null,
      buyers: buyersNear(r.zip, z.buyers),
      source: LOADED.test(r.zip) ? SOURCE : null
    };
  });
  return json({ rentals, limit, countyAsOf: county.staleSince(), checkedAt: (/* @__PURE__ */ new Date()).toISOString() });
}
async function handle(req) {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "Use POST." }, 405);
  const who = await deskIdFrom(req);
  if (!who) return json({ error: "Sign in to keep your rentals." }, 401);
  const userId = who.userId;
  let b;
  try {
    b = await req.json();
  } catch {
    return json({ error: 'Send JSON like { "action": "list" }.' }, 400);
  }
  try {
    if (b.action === "add") return await add(userId, b);
    if (b.action === "remove") {
      const id = String(b.id ?? "");
      if (!/^[0-9a-f-]{36}$/.test(id)) return json({ error: "Which rental?" }, 400);
      await remove("user_rentals", `id=${eq(id)}&user_id=${eq(userId)}`);
      return json({ removed: id });
    }
    return await list(userId);
  } catch (e) {
    console.error("rentals failed", e instanceof Error ? e.message : String(e));
    return json({ error: "Your rentals didn't load just now. Try again in a minute." }, 500);
  }
}

// supabase/functions/rentals/entry.ts
globalThis.Deno.serve(handle);
