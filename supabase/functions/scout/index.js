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
var clean = (s) => (s ?? "").toUpperCase().replace(/[^A-Z0-9 ]/g, " ").replace(/\s+/g, " ").trim();
var NOT_PRIVATE = /\b(CITY OF|COUNTY|STATE OF|LAND BANK|HOUSING COMMISSION|HUD|SECRETARY OF HOUSING|FANNIE|FREDDIE|FEDERAL|BOARD OF EDUCATION|CHURCH|MINISTR)\b/;
function sameStreetAddress(mailing, address) {
  const m = clean(mailing), a = clean(address);
  return m === a || m.startsWith(a + " ");
}
function parcelSignals(p, today = /* @__PURE__ */ new Date()) {
  const out = [];
  const state = clean(p.taxpayer_state);
  if (state && state !== "MI") out.push("out_of_state");
  else if (p.taxpayer_address && !sameStreetAddress(p.taxpayer_address, p.address)) out.push("absentee");
  const cutoff = new Date(today);
  cutoff.setFullYear(cutoff.getFullYear() - 15);
  if (p.sale_date == null || new Date(p.sale_date) < cutoff) out.push("long_held");
  return out;
}
var scoreSignals = (signals) => signals.reduce((a, s) => a + SIGNAL_POINTS[s], 0);
function buildLeads(parcels, extra, today = /* @__PURE__ */ new Date(), limit = Infinity) {
  const leads = [];
  const seen = /* @__PURE__ */ new Set();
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
    const mailing = [p.taxpayer_address, p.taxpayer_city, p.taxpayer_state].filter(Boolean).join(", ");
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
      lng: lb?.lng ?? null
    });
  }
  return leads.sort((a, b) => b.score - a.score).slice(0, limit);
}
var zipList = (zips2) => zips2.map((z) => `'${z.replace(/\D/g, "")}'`).join(",");
var q = (url, params) => `${url}?${new URLSearchParams({ returnGeometry: "false", f: "json", ...params })}`;
var isoDay = (d) => d.toISOString().slice(0, 10);
function leadQueryUrls(zips2, today = /* @__PURE__ */ new Date()) {
  const fifteen = new Date(today);
  fifteen.setFullYear(fifteen.getFullYear() - 15);
  const two = new Date(today);
  two.setFullYear(two.getFullYear() - 2);
  const parcelFields = "parcel_id,address,zip_code,taxpayer_1,taxpayer_address,taxpayer_city,taxpayer_state,sale_date,property_class_description,tax_status_description";
  return {
    parcels: q(LEAD_SOURCES.parcels, {
      where: `zip_code IN (${zipList(zips2)}) AND property_class_description='RESIDENTIAL-IMPROVED' AND tax_status_description='TAXABLE' AND (taxpayer_state<>'MI' OR sale_date<DATE '${isoDay(fifteen)}' OR sale_date IS NULL)`,
      outFields: parcelFields,
      resultRecordCount: "2000"
    }),
    blight: q(LEAD_SOURCES.blight, {
      where: `zip_code IN (${zipList(zips2)}) AND ticket_issued_date>=DATE '${isoDay(two)}'`,
      outFields: "parcel_id",
      resultRecordCount: "2000"
    }),
    vacant: q(LEAD_SOURCES.vacant, {
      where: `zip_code IN (${zipList(zips2)})`,
      outFields: "parcel_id",
      resultRecordCount: "2000"
    }),
    landBank: q(LEAD_SOURCES.landBank, { where: "1=1", outFields: "parcel_id,address,latitude,longitude,program", resultRecordCount: "2000" }),
    parcelsById: (ids) => q(LEAD_SOURCES.parcels, {
      where: `parcel_id IN (${ids.map((i) => `'${i.replace(/'/g, "")}'`).join(",")}) AND zip_code IN (${zipList(zips2)})`,
      outFields: parcelFields
    }),
    parcelFields
  };
}
async function getPage(url, fetchImpl) {
  for (let i = 0; i < 2; i++) {
    try {
      const r = await fetchImpl(url, { signal: AbortSignal.timeout(2e4) });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const b = await r.json();
      if (b.error) throw new Error("service error");
      return b;
    } catch (e) {
      if (i === 1) throw e;
      await new Promise((r) => setTimeout(r, 800));
    }
  }
  return {};
}
async function get(url, fetchImpl, maxPages = 100) {
  const out = [];
  for (let page = 0; page < maxPages; page++) {
    const b = await getPage(page ? `${url}&orderByFields=parcel_id&resultOffset=${out.length}` : `${url}&orderByFields=parcel_id`, fetchImpl);
    const rows = (b.features ?? []).map((f) => f.attributes);
    out.push(...rows);
    if (!b.exceededTransferLimit || !rows.length) break;
  }
  return out;
}
async function scoutDetroit(zips2, today = /* @__PURE__ */ new Date(), fetchImpl = fetch) {
  const z = zips2.filter((x) => /^\d{5}$/.test(x));
  if (!z.length) return [];
  const u = leadQueryUrls(z, today);
  const [parcels, blight, vacant, landBank] = await Promise.all([
    get(u.parcels, fetchImpl),
    get(u.blight, fetchImpl).catch(() => []),
    get(u.vacant, fetchImpl).catch(() => []),
    get(u.landBank, fetchImpl).catch(() => [])
  ]);
  const blightSet = new Set(blight.map((b) => b.parcel_id).filter(Boolean));
  const vacantSet = new Set(vacant.map((v) => v.parcel_id).filter(Boolean));
  const lbMap = new Map(landBank.filter((l) => l.parcel_id).map((l) => [l.parcel_id, { lat: l.latitude ?? null, lng: l.longitude ?? null }]));
  const have = new Set(parcels.map((p) => p.parcel_id));
  const missing = [.../* @__PURE__ */ new Set([...blightSet, ...vacantSet, ...lbMap.keys()])].filter((id) => !have.has(id));
  const more = [];
  for (let i = 0; i < missing.length; i += 100) {
    more.push(...await get(u.parcelsById(missing.slice(i, i + 100)), fetchImpl).catch(() => []));
  }
  return buildLeads([...parcels, ...more], { blight: blightSet, vacant: vacantSet, landBank: lbMap }, today);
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
async function rpc(fn, args) {
  const r = await fetch(`${base()}/rpc/${fn}`, { method: "POST", headers: headers(), body: JSON.stringify(args), signal: AbortSignal.timeout(8e3) });
  if (!r.ok) throw new Error(`db rpc ${fn}: ${r.status} ${await r.text()}`);
  const text = await r.text();
  return text ? JSON.parse(text) : null;
}
var hasAccess = (userId) => rpc("has_agent_access", { uid: userId });
var NO_ACCESS = "Your agents work for subscribed accounts. Subscribe at acqdesk.app to switch them on.";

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
  let deskId = userId;
  try {
    const owner = await rpc("desk_owner_of", { p_user: userId });
    deskId = owner || userId;
  } catch (e) {
    if (!/desk_owner_of|PGRST202|404/.test(String(e))) console.error("desk_owner_of failed", String(e));
  }
  let role = deskId === userId ? "owner" : "acquisitions";
  if (deskId !== userId) {
    try {
      const r = await rpc("desk_role_of", { p_user: userId });
      if (r === "viewer" || r === "acquisitions") role = r;
    } catch (e) {
      if (!/desk_role_of|PGRST202|404/.test(String(e))) console.error("desk_role_of failed", String(e));
    }
  }
  return { userId, deskId, role };
}
function viewerRefusal(who) {
  if (who?.role !== "viewer") return null;
  return new Response(JSON.stringify({ error: "You have view-only access to this desk. Ask the owner to make you Acquisitions." }), {
    status: 403,
    headers: {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
      "Access-Control-Allow-Methods": "POST, OPTIONS",
      "Content-Type": "application/json"
    }
  });
}

