// packages/engine/src/priceIndex.ts
var monthIndex = (iso3, start) => {
  const [y, m] = iso3.split("-").map(Number);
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
function isoMonthsBefore(iso3, months) {
  const d = /* @__PURE__ */ new Date(`${iso3.slice(0, 10)}T00:00:00Z`);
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

// packages/engine/src/investorPrice.ts
var INVESTOR_PRICE = {
  /** Company purchases that price the house; fewer than `min` and there is no number. */
  k: 8,
  min: 5,
  maxMiles: 1,
  monthsBack: 12,
  /** Below this a recorded price is a token amount or a shell. */
  floor: 1e4
};
var roundTo2 = (n, step = 1e3) => Math.round(n / step) * step;
function investorPurchases(subject, sales, before) {
  const perDeed = /* @__PURE__ */ new Map();
  const deed = (s) => `${s.saleDate}|${s.price}`;
  const house2 = (s) => s.parcelId ?? `${s.address}|${s.zip}`;
  for (const s of sales) (perDeed.get(deed(s)) ?? perDeed.set(deed(s), /* @__PURE__ */ new Set()).get(deed(s))).add(house2(s));
  const newest = before ?? sales.reduce((d, s) => s.saleDate > d ? s.saleDate : d, "");
  if (!newest) return [];
  const back = /* @__PURE__ */ new Date(`${newest.slice(0, 10)}T00:00:00Z`);
  back.setUTCMonth(back.getUTCMonth() - INVESTOR_PRICE.monthsBack);
  const from = back.toISOString().slice(0, 10);
  const seen = /* @__PURE__ */ new Set();
  return sales.filter((s) => s.armsLength && s.price >= INVESTOR_PRICE.floor && pricePerSqft(s) !== null && s.saleDate >= from && (!before || s.saleDate < before)).filter((s) => isBusiness(s.buyer) && !NOT_INVESTORS.test(s.buyer) && perDeed.get(deed(s)).size === 1).filter((s) => {
    const k = `${house2(s)}|${deed(s)}`;
    return !seen.has(k) && !!seen.add(k);
  }).map((s) => ({ ...s, miles: milesFrom(subject, s) })).filter((s) => s.miles !== null && s.miles <= INVESTOR_PRICE.maxMiles).sort((a, b) => a.miles - b.miles || b.saleDate.localeCompare(a.saleDate)).slice(0, INVESTOR_PRICE.k);
}
function investorPrice(subject, sales, before) {
  if (!(subject.sqft > 0)) return null;
  const comps = investorPurchases(subject, sales, before);
  if (comps.length < INVESTOR_PRICE.min) return null;
  const sized = comps.map((s) => pricePerSqft(s) * Math.pow(s.sqft / subject.sqft, VALUE_DEFAULTS.sizeElasticity) * subject.sqft).sort((a, b) => a - b);
  const m = Math.floor(sized.length / 2);
  const middle = sized.length % 2 ? sized[m] : (sized[m - 1] + sized[m]) / 2;
  return { price: roundTo2(middle), low: roundTo2(sized[0]), high: roundTo2(sized[sized.length - 1]), comps: comps.map(({ facts: _facts, ...s }) => s) };
}

// packages/engine/src/agents.ts
var money = (n) => "$" + Math.round(n).toLocaleString("en-US");
function fitsBuyBox(n, box) {
  const max = n.maxOffer;
  if (max <= 0 && box.mediumPerSqft && box.rehabPerSqft && n.lowArv != null && n.rehab) {
    const mid = maxOffer(n.lowArv, roundDown(n.rehab * box.mediumPerSqft / box.rehabPerSqft, 500), box).maxOffer;
    if (mid > 0) {
      const rest = fitsBuyBox({ maxOffer: mid, comps: n.comps, sqft: n.sqft, yearBuilt: n.yearBuilt }, box);
      return rest.fits ? { fits: true, why: `See it first: nothing left if it needs a full gut, about ${money(mid)} with medium repairs` } : rest;
    }
  }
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
    rehabLevel: level,
    ...level === "heavy" && mode !== "homebuyer" ? { mediumPerSqft: rates.medium } : {}
  };
}
function analystVerdict(n) {
  if (n.comps == null && n.maxOffer != null) return { verdict: "VERIFY", why: "The county sales behind this value aren't attached yet" };
  const comps = n.comps ?? 0;
  if (!comps) return { verdict: "VERIFY", why: "No renovated county sales to value it from yet" };
  if (n.maxOffer != null && n.maxOffer <= 0 && (n.ifMedium ?? 0) > 0)
    return { verdict: "VERIFY", why: `Nothing left to offer if it needs a full gut, about ${money(n.ifMedium)} with medium repairs` };
  if (n.maxOffer != null && n.maxOffer <= 0) return { verdict: "PASS", why: "Repairs eat the whole value at your numbers" };
  if (comps < 3) return { verdict: "VERIFY", why: `Only ${comps} renovated county sale${comps === 1 ? "" : "s"} nearby; walk it or get photos before you offer` };
  if (n.spread != null && n.spread > VALUE_DEFAULTS.maxSpread)
    return { verdict: "VERIFY", why: `The ${comps} nearby renovated sales disagree (the top quarter sold for ${n.spread.toFixed(1)}x the bottom quarter per sq ft); walk it or get photos before you offer` };
  return { verdict: "GO", why: `${comps} renovated county sales back the value` };
}
function missReason(why) {
  if (/under your .* minimum/.test(why) && /Max offer/.test(why)) return "Max offer under your lowest price";
  if (/over your .* limit/.test(why)) return "Max offer over your highest price";
  if (/sq ft is under/.test(why)) return "Smaller than your minimum size";
  if (/sq ft is over/.test(why)) return "Bigger than your maximum size";
  if (/^Built in/.test(why)) return "Older than your oldest year";
  if (/your fee eat the whole/.test(why)) return "Repairs leave no room for your fee";
  if (/eat the whole margin/.test(why)) return "Repairs leave no room at your MAO %";
  if (/Too few/.test(why)) return "Too few sales nearby to value";
  if (/single-family/.test(why)) return "Larger than a single-family house";
  if (/Repairs eat the whole value/.test(why)) return "Repairs eat the whole value";
  if (!why) return "Not enough information";
  return why.length > 120 ? "Other" : why;
}
function repairsAt(h, box) {
  if (!h.sqft || !h.year_built || !box.rehabPerSqft) return null;
  return estimateRehab({ address: "", zip: "", sqft: h.sqft, yearBuilt: h.year_built }, box.rehabPerSqft);
}
function staleRepairs(rows, p) {
  const box = boxFromProfile(p);
  return rows.filter((l) => l.sqft && l.rehab != null && ![1900, 2e3].some((y) => repairsAt({ sqft: l.sqft, year_built: y }, box) === l.rehab));
}
function scoreBuyBox(rows, p) {
  const box = boxFromProfile(p);
  const scored = rows.map((l) => {
    const rehab = repairsAt(l, box) ?? l.rehab;
    const mo = maxOffer(l.arv_low, rehab ?? 0, box).maxOffer;
    const v = fitsBuyBox({ maxOffer: mo, comps: l.comps ?? 0, sqft: l.sqft ?? 0, yearBuilt: l.year_built, lowArv: l.arv_low, rehab }, box);
    return { id: l.id, rehab, max_offer: mo, fits_box: v.fits, price_note: v.why, before: l };
  });
  const fit = scored.filter((x) => x.fits_box);
  const offers = fit.map((x) => x.max_offer).filter((x) => x > 0).sort((a, b) => a - b);
  const m = /* @__PURE__ */ new Map();
  for (const x of scored) if (!x.fits_box) m.set(missReason(x.price_note), (m.get(missReason(x.price_note)) ?? 0) + 1);
  return {
    total: scored.length,
    fit: fit.length,
    typical: offers.length ? offers[Math.floor(offers.length / 2)] : null,
    misses: [...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3),
    changed: scored.filter((x) => x.rehab !== x.before.rehab || x.max_offer !== x.before.max_offer || x.fits_box !== x.before.fits_box || x.price_note !== x.before.price_note).map(({ id, rehab, max_offer, fits_box, price_note }) => ({ id, rehab, max_offer, fits_box, price_note }))
  };
}

// packages/engine/src/access.ts
function signedInUserId(claims) {
  if (!claims) return null;
  if (claims.role !== "authenticated") return null;
  const sub = (claims.sub ?? "").trim();
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(sub)) return null;
  return sub;
}

