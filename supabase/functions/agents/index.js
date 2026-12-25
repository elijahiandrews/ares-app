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
    const k2 = houseKey(s);
    const l = byHouse.get(k2);
    if (l) l.push(s);
    else byHouse.set(k2, [s]);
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
      for (let k2 = 0; k2 < j; k2++) s -= L[i][k2] * L[j][k2];
      L[i][j] = i === j ? Math.sqrt(Math.max(s, 1e-12)) : s / L[j][j];
    }
  }
  const y = new Array(n).fill(0);
  for (let i = 0; i < n; i++) {
    let s = b[i];
    for (let k2 = 0; k2 < i; k2++) s -= L[i][k2] * y[k2];
    y[i] = s / L[i][i];
  }
  const x = new Array(n).fill(0);
  for (let i = n - 1; i >= 0; i--) {
    let s = y[i];
    for (let k2 = i + 1; k2 < n; k2++) s -= L[k2][i] * x[k2];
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
  for (let k2 = 0; k2 < m; k2++) {
    A[k2][k2] += lam * (k2 === m - 1 ? 1 : 2);
    if (k2 + 1 < m) {
      A[k2][k2 + 1] -= lam;
      A[k2 + 1][k2] -= lam;
    }
  }
  const x = solve(A, rhs);
  return { start: first, levels: [0, ...x], pairs: pairs.length };
}
function indexFactor(ix, fromIso, toIso) {
  if (!ix) return 1;
  const clamp = (k2) => Math.max(0, Math.min(ix.levels.length - 1, k2));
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
    const k2 = houseKey2(s);
    const l = byHouse.get(k2);
    if (l) l.push(s);
    else byHouse.set(k2, [s]);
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
  const near2 = (s, r) => hasXY && s.miles != null ? s.miles <= r : s.zip === subject.zip;
  const tierPool = withMiles.filter((s) => near2(s, o.tierMiles));
  const classified = classifySales(tierPool.length >= 10 ? tierPool : withMiles.filter((s) => s.zip === subject.zip));
  const flips = o.comps === "flips-first" ? provenFlips(sales.filter((s) => !o.before || s.saleDate < o.before), o.flipRatio, o.flipMinGain, o.flipMinGainPerSqft) : /* @__PURE__ */ new Set();
  const flipKeys = new Set([...flips].map((s) => `${houseKey2(s)}|${s.saleDate}|${s.price}`));
  const isFlip = (s) => flipKeys.has(`${houseKey2(s)}|${s.saleDate}|${s.price}`);
  const nearFlips = withMiles.filter((s) => isFlip(s) && near2(s, o.maxMiles)).map((s) => ({ ...s, condition: "renovated" }));
  const permitted = (s) => o.permits && (rehabTier(s) === "medium" || rehabTier(s) === "full");
  const tierRenovated = classified.filter((s) => (s.condition === "renovated" || permitted(s)) && near2(s, o.maxMiles) && !isFlip(s));
  const renovatedAll = nearFlips.length >= 3 ? [...nearFlips, ...tierRenovated.map((s) => ({ ...s, flipPenalty: true }))] : [...nearFlips, ...tierRenovated];
  const asIs = classified.filter((s) => s.condition === "as-is" && near2(s, o.maxMiles));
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

// packages/engine/src/offer.ts
var roundDown = (n, step = 100) => Math.floor(Math.round(n * 100) / 100 / step) * step;
function estimateRehab(subject, perSqft = 40) {
  const ageBump = subject.yearBuilt && subject.yearBuilt < 1950 ? 1.15 : 1;
  return roundDown(subject.sqft * perSqft * ageBump, 500);
}
function rehabMath(subject, perSqft = 40, level) {
  const old = subject.yearBuilt && subject.yearBuilt < 1950;
  return `$${perSqft}/sq ft x ${subject.sqft.toLocaleString("en-US")} sq ft` + (level ? ` (${level} rehab, your local price)` : "") + (old ? ` + 15% for a pre-1950 house` : "") + ` = $${estimateRehab(subject, perSqft).toLocaleString("en-US")}`;
}
function maxOffer(lowArv, rehab, box) {
  const $ = (n) => `$${n.toLocaleString("en-US")}`;
  if (box.mode === "homebuyer") {
    const fair = Math.max(0, roundDown(lowArv - rehab));
    const capped = box.maxBudget != null && box.maxBudget > 0 && box.maxBudget < fair;
    const max2 = capped ? roundDown(box.maxBudget) : fair;
    return {
      maxOffer: max2,
      buyerMaxPrice: lowArv,
      rehab,
      fee: 0,
      math: `fixed-up ${$(lowArv)} - repairs ${$(rehab)} = ${$(fair)}` + (capped ? `, capped at your ${$(max2)} budget` : "")
    };
  }
  const buyerMaxPrice = roundDown(lowArv * box.buyerPercentOfArv);
  const wholesale = box.mode === "wholesaler" || box.mode == null && box.strategy === "wholesale";
  const fee = wholesale ? Math.max(0, box.minFee || 0) : 0;
  const max = Math.max(0, roundDown(buyerMaxPrice - rehab - fee));
  const pct = Math.round(box.buyerPercentOfArv * 100);
  return {
    maxOffer: max,
    buyerMaxPrice,
    rehab,
    fee,
    math: `${pct}% of ${$(lowArv)} = ${$(buyerMaxPrice)} - rehab ${$(rehab)}` + (fee ? ` - your assignment fee ${$(fee)}` : "") + ` = ${$(max)}`
  };
}

// packages/engine/src/buyers.ts
var NOT_INVESTORS = /\b(CITY OF|COUNTY|STATE OF|LAND BANK|HUD|SECRETARY OF HOUSING|FANNIE|FREDDIE|FEDERAL NATIONAL|BANK|MORTGAGE|CREDIT UNION|CHURCH|MINISTR|DTE|AUTHORITY|TREASURER)\b/i;
var normalizeBuyer = (name) => name.toUpperCase().replace(/[.,]/g, "").replace(/\bL L C\b/g, "LLC").replace(/\s+/g, " ").trim();
function milesBetween(a, b) {
  const R = 3958.8;
  const toRad = (d) => d * Math.PI / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}
function milesFrom(subject, s) {
  if (subject.lat == null || subject.lng == null || s.lat == null || s.lng == null) return null;
  return milesBetween({ lat: subject.lat, lng: subject.lng }, { lat: s.lat, lng: s.lng });
}
var near = (subject, s) => {
  const m = milesFrom(subject, s);
  return m === null ? s.zip === subject.zip : m <= 1;
};
function rankBuyers(subject, sales, targetPrice, today = /* @__PURE__ */ new Date(), limit = 3) {
  const sixMonthsAgo = new Date(today);
  sixMonthsAgo.setMonth(sixMonthsAgo.getMonth() - 6);
  const byBuyer = /* @__PURE__ */ new Map();
  for (const s of sales) {
    if (!s.armsLength || s.price <= 1 || NOT_INVESTORS.test(s.buyer)) continue;
    const key = normalizeBuyer(s.buyer);
    byBuyer.set(key, [...byBuyer.get(key) ?? [], s]);
  }
  const ranked = [];
  for (const [name, buys] of byBuyer) {
    const nearby = buys.filter((b) => near(subject, b));
    const investorBuys = buys.filter((b) => isBusiness(b.buyer) || b.condition === "as-is");
    if (investorBuys.length === 0) continue;
    if (!isBusiness(name) && investorBuys.length < 2) continue;
    let score = 0;
    for (const b of investorBuys) {
      score += 1;
      if (near(subject, b)) score += 3;
      if (Math.abs(b.price - targetPrice) <= targetPrice * 0.4) score += 2;
      if (new Date(b.saleDate) >= sixMonthsAgo) score += 2;
    }
    const closest = [...nearby].sort((a, b) => b.saleDate.localeCompare(a.saleDate))[0] ?? null;
    const mi = closest ? milesFrom(subject, closest) : null;
    const where = mi === null ? "" : ` (${mi < 0.1 ? "under 0.1 mi away" : `${mi.toFixed(1)} mi away`})`;
    const plural = (n, w) => `${n} ${w}${n === 1 ? "" : "s"}`;
    const why = closest ? `Bought ${closest.address}${where} for $${closest.price.toLocaleString("en-US")} on ${closest.saleDate} \xB7 ${plural(nearby.length, "buy")} within 1 mile` : `${buys.length} purchase(s) on record in this market`;
    ranked.push({
      name,
      purchasesNearby: nearby.length,
      purchasesTotal: buys.length,
      closestPurchase: closest ? { ...closest, miles: mi } : null,
      purchasesWithinMile: nearby.length,
      score,
      why
    });
  }
  return ranked.sort((a, b) => b.score - a.score).slice(0, limit);
}
function matchNetwork(network, subject, price) {
  return network.filter((b) => !b.doNotContact && (b.phone || b.email)).filter((b) => b.zips.length === 0 || b.zips.includes(subject.zip)).filter((b) => b.maxPrice == null || price <= b.maxPrice).map((b) => ({
    id: b.id,
    name: b.name,
    phone: b.phone,
    email: b.email,
    why: [
      b.zips.length ? `buys in ${subject.zip}` : "buys anywhere in your markets",
      b.maxPrice != null ? `up to $${b.maxPrice.toLocaleString("en-US")}` : null
    ].filter(Boolean).join(", ")
  }));
}

// packages/engine/src/agents.ts
var money = (n) => "$" + Math.round(n).toLocaleString("en-US");
var k = (n) => n >= 1e3 ? `$${Math.round(n / 1e3)}k` : money(n);
function fitsBuyBox(n, box) {
  const max = n.maxOffer;
  if (max <= 0) return { fits: false, why: box.mode === "homebuyer" ? "Repairs eat the whole value" : box.mode === "wholesaler" ? "Repairs and your fee eat the whole margin" : "Repairs eat the whole margin at your MAO %" };
  if (n.comps < 2) return { fits: false, why: "Too few renovated sales to trust the value" };
  if (n.sqft > 4e3) return { fits: false, why: "Bigger than the single-family homes the value is based on" };
  if (box.sqftMin != null && n.sqft < box.sqftMin) return { fits: false, why: `${n.sqft.toLocaleString("en-US")} sq ft is under your ${box.sqftMin.toLocaleString("en-US")} sq ft minimum` };
  if (box.sqftMax != null && n.sqft > box.sqftMax) return { fits: false, why: `${n.sqft.toLocaleString("en-US")} sq ft is over your ${box.sqftMax.toLocaleString("en-US")} sq ft maximum` };
  if (box.yearBuiltMin != null && n.yearBuilt && n.yearBuilt < box.yearBuiltMin) return { fits: false, why: `Built in ${n.yearBuilt}, before ${box.yearBuiltMin}` };
  if (box.priceMin != null && max < box.priceMin) return { fits: false, why: `Max offer ${money(max)} is under your ${money(box.priceMin)} minimum` };
  if (box.priceMax != null && max > box.priceMax) return { fits: false, why: `Max offer ${money(max)} is over your ${money(box.priceMax)} limit` };
  return { fits: true, why: `Max offer ${money(max)} fits your buy box` };
}
var opt = (v) => v == null || !(Number(v) > 0) ? void 0 : Number(v);
var DEFAULT_REPAIR_LEVEL = "heavy";
function boxFromProfile(p, level = DEFAULT_REPAIR_LEVEL) {
  const rates = { light: p.rehab_light ?? 25, medium: p.rehab_medium ?? 40, heavy: p.rehab_heavy ?? 60 };
  const mode = p.mode === "homebuyer" || p.mode === "wholesaler" ? p.mode : "investor";
  const strategy = mode === "wholesaler" ? "wholesale" : p.strategy === "flip" || p.strategy === "rental" ? p.strategy : "flip";
  if (mode === "homebuyer") rates.light = 0;
  return {
    strategy,
    mode,
    buyerPercentOfArv: Number(p.buyer_percent_of_arv) || 0.7,
    minFee: p.min_fee ?? 1e4,
    priceMin: opt(p.price_min),
    priceMax: opt(p.price_max),
    maxBudget: opt(p.max_budget),
    sqftMin: opt(p.sqft_min),
    sqftMax: opt(p.sqft_max),
    yearBuiltMin: opt(p.year_built_min),
    rehabPerSqft: rates[level],
    rehabLevel: level
  };
}
function valuedLine(address, lowArv, highArv, n, rehab, max) {
  return `Valued ${address}: fixed-up ${k(lowArv)}\u2013${k(highArv)} from ${n} renovated county sale${n === 1 ? "" : "s"}, repairs about ${k(rehab)}, max offer ${money(max)}`;
}
function sharedFromAnswer(a) {
  const nearby = a.buyers.filter((b) => (b.purchasesWithinMile ?? b.purchasesNearby) > 0);
  return {
    address: a.subject.address,
    zip: a.subject.zip,
    sqft: a.subject.sqft,
    yearBuilt: a.subject.yearBuilt ?? null,
    lowArv: a.valuation.lowArv,
    highArv: a.valuation.highArv,
    comps: a.valuation.renovatedComps.length,
    buyersNearby: nearby.length,
    topBuyer: nearby[0]?.name ?? null
  };
}
function offerFromShared(v, box) {
  const rehab = estimateRehab({ address: v.address, zip: v.zip, sqft: v.sqft, yearBuilt: v.yearBuilt ?? void 0 }, box.rehabPerSqft ?? 40);
  const o = maxOffer(v.lowArv, rehab, box);
  const verdict = fitsBuyBox({ maxOffer: o.maxOffer, comps: v.comps, sqft: v.sqft, yearBuilt: v.yearBuilt }, box);
  return { rehab, maxOffer: o.maxOffer, fee: o.fee, ...verdict, line: valuedLine(v.address, v.lowArv, v.highArv, v.comps, rehab, o.maxOffer) };
}
var daysSince = (iso, now) => Math.floor((now.getTime() - new Date(iso).getTime()) / 864e5);
function dealTasks(d, now = /* @__PURE__ */ new Date()) {
  const t = [];
  const age = daysSince(d.stageAt, now);
  const a = d.address;
  if (d.stage === "offer_sent" && age >= 3)
    t.push({ key: `seller-followup:${d.id}`, agent: "envoy", body: `Follow up with the seller on ${a}: your offer went out ${age} days ago`, dueInDays: 0 });
  if (d.mode === "wholesaler") return [...t, ...wholesaleTasks(d, age), ...overMax(d)];
  const accepted = d.stage === "under_contract" || d.stage === "marketing" || d.stage === "assigned";
  if ((accepted || d.stage === "at_title") && !d.partyRoles.includes("title") && !d.partyRoles.includes("attorney"))
    t.push({ key: `title:${d.id}`, agent: "closer", body: `Add your title company or attorney for ${a} so they can prepare the purchase agreement`, dueInDays: 0 });
  if (accepted && age >= 30 || d.stage === "at_title" && age >= 21)
    t.push({ key: `closing:${d.id}`, agent: "closer", body: `${a} has been ${d.stage === "at_title" ? "at title" : "under contract"} ${age} days: confirm the closing date`, dueInDays: 0 });
  return [...t, ...overMax(d)];
}
function overMax(d) {
  return d.offerPrice != null && d.maxOffer != null && d.maxOffer > 0 && d.offerPrice > d.maxOffer ? [{ key: `over-max:${d.id}`, agent: "auditor", body: `Your offer on ${d.address} (${money(d.offerPrice)}) is above the max offer (${money(d.maxOffer)})`, dueInDays: 0 }] : [];
}
function wholesaleTasks(d, age) {
  const t = [];
  const a = d.address;
  const signed = d.stage === "under_contract" || d.stage === "marketing" || d.stage === "assigned";
  if (signed && !d.partyRoles.includes("title") && !d.partyRoles.includes("attorney"))
    t.push({ key: `title:${d.id}`, agent: "closer", body: `Add your title company or attorney for ${a} so they can handle the purchase agreement and the assignment`, dueInDays: 0 });
  if (d.stage === "under_contract" && !d.hasCampaign && age >= 1)
    t.push({ key: `market:${d.id}`, agent: "matchmaker", body: `Get ${a} in front of your buyers: open the deal and tap TEXT MY BUYERS (you approve every text)`, dueInDays: 0 });
  if ((d.stage === "under_contract" || d.stage === "marketing") && !d.assignedBuyer && age >= 7)
    t.push({ key: `no-buyer:${d.id}`, agent: "matchmaker", body: `No buyer yet on ${a} after ${age} days: call the investors who bought closest, or check your price`, dueInDays: 0 });
  if (d.stage === "assigned" && age >= 21)
    t.push({ key: `closing:${d.id}`, agent: "closer", body: `${a} was assigned ${age} days ago: confirm the closing date with title`, dueInDays: 0 });
  return t;
}
function networkTasks(contacts) {
  const noPhone = contacts.filter((c) => c.opted_in && !c.do_not_contact && !c.phone).length;
  return noPhone ? [{ key: "optin-nophone", agent: "auditor", body: `${noPhone} contact${noPhone === 1 ? " is" : "s are"} marked "Texts OK" but ${noPhone === 1 ? "has" : "have"} no phone number`, dueInDays: 0 }] : [];
}
function morningBrief(counts, newLeads, fits, dueToday, drafts) {
  const parts = [];
  if (newLeads) parts.push(`Scout found ${newLeads} new lead${newLeads === 1 ? "" : "s"}`);
  if (counts.pricer) parts.push(`Analyst valued ${counts.pricer}${fits ? ` (${fits} fit your buy box)` : ""}`);
  if (counts.matchmaker) parts.push(`Matchmaker made ${counts.matchmaker} buyer match${counts.matchmaker === 1 ? "" : "es"}`);
  if (drafts) parts.push(`${drafts} draft${drafts === 1 ? "" : "s"} waiting for your OK`);
  if (dueToday) parts.push(`${dueToday} task${dueToday === 1 ? "" : "s"} due today`);
  return parts.length ? `Morning brief: ${parts.join(", ")}.` : "Morning brief: a quiet night. Your agents are watching your markets.";
}
var PIPELINE_ADDS_PER_DAY = 5;
var candidateUpside = (c) => Math.max(0, (c.arv_low ?? 0) - (c.rehab ?? 0) - (c.max_offer ?? 0));
function pickForPipeline(fitting, addedToday, cap = PIPELINE_ADDS_PER_DAY) {
  const room = Math.max(0, cap - Math.max(0, addedToday));
  return fitting.filter((c) => (c.max_offer ?? 0) > 0).map((c, n) => ({ c, n })).sort((a, b) => candidateUpside(b.c) - candidateUpside(a.c) || (b.c.score ?? 0) - (a.c.score ?? 0) || a.n - b.n).slice(0, room).map((p) => p.c);
}
var OWNERS_TASK_KEY = "reach-owners";
function ownersTaskBody(leadDeals) {
  if (leadDeals <= 0) return null;
  return leadDeals === 1 ? "Reach the owner of the deal in Lead: open it for the call script and the owner's details" : `Reach the owners of ${leadDeals} deals in Lead: start with the top one in your pipeline`;
}

// packages/engine/src/sms.ts
function keyword(text) {
  const t = text.trim().replace(/[.!\s]+$/g, "").trim().toLowerCase();
  if (/^(stop|stopall|stop all|unsubscribe|cancel|end|quit|opt out|optout|opt-out|remove me|revoke)$/.test(t)) return "stop";
  if (/^(start|unstop|subscribe|opt in|optin|opt-in)$/.test(t)) return "start";
  if (/^(help|info)$/.test(t)) return "help";
  return null;
}
var helpReply = (sender) => `${sender ? `This is ${sender}` : "You're getting texts from a real estate investor"} about a property. Reply STOP to opt out. Msg & data rates may apply.`;
var money2 = (n) => `$${Math.round(n).toLocaleString("en-US")}`;
function fallbackReply(last, who, facts) {
  const t = ` ${last.toLowerCase().replace(/[^a-z0-9$' ]+/g, " ")} `;
  const has = (re) => re.test(t);
  const where = facts?.address ? ` ${facts.address}` : " the house";
  if (keyword(last) === "help") return helpReply(null);
  if (has(/\b(not interested|no thanks|no thank you|not selling|wrong number|leave me alone|don't text|dont text)\b/))
    return who === "seller" ? `Understood, thanks for letting me know. I won't bother you again.` : `No problem, thanks for the quick reply.`;
  if (who === "seller") {
    if (has(/\b(how much|price|offer|number|cash|pay|worth|value)\b|\$/)) return `I'd rather go over numbers on a quick call so I get the details right. What's a good time today or tomorrow?`;
    if (has(/\b(call|phone|talk)\b/)) return `Sounds good. What time works best for a quick call?`;
    if (has(/\b(who is this|who's this|whos this|how did you get)\b/)) return `Sorry for the confusion. I buy houses in the area and reached out about${where}. Happy to stop texting if you'd like.`;
    if (has(/\b(yes|yeah|yep|sure|maybe|interested|possibly|depends)\b/)) return `Great. A few quick questions so I can make a fair offer: what shape is it in, and is anyone living there now?`;
    return `Thanks for getting back to me. Would a quick call work to talk about${where}?`;
  }
  if (has(/\b(walk|walkthrough|see it|showing|tour|look at|access|lockbox)\b/)) return `Happy to get you in${facts?.address ? ` at ${facts.address}` : ""}. What day and time works for a walkthrough?`;
  if (has(/\b(price|how much|best|lowest|number|offer)\b|\$/))
    return facts?.askingPrice ? `I'm at ${money2(facts.askingPrice)}${facts.address ? ` on ${facts.address}` : ""}. What number works for you?` : `What number works for you? I'll see what I can do.`;
  if (has(/\b(comps?|arv|repairs?|rehab|photos?|pics?)\b/)) return facts?.shareLink ? `Comps, repairs and photos are here: ${facts.shareLink}` : `I'll send over the comps and repair estimate shortly.`;
  if (has(/\b(yes|yeah|yep|sure|interested|details|info|more|send)\b/)) return facts?.shareLink ? `Great. Everything's here: ${facts.shareLink}. Want to set a walkthrough?` : `Great, I'll send the details over. Want to set a walkthrough?`;
  if (has(/\b(no|nope|pass)\b/)) return `No problem, thanks for the quick reply.`;
  return `Thanks for getting back to me. What questions can I answer?`;
}
var samePhone = (a, b) => {
  const d = (s) => (s ?? "").replace(/\D/g, "").replace(/^1(?=\d{10}$)/, "");
  return !!a && !!b && d(a).length >= 10 && d(a) === d(b);
};

// packages/engine/src/access.ts
function signedInUserId(claims) {
  if (!claims) return null;
  if (claims.role !== "authenticated") return null;
  const sub = (claims.sub ?? "").trim();
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(sub)) return null;
  return sub;
}

// packages/engine/src/sources/cook.ts
var HOST = "https://datacatalog.cookcountyil.gov/resource";
var COOK = {
  values: `${HOST}/uzyt-m557.json`,
  addresses: `${HOST}/3723-97qp.json`,
  universe: `${HOST}/nj4t-kc8j.json`,
  sales: `${HOST}/wvhk-k5uv.json`
};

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
var zipList = (zips) => zips.map((z) => `'${z.replace(/\D/g, "")}'`).join(",");
var q = (url, params) => `${url}?${new URLSearchParams({ returnGeometry: "false", f: "json", ...params })}`;
var isoDay = (d) => d.toISOString().slice(0, 10);
function leadQueryUrls(zips, today = /* @__PURE__ */ new Date()) {
  const fifteen = new Date(today);
  fifteen.setFullYear(fifteen.getFullYear() - 15);
  const two = new Date(today);
  two.setFullYear(two.getFullYear() - 2);
  const parcelFields = "parcel_id,address,zip_code,taxpayer_1,taxpayer_address,taxpayer_city,taxpayer_state,sale_date,property_class_description,tax_status_description";
  return {
    parcels: q(LEAD_SOURCES.parcels, {
      where: `zip_code IN (${zipList(zips)}) AND property_class_description='RESIDENTIAL-IMPROVED' AND tax_status_description='TAXABLE' AND (taxpayer_state<>'MI' OR sale_date<DATE '${isoDay(fifteen)}' OR sale_date IS NULL)`,
      outFields: parcelFields,
      resultRecordCount: "2000"
    }),
    blight: q(LEAD_SOURCES.blight, {
      where: `zip_code IN (${zipList(zips)}) AND ticket_issued_date>=DATE '${isoDay(two)}'`,
      outFields: "parcel_id",
      resultRecordCount: "2000"
    }),
    vacant: q(LEAD_SOURCES.vacant, {
      where: `zip_code IN (${zipList(zips)})`,
      outFields: "parcel_id",
      resultRecordCount: "2000"
    }),
    landBank: q(LEAD_SOURCES.landBank, { where: "1=1", outFields: "parcel_id,address,latitude,longitude,program", resultRecordCount: "2000" }),
    parcelsById: (ids) => q(LEAD_SOURCES.parcels, {
      where: `parcel_id IN (${ids.map((i) => `'${i.replace(/'/g, "")}'`).join(",")}) AND zip_code IN (${zipList(zips)})`,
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
async function scoutDetroit(zips, today = /* @__PURE__ */ new Date(), fetchImpl = fetch) {
  const z = zips.filter((x) => /^\d{5}$/.test(x));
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
    const k2 = clean(p.mailing);
    homesAt.set(k2, (homesAt.get(k2) ?? /* @__PURE__ */ new Set()).add(p.parcelId));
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

// packages/engine/src/rehabCondition.ts
function currentApproval(events) {
  const sorted = [...events].sort((x, y) => y.created_at.localeCompare(x.created_at));
  for (const e of sorted) {
    const b = e.body ?? "";
    if (b.startsWith("Repairs set to")) return null;
    if (e.kind === "offer" && (b.startsWith("Max offer approved") || b.startsWith("Offer range approved"))) return e;
  }
  return null;
}

// packages/engine/src/repriceSaved.ts
var REPRICE_STAGES = ["lead", "analyzing", "offer_sent"];
function savedOffer(d, p) {
  if (d.arv_low == null) return null;
  const { maxOffer: m, fee, math } = maxOffer(d.arv_low, d.rehab ?? 0, boxFromProfile(p));
  return { maxOffer: m, fee, math };
}
function repriceSaved(deals, events, p) {
  const byDeal = /* @__PURE__ */ new Map();
  for (const e of events) if (e.deal_id) byDeal.set(e.deal_id, [...byDeal.get(e.deal_id) ?? [], e]);
  const out = [];
  for (const d of deals) {
    const o = savedOffer(d, p);
    if (!o || o.maxOffer === d.max_offer || currentApproval(byDeal.get(d.id) ?? [])) continue;
    out.push({ id: d.id, max_offer: o.maxOffer, buyer_price: o.maxOffer + o.fee });
  }
  return out;
}
var APPROVAL_EVENTS = "or=(body.like.Max offer approved*,body.like.Offer range approved*,body.like.Repairs set to*)&select=deal_id,kind,body,created_at";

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
  for (const part of parts.slice(1)) {
    let r = words(part);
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
  const n = Number(last);
  return n > 0 && Number.isSafeInteger(n) ? [String(n), ...w.slice(0, -1)] : null;
}
function keyOf(line, unit = null) {
  let w = streetWords(line);
  w = numberFirst(w) ?? w;
  const number = (w[0] ?? "").replace(/^0+(?=\d)/, "");
  w = w.slice(1);
  let own = unit ?? "";
  const u = w.findIndex((x, i) => i > 0 && /^(APT|UNIT|STE|SUITE|#)$/.test(x));
  if (u > 0) {
    own = own || (w.slice(u + 1).find((x) => x !== "#") ?? "");
    w = w.slice(0, u);
  }
  if (w.length > 2 && /^(\d+[A-Z]?|[A-Z])$/.test(w[w.length - 1]) && SUFFIX[w[w.length - 2]] && !DIRECTION[w[w.length - 1]] && !(w.length === 3 && DIRECTION[w[0]])) {
    own = own || w[w.length - 1];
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
    const n = WORD[x] ?? x;
    return /^\d+(ST|ND|RD|TH)?$/.test(n) ? n.replace(/(ST|ND|RD|TH)$/, "").replace(/^0+(?=\d)/, "") : n;
  });
  return { number, dir, name, suffix, unit: own };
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
function matchScore(typed, house) {
  if (!typed.number) {
    const t = typed.line, h = words(house.address.split(",")[0]).join(" ");
    if (t.length < 4 || /^\d/.test(h) || !h.startsWith(t)) return 0;
    return Math.max(0, (h === t ? 100 : 70) - (typed.zip && house.zip && typed.zip !== house.zip.slice(0, 5) ? 25 : 0));
  }
  const a = keyOf(typed.line, typed.unit), b = keyOf(house.address);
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
    const part = an.length >= 4 && bn.length > an.length ? edits(an, bn.slice(0, an.length)) : 3;
    if (e <= (an.length >= 7 ? 2 : an.length >= 4 ? 1 : 0)) s = 60 - e * 5;
    else if (part <= 1) s = 45;
    else return 0;
  }
  if (a.dir !== b.dir) s -= a.dir && b.dir ? 35 : 10;
  if (a.suffix && b.suffix && a.suffix !== b.suffix) s -= 15;
  if (a.unit && b.unit && a.unit !== b.unit) s -= 15;
  if (a.number !== b.number) s -= 10;
  if (typed.zip && house.zip && typed.zip !== house.zip.slice(0, 5)) s -= 25;
  return Math.max(0, s);
}
var sameHouse = (h) => {
  const k2 = keyOf(h.address);
  return k2.name.length && /^\d/.test(k2.number) ? `${k2.number}|${k2.dir}|${k2.name.join(" ")}|${k2.suffix}|${k2.unit}|${h.zip.slice(0, 5)}` : `${h.address}|${h.zip}`;
};
function rankHouses(typed, houses, max = 6, near2 = []) {
  const seen = /* @__PURE__ */ new Set();
  const mine = new Set(near2);
  return houses.map((h) => ({ h, s: matchScore(typed, h), v: PLACE[h.market] ? 0 : 1, n: mine.has(h.zip) ? 0 : 1 })).filter((x) => x.s > 0).sort((a, b) => b.s - a.s || a.n - b.n || a.v - b.v || a.h.address.length - b.h.address.length || a.h.address.localeCompare(b.h.address) || a.h.zip.localeCompare(b.h.zip)).filter(({ h }) => {
    const k2 = sameHouse(h);
    return !seen.has(k2) && !!seen.add(k2);
  }).slice(0, max).map((x) => x.h);
}
function pickHouse(typed, houses) {
  const all = rankHouses(typed, houses.filter((h) => matchScore(typed, h) === 100), 20);
  const whole = typed.unit ? all : all.filter((h) => !keyOf(h.address).unit);
  const exact = whole.length ? whole : all;
  if (exact.length <= 1) return exact[0] ?? null;
  return null;
}

// packages/engine/src/coverage.ts
var MARKETS = [
  { id: "detroit", name: "Detroit", state: "MI", zips: ["482"], tier: "A", status: "live", prices: "City of Detroit sales records", sizes: true },
  { id: "cook", name: "Chicago", state: "IL", zips: ["606"], tier: "A", status: "bench", prices: "Cook County Assessor sales", sizes: true, note: "Graded on the City of Chicago townships; suburban Cook not yet", value: { lowCushion: 0.15 } },
  { id: "philadelphia", name: "Philadelphia", state: "PA", zips: ["191"], tier: "A", status: "bench", prices: "Philadelphia Department of Records transfers", sizes: true, note: "No county validity code: non-market deeds dropped by rule", value: { lowCushion: 0.15 } },
  { id: "allegheny", name: "Pittsburgh and Allegheny County", state: "PA", zips: ["150", "151", "152"], tier: "A", status: "bench", prices: "Allegheny County sales (WPRDC)", sizes: true, note: "No owner names (county ordinance)", value: { lowCushion: 0.2 } },
  { id: "cuyahoga", name: "Cleveland and Cuyahoga County", state: "OH", zips: ["440", "441"], tier: "A", status: "bench", prices: "Cuyahoga County Fiscal Office sales", sizes: true, note: "No validity flag or buyer names" },
  { id: "franklin", name: "Columbus and Franklin County", state: "OH", zips: ["430", "431", "432"], tier: "A", status: "bench", prices: "Franklin County Auditor validated sales", sizes: true, note: "The auditor's sales feed stopped at Jul 16, 2025" }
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

// packages/engine/src/index.ts
function answer(subject, sales, box, today = /* @__PURE__ */ new Date(), networkBuyers = [], valueOpts = {}) {
  const withMiles = sales.map((s) => ({ ...s, miles: milesFrom(subject, s) }));
  const classified = classifySales(withMiles);
  const valuation = valueFromSales(subject, classified, valueOpts);
  const perSqft = box.rehabPerSqft ?? 40;
  const rehab = estimateRehab(subject, perSqft);
  const offer = { ...maxOffer(valuation.lowArv, rehab, box), rehabMath: rehabMath(subject, perSqft, box.rehabLevel) };
  const buyers = rankBuyers(subject, classified, offer.maxOffer || offer.buyerMaxPrice, today, 5);
  const network = matchNetwork(networkBuyers, subject, offer.maxOffer + offer.fee);
  return { subject, valuation, offer, buyers, network };
}

// packages/engine/src/lessons.ts
var RUN_STEPS = ["scout", "analyst", "deals", "envoy", "logger"];
var FAILURE_KINDS = ["timeout", "county_error", "database", "out_of_time", "other"];
var MIN = 6e4;
var DAY = 24 * 60 * MIN;
var GENTLE_AFTER = 2;
var WAIT_AFTER = 4;
var WAIT_FIRST_MS = 30 * MIN;
var WAIT_MAX_MS = 6 * 60 * MIN;
var RETIRE_AFTER_MS = 30 * DAY;
var STALLED_AFTER = 3;
var MAY_HOLD = ["scout", "analyst"];
function failureKind(message) {
  const m = String(message ?? "").toLowerCase();
  if (/\bdb (select|insert|update|delete|rpc)\b|postgrest|leads insert/.test(m)) return "database";
  const timedOut = /timeout|timed out|aborterror|aborted|signal/.test(m);
  const county = /county|arcgis|socrata|detroit|parcel|assessor|fetch failed|\b(429|5\d\d)\b/.test(m);
  if (timedOut) return /budget|deadline/.test(m) && !county ? "out_of_time" : "timeout";
  if (/budget|deadline|out of time/.test(m)) return "out_of_time";
  if (county) return "county_error";
  return "other";
}
var STEP_NAME = { scout: "Scout", analyst: "Analyst", deals: "The deal checks", envoy: "Envoy", logger: "Logger" };
var KIND_WORDS = {
  timeout: "a server (most often the county's) didn't answer in time",
  county_error: "the county answered with an error",
  database: "a database call failed",
  out_of_time: "the run ran out of time",
  other: "a step failed"
};
function lessonLine(l) {
  const n = `${l.seen} run${l.seen === 1 ? "" : "s"}`;
  const now = l.streak >= WAIT_AFTER && MAY_HOLD.includes(l.step) ? "waits before trying again" : l.streak >= GENTLE_AFTER && MAY_HOLD.includes(l.step) ? "asks for less at once" : l.streak > 0 ? "watching" : "cleared";
  return `${STEP_NAME[l.step]}: ${KIND_WORDS[l.kind]} (${n}, ${l.streak} in a row): ${now}`;
}
function waitMs(streak) {
  if (streak < WAIT_AFTER) return 0;
  return Math.min(WAIT_MAX_MS, WAIT_FIRST_MS * 2 ** Math.min(20, streak - WAIT_AFTER));
}
function lessonPlan(lessons, now) {
  const plan = {};
  for (const step of RUN_STEPS) {
    plan[step] = { skip: false, gentle: false, why: null };
    if (!MAY_HOLD.includes(step)) continue;
    const worst = lessons.filter((l) => l.step === step && l.streak > 0).sort((a, b) => b.streak - a.streak)[0];
    if (!worst) continue;
    const until = new Date(worst.lastSeen).getTime() + waitMs(worst.streak);
    if (worst.streak >= WAIT_AFTER && now.getTime() < until) {
      plan[step] = { skip: true, gentle: true, why: `${KIND_WORDS[worst.kind]} ${worst.streak} runs in a row; trying again after ${new Date(until).toISOString()}` };
    } else if (worst.streak >= GENTLE_AFTER) {
      plan[step] = { skip: false, gentle: true, why: `${KIND_WORDS[worst.kind]} ${worst.streak} runs in a row; asking for less at once` };
    }
  }
  return plan;
}
function learn(lessons, results, now) {
  const at = now.toISOString();
  const key = (l) => `${l.step}:${l.kind}`;
  const file = new Map(lessons.map((l) => [key(l), { ...l }]));
  const touched = /* @__PURE__ */ new Set();
  for (const r of results) {
    if (!RUN_STEPS.includes(r.step) || !r.ran) continue;
    const kind = r.error ? failureKind(r.error) : null;
    for (const l of file.values()) {
      if (l.step === r.step && l.kind !== kind && l.streak !== 0) {
        l.streak = 0;
        touched.add(key(l));
      }
    }
    if (!kind) continue;
    const k2 = key({ step: r.step, kind });
    const had = file.get(k2);
    if (had) {
      had.seen += 1;
      had.streak += 1;
      had.lastSeen = at;
    } else file.set(k2, { step: r.step, kind, seen: 1, streak: 1, firstSeen: at, lastSeen: at });
    touched.add(k2);
  }
  const drop = [];
  for (const [k2, l] of file) {
    if (now.getTime() - new Date(l.lastSeen).getTime() > RETIRE_AFTER_MS) {
      drop.push(l);
      file.delete(k2);
      touched.delete(k2);
    }
  }
  const all = [...file.values()];
  return { save: all.filter((l) => touched.has(key(l))), drop, all };
}
function runOutcome(results, lessonsAfter, gateAllowed = true) {
  if (!gateAllowed) return "blocked";
  const ran = results.filter((r) => r.ran);
  const failed = ran.filter((r) => r.error);
  const held = results.filter((r) => r.held);
  if (failed.some((r) => lessonsAfter.some((l) => l.step === r.step && l.kind === failureKind(r.error) && l.streak >= STALLED_AFTER))) return "stalled";
  if (!ran.length && held.length) return "blocked";
  if (failed.length || held.length) return "partial";
  return "done";
}
var REVIEW_MAX_ADDS = 5;
function reviewRun(summary, results) {
  const problems = [];
  const n = (k2) => summary[k2] == null ? 0 : Number(summary[k2]);
  for (const k2 of ["scout", "priced", "reused", "fits", "added", "repriced", "tasks", "drafts", "brief"]) {
    if (summary[k2] != null && !(Number.isInteger(n(k2)) && n(k2) >= 0)) problems.push(`${k2} is not a whole number of zero or more`);
  }
  if (n("fits") > n("priced")) problems.push("more leads marked as fitting than were valued");
  if (n("added") > REVIEW_MAX_ADDS) problems.push(`added ${n("added")} deals in one run; the limit is ${REVIEW_MAX_ADDS} a day`);
  if (n("brief") > 1) problems.push("more than one morning brief in one run");
  const did = (step) => results.some((r) => r.step === step && r.ran);
  if ((n("priced") > 0 || n("added") > 0) && !did("analyst")) problems.push("leads were valued or added but the Analyst step didn't run");
  if (n("scout") > 0 && !did("scout")) problems.push("leads were found but the Scout step didn't run");
  if (n("drafts") > 0 && !did("envoy")) problems.push("replies were drafted but the Envoy step didn't run");
  if (n("brief") > 0 && !did("logger")) problems.push("a brief was written but the Logger step didn't run");
  const seen = /* @__PURE__ */ new Set();
  for (const r of results) {
    if (!RUN_STEPS.includes(r.step)) problems.push(`unknown step "${String(r.step)}"`);
    if (seen.has(r.step)) problems.push(`step "${r.step}" was recorded twice`);
    seen.add(r.step);
    if (r.error && summary[`${r.step}Error`] == null && summary.pricerError == null) problems.push(`step "${r.step}" failed but the report doesn't say so`);
  }
  return problems;
}
var lessonFromRow = (r) => RUN_STEPS.includes(r.step) && FAILURE_KINDS.includes(r.kind) ? { step: r.step, kind: r.kind, seen: Number(r.seen) || 1, streak: Number(r.streak) || 0, firstSeen: r.first_seen, lastSeen: r.last_seen } : null;
var lessonToRow = (userId, l) => ({ user_id: userId, step: l.step, kind: l.kind, seen: l.seen, streak: l.streak, first_seen: l.firstSeen, last_seen: l.lastSeen });

// packages/engine/src/nextStep.ts
var REACH_OWNER_STEP = "Reach the owner";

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
function nearbySalesQueryUrl(lat, lng, sinceIso, miles2 = 1) {
  const p = new URLSearchParams({
    where: `sale_date>=DATE '${sinceIso}'`,
    geometry: `${lng},${lat}`,
    geometryType: "esriGeometryPoint",
    inSR: "4326",
    spatialRel: "esriSpatialRelIntersects",
    distance: String(Math.round(miles2 * 1609.34)),
    units: "esriSRUnit_Meter",
    outFields: "parcel_id,address,sale_date,amt_sale_price,grantor,grantee,term_of_sale,property_class_description,zip_code,latitude,longitude",
    returnGeometry: "false",
    resultRecordCount: "2000",
    f: "json"
  });
  return `${DETROIT.sales}?${p}`;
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
function factsQueryUrl(parcelIds) {
  const list = parcelIds.map((id) => `'${id.replace(/'/g, "")}'`).join(",");
  const p = new URLSearchParams({
    where: `parcel_id IN (${list})`,
    outFields: "parcel_id,year_built,total_square_footage,total_acreage,frontage,depth,building_style,total_floor_area",
    returnGeometry: "false",
    f: "json"
  });
  return `${DETROIT.parcels}?${p}`;
}
function detroitFacts(a) {
  const lot = a.total_square_footage && a.total_square_footage > 0 ? a.total_square_footage : a.total_acreage && a.total_acreage > 0 ? a.total_acreage * 43560 : a.frontage && a.depth ? a.frontage * a.depth : null;
  return {
    yearBuilt: a.year_built && a.year_built > 1800 ? a.year_built : null,
    lotSqft: lot ? Math.round(lot) : null,
    style: a.building_style?.trim() || null
  };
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
function parcelByIdQueryUrl(parcelId) {
  const p = new URLSearchParams({
    where: `parcel_id='${parcelId.replace(/'/g, "")}'`,
    outFields: "parcel_id,address,zip_code,total_floor_area,year_built,taxpayer_1",
    returnGeometry: "true",
    outSR: "4326",
    resultRecordCount: "1",
    f: "json"
  });
  return `${DETROIT.parcels}?${p}`;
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
async function findDetroitParcelById(parcelId, fetchImpl = fetch) {
  if (!parcelId.trim()) return null;
  return toParcel(await getJson(parcelByIdQueryUrl(parcelId), fetchImpl));
}
function houseNumberQueryUrl(number) {
  const p = new URLSearchParams({
    where: `address LIKE '${number.replace(/[^0-9A-Z]/gi, "")} %'`,
    outFields: "parcel_id,address,zip_code",
    returnGeometry: "false",
    resultRecordCount: "1000",
    f: "json"
  });
  return `${DETROIT.parcels}?${p}`;
}
async function detroitHousesAt(number, fetchImpl = fetch) {
  const b = await getJson(houseNumberQueryUrl(number), fetchImpl);
  return (b.features ?? []).filter((f) => f.attributes?.address).map((f) => ({ address: f.attributes.address.trim(), zip: String(f.attributes.zip_code ?? "").slice(0, 5), market: "detroit", parcelId: f.attributes.parcel_id }));
}
async function findDetroitParcel(input, fetchImpl = fetch) {
  const typed = readAddress(input);
  const norm = countyLine(typed);
  if (!typed.number || !/^\d+[A-Z]?\s+\S/.test(norm)) return null;
  if (!typed.unit) {
    const hit = toParcel(await getJson(parcelQueryUrl(norm), fetchImpl));
    if (hit && (!typed.zip || !hit.zip || hit.zip.slice(0, 5) === typed.zip)) return hit;
  }
  const house = pickHouse(typed, await detroitHousesAt(typed.number, fetchImpl));
  return house?.parcelId ? findDetroitParcelById(house.parcelId, fetchImpl) : null;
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
function salesPageUrl(zip, fromIso, toIso, offset = 0) {
  const p = new URLSearchParams({
    where: `sale_date>=DATE '${fromIso}' AND sale_date<DATE '${toIso}' AND zip_code='${zip.replace(/\D/g, "")}'`,
    outFields: "parcel_id,address,sale_date,amt_sale_price,grantor,grantee,term_of_sale,property_class_description,zip_code,latitude,longitude",
    returnGeometry: "false",
    orderByFields: "sale_date",
    resultRecordCount: "2000",
    resultOffset: String(offset),
    f: "json"
  });
  return `${DETROIT.sales}?${p}`;
}
function nearbySalesPageUrl(lat, lng, fromIso, toIso, offset = 0, miles2 = 1) {
  const u = new URL(nearbySalesQueryUrl(lat, lng, fromIso, miles2));
  u.searchParams.set("where", `sale_date>=DATE '${fromIso}' AND sale_date<DATE '${toIso}'`);
  u.searchParams.set("orderByFields", "sale_date,parcel_id");
  u.searchParams.set("resultOffset", String(offset));
  return u.toString();
}
function salesQuarters(sinceIso, today) {
  const out = [];
  const s = /* @__PURE__ */ new Date(`${sinceIso}T00:00:00Z`);
  let y = s.getUTCFullYear(), q2 = Math.floor(s.getUTCMonth() / 3);
  const iso = (yy, m) => `${yy + Math.floor(m / 12)}-${String(m % 12 + 1).padStart(2, "0")}-01`;
  const end = today.toISOString().slice(0, 10);
  while (iso(y, q2 * 3) <= end) {
    out.push({ from: out.length ? iso(y, q2 * 3) : sinceIso, to: iso(y, q2 * 3 + 3) });
    if (++q2 === 4) {
      q2 = 0;
      y++;
    }
  }
  return out;
}
async function fetchDetroitSales(zip, today = /* @__PURE__ */ new Date(), fetchImpl = fetch, near2, months = SALES_MONTHS) {
  const since = new Date(today);
  since.setUTCMonth(since.getUTCMonth() - months);
  const sinceIso = isoDate(since.getTime());
  const pages = async (url) => {
    const rows2 = [];
    for (let page = 0; page < 20; page++) {
      const b = await getJson(url(rows2.length), fetchImpl);
      if (!b.features) throw new Error("Detroit sales service returned no rows");
      rows2.push(...b.features.map((f) => f.attributes));
      if (!b.exceededTransferLimit || b.features.length === 0) break;
    }
    return rows2;
  };
  const quarters2 = salesQuarters(sinceIso, today);
  const [zipRows, nearRows] = await Promise.all([
    Promise.all(quarters2.map((q2) => pages((o) => salesPageUrl(zip, q2.from, q2.to, o)))).then((r) => r.flat()),
    // sales within a mile across ZIP lines, also a quarter at a time; a slow or failed quarter only drops those
    near2 ? Promise.all(quarters2.map((q2) => pages((o) => nearbySalesPageUrl(near2.lat, near2.lng, q2.from, q2.to, o)).catch(() => []))).then((r) => r.flat()) : Promise.resolve([])
  ]);
  const rows = [...zipRows, ...nearRows];
  const ids = [...new Set(rows.map((r) => r.parcel_id))];
  const floorArea = {};
  const facts = /* @__PURE__ */ new Map();
  const batches = [];
  for (let i = 0; i < ids.length; i += 100) batches.push(ids.slice(i, i + 100));
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(4, batches.length) }, async () => {
      while (next < batches.length) {
        const batch = batches[next++];
        const r = await fetchImpl(factsQueryUrl(batch), { signal: AbortSignal.timeout(15e3) }).catch(() => null);
        if (!r || !r.ok) continue;
        const b = await r.json().catch(() => ({}));
        for (const f of b.features ?? []) {
          if (f.attributes.total_floor_area > 0) floorArea[f.attributes.parcel_id] = f.attributes.total_floor_area;
          facts.set(f.attributes.parcel_id, detroitFacts(f.attributes));
        }
      }
    })
  );
  return toSales(rows, floorArea).map((s) => s.parcelId && facts.has(s.parcelId) ? { ...s, facts: facts.get(s.parcelId) } : s);
}

// supabase/functions/_shared/db.ts
var env = (k2) => (typeof Deno !== "undefined" ? Deno.env.get(k2) : void 0) ?? "";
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
  const q2 = opts.upsert ? `?on_conflict=${opts.upsert}` : "";
  const r = await fetch(`${base()}/${table}${q2}`, { method: "POST", headers: headers({ Prefer: prefer.join(",") }), body: JSON.stringify(rows), signal: AbortSignal.timeout(8e3) });
  if (!r.ok) throw new Error(`db insert ${table}: ${r.status} ${await r.text()}`);
  return opts.returning === false ? [] : await r.json();
}
async function update(table, filter, patch) {
  const r = await fetch(`${base()}/${table}?${filter}`, { method: "PATCH", headers: headers({ Prefer: "return=minimal" }), body: JSON.stringify(patch), signal: AbortSignal.timeout(8e3) });
  if (!r.ok) throw new Error(`db update ${table}: ${r.status} ${await r.text()}`);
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
var hasAccess = (userId) => rpc("has_agent_access", { uid: userId });
var useQuota = (userId, what) => rpc("use_quota", { uid: userId, what });
var NO_ACCESS = "Your agents work for subscribed accounts. Subscribe at acqdesk.app to switch them on.";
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

// supabase/functions/_shared/countyCache.ts
var env2 = (k2) => (typeof Deno !== "undefined" ? Deno.env.get(k2) : void 0) ?? "";
var HOUR = 36e5;
function freshFor(url) {
  if (/sale_date|sales/i.test(url)) return 6 * HOUR;
  return 30 * 24 * HOUR;
}
var keyOf2 = (url) => url.replace(/\d{4}-\d{2}-\d{2}/g, "D").slice(0, 2e3);
function countyFetch(timeoutMs = 9e3) {
  const url = env2("SUPABASE_URL"), key = env2("SUPABASE_SERVICE_ROLE_KEY");
  const db = key ? { apikey: key, Authorization: `Bearer ${key}` } : null;
  let down = false;
  let oldest = null;
  async function read(k2) {
    if (!db) return null;
    try {
      const r = await fetch(`${url}/rest/v1/county_cache?key=eq.${encodeURIComponent(k2)}&select=body,fetched_at`, { headers: db, signal: AbortSignal.timeout(3e3) });
      return r.ok ? (await r.json())[0] ?? null : null;
    } catch {
      return null;
    }
  }
  async function save(k2, body) {
    if (!db) return;
    try {
      await fetch(`${url}/rest/v1/county_cache?on_conflict=key`, {
        method: "POST",
        headers: { ...db, "Content-Type": "application/json", Prefer: "resolution=merge-duplicates,return=minimal" },
        body: JSON.stringify({ key: k2, body, fetched_at: (/* @__PURE__ */ new Date()).toISOString() }),
        signal: AbortSignal.timeout(4e3)
      });
    } catch {
    }
  }
  const answer2 = (body) => new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });
  const f = async (input) => {
    const target = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    const k2 = keyOf2(target);
    const saved = await read(k2);
    if (saved && Date.now() - new Date(saved.fetched_at).getTime() < freshFor(target)) return answer2(saved.body);
    const useSaved = () => {
      if (!saved) return null;
      if (!oldest || saved.fetched_at < oldest) oldest = saved.fetched_at;
      return answer2(saved.body);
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
      await save(k2, body);
      return answer2(body);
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

// supabase/functions/_shared/envoy.ts
var money3 = (n) => n == null ? "" : `$${Math.round(n).toLocaleString("en-US")}`;
var SYSTEM = `You are Envoy, the messaging agent inside Acq.Desk, an AI acquisitions team for real estate investors and first-time homebuyers.
You draft ONE text message reply for the user to review, edit and send from their own texting number.
Rules:
- Plain, friendly, short: under 300 characters, no emoji, no hashtags, no links unless a deal link is given.
- Write as the user, in first person. Never say you are an AI or mention Acq.Desk.
- Only use the facts given. Never invent prices, dates, addresses, square footage, condition or promises.
- No pressure tactics, no guarantees, no legal, tax or financial advice.
- If they ask something the facts don't answer, say you'll check and get back to them.
- If they say STOP, are not interested, or ask not to be texted: thank them briefly and say you won't text again.
- Talking to a SELLER or OWNER: never state an offer, price, value or max offer in a text, even if asked. Offer a quick call to go over numbers and ask what time works. Ask one simple question at a time about the house (condition, who lives there, timing).
- Talking to a BUYER: you may restate the asking price if given, share the deal link, and offer a walkthrough.
Return only the text of the message.`;
async function draftReply(history, who, facts, contactName, sender, allowAi = async () => true) {
  const last = [...history].reverse().find((h) => h.direction === "in")?.body ?? "";
  if (keyword(last) === "help") return { text: helpReply(sender ?? null), ai: false };
  const safe = who === "buyer" ? facts : { address: facts.address, shareLink: null, askingPrice: null };
  const key = env("ANTHROPIC_API_KEY");
  if (!key) return { text: fallbackReply(last, who, safe), ai: false };
  if (!await allowAi().catch(() => false)) return { text: fallbackReply(last, who, safe), ai: false };
  const lines = [
    `Talking to: ${who === "buyer" ? "a BUYER" : who === "seller" ? "a SELLER/OWNER" : "a contact on the deal (title, attorney, agent...)"}${contactName ? ` named ${contactName}` : ""}`,
    safe.address ? `Property: ${safe.address}${facts.zip ? `, Detroit, MI ${facts.zip}` : ""}` : null,
    safe.askingPrice ? `Asking price to buyers: ${money3(safe.askingPrice)}` : null,
    safe.shareLink ? `Deal link (photos, comps): ${safe.shareLink}` : null
  ].filter(Boolean).join("\n");
  const convo = history.slice(-12).map((h) => `${h.direction === "in" ? "THEM" : "ME"}: ${h.body}`).join("\n");
  try {
    const r = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: { "x-api-key": key, "anthropic-version": "2023-06-01", "content-type": "application/json" },
      body: JSON.stringify({
        model: env("ENVOY_MODEL") || "claude-haiku-5-5",
        max_tokens: 200,
        system: SYSTEM,
        messages: [{ role: "user", content: `Facts:
${lines}

Conversation so far:
${convo}

Draft my next text.` }]
      }),
      signal: AbortSignal.timeout(2e4)
    });
    if (!r.ok) throw new Error(String(r.status));
    const j = await r.json();
    let text = (j.content ?? []).filter((c) => c.type === "text").map((c) => c.text ?? "").join("").trim().replace(/^"|"$/g, "");
    if (!text) throw new Error("empty");
    if (who !== "buyer" && /\$\s?\d|\b\d{2,3}(,\d{3}|k)\b/i.test(text)) text = fallbackReply(last, who, safe);
    return { text: text.slice(0, 480), ai: true };
  } catch {
    return { text: fallbackReply(last, who, safe), ai: false };
  }
}

// supabase/functions/_shared/drafts.ts
var site = () => env("SITE_URL") || "https://acqdesk.app";
async function counterpart(t) {
  if (t.contact_id) return "buyer";
  if (t.deal_id && t.phone) {
    const parties = await select(`deal_parties?deal_id=${eq(t.deal_id)}&phone=not.is.null&select=role,phone`).catch(() => []);
    const p = parties.find((x) => samePhone(x.phone, t.phone));
    if (p?.role === "buyer") return "buyer";
    if (p && p.role !== "seller") return "other";
  }
  return "seller";
}
async function makeDraft(t) {
  const full = t.phone === void 0 || t.contact_id === void 0 ? (await select(`sms_threads?id=${eq(t.id)}&select=id,user_id,name,deal_id,contact_id,phone`))[0] ?? t : t;
  const history = (await select(`sms_messages?thread_id=${eq(t.id)}&status=not.in.(draft,cancelled,failed)&select=direction,body&order=created_at.desc&limit=12`)).reverse();
  const deal = full.deal_id ? (await select(`deals?id=${eq(full.deal_id)}&select=address,zip,assignment_price,buyer_price,share_id`))[0] : null;
  const sender = (await select(`profiles?id=${eq(full.user_id)}&select=full_name`).catch(() => []))[0]?.full_name ?? null;
  const who = await counterpart(full);
  const r = await draftReply(
    history,
    who,
    { address: deal?.address ?? null, zip: deal?.zip ?? null, askingPrice: deal ? deal.assignment_price ?? deal.buyer_price : null, shareLink: deal?.share_id ? `${site()}/?d=${deal.share_id}` : null },
    full.name,
    sender,
    () => useQuota(full.user_id, "ai_drafts")
  );
  await remove("sms_messages", `thread_id=${eq(t.id)}&status=eq.draft`).catch(() => null);
  await insert("sms_messages", { user_id: full.user_id, thread_id: t.id, direction: "out", body: r.text, status: "draft", agent: "envoy" }, { returning: false });
  return { draft: r.text, ai: r.ai };
}

// supabase/functions/agents/handler.ts
var CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS"
};
var json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });
var HOUR2 = 36e5;
var TICK_BUDGET_MS = 11e4;
var USERS_PER_TICK = 50;
var LEADS_PER_RUN = 60;
var PRICE_AT_ONCE = 3;
var DEALS_PER_RUN = 2;
var ACTIVE = "(lead,analyzing,offer_sent,under_contract,marketing,assigned,at_title)";
var money4 = (n) => "$" + Math.round(n).toLocaleString("en-US");
var boxFor = (p, level = DEFAULT_REPAIR_LEVEL) => boxFromProfile(p, level);
var toNetwork = (cs) => cs.map((c) => ({ id: c.id, name: c.name, phone: c.phone, email: c.email, zips: c.zips ?? [], maxPrice: c.max_price, doNotContact: c.do_not_contact }));
async function log(userId, agent, kind, body, ref = {}) {
  await insert("deal_events", { user_id: userId, agent, kind, body, deal_id: ref.deal_id ?? null, lead_id: ref.lead_id ?? null }, { returning: false });
}
async function addTasks(userId, tasks) {
  if (!tasks.length) return 0;
  const since = new Date(Date.now() - 7 * 24 * HOUR2).toISOString();
  const existing = await select(`deal_events?user_id=${eq(userId)}&task_key=not.is.null&or=(done_at.is.null,done_at.gt.${since})&select=task_key`);
  const have = new Set(existing.map((e) => e.task_key));
  let added = 0;
  for (const t of tasks) {
    if (have.has(t.key)) continue;
    const due = /* @__PURE__ */ new Date();
    due.setUTCDate(due.getUTCDate() + t.dueInDays);
    try {
      await insert("deal_events", { user_id: userId, agent: t.agent, kind: "followup", body: t.body, task_key: t.key, due_at: due.toISOString(), deal_id: t.deal_id ?? null, lead_id: t.lead_id ?? null }, { returning: false });
      have.add(t.key);
      added++;
    } catch {
    }
  }
  return added;
}
async function rollOwnersTask(userId) {
  const leads = (await select(`deals?user_id=${eq(userId)}&stage=eq.lead&select=id`)).length;
  const body = ownersTaskBody(leads);
  const open = await select(`deal_events?user_id=${eq(userId)}&kind=eq.followup&task_key=eq.${OWNERS_TASK_KEY}&done_at=is.null&select=id,body&limit=1`);
  const now = (/* @__PURE__ */ new Date()).toISOString();
  if (!body) {
    if (open[0]) await update("deal_events", `id=${eq(open[0].id)}`, { done_at: now });
  } else if (open[0]) {
    if (open[0].body !== body) await update("deal_events", `id=${eq(open[0].id)}`, { body });
  } else {
    await insert("deal_events", { user_id: userId, agent: "offer", kind: "followup", body, task_key: OWNERS_TASK_KEY, due_at: now }, { returning: false });
  }
  await update("deal_events", `user_id=${eq(userId)}&kind=eq.followup&done_at=is.null&task_key=like.lead-offer:*`, { done_at: now });
}
var SHARED_FRESH_MS = 7 * 24 * HOUR2;
var SHAREABLE_NOTE = /^(Not found in Detroit parcel records|The county has no size on file|Not enough renovated sales in this ZIP to price it)$/;
var pgList = (ids) => `(${ids.map((i) => `"${i.replace(/["\\]/g, "")}"`).join(",")})`;
async function sharedValues(parcelIds) {
  const ids = [...new Set(parcelIds.filter(Boolean))];
  if (!ids.length) return /* @__PURE__ */ new Map();
  const since = new Date(Date.now() - SHARED_FRESH_MS).toISOString();
  const rows = await select(`parcel_values?parcel_id=in.${encodeURIComponent(pgList(ids))}&priced_at=gt.${since}&select=*`).catch(() => []);
  return new Map(rows.map((r) => [r.parcel_id, r]));
}
async function shareValue(parcelId, r, fallback) {
  if (!parcelId) return;
  const now = (/* @__PURE__ */ new Date()).toISOString();
  let row;
  if ("note" in r) {
    if (!SHAREABLE_NOTE.test(r.note)) return;
    row = { parcel_id: parcelId, address: fallback.address, zip: fallback.zip ?? "", note: r.note, priced_at: now };
  } else {
    const v = sharedFromAnswer(r.a);
    row = {
      parcel_id: parcelId,
      address: v.address,
      zip: v.zip,
      sqft: v.sqft,
      year_built: v.yearBuilt ?? null,
      lat: r.a.subject.lat ?? null,
      lng: r.a.subject.lng ?? null,
      low_arv: v.lowArv,
      high_arv: v.highArv,
      comps: v.comps,
      buyers_nearby: v.buyersNearby,
      top_buyer: v.topBuyer,
      note: null,
      priced_at: now
    };
  }
  await insert("parcel_values", row, { upsert: "parcel_id", returning: false }).catch(() => null);
}
var VALUES_PER_RUN = 80;
var VALUE_AT_ONCE = 4;
async function valueParcels(deadline) {
  const todo = await rpc("parcels_to_value", { n: VALUES_PER_RUN });
  const box = boxFromProfile({});
  const county = countyFetch(12e3);
  let valued = 0, noted = 0, failed = 0, misses = 0;
  const queue = [...todo ?? []];
  await Promise.all(
    Array.from({ length: VALUE_AT_ONCE }, async () => {
      while (queue.length && deadline - Date.now() > 2e4 && misses < 6) {
        const t = queue.shift();
        try {
          const r = await priceAddress(t.address, box, [], county, t.parcel_id, t.zip);
          misses = 0;
          await shareValue(t.parcel_id, r, { address: t.address, zip: t.zip });
          if ("note" in r) noted++;
          else valued++;
        } catch (e) {
          misses++;
          failed++;
          await insert("parcel_value_tries", { parcel_id: t.parcel_id, tried_at: (/* @__PURE__ */ new Date()).toISOString(), error: String(e).slice(0, 200) }, { upsert: "parcel_id", returning: false }).catch(() => null);
        }
      }
    })
  );
  return { picked: todo?.length ?? 0, valued, noted, failed, countyDown: county.countyDown() };
}
var toShared = (r) => r.low_arv != null && r.high_arv != null && r.sqft ? { address: r.address, zip: r.zip, sqft: r.sqft, yearBuilt: r.year_built, lowArv: r.low_arv, highArv: r.high_arv, comps: r.comps ?? 0, buyersNearby: r.buyers_nearby ?? 0, topBuyer: r.top_buyer } : null;
async function insertNewLeads(rows) {
  const key = env("SUPABASE_SERVICE_ROLE_KEY");
  const out = [];
  for (let i = 0; i < rows.length; i += 500) {
    const r = await fetch(`${env("SUPABASE_URL")}/rest/v1/leads?on_conflict=user_id,parcel_id&select=market`, {
      method: "POST",
      headers: { apikey: key, Authorization: `Bearer ${key}`, "Content-Type": "application/json", Prefer: "resolution=ignore-duplicates,return=representation" },
      body: JSON.stringify(rows.slice(i, i + 500)),
      signal: AbortSignal.timeout(15e3)
    });
    if (!r.ok) throw new Error(`leads insert ${r.status} ${await r.text()}`);
    out.push(...await r.json());
  }
  return out;
}
var NOT_DETROIT_NOTE = "Agents value houses automatically in Detroit only so far. Analyze the address to check it.";
async function priceAddress(address, box, network, county, parcelId, zip) {
  if (zip && !isDetroitZip(zip)) return { note: NOT_DETROIT_NOTE };
  const parcel = (parcelId ? await findDetroitParcelById(parcelId, county) : null) ?? await findDetroitParcel(address, county);
  if (!parcel) return { note: "Not found in Detroit parcel records" };
  if (!parcel.sqft) return { note: "The county has no size on file" };
  const sales = await fetchDetroitSales(parcel.zip, /* @__PURE__ */ new Date(), county, parcel.location ?? void 0);
  try {
    const a = answer(
      { address: parcel.address, zip: parcel.zip, sqft: parcel.sqft, yearBuilt: parcel.yearBuilt ?? void 0, lat: parcel.location?.lat ?? null, lng: parcel.location?.lng ?? null },
      sales,
      box,
      /* @__PURE__ */ new Date(),
      network
    );
    return { a };
  } catch (e) {
    if (/No renovated county sales/.test(String(e))) return { note: "Not enough renovated sales in this ZIP to price it" };
    throw e;
  }
}
async function phase(run, name, fn) {
  const { s } = run;
  if (run.plan[name].skip) {
    s[`${name}Held`] = String(run.plan[name].why ?? "held by a lesson").slice(0, 200);
    run.results.push({ step: name, ran: false, held: true });
    return;
  }
  try {
    await fn();
    const soft = name === "analyst" && s.pricerError != null ? String(s.pricerError) : null;
    run.results.push({ step: name, ran: true, error: soft });
  } catch (e) {
    s[`${name}Error`] = String(e instanceof Error ? e.message : e).slice(0, 200);
    console.error("agents step failed", name, s[`${name}Error`]);
    run.results.push({ step: name, ran: true, error: String(s[`${name}Error`]) });
  }
}
async function loadLessons(userId) {
  const rows = await select(`agent_lessons?user_id=${eq(userId)}&select=user_id,step,kind,seen,streak,first_seen,last_seen`).catch(() => []);
  return rows.map(lessonFromRow).filter((l) => l != null);
}
async function closeRun(userId, run, before, gateAllowed = true) {
  const { s } = run;
  try {
    for (const step of RUN_STEPS) if (!run.results.some((r) => r.step === step)) run.results.push({ step, ran: false });
    const problems = reviewRun(s, run.results);
    if (problems.length) {
      s.review = problems.join("; ").slice(0, 300);
      console.error("agents run failed review", userId, s.review);
    }
    const after = learn(before, run.results, /* @__PURE__ */ new Date());
    const outcome = runOutcome(run.results, after.all, gateAllowed);
    s.outcome = problems.length && outcome === "done" ? "partial" : outcome;
    const live = after.all.filter((l) => l.streak > 0);
    if (live.length) s.lessons = live.map(lessonLine).join(" | ").slice(0, 600);
    if (after.save.length) await insert("agent_lessons", after.save.map((l) => lessonToRow(userId, l)), { upsert: "user_id,step,kind", returning: false });
    for (const l of after.drop) await remove("agent_lessons", `user_id=${eq(userId)}&step=${eq(l.step)}&kind=${eq(l.kind)}`);
  } catch (e) {
    console.error("agents lesson file not saved", userId, String(e instanceof Error ? e.message : e).slice(0, 200));
  }
}
async function planGate(userId, action, used = 0) {
  try {
    return await rpc("plan_gate", { p_user: userId, p_action: action, p_used: used });
  } catch {
    return { allow: true, mao: true, brief: true, checklists: true, scout: true, zip_scans: null };
  }
}
async function runUser(p, deadline) {
  const s = {};
  const lessons = await loadLessons(p.id);
  const run = { s, plan: lessonPlan(lessons, /* @__PURE__ */ new Date()), results: [] };
  const gate = await planGate(p.id, "agents");
  if (gate.allow === false) {
    await closeRun(p.id, run, lessons, false);
    return s;
  }
  const markets = (p.markets ?? []).filter((z) => /^\d{5}$/.test(z)).slice(0, gate.zip_scans == null ? 10 : gate.zip_scans);
  const contacts = await select(`buyer_contacts?user_id=${eq(p.id)}&select=id,name,phone,email,zips,max_price,do_not_contact,opted_in`);
  const network = toNetwork(contacts);
  const left = () => deadline - Date.now();
  if (gate.scout !== false && markets.length && (!p.scout_ran_at || Date.now() - new Date(p.scout_ran_at).getTime() > 20 * HOUR2) && left() > 4e4) {
    await phase(run, "scout", async () => {
      const found = [];
      const seen = /* @__PURE__ */ new Set();
      let scanned = 0;
      for (const zip of markets) {
        if (left() < 4e4) break;
        for (const l of await scoutZip(zip, countyFetch(2e4))) {
          if (!seen.has(l.parcel_id)) {
            seen.add(l.parcel_id);
            found.push(l);
          }
        }
        scanned++;
      }
      const fresh = await insertNewLeads(found.map((l) => ({ ...l, user_id: p.id })));
      const land = fresh.filter((l) => l.market === "on").length;
      s.scout = fresh.length;
      await log(
        p.id,
        "scout",
        "scan",
        fresh.length ? `Scanned ${markets.join(", ")} and found ${fresh.length} new lead${fresh.length === 1 ? "" : "s"}${land ? ` (${fresh.length - land} off-market, ${land} land bank)` : ""}` : `Scanned ${markets.join(", ")}: no new leads since the last scan`
      );
      if (scanned === markets.length) await update("profiles", `id=${eq(p.id)}`, { scout_ran_at: (/* @__PURE__ */ new Date()).toISOString() });
    });
  }
  await phase(run, "analyst", async () => {
    let priced = 0, fits = 0, added = 0, misses = 0;
    const leads = await select(
      `leads?user_id=${eq(p.id)}&priced_at=is.null&status=in.(new,saved)&select=id,address,zip,parcel_id,owner_mailing&order=price_note.nullsfirst,score.desc,found_at.desc&limit=${run.plan.analyst.gentle ? Math.ceil(LEADS_PER_RUN / 2) : LEADS_PER_RUN}`
    );
    const box = boxFor(p);
    const shared = await sharedValues(leads.map((l) => l.parcel_id ?? ""));
    let reused = 0;
    const queue = [...leads].sort((x, y) => Number(shared.has(y.parcel_id ?? "")) - Number(shared.has(x.parcel_id ?? "")));
    const priceLead = async (l) => {
      try {
        const hit = l.parcel_id ? shared.get(l.parcel_id) : void 0;
        let v;
        let a = null;
        let lat, lng;
        if (hit) {
          reused++;
          if (hit.note || !toShared(hit)) {
            await update("leads", `id=${eq(l.id)}`, { priced_at: (/* @__PURE__ */ new Date()).toISOString(), price_note: hit.note ?? "Not enough renovated sales in this ZIP to price it" });
            return;
          }
          v = toShared(hit);
          lat = hit.lat;
          lng = hit.lng;
        } else {
          const r = await priceAddress(l.address, box, network, countyFetch(12e3), l.parcel_id, l.zip);
          misses = 0;
          await shareValue(l.parcel_id, r, { address: l.address });
          if ("note" in r) {
            await update("leads", `id=${eq(l.id)}`, { priced_at: (/* @__PURE__ */ new Date()).toISOString(), price_note: r.note });
            return;
          }
          a = r.a;
          v = sharedFromAnswer(a);
          lat = a.subject.lat ?? null;
          lng = a.subject.lng ?? null;
        }
        const o = offerFromShared(v, box);
        await update("leads", `id=${eq(l.id)}`, {
          arv_low: v.lowArv,
          arv_high: v.highArv,
          rehab: o.rehab,
          max_offer: o.maxOffer,
          sqft: v.sqft,
          comps: v.comps,
          buyers_nearby: v.buyersNearby,
          top_buyer: v.topBuyer,
          fits_box: o.fits,
          priced_at: (/* @__PURE__ */ new Date()).toISOString(),
          price_note: o.why
        });
        priced++;
        await log(p.id, "pricer", "price", o.line, { lead_id: l.id });
        if (o.fits && gate.mao !== false) {
          fits++;
          await log(p.id, "offer", "offer", `${l.address} fits your buy box: offer up to ${money4(o.maxOffer)}`, { lead_id: l.id });
          if (v.buyersNearby && v.topBuyer) {
            await log(p.id, "matchmaker", "match", `${v.buyersNearby} cash buyer${v.buyersNearby === 1 ? "" : "s"} bought near ${l.address}, led by ${v.topBuyer}`, { lead_id: l.id });
          }
        }
      } catch (e) {
        s.pricerError = String(e).slice(0, 200);
        misses++;
        await update("leads", `id=${eq(l.id)}`, { price_note: "The county didn't answer; Analyst will try again" }).catch(() => null);
      }
    };
    await Promise.all(
      // a lesson that keeps coming back makes Analyst ask the county for one house at a time
      Array.from({ length: run.plan.analyst.gentle ? 1 : PRICE_AT_ONCE }, async () => {
        while (queue.length && left() > 35e3 && misses < 4) await priceLead(queue.shift());
      })
    );
    if (left() > 3e4 && gate.mao !== false) {
      const fitting = await select(
        `leads?user_id=${eq(p.id)}&fits_box=is.true&status=in.(new,saved)&priced_at=not.is.null&max_offer=gt.0&select=id,address,zip,lat,lng,sqft,arv_low,arv_high,rehab,max_offer,score&order=score.desc&limit=200`
      );
      const addedToday = fitting.length ? (await select(`deal_events?user_id=${eq(p.id)}&agent=eq.offer&kind=eq.stage&created_at=gt.${new Date(Date.now() - 24 * HOUR2).toISOString()}&select=id`)).length : 0;
      for (const l of pickForPipeline(fitting, addedToday)) {
        if (left() < 25e3) break;
        const existing = await select(`deals?user_id=${eq(p.id)}&address=ilike.${encodeURIComponent(l.address.replace(/[%_*,()]/g, ""))}&select=id&order=created_at.desc&limit=1`);
        let dealId = existing[0]?.id ?? null;
        if (!dealId) {
          const [d] = await insert("deals", {
            user_id: p.id,
            address: l.address,
            zip: l.zip,
            lat: l.lat,
            lng: l.lng,
            sqft: l.sqft,
            arv_low: l.arv_low,
            arv_high: l.arv_high,
            rehab: l.rehab,
            rehab_level: DEFAULT_REPAIR_LEVEL,
            max_offer: l.max_offer,
            buyer_price: (l.max_offer ?? 0) + (box.mode === "homebuyer" ? 0 : box.minFee),
            stage: "lead",
            next_step: REACH_OWNER_STEP
          });
          dealId = d?.id ?? null;
          if (dealId) {
            added++;
            await log(p.id, "offer", "stage", `Added ${l.address} to your pipeline: fixed-up ${money4(l.arv_low ?? 0)}\u2013${money4(l.arv_high ?? l.arv_low ?? 0)}, offer up to ${money4(l.max_offer ?? 0)}`, { deal_id: dealId, lead_id: l.id });
          }
        }
        await update("leads", `id=${eq(l.id)}`, { status: "deal" });
      }
    }
    if (left() > 15e3) await rollOwnersTask(p.id);
    s.priced = priced;
    s.reused = reused;
    s.fits = fits;
    s.added = added;
  });
  await phase(run, "deals", async () => {
    const weekAgo = new Date(Date.now() - 7 * 24 * HOUR2).toISOString();
    const deals = await select(
      `deals?user_id=${eq(p.id)}&stage=in.${ACTIVE}&select=id,address,zip,stage,created_at,contract_path,max_offer,offer_price,contract_price,assignment_price,buyer_price,assigned_buyer,sqft,year_built,lat,lng,arv_low,arv_high,rehab,rehab_level,share_id,priced_at,has_comps:answer->valuation->lowArv&order=created_at.desc&limit=50`
    );
    let repriced = 0;
    const hourAgo = new Date(Date.now() - HOUR2).toISOString();
    const due = await select(
      `deals?user_id=${eq(p.id)}&stage=in.${ACTIVE}&or=(priced_at.is.null,priced_at.lt.${weekAgo},and(answer.is.null,priced_at.lt.${hourAgo}))&select=id,address,zip,stage,rehab,max_offer,rehab_level,arv_low,arv_high,priced_at,has_comps:answer->valuation->lowArv&order=priced_at.asc.nullsfirst&limit=${DEALS_PER_RUN}`
    );
    for (const d of due.slice(0, DEALS_PER_RUN)) {
      if (left() < 15e3) break;
      try {
        const r = await priceAddress(d.address, boxFor(p, d.rehab_level ?? DEFAULT_REPAIR_LEVEL), network, countyFetch(12e3));
        const now = (/* @__PURE__ */ new Date()).toISOString();
        if ("note" in r) {
          await update("deals", `id=${eq(d.id)}`, { priced_at: now });
          continue;
        }
        const a = r.a;
        const moved = d.arv_low != null && Math.abs(a.valuation.lowArv - d.arv_low) / d.arv_low >= 0.03;
        if (d.arv_low == null || moved) {
          await update("deals", `id=${eq(d.id)}`, { arv_low: a.valuation.lowArv, arv_high: a.valuation.highArv, rehab: a.offer.rehab, max_offer: a.offer.maxOffer, answer: a, priced_at: now });
          await log(
            p.id,
            "pricer",
            "price",
            d.arv_low == null ? `Priced ${d.address} from county sales: fixed-up ${money4(a.valuation.lowArv)}\u2013${money4(a.valuation.highArv)}, max offer ${money4(a.offer.maxOffer)}` : `New county sales moved ${d.address}: fixed-up value now ${money4(a.valuation.lowArv)}\u2013${money4(a.valuation.highArv)} (was ${money4(d.arv_low)}\u2013${money4(d.arv_high ?? d.arv_low)}), max offer ${money4(a.offer.maxOffer)}`,
            { deal_id: d.id }
          );
          repriced++;
        } else {
          await update("deals", `id=${eq(d.id)}`, d.has_comps != null ? { priced_at: now } : { answer: a, priced_at: now });
          if (REPRICE_STAGES.includes(d.stage) && savedOffer(d, p)?.maxOffer !== d.max_offer) {
            const evs = await select(`deal_events?deal_id=${eq(d.id)}&${encodeURI(APPROVAL_EVENTS)}`);
            const [fix] = repriceSaved([d], evs, p);
            if (fix) {
              await update("deals", `id=${eq(d.id)}`, { max_offer: fix.max_offer, buyer_price: fix.buyer_price });
              await log(p.id, "pricer", "note", `Max offer on ${d.address} brought in line with your buy box: ${money4(fix.max_offer)} (was ${money4(d.max_offer ?? 0)})`, { deal_id: d.id });
              repriced++;
            }
          }
        }
      } catch (e) {
        s.repriceError = String(e).slice(0, 200);
      }
    }
    s.repriced = repriced;
    const finished = await select(`deals?user_id=${eq(p.id)}&stage=in.(closed,dead)&select=id`);
    if (finished.length) await update("deal_events", `user_id=${eq(p.id)}&kind=eq.followup&done_at=is.null&deal_id=in.(${finished.map((d) => d.id).join(",")})`, { done_at: (/* @__PURE__ */ new Date()).toISOString() });
    const ids = deals.map((d) => d.id);
    const inList = `(${ids.join(",")})`;
    const [stageEvents, parties] = ids.length ? await Promise.all([
      select(`deal_events?deal_id=in.${inList}&kind=eq.stage&select=deal_id,created_at&order=created_at.desc`),
      select(`deal_parties?deal_id=in.${inList}&select=deal_id,role`)
    ]) : [[], []];
    const tasks = [];
    if (gate.checklists !== false) {
      for (const d of deals) {
        const stageAt = stageEvents.find((e) => e.deal_id === d.id)?.created_at ?? d.created_at;
        for (const t of dealTasks({
          id: d.id,
          address: d.address,
          stage: d.stage,
          stageAt,
          contractPath: d.contract_path,
          maxOffer: d.max_offer,
          offerPrice: d.offer_price,
          contractPrice: d.contract_price,
          assignmentPrice: d.assignment_price,
          assignedBuyer: d.assigned_buyer,
          partyRoles: parties.filter((x) => x.deal_id === d.id).map((x) => x.role),
          hasCampaign: false
        }))
          tasks.push({ ...t, deal_id: d.id });
      }
      tasks.push(...networkTasks(contacts));
      s.tasks = await addTasks(p.id, tasks);
    } else s.tasks = 0;
  });
  await phase(run, "envoy", async () => {
    let drafts = 0;
    const threads = await select(
      `sms_threads?user_id=${eq(p.id)}&opted_out=eq.false&unread=gt.0&select=id,user_id,name,deal_id,last_at,opted_out&order=last_at.desc&limit=5`
    );
    for (const t of threads) {
      if (left() < 1e4) break;
      const last = await select(`sms_messages?thread_id=${eq(t.id)}&status=neq.cancelled&select=direction,status&order=created_at.desc&limit=1`);
      if (last[0]?.direction === "in") {
        await makeDraft(t).catch(() => null);
        await log(p.id, "envoy", "draft", `Drafted a reply to ${t.name ?? "a contact"}. It's waiting for your OK in Messages.`, { deal_id: t.deal_id });
        drafts++;
      }
    }
    s.drafts = drafts;
  });
  await phase(run, "logger", async () => {
    const local = new Date((/* @__PURE__ */ new Date()).toLocaleString("en-US", { timeZone: "America/Detroit" }));
    const today = `${local.getFullYear()}-${String(local.getMonth() + 1).padStart(2, "0")}-${String(local.getDate()).padStart(2, "0")}`;
    if (gate.brief !== false && local.getHours() >= 6 && local.getHours() < 12 && p.brief_on !== today) {
      const since = new Date(Date.now() - 24 * HOUR2).toISOString();
      const recent = await select(`deal_events?user_id=${eq(p.id)}&created_at=gt.${since}&kind=neq.followup&select=agent,kind`);
      const counts = {};
      for (const e of recent) if (e.kind !== "brief") counts[e.agent] = (counts[e.agent] ?? 0) + 1;
      const newLeads = (await select(`leads?user_id=${eq(p.id)}&found_at=gt.${since}&select=id`)).length;
      const fitsToday = (await select(`leads?user_id=${eq(p.id)}&fits_box=eq.true&priced_at=gt.${since}&select=id`)).length;
      const end = /* @__PURE__ */ new Date();
      end.setUTCHours(23, 59, 59, 999);
      const due = (await select(`deal_events?user_id=${eq(p.id)}&kind=eq.followup&done_at=is.null&due_at=lte.${end.toISOString()}&select=id`)).length;
      const waiting = (await select(`sms_messages?user_id=${eq(p.id)}&status=eq.draft&select=id`)).length;
      await log(p.id, "logger", "brief", morningBrief(counts, newLeads, fitsToday, due, waiting));
      await update("profiles", `id=${eq(p.id)}`, { brief_on: today });
      s.brief = 1;
    }
  });
  await closeRun(p.id, run, lessons);
  return s;
}
var PROFILE_COLS = "id,markets,strategy,mode,buyer_percent_of_arv,min_fee,price_min,price_max,max_budget,sqft_min,sqft_max,year_built_min,rehab_light,rehab_medium,rehab_heavy,scout_ran_at,brief_on";
async function runOne(p, deadline) {
  const [run] = await insert("agent_runs", { user_id: p.id });
  try {
    const summary = await runUser(p, deadline);
    await update("agent_runs", `id=eq.${run.id}`, { finished_at: (/* @__PURE__ */ new Date()).toISOString(), summary });
    const n = (k2) => Number(summary[k2] ?? 0) || 0;
    return { scout: n("scout"), priced: n("priced"), reused: n("reused"), fits: n("fits"), added: n("added"), repriced: n("repriced"), tasks: n("tasks"), drafts: n("drafts"), brief: n("brief") };
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    console.error("agents run failed", p.id, msg);
    await update("agent_runs", `id=eq.${run.id}`, { finished_at: (/* @__PURE__ */ new Date()).toISOString(), error: msg.slice(0, 500) }).catch(() => null);
    return { error: "failed" };
  }
}
async function handle(req) {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  let b = {};
  try {
    b = await req.json();
  } catch {
    return json({ error: "Send JSON." }, 400);
  }
  const deadline = Date.now() + TICK_BUDGET_MS;
  try {
    if (b.action === "tick") {
      if (!await fromCron(req)) return json({ error: "Not allowed." }, 403);
      const users = await rpc("agents_due", { n: USERS_PER_TICK });
      const key = env("SUPABASE_SERVICE_ROLE_KEY");
      const results = await Promise.allSettled(
        users.map(async (u) => {
          await update("profiles", `id=${eq(u.id)}`, { agents_ran_at: (/* @__PURE__ */ new Date()).toISOString() });
          const r = await fetch(`${env("SUPABASE_URL")}/functions/v1/agents`, {
            method: "POST",
            headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
            body: JSON.stringify({ action: "user", id: u.id }),
            signal: AbortSignal.timeout(14e4)
          });
          return r.status;
        })
      );
      return json({ ran: users.length, ok: results.filter((r) => r.status === "fulfilled" && r.value === 200).length });
    }
    if (b.action === "values") {
      if (!await fromCron(req)) return json({ error: "Not allowed." }, 403);
      return json(await valueParcels(deadline));
    }
    if (b.action === "user") {
      if ((req.headers.get("Authorization") ?? "") !== `Bearer ${env("SUPABASE_SERVICE_ROLE_KEY")}`) return json({ error: "Not allowed." }, 403);
      const [p] = await select(`profiles?id=${eq(String(b.id ?? ""))}&select=${PROFILE_COLS}`);
      if (!p) return json({ error: "No such account." }, 404);
      if (!await hasAccess(p.id)) return json({ skipped: "no access" });
      return json(await runOne(p, deadline));
    }
    if (b.action === "run") {
      const who = await deskIdFrom(req);
      if (!who) return json({ error: "Sign in again to run your agents." }, 401);
      const viewOnly = viewerRefusal(who);
      if (viewOnly) return viewOnly;
      const userId = who.deskId;
      const [p] = await select(`profiles?id=${eq(userId)}&select=${PROFILE_COLS}`);
      if (!p) return json({ error: "Finish setting up your account first." }, 400);
      if (!await hasAccess(p.id)) return json({ error: NO_ACCESS });
      const [lastRun] = await select(`agent_runs?user_id=${eq(p.id)}&select=started_at,finished_at&order=started_at.desc&limit=1`);
      const since = lastRun ? Date.now() - new Date(lastRun.started_at).getTime() : Infinity;
      if (since < 12e4 || lastRun && !lastRun.finished_at && since < 18e4) {
        return json({ busy: true, error: lastRun && !lastRun.finished_at ? "Your agents are working right now. Their results show up in the log as they land." : "Your agents just ran. Give them a couple of minutes." });
      }
      await update("profiles", `id=${eq(p.id)}`, { agents_ran_at: (/* @__PURE__ */ new Date()).toISOString() });
      return json(await runOne(p, deadline));
    }
    return json({ error: "Unknown action." }, 400);
  } catch (e) {
    console.error("agents failed", e instanceof Error ? e.message : String(e));
    return json({ error: "Your agents hit a snag. They'll try again shortly." }, 500);
  }
}

// supabase/functions/agents/entry.ts
globalThis.Deno.serve(handle);
