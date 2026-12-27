// packages/engine/src/valuation.ts
var BUSINESS = /\b(LLC|L L C|INC|CORP|CO|COMPANY|LTD|LP|TRUST|HOLDINGS|PROPERTIES|GROUP|INVESTMENTS?|CAPITAL|REALTY|VENTURES|ESTATES?)\b/i;
var isBusiness = (name) => BUSINESS.test(name);

// packages/engine/src/buyers.ts
var normalizeBuyer = (name) => name.toUpperCase().replace(/[.,]/g, "").replace(/\bL L C\b/g, "LLC").replace(/\s+/g, " ").trim();

// packages/engine/src/buyerEngine.ts
var NOT_INVESTORS = /\b(CITY OF|COUNTY|STATE OF|LAND BANK|HUD|SECRETARY OF HOUSING|FANNIE|FREDDIE|FEDERAL NATIONAL|BANK|MORTGAGE|CREDIT UNION|CHURCH|MINISTR|DTE|AUTHORITY|TREASURER|HABITAT FOR HUMANITY|CARTUS|NOMINEE|RELOCATION|SIRVA|LAND TRUST)\b/i;
var DAY = 864e5;
var daysBetween = (a, b) => (new Date(b).getTime() - new Date(a).getTime()) / DAY;
function buyerKind(name) {
  const n = name.toUpperCase();
  if (/\bTRUST\b/.test(n)) return "trust";
  if (/\b(LLC|L L C)\b/.test(n)) return "llc";
  if (isBusiness(n) || /\b(CORPORATION|INCORPORATED|PARTNERSHIP|LLP)\b/.test(n)) return "corp";
  return "person";
}
function isActiveBuyer(kind, buys12m) {
  return kind === "person" ? buys12m >= 3 : buys12m >= 2;
}
function tierFor(price) {
  if (price >= 1e6) return "luxury";
  if (price >= 5e5) return "upper";
  if (price >= 1e5) return "mid";
  return "entry";
}
var quantile = (sorted, q) => {
  if (!sorted.length) return 0;
  const i = (sorted.length - 1) * q;
  const lo = Math.floor(i), hi = Math.ceil(i);
  return Math.round(sorted[lo] + (sorted[hi] - sorted[lo]) * (i - lo));
};
function inferBuyBox(purchases, today = /* @__PURE__ */ new Date()) {
  const todayIso = today.toISOString().slice(0, 10);
  const priced = purchases.filter((p) => (p.parcels ?? 1) === 1);
  const prices = (priced.length ? priced : purchases).map((p) => p.price).sort((a, b) => a - b);
  const byZip = /* @__PURE__ */ new Map();
  const zipped = purchases.filter((p) => p.zip);
  for (const p of zipped) byZip.set(p.zip, (byZip.get(p.zip) ?? 0) + 1);
  const ranked = [...byZip].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  const zips = [];
  let covered = 0;
  for (const [z, n] of ranked) {
    zips.push(z);
    covered += n;
    if (covered >= zipped.length * 0.8) break;
  }
  const known = purchases.filter((p) => p.condition !== "unknown");
  const asIsShare = known.length ? known.filter((p) => p.condition === "as-is").length / known.length : 0;
  const condition = known.length === 0 ? "mixed" : asIsShare >= 0.7 ? "as-is" : asIsShare <= 0.3 ? "renovated" : "mixed";
  const flipped = purchases.some((p) => p.resoldAt && daysBetween(p.saleDate, p.resoldAt) <= 366);
  const aged = purchases.filter((p) => daysBetween(p.saleDate, todayIso) > 366);
  const strategy = flipped ? "flip" : aged.length > 0 && aged.every((p) => !p.resoldAt) ? "hold" : "unknown";
  const buys12m = purchases.filter((p) => daysBetween(p.saleDate, todayIso) <= 366).length;
  const lastBuy = purchases.map((p) => p.saleDate).sort().at(-1) ?? "";
  const medianPrice = quantile(prices, 0.5);
  return {
    zips,
    priceLow: quantile(prices, 0.1),
    priceHigh: quantile(prices, 0.9),
    medianPrice,
    tier: tierFor(medianPrice),
    asIsShare: Math.round(asIsShare * 100) / 100,
    conditionKnown: known.length > 0,
    condition,
    strategy,
    perQuarter: Math.round(buys12m / 4 * 10) / 10,
    lastBuy,
    buys12m
  };
}
var short = (n) => n >= 1e6 ? `$${(n / 1e6).toFixed(n % 1e6 === 0 ? 0 : 1)}M` : n >= 1e3 ? `$${Math.round(n / 1e3)}k` : `$${n}`;
var monthYear = (iso) => iso ? (/* @__PURE__ */ new Date(`${iso}T12:00:00Z`)).toLocaleDateString("en-US", { month: "short", year: "numeric", timeZone: "UTC" }) : "";
function buyBoxCard(box) {
  const perYear = Math.round(box.perQuarter * 4);
  const pace = perYear >= 1 ? `Buys about ${perYear} a year` : "Bought";
  const where = !box.zips.length ? "" : box.zips.length <= 3 ? ` in ${box.zips.join(", ")}` : ` in ${box.zips.slice(0, 3).join(", ")} and ${box.zips.length - 3} more ZIPs`;
  const range = box.priceLow === box.priceHigh ? short(box.priceLow) : `${short(box.priceLow)}-${short(box.priceHigh)}`;
  const cond = box.conditionKnown === false ? "" : box.condition === "mixed" ? ", as-is and fixed up" : box.condition === "as-is" ? ", as-is" : ", fixed up";
  const strat = box.strategy === "flip" ? ", flips" : box.strategy === "hold" ? ", holds" : "";
  return `${pace}${where}, ${range}${cond}${strat}. Last buy ${monthYear(box.lastBuy)}.`;
}
function buildBuyerProfiles(sales, today = /* @__PURE__ */ new Date()) {
  const usable = sales.filter((s) => s.armsLength && s.price > 1e3 && s.buyer && !NOT_INVESTORS.test(s.buyer));
  const byAddress = /* @__PURE__ */ new Map();
  for (const s of sales) {
    const k = `${s.address.toUpperCase()}|${s.zip}`;
    byAddress.set(k, [...byAddress.get(k) ?? [], s]);
  }
  const resaleOf = (s) => {
    const key = normalizeBuyer(s.buyer);
    return (byAddress.get(`${s.address.toUpperCase()}|${s.zip}`) ?? []).filter((o) => o.saleDate > s.saleDate && normalizeBuyer(o.seller) === key && o.price > 1e3).sort((a, b) => a.saleDate.localeCompare(b.saleDate))[0];
  };
  const bundleSize = /* @__PURE__ */ new Map();
  const bundleKey = (s) => `${normalizeBuyer(s.buyer)}|${s.saleDate}|${s.price}`;
  for (const s of usable) bundleSize.set(bundleKey(s), (bundleSize.get(bundleKey(s)) ?? 0) + 1);
  const seenBundle = /* @__PURE__ */ new Set();
  const groups = /* @__PURE__ */ new Map();
  for (const s of usable) {
    const key = normalizeBuyer(s.buyer);
    const bk = bundleKey(s);
    const parcels = bundleSize.get(bk) ?? 1;
    if (parcels > 1) {
      if (seenBundle.has(bk)) continue;
      seenBundle.add(bk);
    }
    const resale = parcels > 1 ? void 0 : resaleOf(s);
    const g = groups.get(key) ?? { name: s.buyer.trim(), buys: [] };
    g.buys.push({
      address: s.address,
      zip: s.zip,
      saleDate: s.saleDate,
      price: s.price,
      sqft: s.sqft,
      condition: s.condition,
      resoldAt: resale?.saleDate ?? null,
      resoldPrice: resale?.price ?? null,
      parcels
    });
    groups.set(key, g);
  }
  const out = [];
  for (const [key, g] of groups) {
    const kind = buyerKind(g.name);
    const box = inferBuyBox(g.buys, today);
    out.push({
      name: g.name,
      key,
      kind,
      purchases: g.buys.sort((a, b) => b.saleDate.localeCompare(a.saleDate)),
      buysTotal: g.buys.length,
      buys12m: box.buys12m,
      active: isActiveBuyer(kind, box.buys12m),
      box,
      card: buyBoxCard(box)
    });
  }
  return out.sort((a, b) => b.buys12m - a.buys12m || a.key.localeCompare(b.key));
}
function buyerFit(box, target, today = /* @__PURE__ */ new Date()) {
  const why = [];
  let score = 0;
  const shared = target.zips.length ? box.zips.filter((z) => target.zips.includes(z)) : box.zips;
  if (target.zips.length === 0) score += 20;
  else if (shared.length) {
    score += 40;
    why.push(`buys in ${shared.slice(0, 3).join(", ")}`);
  }
  const lo = target.priceMin ?? 0, hi = target.priceMax ?? Number.POSITIVE_INFINITY;
  if (box.priceHigh >= lo && box.priceLow <= hi) {
    score += 30;
    why.push(`pays ${short(box.priceLow)}-${short(box.priceHigh)}`);
  }
  const days = box.lastBuy ? daysBetween(box.lastBuy, today.toISOString().slice(0, 10)) : 9999;
  if (days <= 90) {
    score += 20;
    why.push("bought in the last 3 months");
  } else if (days <= 180) {
    score += 10;
    why.push("bought in the last 6 months");
  }
  score += Math.min(10, Math.round(box.perQuarter * 2.5));
  return { score: Math.min(100, score), why };
}
function traceLinks(name, state = "MI") {
  const links = [{ label: "Web search", url: `https://www.google.com/search?q=${encodeURIComponent(`"${name.trim()}" real estate`)}` }];
  if (state === "MI") links.unshift({ label: "Michigan business registry", url: "https://www.michigan.gov/corpentitysearch" });
  if (state === "IL") links.unshift({ label: "Illinois business registry", url: "https://apps.ilsos.gov/businessentitysearch/" });
  return links;
}
function quarters(sinceIso, today = /* @__PURE__ */ new Date()) {
  const out = [];
  const s = /* @__PURE__ */ new Date(`${sinceIso}T00:00:00Z`);
  let y = s.getUTCFullYear(), q = Math.floor(s.getUTCMonth() / 3);
  const iso = (yy, m) => `${yy + Math.floor(m / 12)}-${String(m % 12 + 1).padStart(2, "0")}-01`;
  while (iso(y, q * 3) <= today.toISOString().slice(0, 10)) {
    out.push({ from: out.length ? iso(y, q * 3) : sinceIso, to: iso(y, q * 3 + 3), tag: `${y}Q${q + 1}` });
    if (++q === 4) {
      q = 0;
      y++;
    }
  }
  return out;
}
var BUYER_MARKETS = [
  { key: "detroit", label: "Detroit", state: "MI", zip: /^482\d{2}$/, source: "City of Detroit sales records, last 24 months", minPrice: 0 },
  { key: "cook", label: "Chicago (Cook County)", state: "IL", zip: /^60[0-8]\d{2}$/, source: "Cook County Assessor sales of $1M+, last 24 months", minPrice: 1e6 }
];
function buyerMarketFor(zips) {
  for (const m of BUYER_MARKETS) if (zips.some((z) => m.zip.test(z))) return m.key;
  return null;
}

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
var BUSINESS2 = /\b(LLC|L L C|INC|CORP|CO|COMPANY|LTD|LP|TRUST|HOLDINGS|PROPERTIES|GROUP|INVESTMENTS?|CAPITAL|REALTY|VENTURES)\b/i;
var isBusiness2 = (name) => BUSINESS2.test(name);
function classify(buyer, seller) {
  if (isBusiness2(buyer)) return "as-is";
  if (isBusiness2(seller)) return "renovated";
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

// packages/engine/src/sources/cook.ts
var HOST = "https://datacatalog.cookcountyil.gov/resource";
var COOK = {
  values: `${HOST}/uzyt-m557.json`,
  addresses: `${HOST}/3723-97qp.json`,
  universe: `${HOST}/nj4t-kc8j.json`,
  sales: `${HOST}/wvhk-k5uv.json`
};
var COOK_HOME_CLASSES = /^(RESIDENTIAL|CONDOMINIUM|MULTIFAMILY)/i;
function cookBuyerSales(deals) {
  const out = [];
  for (const d of deals) {
    if (!COOK_HOME_CLASSES.test(d.propertyClass)) continue;
    const places = d.addresses.length ? d.addresses : d.parcels;
    const base2 = {
      zip: d.zip ?? "",
      saleDate: d.date,
      price: d.price,
      sqft: null,
      buyer: d.buyer,
      seller: d.seller,
      armsLength: true,
      condition: "unknown",
      lat: d.lat,
      lng: d.lng
    };
    if (d.parcels.length >= 3) for (const p of places) out.push({ ...base2, address: p });
    else out.push({ ...base2, address: places[0] ?? "" });
  }
  return out;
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
async function update(table, filter, patch) {
  const r = await fetch(`${base()}/${table}?${filter}`, { method: "PATCH", headers: headers({ Prefer: "return=minimal" }), body: JSON.stringify(patch), signal: AbortSignal.timeout(8e3) });
  if (!r.ok) throw new Error(`db update ${table}: ${r.status} ${await r.text()}`);
}
async function rpc(fn, args) {
  const r = await fetch(`${base()}/rpc/${fn}`, { method: "POST", headers: headers(), body: JSON.stringify(args), signal: AbortSignal.timeout(8e3) });
  if (!r.ok) throw new Error(`db rpc ${fn}: ${r.status} ${await r.text()}`);
  const text = await r.text();
  return text ? JSON.parse(text) : null;
}
var seesBuyers = (deskId) => rpc("desk_sees_buyers", { p_desk: deskId });
var NO_BUYERS = "The cash buyer list comes with Pro and Ultra. Start a plan in Settings, Plan & billing.";
var eq = (v) => `eq.${encodeURIComponent(v)}`;

// supabase/functions/_shared/auth.ts
function userIdFrom(req) {
  const token2 = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
  const part = token2.split(".")[1];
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
  async function save2(k, body) {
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
      await save2(k, body);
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

// supabase/functions/buyers/handler.ts
var CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS"
};
var json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });
var SCANNED = /^482\d{2}$/;
var FIELDS = "parcel_id,address,sale_date,amt_sale_price,grantor,grantee,term_of_sale,property_class_description,zip_code,latitude,longitude";
var PAGE = 2e3;
async function zipSales(zip, sinceIso, f) {
  const rows = [];
  for (const qt of quarters(sinceIso)) {
    for (let offset = 0; offset < 1e4; ) {
      const p = new URLSearchParams({
        where: `sale_date>=DATE '${qt.from}' AND sale_date<DATE '${qt.to}' AND zip_code='${zip.replace(/\D/g, "")}'`,
        outFields: FIELDS,
        returnGeometry: "false",
        orderByFields: "sale_date",
        resultRecordCount: String(PAGE),
        resultOffset: String(offset),
        f: "json",
        q: qt.tag
      });
      const r = await f(`${DETROIT.sales}?${p}`);
      if (!r.ok) throw new Error(`county ${r.status}`);
      const body = await r.json();
      const page = (body.features ?? []).map((x) => x.attributes);
      rows.push(...page);
      if (page.length === 0 || !body.exceededTransferLimit) break;
      offset += page.length;
    }
  }
  return toSales(rows);
}
function row(p, market, scannedAt) {
  const b = p.box;
  return {
    market,
    key: p.key,
    name: p.name,
    kind: p.kind,
    active: p.active,
    buys_total: p.buysTotal,
    buys_12m: p.buys12m,
    last_buy_at: b.lastBuy || null,
    zips: b.zips,
    price_low: b.priceLow,
    price_high: b.priceHigh,
    median_price: b.medianPrice,
    tier: b.tier,
    strategy: b.strategy,
    condition: b.condition,
    per_quarter: b.perQuarter,
    card: p.card,
    purchases: p.purchases.slice(0, 25),
    scanned_at: scannedAt
  };
}
async function scan(final = false) {
  const profiles = await select("profiles?select=markets");
  const zips = [...new Set(profiles.flatMap((p) => p.markets ?? []).filter((z) => SCANNED.test(z)))].sort();
  const since = /* @__PURE__ */ new Date();
  since.setFullYear(since.getFullYear() - 2);
  const sinceIso = since.toISOString().slice(0, 10);
  const results = await Promise.allSettled(zips.map((zip) => withDeadline(zipSales(zip, sinceIso, countyFetch(45e3)), 125e3)));
  const sales = [];
  const failed = [];
  results.forEach((r, i) => {
    if (r.status === "fulfilled") sales.push(...r.value);
    else {
      failed.push(zips[i]);
      console.error("buyer scan zip failed", zips[i], r.reason instanceof Error ? r.reason.message : String(r.reason));
    }
  });
  if (failed.length && !final) return { zips: zips.length, sales: sales.length, saved: false, failedZips: failed };
  return { zips: zips.length, ...await save("detroit", sales, failed.length === 0), failedZips: failed };
}
async function scanCook() {
  const since = /* @__PURE__ */ new Date();
  since.setFullYear(since.getFullYear() - 2);
  const sinceIso = since.toISOString().slice(0, 10);
  const deals = [];
  for (let offset = 0; ; offset += 1e3) {
    const page = await select(
      `market_deals?market=eq.cook&sale_date=gte.${sinceIso}&select=data,zip&order=deal_key&limit=1000&offset=${offset}`
    );
    deals.push(...page.map((r) => ({ ...r.data, zip: r.zip ?? r.data.zip ?? "" })));
    if (page.length < 1e3) break;
  }
  return { deals: deals.length, ...await save("cook", cookBuyerSales(deals), true) };
}
async function save(market, sales, complete) {
  const scannedAt = (/* @__PURE__ */ new Date()).toISOString();
  const keep = buildBuyerProfiles(sales).filter((p) => p.active || p.buysTotal >= 2);
  for (let i = 0; i < keep.length; i += 200) {
    await insert("market_buyers", keep.slice(i, i + 200).map((p) => row(p, market, scannedAt)), { upsert: "market,key", returning: false });
  }
  if (complete) await update("market_buyers", `market=eq.${market}&active=is.true&scanned_at=lt.${encodeURIComponent(scannedAt)}`, { active: false });
  return { sales: sales.length, saved: true, buyers: keep.length, active: keep.filter((p) => p.active).length };
}
function withDeadline(p, ms) {
  return Promise.race([p, new Promise((_, no) => setTimeout(() => no(new Error(`over ${ms / 1e3}s`)), ms))]);
}
async function list(deskId, body) {
  const me = (await select(
    `profiles?id=${eq(deskId)}&select=markets,price_min,price_max,mode,home_state`
  ))[0];
  if (!me) return { buyers: [], note: "Finish setting up your markets first." };
  const myZips = (body.zips?.length ? body.zips : me.markets ?? []).filter((z) => /^\d{5}$/.test(z));
  const markets = BUYER_MARKETS.map((m2) => ({ key: m2.key, label: m2.label }));
  const picked = BUYER_MARKETS.find((x) => x.key === body.market);
  const mine = BUYER_MARKETS.find((x) => x.key === buyerMarketFor(myZips));
  const byPrice = [...BUYER_MARKETS].reverse().find((x) => (me.price_min ?? 0) >= x.minPrice) ?? BUYER_MARKETS[0];
  const m = picked ?? mine ?? byPrice;
  const zips = myZips.filter((z) => m.zip.test(z));
  const tier = body.tier && ["entry", "mid", "upper", "luxury"].includes(body.tier) ? `&tier=eq.${body.tier}` : "";
  const inZips = zips.length ? `&zips=ov.{${zips.join(",")}}` : "";
  const rows = await select(
    `market_buyers?market=eq.${m.key}&active=is.true${inZips}${tier}&select=key,name,kind,buys_12m,buys_total,last_buy_at,zips,price_low,price_high,median_price,tier,strategy,condition,per_quarter,card,purchases,scanned_at&order=last_buy_at.desc&limit=300`
  );
  const base2 = { market: m.key, markets, mode: me.mode, source: m.source };
  if (!rows.length) {
    return {
      ...base2,
      buyers: [],
      note: body.tier ? "No active buyers here at this price yet. Try All, or check back after tonight's refresh." : `No active buyers found in ${m.label} yet. The list refreshes every night.`
    };
  }
  const target = { zips, priceMin: me.price_min, priceMax: me.price_max };
  const ranked = rows.map((r) => {
    const fit = buyerFit(
      { zips: r.zips, priceLow: r.price_low, priceHigh: r.price_high, medianPrice: r.median_price, tier: r.tier, asIsShare: 0, condition: r.condition, strategy: r.strategy, perQuarter: Number(r.per_quarter), lastBuy: r.last_buy_at ?? "", buys12m: r.buys_12m },
      target
    );
    return {
      key: r.key,
      name: r.name,
      kind: r.kind,
      tier: r.tier,
      card: r.card,
      fit: fit.score,
      why: fit.why,
      buys12m: r.buys_12m,
      purchases: (r.purchases ?? []).slice(0, 5),
      research: traceLinks(r.name, m.state),
      asOf: r.scanned_at
    };
  }).sort((a, b) => b.fit - a.fit || b.buys12m - a.buys12m).slice(0, 50);
  return {
    ...base2,
    buyers: ranked,
    note: zips.length ? void 0 : `Buyer lists cover Detroit and Chicago (Cook County) for now, from free county sales records${myZips.length ? `, and ${myZips.join(", ")} ${myZips.length === 1 ? "is" : "are"} outside them` : ""}. Showing every active buyer in ${m.label}, ranked by your price range.`
  };
}
async function handle(req) {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "Send a POST." }, 405);
  let b = {};
  try {
    b = await req.json();
  } catch {
    return json({ error: "Send JSON." }, 400);
  }
  try {
    if (b.action === "scan") {
      if (!await fromCron(req)) return json({ error: "Not allowed." }, 403);
      return json(b.market === "cook" ? await scanCook() : await scan(b.final === true));
    }
    if (b.action === "list") {
      const who = await deskIdFrom(req);
      if (!who) return json({ error: "Sign in again to see buyers." }, 401);
      if (!await seesBuyers(who.deskId)) return json({ buyers: [], note: NO_BUYERS, needsPlan: true });
      return json(await list(who.deskId, b));
    }
    return json({ error: "Unknown action." }, 400);
  } catch (e) {
    console.error("buyers failed", e instanceof Error ? e.message : String(e));
    return json({ error: "Buyers didn't load. Try again in a moment." }, 500);
  }
}

// supabase/functions/buyers/entry.ts
globalThis.Deno.serve(handle);