// packages/engine/src/bulk.ts
function bulkResult(a) {
  const comps = a.valuation.renovatedComps.length;
  const v = analystVerdict({ comps, maxOffer: a.offer.maxOffer, spread: a.valuation.spread ?? null });
  return {
    address: a.subject.address,
    zip: a.subject.zip,
    sqft: a.subject.sqft,
    lowArv: a.valuation.lowArv,
    highArv: a.valuation.highArv,
    rehab: a.offer.rehab,
    maxOffer: a.offer.maxOffer,
    fee: a.offer.fee ?? 0,
    comps,
    verdict: v.verdict,
    why: v.why,
    buyersNearby: a.buyers.filter((b) => (b.purchasesWithinMile ?? b.purchasesNearby) > 0).length
  };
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
var clean = (s) => (s ?? "").toUpperCase().replace(/[^A-Z0-9 ]/g, " ").replace(/\s+/g, " ").trim();

// packages/engine/src/marketLeads.ts
var NO_OWNER_NAME = "Owner name not published";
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

// packages/engine/src/sources/illinois.ts
var ILLINOIS_SOURCES = {
  mydec: "https://data.illinois.gov/resource/it54-y4c6.json",
  lakeParcels: "https://services3.arcgis.com/HESxeTbDliKKvec2/arcgis/rest/services/OpenData_ParcelPolygons/FeatureServer/1/query",
  winnebagoParcels: "https://rockgis.rockfordil.gov/arcgissvr/rest/services/Parcel_Ownership/FeatureServer/0/query"
};
var clean2 = (v) => String(v ?? "").replace(/\s+/g, " ").trim();
var num = (v) => {
  const n = Number(String(v ?? "").replace(/[$,]/g, ""));
  return Number.isFinite(n) && n > 0 ? n : null;
};
var zip5 = (v) => {
  const d = clean2(v).replace(/\D/g, "");
  return d.length >= 5 ? d.slice(0, 5) : "";
};
var iso = (v) => {
  const s = clean2(v);
  if (!s) return null;
  const t = Date.parse(s);
  return Number.isFinite(t) ? new Date(t).toISOString().slice(0, 10) : null;
};
var flag = (v) => v === true || /^(true|t|y|yes|1|x)$/i.test(clean2(v));
function pick(a, names) {
  const lower = new Map(Object.keys(a).map((k) => [k.toLowerCase(), k]));
  for (const n of names) {
    const k = lower.get(n.toLowerCase());
    if (k != null && clean2(a[k]) !== "") return a[k];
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
    if (clean2(r.status) && !/deed recorded/i.test(clean2(r.status))) continue;
    const doc = clean2(r.document_number) || clean2(r.declaration_id);
    if (!doc) continue;
    const prev = byDoc.get(doc);
    if (!prev || Number(clean2(r.declaration_id)) > Number(clean2(prev.declaration_id))) byDoc.set(doc, r);
  }
  const out = [];
  for (const r of byDoc.values()) {
    const use = clean2(lineKey(r, "line_8_current_use")).toUpperCase().slice(0, 1);
    if (!use) continue;
    const date = iso(r.date_recorded) ?? iso(lineKey(r, "line_4_instrument_date"));
    const price = num(lineKey(r, "line_13_net_consideration")) ?? num(lineKey(r, "line_11_full_consideration"));
    if (!date || !price) continue;
    const parcels = num(lineKey(r, "line_2_total_parcels")) ?? 1;
    const conditions = mydecConditions(r);
    const res = lineKey(r, "line_6_principal_residence");
    out.push({
      address: clean2(pick(r, ["line_1_street", "line_1_street_address", "address"])),
      zip: zip5(pick(r, ["line_1_zip_code", "line_1_zip", "zip"])),
      saleDate: date,
      price,
      sqft: null,
      buyer: clean2(pick(r, ["step_4_buyer_name", "buyer_name", "buyer_organization", "grantee_name"])),
      seller: clean2(pick(r, ["step_4_seller_name", "seller_name", "seller_organization", "grantor_name"])),
      armsLength: conditions.length === 0 && parcels <= 1 && price >= 1e4,
      condition: flag(lineKey(r, "line_9_major_remodeling")) || flag(lineKey(r, "line_9_new_construction")) ? "renovated" : "unknown",
      parcelId: clean2(pick(r, ["line_1_primary_pin", "primary_pin", "pin"])).replace(/\D/g, "") || void 0,
      county: clean2(pick(r, ["line_1_county", "county"])),
      documentNumber: clean2(r.document_number),
      parcels,
      use,
      buyerHome: res == null || clean2(res) === "" ? null : flag(res),
      remodeled: flag(lineKey(r, "line_9_major_remodeling")) || flag(lineKey(r, "line_9_new_construction")),
      conditions,
      distress: conditions.some((c) => DISTRESS_LINES.includes(c))
    });
  }
  return out;
}
var mydecHomeSales = (rows) => mydecToSales(rows).filter((s) => MYDEC_HOME_USES.has(s.use));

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
function repairsNow(d, p) {
  if (d.repair_bid != null) return d.repair_bid;
  const level = d.rehab_level === "light" || d.rehab_level === "medium" ? d.rehab_level : "heavy";
  return repairsAt(d, boxFromProfile(p, level)) ?? d.rehab;
}
function repriceSaved(deals, events, p) {
  const byDeal = /* @__PURE__ */ new Map();
  for (const e of events) if (e.deal_id) byDeal.set(e.deal_id, [...byDeal.get(e.deal_id) ?? [], e]);
  const out = [];
  for (const d of deals) {
    const rehab = repairsNow(d, p);
    const o = savedOffer({ arv_low: d.arv_low, rehab }, p);
    const same = rehab === d.rehab;
    if (!o || same && o.maxOffer === d.max_offer || currentApproval(byDeal.get(d.id) ?? [])) continue;
    out.push({ id: d.id, ...same || rehab == null ? {} : { rehab }, max_offer: o.maxOffer, buyer_price: o.maxOffer + o.fee });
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
function townReadings(input) {
  const line = readAddress(input).line, w = line.split(" ");
  const after = words(input.split(",").slice(1).join(" ")).join(" ");
  if (after) return [{ street: line, city: after }];
  const cut = dropCity(w);
  if (cut.length < w.length) return [{ street: cut.join(" "), city: w.slice(cut.length).join(" ") }];
  if (suffixAt(w) > 0) return [{ street: line, city: "" }];
  const start = DIRECTION[w[1]] ? 3 : 2;
  return [{ street: line, city: "" }, ...w.slice(start, start + 3).map((_, i) => ({ street: w.slice(0, start + i).join(" "), city: w.slice(start + i).join(" ") }))];
}
var town = (s) => words(s).map((x) => WORD[x] ?? x).join("").replace(/[^A-Z]/g, "");
var sameTown = (a, b) => !!a && !!b && town(a) === town(b);
var CITY = { DETROIT: "detroit", CHICAGO: "cook", PHILADELPHIA: "philadelphia", PHILLY: "philadelphia", CLEVELAND: "cuyahoga" };
var PLACE = { detroit: "Detroit, MI", cook: "Chicago, IL", philadelphia: "Philadelphia, PA", cuyahoga: "Cuyahoga County, OH" };
var placeName = (market) => PLACE[market] ?? "";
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
  const city2 = CITY[w[w.length - 1]];
  if (city2 && w.length > 2 && hasStreet(w.slice(0, -1)) && (sawState || w[w.length - 1] === "DETROIT" || SUFFIX[w[w.length - 2]] || loose)) {
    market = market ?? city2;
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
var streetOf = (address) => {
  const n = streetWords(address).length;
  const back = numberFirst(address.trim().split(/\s+/));
  if (back) return back.join(" ");
  return address.split(",")[0].trim().split(/\s+/).slice(0, n).join(" ");
};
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
function matchScore(typed, house2) {
  if (!typed.number) {
    const t = typed.line, h = words(house2.address.split(",")[0]).join(" ");
    if (t.length < 4 || /^\d/.test(h) || !h.startsWith(t)) return 0;
    return Math.max(0, (h === t ? 100 : 70) - (typed.zip && house2.zip && typed.zip !== house2.zip.slice(0, 5) ? 25 : 0));
  }
  const a = keyOf(typed.line, typed.unit), b = keyOf(house2.address);
  const lead2 = (x) => x.split("-")[0];
  if (lead2(a.number) !== lead2(b.number) || a.number.includes("-") && b.number.includes("-") && a.number !== b.number || !b.name.length) return 0;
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
  if (typed.zip && house2.zip && typed.zip !== house2.zip.slice(0, 5)) s -= 25;
  return Math.max(0, s);
}
var sameHouse = (h) => {
  const k = keyOf(h.address);
  return k.name.length && /^\d/.test(k.number) ? `${k.number}|${k.dir}|${k.name.join(" ")}|${k.suffix}|${k.unit}|${h.zip.slice(0, 5)}` : `${h.address}|${h.zip}`;
};
function rankHouses(typed, houses, max = 6, near2 = []) {
  const seen = /* @__PURE__ */ new Set();
  const mine = new Set(near2);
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
var houseLine = (h) => h.zip ? `${h.address}, ${h.zip}` : h.address;
var canSuggest = (t) => t.number ? t.line.split(" ").slice(1).join("").length >= 2 : t.line.replace(/\W/g, "").length >= 4;
var SPELLED = { ST: ["ST", "SAINT"], MT: ["MT", "MOUNT"], FT: ["FT", "FORT"] };
function addressKeys(t) {
  if (!t.number) return { exact: canSuggest(t) ? [t.line] : [], loose: [] };
  const k = keyOf(t.line), n = k.number.split("-")[0];
  if (!k.name.length) return { exact: [], loose: [] };
  const [head, ...rest] = k.name;
  const number = /^\d+$/.test(head);
  const ends = (x) => x % 100 > 10 && x % 100 < 14 ? "TH" : ["TH", "ST", "ND", "RD"][x % 10] ?? "TH";
  const heads = SPELLED[head] ?? (number ? [`${head}${ends(Number(head))}`, `0${head}${ends(Number(head))}`, `${head} `, ...Object.keys(WORD).filter((w) => WORD[w] === head)] : [head]);
  const exact = heads.map((h) => [n, h, ...number ? [] : rest].join(" "));
  if (k.dir && SUFFIX[head]) for (const d of Object.keys(DIRECTION).filter((x) => DIRECTION[x] === k.dir)) exact.push(`${n} ${d} ${head}`);
  return { exact, loose: number ? [`${n} ${head}`] : head.length < 2 ? [] : [`${n} ${head.slice(0, 2)}`] };
}
var numberForms = (n) => [.../* @__PURE__ */ new Set([n, n.padStart(5, "0")])];

// packages/engine/src/sources/fulton.ts
var FULTON_BUILDINGS = "https://services1.arcgis.com/AQDHTHDrZzfsFsB5/arcgis/rest/services/Structure_Footprints/FeatureServer/0/query";
var FULTON_ZIPS = ["30004", "30005", "30009", "30022", "30075", "30076", "30097", "30213", "30268", "30291", "30296", "30305", "30308", "30309", "30310", "30311", "30312", "30314", "30315", "30318", "30327", "30328", "30331", "30337", "30342", "30344", "30349", "30350", "30354"];
function fultonParcelId(raw) {
  const s = raw.replace(/\s+/g, "").toUpperCase();
  const m = s.match(/^(\d\d)(F?)(.+)$/);
  if (!m) return raw.trim();
  const ll = m[3].match(/^(\d{4})(LL\d+)$/);
  return `${m[1]}${m[2] || " "}${ll ? `${ll[1]}  ${ll[2]}` : m[3]}`;
}
var FULTON_PER_AREA = { 1: 1, 2: 2.38 };
function fultonSize(rows) {
  const real = rows.filter((r) => Number(r.AreaSqFt) > 0);
  const k = real.length === 1 ? FULTON_PER_AREA[Number(real[0].Stories)] : void 0;
  if (!k) return null;
  const sqft = Math.round(Number(real[0].AreaSqFt) * k), year = Number(real[0].YearBuilt);
  return sqft >= 400 && sqft <= 1e4 ? { sqft, yearBuilt: year > 1700 ? year : null } : null;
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
var marketById = (id) => MARKETS.find((m) => m.id === id) ?? null;
var valueOptionsFor = (marketId) => marketId ? marketById(marketId)?.value ?? {} : {};

// packages/engine/src/countyRecord.ts
var num2 = (v) => Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v) : null;
var text = (v) => typeof v === "string" && v.trim() ? v.trim() : null;
var NOT_NAMED = /not published|no owner name/i;
var plain = (k) => k ? k.toLowerCase().replace(/-/g, ", ").replace(/^./, (c) => c.toUpperCase()) : null;
function whyNoValue(zip, state) {
  const c = coverageFor(zip || "00000");
  const st = c.state ?? state;
  const base2 = zip ? c.why.replace(/\s*(Until then, )?VERIFY[^.]*\.\s*$/, "").replace(/ isn't mapped yet \(Atlas adds a state a night\)\.?$/, "'s sale prices aren't loaded yet.") : "";
  return base2 || `${st ?? "This area"}'s sale prices aren't loaded yet.`;
}
var place = (d) => num2(d.lat) && Number.isFinite(Number(d.lng)) && Number(d.lng) !== 0 ? { lat: Number(d.lat), lng: Number(d.lng) } : null;
function recordFromParcel(row, today = /* @__PURE__ */ new Date()) {
  const d = row.data, zip = (row.zip ?? "").slice(0, 5), state = text(d.marketState) ?? stateForZip(zip);
  const owner = text(row.owner), mailing = text(d.mailing), saleDate = text(d.lastSaleDate);
  return {
    ref: `p|${row.market}|${row.parcel_id}`,
    address: streetOf(text(d.address) ?? ""),
    zip,
    state,
    parcelId: row.parcel_id,
    owner: owner && !NOT_NAMED.test(owner) ? owner : null,
    mailing,
    signals: marketParcelSignals({ parcelId: row.parcel_id, address: text(d.address) ?? "", zip, owner, mailing, ownerState: text(d.ownerState), propertyClass: row.use_kind, marketState: state, lastSaleDate: saleDate, lat: null, lng: null }, today),
    kind: plain(text(row.use_kind) ?? text(d.propertyClass)),
    yearBuilt: num2(row.year_built ?? d.yearBuilt),
    sqft: num2(d.livingSqft),
    beds: num2(d.beds),
    baths: num2(d.baths),
    acres: num2(d.acres),
    countyValue: num2(d.marketValue),
    countyValueSource: text(d.marketValueSource),
    lastSale: saleDate ? { date: saleDate.slice(0, 10), price: num2(d.lastSalePrice), buyer: null } : null,
    location: place(d),
    asOf: row.source_as_of,
    why: whyNoValue(zip, state)
  };
}
function recordFromAddress(a) {
  return {
    ref: `a|${a.zip}|${a.address}`,
    address: a.address,
    zip: a.zip,
    state: a.state,
    parcelId: null,
    owner: null,
    mailing: null,
    signals: [],
    kind: a.building?.use ?? null,
    yearBuilt: null,
    sqft: null,
    beds: null,
    baths: null,
    acres: null,
    countyValue: null,
    countyValueSource: null,
    lastSale: null,
    location: { lat: a.lat, lng: a.lng },
    asOf: null,
    why: whyNoValue(a.zip, a.state),
    city: a.city,
    county: a.county,
    building: a.building,
    confirmedBy: a.confirmedBy
  };
}
function recordFromDeal(row, address, n, state) {
  const zip = (row.zip ?? "").slice(0, 5), st = state ?? stateForZip(zip);
  const many = Array.isArray(row.data.addresses) && row.data.addresses.length > 1;
  return {
    ref: `d|${row.market}|${row.deal_key}|${n}`,
    address: streetOf(address),
    zip,
    state: st,
    parcelId: null,
    owner: null,
    mailing: null,
    signals: [],
    kind: plain(text(row.data.propertyClass)),
    yearBuilt: null,
    sqft: null,
    beds: null,
    baths: null,
    acres: null,
    countyValue: null,
    countyValueSource: null,
    lastSale: { date: String(row.sale_date).slice(0, 10), price: many ? null : num2(row.price), buyer: text(row.buyer) },
    location: many ? null : place(row.data),
    asOf: row.source_as_of,
    why: whyNoValue(zip, st)
  };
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
  return { subject, valuation, offer, buyers, network, investor: investorPrice(subject, sales) };
}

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
function nearbySalesQueryUrl(lat, lng, sinceIso2, miles2 = 1) {
  const p = new URLSearchParams({
    where: `sale_date>=DATE '${sinceIso2}'`,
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
  const safe3 = normalized.replace(/'/g, "''");
  const p = new URLSearchParams({
    where: exact ? `address='${safe3}'` : `address LIKE '${safe3}%'`,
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
  const house2 = pickHouse(typed, await detroitHousesAt(typed.number, fetchImpl));
  return house2?.parcelId ? findDetroitParcelById(house2.parcelId, fetchImpl) : null;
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
    f: "json",
    q: fromIso.slice(0, 7)
    // the city ignores it; `county_cache` drops dates from its keys, so without it every quarter shares one saved answer
  });
  return `${DETROIT.sales}?${p}`;
}
function nearbySalesPageUrl(lat, lng, fromIso, toIso, offset = 0, miles2 = 1) {
  const u = new URL(nearbySalesQueryUrl(lat, lng, fromIso, miles2));
  u.searchParams.set("where", `sale_date>=DATE '${fromIso}' AND sale_date<DATE '${toIso}'`);
  u.searchParams.set("orderByFields", "sale_date,parcel_id");
  u.searchParams.set("resultOffset", String(offset));
  u.searchParams.set("q", fromIso.slice(0, 7));
  return u.toString();
}
function salesQuarters(sinceIso2, today) {
  const out = [];
  const s = /* @__PURE__ */ new Date(`${sinceIso2}T00:00:00Z`);
  let y = s.getUTCFullYear(), q = Math.floor(s.getUTCMonth() / 3);
  const iso3 = (yy, m) => `${yy + Math.floor(m / 12)}-${String(m % 12 + 1).padStart(2, "0")}-01`;
  const end = today.toISOString().slice(0, 10);
  while (iso3(y, q * 3) <= end) {
    out.push({ from: out.length ? iso3(y, q * 3) : sinceIso2, to: iso3(y, q * 3 + 3) });
    if (++q === 4) {
      q = 0;
      y++;
    }
  }
  return out;
}
async function fetchDetroitSales(zip, today = /* @__PURE__ */ new Date(), fetchImpl = fetch, near2, months = SALES_MONTHS) {
  const since = new Date(today);
  since.setUTCMonth(since.getUTCMonth() - months);
  const sinceIso2 = isoDate(since.getTime());
  const pages3 = async (url) => {
    const rows2 = [];
    for (let page = 0; page < 20; page++) {
      const b = await getJson(url(rows2.length), fetchImpl);
      if (!b.features) throw new Error("Detroit sales service returned no rows");
      rows2.push(...b.features.map((f) => f.attributes));
      if (!b.exceededTransferLimit || b.features.length === 0) break;
    }
    return rows2;
  };
  const quarters2 = salesQuarters(sinceIso2, today);
  const [zipRows, nearRows] = await Promise.all([
    Promise.all(quarters2.map((q) => pages3((o) => salesPageUrl(zip, q.from, q.to, o)))).then((r) => r.flat()),
    // sales within a mile across ZIP lines, also a quarter at a time; a slow or failed quarter only drops those
    near2 ? Promise.all(quarters2.map((q) => pages3((o) => nearbySalesPageUrl(near2.lat, near2.lng, q.from, q.to, o)).catch(() => []))).then((r) => r.flat()) : Promise.resolve([])
  ]);
  const rows = [...zipRows, ...nearRows];
  const ids2 = [...new Set(rows.map((r) => r.parcel_id))];
  const floorArea = {};
  const facts2 = /* @__PURE__ */ new Map();
  const batches = [];
  for (let i = 0; i < ids2.length; i += 100) batches.push(ids2.slice(i, i + 100));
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
          facts2.set(f.attributes.parcel_id, detroitFacts(f.attributes));
        }
      }
    })
  );
  return toSales(rows, floorArea).map((s) => s.parcelId && facts2.has(s.parcelId) ? { ...s, facts: facts2.get(s.parcelId) } : s);
}
var PARCEL_COPY_FIELDS = "ObjectId,parcel_id,address,zip_code,total_floor_area,year_built,total_square_footage,total_acreage,frontage,depth,building_style";
var COPY_PAGE = 1e3;
function parcelCopyUrl(after) {
  const p = new URLSearchParams({
    where: `ObjectId BETWEEN ${after + 1} AND ${after + COPY_PAGE}`,
    outFields: PARCEL_COPY_FIELDS,
    returnGeometry: "false",
    returnCentroid: "true",
    outSR: "4326",
    resultRecordCount: String(COPY_PAGE),
    f: "json"
  });
  return `${DETROIT.parcels}?${p}`;
}
function parcelTotalsUrl() {
  const stat = (statisticType, outStatisticFieldName) => ({ statisticType, onStatisticField: "ObjectId", outStatisticFieldName });
  return `${DETROIT.parcels}?${new URLSearchParams({ where: "1=1", outStatistics: JSON.stringify([stat("max", "top"), stat("count", "total")]), f: "json" })}`;
}
function parcelCopyRow(f) {
  const a = f.attributes, facts2 = detroitFacts(a);
  return {
    parcel_id: a.parcel_id,
    address: (a.address ?? "").trim(),
    zip: a.zip_code ? String(a.zip_code) : null,
    sqft: a.total_floor_area && a.total_floor_area > 0 ? Math.round(a.total_floor_area) : null,
    year_built: a.year_built && a.year_built > 0 ? a.year_built : null,
    lot_sqft: facts2.lotSqft ?? null,
    style: facts2.style ?? null,
    lat: f.centroid?.y ?? null,
    lng: f.centroid?.x ?? null
  };
}
function salesCopyMonths(today, months = SALES_MONTHS + 1) {
  return Array.from({ length: months + 1 }, (_, i) => new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() - months + i, 1)).toISOString().slice(0, 10));
}
var monthAfter = (first) => {
  const d = /* @__PURE__ */ new Date(`${first}T00:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() + 1);
  return d.toISOString().slice(0, 10);
};
function salesCopyUrl(month, offset) {
  const p = new URLSearchParams({
    where: `sale_date>=DATE '${month}' AND sale_date<DATE '${monthAfter(month)}'`,
    outFields: "sale_id,parcel_id,address,sale_date,amt_sale_price,grantor,grantee,term_of_sale,property_class_description,zip_code,latitude,longitude",
    returnGeometry: "false",
    orderByFields: "sale_date,sale_id",
    resultRecordCount: String(COPY_PAGE),
    resultOffset: String(offset),
    f: "json"
  });
  return `${DETROIT.sales}?${p}`;
}
function salesTotalUrl(from, last) {
  return `${DETROIT.sales}?${new URLSearchParams({ where: `sale_date>=DATE '${from}' AND sale_date<DATE '${monthAfter(last)}'`, returnCountOnly: "true", f: "json" })}`;
}
var saleCopyRow = (a) => ({
  sale_id: a.sale_id,
  parcel_id: a.parcel_id,
  address: a.address,
  sale_date: isoDate(a.sale_date),
  price: a.amt_sale_price,
  seller: a.grantor,
  buyer: a.grantee,
  terms: a.term_of_sale,
  class: a.property_class_description ?? null,
  zip: a.zip_code ? String(a.zip_code) : null,
  lat: a.latitude ?? null,
  lng: a.longitude ?? null
});
function copiedSales(rows) {
  const by = new Map(rows.filter((r) => r.on_file).map((r) => [r.parcel_id, r]));
  const area = {};
  for (const [id, r] of by) if (r.sqft) area[id] = r.sqft;
  return toSales(rows.map((r) => ({ ...r, property_class_description: r.property_class_description ?? void 0 })), area).map((s) => {
    const r = s.parcelId ? by.get(s.parcelId) : void 0;
    return r ? { ...s, facts: { yearBuilt: r.year_built && r.year_built > 1800 ? r.year_built : null, lotSqft: r.lot_sqft, style: r.style } } : s;
  });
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
async function update(table, filter, patch) {
  const r = await fetch(`${base()}/${table}?${filter}`, { method: "PATCH", headers: headers({ Prefer: "return=minimal" }), body: JSON.stringify(patch), signal: AbortSignal.timeout(8e3) });
  if (!r.ok) throw new Error(`db update ${table}: ${r.status} ${await r.text()}`);
}
async function rpc(fn, args) {
  const r = await fetch(`${base()}/rpc/${fn}`, { method: "POST", headers: headers(), body: JSON.stringify(args), signal: AbortSignal.timeout(8e3) });
  if (!r.ok) throw new Error(`db rpc ${fn}: ${r.status} ${await r.text()}`);
  const text5 = await r.text();
  return text5 ? JSON.parse(text5) : null;
}
var hasAccess = (userId) => rpc("has_agent_access", { uid: userId });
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
var keyOf2 = (url) => url.replace(/\d{4}-\d{2}-\d{2}/g, "D").slice(0, 2e3);
var KEEP_AT_MOST = 300;
var oneHouseOnly = (url) => /[?&]geometry=/.test(url);
var answer2 = (body) => ({ ok: true, status: 200, json: async () => body });
function countyFetch(timeoutMs = 9e3, kept) {
  const url = env2("SUPABASE_URL"), key = env2("SUPABASE_SERVICE_ROLE_KEY");
  const db = key ? { apikey: key, Authorization: `Bearer ${key}` } : null;
  let down = false;
  let oldest = null;
  async function read3(k) {
    if (!db) return null;
    try {
      const r = await fetch(`${url}/rest/v1/county_cache?key=eq.${encodeURIComponent(k)}&select=body,fetched_at`, { headers: db, signal: AbortSignal.timeout(3e3) });
      if (!r.ok) return null;
      const text5 = await r.text();
      return timed(() => JSON.parse(text5))[0] ?? null;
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
    const k = keyOf2(target);
    const saved = await read3(k);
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
      const text5 = await r.text();
      const body = timed(() => JSON.parse(text5));
      if (body && body.error) throw new Error("service error");
      await save(k, body);
      return answer2(body);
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
    if (kept.has(url2)) return answer2(kept.get(url2));
    const r = await ask(input);
    const body = await r.json();
    if (kept.size < KEEP_AT_MOST) kept.set(url2, body);
    return answer2(body);
  };
  f.staleSince = () => oldest;
  f.countyDown = () => down;
  return f;
}

// supabase/functions/_shared/detroitCopy.ts
var DAY = 864e5;
var known = null;
var forgetCopy = () => {
  known = null;
};
async function ready() {
  if (known && Date.now() - known.at < 3e5) return known.ready;
  const rows = await select("detroit_copy?select=kind,finished_at");
  const at = (k) => rows.find((r) => r.kind === k)?.finished_at ?? null;
  known = { at: Date.now(), ready: { parcels: at("parcels"), sales: at("sales") } };
  return known.ready;
}
async function ours(needs, read3, city2) {
  try {
    const r = await ready();
    if (needs.every((k) => r[k])) return await read3(r);
  } catch (e) {
    console.error("detroit copy", String(e).slice(0, 200));
  }
  return city2();
}
var COLS = "parcel_id,address,zip,sqft,year_built,lat,lng";
var parcelOf = (r) => ({ parcelId: r.parcel_id, address: r.address, zip: r.zip ?? "", sqft: r.sqft, yearBuilt: r.year_built, location: r.lat != null && r.lng != null ? { lat: r.lat, lng: r.lng } : null });
var atNumber = (number) => select(`detroit_parcels?address=like.${encodeURIComponent(`${number.replace(/[^0-9A-Z]/gi, "")} *`)}&select=${COLS}&limit=1000`);
var houseOf = (r) => ({ address: r.address, zip: (r.zip ?? "").slice(0, 5), market: "detroit", parcelId: r.parcel_id });
var detroitHouses = (number, county) => ours(["parcels"], async () => (await atNumber(number)).map(houseOf), () => detroitHousesAt(number, county));
var detroitParcel = (input, county) => ours(["parcels"], async () => {
  const typed = readAddress(input), line = countyLine(typed);
  if (!typed.number || !/^\d+[A-Z]?\s+\S/.test(line)) return null;
  const rows = await atNumber(typed.number);
  const exact = typed.unit ? void 0 : rows.find((r) => r.address === line && (!typed.zip || !r.zip || r.zip.slice(0, 5) === typed.zip));
  const id = exact?.parcel_id ?? pickHouse(typed, rows.map(houseOf))?.parcelId;
  const hit = rows.find((r) => r.parcel_id === id);
  return hit ? parcelOf(hit) : null;
}, () => findDetroitParcel(input, county));
var detroitSales = (zip, today, county, near2) => ours(["parcels", "sales"], async (r) => {
  const since = new Date(today);
  since.setUTCMonth(since.getUTCMonth() - SALES_MONTHS);
  const rows = await rpc("detroit_sales_for", { p_zip: zip.replace(/\D/g, "").slice(0, 5), p_since: since.toISOString().slice(0, 10), p_lat: near2?.lat ?? null, p_lng: near2?.lng ?? null });
  return { sales: timed(() => copiedSales(rows ?? [])), asOf: Date.now() - Date.parse(r.sales) > 3 * DAY ? r.sales : null };
}, async () => ({ sales: await fetchDetroitSales(zip, today, county, near2), asOf: county.staleSince() }));
async function city(url) {
  const r = await fetch(url, { signal: AbortSignal.timeout(3e4) });
  if (!r.ok) throw new Error(`city answered ${r.status}`);
  const b = await r.json();
  if (b.error) throw new Error(`city error ${JSON.stringify(b.error).slice(0, 120)}`);
  return b;
}
async function copyDetroit(budgetMs = 6e4) {
  const began = Date.now();
  const job = await rpc("detroit_copy_claim", {});
  if (!job) return { idle: true };
  let { cursor } = job, pages3 = 0;
  const save = async (rows, next) => {
    await rpc("detroit_copy_page", { p_kind: job.kind, p_rows: rows, p_cursor: next });
    cursor = next;
    pages3++;
  };
  const finish = async (total) => {
    const done = await rpc("detroit_copy_finish", { p_kind: job.kind, p_total: total });
    forgetCopy();
    return { kind: job.kind, pages: pages3, ...done };
  };
  try {
    if (job.kind === "parcels") {
      const { top, total } = (await city(parcelTotalsUrl())).features[0].attributes;
      for (let after = Number(cursor) || 0; Date.now() - began < budgetMs; after += COPY_PAGE) {
        if (after >= top) return finish(total);
        const b = await city(parcelCopyUrl(after));
        if (!b.features) throw new Error("no rows in the answer");
        await save(b.features.map(parcelCopyRow), String(after + COPY_PAGE));
      }
    } else {
      const months = salesCopyMonths(new Date(job.started_at));
      while (Date.now() - began < budgetMs) {
        const [month, from] = (cursor || `${months[0]}:0`).split(":");
        if (month > months[months.length - 1]) {
          const { count } = await city(salesTotalUrl(months[0], months[months.length - 1]));
          return finish(count ?? 0);
        }
        const b = await city(salesCopyUrl(month, Number(from)));
        if (!b.features) throw new Error("no rows in the answer");
        const more = !!b.exceededTransferLimit && b.features.length > 0;
        await save(b.features.map((f) => saleCopyRow(f.attributes)), more ? `${month}:${Number(from) + b.features.length}` : `${months[months.indexOf(month) + 1] ?? "9999-01-01"}:0`);
      }
    }
    await rpc("detroit_copy_wait", { p_kind: job.kind, p_seconds: 0, p_error: null });
    return { kind: job.kind, pages: pages3, cursor };
  } catch (e) {
    await rpc("detroit_copy_wait", { p_kind: job.kind, p_seconds: 120, p_error: String(e).slice(0, 200) }).catch(() => null);
    return { kind: job.kind, pages: pages3, cursor, failed: true };
  }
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
function autoMarketFor(zip, at = /* @__PURE__ */ new Date()) {
  if (!zip || !/^\d{5}$/.test(zip)) return null;
  const c = coverageFor(zip);
  const m = autoMarketById(c.market ? c.market.id : `${c.state?.toLowerCase()}-statewide`, at);
  return m?.searchOnly ? null : m;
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
var truthy = (v) => v === true || v === "true" || v === "1" || v === 1;
var num3 = (v) => {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : null;
};
function quality(q) {
  const n = Number(q);
  if (n === 1) return 3;
  if (n === 2) return 2;
  if (n === 3) return 1;
  return null;
}
function cookFacts(c) {
  const full = num3(c.char_fbath) ?? 0, half = num3(c.char_hbath) ?? 0;
  const t = String(c.char_type_resd ?? "");
  return {
    yearBuilt: num3(c.char_yrblt),
    lotSqft: num3(c.char_land_sf),
    beds: num3(c.char_beds),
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
    const arms = !truthy(r.is_multisale) && !truthy(r.sale_filter_same_sale_within_365) && !truthy(r.sale_filter_less_than_10k) && !truthy(r.sale_filter_deed_type);
    out.push({
      address: pin,
      // houses are matched by PIN in Cook; no street address in the sales file
      zip: String(at?.zip_code ?? "").slice(0, 5),
      saleDate: date,
      price: Number(r.sale_price) || 0,
      sqft: c ? num3(c.char_bldg_sf) : null,
      buyer: r.buyer_name ?? "",
      seller: r.seller_name ?? "",
      armsLength: arms,
      condition: "unknown",
      lat: num3(at?.lat),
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
var num4 = (v) => {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : null;
};
var iso2 = (v) => {
  if (v == null || v === "") return null;
  const t = typeof v === "number" ? v : Date.parse(String(v));
  return Number.isFinite(t) ? new Date(t).toISOString().slice(0, 10) : null;
};
var zip52 = (z) => String(z ?? "").replace(/\D/g, "").slice(0, 5);
function phillySalesSql(sinceIso2, limit, offset, toIso) {
  return `SELECT r.document_id, r.opa_account_num, r.street_address, r.document_date, r.recording_date, r.total_consideration, r.adjusted_total_consideration,
    r.fair_market_value, r.property_count, r.grantors, r.grantees, r.zip_code, o.zip_code AS opa_zip,
    o.total_livable_area, o.year_built, o.number_of_bedrooms, o.number_of_bathrooms, o.number_stories, o.total_area,
    o.category_code, o.interior_condition, o.building_code_description, ST_Y(o.the_geom) AS lat, ST_X(o.the_geom) AS lng
  FROM rtt_summary r JOIN opa_properties_public o ON o.parcel_number = r.opa_account_num
  WHERE r.document_type = 'DEED' AND r.recording_date >= '${sinceIso2}'${toIso ? ` AND r.recording_date < '${toIso}'` : ""} AND o.category_code = '1'
  ORDER BY r.cartodb_id LIMIT ${limit} OFFSET ${offset}`;
}
function phillySaleDate(documentDate, recordingDate) {
  const doc = iso2(documentDate), rec = iso2(recordingDate);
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
    const price = num4(r.adjusted_total_consideration) ?? num4(r.total_consideration);
    const date = phillySaleDate(r.document_date, r.recording_date);
    if (!price || !date) continue;
    const fmv = num4(r.fair_market_value);
    const arms = Number(r.property_count ?? 1) <= 1 && price >= 1e4 && (!fmv || price >= 0.5 * fmv);
    out.push({
      address: String(r.street_address || r.opa_account_num),
      zip: zip52(r.zip_code) || zip52(r.opa_zip),
      saleDate: date,
      price,
      sqft: num4(r.total_livable_area),
      buyer: r.grantees ?? "",
      seller: r.grantors ?? "",
      armsLength: arms,
      condition: "unknown",
      lat: num4(r.lat),
      lng: r.lng != null ? Number(r.lng) || null : null,
      parcelId: String(r.opa_account_num),
      facts: {
        yearBuilt: num4(r.year_built),
        lotSqft: num4(r.total_area),
        beds: num4(r.number_of_bedrooms),
        baths: num4(r.number_of_bathrooms),
        stories: num4(r.number_stories),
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
  const city2 = String(a.PAR_CITY ?? "").trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const noState = full.replace(/,?\s*OH\s+\d{5}(-\d{4})?\s*$/i, "");
  return (city2 ? noState.replace(new RegExp(`\\s+${city2}\\s*$`, "i"), "") : noState).trim();
}
var oneFamily = (a) => [510, 5100].includes(Number(a.TAX_LUC)) || /ONE.?FAMILY|SINGLE.?FAMILY|1.?FAMILY/i.test(String(a.TAX_LUC_DESCRIPTION ?? ""));
function cuyahogaToSales(features2) {
  features2 = features2.filter((f) => oneFamily(f.attributes));
  const bundle = /* @__PURE__ */ new Map();
  for (const f of features2) {
    const k = `${iso2(f.attributes.SALE_DATE)}|${f.attributes.SALE_AMOUNT}`;
    bundle.set(k, (bundle.get(k) ?? 0) + 1);
  }
  const out = [];
  for (const f of features2) {
    const a = f.attributes;
    const date = iso2(a.SALE_DATE), price = num4(a.SALE_AMOUNT);
    if (!date || !price) continue;
    const arms = price >= 1e4 && !NON_MARKET_DEED.test(String(a.DEED_TYPE ?? "")) && (bundle.get(`${date}|${a.SALE_AMOUNT}`) ?? 1) === 1;
    const age = num4(a.MIN_AGE);
    const at = featurePoint(f);
    out.push({
      // no ZIP field: the ZIP in the address when there is one, else the city (the area comps fall back to)
      address: cuyahogaStreet(a),
      zip: String(a.PCL_ADDR_FULL ?? "").match(/\b(4[34]\d{3})\b/)?.[1] ?? String(a.PAR_CITY ?? "").trim().toUpperCase(),
      saleDate: date,
      price,
      sqft: num4(a.TOTAL_RES_LIV_AREA),
      buyer: "",
      seller: "",
      armsLength: arms,
      condition: "unknown",
      lat: at.lat,
      lng: at.lng,
      parcelId: String(a.PARCEL_ID),
      facts: {
        yearBuilt: age ? Number(date.slice(0, 4)) - age : null,
        lotSqft: num4(a.PAR_LOT_SZE),
        beds: num4(a.RES_BEDROOMS),
        baths: num4(a.RES_BATHS),
        stories: num4(a.MAX_RES_HEIGHTS),
        style: a.RES_STYLES?.trim() || null
      }
    });
  }
  return out;
}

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
var num5 = (v) => {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : null;
};
var chunks = (xs, n) => Array.from({ length: Math.ceil(xs.length / n) }, (_, i) => xs.slice(i * n, i * n + n));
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
      sqft: num5(r.total_livable_area),
      yearBuilt: num5(r.year_built),
      location: r.lat != null && r.lng != null ? { lat: Number(r.lat), lng: Number(r.lng) } : null,
      facts: { yearBuilt: num5(r.year_built), lotSqft: num5(r.total_area), beds: num5(r.number_of_bedrooms), baths: num5(r.number_of_bathrooms), stories: num5(r.number_stories) }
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
    const q = (base2, p) => `${base2}?${new URLSearchParams({ ...p, $limit: "5000" })}`;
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
async function cookHouses(pins, f = fetch) {
  const { chars, places } = await cookPlaces(pins.map(pin14), f);
  return new Map(pins.map((pin) => {
    const c = chars.get(pin14(pin)), u = places.get(pin14(pin));
    const sale = cookToSales([{ pin: pin14(pin), sale_date: "1900-01-01", sale_price: 1, class: "202" }], chars, places)[0];
    return [pin, {
      sqft: c ? num5(c.char_bldg_sf) : null,
      yearBuilt: c ? num5(c.char_yrblt) : null,
      lat: u?.lat != null ? Number(u.lat) : null,
      lng: u?.lon != null ? Number(u.lon) : null,
      facts: sale?.facts
    }];
  }));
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
      sqft: c ? num5(c.char_bldg_sf) : null,
      yearBuilt: c ? num5(c.char_yrblt) : null,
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
function parcelFromSales(sales, address) {
  const h = pickHouse(readAddress(address), sales.map((s2) => ({ address: s2.address, zip: s2.zip, market: "" })));
  const s = h && sales.filter((x) => x.address === h.address && x.zip === h.zip).sort((a, b) => b.saleDate.localeCompare(a.saleDate))[0];
  if (!s) return null;
  return { parcelId: s.parcelId ?? "", address: s.address, zip: s.zip, sqft: s.sqft, yearBuilt: s.facts?.yearBuilt ?? null, location: s.lat != null && s.lng != null ? { lat: s.lat, lng: s.lng } : null, facts: s.facts };
}
function fromMarketRows(rows) {
  return rows.map((r) => ({
    address: r.address,
    zip: r.zip,
    saleDate: String(r.sale_date).slice(0, 10),
    price: Number(r.price),
    sqft: r.sqft == null ? null : Number(r.sqft),
    buyer: r.buyer_business ? "BUSINESS LLC" : "PERSON",
    seller: r.seller_business ? "BUSINESS LLC" : "PERSON",
    armsLength: r.arms_length,
    condition: "unknown",
    lat: r.lat == null ? null : Number(r.lat),
    lng: r.lng == null ? null : Number(r.lng),
    parcelId: r.parcel_id ?? void 0,
    facts: r.facts ?? void 0
  }));
}
function boxAround(lat, lng, miles2) {
  const dLat = miles2 / 69;
  const dLng = miles2 / (69 * Math.cos(lat * Math.PI / 180));
  return { minLat: lat - dLat, maxLat: lat + dLat, minLng: lng - dLng, maxLng: lng + dLng };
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
  { id: "ca-murrieta", state: "CA", label: "Murrieta (Riverside County), CA", layer: "https://services8.arcgis.com/EezLLt1gRjomqb1n/arcgis/rest/services/City_Parcels_Sept2026/FeatureServer/15", page: 2e3, where: "CLASS_CODE IN ('Single Family Dwelling','Condo or PUD','SFD with Secondary Unit(s)','Fourplex','MH on Foundation (MF)') AND STRUCTURES>0", order: "OBJECTID", fields: { id: "APN", address: "SITUS_STREET", zip: "ZIP_CODE", owner: ["PRIMARY_OWNER"], mail: ["MAIL_STREET", "MAIL_CITY"], use: "CLASS_CODE" }, terms: "None posted (credit: RCIT). A dated copy the city replaces a few times a year under a new name: check the name when it stops answering.", checked: "2026-12-27" },
  // ---- researched Jan 1, 2027 (Atlas, South Carolina) ----
  { id: "sc-york", state: "SC", label: "York County (Rock Hill, Fort Mill, Tega Cay), SC", layer: "https://crh-vmw-gisvdr1.cityofrockhillsc.gov/arcgis/rest/services/DynamicStaticServices/DynamicService/MapServer/3", page: 2e3, where: "LandUse IN ('RESIDENTIAL IMPROVED OC','RES IMPROVED LETTER','RESIDENTIAL IMPROVED') AND FinishedSQFT>0 AND OwnerName IS NOT NULL AND PropertyAddress IS NOT NULL", order: "OBJECTID", fields: { id: "TaxMapID", address: "PropertyAddress", owner: ["OwnerName"], mail: ["OwnerAddress", "OwnerCityStateZIP"], sqft: "FinishedSQFT", value: "AprTotVal", saleDate: "SaleDate", salePrice: "SalePrice", use: "LandUse" }, zipFromStreet: { street: ["PropertyAddress"], town: "NeighborhoodDesc", mailZip: "OwnerCityStateZIP", withNumber: true }, terms: `None posted: layer and service copyright blank, no license or access text in the item info, and the service summary says its layers "can be used in any apps and WebMap"; no York County or City of Rock Hill GIS disclaimer found on the web (Jan 1, 2027). Covered by the Dec 18 standing approval for unposted terms. County-wide York County roll on the City of Rock Hill's server, current (sales through Dec 31, 2026). Appraised total (AprTotVal) and last sale are context only. There is no site ZIP column, so ZIPs come from owner-occupied homes on the same street in the same assessment neighborhood. The state is read from the end of OwnerCityStateZIP ("CITY, ST, 12345").`, checked: "2027-01-01" }
];

// packages/engine/src/sources/arcCounties.ts
var text2 = (v) => String(v ?? "").replace(/\s+/g, " ").trim();
var num6 = (v) => {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : null;
};
var STATES = { ALABAMA: "AL", ALASKA: "AK", ARIZONA: "AZ", ARKANSAS: "AR", CALIFORNIA: "CA", COLORADO: "CO", CONNECTICUT: "CT", DELAWARE: "DE", "DISTRICT OF COLUMBIA": "DC", FLORIDA: "FL", GEORGIA: "GA", HAWAII: "HI", IDAHO: "ID", ILLINOIS: "IL", INDIANA: "IN", IOWA: "IA", KANSAS: "KS", KENTUCKY: "KY", LOUISIANA: "LA", MAINE: "ME", MARYLAND: "MD", MASSACHUSETTS: "MA", MICHIGAN: "MI", MINNESOTA: "MN", MISSISSIPPI: "MS", MISSOURI: "MO", MONTANA: "MT", NEBRASKA: "NE", NEVADA: "NV", "NEW HAMPSHIRE": "NH", "NEW JERSEY": "NJ", "NEW MEXICO": "NM", "NEW YORK": "NY", "NORTH CAROLINA": "NC", "NORTH DAKOTA": "ND", OHIO: "OH", OKLAHOMA: "OK", OREGON: "OR", PENNSYLVANIA: "PA", "RHODE ISLAND": "RI", "SOUTH CAROLINA": "SC", "SOUTH DAKOTA": "SD", TENNESSEE: "TN", TEXAS: "TX", UTAH: "UT", VERMONT: "VT", VIRGINIA: "VA", WASHINGTON: "WA", "WEST VIRGINIA": "WV", WISCONSIN: "WI", WYOMING: "WY" };
function stateOfMailing(mailing) {
  return text2(mailing).toUpperCase().match(/\b([A-Z]{2})[ ,]+\d{5}(?:[- ]?\d{4})?$/)?.[1] ?? null;
}
var STATE_CODES2 = /* @__PURE__ */ new Set([...Object.values(STATES), "PR", "VI", "GU"]);
function stateAfterCity(mailing) {
  const st = text2(mailing).toUpperCase().match(/,\s*([A-Z]{2})\s*,\s*\d{5}(?:[- ]?\d{4})?$/)?.[1];
  return st && STATE_CODES2.has(st) ? st : null;
}
function dayOf(v, today = /* @__PURE__ */ new Date()) {
  if (v == null || v === "") return null;
  const s = text2(v);
  const ymd = s.match(/^((?:19|20)\d\d)(\d\d)(\d\d)$/);
  if (!ymd && typeof v !== "number" && !/(?:19|20)\d\d/.test(s)) return null;
  const t = ymd ? Date.parse(`${ymd[1]}-${ymd[2]}-${ymd[3]}`) : typeof v === "number" ? v : Date.parse(s);
  if (!Number.isFinite(t)) return null;
  const d = new Date(t);
  if (d.getUTCFullYear() <= 1900 || t === 0 || d > today) return null;
  return d.toISOString().slice(0, 10);
}
function yymmdd(v, today = /* @__PURE__ */ new Date()) {
  const m = text2(v).padStart(6, "0").match(/^(\d\d)(\d\d)(\d\d)$/);
  if (!m || m[2] === "00" || m[3] === "00") return null;
  return dayOf(`${Number(m[1]) > today.getUTCFullYear() % 100 ? 19 : 20}${m[1]}${m[2]}${m[3]}`, today);
}
function mmddyyyy(v, today = /* @__PURE__ */ new Date()) {
  const m = text2(v).match(/^(\d\d)(\d\d)((?:19|20)\d\d)$/);
  if (!m || Number(m[1]) < 1 || Number(m[1]) > 12 || Number(m[2]) < 1 || Number(m[2]) > 31) return null;
  const iso3 = dayOf(`${m[3]}${m[1]}${m[2]}`, today);
  return iso3 && iso3.slice(5) === `${m[1]}-${m[2]}` ? iso3 : null;
}
var saleDayOf = (f, v, today = /* @__PURE__ */ new Date()) => f.saleDateYYMMDD ? yymmdd(v, today) : f.saleDateMDY ? mmddyyyy(v, today) : dayOf(v, today);
function arcCountyParcel(c, a, streetZips) {
  const f = c.fields;
  const get2 = (k) => k ? text2(a[k]) : "";
  if (c.residential && !new RegExp(c.residential.match, "i").test(get2(c.residential.field))) return null;
  if (get2(c.optOut)) return null;
  const id = get2(f.id) && [get2(f.idScope), get2(f.id)].filter(Boolean).join("|");
  const address = [f.address].flat().map(get2).filter(Boolean).join(" ").replace(/^0+(?=[1-9]\d*\s)/, "");
  const zip = (f.zip ? get2(f.zip) : address).match(f.zip ? /^\d{5}/ : /\b\d{5}(?=(?:-\d{4})?$)/)?.[0] ?? streetZips?.get(streetKey(c, a)) ?? "";
  if (!id || !address || !zip || zip === "00000") return null;
  const names = [...new Set((f.owner ?? []).map(get2).filter(Boolean))].join(f.ownerParts ? " " : " & ");
  if (f.owner && !names) return null;
  const mailing = f.mail.map(get2).filter(Boolean).join(", ");
  const st = get2(f.mailState).toUpperCase();
  const sqft = num6(a[f.sqft ?? ""]);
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
    use: get2(f.use) || null,
    zoning: null,
    improved: sqft != null || !!num6(a[f.yearBuilt ?? ""]),
    acres: 0,
    assessed: num6(a[f.value ?? ""]) ?? 0,
    landValue: 0,
    taxable: true,
    lastSaleDate: f.saleDate ? saleDayOf(f, a[f.saleDate]) : null,
    lastSalePrice: num6(a[f.salePrice ?? ""]),
    floodZone: null,
    historicDistrict: null,
    nez: null,
    relatedParcelId: null,
    lat: null,
    lng: null,
    market: c.id,
    marketState: c.state,
    yearBuilt: num6(a[f.yearBuilt ?? ""]),
    ...f.sqft ? { livingSqft: sqft ?? 0 } : {}
  };
}
var streetKey = (c, a) => {
  const z = c.zipFromStreet;
  if (!z) return "";
  let street = z.street.map((k) => text2(a[k]).toUpperCase()).filter(Boolean).join(" ");
  if (z.withNumber) street = street.replace(/^\d+[A-Z]?(?:-\d+)?\s+/, "");
  const town2 = text2(a[z.town]).toUpperCase();
  return street && town2 ? `${street}|${town2}` : "";
};
function arcPoint(feature) {
  const g = feature?.centroid ?? feature?.geometry;
  const lng = typeof g?.x === "number" ? g.x : NaN, lat = typeof g?.y === "number" ? g.y : NaN;
  return lat >= 17 && lat <= 72 && lng >= -180 && lng <= -64 ? { lat, lng } : null;
}
var ARC_COUNTIES = ARC_COUNTY_LIST;

// packages/engine/src/sources/cityHomes.ts
var text3 = (v) => String(v ?? "").replace(/\s+/g, " ").trim();
var num7 = (v) => {
  const n = Number(String(v ?? "").replace(/[$,]/g, ""));
  return Number.isFinite(n) && n > 0 ? n : null;
};
var size = (v) => {
  const n = num7(v);
  return n != null && n >= 300 && n <= 15e3 ? n : null;
};
var zip53 = (v) => text3(v).match(/^\d{5}/)?.[0] ?? "";
var day = (ms) => new Date(Number(ms)).toISOString().slice(0, 10);
var chunks2 = (xs, n) => Array.from({ length: Math.ceil(xs.length / n) }, (_, i) => xs.slice(i * n, i * n + n));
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
async function byId(layer, col, list, fields2, f, where = "1=1") {
  const parts = chunks2([...new Set(list)], 200), out = [];
  for (const three of chunks2(parts, 3)) out.push(...(await Promise.all(three.map(async (part) => {
    const l = ids(part);
    return l ? (await arc(layer, { where: `${col} IN (${l}) AND (${where})`, outFields: fields2 }, f)).map((x) => x.attributes) : [];
  }))).flat());
  return out;
}
async function pageOf(layer, where, fields2, after, f, n = 2e3) {
  const rows = (await arc(layer, { where: `(${where}) AND OBJECTID>${after}`, outFields: `OBJECTID,${fields2}`, orderByFields: "OBJECTID", resultRecordCount: String(n) }, f)).map((x) => x.attributes);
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
  const yearBuilt = num7(o.built);
  return { parcelId: o.id, address: text3(o.address), zip: o.zip, sqft: size(o.sqft), yearBuilt, location: o.at?.x != null && o.at?.y != null ? { lat: o.at.y, lng: o.at.x } : null, facts: { yearBuilt } };
};
var safe = (a) => /^\d{1,6}$/.test(a.number) && /^\d{5}$/.test(a.zip);
var DENVER = "https://services1.arcgis.com/zdB7qR0BtYrg0Xpl/arcgis/rest/services";
var DENVER_LOTS = `${DENVER}/ODC_PROP_PARCELS_A/FeatureServer/245`;
var DENVER_HOUSES = "RES_ABOVE_GRADE_AREA>0 AND TOT_UNITS=1 AND (D_CLASS_CN LIKE 'SFR%' OR D_CLASS_CN='RESIDENTIAL-ROWHOUSE')";
var DENVER_COLS = "SCHEDNUM,SITUS_ADDRESS_LINE1,SITUS_ZIP,RES_ABOVE_GRADE_AREA,RES_ORIG_YEAR_BUILT";
var denverHouse = (a, at) => house({ id: text3(a.SCHEDNUM), address: a.SITUS_ADDRESS_LINE1, zip: zip53(a.SITUS_ZIP), sqft: a.RES_ABOVE_GRADE_AREA, built: a.RES_ORIG_YEAR_BUILT, at });
var DENVER_DEEDS = /^(WD|SW|GW|BS)\b/;
var denver = {
  id: "co-denver",
  state: "CO",
  /** The parcel file itself: each house's newest sale. The list of every transfer needs a join that can take minutes (it graded 11.7%, this 12.6%). */
  async page(after, since, f = fetch) {
    const { rows, next } = await pageOf(DENVER_LOTS, `${DENVER_HOUSES} AND SALE_YEAR>=${since.slice(0, 4)} AND SALE_PRICE>=${MIN_PRICE}`, `${DENVER_COLS},SALE_YEAR,SALE_MONTHDAY,SALE_PRICE,ASAL_INSTR,RECEPTION_NUM`, after, f);
    const lots = /* @__PURE__ */ new Map();
    for (const r of rows) lots.set(text3(r.RECEPTION_NUM), (lots.get(text3(r.RECEPTION_NUM)) ?? 0) + 1);
    return { returned: rows.length, next, sales: rows.flatMap((r) => {
      const h = denverHouse(r), md = text3(r.SALE_MONTHDAY).padStart(4, "0"), date = `${r.SALE_YEAR}-${md.slice(0, 2)}-${md.slice(2)}`, price = num7(r.SALE_PRICE), deed = text3(r.RECEPTION_NUM);
      if (!h.zip || !price || date < since || !Number.isFinite(Date.parse(date))) return [];
      return [made(h, date, price, DENVER_DEEDS.test(text3(r.ASAL_INSTR)) && (!deed || lots.get(deed) === 1), deed ? `deed:${deed}|${date}|${Math.round(price)}` : void 0)];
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
var columbusHouse = (a) => house({ id: text3(a.PARCELID), address: a.SITEADDRESS, zip: zip53(a.ZIPCD), sqft: a.RESFLRAREA_AG, built: a.RESYRBLT });
var columbus = {
  id: "oh-franklin",
  state: "OH",
  /** The Auditor's own list of valid sales of one property: every row is a market sale. Each house's newest only. */
  async page(after, since, f = fetch) {
    const { rows, next } = await pageOf(COLUMBUS_SALES, `SALE_DATE>=DATE '${since}' AND SALE_PRICE>=${MIN_PRICE}`, "PARCELID,SALE_DATE,SALE_PRICE", after, f);
    const at = new Map((await byId(COLUMBUS_LOTS, "PARCELID", rows.map((r) => text3(r.PARCELID)), COLUMBUS_COLS, f, COLUMBUS_HOUSES)).map((a) => [text3(a.PARCELID), columbusHouse(a)]));
    return { returned: rows.length, next, sales: rows.flatMap((r) => {
      const h = at.get(text3(r.PARCELID)), p = num7(r.SALE_PRICE);
      return h && p ? [made(h, day(r.SALE_DATE), p, true)] : [];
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
  return lots.map((x) => {
    const a = text3(x.PREMISEADD), z = a.match(/^(.*?) WASHINGTON DC (\d{5})/), s = sized.get(text3(x.SSL));
    return house({ id: text3(x.SSL), address: z?.[1] ?? a, zip: z?.[2] ?? "", sqft: s?.GBA, built: s?.AYB });
  });
}
var dc = {
  id: "dc-washington",
  state: "DC",
  /** Every recorded sale, with the tax office's mark: Q is a sale it uses as a market price. */
  async page(after, since, f = fetch) {
    const { rows, next } = await pageOf(DC_SALES, `SALE_DATE>=DATE '${since}' AND SALE_PRICE>=${MIN_PRICE}`, "SSL,SALE_DATE,SALE_PRICE,QUALIFIED", after, f, 1e3);
    const lots = await byId(DC_LOTS, "SSL", rows.map((r) => String(r.SSL ?? "")), "SSL,PREMISEADD", f, DC_HOUSES);
    const at = new Map((await dcHouses(lots, f)).map((h) => [h.parcelId, h]));
    return { returned: rows.length, next, sales: rows.flatMap((r) => {
      const h = at.get(text3(r.SSL)), p = num7(r.SALE_PRICE);
      return h?.zip && p ? [made(h, day(r.SALE_DATE), p, r.QUALIFIED === "Q")] : [];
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
var mkeHouse = (a) => house({ id: mkeId(a.TAXKEY), address: [a.HOUSE_NR_LO, a.HOUSE_NR_SFX, a.SDIR, a.STREET, a.STTYPE].map(text3).filter(Boolean).join(" "), zip: zip53(a.GEO_ZIP_CODE), sqft: a.BLDG_AREA, built: a.YR_BUILT });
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
  async page(year, since, f = fetch) {
    const from = Number(since.slice(0, 4)), y = Math.max(year, from);
    const all = (await getJson3(MKE, f)).result?.resources ?? [], years = all.filter((r2) => /^20\d\d$/.test(text3(r2.name)) && Number(r2.name) >= y).sort((a, b) => Number(a.name) - Number(b.name));
    if (!years.length) throw new Error("no sales file on the city's page");
    const r = await f(years[0].url, { signal: AbortSignal.timeout(4e4) });
    if (!r.ok) throw new Error(`county service failed: HTTP ${r.status}`);
    const rows = csvRows(await r.text()).filter((x) => x.PropType === "Residential" && Number(x.Units) === 1);
    if (!rows.length) throw new Error("no sales in the city's file");
    const lots = new Map((await byId(MKE_LOTS, "TAXKEY", rows.map((x) => text3(x.taxkey).padStart(10, "0")), MKE_COLS, f)).map((a) => [mkeId(a.TAXKEY), mkeHouse(a)]));
    return { returned: rows.length, next: years[1] ? Number(years[1].name) : null, sales: rows.flatMap((x) => {
      const h = lots.get(mkeId(x.taxkey)), p = num7(x.Sale_price), d = mkeDay(x.Sale_date);
      return h?.zip && p && p >= MIN_PRICE && d >= since ? [made({ ...h, address: text3(x.Address) || h.address, sqft: size(x.FinishedSqft), yearBuilt: num7(x.Year_Built) }, d, p, true)] : [];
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
  async page(offset, since, f = fetch) {
    const rows = await getJson3(`${COOK_HOMES.sales}?${new URLSearchParams({
      $select: "pin,sale_date,sale_price,class,township_code,is_multisale,sale_filter_same_sale_within_365,sale_filter_less_than_10k,sale_filter_deed_type",
      $where: `sale_date >= '${since}T00:00:00' AND township_code < '70' AND class in ('202','203','204','205','206','207','208','209','210','234','278','295')`,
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
var cityHomes = (id) => CITY_HOMES.find((c) => c.id === id) ?? null;
var cookHouse = (address, zip, f) => LIVE_MARKETS.cook.findParcel(address, zip, f);

// supabase/functions/_shared/autoValues.ts
var COLS2 = "market,sale_key,parcel_id,address,street,zip,sale_date,price,sqft,lat,lng,arms_length,buyer_business,seller_business,facts";
var chunks3 = (xs, n) => Array.from({ length: Math.ceil(xs.length / n) }, (_, i) => xs.slice(i * n, i * n + n));
var num8 = (v) => {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : null;
};
var quoted = (ids2) => encodeURIComponent(`(${ids2.map((i) => `"${i.replace(/["\\]/g, "")}"`).join(",")})`);
var sqlIds = (ids2) => ids2.filter((i) => /^[\w .:/-]{1,60}$/.test(i)).map((i) => `'${i}'`).join(",");
async function sizesFromLayer(layerId, ids2, f) {
  const c = ARC_COUNTIES.find((x) => x.id === layerId);
  if (!c?.fields.sqft) throw new Error(`no sized layer ${layerId}`);
  const out = /* @__PURE__ */ new Map();
  for (const part of chunks3(ids2, 60)) {
    const list = sqlIds(part);
    if (!list) continue;
    const p = new URLSearchParams({
      where: `${c.fields.id} IN (${list})`,
      outFields: [c.fields.id, c.fields.sqft, c.fields.yearBuilt].filter(Boolean).join(","),
      outSR: "4326",
      f: "json",
      ...c.location === "point" ? { returnGeometry: "true" } : c.location === "centroid" ? { returnGeometry: "false", returnCentroid: "true" } : { returnGeometry: "false" }
    });
    const r = await f(`${c.layer}/query?${p}`, { signal: AbortSignal.timeout(2e4) });
    if (!r.ok) throw new Error(`county service failed: HTTP ${r.status}`);
    const b = await r.json();
    if (b.error) throw new Error("county service failed: service error");
    for (const x of b.features ?? []) {
      const at = arcPoint(x);
      const year = num8(x.attributes[c.fields.yearBuilt ?? ""]);
      out.set(String(x.attributes[c.fields.id]).trim(), { sqft: num8(x.attributes[c.fields.sqft]), yearBuilt: year, lat: at?.lat ?? null, lng: at?.lng ?? null, facts: { yearBuilt: year } });
    }
  }
  return out;
}
async function fultonBuildings(ids2, f) {
  const out = /* @__PURE__ */ new Map(), asked = new Map(ids2.map((id) => [fultonParcelId(id), id]));
  for (const part of chunks3([...asked.keys()], 60)) {
    const list = sqlIds(part);
    if (!list) continue;
    const p = new URLSearchParams({ where: `ParcelID IN (${list})`, outFields: "ParcelID,AreaSqFt,Stories,YearBuilt", returnGeometry: "false", returnCentroid: "true", outSR: "4326", f: "json" });
    const r = await f(`${FULTON_BUILDINGS}?${p}`, { signal: AbortSignal.timeout(2e4) });
    if (!r.ok) throw new Error(`county service failed: HTTP ${r.status}`);
    const b = await r.json();
    if (b.error) throw new Error("county service failed: service error");
    for (const [key, id] of asked) {
      const own = (b.features ?? []).filter((x) => fultonParcelId(String(x.attributes.ParcelID ?? "")) === key);
      const z = fultonSize(own.map((x) => x.attributes)), at = own[0] ? arcPoint(own[0]) : null;
      if (z) out.set(id, { ...z, lat: at?.lat ?? null, lng: at?.lng ?? null, facts: { yearBuilt: z.yearBuilt } });
    }
  }
  return out;
}
async function houseSizes(m, ids2, f) {
  const s = m.size;
  if (s.from === "roll") throw new Error(`${m.id} is valued by typed address only`);
  if (s.from === "layer") return sizesFromLayer(s.layer, ids2, f);
  if (s.from === "cook") return cookHouses(ids2, f);
  if (s.from === "records") {
    const c = cityHomes(m.id), got = new Map((await Promise.all(chunks3(ids2, 200).map((p) => c.houses({ ids: p }, f)))).flat().map((h) => [h.parcelId, h]));
    return new Map(ids2.flatMap((id) => {
      const h = got.get(id);
      return h ? [[id, { sqft: h.sqft, yearBuilt: h.yearBuilt, lat: h.location?.lat ?? null, lng: h.location?.lng ?? null, facts: h.facts }]] : [];
    }));
  }
  const out = /* @__PURE__ */ new Map();
  for (const part of chunks3(ids2, 100)) {
    const filling = s.from === "parcels" && s.filling;
    if (s.from === "parcels") {
      const rows = await select(
        `market_parcels?market=eq.${s.market}&parcel_id=in.${quoted(part)}&select=parcel_id,year_built,sqft:data->livingSqft,lat:data->lat,lng:data->lng,beds:data->beds,baths:data->baths`
      );
      for (const r of rows) if (r.sqft != null || !filling) out.set(r.parcel_id, { sqft: num8(r.sqft), yearBuilt: r.year_built, lat: r.lat, lng: r.lng, facts: { yearBuilt: r.year_built, beds: num8(r.beds), baths: num8(r.baths) } });
    }
    const missing = s.from === "own-sale" || s.from === "fulton" ? part : filling ? part.filter((id) => !out.get(id)?.sqft) : [];
    if (missing.length) {
      const rows = await select(`market_sales?market=eq.${m.id}&parcel_id=in.${quoted(missing)}&sqft=gt.0&select=${COLS2}&order=sale_date.asc`);
      for (const r of rows) if (r.parcel_id) out.set(r.parcel_id, { sqft: num8(r.sqft), yearBuilt: r.facts?.yearBuilt ?? null, lat: r.lat, lng: r.lng, facts: r.facts ?? void 0 });
    }
  }
  if (s.from === "fulton") for (const [id, z] of await fultonBuildings(ids2.filter((id2) => !out.get(id2)?.sqft), f)) out.set(id, z);
  return out;
}
async function pages(path, max = 3e4) {
  const out = [];
  for (let off = 0; off < max; off += 5e3) {
    const page = await select(`${path}&limit=5000&offset=${off}`);
    out.push(...page);
    if (page.length < 5e3) break;
  }
  return out;
}
var areaOf = (m, h) => m.area === "town" ? h.parcel_id.split("_")[0] : h.zip;
var valuedOn = (m, now) => m.salesThrough && m.salesThrough < now.toISOString().slice(0, 10) ? /* @__PURE__ */ new Date(`${m.salesThrough}T00:00:00Z`) : now;
async function areaSales(m, area, at, now) {
  const d = new Date(valuedOn(m, now));
  d.setUTCMonth(d.getUTCMonth() - SALES_MONTHS);
  const base2 = `market_sales?market=eq.${m.id}&sale_date=gte.${d.toISOString().slice(0, 10)}&select=${COLS2}&order=sale_date.desc,sale_key`;
  const rows = await pages(m.area === "town" ? `${base2}&parcel_id=like.${encodeURIComponent(`${area}_*`)}` : `${base2}&zip=eq.${area}`);
  if (at && m.area === "zip") {
    const b = boxAround(at.lat, at.lng, 1.6);
    const seen = new Set(rows.map((r) => r.sale_key));
    for (const r of await pages(`${base2}&lat=gte.${b.minLat}&lat=lte.${b.maxLat}&lng=gte.${b.minLng}&lng=lte.${b.maxLng}`)) if (!seen.has(r.sale_key)) rows.push(r);
  }
  return timed(() => fromMarketRows(m.only ? rows.filter((r) => r.facts?.style === m.only) : rows).map((s) => m.area === "town" ? { ...s, zip: area } : s));
}
var cleaned = (a, zip) => ({ ...a, subject: { ...a.subject, zip }, buyers: a.buyers.filter((b) => b.name !== "BUSINESS LLC" && b.name !== "PERSON") });
async function valueTyped(m, h, box, network, now = /* @__PURE__ */ new Date()) {
  const area = areaOf(m, { parcel_id: h.parcelId, zip: h.zip });
  const sales = (await areaSales(m, area, h.location, now)).filter((s) => s.parcelId !== h.parcelId);
  const a = answer({ address: h.address, zip: area, sqft: h.sqft, yearBuilt: h.yearBuilt ?? void 0, lat: h.location?.lat ?? null, lng: h.location?.lng ?? null, facts: h.facts }, sales, box, now, network, m.value ?? {});
  return cleaned(a, h.zip);
}

// packages/engine/src/sources/rolls.ts
var text4 = (v) => String(v ?? "").replace(/\s+/g, " ").trim();
var num9 = (v) => {
  const n = Number(v);
  return v != null && v !== "" && Number.isFinite(n) && n > 0 ? n : null;
};
var size2 = (v) => {
  const n = num9(v);
  return n != null && n >= 300 && n <= 15e3 ? n : null;
};
var safe2 = (number, zip) => {
  if (!/^\d[\dA-Z-]{0,9}$/.test(number) || !/^\d{5}$/.test(zip)) throw new Error("not a house number and ZIP");
};
var PLUTO = "https://data.cityofnewyork.us/resource/64uk-42ks.json";
var NYC_HOUSE = /^(A\d|B\d|C0)$/;
var nyc = {
  url(number, zip) {
    safe2(number, zip);
    return `${PLUTO}?${new URLSearchParams({ $select: "bbl,address,zipcode,bldgclass,bldgarea,yearbuilt,latitude,longitude", $where: `zipcode='${zip}' AND starts_with(address,'${number} ')`, $limit: "500" })}`;
  },
  read(body) {
    if (!Array.isArray(body)) throw new Error("county service failed: no list in the answer");
    return body.filter((r) => NYC_HOUSE.test(text4(r.bldgclass))).map((r) => {
      const [lat, lng, yearBuilt] = [Number(r.latitude), Number(r.longitude), num9(r.yearbuilt)];
      return { parcelId: text4(r.bbl).split(".")[0], address: text4(r.address), zip: text4(r.zipcode), sqft: size2(r.bldgarea), yearBuilt, location: lat && lng ? { lat, lng } : null, facts: { yearBuilt } };
    }).filter((h) => h.parcelId && h.address);
  }
};
var WPRDC = "https://data.wprdc.org/api/3/action/datastore_search_sql";
var ROLL = '"9a1c60bd-f9f7-4aba-aeb7-af8c3aaa44e5"';
var PGH_HOUSES = ["SINGLE FAMILY", "TOWNHOUSE", "ROWHOUSE"];
var allegheny = {
  url(number, zip) {
    safe2(number, zip);
    const sql = `SELECT "PARID", "PROPERTYHOUSENUM", "PROPERTYFRACTION", "PROPERTYADDRESS", "PROPERTYUNIT", "PROPERTYZIP", "FINISHEDLIVINGAREA", "YEARBLT", "LOTAREA", "BEDROOMS", "FULLBATHS", "HALFBATHS", "STORIES", "STYLEDESC"
 FROM ${ROLL} WHERE "PROPERTYHOUSENUM" = '${Number.parseInt(number, 10)}' AND "PROPERTYZIP" = '${zip}' AND "USEDESC" IN (${PGH_HOUSES.map((x) => `'${x}'`).join(", ")}) LIMIT 500`;
    return `${WPRDC}?${new URLSearchParams({ sql: sql.replace(/\n */g, " ") })}`;
  },
  read(body) {
    const rows = body?.result?.records;
    if (!Array.isArray(rows)) throw new Error("county service failed: no list in the answer");
    return rows.map((r) => {
      const yearBuilt = num9(r.YEARBLT), unit = text4(r.PROPERTYUNIT);
      return {
        parcelId: text4(r.PARID),
        address: [text4(r.PROPERTYHOUSENUM), text4(r.PROPERTYFRACTION), text4(r.PROPERTYADDRESS), unit && !/^(UNIT|APT|#)/i.test(unit) ? `UNIT ${unit}` : unit].filter(Boolean).join(" "),
        zip: text4(r.PROPERTYZIP),
        sqft: size2(r.FINISHEDLIVINGAREA),
        yearBuilt,
        location: null,
        facts: { yearBuilt, lotSqft: num9(r.LOTAREA), beds: num9(r.BEDROOMS), baths: (num9(r.FULLBATHS) ?? 0) + 0.5 * (num9(r.HALFBATHS) ?? 0) || null, stories: num9(r.STORIES), style: text4(r.STYLEDESC) || null }
      };
    }).filter((h) => h.parcelId && h.address);
  }
};
var ROLLS = { "ny-nyc": nyc, "pa-allegheny": allegheny };

// packages/engine/src/sources/lookupLayers.ts
var LOOKUP_LAYERS = [
  { id: "tx-statewide", state: "TX", label: "Texas land parcels (TxGIO StratMap, from the county appraisal districts)", layer: "https://feature.geographic.texas.gov/arcgis/rest/services/Parcels/stratmap_land_parcels_48_most_recent/MapServer/0", identify: true, page: 2e3, order: "OBJECTID", mixed: true, fields: { id: "PROP_ID", idScope: "COUNTY", address: "SITUS_ADDR", zip: "SITUS_ZIP", owner: ["OWNER_NAME"], mail: ["MAIL_LINE2", "MAIL_CITY", "MAIL_STAT", "MAIL_ZIP"], mailState: "MAIL_STAT", yearBuilt: "YEAR_BUILT", value: "MKT_VALUE", use: "STAT_LAND_USE" }, terms: "Public domain (CC0) as published by the State of Texas; paging is switched off on the server, one spot at a time is answered.", checked: "2026-12-27" },
  { id: "wa-statewide", state: "WA", label: "Washington parcels (WaTech, all 39 counties)", layer: "https://services.arcgis.com/jsIt88o09Q0r1j8h/arcgis/rest/services/Current_Parcels/FeatureServer/0", page: 2e3, order: "OBJECTID", mixed: true, fields: { id: "PARCEL_ID_NR", address: "SITUS_ADDRESS", zip: "SITUS_ZIP_NR", mail: [], use: "LANDUSE_CD" }, terms: "Open data, any purpose including commercial. No owner names, so state law on lists of people doesn't come up.", checked: "2026-12-27" },
  { id: "ar-statewide", state: "AR", label: "Arkansas parcels (county assessors, Arkansas GIS Office)", layer: "https://gis.arkansas.gov/arcgis/rest/services/FEATURESERVICES/Planning_Cadastre/FeatureServer/6", page: 200, order: "objectid", mixed: true, fields: { id: "countyid", address: "adrlabel", zip: "adrzip5", owner: ["ownername"], mail: [], value: "totalvalue", use: "parceltype" }, terms: "None posted.", checked: "2026-12-27" },
  { id: "ut-statewide", state: "UT", label: "Utah parcels (UGRC)", layer: "https://services1.arcgis.com/99lidPhWCzftIe9K/arcgis/rest/services/UtahStatewideParcels/FeatureServer/0", page: 2e3, order: "OBJECTID", mixed: true, fields: { id: "PARCEL_ID", idScope: "County", address: "PARCEL_ADD", zip: "PARCEL_ZIP", mail: [] }, terms: "CC BY 4.0, Utah Geospatial Resource Center.", checked: "2026-12-27" },
  { id: "ca-los-angeles", state: "CA", label: "Los Angeles County parcels (Office of the Assessor)", layer: "https://public.gis.lacounty.gov/public/rest/services/LACounty_Cache/LACounty_Parcel/MapServer/0", page: 1e3, order: "OBJECTID", mixed: true, fields: { id: "AIN", address: "SitusAddress", zip: "SitusZIP", mail: [], sqft: "SQFTmain1", yearBuilt: "YearBuilt1", use: "UseDescription" }, terms: "None posted on the county's public server. No owner names published.", checked: "2026-12-27" },
  // the lead layer (`ga-fulton`) has fresher owners but no values: this is the finished 2026 digest, with the county's appraisal
  { id: "ga-fulton-digest", state: "GA", label: "Fulton County (Atlanta), GA: 2026 tax digest", layer: "https://services1.arcgis.com/AQDHTHDrZzfsFsB5/arcgis/rest/services/Tax_Parcels_2026/FeatureServer/1", page: 2e3, where: "LUCode IN ('101','106','107')", order: "OBJECTID", location: "centroid", fields: { id: "ParcelID", address: "Address", owner: ["Owner"], mail: ["OwnerAddr1", "OwnerAddr2"], value: "TotAppr", use: "LUCode" }, zipFromStreet: { street: ["AddrPreDir", "AddrStreet", "AddrSuffix", "AddrPosDir"], town: "TaxDist", mailZip: "OwnerAddr2" }, terms: "None posted.", checked: "2026-12-27" }
];

// supabase/functions/_shared/markets.ts
var COLS3 = "market,sale_key,parcel_id,address,street,zip,sale_date,price,sqft,lat,lng,arms_length,buyer_business,seller_business,facts";
var liveCache = null;
async function liveMarkets() {
  if (liveCache && Date.now() - liveCache.at < 6e4) return liveCache.ids;
  const v = (await select("app_config?key=eq.markets_live&select=value").catch(() => []))[0]?.value ?? "";
  liveCache = { at: Date.now(), ids: new Set(v.split(",").map((s) => s.trim()).filter((id) => id in LIVE_MARKETS || AUTO_MARKETS.some((m) => m.id === id))) };
  return liveCache.ids;
}
function marketForAddress(address) {
  const { zip } = splitAddress(address);
  if (!zip) return null;
  const coverage = coverageFor(zip);
  return coverage.market?.id === "detroit" ? null : { zip, coverage };
}
var marketIdForZip = (zip) => coverageFor(zip).market?.id ?? autoMarketFor(zip)?.id ?? null;
var sinceIso = (now = /* @__PURE__ */ new Date()) => {
  const d = new Date(now);
  d.setUTCMonth(d.getUTCMonth() - SALES_MONTHS);
  return d.toISOString().slice(0, 10);
};
async function pages2(path, max = 3e4) {
  const out = [];
  for (let off = 0; off < max; off += 5e3) {
    const page = await select(`${path}&limit=5000&offset=${off}`);
    out.push(...page);
    if (page.length < 5e3) break;
  }
  return out;
}
async function marketSalesNear(market, at, zip) {
  const base2 = `market_sales?market=eq.${market}&sale_date=gte.${sinceIso()}&select=${COLS3}&order=sale_date.desc`;
  if (!at) return fromMarketRows(await pages2(`${base2}&zip=eq.${encodeURIComponent(zip)}`));
  const b = boxAround(at.lat, at.lng, 1.6);
  return fromMarketRows(await pages2(`${base2}&lat=gte.${b.minLat}&lat=lte.${b.maxLat}&lng=gte.${b.minLng}&lng=lte.${b.maxLng}`));
}
async function salesHousesAt(markets, number, zip = null) {
  if (!markets.length || !/^\d+[A-Z]?$/.test(number)) return [];
  const forms = numberForms(number).map((n) => `street.like."${n} *"`).join(",");
  const rows = await select(
    `market_sales?market=in.(${markets.join(",")})&or=(${encodeURIComponent(forms)})${zip ? `&zip=eq.${zip}` : ""}&select=market,address,zip,parcel_id&order=sale_date.desc&limit=1000`
  );
  return rows.map((r) => ({ address: r.address, zip: r.zip, market: r.market, parcelId: r.parcel_id }));
}
async function findMarketParcel(market, address, zip, f = fetch) {
  const m = LIVE_MARKETS[market];
  if (!m) return null;
  const listed = m.findParcel ? await m.findParcel(address, zip, f) : null;
  if (listed) return listed;
  const typed = readAddress(address);
  if (!typed.number) return null;
  const h = pickHouse(typed, await salesHousesAt([market], typed.number, zip));
  if (!h) return null;
  const rows = await select(`market_sales?market=eq.${market}&address=eq.${encodeURIComponent(h.address)}&zip=eq.${h.zip}&select=${COLS3}&order=sale_date.desc&limit=20`);
  return parcelFromSales(fromMarketRows(rows), h.address);
}
var marketSource = (market) => autoMarketById(market)?.salesThrough ? `${autoMarketById(market).source}, house sales through ${autoMarketById(market).salesThrough}` : `${LIVE_MARKETS[market]?.source ?? autoMarketById(market)?.source ?? market}, house sales of the last ${SALES_MONTHS} months`;

// supabase/functions/_shared/findHouse.ts
var GEOCODER = "https://geocoding.geo.census.gov/geocoder/locations/onelineaddress";
var AROUND = 400;
var num10 = (v) => {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : null;
};
async function placeAddress(address, zip, f = fetch) {
  const r = await f(`${GEOCODER}?${new URLSearchParams({ address, benchmark: "Public_AR_Current", format: "json" })}`, { signal: AbortSignal.timeout(6e3) });
  if (!r.ok) throw new Error(`geocoder HTTP ${r.status}`);
  const b = await r.json();
  const all = (b.result?.addressMatches ?? []).map((m) => ({ lat: Number(m.coordinates?.y), lng: Number(m.coordinates?.x), zip: String(m.addressComponents?.zip ?? "") })).filter((p) => Number.isFinite(p.lat) && Number.isFinite(p.lng) && /^\d{5}$/.test(p.zip) && (!zip || p.zip === zip));
  return all.length && new Set(all.map((p) => p.zip)).size === 1 ? all[0] : null;
}
async function withZip(address, f = fetch) {
  const t = readAddress(address);
  if (t.zip || !t.number || !t.state || t.market) return address;
  const p = await placeAddress(address, null, f).catch(() => null);
  return p ? `${address.trim().replace(/,+$/, "")} ${p.zip}` : address;
}
async function layerHouses(c, houses, number, zip, at, f) {
  const col = String(c.fields.address);
  const numbered = c.state === "CT" ? `(${col} LIKE '${number} %' OR ${col} LIKE '% 0%${number}')` : `${col} LIKE '${number} %'`;
  const where = [`(${houses ?? c.where ?? "1=1"})`, numbered, ...at ? [] : [`${c.fields.zip} LIKE '${zip}%'`]].join(" AND ");
  const p = new URLSearchParams({
    where,
    outFields: [...new Set([c.fields.id, col, c.fields.zip, c.fields.sqft, c.fields.yearBuilt].filter(Boolean))].join(","),
    f: "json",
    // the statewide layers refuse a search around a spot unless degrees are asked for back
    outSR: "4326",
    ...c.location === "point" ? { returnGeometry: "true" } : { returnGeometry: "false", returnCentroid: "true" },
    ...at ? { geometry: `${at.lng},${at.lat}`, geometryType: "esriGeometryPoint", inSR: "4326", spatialRel: "esriSpatialRelIntersects", distance: String(AROUND), units: "esriSRUnit_Meter" } : {}
  });
  const r = await f(`${c.layer}/query?${p}`, { signal: AbortSignal.timeout(at ? 18e3 : 7e3) });
  if (!r.ok) throw new Error(`county service failed: HTTP ${r.status}`);
  const b = await r.json();
  if (b.error) throw new Error("county service failed: service error");
  return (b.features ?? []).map((x) => {
    const a = x.attributes, year = num10(a[c.fields.yearBuilt ?? ""]);
    return {
      parcelId: String(a[c.fields.id] ?? "").trim(),
      address: String(a[col] ?? "").replace(/\s+/g, " ").trim(),
      // New Jersey's layer has no house ZIP: the geocoder already matched the one typed
      zip: c.fields.zip ? String(a[c.fields.zip] ?? "").slice(0, 5) : zip,
      sqft: c.fields.sqft ? num10(a[c.fields.sqft]) : null,
      yearBuilt: year,
      location: arcPoint(x),
      facts: { yearBuilt: year }
    };
  }).filter((h) => h.parcelId && h.address);
}
function pickParcel(typed, houses) {
  const h = pickHouse(typed, houses.map((x) => ({ address: x.address, zip: x.zip, market: "" })));
  const same = h ? houses.filter((x) => x.address === h.address && x.zip === h.zip) : [];
  return same.find((x) => x.sqft) ?? same[0] ?? null;
}
async function findTypedHouse(m, address, zip, f = fetch) {
  const typed = readAddress(address);
  const number = typed.number?.match(/^\d+/)?.[0];
  if (m.size.from === "records") {
    if (!number || !/^\d{5}$/.test(zip)) return null;
    return m.id === "cook-suburbs" ? cookHouse(address, zip, f) : pickParcel(typed, await cityHomes(m.id).houses({ number, zip }, f));
  }
  if (m.find?.by === "roll") {
    const roll = ROLLS[m.find.layer];
    if (!roll || !typed.number || !/^\d{5}$/.test(zip)) return null;
    const look = async (t) => {
      const r = await f(roll.url(t.number, zip), { signal: AbortSignal.timeout(12e3) });
      if (!r.ok) throw new Error(`county service failed: HTTP ${r.status}`);
      return pickParcel(t, roll.read(await r.json()));
    };
    const hit2 = await look(typed);
    if (hit2 || m.id !== "ny-nyc" || !/^\d{4,5}$/.test(typed.number)) return hit2;
    const dashed = typed.number.replace(/(\d\d)$/, "-$1");
    return look({ ...typed, number: dashed, line: typed.line.replace(typed.number, dashed) });
  }
  const c = [...ARC_COUNTIES, ...LOOKUP_LAYERS].find((x) => x.id === m.find?.layer);
  if (!number || !c || !/^\d{5}$/.test(zip)) return null;
  let hit = null, failed = null;
  if (m.find.by === "zip") {
    try {
      hit = pickParcel(typed, await layerHouses(c, m.find.where, number, zip, null, f));
    } catch (e) {
      failed = e;
    }
  }
  if (!hit) {
    try {
      const at = await placeAddress(`${typed.line}, ${m.state} ${zip}`, zip, f);
      if (at) {
        hit = pickParcel(typed, await layerHouses(c, m.find.where, number, zip, at, f));
        failed = null;
      }
    } catch (e) {
      failed = e;
    }
  }
  if (!hit && m.area === "zip") {
    const sold = pickHouse(typed, await salesHousesAt([m.id], number, zip));
    if (sold) {
      const rows = await select(`market_sales?market=eq.${m.id}&address=eq.${encodeURIComponent(sold.address)}&zip=eq.${zip}&select=address,zip,sale_date,price,sqft,lat,lng,arms_length,buyer_business,seller_business,parcel_id,facts&order=sale_date.desc&limit=20`);
      const own = rows.filter((r) => !m.only || r.facts?.style === m.only);
      if (own.length) return parcelFromSales(fromMarketRows(own), sold.address);
    }
  }
  if (!hit && failed) throw failed;
  if (hit && !hit.sqft && (m.size.from === "own-sale" || m.size.from === "fulton")) {
    const z = (await houseSizes(m, [hit.parcelId], f)).get(hit.parcelId);
    if (z) hit = { ...hit, sqft: z.sqft, yearBuilt: hit.yearBuilt ?? z.yearBuilt, facts: z.facts ?? hit.facts };
  }
  return hit;
}

// packages/engine/src/areaModelData.ts
var AREA_MODELS = {
  "ga-dekalb": { "asOf": "2026-12-11", "sales": 7156, "minValue": 70456, "maxValue": 1380518, "grade": { "tests": 3831, "medianError": 0.117, "lowOver15": 0.1232, "inRange": 0.5239, "from": "2026-05-21", "to": "2026-11-17" }, "curve": [{ "x": 12.0173, "y": 12.0012 }, { "x": 12.2622, "y": 12.244 }, { "x": 12.3838, "y": 12.3773 }, { "x": 12.501, "y": 12.5071 }, { "x": 12.6406, "y": 12.6387 }, { "x": 12.8158, "y": 12.8353 }, { "x": 13.0311, "y": 13.0655 }, { "x": 13.22, "y": 13.2778 }, { "x": 13.4225, "y": 13.4784 }, { "x": 13.8319, "y": 13.8927 }], "areas": { "30002": { "shift": 0.0182, "sales": 54 }, "30012": { "shift": -0.0861, "sales": 1 }, "30021": { "shift": 0.0246, "sales": 61 }, "30030": { "shift": 4e-3, "sales": 357 }, "30032": { "shift": 75e-4, "sales": 517 }, "30033": { "shift": -27e-4, "sales": 415 }, "30034": { "shift": -5e-3, "sales": 399 }, "30035": { "shift": -0.0303, "sales": 211 }, "30038": { "shift": -0.0384, "sales": 376 }, "30039": { "shift": -0.028, "sales": 13 }, "30058": { "shift": -97e-4, "sales": 598 }, "30072": { "shift": -0.0126, "sales": 13 }, "30079": { "shift": -53e-4, "sales": 63 }, "30083": { "shift": 0.0121, "sales": 426 }, "30084": { "shift": 0.0219, "sales": 294 }, "30087": { "shift": 0.016, "sales": 228 }, "30088": { "shift": -84e-4, "sales": 324 }, "30094": { "shift": 86e-4, "sales": 2 }, "30288": { "shift": 0.0307, "sales": 30 }, "30294": { "shift": 3e-3, "sales": 140 }, "30306": { "shift": 0.0682, "sales": 113 }, "30307": { "shift": 0.0166, "sales": 216 }, "30316": { "shift": -42e-4, "sales": 301 }, "30317": { "shift": 0.0127, "sales": 234 }, "30319": { "shift": 23e-4, "sales": 482 }, "30324": { "shift": -0.0142, "sales": 95 }, "30329": { "shift": -77e-4, "sales": 139 }, "30338": { "shift": 0.0322, "sales": 286 }, "30339": { "shift": -18e-4, "sales": 1 }, "30340": { "shift": -68e-4, "sales": 116 }, "30341": { "shift": -51e-4, "sales": 274 }, "30345": { "shift": -89e-4, "sales": 226 }, "30346": { "shift": -0.0274, "sales": 17 }, "30350": { "shift": 78e-4, "sales": 8 }, "30360": { "shift": -0.0382, "sales": 126 } }, "spread": [{ "upTo": 255200, "low": 0.7356, "high": 1.1819 }, { "upTo": 466100, "low": 0.8546, "high": 1.1128 }, { "upTo": 9007199254740991, "low": 0.8601, "high": 1.1427 }] },
  "ga-fulton": { "asOf": "2025-12-31", "sales": 10006, "valueYear": 2025, "goodFor": 550, "minValue": 129500, "maxValue": 1904060, "grade": { "tests": 9813, "medianError": 0.1282, "lowOver15": 0.0618, "inRange": 0.5633, "from": "2025-01-01", "to": "2025-12-31" }, "curve": [{ "x": 11.9785, "y": 12.2474 }, { "x": 12.2904, "y": 12.373 }, { "x": 12.5051, "y": 12.5364 }, { "x": 12.6907, "y": 12.7178 }, { "x": 12.8553, "y": 12.9263 }, { "x": 13.0495, "y": 13.1703 }, { "x": 13.2412, "y": 13.3807 }, { "x": 13.4301, "y": 13.5668 }, { "x": 13.6633, "y": 13.8048 }, { "x": 14.1506, "y": 14.283 }], "areas": { "30004": { "shift": 0.0389, "sales": 571 }, "30005": { "shift": 0.077, "sales": 264 }, "30009": { "shift": 0.0268, "sales": 265 }, "30022": { "shift": 0.1227, "sales": 645 }, "30024": { "shift": -0.0988, "sales": 26 }, "30075": { "shift": 0.0916, "sales": 512 }, "30076": { "shift": 0.087, "sales": 427 }, "30097": { "shift": -77e-4, "sales": 190 }, "30213": { "shift": -0.0309, "sales": 372 }, "30268": { "shift": -0.0159, "sales": 82 }, "30291": { "shift": -0.0597, "sales": 181 }, "30296": { "shift": -0.0488, "sales": 48 }, "30303": { "shift": -0.1884, "sales": 20 }, "30305": { "shift": -0.038, "sales": 435 }, "30306": { "shift": 0.0343, "sales": 199 }, "30307": { "shift": 0.0699, "sales": 79 }, "30308": { "shift": -0.0864, "sales": 238 }, "30309": { "shift": -0.0953, "sales": 511 }, "30310": { "shift": 0.0324, "sales": 238 }, "30311": { "shift": 94e-4, "sales": 176 }, "30312": { "shift": -0.0322, "sales": 238 }, "30313": { "shift": -0.1104, "sales": 18 }, "30314": { "shift": 34e-4, "sales": 104 }, "30315": { "shift": -0.0794, "sales": 206 }, "30316": { "shift": -56e-4, "sales": 140 }, "30317": { "shift": -0.0359, "sales": 7 }, "30318": { "shift": -0.0326, "sales": 547 }, "30319": { "shift": -26e-4, "sales": 55 }, "30324": { "shift": -0.0969, "sales": 252 }, "30326": { "shift": -0.0596, "sales": 105 }, "30327": { "shift": 0.0762, "sales": 255 }, "30328": { "shift": 0.0301, "sales": 530 }, "30331": { "shift": -9e-3, "sales": 428 }, "30336": { "shift": -0.0138, "sales": 9 }, "30337": { "shift": 0.0435, "sales": 88 }, "30338": { "shift": 0.0557, "sales": 11 }, "30339": { "shift": -0.0129, "sales": 24 }, "30342": { "shift": 0.0514, "sales": 318 }, "30344": { "shift": -0.0636, "sales": 185 }, "30349": { "shift": -0.0388, "sales": 570 }, "30350": { "shift": 0.0558, "sales": 263 }, "30354": { "shift": -0.0372, "sales": 98 }, "30363": { "shift": -0.1362, "sales": 76 } }, "spread": [{ "upTo": 313100, "low": 0.8542, "high": 1.2056 }, { "upTo": 579500, "low": 0.847, "high": 1.1322 }, { "upTo": 9007199254740991, "low": 0.8326, "high": 1.1432 }] }
};

// packages/engine/src/areaEstimate.ts
var MIN_AREA_SALES = 8;
function curveAt(curve, x) {
  if (x <= curve[0].x) return curve[0].y + (x - curve[0].x);
  const last = curve[curve.length - 1];
  if (x >= last.x) return last.y + (x - last.x);
  const i = curve.findIndex((c) => c.x >= x), a = curve[i - 1], b = curve[i];
  return a.y + (b.y - a.y) * (x - a.x) / (b.x - a.x || 1);
}
var midOf = (m, area, value) => Math.exp(curveAt(m.curve, Math.log(value)) + (m.areas[area]?.shift ?? 0));
function estimateFrom(m, area, value) {
  const a = m.areas[area];
  if (!(value > 1e3) || !a || a.sales < MIN_AREA_SALES) return null;
  const mid = midOf(m, area, value), s = m.spread.find((x) => value <= x.upTo) ?? m.spread[m.spread.length - 1];
  const r = (n) => Math.round(n / 1e3) * 1e3;
  return { low: r(mid * s.low), mid: r(mid), high: r(mid * s.high), areaSales: a.sales };
}

// packages/engine/src/recordEstimate.ts
var STALE_DAYS = 180;
var SAME = { "ga-fulton-digest": "ga-fulton" };
var modelIdOf = (ref) => {
  const [kind, market] = ref.split("|");
  return kind === "p" && market ? SAME[market] ?? market : null;
};
function withEstimate(r, today = /* @__PURE__ */ new Date(), models = AREA_MODELS, base2 = null) {
  const id = modelIdOf(r.ref), m = id ? models[id] : void 0, value = m?.valueYear ? base2 : r.countyValue;
  if (!m || !value || !/^residential/i.test(r.kind ?? "") || value < m.minValue || value > m.maxValue) return r;
  if (m.valueYear && r.countyValue && (r.countyValue / value > 1.5 || r.countyValue / value < 2 / 3)) return r;
  if (today.getTime() - Date.parse(m.asOf) > (m.goodFor ?? STALE_DAYS) * 864e5) return r;
  const e = estimateFrom(m, r.zip, value);
  return e ? { ...r, estimate: { ...e, asOf: m.asOf, typicalMiss: m.grade.medianError, ...m.valueYear ? { valueYear: m.valueYear } : {} } } : r;
}

// supabase/functions/_shared/estimate.ts
var FULTON = "https://services1.arcgis.com/AQDHTHDrZzfsFsB5/arcgis/rest/services";
var DIGESTS = {
  "ga-fulton": { year: 2025, base: `${FULTON}/Tax_Parcels_2025/FeatureServer/0/query`, newest: `${FULTON}/Tax_Parcels_2026/FeatureServer/1/query` }
};
async function valueIn(url, parcel, f) {
  const ids2 = [.../* @__PURE__ */ new Set([parcel, parcel.replace(/\s+/g, " "), parcel.replace(/\s+LL/, "  LL")])].map((x) => `'${x}'`).join(",");
  const q = new URLSearchParams({ where: `ParcelID IN (${ids2}) AND ImprAppr>0 AND LUCode IN ('101','106','107')`, outFields: "TotAppr", returnGeometry: "false", resultRecordCount: "2", f: "json" });
  const res = await f(`${url}?${q}`, { signal: AbortSignal.timeout(3500) });
  const rows = res.ok ? (await res.json()).features ?? [] : [];
  return rows.length === 1 ? Number(rows[0].attributes.TotAppr) || null : null;
}
async function estimated(r, f = fetch) {
  const id = modelIdOf(r.ref), year = id ? AREA_MODELS[id]?.valueYear : void 0;
  if (!year) return withEstimate(r);
  const d = DIGESTS[id], parcel = r.parcelId ?? "";
  if (d?.year !== year || !/^[\w -]+$/.test(parcel)) return r;
  try {
    const [base2, newest] = await Promise.all([valueIn(d.base, parcel, f), r.countyValue ?? valueIn(d.newest, parcel, f)]);
    return base2 && newest ? withEstimate({ ...r, countyValue: newest }, /* @__PURE__ */ new Date(), AREA_MODELS, base2) : r;
  } catch {
    return r;
  }
}

// supabase/functions/_shared/anyHouse.ts
var CENSUS = "https://geocoding.geo.census.gov/geocoder/geographies/onelineaddress";
var CENSUS_BATCH = "https://geocoding.geo.census.gov/geocoder/locations/addressbatch";
var NAD = "https://services.arcgis.com/xOi1kZaI0eWDREZv/arcgis/rest/services/Address_Points_from_National_Address_Database_view/FeatureServer/0/query";
var FEMA = "https://services2.arcgis.com/FiaPA4ga0iQKduv3/arcgis/rest/services/USA_Structures_View/FeatureServer/0/query";
var ZCTA = "https://tigerweb.geo.census.gov/arcgis/rest/services/TIGERweb/PUMA_TAD_TAZ_UGA_ZCTA/MapServer/1/query";
var AROUND2 = 400;
var BUDGET = 24e3;
var LAYERS = [...ARC_COUNTIES, ...LOOKUP_LAYERS];
var str = (v) => String(v ?? "").replace(/\s+/g, " ").trim();
var stated = (v) => /^not stated$/i.test(str(v)) ? "" : str(v);
async function get(url, params, ms, f) {
  const r = await f(`${url}?${new URLSearchParams(params)}`, { signal: AbortSignal.timeout(ms) });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  const b = await r.json();
  if (b.error) throw new Error("service error");
  return b;
}
var features = (b) => b.features ?? [];
var around = (at, metres) => ({
  geometry: `${at.lng},${at.lat}`,
  geometryType: "esriGeometryPoint",
  inSR: "4326",
  spatialRel: "esriSpatialRelIntersects",
  ...metres ? { distance: String(metres), units: "esriSRUnit_Meter" } : {}
});
async function censusSpots(address, f = fetch) {
  const b = await get(CENSUS, { address: address.slice(0, 100), benchmark: "Public_AR_Current", vintage: "Current_Current", layers: "Counties", format: "json" }, 7e3, f);
  return (b.result?.addressMatches ?? []).map((m) => ({
    address: str(m.matchedAddress).split(",")[0],
    city: str(m.addressComponents?.city) || null,
    state: str(m.addressComponents?.state) || null,
    zip: str(m.addressComponents?.zip),
    county: m.geographies?.Counties?.[0]?.NAME ?? null,
    lat: Number(m.coordinates?.y),
    lng: Number(m.coordinates?.x),
    from: "census"
  })).filter((s) => s.address && /^\d{5}$/.test(s.zip) && Number.isFinite(s.lat) && Number.isFinite(s.lng));
}
var lead = (t) => t.number?.match(/^\d+/)?.[0] ?? null;
async function nadSpots(t, where, ms, f) {
  const n = lead(t);
  if (!n) return [];
  const back = t.number.match(/^\d+-(\d+)$/)?.[1];
  const b = await get(NAD, {
    where: back ? `Add_Number IN (${n},${back})` : `Add_Number=${n}`,
    ...where,
    returnGeometry: "false",
    resultRecordCount: "500",
    f: "json",
    outFields: "AddNo_Full,StNam_Full,Post_City,Inc_Muni,County,State,Zip_Code,Longitude,Latitude"
  }, ms, f);
  return features(b).map(({ attributes: a }) => ({
    address: `${str(a.AddNo_Full)} ${str(a.StNam_Full)}`.trim(),
    city: stated(a.Post_City) || stated(a.Inc_Muni) || null,
    state: str(a.State) || null,
    zip: str(a.Zip_Code).slice(0, 5),
    county: stated(a.County) || null,
    lat: Number(a.Latitude),
    lng: Number(a.Longitude),
    from: "nad"
  })).filter((s) => s.address && s.lat && s.lng);
}
async function zipBox(zip, f) {
  const e = (await get(ZCTA, { where: `ZCTA5='${zip}'`, returnGeometry: "false", returnExtentOnly: "true", outSR: "4326", f: "json" }, 6e3, f)).extent;
  if (!e || !Number.isFinite(Number(e.xmin))) return null;
  return { geometry: JSON.stringify({ xmin: e.xmin, ymin: e.ymin, xmax: e.xmax, ymax: e.ymax }), geometryType: "esriGeometryEnvelope", inSR: "4326", spatialRel: "esriSpatialRelIntersects" };
}
var nadInZip = async (t, zip, box, ms, f) => box ? (await nadSpots(t, box, ms, f)).filter((s) => !s.zip || s.zip === zip) : [];
async function femaInZip(t, zip, f) {
  const n = lead(t);
  if (!n) return [];
  const b = await get(FEMA, { where: `PROP_ZIP='${zip}' AND PROP_ADDR LIKE '${t.number.replace(/[^\dA-Z-]/g, "")} %'`, outFields: "PROP_ADDR,PROP_CITY,PROP_CNTY,PROP_ZIP,LATITUDE,LONGITUDE", returnGeometry: "false", resultRecordCount: "500", f: "json" }, 9e3, f);
  return features(b).map(({ attributes: a }) => ({
    address: str(a.PROP_ADDR),
    city: stated(a.PROP_CITY) || null,
    state: stateForZip(zip),
    zip,
    county: stated(a.PROP_CNTY) || null,
    lat: Number(a.LATITUDE),
    lng: Number(a.LONGITUDE),
    from: "fema"
  })).filter((s) => s.address && s.lat && s.lng);
}
var STATE_WORDS = "ALABAMA|ALASKA|ARIZONA|ARKANSAS|CALIFORNIA|COLORADO|IDAHO|INDIANA|IOWA|KANSAS|KENTUCKY|LOUISIANA|MAINE|MICHIGAN|MINNESOTA|MISSISSIPPI|MISSOURI|MONTANA|NEBRASKA|NEVADA|OHIO|OKLAHOMA|OREGON|TENNESSEE|TEXAS|UTAH|VERMONT|VIRGINIA|WISCONSIN|WYOMING|[A-Z]{2}";
function roads(line) {
  const n = "(?=\\d+[A-Z]?\\b)", rd = "(?:ROAD|RD|HIGHWAY|HWY|ROUTE|RTE|RT)";
  return line.toUpperCase().replace(/[.#()]/g, " ").replace(/\s+/g, " ").trim().replace(new RegExp(`\\b(?:(?:COUNTY|CNTY|CTY|CO) ${rd}|CR) ${n}`), "CR ").replace(new RegExp(`\\b(?:FARM TO MARKET|FM)(?: ${rd})? ${n}`), "FM ").replace(new RegExp(`\\b(?:RANCH TO MARKET|RANCH|RM|RR)(?: ${rd})? ${n}`), "RM ").replace(new RegExp(`\\b(?:TOWNSHIP|TWP) ${rd} ${n}`), "TR ").replace(new RegExp(`\\b(?:(?:UNITED STATES|U S|US|STATE|ST|${STATE_WORDS}) )?(?:STATE )?(?:HIGHWAY|HWY|ROUTE|RTE|RT) ${n}`), "HWY ").replace(new RegExp(`\\b(?:STATE (?:ROAD|RD)|SR|SH) ${n}`), "HWY ").replace(/\b(CR|FM|RM|TR|HWY) (\d+[A-Z]?) (?:ROAD|RD|HIGHWAY|HWY)\b/, "$1 $2");
}
var read = (t) => ({ ...t, line: roads(t.line) });
var asHouse = (s) => ({ address: s.address, zip: s.zip, market: "", state: s.state, city: s.city });
var DIR = /^\S+ (?:N|S|E|W|NE|NW|SE|SW|NORTH|SOUTH|EAST|WEST) (?=\S+ \S)|\s(?:N|S|E|W|NE|NW|SE|SW|NORTH|SOUTH|EAST|WEST)$/;
function pickOne(typed, items) {
  const t = read(typed);
  const hs = items.map((x, i) => ({ address: roads(x.address), zip: x.zip, market: "", ref: String(i) }));
  const h = pickHouse(t, hs);
  if (h) return items[Number(h.ref)];
  if (!DIR.test(t.line)) return null;
  const close = rankHouses(t, hs.filter((x) => matchScore(t, x) >= 90), 5);
  return close.length === 1 && matchScore(t, close[0]) === 90 && !DIR.test(close[0].address) ? items[Number(close[0].ref)] : null;
}
var pickSpot = (t, spots) => pickOne(t, spots);
async function buildingAt(t, at, f) {
  const b = await get(FEMA, { where: "1=1", ...around(at, at.from === "census" ? 150 : 40), outFields: "OCC_CLS,PRIM_OCC,PROP_ADDR,PROP_ZIP,SQFEET,OUTBLDG,LATITUDE,LONGITUDE", returnGeometry: "false", resultRecordCount: "200", f: "json" }, 8e3, f);
  const all = features(b).map((x) => x.attributes).filter((a2) => Number(a2.SQFEET) > 0);
  const named = all.filter((a2) => str(a2.PROP_ADDR) && matchScore({ ...read(t), zip: null }, { address: roads(str(a2.PROP_ADDR)), zip: "" }) === 100).sort((x, y) => Number(y.SQFEET) - Number(x.SQFEET));
  const homes = all.filter((a2) => !str(a2.PROP_ADDR));
  const a = named[0] ?? (at.from !== "census" && all.length === 1 ? homes[0] : void 0);
  return a ? { footprint: Math.round(Number(a.SQFEET)), use: stated(a.PRIM_OCC) || stated(a.OCC_CLS) || null } : null;
}
async function layerParcels(c, t, zip, where, ms, f) {
  const x = c.fields, spot = "from" in where && "lat" in where ? where : null;
  const zips2 = { get: () => zip };
  const parcels = (rows) => rows.map((a) => ({ p: arcCountyParcel(c, a, zips2), at: null })).filter((r) => r.p != null);
  if (c.identify) {
    if (!spot || spot.from === "census") return [];
    const d = 2e-3;
    const b2 = await get(`${c.layer.replace(/\/\d+$/, "")}/identify`, { geometry: `${spot.lng},${spot.lat}`, geometryType: "esriGeometryPoint", sr: "4326", layers: `all:${c.layer.split("/").pop()}`, tolerance: "2", mapExtent: [spot.lng - d, spot.lat - d, spot.lng + d, spot.lat + d].join(","), imageDisplay: "600,600,96", returnGeometry: "false", f: "json" }, ms, f);
    return parcels((b2.results ?? []).map((r) => Object.fromEntries(Object.entries(r.attributes).map(([k, v]) => [k, v === "Null" ? null : v]))));
  }
  const cols = [x.id, x.idScope, x.address, x.zip, x.owner, x.mail, x.mailState, x.sqft, x.yearBuilt, x.value, x.saleDate, x.salePrice, x.use, c.residential?.field, c.optOut, c.zipFromStreet?.street, c.zipFromStreet?.town].flat().filter(Boolean);
  const n = lead(t), one = typeof x.address === "string" ? x.address : null;
  if (!spot && !one) return [];
  const filter = [c.where, spot ? null : `(${one} LIKE '${n} %' OR ${one} LIKE '0%${n} %')`].filter(Boolean).map((w) => `(${w})`).join(" AND ") || "1=1";
  const b = await get(`${c.layer}/query`, {
    where: filter,
    ...spot ? around(spot, spot.from === "census" ? AROUND2 : 60) : where,
    outFields: [...new Set(cols)].join(","),
    outSR: "4326",
    f: "json",
    ...spot ? { returnGeometry: "false" } : c.location === "point" ? { returnGeometry: "true" } : { returnGeometry: "false", returnCentroid: "true" }
  }, ms, f);
  if (spot) return parcels(features(b).map((r) => r.attributes));
  return (b.features ?? []).flatMap((r) => parcels([r.attributes]).map((q) => ({ ...q, at: arcPoint(r) })));
}
var asRecord = (c, { p }, zip, at) => recordFromParcel({ market: c.id, parcel_id: p.parcelId, owner: p.owner, zip, use_kind: p.propertyClass || null, year_built: p.yearBuilt ?? null, data: { ...p, marketValue: p.assessed || null, lat: at?.lat ?? null, lng: at?.lng ?? null }, source_as_of: null });
var layersOf = (state) => LAYERS.filter((c) => c.state === state);
async function parcelNear(t, state, zip, where, ms, f) {
  const got = [];
  let hit = () => {
  };
  const first = new Promise((r) => {
    hit = r;
  });
  const all = Promise.all(layersOf(state).map(async (c) => {
    const all2 = await layerParcels(c, t, zip, where, ms, f).catch(() => []);
    const spot = "from" in where;
    const p = pickOne(spot ? { ...t, zip: null } : t, all2.map((r) => ({ address: r.p.address, zip: spot ? "" : r.p.zip, r })));
    if (p) {
      got.push(asRecord(c, p.r, zip, spot ? where : p.r.at));
      hit();
    }
  }));
  await Promise.race([all, first.then(() => new Promise((r) => setTimeout(r, 1500)))]);
  return got.sort((a, b) => facts(b) - facts(a))[0] ?? null;
}
var facts = (r) => [r.owner, r.sqft, r.yearBuilt, r.countyValue, r.lastSale].filter((v) => v != null).length;
var STATES2 = "AL AK AZ AR CA CO CT DE DC FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY".split(" ");
var TIES = 8;
var fields = (line) => [...line.matchAll(/"((?:[^"]|"")*)"/g)].map((m) => m[1].replace(/""/g, '"'));
async function acrossStates(input, ms = 1e4, f = fetch) {
  const t = readAddress(input), reads = townReadings(input), clean3 = (s) => s.replace(/[",\r\n]/g, " ").slice(0, 80);
  const asks = reads.flatMap((r2, i) => r2.city ? [{ ...r2, i }] : []).concat(reads[0].city ? [{ street: reads[0].street, city: "", i: 0 }] : reads.filter((r2) => !r2.city).map((r2) => ({ ...r2, i: 0 })));
  const body = new FormData();
  body.append("benchmark", "Public_AR_Current");
  body.append("addressFile", new Blob([asks.flatMap((a, k) => STATES2.map((s) => `${k}-${s},${clean3(a.street)},${clean3(a.city)},${s},`)).join("\n")], { type: "text/csv" }), "a.csv");
  const r = await f(CENSUS_BATCH, { method: "POST", body, signal: AbortSignal.timeout(ms) });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  const got = [], ties = [];
  for (const row of (await r.text()).split("\n").map(fields)) {
    const [ask, state] = (row[0] ?? "").split("-");
    if (row[2] === "Tie") ties.push({ ask: Number(ask), state });
    if (row[2] !== "Match") continue;
    const m = (row[4] ?? "").split(",").map((x) => x.trim()), [lng, lat] = (row[5] ?? "").split(",").map(Number);
    if (m.length === 4 && /^\d{5}$/.test(m[3]) && Number.isFinite(lat)) got.push({ ask: Number(ask), spot: { address: m[0], city: m[1] || null, state: m[2] || null, zip: m[3], county: null, lat, lng, from: "census" } });
  }
  const open2 = asks.flatMap((a, k) => {
    const own = ties.filter((x) => x.ask === k);
    return a.city ? own.slice(0, 4) : own.length > TIES ? [] : own;
  });
  const many = asks.some((a, k) => !a.city && ties.filter((x) => x.ask === k).length > TIES);
  await Promise.all(open2.map(async ({ ask, state }) => {
    const a = asks[ask];
    for (const spot of await censusSpots([a.street, a.city, state].filter(Boolean).join(", "), f).catch(() => [])) got.push({ ask, spot });
  }));
  const out = { here: [], exact: [], close: [], many };
  const seen = /* @__PURE__ */ new Set();
  const scored = got.map((g) => ({ ...g, score: matchScore(read({ ...t, line: asks[g.ask].street, zip: null }), { address: roads(g.spot.address), zip: g.spot.zip }) }));
  for (const { spot, ask, score } of scored.sort((a, b) => b.score - a.score || a.ask - b.ask || (a.spot.state ?? "").localeCompare(b.spot.state ?? ""))) {
    const a = asks[ask];
    const key = `${spot.address}|${spot.zip}`, inTown = sameTown(a.city, spot.city);
    if (!score || a.city && !inTown || seen.has(key)) continue;
    seen.add(key);
    if (inTown && score >= 90) out.here.push(spot);
    else if (score >= 90) out.exact.push(spot);
    else out.close.push(spot);
  }
  return out;
}
async function placesLike(text5, f = fetch) {
  const t = readAddress(text5);
  if (!t.number || t.line.replace(/^\S+\s*/, "").length < 3) return [];
  if (!t.zip && !t.state && !t.market) {
    if (t.line.replace(/^\S+\s*/, "").length < 4) return [];
    const c = await acrossStates(text5, 5e3, f).catch(() => null);
    return c ? (c.here.length ? c.here : c.exact.length ? c.exact : c.close).slice(0, 8) : [];
  }
  const spots = (await censusSpots(text5, f).catch(() => [])).filter((s) => !t.state || !s.state || s.state === t.state);
  const best = rankHouses(read(t), spots.map((s, i) => ({ ...asHouse(s), address: roads(s.address), ref: String(i) })), 3);
  return best.map((h) => spots[Number(h.ref)]);
}
var firstFound = (tries) => new Promise((done) => {
  let left = tries.length;
  const one = (v) => {
    if (v || --left === 0) done(v);
  };
  if (!left) done(null);
  tries.forEach((p) => p.then(one, () => one(null)));
});
async function findAnywhere(address, why = null, budget = BUDGET, f = fetch) {
  const t = readAddress(address), started = Date.now();
  if (!t.number) return { record: null, choices: [], unsure: false };
  if (!t.zip && !t.state && !t.market) {
    const c = await acrossStates(address, 1e4, f).catch(() => null);
    if (!c) return { record: null, choices: [], unsure: true };
    if (c.here.length === 1) return findAnywhere(`${c.here[0].address}, ${c.here[0].state} ${c.here[0].zip}`, why, budget - (Date.now() - started), f);
    const say = c.here.length ? c.here : c.exact.length ? c.exact : c.close;
    if (!c.here.length && c.many) return { record: null, choices: [], unsure: false, many: true };
    return { record: null, choices: say.slice(0, 8).map(asHouse), unsure: false, many: !c.here.length && say.length > 8 };
  }
  const left = (most) => Math.max(1e3, Math.min(most, budget - (Date.now() - started)));
  let unsure = false;
  const ask = (p) => p.catch(() => {
    unsure = true;
    return [];
  });
  const done = (r, by2, more2) => ({ record: { ...r, ...more2, kind: r.kind ?? more2.building?.use ?? null, confirmedBy: by2, why: why ?? r.why }, choices: [], unsure: false });
  const census = (await ask(censusSpots(address, f))).filter((s) => !t.state || !s.state || s.state === t.state);
  const placed = pickSpot(t, census);
  const near2 = placed ?? census[0] ?? null;
  let listed = near2 ? await ask(nadSpots(t, around(near2, AROUND2), left(8e3), f)) : [];
  let at = pickSpot(t, listed);
  const zip = t.zip ?? (new Set(census.map((s) => s.zip)).size === 1 ? census[0].zip : null);
  const state = t.state ?? (zip ? stateForZip(zip) : null);
  if (!at && !placed && zip) {
    const box = zipBox(zip, f).catch(() => null);
    const keep = async (p) => {
      const got = await ask(p);
      listed = [...listed, ...got];
      return pickSpot(t, got);
    };
    const found = await firstFound([
      keep(femaInZip(t, zip, f)),
      keep(box.then((b) => nadInZip(t, zip, b, left(16e3), f))),
      box.then((b) => b ? parcelNear(t, state, zip, b, left(12e3), f) : null)
    ]);
    if (found && "ref" in found) return done(await estimated(found, f), "parcel", { city: null, county: null, building: null });
    at = found;
  }
  if (at && placed && placed.address.split(" ").length > at.address.split(" ").length) at = { ...at, address: placed.address };
  at = at ? { ...at, city: at.city ?? placed?.city ?? null, county: at.county ?? placed?.county ?? null, zip: at.zip || zip || "" } : placed;
  if (!at) return { record: null, choices: rankHouses(read(t), listed.concat(census).map(asHouse), 6), unsure };
  const spot = at, where = spot.state ?? stateForZip(spot.zip);
  const [building, parcel] = await Promise.all([
    buildingAt(t, spot, f).catch(() => null),
    parcelNear(t, where, spot.zip, spot, left(1e4), f)
  ]);
  const more = { city: spot.city, county: spot.county, building };
  if (parcel) return done(await estimated(parcel, f), "parcel", more);
  const by = spot.from === "census" && building ? "building" : spot.from;
  return done(recordFromAddress({ ...spot, state: where, ...more, confirmedBy: by }), by, more);
}

// supabase/functions/_shared/addresses.ts
var VALUED = { "pa-philadelphia": "philadelphia", cook: "cook", "oh-cleveland": "cuyahoga", "oh-franklin": "oh-franklin", "dc-washington": "dc-washington" };
var valuedMarket = (source) => VALUED[source] ?? null;
async function addressesLike(t, near2 = []) {
  const { exact, loose } = addressKeys(t);
  if (!exact.length) return [];
  try {
    const rows = await rpc("find_addresses", { p_exact: exact, p_loose: loose, p_zip: t.zip, p_state: t.zip ? null : t.state ?? null, p_near: near2.slice(0, 50) });
    return rows.map((r) => ({
      address: r.address.trim(),
      zip: (r.zip ?? "").slice(0, 5),
      market: r.market,
      state: r.state,
      ref: r.kind === "p" ? `p|${r.market}|${r.id}` : `d|${r.market}|${r.id}|${r.n}`
    }));
  } catch (e) {
    console.error("find_addresses failed", String(e).slice(0, 200));
    return [];
  }
}
async function recordByRef(ref) {
  const [kind, market, ...rest] = ref.split("|");
  if (!market || !rest.length) return null;
  if (kind === "p") {
    const [row] = await select(`market_parcels?market=${eq(market)}&parcel_id=${eq(rest.join("|"))}&select=market,parcel_id,owner,zip,use_kind,year_built,data,source_as_of&limit=1`);
    return row ? estimated(recordFromParcel(row)) : null;
  }
  if (kind !== "d" || rest.length < 2) return null;
  const n = Number(rest[rest.length - 1]), key = rest.slice(0, -1).join("|");
  if (!Number.isInteger(n)) return null;
  const [[deal], [at]] = await Promise.all([
    select(`market_deals?market=${eq(market)}&deal_key=${eq(key)}&select=market,deal_key,sale_date,price,buyer,zip,data,source_as_of&limit=1`),
    select(`market_deal_addresses?market=${eq(market)}&deal_key=${eq(key)}&n=eq.${n}&select=address&limit=1`)
  ]);
  return deal && at ? recordFromDeal(deal, at.address, n, null) : null;
}

// packages/engine/src/stateIndex.ts
var STATE_INDEX_START = 2010;
var STATE_INDEX = {
  AK: [2109, 2232, 2249, 2211, 2211, 2237, 2284, 2227, 2154, 2251, 2292, 2263, 2247, 2315, 2314, 2313, 2275, 2370, 2374, 2394, 2381, 2441, 2428, 2446, 2423, 2509, 2491, 2467, 2476, 2506, 2528, 2501, 2528, 2568, 2561, 2533, 2561, 2667, 2669, 2633, 2647, 2755, 2769, 2860, 2868, 3013, 3136, 3161, 3207, 3367, 3430, 3336, 3419, 3505, 3525, 3572, 3560, 3687, 3756, 3689, 3793, 3831, 3787, 3858, 4049, 4092, 4089],
  AL: [1830, 1824, 1816, 1745, 1702, 1715, 1737, 1702, 1713, 1779, 1750, 1755, 1759, 1809, 1824, 1797, 1811, 1835, 1853, 1843, 1841, 1908, 1912, 1891, 1908, 1959, 1982, 1972, 1987, 2041, 2065, 2068, 2087, 2152, 2176, 2163, 2212, 2263, 2303, 2306, 2370, 2413, 2488, 2568, 2641, 2798, 2928, 3004, 3125, 3250, 3304, 3295, 3356, 3394, 3481, 3425, 3464, 3577, 3590, 3597, 3625, 3702, 3670, 3683, 3706, 3816, 3791],
  AR: [1780, 1829, 1777, 1747, 1771, 1745, 1759, 1771, 1780, 1827, 1817, 1799, 1858, 1858, 1864, 1827, 1859, 1880, 1891, 1904, 1879, 1924, 1958, 1940, 1959, 1979, 2003, 1990, 2029, 2036, 2074, 2093, 2110, 2134, 2158, 2163, 2199, 2232, 2256, 2248, 2273, 2344, 2417, 2494, 2544, 2694, 2828, 2952, 3030, 3168, 3234, 3229, 3280, 3344, 3404, 3413, 3443, 3527, 3596, 3569, 3567, 3667, 3675, 3708, 3662, 3710, 3738],
  AZ: [1899, 1866, 1809, 1717, 1656, 1620, 1632, 1658, 1718, 1831, 1935, 1963, 2031, 2163, 2203, 2254, 2267, 2316, 2329, 2346, 2392, 2456, 2503, 2525, 2566, 2648, 2663, 2709, 2762, 2850, 2896, 2923, 3007, 3075, 3116, 3168, 3193, 3286, 3353, 3418, 3502, 3597, 3739, 3902, 4133, 4459, 4766, 4963, 5231, 5524, 5388, 5218, 5249, 5365, 5473, 5518, 5513, 5654, 5640, 5610, 5646, 5646, 5612, 5661, 5666, 5668, 5623],
  CA: [1653, 1672, 1646, 1596, 1541, 1534, 1536, 1521, 1524, 1595, 1637, 1693, 1767, 1895, 1978, 1997, 2029, 2099, 2132, 2144, 2179, 2243, 2278, 2298, 2331, 2404, 2436, 2455, 2501, 2584, 2632, 2651, 2707, 2762, 2787, 2779, 2797, 2871, 2894, 2902, 2963, 3012, 3111, 3238, 3385, 3614, 3751, 3857, 4032, 4153, 4002, 3904, 3914, 4067, 4089, 4089, 4153, 4229, 4215, 4193, 4231, 4241, 4191, 4172, 4215, 4235, 4217],
  CO: [2570, 2603, 2544, 2523, 2452, 2488, 2505, 2463, 2456, 2626, 2671, 2669, 2698, 2865, 2901, 2887, 2936, 3072, 3102, 3137, 3260, 3419, 3480, 3461, 3584, 3756, 3813, 3829, 3944, 4127, 4143, 4172, 4353, 4486, 4486, 4456, 4554, 4721, 4724, 4730, 4874, 4965, 5095, 5241, 5508, 5940, 6128, 6185, 6646, 6917, 6631, 6473, 6545, 6758, 6770, 6675, 6765, 6944, 6882, 6823, 6913, 6906, 6835, 6720, 6751, 6872, 6881],
  CT: [1668, 1709, 1679, 1639, 1603, 1656, 1627, 1593, 1554, 1598, 1607, 1576, 1557, 1621, 1631, 1585, 1588, 1616, 1624, 1582, 1582, 1637, 1631, 1602, 1586, 1637, 1639, 1623, 1613, 1667, 1689, 1657, 1654, 1700, 1719, 1696, 1689, 1744, 1758, 1736, 1749, 1808, 1899, 1970, 2041, 2174, 2230, 2239, 2319, 2466, 2459, 2435, 2498, 2659, 2690, 2713, 2730, 2886, 2918, 2955, 2995, 3105, 3099, 3089, 3138, 3261, 3267],
  DC: [3091, 3031, 3204, 3116, 3050, 3262, 3190, 3287, 3267, 3368, 3542, 3518, 3673, 3819, 4032, 3856, 4104, 4116, 4067, 4195, 4168, 4361, 4531, 4409, 4351, 4674, 4601, 4732, 4744, 4836, 4946, 5029, 5121, 5271, 5063, 5319, 5114, 5306, 5353, 5581, 5556, 5510, 5778, 5774, 6041, 6300, 6222, 6137, 6377, 6500, 6318, 5889, 6159, 6145, 6201, 5999, 6015, 6337, 6142, 6139, 6198, 6032, 6183, 6108, 6088, 6095, 5917],
  DE: [1890, 1851, 1827, 1843, 1790, 1730, 1698, 1748, 1685, 1719, 1759, 1743, 1778, 1790, 1809, 1790, 1764, 1831, 1818, 1769, 1816, 1840, 1866, 1864, 1876, 1912, 1913, 1885, 1898, 1931, 1956, 1932, 2034, 2048, 2033, 2008, 1995, 2111, 2135, 2149, 2159, 2209, 2264, 2330, 2456, 2552, 2610, 2689, 2811, 2948, 2843, 3014, 2949, 3031, 3081, 3152, 3279, 3309, 3318, 3264, 3352, 3380, 3435, 3478, 3433, 3505, 3505],
  FL: [1815, 1799, 1763, 1715, 1641, 1663, 1690, 1684, 1709, 1770, 1810, 1829, 1879, 1962, 2022, 2050, 2061, 2118, 2158, 2191, 2241, 2310, 2364, 2400, 2445, 2525, 2597, 2624, 2672, 2751, 2800, 2832, 2890, 2969, 3018, 3028, 3079, 3132, 3178, 3214, 3298, 3361, 3459, 3595, 3744, 4013, 4302, 4513, 4810, 5139, 5190, 5100, 5161, 5296, 5431, 5416, 5449, 5538, 5502, 5532, 5465, 5465, 5384, 5399, 5454, 5513, 5493],
  GA: [1617, 1666, 1597, 1512, 1489, 1476, 1484, 1464, 1444, 1523, 1560, 1562, 1593, 1678, 1704, 1705, 1747, 1791, 1798, 1819, 1838, 1912, 1934, 1927, 1943, 2035, 2055, 2059, 2087, 2173, 2187, 2197, 2250, 2335, 2368, 2361, 2394, 2473, 2490, 2518, 2582, 2638, 2717, 2810, 2931, 3091, 3256, 3388, 3561, 3770, 3765, 3762, 3784, 3933, 4001, 4006, 4063, 4158, 4168, 4194, 4235, 4216, 4212, 4197, 4265, 4286, 4256],
  HI: [1786, 1776, 1723, 1750, 1605, 1695, 1723, 1636, 1698, 1767, 1768, 1807, 1866, 1913, 1946, 1950, 2029, 1974, 2071, 2047, 2136, 2136, 2162, 2190, 2210, 2169, 2206, 2297, 2238, 2362, 2482, 2456, 2422, 2459, 2501, 2518, 2539, 2531, 2567, 2612, 2679, 2708, 2720, 2782, 2870, 3048, 3303, 3354, 3470, 3605, 3688, 3880, 3630, 3828, 3729, 3755, 3993, 3923, 4067, 3858, 3905, 4006, 4258, 3881, 3984, 4237, 4284],
  IA: [1924, 1973, 1925, 1934, 1865, 1922, 1944, 1919, 1928, 1960, 1987, 1972, 1968, 2031, 2051, 2041, 2029, 2074, 2103, 2087, 2089, 2147, 2172, 2178, 2167, 2233, 2273, 2251, 2259, 2321, 2353, 2342, 2347, 2436, 2460, 2443, 2444, 2496, 2540, 2516, 2532, 2609, 2676, 2723, 2771, 2920, 2999, 3024, 3094, 3285, 3307, 3276, 3318, 3421, 3479, 3466, 3492, 3614, 3639, 3638, 3619, 3777, 3791, 3778, 3756, 3868, 3915],
  ID: [2064, 2071, 1999, 1876, 1774, 1798, 1857, 1815, 1813, 1969, 2025, 1993, 2036, 2128, 2212, 2145, 2178, 2250, 2282, 2247, 2274, 2409, 2427, 2465, 2481, 2572, 2660, 2641, 2712, 2831, 2884, 2951, 3017, 3190, 3288, 3315, 3429, 3573, 3651, 3747, 3869, 3980, 4229, 4506, 4810, 5381, 5652, 5751, 5999, 6360, 6097, 5875, 5889, 6120, 6103, 5990, 6132, 6195, 6340, 6329, 6303, 6455, 6443, 6281, 6507, 6677, 6619],
  IL: [1748, 1786, 1760, 1711, 1641, 1657, 1677, 1606, 1581, 1648, 1665, 1615, 1614, 1710, 1726, 1701, 1683, 1764, 1780, 1741, 1733, 1818, 1824, 1786, 1777, 1862, 1885, 1865, 1872, 1926, 1940, 1916, 1927, 1993, 1995, 1961, 1971, 2040, 2036, 2021, 2035, 2090, 2151, 2187, 2241, 2363, 2432, 2450, 2525, 2650, 2644, 2615, 2641, 2787, 2838, 2839, 2891, 3007, 3036, 3048, 3070, 3220, 3252, 3242, 3300, 3407, 3417],
  IN: [1543, 1586, 1583, 1552, 1505, 1561, 1568, 1557, 1525, 1581, 1577, 1578, 1582, 1630, 1657, 1635, 1627, 1671, 1692, 1677, 1682, 1738, 1746, 1741, 1740, 1814, 1841, 1839, 1840, 1903, 1930, 1950, 1976, 2048, 2075, 2073, 2109, 2175, 2222, 2218, 2268, 2343, 2421, 2492, 2562, 2718, 2806, 2855, 2955, 3116, 3142, 3105, 3143, 3291, 3322, 3328, 3383, 3494, 3544, 3548, 3560, 3657, 3648, 3660, 3708, 3785, 3838],
  KS: [1886, 1954, 1912, 1896, 1819, 1856, 1874, 1853, 1831, 1888, 1936, 1899, 1869, 1946, 1963, 1916, 1955, 2013, 2033, 2006, 2014, 2076, 2098, 2063, 2107, 2182, 2191, 2191, 2196, 2283, 2291, 2279, 2324, 2395, 2392, 2403, 2430, 2499, 2530, 2530, 2557, 2645, 2751, 2806, 2875, 3076, 3148, 3161, 3298, 3464, 3454, 3418, 3465, 3630, 3705, 3678, 3808, 3875, 3902, 3889, 4008, 4063, 4085, 4051, 4134, 4205, 4249],
  KY: [1836, 1859, 1860, 1847, 1799, 1819, 1834, 1800, 1806, 1854, 1855, 1846, 1842, 1898, 1916, 1893, 1875, 1942, 1950, 1940, 1950, 2006, 2019, 2036, 2036, 2097, 2130, 2113, 2142, 2223, 2250, 2247, 2270, 2322, 2344, 2359, 2361, 2451, 2463, 2459, 2502, 2571, 2661, 2736, 2786, 2957, 3084, 3119, 3229, 3372, 3363, 3409, 3467, 3556, 3603, 3609, 3648, 3793, 3827, 3835, 3841, 3959, 3981, 3957, 4020, 4124, 4116],
  LA: [2270, 2302, 2298, 2256, 2201, 2246, 2246, 2227, 2218, 2276, 2309, 2290, 2332, 2383, 2374, 2381, 2389, 2427, 2464, 2446, 2485, 2526, 2554, 2541, 2570, 2602, 2614, 2646, 2640, 2688, 2706, 2705, 2718, 2741, 2751, 2760, 2767, 2814, 2830, 2840, 2850, 2927, 2969, 3016, 3074, 3193, 3283, 3325, 3403, 3524, 3529, 3480, 3429, 3568, 3577, 3551, 3505, 3617, 3541, 3567, 3577, 3660, 3657, 3678, 3627, 3713, 3740],
  MA: [2122, 2143, 2129, 2119, 2059, 2090, 2083, 2062, 2028, 2079, 2106, 2099, 2106, 2188, 2222, 2204, 2182, 2295, 2308, 2281, 2286, 2388, 2405, 2384, 2396, 2495, 2531, 2521, 2535, 2666, 2693, 2680, 2712, 2821, 2834, 2819, 2851, 2928, 2953, 2971, 3014, 3068, 3199, 3304, 3422, 3649, 3744, 3782, 3915, 4127, 4037, 3971, 4033, 4258, 4316, 4312, 4390, 4540, 4576, 4551, 4629, 4750, 4727, 4665, 4755, 4929, 4864],
  MD: [2082, 2130, 2071, 2047, 1972, 2001, 2002, 1970, 1942, 2061, 2041, 2048, 2056, 2161, 2171, 2150, 2135, 2216, 2179, 2173, 2152, 2251, 2226, 2199, 2228, 2329, 2295, 2309, 2308, 2404, 2405, 2402, 2414, 2484, 2470, 2437, 2444, 2531, 2532, 2515, 2546, 2623, 2715, 2773, 2879, 3003, 3049, 3071, 3230, 3332, 3279, 3256, 3299, 3468, 3482, 3433, 3507, 3606, 3612, 3633, 3665, 3723, 3690, 3671, 3706, 3757, 3742],
  ME: [2012, 1981, 2014, 1994, 1937, 1938, 1978, 1972, 1928, 1932, 1931, 1973, 1996, 1993, 2011, 1971, 1999, 2018, 2068, 2025, 2021, 2103, 2107, 2091, 2110, 2150, 2205, 2241, 2214, 2276, 2352, 2329, 2354, 2431, 2487, 2491, 2511, 2578, 2654, 2654, 2687, 2772, 2888, 3028, 3101, 3395, 3567, 3641, 3746, 4116, 4083, 4096, 4088, 4378, 4524, 4348, 4486, 4675, 4691, 4673, 4852, 4944, 4935, 4850, 4984, 5028, 5013],
  MI: [1405, 1454, 1443, 1426, 1349, 1383, 1413, 1399, 1366, 1461, 1496, 1492, 1507, 1601, 1643, 1618, 1621, 1700, 1747, 1726, 1719, 1814, 1831, 1824, 1828, 1909, 1953, 1938, 1964, 2058, 2096, 2086, 2123, 2211, 2243, 2229, 2247, 2341, 2363, 2355, 2390, 2464, 2561, 2618, 2701, 2890, 2976, 3006, 3117, 3280, 3252, 3196, 3238, 3427, 3493, 3476, 3500, 3693, 3725, 3651, 3743, 3855, 3873, 3868, 3871, 4004, 3999],
  MN: [2035, 2107, 2079, 2032, 1896, 1944, 1966, 1948, 1899, 2006, 2054, 2053, 2048, 2157, 2218, 2176, 2175, 2272, 2276, 2252, 2229, 2365, 2381, 2369, 2383, 2484, 2525, 2500, 2537, 2648, 2673, 2654, 2707, 2811, 2840, 2799, 2866, 2947, 2973, 2958, 3007, 3107, 3182, 3242, 3339, 3555, 3619, 3639, 3746, 3945, 3876, 3800, 3846, 4036, 4037, 3960, 4029, 4165, 4193, 4136, 4185, 4312, 4330, 4279, 4307, 4427, 4411],
  MO: [1813, 1879, 1847, 1755, 1713, 1746, 1776, 1734, 1741, 1789, 1800, 1777, 1788, 1849, 1873, 1837, 1834, 1907, 1927, 1913, 1897, 1976, 2005, 1994, 2025, 2066, 2104, 2100, 2102, 2199, 2212, 2208, 2246, 2309, 2341, 2341, 2358, 2428, 2454, 2483, 2512, 2589, 2686, 2740, 2838, 3013, 3099, 3155, 3282, 3459, 3447, 3415, 3466, 3638, 3675, 3657, 3742, 3874, 3886, 3849, 3908, 4014, 4001, 4028, 4072, 4168, 4161],
  MS: [1739, 1769, 1770, 1728, 1679, 1743, 1736, 1759, 1695, 1742, 1769, 1748, 1761, 1810, 1781, 1762, 1772, 1807, 1815, 1795, 1824, 1857, 1852, 1882, 1877, 1906, 1906, 1935, 1927, 1958, 1979, 1933, 1986, 2025, 2018, 2046, 2049, 2081, 2103, 2111, 2130, 2191, 2248, 2279, 2328, 2426, 2535, 2632, 2694, 2800, 2890, 2824, 2885, 2944, 2960, 3115, 2946, 3044, 3119, 3097, 3126, 3266, 3256, 3194, 3246, 3284, 3274],
  MT: [2948, 2925, 2908, 2777, 2723, 2831, 2837, 2859, 2837, 2898, 2905, 2994, 3049, 3069, 3079, 3117, 3139, 3186, 3247, 3238, 3279, 3319, 3349, 3361, 3394, 3445, 3481, 3576, 3557, 3656, 3718, 3727, 3772, 3863, 3940, 3895, 3897, 4115, 4124, 4157, 4344, 4339, 4567, 4777, 4992, 5381, 5759, 5929, 6223, 6637, 6511, 6548, 6582, 6877, 6788, 6795, 6892, 7160, 7220, 7349, 7263, 7352, 7331, 7258, 7253, 7542, 7420],
  NC: [1821, 1844, 1803, 1796, 1704, 1739, 1737, 1734, 1694, 1746, 1745, 1725, 1763, 1800, 1824, 1806, 1801, 1873, 1868, 1854, 1888, 1949, 1979, 1973, 1992, 2055, 2088, 2093, 2103, 2198, 2216, 2230, 2273, 2339, 2367, 2372, 2409, 2482, 2503, 2531, 2589, 2638, 2723, 2833, 2948, 3147, 3320, 3428, 3633, 3890, 3868, 3868, 3923, 4065, 4138, 4098, 4176, 4294, 4290, 4317, 4360, 4434, 4375, 4366, 4396, 4453, 4477],
  ND: [2225, 2173, 2162, 2223, 2208, 2259, 2289, 2309, 2350, 2432, 2480, 2531, 2550, 2611, 2696, 2681, 2743, 2776, 2882, 2902, 2928, 2941, 2987, 2973, 2968, 3010, 3037, 3017, 2979, 3055, 3087, 3016, 3033, 3092, 3103, 3088, 3138, 3214, 3202, 3150, 3175, 3241, 3329, 3373, 3388, 3539, 3670, 3711, 3770, 3912, 3969, 3936, 3926, 4085, 4066, 4143, 4080, 4218, 4266, 4265, 4246, 4471, 4519, 4533, 4517, 4700, 4754],
  NE: [1878, 1951, 1923, 1864, 1864, 1892, 1908, 1891, 1895, 1953, 1957, 1981, 1993, 2029, 2041, 2045, 2045, 2102, 2120, 2118, 2146, 2194, 2235, 2212, 2204, 2293, 2327, 2300, 2348, 2434, 2459, 2478, 2521, 2586, 2626, 2609, 2628, 2723, 2767, 2725, 2796, 2876, 2980, 3032, 3129, 3321, 3429, 3468, 3579, 3758, 3769, 3760, 3815, 3958, 4026, 3934, 4066, 4212, 4175, 4217, 4210, 4345, 4348, 4318, 4375, 4442, 4462],
  NH: [1919, 1965, 1981, 1931, 1838, 1875, 1879, 1888, 1813, 1870, 1873, 1871, 1854, 1951, 1963, 1929, 1947, 1993, 2033, 1987, 2037, 2090, 2125, 2097, 2096, 2191, 2202, 2190, 2264, 2312, 2345, 2354, 2367, 2450, 2477, 2486, 2495, 2604, 2625, 2623, 2682, 2752, 2887, 2998, 3125, 3363, 3482, 3539, 3742, 3913, 3880, 3870, 3950, 4170, 4242, 4217, 4333, 4489, 4558, 4546, 4579, 4759, 4727, 4716, 4741, 4908, 4896],
  NJ: [2155, 2155, 2146, 2106, 2034, 2035, 2038, 1986, 1943, 1992, 2007, 1975, 1957, 2045, 2060, 2032, 2006, 2081, 2092, 2074, 2059, 2109, 2134, 2103, 2077, 2166, 2184, 2158, 2136, 2227, 2272, 2236, 2261, 2316, 2334, 2316, 2316, 2377, 2407, 2424, 2459, 2494, 2611, 2718, 2804, 2971, 3042, 3125, 3221, 3397, 3409, 3375, 3427, 3630, 3713, 3751, 3845, 3976, 4012, 4080, 4141, 4274, 4241, 4286, 4352, 4468, 4455],
  NM: [2204, 2151, 2139, 2109, 2041, 2022, 2036, 2006, 1982, 2047, 2058, 2024, 2049, 2074, 2087, 2067, 2054, 2112, 2107, 2116, 2091, 2129, 2194, 2153, 2129, 2215, 2199, 2233, 2238, 2283, 2314, 2344, 2321, 2377, 2418, 2439, 2438, 2510, 2559, 2573, 2623, 2695, 2787, 2867, 2935, 3080, 3216, 3296, 3404, 3607, 3613, 3615, 3650, 3748, 3834, 3805, 3874, 3975, 3979, 4028, 4060, 4187, 4087, 4048, 4147, 4146, 4209],
  NV: [1310, 1322, 1303, 1244, 1183, 1161, 1155, 1111, 1114, 1208, 1274, 1317, 1390, 1492, 1577, 1604, 1642, 1686, 1748, 1758, 1800, 1848, 1930, 1938, 1987, 2039, 2077, 2119, 2142, 2196, 2286, 2374, 2426, 2546, 2604, 2611, 2667, 2714, 2732, 2728, 2783, 2837, 2931, 3018, 3138, 3396, 3623, 3717, 3914, 4107, 3928, 3826, 3743, 3884, 3967, 3965, 4059, 4151, 4127, 4202, 4226, 4247, 4264, 4236, 4246, 4353, 4268],
  NY: [2014, 2026, 2024, 2014, 1960, 1974, 1980, 1938, 1933, 1955, 1975, 1953, 1950, 1989, 2017, 2001, 1977, 2013, 2032, 2027, 2021, 2062, 2100, 2080, 2070, 2136, 2172, 2179, 2169, 2229, 2293, 2290, 2309, 2363, 2412, 2395, 2386, 2456, 2494, 2512, 2527, 2584, 2675, 2781, 2853, 3015, 3115, 3151, 3253, 3448, 3432, 3391, 3395, 3590, 3698, 3701, 3746, 3914, 3953, 3976, 4004, 4214, 4228, 4193, 4203, 4380, 4427],
  OH: [1527, 1553, 1525, 1492, 1428, 1474, 1488, 1457, 1436, 1510, 1524, 1490, 1480, 1553, 1581, 1549, 1548, 1609, 1628, 1614, 1601, 1674, 1688, 1676, 1672, 1747, 1773, 1760, 1770, 1846, 1874, 1863, 1887, 1954, 1987, 1973, 1993, 2073, 2098, 2100, 2131, 2221, 2304, 2357, 2420, 2581, 2644, 2674, 2777, 2940, 2920, 2895, 2940, 3096, 3140, 3144, 3164, 3323, 3359, 3356, 3405, 3500, 3532, 3512, 3534, 3655, 3661],
  OK: [1891, 1939, 1924, 1906, 1822, 1917, 1883, 1894, 1860, 1931, 1958, 1954, 1970, 2024, 2018, 1983, 2028, 2053, 2078, 2056, 2115, 2147, 2175, 2160, 2146, 2206, 2215, 2194, 2224, 2285, 2306, 2285, 2280, 2349, 2368, 2370, 2404, 2438, 2475, 2470, 2522, 2610, 2641, 2702, 2787, 2937, 3064, 3135, 3227, 3386, 3392, 3435, 3454, 3565, 3599, 3583, 3623, 3709, 3706, 3737, 3788, 3780, 3794, 3863, 3797, 3865, 3831],
  OR: [2654, 2723, 2613, 2507, 2414, 2411, 2467, 2425, 2380, 2493, 2595, 2555, 2640, 2791, 2838, 2838, 2862, 2977, 3036, 3028, 3057, 3236, 3318, 3342, 3424, 3596, 3659, 3688, 3718, 3899, 3942, 3923, 4042, 4169, 4193, 4155, 4212, 4342, 4380, 4388, 4492, 4586, 4769, 4901, 5146, 5523, 5689, 5746, 6050, 6247, 6102, 5937, 5930, 6145, 6160, 5985, 6144, 6286, 6293, 6180, 6234, 6376, 6315, 6208, 6277, 6389, 6310],
  PA: [1859, 1876, 1853, 1829, 1792, 1826, 1818, 1773, 1767, 1822, 1822, 1813, 1807, 1875, 1890, 1860, 1847, 1914, 1918, 1891, 1879, 1954, 1970, 1945, 1948, 2017, 2039, 2021, 2029, 2104, 2124, 2114, 2140, 2207, 2220, 2212, 2245, 2311, 2324, 2322, 2365, 2426, 2516, 2575, 2645, 2805, 2876, 2914, 3013, 3136, 3132, 3122, 3154, 3293, 3349, 3340, 3385, 3525, 3539, 3546, 3607, 3700, 3710, 3691, 3755, 3846, 3896],
  RI: [1798, 1833, 1847, 1814, 1755, 1747, 1711, 1723, 1687, 1710, 1706, 1707, 1688, 1758, 1788, 1759, 1783, 1815, 1837, 1846, 1835, 1887, 1909, 1924, 1903, 1977, 2017, 2032, 2038, 2128, 2138, 2163, 2182, 2277, 2312, 2286, 2287, 2380, 2405, 2429, 2449, 2486, 2626, 2760, 2816, 3070, 3167, 3194, 3296, 3519, 3498, 3368, 3544, 3683, 3797, 3830, 3802, 4030, 4106, 4091, 4232, 4275, 4270, 4283, 4243, 4492, 4440],
  SC: [1832, 1822, 1795, 1791, 1688, 1699, 1716, 1727, 1666, 1751, 1750, 1715, 1743, 1810, 1838, 1799, 1800, 1863, 1895, 1887, 1936, 1986, 1984, 2018, 2042, 2082, 2117, 2123, 2146, 2198, 2251, 2252, 2294, 2361, 2396, 2399, 2436, 2504, 2528, 2536, 2586, 2656, 2752, 2801, 2903, 3123, 3256, 3387, 3535, 3749, 3829, 3796, 3855, 3980, 4080, 4118, 4182, 4265, 4290, 4342, 4346, 4419, 4459, 4433, 4432, 4536, 4549],
  SD: [2212, 2203, 2195, 2143, 2158, 2176, 2201, 2207, 2172, 2233, 2263, 2254, 2259, 2320, 2359, 2367, 2367, 2425, 2429, 2457, 2454, 2511, 2536, 2541, 2589, 2624, 2684, 2664, 2674, 2783, 2803, 2793, 2834, 2912, 2981, 2969, 2969, 3086, 3070, 3083, 3106, 3221, 3312, 3389, 3544, 3721, 3918, 3999, 4151, 4398, 4443, 4359, 4478, 4605, 4654, 4639, 4655, 4806, 4813, 4816, 4817, 4977, 4962, 4909, 4969, 5037, 5043],
  TN: [1821, 1863, 1817, 1797, 1751, 1779, 1802, 1777, 1743, 1821, 1825, 1829, 1836, 1910, 1915, 1912, 1918, 1987, 1989, 1990, 2026, 2084, 2107, 2109, 2140, 2215, 2246, 2262, 2287, 2380, 2409, 2439, 2465, 2542, 2587, 2607, 2636, 2727, 2755, 2781, 2843, 2925, 3026, 3126, 3262, 3501, 3690, 3852, 4056, 4296, 4300, 4242, 4316, 4421, 4461, 4511, 4555, 4654, 4687, 4707, 4686, 4798, 4758, 4736, 4791, 4838, 4840],
  TX: [1863, 1900, 1886, 1827, 1814, 1864, 1854, 1846, 1860, 1920, 1945, 1955, 1976, 2051, 2064, 2088, 2125, 2177, 2214, 2221, 2260, 2341, 2362, 2364, 2409, 2491, 2527, 2522, 2569, 2672, 2690, 2700, 2752, 2824, 2841, 2838, 2878, 2949, 2966, 2974, 3028, 3085, 3167, 3243, 3388, 3601, 3760, 3870, 4045, 4294, 4269, 4218, 4242, 4342, 4373, 4319, 4369, 4461, 4434, 4419, 4464, 4477, 4436, 4395, 4416, 4500, 4498],
  UT: [2525, 2578, 2530, 2476, 2346, 2373, 2402, 2363, 2409, 2526, 2561, 2602, 2651, 2787, 2844, 2810, 2838, 2915, 2924, 2925, 2988, 3068, 3110, 3144, 3208, 3322, 3378, 3392, 3469, 3616, 3690, 3725, 3837, 3995, 4040, 4076, 4155, 4304, 4368, 4399, 4560, 4668, 4846, 5080, 5438, 5948, 6264, 6450, 6850, 7151, 6875, 6649, 6574, 6816, 6871, 6783, 6912, 7110, 7108, 7099, 7195, 7306, 7193, 7149, 7244, 7366, 7313],
  VA: [2073, 2136, 2087, 2037, 1985, 2038, 2042, 1992, 1991, 2076, 2083, 2075, 2064, 2173, 2168, 2122, 2125, 2198, 2194, 2190, 2175, 2248, 2243, 2234, 2246, 2325, 2330, 2315, 2324, 2419, 2423, 2409, 2456, 2520, 2524, 2516, 2539, 2636, 2644, 2649, 2716, 2756, 2848, 2929, 3028, 3200, 3270, 3323, 3481, 3636, 3601, 3595, 3684, 3816, 3850, 3849, 3922, 4092, 4078, 4079, 4199, 4253, 4240, 4234, 4307, 4388, 4345],
  VT: [2063, 2027, 2017, 2004, 2021, 1985, 1963, 2032, 2045, 2003, 2052, 1982, 2050, 2040, 2086, 2028, 2011, 2102, 2087, 1975, 2012, 2134, 2144, 2039, 2037, 2119, 2165, 2089, 2213, 2205, 2215, 2250, 2213, 2290, 2315, 2311, 2330, 2411, 2438, 2411, 2516, 2473, 2601, 2710, 2768, 3008, 3167, 3209, 3318, 3524, 3567, 3514, 3541, 3774, 4048, 3888, 4011, 4225, 4230, 4157, 4197, 4257, 4201, 4322, 4414, 4531, 4326],
  WA: [2307, 2318, 2275, 2182, 2101, 2085, 2068, 2008, 1997, 2094, 2139, 2160, 2175, 2277, 2352, 2298, 2316, 2419, 2462, 2443, 2503, 2636, 2678, 2707, 2766, 2907, 2959, 2978, 3067, 3237, 3282, 3304, 3433, 3571, 3597, 3558, 3653, 3771, 3812, 3835, 3982, 4097, 4237, 4373, 4620, 4983, 5119, 5215, 5551, 5788, 5601, 5374, 5428, 5597, 5636, 5560, 5671, 5860, 5827, 5725, 5884, 6008, 5909, 5857, 5872, 5961, 5881],
  WI: [2026, 2050, 2044, 2025, 1921, 1948, 1965, 1940, 1907, 1951, 1977, 1938, 1937, 2023, 2050, 2019, 1999, 2075, 2099, 2080, 2089, 2160, 2169, 2156, 2170, 2262, 2286, 2275, 2294, 2398, 2427, 2395, 2446, 2555, 2586, 2562, 2589, 2696, 2745, 2728, 2770, 2854, 2951, 3014, 3091, 3313, 3407, 3416, 3549, 3765, 3775, 3743, 3814, 4017, 4100, 4067, 4177, 4341, 4367, 4343, 4450, 4611, 4629, 4584, 4664, 4840, 4872],
  WV: [1798, 1854, 1880, 1866, 1817, 1787, 1836, 1823, 1890, 1837, 1878, 1907, 1882, 1906, 1909, 1922, 1947, 1966, 2017, 1922, 1930, 2006, 2016, 2041, 1973, 2055, 2050, 2031, 1986, 2057, 2062, 2055, 2032, 2098, 2122, 2051, 2113, 2159, 2193, 2208, 2138, 2187, 2297, 2333, 2372, 2483, 2607, 2625, 2716, 2821, 2816, 2766, 2849, 2887, 3004, 3109, 2949, 3215, 3156, 3219, 3213, 3287, 3331, 3240, 3371, 3493, 3483],
  WY: [2791, 2850, 2802, 2764, 2783, 2837, 2844, 2760, 2789, 2882, 2946, 2909, 2852, 2971, 3012, 2941, 3047, 3045, 3084, 3107, 3131, 3157, 3226, 3169, 3167, 3202, 3230, 3189, 3188, 3254, 3292, 3270, 3289, 3363, 3397, 3389, 3398, 3555, 3583, 3596, 3677, 3735, 3800, 3891, 3981, 4203, 4404, 4541, 4622, 4902, 4945, 4873, 4906, 5056, 5139, 5008, 5176, 5301, 5400, 5379, 5373, 5552, 5493, 5538, 5521, 5717, 5756]
};

// packages/engine/src/lastSales.ts
var SALE_VALUE_PLACES = {
  // 65,746 homes sold in 2026, each valued from what was recorded before it: typical miss 9.1%, low figure 15%+ over the
  // real price on 5.9% (Detroit's live bar: 18.1% and 18.7%); all 26 counties with 200+ graded homes pass. It gives a
  // number for 44% of homes and says why for the rest.
  IL: { source: "Illinois Department of Revenue sale declarations (MyDec)", grade: { homes: 65746, medianError: 0.091, lowOver15: 0.059 } }
};
var saleValueState = (state) => state && state in SALE_VALUE_PLACES ? state : null;
var SALE_VALUE = {
  /** Street sales: this many at most, this many at least, no older than this. */
  k: 8,
  min: 3,
  streetDays: 1095,
  /** Below this a price is a token amount, a lot or a shell. */
  floor: 2e4,
  /** A house resold within a year was nearly always fixed up in between: its own price says nothing about today's. */
  ownMinDays: 365,
  /** Own sales under this were mostly wrecks: they missed by twice as much as the rest. */
  ownFloor: 5e4,
  /** Widest doubt (log points) that still gets a number. */
  maxDoubt: 0.24,
  /** The range is the middle, this many doubts either side. */
  range: 1.1,
  /** Homes worth less than this sell for anything from a shell to a rehab: they missed by 27% on 2025's sales, so no number. */
  minValue: 1e5,
  /** This far under its street, a house was bought cheap. */
  cheap: 0.25
};
var DAY2 = 864e5;
var day2 = (d) => Date.parse(d.slice(0, 10)) / DAY2;
var quantile = (xs, q) => {
  const s = [...xs].sort((a, b) => a - b), i = (s.length - 1) * q, f = Math.floor(i);
  return s[f] + (s[Math.min(f + 1, s.length - 1)] - s[f]) * (i - f);
};
var quarterOf = (d) => (Number(d.slice(0, 4)) - STATE_INDEX_START) * 4 + Math.floor((Number(d.slice(5, 7)) - 1) / 3);
function indexAt(state, d, lag = 0) {
  const xs = STATE_INDEX[state], q = quarterOf(d) - lag;
  return xs && q >= 0 ? xs[Math.min(q, xs.length - 1)] : null;
}
var sameStreet = (a, b) => a.name.join(" ") === b.name.join(" ") && (!a.dir || !b.dir || a.dir === b.dir) && (!a.suffix || !b.suffix || a.suffix === b.suffix);
var block = (n) => Number(n.match(/\d+/g)?.at(-1) ?? NaN);
var round = (n) => {
  const step = n >= 2e5 ? 5e3 : 1e3;
  return Math.round(n / step) * step;
};
var ownDoubt = (years, price) => price < 1e5 ? 0.31 : years < 2 ? 0.21 : years < 6 ? 0.147 : years < 9 ? 0.17 : 0.23;
var streetDoubt = (spread) => Math.hypot(0.095, 1.05 * spread);
function valueFromSales2(state, house2, all, asOf, lag = 0) {
  const t = readAddress(house2.address), me = keyOf(t.line, t.unit), now = indexAt(state, asOf, lag), today = day2(asOf);
  if (!me.number || !me.name.length || !now) return { value: null, near: [], last: null, why: "This address can't be matched to recorded sales." };
  const here = all.filter((s) => s.market && s.price >= SALE_VALUE.floor && s.zip === house2.zip && day2(s.day) < today).map((s) => ({ s, k: keyOf(readAddress(s.address).line, readAddress(s.address).unit), then: indexAt(state, s.day) })).filter((r) => r.then && sameStreet(me, r.k)).map((r) => ({ ...r, now: r.s.price * now / r.then }));
  const mine = here.filter((r) => house2.parcel && r.s.parcel ? r.s.parcel === house2.parcel : r.k.number === me.number && r.k.unit === me.unit);
  const homes = new Set(mine.map((r) => r.s.parcel).filter(Boolean));
  const last = homes.size > 1 ? null : mine.sort((a, b) => b.s.day.localeCompare(a.s.day))[0] ?? null;
  const near2 = here.filter((r) => !mine.includes(r) && today - day2(r.s.day) <= SALE_VALUE.streetDays && today - day2(r.s.day) >= 14).map((r) => ({ ...r, off: Math.floor(Math.abs(block(r.k.number) - block(me.number)) / 100) || 0 })).sort((a, b) => a.off - b.off || b.s.day.localeCompare(a.s.day)).slice(0, SALE_VALUE.k);
  const facts2 = { near: near2.map((r) => ({ address: r.s.address, day: r.s.day, price: r.s.price })), last: last ? { day: last.s.day, price: last.s.price } : null };
  const no = (why) => ({ value: null, why, ...facts2 });
  const logs = near2.map((r) => Math.log(r.now));
  const st = near2.length >= SALE_VALUE.min ? { at: quantile(logs, 0.5), doubt: streetDoubt(quantile(logs, 0.75) - quantile(logs, 0.25)) } : null;
  const age = last ? today - day2(last.s.day) : 0;
  const own = last && age >= SALE_VALUE.ownMinDays && last.s.price >= SALE_VALUE.ownFloor ? { at: Math.log(last.now), doubt: ownDoubt(age / 365.25, last.s.price) } : null;
  if (!own && !st) return no(last ? `It last sold for $${last.s.price.toLocaleString("en-US")} on ${last.s.day}, and too few homes on its street have sold to say more.` : "Too few homes on this street have sold in three years to say what it's worth.");
  const parts = [own, st].filter((x) => !!x), w = parts.map((p) => 1 / p.doubt ** 2), sum = w[0] + (w[1] ?? 0);
  const at = parts.reduce((s, p, i) => s + p.at * w[i], 0) / sum;
  const apart = own && st ? own.at - st.at : 0;
  const doubt = Math.hypot(Math.sqrt(1 / sum), apart / 3);
  if (doubt > SALE_VALUE.maxDoubt) return no(own && st ? "Its own last sale and its street's sales point to very different prices." : own ? "Its last sale is too old or too low to say what it's worth today." : "Homes on this street sell for very different prices, so the street can't price this one.");
  if (Math.exp(at) < SALE_VALUE.minValue) return no("Homes at this price sell for anything from a shell to a finished house, so recorded sales alone can't price it.");
  const under = own && st && st.doubt <= SALE_VALUE.maxDoubt ? 1 - Math.exp(apart) : 0;
  return {
    why: null,
    ...facts2,
    value: {
      low: round(Math.exp(at - SALE_VALUE.range * doubt)),
      mid: round(Math.exp(at)),
      high: round(Math.exp(at + SALE_VALUE.range * doubt)),
      own: own ? { day: last.s.day, price: last.s.price, now: round(last.now) } : null,
      street: st ? { now: round(Math.exp(st.at)), sales: near2.length } : null,
      boughtUnder: under >= SALE_VALUE.cheap ? Math.round(under * 100) / 100 : null
    }
  };
}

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
async function read2(where, columns, limit, ms, f) {
  const p = new URLSearchParams({ $select: columns.join(","), $where: `${HOMES} AND ${where}`, $order: "date_recorded DESC", $limit: String(limit) });
  const ask = (wait) => f(`${ILLINOIS_SOURCES.mydec}?${p}`, { signal: AbortSignal.timeout(wait) });
  const r = await ask(ms / 2).catch(() => ask(ms / 2));
  if (!r.ok) throw new Error(`MyDec ${r.status}`);
  const by = /* @__PURE__ */ new Map();
  for (const row of await r.json()) {
    const k = String(row.line_1_county ?? "");
    (by.get(k) ?? by.set(k, []).get(k)).push(row);
  }
  return [...by.values()].flatMap((rows) => mydecHomeSales(rows));
}
async function streetSales(address, zip, ms = 8e3, f = fetch) {
  const t = readAddress(address), word = [...keyOf(t.line, t.unit).name].sort((a, b) => b.length - a.length)[0]?.replace(/[^A-Z0-9]/g, "");
  if (!word || !/^\d{5}$/.test(zip)) return [];
  const rows = await read2(`${inZip(zip)} AND upper(line_1_street) like '%${word}%'`, COLUMNS.filter((c) => !c.startsWith("step_4")), 3e3, ms, f);
  return rows.map((s) => ({ address: s.address, zip: s.zip, day: s.saleDate, price: s.price, market: s.armsLength, parcel: s.parcelId }));
}
async function withSales(rec, ms = 8e3, f = fetch, today = /* @__PURE__ */ new Date()) {
  const place2 = saleValueState(rec.state);
  if (!place2 || !rec.zip) return rec;
  try {
    const a = valueFromSales2(place2, { address: rec.address, zip: rec.zip }, await streetSales(rec.address, rec.zip, ms, f), today.toISOString().slice(0, 10));
    if (rec.confirmedBy === "census" && !a.last) return rec;
    return { ...rec, lastSale: rec.lastSale ?? (a.last ? { date: a.last.day, price: a.last.price, buyer: null } : null), fromSales: { ...a, source: SALE_VALUE_PLACES[place2].source } };
  } catch (e) {
    console.error("recorded sales didn't load", e instanceof Error ? e.message : String(e));
    return { ...rec, fromSales: { value: null, near: [], last: null, why: "The state's sales file isn't answering right now. Search this address again in a minute.", source: SALE_VALUE_PLACES[place2].source } };
  }
}
var COMPANY = ["%LLC%", "%L.L.C%", "%LIMITED%", "% INC%", "% CORP%", "% LP%"].map((w) => `upper(step_4_buyer_name) like '${w}'`).join(" OR ");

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

// supabase/functions/lookup/handler.ts
var CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS"
};
var json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });
var DEFAULT_BOX = { strategy: "wholesale", buyerPercentOfArv: 0.7, minFee: 1e4 };
var env3 = (k) => (typeof Deno !== "undefined" ? Deno.env.get(k) : void 0) ?? "";
var DEFAULT_RATES = { light: 25, medium: 40, heavy: 60 };
async function callerBox(req, level) {
  const auth = req.headers.get("Authorization") ?? "";
  const url = env3("SUPABASE_URL"), anon = env3("SUPABASE_ANON_KEY");
  const fallback = { userId: null, box: { ...DEFAULT_BOX, rehabPerSqft: DEFAULT_RATES[level], rehabLevel: level }, network: [] };
  if (!auth || !url || !anon) return fallback;
  try {
    const who = await deskIdFrom(req);
    if (!who) return fallback;
    const userId = who.deskId;
    const h = { headers: { Authorization: auth, apikey: anon }, signal: AbortSignal.timeout(5e3) };
    const [r, n] = await Promise.all([
      fetch(`${url}/rest/v1/profiles?id=eq.${userId}&select=strategy,mode,buyer_percent_of_arv,min_fee,price_min,price_max,max_budget,sqft_min,sqft_max,year_built_min,rehab_light,rehab_medium,rehab_heavy`, h),
      fetch(`${url}/rest/v1/buyer_contacts?select=id,name,phone,email,zips,max_price,do_not_contact`, h)
    ]);
    const p = r.ok ? (await r.json())[0] : void 0;
    const rows = n.ok ? await n.json() : [];
    const network = rows.map((b) => ({ id: b.id, name: b.name, phone: b.phone, email: b.email, zips: b.zips ?? [], maxPrice: b.max_price, doNotContact: b.do_not_contact }));
    if (!p?.strategy) return { userId, box: fallback.box, network };
    return { userId, network, box: boxFromProfile(p, level) };
  } catch {
    return fallback;
  }
}
async function saveSearch(req, row) {
  const url = env3("SUPABASE_URL"), anon = env3("SUPABASE_ANON_KEY");
  try {
    await fetch(`${url}/rest/v1/searches`, {
      method: "POST",
      headers: {
        Authorization: req.headers.get("Authorization") ?? "",
        apikey: anon,
        "Content-Type": "application/json",
        Prefer: "return=minimal"
      },
      body: JSON.stringify(row),
      signal: AbortSignal.timeout(5e3)
    });
  } catch {
  }
}
async function parcelFromPastSearches(address) {
  const url = env3("SUPABASE_URL"), key = env3("SUPABASE_SERVICE_ROLE_KEY");
  const n = countyLine(readAddress(address)).replace(/[%_*,()]/g, "");
  if (!url || !key || !/^\d+\s+\S/.test(n)) return null;
  try {
    const r = await fetch(`${url}/rest/v1/searches?address=ilike.${encodeURIComponent(n + "*")}&select=answer->subject&order=created_at.desc&limit=1`, {
      headers: { apikey: key, Authorization: `Bearer ${key}` },
      signal: AbortSignal.timeout(3e3)
    });
    const row = r.ok ? (await r.json())[0] : null;
    const sub = row?.subject;
    if (!sub?.address || !sub.sqft) return null;
    return {
      parcelId: "",
      address: sub.address,
      zip: sub.zip,
      sqft: sub.sqft,
      yearBuilt: sub.yearBuilt ?? null,
      location: sub.lat != null && sub.lng != null ? { lat: sub.lat, lng: sub.lng } : null
    };
  } catch {
    return null;
  }
}
var BOX_FIELDS = "strategy,mode,buyer_percent_of_arv,min_fee,price_min,price_max,max_budget,sqft_min,sqft_max,year_built_min,rehab_light,rehab_medium,rehab_heavy";
async function olderHouses(rows, min) {
  return yearsBuilt(rows, `&year_built=lt.${min}`);
}
async function yearsBuilt(rows, only = "&year_built=not.is.null") {
  const ids2 = [...new Set(rows.map((r) => r.parcel_id).filter((x) => !!x))];
  const chunks4 = [];
  for (let i = 0; i < ids2.length; i += 200) chunks4.push(ids2.slice(i, i + 200));
  const out = /* @__PURE__ */ new Map();
  for (let i = 0; i < chunks4.length; i += 6) {
    const got = await Promise.all(
      chunks4.slice(i, i + 6).map((c) => {
        const list = `(${c.map((x) => `"${x.replace(/["\\]/g, "\\$&")}"`).join(",")})`;
        return select(`parcel_values?parcel_id=in.${encodeURIComponent(list)}${only}&select=parcel_id,year_built`);
      })
    );
    for (const r of got.flat()) out.set(r.parcel_id, r.year_built);
  }
  return out;
}
async function buyBox(req, action, draft) {
  const auth = req.headers.get("Authorization") ?? "";
  const url = env3("SUPABASE_URL"), anon = env3("SUPABASE_ANON_KEY");
  const who = await deskIdFrom(req);
  if (!who || !url || !anon) return json({ error: "Sign in again to use your buy box." }, 401);
  if (action === "box_rescore" && who.deskId !== who.userId) return json({ error: "Only the account owner changes the buy box." }, 403);
  const userId = who.deskId;
  const h = { Authorization: auth, apikey: anon };
  const get2 = async (path, extra = {}) => {
    const r = await fetch(`${url}/rest/v1/${path}`, { headers: { ...h, ...extra }, signal: AbortSignal.timeout(15e3) });
    if (!r.ok) throw new Error(`${path.split("?")[0]} ${r.status}`);
    return r;
  };
  const saved = (await (await get2(`profiles?id=eq.${userId}&select=${BOX_FIELDS}`)).json())[0];
  if (!saved) return json({ error: "Finish setting up your account first." }, 400);
  const profile = { ...saved, ...action === "box_preview" ? draft ?? {} : {} };
  const rows = [];
  for (let from = 0; from < 1e5; from += 1e3) {
    const r = await get2(`leads?select=id,parcel_id,arv_low,rehab,sqft,comps,max_offer,fits_box,price_note&priced_at=not.is.null&arv_low=not.is.null&status=neq.dismissed&order=id`, { Range: `${from}-${from + 999}` });
    const page = await r.json();
    rows.push(...page);
    if (page.length < 1e3) break;
  }
  const minYear = Math.trunc(Number(profile.year_built_min)) || 0;
  if (minYear > 0 && rows.length) {
    const older = await olderHouses(rows, minYear);
    for (const r of rows) r.year_built = r.parcel_id && older.get(r.parcel_id) || null;
  }
  const stale = staleRepairs(rows, profile);
  if (stale.length) {
    const years = await yearsBuilt(stale).catch(() => /* @__PURE__ */ new Map());
    for (const r of stale) r.year_built = r.year_built ?? (r.parcel_id ? years.get(r.parcel_id) ?? null : null);
  }
  const score = scoreBuyBox(rows, profile);
  if (action === "box_preview") {
    const c = await get2(`leads?select=id&priced_at=is.null&status=neq.dismissed`, { Prefer: "count=exact", Range: "0-0" });
    const waiting = Number(c.headers.get("content-range")?.split("/")[1] ?? 0) || 0;
    return json({ total: score.total, fit: score.fit, typical: score.typical, misses: score.misses, waiting });
  }
  let saved_ = 0;
  for (let i = 0; i < score.changed.length; i += 1e3) {
    const r = await fetch(`${url}/rest/v1/rpc/rescore_leads`, {
      method: "POST",
      headers: { ...h, "Content-Type": "application/json" },
      body: JSON.stringify({ rows: score.changed.slice(i, i + 1e3) }),
      signal: AbortSignal.timeout(2e4)
    });
    if (!r.ok) return json({ error: "Saved your buy box, but couldn't re-check your leads. Your agents will pick it up on their next run.", fit: score.fit }, 500);
    saved_ += Number(await r.json()) || 0;
  }
  let deals_ = 0;
  try {
    const all = async (path) => {
      const out = [];
      for (let from = 0; from < 1e5; from += 1e3) {
        const page = await (await get2(path, { Range: `${from}-${from + 999}` })).json();
        out.push(...page);
        if (page.length < 1e3) break;
      }
      return out;
    };
    const deals = await all(`deals?user_id=eq.${userId}&stage=in.(${REPRICE_STAGES.join(",")})&arv_low=not.is.null&select=id,arv_low,rehab,max_offer,sqft,year_built,rehab_level,repair_bid,year:answer->subject->>yearBuilt&order=id`);
    for (const d of deals) d.year_built = d.year_built ?? (Number(d.year) || null);
    const events = await all(`deal_events?user_id=eq.${userId}&deal_id=not.is.null&${encodeURI(APPROVAL_EVENTS)}&order=id`);
    const changed = repriceSaved(deals, events, profile);
    for (let i = 0; i < changed.length; i += 1e3) {
      const r = await fetch(`${url}/rest/v1/rpc/rescore_deals`, {
        method: "POST",
        headers: { ...h, "Content-Type": "application/json" },
        body: JSON.stringify({ rows: changed.slice(i, i + 1e3) }),
        signal: AbortSignal.timeout(2e4)
      });
      if (!r.ok) throw new Error(`rescore_deals ${r.status}`);
      deals_ += Number(await r.json()) || 0;
    }
  } catch (e) {
    console.error("deals re-check failed", e instanceof Error ? e.message : String(e));
  }
  return json({ total: score.total, fit: score.fit, changed: saved_, deals: deals_ });
}
var timeLeft = (started) => Math.min(24e3, Math.max(6e3, 32e3 - (Date.now() - started)));
var showRecord = async (rec, started) => {
  const left = 33e3 - (Date.now() - started);
  return json({ record: left > 1500 ? await withSales(rec, Math.min(8e3, left)) : rec });
};
async function handle(req) {
  const started = Date.now();
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "Use POST with { address }." }, 405);
  let address = "", ref = "";
  let level = DEFAULT_REPAIR_LEVEL;
  let warmZips = [];
  try {
    const b = await req.json();
    if (b.action === "bulk_work") {
      if (!await fromCron(req)) return json({ error: "Not allowed." }, 403);
      return await bulkWork();
    }
    if (b.action === "detroit_copy") {
      if (!await fromCron(req)) return json({ error: "Not allowed." }, 403);
      return json(await copyDetroit());
    }
    if (b.action === "box_preview" || b.action === "box_rescore") {
      try {
        return await buyBox(req, b.action, b.box);
      } catch (e) {
        console.error("buy box failed", e instanceof Error ? e.message : String(e));
        return json({ error: "Couldn't check your leads just now. Try again in a minute." }, 500);
      }
    }
    if (b.action === "deal_sales") return await dealSales(req, String(b.id ?? ""));
    if (b.action === "suggest") return await suggest(req, String(b.q ?? ""));
    address = String(b.address ?? "");
    ref = String(b.ref ?? "").slice(0, 300);
    if (b.rehabLevel === "light" || b.rehabLevel === "heavy") level = b.rehabLevel;
    if (Array.isArray(b.warmZips)) warmZips = b.warmZips.map(String).filter((z) => /^482\d{2}$/.test(z)).slice(0, 5);
  } catch {
    return json({ error: 'Send JSON like { "address": "303 Marston" }.' }, 400);
  }
  if (warmZips.length) {
    if (!await fromCron(req)) return json({ error: "Not allowed." }, 403);
    const warmed = [];
    for (const z of warmZips) {
      try {
        await fetchDetroitSales(z, /* @__PURE__ */ new Date(), countyFetch(6e4));
        warmed.push(z);
      } catch {
      }
    }
    return json({ warmed });
  }
  if (!address.trim()) return json({ error: "Type an address first." }, 400);
  const userId = userIdFrom(req);
  if (!userId) return json({ error: "Sign in to analyze an address." }, 401);
  const next = await route(req, userId, address.slice(0, 200), ref, started);
  if (next instanceof Response) return next;
  address = next.address;
  try {
    const desk = (await deskIdFrom(req))?.deskId ?? userId;
    const gate = await rpc("take_analysis", { p_user: desk });
    if (gate && gate.allow === false) {
      return json({ error: gate.reason || "You've used today's analyses on this plan.", code: "plan_cap" }, 429);
    }
  } catch (e) {
    const msg = String(e);
    if (!/take_analysis|PGRST202|404/.test(msg)) console.error("plan analysis gate failed", msg);
    let allowed = true;
    try {
      allowed = await rpc("use_quota", { uid: userId, what: "analyses" });
    } catch (err) {
      const m = String(err);
      if (!/analyses|23514|usage_daily_kind/.test(m)) console.error("analysis quota failed", m);
    }
    if (!allowed) return json({ error: "You've used today's analyses. They reset overnight.", code: "analysis_cap" }, 429);
  }
  const county = countyFetch(9e3);
  const out = await analyze(address, county, () => callerBox(req, level));
  if (!out.ok) {
    const rec = ref && !out.body.countyDown ? await recordByRef(ref).catch(() => null) : null;
    const why = out.body.code === "choose" || out.body.code === "not_found" ? "This house can't be valued from the county's sales files." : out.body.error;
    if (rec) return showRecord({ ...rec, why }, started);
    const t = readAddress(address);
    if (!out.body.countyDown && (t.zip || t.state || t.market || t.elsewhere) && await allow(userId, "record", 200)) {
      const any = await findAnywhere(t.market && !t.zip && !t.state ? `${t.line}, ${placeName(t.market)}` : address, why, timeLeft(started)).catch(() => null);
      if (any?.record) return showRecord(any.record, started);
    }
    return json(out.body, out.status);
  }
  if (userId) {
    await saveSearch(req, {
      user_id: userId,
      address: out.result.subject.address,
      zip: out.result.subject.zip,
      low_arv: out.result.valuation.lowArv,
      high_arv: out.result.valuation.highArv,
      max_offer: out.result.offer.maxOffer,
      answer: out.result
    });
  }
  return json(out.payload);
}
var MARKET_CITY = { cook: "Chicago", philadelphia: "Philadelphia", cuyahoga: "Cleveland and Cuyahoga County" };
async function openPlaces() {
  const names = ["Detroit", ...[...await liveMarkets()].map((id) => MARKET_CITY[id] ?? autoMarketById(id)?.name).filter(Boolean)];
  return names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}` : names[0];
}
var deskZips = /* @__PURE__ */ new Map();
async function zipsOf(req) {
  const userId = userIdFrom(req);
  if (!userId) return [];
  const kept = deskZips.get(userId);
  if (kept && Date.now() - kept.at < 3e5) return kept.zips;
  const desk = (await deskIdFrom(req).catch(() => null))?.deskId ?? userId;
  const [p] = await select(`profiles?id=${eq(desk)}&select=markets`).catch(() => []);
  const zips2 = (p?.markets ?? []).filter((z) => /^\d{5}$/.test(z));
  if (deskZips.size > 2e3) deskZips.clear();
  deskZips.set(userId, { at: Date.now(), zips: zips2 });
  return zips2;
}
async function housesLike(text5, max = 8, near2 = [], timeoutMs = 4e3) {
  const t = readAddress(text5);
  if (!canSuggest(t)) return [];
  const other = marketForAddress(text5);
  const only = t.zip ? other ? marketIdForZip(t.zip) ?? "none" : "detroit" : t.market ?? (t.elsewhere || t.state && t.state !== "MI" ? "none" : null);
  const live = [...await liveMarkets()].filter((id) => id === only || id in LIVE_MARKETS && (!only || only === "none" && !t.zip));
  const [detroit, sold, all] = await Promise.all([
    t.number && (!only || only === "detroit") ? detroitHouses(t.number, countyFetch(timeoutMs)).catch(() => []) : [],
    t.number && live.length ? salesHousesAt(live, t.number, only && !(only in LIVE_MARKETS) ? t.zip : null).catch(() => []) : [],
    addressesLike(t, near2)
  ]);
  const inState = t.state ? sold.filter((h) => placeName(h.market).endsWith(t.state)) : sold;
  return rankHouses(t, [...detroit, ...inState, ...all], max, near2);
}
var choices = (hs) => hs.map((h) => ({
  address: streetOf(h.address),
  zip: h.zip,
  place: placeName(valuedMarket(h.market) ?? h.market) || [h.city, h.state].filter(Boolean).join(", "),
  line: houseLine({ address: streetOf(h.address), zip: h.zip }),
  ref: h.ref ?? null
}));
var allow = (userId, what, limit) => rpc("rate_allow", { p_key: `${what}:${userId}`, p_limit: limit, p_seconds: 3600 }).catch(() => true);
async function suggest(req, q) {
  const userId = userIdFrom(req);
  if (!userId) return json({ error: "Sign in to search." }, 401);
  if (!await allow(userId, "suggest", 900)) return json({ houses: [] });
  const text5 = q.slice(0, 120), t = readAddress(text5);
  const houses = await housesLike(text5, 8, await zipsOf(req));
  const known2 = choices(houses);
  if (houses.some((h) => matchScore(t, h) === 100)) return json({ houses: known2 });
  const places = await placesLike(text5);
  const on = new Set(known2.map((h) => h.line.toUpperCase()));
  const more = places.map((p) => ({ address: p.address, zip: p.zip, place: [p.city, p.state].filter(Boolean).join(", "), line: houseLine({ address: p.address, zip: p.zip }), ref: null })).filter((p) => !on.has(p.line.toUpperCase()));
  return json({ houses: [...more, ...known2].slice(0, 8) });
}
async function route(req, userId, address, ref, started) {
  const live = await liveMarkets();
  const valued = (id2) => id2 === "detroit" || !!id2 && live.has(id2);
  const record = async (r) => {
    if (!await allow(userId, "record", 200)) return json({ error: "That's a lot of county records in an hour. Try again a little later.", code: "slow_down" }, 429);
    const rec = await recordByRef(r);
    return rec ? showRecord(rec, started) : json({ error: "That county record isn't on file any more. Search the address again.", code: "not_found" }, 404);
  };
  if (ref) {
    const [kind, source] = ref.split("|");
    const typed = readAddress(address);
    const id2 = typed.zip ? marketForAddress(address) ? marketIdForZip(typed.zip) : "detroit" : valuedMarket(source ?? "");
    if (valued(id2) && kind === "p" && typed.number) return { address: typed.zip ? address : `${address}, ${placeName(id2)}` };
    return record(ref);
  }
  address = await withZip(address);
  const t = readAddress(address);
  const byZip = marketForAddress(address);
  const id = t.zip ? byZip ? marketIdForZip(t.zip) : "detroit" : t.market ?? (t.elsewhere || t.state && t.state !== "MI" ? null : "detroit");
  const placeless = !!t.number && !t.zip && !t.state && !t.market;
  if (valued(id) && placeless) {
    const here = await detroitHouses(t.number, countyFetch(4e3)).catch(() => null);
    if (!here || here.some((h) => matchScore(t, h) === 100)) return { address };
  } else if (valued(id)) return { address };
  const near2 = await zipsOf(req);
  const found = await housesLike(address, 8, near2);
  const hit = pickHouse(t, found);
  if (hit?.ref) return record(hit.ref);
  if (!t.number) return found.length ? json({ error: "Which house did you mean?", code: "choose", choices: choices(found) }, 404) : json({ error: "Start with the house number, like 12 Oak St, Tampa, FL.", code: "not_found" }, 404);
  if (!await allow(userId, "record", 200)) return json({ error: "That's a lot of address searches in an hour. Try again a little later.", code: "slow_down" }, 429);
  const any = await findAnywhere(address, null, timeLeft(started));
  if (any.record) return showRecord(any.record, started);
  const close = (placeless ? [...choices(any.choices), ...any.choices.length ? [] : choices(found)] : [...choices(found), ...choices(any.choices)]).filter((c, i, all) => all.findIndex((x) => x.line.toUpperCase() === c.line.toUpperCase()) === i).slice(0, 8);
  if (any.unsure) console.warn("address search: a public service did not answer");
  if (any.many) return close.length ? json({ error: "That address is in a lot of towns. Add the city, state or ZIP, or pick one of these.", code: "choose", choices: close }, 404) : json({ error: "That address is in a lot of towns. Add the city, state or ZIP.", code: "need_place" }, 404);
  if (close.length) return json({ error: close.length === 1 ? "Is this the house?" : "Which house did you mean?", code: "choose", choices: close }, 404);
  if (any.unsure) return json({ error: "The public address records aren't answering right now. Try again in a minute.", code: "try_again" }, 503);
  if (!t.zip && !t.state) return json({ error: "Add the city and state or the ZIP so we can find this house, like 12 Oak St, Tampa, FL.", code: "need_place" }, 404);
  return json({ error: "No public record we can read has that address. Check the house number, the street and the ZIP. A brand new house may not be listed yet.", code: "not_found" }, 404);
}
async function analyze(address, county, boxFor) {
  const fail = (status, error, extra = {}) => ({ ok: false, status, body: { error, ...extra } });
  const missing = async (error) => {
    const near2 = choices(await housesLike(address).catch(() => []));
    return near2.length ? fail(404, near2.length === 1 ? "Is this the house?" : "Which house did you mean?", { code: "choose", choices: near2 }) : fail(404, error, { code: "not_found" });
  };
  address = await withZip(address);
  const typed = readAddress(address);
  const byZip = marketForAddress(address);
  const id = byZip ? marketIdForZip(byZip.zip) : typed.zip ? "detroit" : typed.market ?? (typed.elsewhere || typed.state && typed.state !== "MI" ? null : "detroit");
  if (id !== "detroit") {
    if (!id || !(await liveMarkets()).has(id)) {
      const where = byZip?.coverage.market?.name ?? byZip?.coverage.state ?? (id && MARKET_CITY[id]) ?? typed.state ?? "That area";
      return fail(404, `${where} isn't open on AcqDesk yet. AcqDesk values houses in ${await openPlaces()} today, with more markets coming.`, { code: "market_closed" });
    }
    const auto = id in LIVE_MARKETS ? null : autoMarketById(id);
    try {
      const parcel = auto ? await findTypedHouse(auto, address, byZip.zip) : await findMarketParcel(id, address, typed.zip);
      if (!parcel) return missing("We couldn't find a house at that address in the county's records (AcqDesk values single-family houses). Check the house number, street and ZIP.");
      if (!parcel.sqft) return fail(422, auto?.size.from === "own-sale" ? `${auto.name} only publishes a house's size when it sells, and ${parcel.address} hasn't sold in the last two years, so it can't be priced yet.` : `The county has no size on file for ${parcel.address}, so it can't be priced yet.`, { code: "no_size" });
      if (auto) {
        const { box: box2, network: network2 } = await boxFor();
        const result2 = await valueTyped(auto, parcel, box2, network2);
        return { ok: true, result: result2, payload: { ...result2, source: marketSource(id), market: id, parcelId: parcel.parcelId, location: parcel.location, countyAsOf: null, ...auto.salesThrough ? { salesThrough: auto.salesThrough } : {} } };
      }
      const [{ box, network }, sales] = await Promise.all([boxFor(), marketSalesNear(id, parcel.location, parcel.zip)]);
      const result = answer(
        { address: parcel.address, zip: parcel.zip, sqft: parcel.sqft, yearBuilt: parcel.yearBuilt ?? void 0, lat: parcel.location?.lat ?? null, lng: parcel.location?.lng ?? null, facts: parcel.facts },
        sales,
        box,
        /* @__PURE__ */ new Date(),
        network,
        valueOptionsFor(id)
      );
      return { ok: true, result, payload: { ...result, source: marketSource(id), market: id, parcelId: parcel.parcelId, location: parcel.location, countyAsOf: null } };
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      if (/No renovated county sales/.test(msg)) return fail(422, "Not enough renovated sales near this house yet to price it.", { code: "no_sales" });
      console.error("lookup market failed", id, msg);
      return fail(502, "The county's records aren't answering right now. Try again in a minute.", { countyDown: true });
    }
  }
  try {
    let parcel;
    try {
      parcel = await detroitParcel(address, county);
    } catch (e) {
      parcel = await parcelFromPastSearches(address);
      if (!parcel) throw e;
    }
    if (!parcel) return missing(`No house at that address in Detroit's records. Check the house number and street, and add the ZIP for a house outside Detroit. AcqDesk values houses in ${await openPlaces()} today.`);
    if (!parcel.sqft) return fail(422, `The county has no size on file for ${parcel.address}, so it can't be priced yet.`, { code: "no_size" });
    const [{ box, network }, { sales, asOf }] = await Promise.all([boxFor(), detroitSales(parcel.zip, /* @__PURE__ */ new Date(), county, parcel.location)]);
    const result = answer(
      { address: parcel.address, zip: parcel.zip, sqft: parcel.sqft, yearBuilt: parcel.yearBuilt ?? void 0, lat: parcel.location?.lat ?? null, lng: parcel.location?.lng ?? null },
      sales,
      box,
      /* @__PURE__ */ new Date(),
      network
    );
    return {
      ok: true,
      result,
      payload: {
        ...result,
        source: "City of Detroit Office of the Assessor, property sales, last 12 months",
        parcelId: parcel.parcelId,
        location: parcel.location,
        // set when the county didn't answer and saved county data was used instead
        countyAsOf: asOf ?? county.staleSince()
      }
    };
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    if (/No renovated county sales/.test(msg)) return fail(422, "Not enough renovated sales in this ZIP in the last year to price it.", { code: "no_sales" });
    console.error("lookup failed", msg);
    return fail(502, "Detroit's county records aren't answering right now.", { countyDown: true });
  }
}
async function dealSales(req, id) {
  const who = await deskIdFrom(req);
  if (!who) return json({ error: "Sign in to open a deal." }, 401);
  if (!/^[0-9a-f-]{36}$/i.test(id)) return json({ error: "Which deal?" }, 400);
  if (!await hasAccess(who.deskId) || !await allow(who.userId, "deal_sales", 300)) return json({ attached: false });
  const [d] = await select(`deals?id=${eq(id)}&user_id=${eq(who.deskId)}&answer=is.null&arv_low=not.is.null&select=address,zip,arv_low,rehab_level,year_built`);
  if (!d) return json({ attached: false });
  const level = d.rehab_level ?? DEFAULT_REPAIR_LEVEL;
  const out = await analyze(d.zip ? `${d.address}, ${d.zip}` : d.address, countyFetch(9e3), () => deskBox(who.deskId, level));
  if (!out.ok) return json({ attached: false });
  const same = Math.abs(out.result.valuation.lowArv - d.arv_low) / d.arv_low < 0.03;
  await update("deals", `id=${eq(id)}&answer=is.null`, same ? { answer: out.payload, ...d.year_built == null && out.result.subject.yearBuilt ? { year_built: out.result.subject.yearBuilt } : {} } : { priced_at: null });
  return json({ attached: same });
}
async function deskBox(deskId, level) {
  const [p] = await select(`profiles?id=${eq(deskId)}&select=${BOX_FIELDS}`);
  const rows = await select(
    `buyer_contacts?user_id=${eq(deskId)}&select=id,name,phone,email,zips,max_price,do_not_contact`
  );
  const network = rows.map((b) => ({ id: b.id, name: b.name, phone: b.phone, email: b.email, zips: b.zips ?? [], maxPrice: b.max_price, doNotContact: b.do_not_contact }));
  if (!p?.strategy) return { box: { ...DEFAULT_BOX, rehabPerSqft: DEFAULT_RATES[level], rehabLevel: level }, network };
  return { box: boxFromProfile(p, level), network };
}
async function bulkWork() {
  const started = Date.now();
  let done = 0, failed = 0, retried = 0;
  const levels = /* @__PURE__ */ new Map();
  const boxes = /* @__PURE__ */ new Map();
  const county = countyFetch(15e3);
  while (Date.now() - started < 11e4) {
    const batch = await rpc("bulk_claim", { p_n: 30 });
    if (!batch?.length) break;
    const queue = [...batch];
    const worker = async () => {
      for (let item = queue.shift(); item; item = queue.shift()) {
        if (Date.now() - started > 13e4) {
          await rpc("bulk_save", { p_id: item.id, p_status: "retry", p_error: "Out of time; trying again" });
          retried++;
          continue;
        }
        try {
          if (!levels.has(item.run_id)) {
            const [run] = await select(`bulk_runs?id=${eq(item.run_id)}&select=rehab_level`);
            levels.set(item.run_id, run?.rehab_level ?? "medium");
          }
          const level = levels.get(item.run_id);
          const key = `${item.user_id}|${level}`;
          if (!boxes.has(key)) boxes.set(key, deskBox(item.user_id, level));
          const out = await analyze(item.zip ? `${item.address}, ${item.zip}` : item.address, county, () => boxes.get(key));
          if (out.ok) {
            await rpc("bulk_save", { p_id: item.id, p_status: "done", p_result: bulkResult(out.result), p_answer: out.payload });
            done++;
          } else if (out.body.countyDown) {
            await rpc("bulk_save", { p_id: item.id, p_status: "retry", p_error: out.body.error });
            retried++;
          } else {
            await rpc("bulk_save", { p_id: item.id, p_status: "failed", p_error: out.body.error });
            failed++;
          }
        } catch (e) {
          console.error("bulk row failed", e instanceof Error ? e.message : String(e));
          await rpc("bulk_save", { p_id: item.id, p_status: "retry", p_error: "Something went wrong; trying again" }).catch(() => {
          });
          retried++;
        }
      }
    };
    await Promise.all([worker(), worker(), worker()]);
  }
  return json({ done, failed, retried, ms: Date.now() - started });
}

// supabase/functions/lookup/entry.ts
globalThis.Deno.serve(handle);