// supabase/functions/_shared/workBudget.ts
var used = 0;
function timed(fn) {
  const t = performance.now();
  try {
    return fn();
  } finally {
    used += performance.now() - t;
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
var KEEP_AT_MOST = 300;
var oneHouseOnly = (url) => /[?&]geometry=/.test(url);
var answer = (body) => ({ ok: true, status: 200, json: async () => body });
function countyFetch(timeoutMs = 9e3, kept) {
  const url = env2("SUPABASE_URL"), key = env2("SUPABASE_SERVICE_ROLE_KEY");
  const db = key ? { apikey: key, Authorization: `Bearer ${key}` } : null;
  let down = false;
  let oldest = null;
  async function read(k) {
    if (!db) return null;
    try {
      const r = await fetch(`${url}/rest/v1/county_cache?key=eq.${encodeURIComponent(k)}&select=body,fetched_at`, { headers: db, signal: AbortSignal.timeout(3e3) });
      if (!r.ok) return null;
      const text = await r.text();
      return timed(() => JSON.parse(text))[0] ?? null;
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
        body: timed(() => JSON.stringify({ key: k, body, fetched_at: (/* @__PURE__ */ new Date()).toISOString() })),
        signal: AbortSignal.timeout(4e3)
      });
    } catch {
    }
  }
  const ask = async (input) => {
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
      const text = await r.text();
      const body = timed(() => JSON.parse(text));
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
  const f = async (input) => {
    if (!kept) return ask(input);
    const url2 = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    if (oneHouseOnly(url2)) return ask(input);
    if (kept.has(url2)) return answer(kept.get(url2));
    const r = await ask(input);
    const body = await r.json();
    if (kept.size < KEEP_AT_MOST) kept.set(url2, body);
    return answer(body);
  };
  f.staleSince = () => oldest;
  f.countyDown = () => down;
  return f;
}

// packages/engine/src/sources/fulton.ts
var FULTON_ZIPS = ["30004", "30005", "30009", "30022", "30075", "30076", "30097", "30213", "30268", "30291", "30296", "30305", "30308", "30309", "30310", "30311", "30312", "30314", "30315", "30318", "30327", "30328", "30331", "30337", "30342", "30344", "30349", "30350", "30354"];

// packages/engine/src/sources/cityZips.ts
var zips = (s) => s.split(" ");
var CITY_ZIPS = {
  "cook-suburbs": zips("60004 60005 60007 60008 60010 60016 60018 60022 60025 60026 60043 60053 60056 60062 60067 60068 60070 60074 60076 60077 60090 60091 60093 60104 60107 60120 60130 60131 60153 60154 60155 60160 60162 60163 60164 60165 60169 60171 60173 60176 60192 60193 60194 60195 60201 60202 60203 60302 60304 60305 60402 60406 60409 60411 60415 60418 60419 60422 60425 60426 60428 60429 60430 60438 60439 60443 60445 60452 60453 60455 60456 60457 60458 60459 60461 60462 60463 60464 60465 60466 60467 60469 60471 60472 60473 60475 60476 60477 60478 60480 60482 60487 60501 60513 60525 60526 60534 60546 60558 60706 60707 60712 60714 60803 60804 60805 60827"),
  "ny-nyc": zips("10003 10011 10014 10016 10021 10024 10025 10027 10028 10030 10031 10035 10065 10075 10128 10301 10302 10303 10304 10305 10306 10307 10308 10309 10310 10312 10314 10451 10452 10453 10454 10455 10456 10457 10458 10459 10460 10461 10462 10463 10464 10465 10466 10467 10468 10469 10470 10471 10472 10473 10474 10475 11004 11101 11102 11103 11104 11105 11106 11201 11203 11204 11205 11206 11207 11208 11209 11210 11211 11212 11213 11214 11215 11216 11217 11218 11219 11220 11221 11222 11223 11224 11225 11226 11228 11229 11230 11231 11232 11233 11234 11235 11236 11237 11238 11249 11354 11355 11356 11357 11358 11360 11361 11362 11363 11364 11365 11366 11367 11368 11369 11370 11372 11373 11374 11375 11377 11378 11379 11385 11411 11412 11413 11414 11415 11416 11417 11418 11419 11420 11421 11422 11423 11426 11427 11428 11429 11432 11433 11434 11435 11436 11691 11692 11693 11694"),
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
  { id: "ny-nyc", name: "New York City", state: "NY", zips: CITY_ZIPS["ny-nyc"], tier: "A", status: "bench", prices: "NYC Department of Finance sales", sizes: true, note: "One to three family houses only" },
  { id: "co-denver", name: "Denver", state: "CO", zips: CITY_ZIPS["co-denver"], tier: "A", status: "bench", prices: "City and County of Denver property transfers", sizes: true },
  { id: "wi-milwaukee", name: "Milwaukee", state: "WI", zips: CITY_ZIPS["wi-milwaukee"], tier: "A", status: "bench", prices: "City of Milwaukee Assessor sales", sizes: true },
  { id: "dc-washington", name: "Washington", state: "DC", zips: CITY_ZIPS["dc-washington"], tier: "A", status: "bench", prices: "DC Office of Tax and Revenue sales", sizes: true }
];
var NON_DISCLOSURE = /* @__PURE__ */ new Set(["AK", "ID", "KS", "LA", "MS", "MT", "NM", "TX", "UT", "WY", "MO"]);
var STATE_NOTES = {
  MI: { tier: "B", note: "Michigan publishes no sale prices outside Detroit (they sit in each city's assessing system); free owner lists in Oakland and Ottawa so far" },
  IL: { tier: "B", note: "Illinois publishes every sale price statewide (MyDec), but without house sizes; owners free in Cook and Lake" },
  OH: { tier: "B", note: "Ohio sale prices are free in Franklin, Cuyahoga, Stark, Hamilton and Summit; other counties not yet" },
  PA: { tier: "B", note: "Pennsylvania suburbs publish owners and one last sale, no sale history" },
  GA: { tier: "B", note: "Georgia sale prices sit in the state's paid PT-61 index; free owner lists in DeKalb and free sale records in Augusta-Richmond only so far" },
  MO: { tier: "B", note: "Missouri keeps sale prices private except St. Louis City and County, Jackson and St. Charles" }
};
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
function coverageFor(zip) {
  const z = String(zip).replace(/\D/g, "").slice(0, 5);
  const state = stateForZip(z);
  const market = MARKETS.filter((m) => m.zips.some((p) => z.startsWith(p))).sort((a, b) => Math.max(...b.zips.map((p) => z.startsWith(p) ? p.length : 0)) - Math.max(...a.zips.map((p) => z.startsWith(p) ? p.length : 0)))[0] ?? null;
  if (market) {
    const live = market.status === "live";
    return {
      zip: z,
      state,
      market,
      tier: market.tier,
      valuesHouses: live,
      why: live ? `${market.name}: values from ${market.prices}.` : `${market.name}: ${market.prices} are mapped and graded, and go live with the markets loader. Until then, VERIFY.`
    };
  }
  if (state && NON_DISCLOSURE.has(state)) {
    return { zip: z, state, market: null, tier: "B", valuesHouses: false, why: `${state} doesn't make sale prices public, so there are no free county sales to value from. VERIFY with your own comps.` };
  }
  const n = state ? STATE_NOTES[state] : void 0;
  if (n) return { zip: z, state, market: null, tier: n.tier, valuesHouses: false, why: `${n.note}. VERIFY.` };
  return { zip: z, state, market: null, tier: "C", valuesHouses: false, why: `${state ?? "This area"} isn't mapped yet (Atlas adds a state a night). VERIFY.` };
}

// packages/engine/src/marketLeads.ts
var LEAD_MIN_SCORE = { withSaleDates: 4, withoutSaleDates: 3 };
var NO_OWNER_NAME = "Owner name not published";
var PUBLIC_OFFICE = /\b(PUBLIC WORKS|CIVIC CENTER|CITY HALL|TOWNSHIP HALL|MUNICIPAL)\b/;
var SEVERAL_HOMES = { min: 2, max: 9 };
var RESIDENTIAL = /RESIDENTIAL|CONDOMINIUM|MULTIFAMILY/i;
function mailsToHouse(mailing, address) {
  const m = clean(mailing.split(",")[0]).split(" ");
  const a = clean(address).split(" ");
  if (!m[0] || !a[0]) return true;
  if (!/^\d/.test(m[0])) return false;
  return m[0] === a[0] && (m[1] ?? "") === (a[1] ?? "");
}
function marketParcelSignals(p, today = /* @__PURE__ */ new Date()) {
  const out = [];
  const st = clean(p.ownerState);
  const home = clean(p.marketState);
  if (st && home && st !== home) out.push("out_of_state");
  else if (p.mailing && p.address && !mailsToHouse(p.mailing, p.address)) out.push("absentee");
  if (p.lastSaleDate) {
    const cutoff = new Date(today);
    cutoff.setFullYear(cutoff.getFullYear() - 15);
    if (new Date(p.lastSaleDate) < cutoff) out.push("long_held");
  }
  return out;
}
var unnamedAbsentee = (p) => p.owner === NO_OWNER_NAME && p.improved !== false && !!p.address && !!p.mailing && !mailsToHouse(p.mailing, p.address) && !PUBLIC_OFFICE.test(clean(p.mailing));
function marketLeads(parcels, today = /* @__PURE__ */ new Date()) {
  const seen = /* @__PURE__ */ new Set();
  const out = [];
  const homesAt = /* @__PURE__ */ new Map();
  for (const p of parcels) {
    if (!p.parcelId || !unnamedAbsentee(p) || p.propertyClass && !RESIDENTIAL.test(p.propertyClass)) continue;
    const k = clean(p.mailing);
    homesAt.set(k, (homesAt.get(k) ?? /* @__PURE__ */ new Set()).add(p.parcelId));
  }
  for (const p of parcels) {
    if (!p.parcelId || seen.has(p.parcelId)) continue;
    seen.add(p.parcelId);
    if (!p.owner || NOT_PRIVATE.test(clean(p.owner))) continue;
    if (p.propertyClass && !RESIDENTIAL.test(p.propertyClass)) continue;
    if (!p.address) continue;
    const signals = marketParcelSignals(p, today);
    const homes = unnamedAbsentee(p) ? homesAt.get(clean(p.mailing))?.size ?? 0 : 0;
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
var MARKET_LEAD_COLUMNS = "parcelId:parcel_id,zip,owner,propertyClass:use_kind,address:data->>address,mailing:data->>mailing,ownerState:data->>ownerState,marketState:data->>marketState,lastSaleDate:data->>lastSaleDate,lat:data->lat,lng:data->lng,improved:data->improved";

// supabase/functions/_shared/marketLeads.ts
var isDetroitZip = (zip) => coverageFor(zip).market?.id === "detroit";
async function parcelsInZip(zip, max = 6e4) {
  const out = [];
  for (let off = 0; off < max; off += 5e3) {
    const page = await select(`market_parcels?zip=eq.${encodeURIComponent(zip)}&select=${MARKET_LEAD_COLUMNS}&order=parcel_id&limit=5000&offset=${off}`);
    out.push(...page);
    if (page.length < 5e3) break;
  }
  return out;
}
async function scoutZip(zip, county, today = /* @__PURE__ */ new Date()) {
  if (!/^\d{5}$/.test(zip)) return [];
  if (isDetroitZip(zip)) return scoutDetroit([zip], today, county);
  return marketLeads(await parcelsInZip(zip), today);
}

// supabase/functions/scout/handler.ts
var CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS"
};
var json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });
var env3 = (k) => (typeof Deno !== "undefined" ? Deno.env.get(k) : void 0) ?? "";
async function handle(req) {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  const auth = req.headers.get("Authorization") ?? "";
  const url = env3("SUPABASE_URL"), anon = env3("SUPABASE_ANON_KEY");
  const h = { Authorization: auth, apikey: anon };
  try {
    const who = await deskIdFrom(req);
    if (!who) return json({ error: "Sign in again to run Scout." }, 401);
    const viewOnly = viewerRefusal(who);
    if (viewOnly) return viewOnly;
    const userId = who.deskId;
    if (!await hasAccess(userId)) return json({ error: NO_ACCESS }, 402);
    const p = await fetch(`${url}/rest/v1/profiles?id=eq.${userId}&select=markets`, { headers: h, signal: AbortSignal.timeout(5e3) });
    const zips2 = p.ok ? (await p.json())[0]?.markets ?? [] : [];
    if (!zips2.length) return json({ error: "Add your ZIP codes in Settings first." }, 400);
    const county = countyFetch(2e4);
    const picked = zips2.slice(0, 10);
    const detroit = picked.filter(isDetroitZip);
    const found = detroit.length ? await scoutDetroit(detroit, /* @__PURE__ */ new Date(), county) : [];
    for (const z of picked.filter((z2) => !isDetroitZip(z2))) found.push(...await scoutZip(z, county));
    const seen = /* @__PURE__ */ new Set();
    const leads = found.filter((l) => !seen.has(l.parcel_id) && !!seen.add(l.parcel_id));
    for (let i = 0; i < leads.length; i += 500) {
      const r = await fetch(`${url}/rest/v1/leads?on_conflict=user_id,parcel_id`, {
        method: "POST",
        headers: { ...h, "Content-Type": "application/json", Prefer: "resolution=merge-duplicates,return=minimal" },
        body: JSON.stringify(leads.slice(i, i + 500).map((l) => ({ ...l, user_id: userId }))),
        signal: AbortSignal.timeout(15e3)
      });
      if (!r.ok) {
        console.error("scout save failed", r.status, await r.text());
        return json({ error: "Scout found leads but couldn't save them. Try again." }, 500);
      }
    }
    return json({ found: leads.length, zips: zips2, countyAsOf: county.staleSince() });
  } catch (e) {
    console.error("scout failed", e instanceof Error ? e.message : String(e));
    return json({ error: "Detroit's county records aren't answering right now. Your saved leads are still here. Try Scout again in a few minutes.", countyDown: true }, 502);
  }
}

// supabase/functions/scout/entry.ts
globalThis.Deno.serve(handle);
