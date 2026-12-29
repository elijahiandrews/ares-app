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
  const zips2 = [];
  let covered = 0;
  for (const [z, n] of ranked) {
    zips2.push(z);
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
    zips: zips2,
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
var monthYear = (iso2) => iso2 ? (/* @__PURE__ */ new Date(`${iso2}T12:00:00Z`)).toLocaleDateString("en-US", { month: "short", year: "numeric", timeZone: "UTC" }) : "";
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
  let score2 = 0;
  const shared = target.zips.length ? box.zips.filter((z) => target.zips.includes(z)) : box.zips;
  if (target.zips.length === 0) score2 += 20;
  else if (shared.length) {
    score2 += 40;
    why.push(`buys in ${shared.slice(0, 3).join(", ")}`);
  }
  const lo = target.priceMin ?? 0, hi = target.priceMax ?? Number.POSITIVE_INFINITY;
  if (box.priceHigh >= lo && box.priceLow <= hi) {
    score2 += 30;
    why.push(`pays ${short(box.priceLow)}-${short(box.priceHigh)}`);
  }
  const days = box.lastBuy ? daysBetween(box.lastBuy, today.toISOString().slice(0, 10)) : 9999;
  if (days <= 90) {
    score2 += 20;
    why.push("bought in the last 3 months");
  } else if (days <= 180) {
    score2 += 10;
    why.push("bought in the last 6 months");
  }
  score2 += Math.min(10, Math.round(box.perQuarter * 2.5));
  return { score: Math.min(100, score2), why };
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
  const iso2 = (yy, m) => `${yy + Math.floor(m / 12)}-${String(m % 12 + 1).padStart(2, "0")}-01`;
  while (iso2(y, q * 3) <= today.toISOString().slice(0, 10)) {
    out.push({ from: out.length ? iso2(y, q * 3) : sinceIso, to: iso2(y, q * 3 + 3), tag: `${y}Q${q + 1}` });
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
function buyerMarketFor(zips2) {
  for (const m of BUYER_MARKETS) if (zips2.some((z) => m.zip.test(z))) return m.key;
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
  async function read2(k) {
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
    const saved = await read2(k);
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

// packages/engine/src/lastSales.ts
var SALE_VALUE_PLACES = {
  // 65,746 homes sold in 2026, each valued from what was recorded before it: typical miss 9.1%, low figure 15%+ over the
  // real price on 5.9% (Detroit's live bar: 18.1% and 18.7%); all 26 counties with 200+ graded homes pass. It gives a
  // number for 44% of homes and says why for the rest.
  IL: { source: "Illinois Department of Revenue sale declarations (MyDec)", grade: { homes: 65746, medianError: 0.091, lowOver15: 0.059 } }
};
var saleValueState = (state) => state && state in SALE_VALUE_PLACES ? state : null;

// packages/engine/src/nearBuyers.ts
var companyName = (s) => s.replace(/\s+/g, " ").replace(/(?<=\S)\s*,?\s+an? [a-z ]{0,30}?(limited liability|liability|corporation|company|llc|l\.l\.c)\b.*$/i, "").replace(/\s*,?\s*(as trustee|not individually|a\/k\/a|f\/k\/a|d\/b\/a)\b.*$/i, "").trim();
var DAY2 = 864e5;
function score(b, zip, price, today) {
  const near = b.purchases.filter((p) => p.zip === zip).length, around = b.purchases.filter((p) => p.zip.slice(0, 3) === zip.slice(0, 3)).length;
  const logs = b.purchases.filter((p) => (p.parcels ?? 1) === 1).map((p) => Math.log(p.price)).sort((x, y) => x - y);
  let fit = 1;
  if (price && logs.length) {
    const mid = logs[Math.floor(logs.length / 2)], mean = logs.reduce((s, x) => s + x, 0) / logs.length;
    const spread = logs.length > 2 ? Math.max(0.25, Math.sqrt(logs.reduce((s, x) => s + (x - mean) ** 2, 0) / logs.length)) : 0.45;
    fit = Math.exp(-0.5 * ((Math.log(price) - mid) / spread) ** 2) / spread + 0.02;
  }
  return (near + 0.15 * around + 0.03 * b.buysTotal) * fit * Math.exp(-Math.max(0, today.getTime() - Date.parse(b.box.lastBuy)) / DAY2 / 180);
}
function nearBuyers(house, sales, today = /* @__PURE__ */ new Date(), most = 10) {
  const named = sales.map((s) => ({ ...s, buyer: companyName(s.buyer), seller: companyName(s.seller) })).filter((s) => isBusiness(s.buyer) && !/\btrust\b/i.test(s.buyer));
  return buildBuyerProfiles(named, today).filter((b) => b.active && b.kind !== "person" && b.kind !== "trust").map((b) => ({ b, s: score(b, house.zip, house.price, today) })).sort((x, y) => y.s - x.s || x.b.key.localeCompare(y.b.key)).slice(0, most).map(({ b }) => ({
    name: b.name,
    key: b.key,
    card: b.card,
    inZip: b.purchases.filter((p) => p.zip === house.zip).length,
    buys12m: b.buys12m,
    lastBuy: b.box.lastBuy,
    low: b.box.priceLow,
    high: b.box.priceHigh,
    priceFits: house.price ? house.price >= b.box.priceLow && house.price <= b.box.priceHigh : null,
    purchases: b.purchases.slice(0, 5).map((p) => ({ address: p.address, zip: p.zip, day: p.saleDate, price: p.price }))
  }));
}
var ENOUGH_BUYERS = 8;

// packages/engine/src/sources/illinois.ts
var ILLINOIS_SOURCES = {
  mydec: "https://data.illinois.gov/resource/it54-y4c6.json",
  lakeParcels: "https://services3.arcgis.com/HESxeTbDliKKvec2/arcgis/rest/services/OpenData_ParcelPolygons/FeatureServer/1/query",
  winnebagoParcels: "https://rockgis.rockfordil.gov/arcgissvr/rest/services/Parcel_Ownership/FeatureServer/0/query"
};
var clean = (v) => String(v ?? "").replace(/\s+/g, " ").trim();
var num = (v) => {
  const n = Number(String(v ?? "").replace(/[$,]/g, ""));
  return Number.isFinite(n) && n > 0 ? n : null;
};
var zip5 = (v) => {
  const d = clean(v).replace(/\D/g, "");
  return d.length >= 5 ? d.slice(0, 5) : "";
};
var iso = (v) => {
  const s = clean(v);
  if (!s) return null;
  const t = Date.parse(s);
  return Number.isFinite(t) ? new Date(t).toISOString().slice(0, 10) : null;
};
var flag = (v) => v === true || /^(true|t|y|yes|1|x)$/i.test(clean(v));
function pick(a, names) {
  const lower = new Map(Object.keys(a).map((k) => [k.toLowerCase(), k]));
  for (const n of names) {
    const k = lower.get(n.toLowerCase());
    if (k != null && clean(a[k]) !== "") return a[k];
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
    if (clean(r.status) && !/deed recorded/i.test(clean(r.status))) continue;
    const doc = clean(r.document_number) || clean(r.declaration_id);
    if (!doc) continue;
    const prev = byDoc.get(doc);
    if (!prev || Number(clean(r.declaration_id)) > Number(clean(prev.declaration_id))) byDoc.set(doc, r);
  }
  const out = [];
  for (const r of byDoc.values()) {
    const use = clean(lineKey(r, "line_8_current_use")).toUpperCase().slice(0, 1);
    if (!use) continue;
    const date = iso(r.date_recorded) ?? iso(lineKey(r, "line_4_instrument_date"));
    const price = num(lineKey(r, "line_13_net_consideration")) ?? num(lineKey(r, "line_11_full_consideration"));
    if (!date || !price) continue;
    const parcels = num(lineKey(r, "line_2_total_parcels")) ?? 1;
    const conditions = mydecConditions(r);
    const res = lineKey(r, "line_6_principal_residence");
    out.push({
      address: clean(pick(r, ["line_1_street", "line_1_street_address", "address"])),
      zip: zip5(pick(r, ["line_1_zip_code", "line_1_zip", "zip"])),
      saleDate: date,
      price,
      sqft: null,
      buyer: clean(pick(r, ["step_4_buyer_name", "buyer_name", "buyer_organization", "grantee_name"])),
      seller: clean(pick(r, ["step_4_seller_name", "seller_name", "seller_organization", "grantor_name"])),
      armsLength: conditions.length === 0 && parcels <= 1 && price >= 1e4,
      condition: flag(lineKey(r, "line_9_major_remodeling")) || flag(lineKey(r, "line_9_new_construction")) ? "renovated" : "unknown",
      parcelId: clean(pick(r, ["line_1_primary_pin", "primary_pin", "pin"])).replace(/\D/g, "") || void 0,
      county: clean(pick(r, ["line_1_county", "county"])),
      documentNumber: clean(r.document_number),
      parcels,
      use,
      buyerHome: res == null || clean(res) === "" ? null : flag(res),
      remodeled: flag(lineKey(r, "line_9_major_remodeling")) || flag(lineKey(r, "line_9_new_construction")),
      conditions,
      distress: conditions.some((c) => DISTRESS_LINES.includes(c))
    });
  }
  return out;
}
var mydecHomeSales = (rows) => mydecToSales(rows).filter((s) => MYDEC_HOME_USES.has(s.use));

// supabase/functions/_shared/illinoisSales.ts
var HOMES = "status = 'Deed Recorded' AND line_8_current_use in ('B','C','D')";
var COLUMNS = [
  "status",
  "declaration_id",
  "document_number",
  "date_recorded",
  "line_1_county",
  "line_1_street",
  "line_1_zip_code",
  "line_1_primary_pin",
  "line_2_total_parcels",
  "line_6_principal_residence",
  "line_8_current_use",
  "line_9_major_remodeling",
  "line_9_new_construction",
  "line_10b_sale_between_related",
  "line_10c_transfer_of_100",
  "line_10d_court_ordered_sale",
  "line_10e_sale_in_lieu_of",
  "line_10f_condemnation",
  "line_10g_short_sale",
  "line_10h_bank_reo",
  "line_10i_auction_sale",
  "line_10j_seller_buyer_is",
  "line_10k_seller_buyer_is",
  "line_10l_buyer_is_a_real",
  "line_10m_buyer_is_a_pension",
  "line_10n_buyer_is_an_adjacent",
  "line_10o_buyer_is_exercising",
  "line_10p_trade_of_property",
  "line_10q_sale_leaseback",
  "line_10r_other",
  "line_13_net_consideration",
  "step_4_buyer_name",
  "step_4_seller_name"
];
var inZip = (start) => `line_1_zip_code >= '${start}' AND line_1_zip_code < '${Number(start) + 1}'`;
async function read(where, columns, limit, ms, f) {
  const p = new URLSearchParams({ $select: columns.join(","), $where: `${HOMES} AND ${where}`, $order: "date_recorded DESC", $limit: String(limit) });
  const ask = (wait) => f(`${ILLINOIS_SOURCES.mydec}?${p}`, { signal: AbortSignal.timeout(wait) });
  const r = await ask(ms / 2).catch(() => ask(ms / 2));
  if (!r.ok) throw new Error(`MyDec ${r.status}`);
  const by = /* @__PURE__ */ new Map();
  for (const row2 of await r.json()) {
    const k = String(row2.line_1_county ?? "");
    (by.get(k) ?? by.set(k, []).get(k)).push(row2);
  }
  return [...by.values()].flatMap((rows) => mydecHomeSales(rows));
}
var COMPANY = ["%LLC%", "%L.L.C%", "%LIMITED%", "% INC%", "% CORP%", "% LP%"].map((w) => `upper(step_4_buyer_name) like '${w}'`).join(" OR ");
async function buyersNear(zip, price, f = fetch, today = /* @__PURE__ */ new Date()) {
  const since = new Date(today.getTime() - 730 * 864e5).toISOString().slice(0, 10);
  const ask = (start, ms) => read(`${inZip(start)} AND date_recorded >= '${since}T00:00:00' AND (${COMPANY})`, COLUMNS, 12e3, ms, f);
  const own = nearBuyers({ zip, price }, await ask(zip, 12e3), today);
  if (own.length >= ENOUGH_BUYERS || zip.startsWith("606")) return { buyers: own, area: "zip" };
  const wide = await ask(zip.slice(0, 3), 15e3).then((s) => nearBuyers({ zip, price }, s, today)).catch(() => null);
  return wide && wide.length > own.length ? { buyers: wide, area: "around" } : { buyers: own, area: "zip" };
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
  const zips2 = [...new Set(profiles.flatMap((p) => p.markets ?? []).filter((z) => SCANNED.test(z)))].sort();
  const since = /* @__PURE__ */ new Date();
  since.setFullYear(since.getFullYear() - 2);
  const sinceIso = since.toISOString().slice(0, 10);
  const results = await Promise.allSettled(zips2.map((zip) => withDeadline(zipSales(zip, sinceIso, countyFetch(45e3)), 125e3)));
  const sales = [];
  const failed = [];
  results.forEach((r, i) => {
    if (r.status === "fulfilled") sales.push(...r.value);
    else {
      failed.push(zips2[i]);
      console.error("buyer scan zip failed", zips2[i], r.reason instanceof Error ? r.reason.message : String(r.reason));
    }
  });
  if (failed.length && !final) return { zips: zips2.length, sales: sales.length, saved: false, failedZips: failed };
  return { zips: zips2.length, ...await save("detroit", sales, failed.length === 0), failedZips: failed };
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
  const zips2 = myZips.filter((z) => m.zip.test(z));
  const tier = body.tier && ["entry", "mid", "upper", "luxury"].includes(body.tier) ? `&tier=eq.${body.tier}` : "";
  const inZips = zips2.length ? `&zips=ov.{${zips2.join(",")}}` : "";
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
  const target = { zips: zips2, priceMin: me.price_min, priceMax: me.price_max };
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
    note: zips2.length ? void 0 : `Buyer lists cover Detroit and Chicago (Cook County) for now, from free county sales records${myZips.length ? `, and ${myZips.join(", ")} ${myZips.length === 1 ? "is" : "are"} outside them` : ""}. Showing every active buyer in ${m.label}, ranked by your price range.`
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
    if (b.action === "near") {
      const who = await deskIdFrom(req);
      if (!who) return json({ error: "Sign in again to see buyers." }, 401);
      if (!await seesBuyers(who.deskId)) return json({ buyers: [], note: NO_BUYERS, needsPlan: true });
      const zip = String(b.zip ?? ""), place = /^\d{5}$/.test(zip) ? saleValueState(stateForZip(zip)) : null;
      if (!place) return json({ buyers: [], note: "Buyers near a house are open in Illinois for now." });
      if (!await rpc("rate_allow", { p_key: `near:${who.userId}`, p_limit: 120, p_seconds: 3600 }).catch(() => true)) return json({ error: "That's a lot of buyer searches in an hour. Try again a little later." }, 429);
      const price = Number(b.price) > 0 ? Number(b.price) : null;
      const near = await buyersNear(zip, price);
      return json({ ...near, source: SALE_VALUE_PLACES[place].source, ...near.buyers.length ? {} : { note: "No company has bought two or more homes around here in the last 12 months." } });
    }
    return json({ error: "Unknown action." }, 400);
  } catch (e) {
    console.error("buyers failed", e instanceof Error ? e.message : String(e));
    return json({ error: "Buyers didn't load. Try again in a moment." }, 500);
  }
}

// supabase/functions/buyers/entry.ts
globalThis.Deno.serve(handle);
