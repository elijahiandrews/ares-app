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
  const chunks = [];
  for (let i = 0; i < pins.length; i += 200) chunks.push(pins.slice(i, i + 200));
  for (let i = 0; i < chunks.length; i += 4) {
    await Promise.all(chunks.slice(i, i + 4).map(async (chunk) => {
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
async function handle(req) {
  if (req.method !== "POST") return json({ error: "POST only" }, 405);
  if (!await fromCron(req)) return json({ error: "Not allowed" }, 403);
  const body = await req.json().catch(() => ({}));
  try {
    if (body.action === "cook_refresh") return json(await cookRefresh());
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
