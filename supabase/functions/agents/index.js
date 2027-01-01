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
    const k2 = `${house2(s)}|${deed(s)}`;
    return !seen.has(k2) && !!seen.add(k2);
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

// packages/engine/src/place.ts
function cityForZip(zip) {
  const z = String(zip ?? "").trim().slice(0, 5);
  if (!/^\d{5}$/.test(z)) return null;
  const n = Number(z);
  if (n >= 48201 && n <= 48243 || n === 48288) return "Detroit";
  if (n >= 19102 && n <= 19154) return "Philadelphia";
  return null;
}

// packages/engine/src/agents.ts
var money = (n) => "$" + Math.round(n).toLocaleString("en-US");
var k = (n) => n >= 1e3 ? `$${Math.round(n / 1e3)}k` : money(n);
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
  const verdict = fitsBuyBox({ maxOffer: o.maxOffer, comps: v.comps, sqft: v.sqft, yearBuilt: v.yearBuilt, lowArv: v.lowArv, rehab }, box);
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
function repairsAt(h, box) {
  if (!h.sqft || !h.year_built || !box.rehabPerSqft) return null;
  return estimateRehab({ address: "", zip: "", sqft: h.sqft, yearBuilt: h.year_built }, box.rehabPerSqft);
}
var HOMES_PER_DAY = 5;
var DEALS_PER_BATCH = 100;
var pipelineRoom = (mode, addedToday) => mode === "homebuyer" ? Math.max(0, HOMES_PER_DAY - Math.max(0, addedToday)) : DEALS_PER_BATCH;
var candidateUpside = (c) => Math.max(0, (c.arv_low ?? 0) - (c.rehab ?? 0) - (c.max_offer ?? 0));
function pickForPipeline(fitting, room) {
  return fitting.filter((c) => (c.max_offer ?? 0) > 0 || c.see_first && c.max_offer != null).map((c, n) => ({ c, n })).sort((a, b) => candidateUpside(b.c) - candidateUpside(a.c) || (b.c.score ?? 0) - (a.c.score ?? 0) || a.n - b.n).slice(0, Math.max(0, room)).map((p) => p.c);
}
var OWNERS_TASK_KEY = "reach-owners";
function ownersTaskBody(leadDeals) {
  if (leadDeals <= 0) return null;
  return leadDeals === 1 ? "Reach the owner of the deal in Lead: open it for the call script and the owner's details" : `Reach the owners of ${leadDeals} deals in Lead: start with the top one in your pipeline`;
}

// packages/engine/src/sms.ts
function keyword(text2) {
  const t = text2.trim().replace(/[.!\s]+$/g, "").trim().toLowerCase();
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
    parcelsById: (ids2) => q(LEAD_SOURCES.parcels, {
      where: `parcel_id IN (${ids2.map((i) => `'${i.replace(/'/g, "")}'`).join(",")}) AND zip_code IN (${zipList(zips2)})`,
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

// packages/engine/src/tasks.ts
function sameStep(key) {
  const m = /^(market|title):(.+)$/.exec(key);
  return m ? `close:${m[2]}:${m[1]}` : null;
}
var AFTER = ["under_contract", "marketing", "assigned", "at_title", "closed", "dead"];
function passedStep(stage, t) {
  const at = AFTER.indexOf(stage);
  if (at < 0) return false;
  if (stage === "dead" || stage === "closed") return true;
  const key = t.task_key ?? "", body = t.body ?? "";
  if (key.startsWith("seller-followup:") || !key && /^(Follow up with the seller on your|Send seller email \d of 4)/.test(body)) return true;
  if (at >= 1 && (/^close:.+:market$/.test(key) || key.startsWith("market:"))) return true;
  return at >= 2 && (/^close:.+:(show|buyer)$/.test(key) || key.startsWith("no-buyer:"));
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
  const k2 = real.length === 1 ? FULTON_PER_AREA[Number(real[0].Stories)] : void 0;
  if (!k2) return null;
  const sqft = Math.round(Number(real[0].AreaSqFt) * k2), year = Number(real[0].YearBuilt);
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
var REVIEW_MAX_ADDS = 100;
function reviewRun(summary, results) {
  const problems = [];
  const n = (k2) => summary[k2] == null ? 0 : Number(summary[k2]);
  for (const k2 of ["scout", "priced", "reused", "fits", "added", "repriced", "tasks", "drafts", "brief"]) {
    if (summary[k2] != null && !(Number.isInteger(n(k2)) && n(k2) >= 0)) problems.push(`${k2} is not a whole number of zero or more`);
  }
  if (n("fits") > n("priced")) problems.push("more leads marked as fitting than were valued");
  if (n("added") > REVIEW_MAX_ADDS) problems.push(`added ${n("added")} deals in one run; the limit is ${REVIEW_MAX_ADDS}`);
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
var isDetroit = (zip) => coverageFor(zip).market?.id === "detroit";
function autoMarketFor(zip, at = /* @__PURE__ */ new Date()) {
  if (!zip || !/^\d{5}$/.test(zip)) return null;
  const c = coverageFor(zip);
  const m = autoMarketById(c.market ? c.market.id : `${c.state?.toLowerCase()}-statewide`, at);
  return m?.searchOnly ? null : m;
}
var searchOnlyFor = (zip) => AUTO_MARKETS.find((m) => m.searchOnly && zip && m.id === coverageFor(zip).market?.id) ?? null;
var NOT_HERE = "Not valued automatically here yet";
function noValueWhy(zip) {
  const state = zip ? stateForZip(zip) : null;
  if (!state) return `${NOT_HERE}: the record has no usable ZIP.`;
  if (searchOnlyFor(zip)) return `${NOT_HERE}: search the address to value this house.`;
  if (NON_DISCLOSURE.has(state)) return `${NOT_HERE}: ${state} doesn't make sale prices public. Use your own comps.`;
  return `${NOT_HERE}: ${state}'s free records don't yet have sale prices with house sizes that passed our accuracy test. Use your own comps.`;
}
var HOUSE_NOTES = {
  noSize: "The county has no size on file",
  noSales: "Not enough renovated sales in this ZIP to price it",
  thin: "Too few close, similar sales to value it automatically"
};

// packages/engine/src/nextStep.ts
var REACH_OWNER_STEP = "Reach the owner";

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
async function countOf(path) {
  const r = await fetch(`${base()}/${path}`, { method: "HEAD", headers: headers({ Prefer: "count=exact" }), signal: AbortSignal.timeout(8e3) });
  if (!r.ok) throw new Error(`db count ${path.split("?")[0]}: ${r.status}`);
  return Number(r.headers.get("content-range")?.split("/")[1]) || 0;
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
  const text2 = await r.text();
  return text2 ? JSON.parse(text2) : null;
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

// supabase/functions/_shared/countyCache.ts
var env2 = (k2) => (typeof Deno !== "undefined" ? Deno.env.get(k2) : void 0) ?? "";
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
  async function read(k2) {
    if (!db) return null;
    try {
      const r = await fetch(`${url}/rest/v1/county_cache?key=eq.${encodeURIComponent(k2)}&select=body,fetched_at`, { headers: db, signal: AbortSignal.timeout(3e3) });
      if (!r.ok) return null;
      const text2 = await r.text();
      return timed(() => JSON.parse(text2))[0] ?? null;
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
        body: timed(() => JSON.stringify({ key: k2, body, fetched_at: (/* @__PURE__ */ new Date()).toISOString() })),
        signal: AbortSignal.timeout(4e3)
      });
    } catch {
    }
  }
  const ask = async (input) => {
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
      const text2 = await r.text();
      const body = timed(() => JSON.parse(text2));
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
  const safe2 = normalized.replace(/'/g, "''");
  const p = new URLSearchParams({
    where: exact ? `address='${safe2}'` : `address LIKE '${safe2}%'`,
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
  const pages2 = async (url) => {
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
    Promise.all(quarters2.map((q2) => pages2((o) => salesPageUrl(zip, q2.from, q2.to, o)))).then((r) => r.flat()),
    // sales within a mile across ZIP lines, also a quarter at a time; a slow or failed quarter only drops those
    near2 ? Promise.all(quarters2.map((q2) => pages2((o) => nearbySalesPageUrl(near2.lat, near2.lng, q2.from, q2.to, o)).catch(() => []))).then((r) => r.flat()) : Promise.resolve([])
  ]);
  const rows = [...zipRows, ...nearRows];
  const ids2 = [...new Set(rows.map((r) => r.parcel_id))];
  const floorArea = {};
  const facts = /* @__PURE__ */ new Map();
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
          facts.set(f.attributes.parcel_id, detroitFacts(f.attributes));
        }
      }
    })
  );
  return toSales(rows, floorArea).map((s) => s.parcelId && facts.has(s.parcelId) ? { ...s, facts: facts.get(s.parcelId) } : s);
}
function copiedSales(rows) {
  const by = new Map(rows.filter((r) => r.on_file).map((r) => [r.parcel_id, r]));
  const area = {};
  for (const [id, r] of by) if (r.sqft) area[id] = r.sqft;
  return toSales(rows.map((r) => ({ ...r, property_class_description: r.property_class_description ?? void 0 })), area).map((s) => {
    const r = s.parcelId ? by.get(s.parcelId) : void 0;
    return r ? { ...s, facts: { yearBuilt: r.year_built && r.year_built > 1800 ? r.year_built : null, lotSqft: r.lot_sqft, style: r.style } } : s;
  });
}

// supabase/functions/_shared/detroitCopy.ts
var DAY2 = 864e5;
var known = null;
async function ready() {
  if (known && Date.now() - known.at < 3e5) return known.ready;
  const rows = await select("detroit_copy?select=kind,finished_at");
  const at = (k2) => rows.find((r) => r.kind === k2)?.finished_at ?? null;
  known = { at: Date.now(), ready: { parcels: at("parcels"), sales: at("sales") } };
  return known.ready;
}
async function ours(needs, read, city) {
  try {
    const r = await ready();
    if (needs.every((k2) => r[k2])) return await read(r);
  } catch (e) {
    console.error("detroit copy", String(e).slice(0, 200));
  }
  return city();
}
var COLS = "parcel_id,address,zip,sqft,year_built,lat,lng";
var parcelOf = (r) => ({ parcelId: r.parcel_id, address: r.address, zip: r.zip ?? "", sqft: r.sqft, yearBuilt: r.year_built, location: r.lat != null && r.lng != null ? { lat: r.lat, lng: r.lng } : null });
var atNumber = (number) => select(`detroit_parcels?address=like.${encodeURIComponent(`${number.replace(/[^0-9A-Z]/gi, "")} *`)}&select=${COLS}&limit=1000`);
var houseOf = (r) => ({ address: r.address, zip: (r.zip ?? "").slice(0, 5), market: "detroit", parcelId: r.parcel_id });
var detroitParcel = (input, county) => ours(["parcels"], async () => {
  const typed = readAddress(input), line = countyLine(typed);
  if (!typed.number || !/^\d+[A-Z]?\s+\S/.test(line)) return null;
  const rows = await atNumber(typed.number);
  const exact = typed.unit ? void 0 : rows.find((r) => r.address === line && (!typed.zip || !r.zip || r.zip.slice(0, 5) === typed.zip));
  const id = exact?.parcel_id ?? pickHouse(typed, rows.map(houseOf))?.parcelId;
  const hit = rows.find((r) => r.parcel_id === id);
  return hit ? parcelOf(hit) : null;
}, () => findDetroitParcel(input, county));
var detroitParcelById = (parcelId, county) => ours(["parcels"], async () => {
  const [hit] = await select(`detroit_parcels?parcel_id=eq.${encodeURIComponent(parcelId)}&select=${COLS}&limit=1`);
  return hit ? parcelOf(hit) : null;
}, () => findDetroitParcelById(parcelId, county));
var detroitSales = (zip, today, county, near2) => ours(["parcels", "sales"], async (r) => {
  const since = new Date(today);
  since.setUTCMonth(since.getUTCMonth() - SALES_MONTHS);
  const rows = await rpc("detroit_sales_for", { p_zip: zip.replace(/\D/g, "").slice(0, 5), p_since: since.toISOString().slice(0, 10), p_lat: near2?.lat ?? null, p_lng: near2?.lng ?? null });
  return { sales: timed(() => copiedSales(rows ?? [])), asOf: Date.now() - Date.parse(r.sales) > 3 * DAY2 ? r.sales : null };
}, async () => ({ sales: await fetchDetroitSales(zip, today, county, near2), asOf: county.staleSince() }));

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

// packages/engine/src/sources/cookHomes.ts
var COOK_HOMES = {
  sales: "https://datacatalog.cookcountyil.gov/resource/wvhk-k5uv.json",
  chars: "https://datacatalog.cookcountyil.gov/resource/x54s-btds.json",
  universe: "https://datacatalog.cookcountyil.gov/resource/pabr-t5kh.json",
  /** Parcel addresses (situs), by PIN and year. */
  addresses: "https://datacatalog.cookcountyil.gov/resource/3723-97qp.json",
  chicagoPermits: "https://data.cityofchicago.org/resource/ydr8-5enu.json"
};
var HOUSE_CLASS = /^2(0[2-9]|10|34|78|95)$/;
var pin14 = (pin) => String(pin ?? "").replace(/\D/g, "").padStart(14, "0");
var truthy = (v) => v === true || v === "true" || v === "1" || v === 1;
var num = (v) => {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : null;
};
function quality(q2) {
  const n = Number(q2);
  if (n === 1) return 3;
  if (n === 2) return 2;
  if (n === 3) return 1;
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
    const arms = !truthy(r.is_multisale) && !truthy(r.sale_filter_same_sale_within_365) && !truthy(r.sale_filter_less_than_10k) && !truthy(r.sale_filter_deed_type);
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
var num2 = (v) => {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : null;
};
var chunks = (xs, n) => Array.from({ length: Math.ceil(xs.length / n) }, (_, i) => xs.slice(i * n, i * n + n));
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
    const q2 = (base2, p) => `${base2}?${new URLSearchParams({ ...p, $limit: "5000" })}`;
    const [c, u, a] = await Promise.all([
      getJson2(q2(COOK_HOMES.chars, { $select: "pin,year,card,char_yrblt,char_bldg_sf,char_land_sf,char_beds,char_fbath,char_hbath,char_cnst_qlty,char_type_resd", $where: `pin in (${list}) AND year >= 2023` }), f).catch(miss),
      getJson2(q2(COOK_HOMES.universe, { $select: "pin,lat,lon,zip_code", $where: `pin in (${list})` }), f).catch(miss),
      getJson2(q2(COOK_HOMES.addresses, { $select: "pin,year,prop_address_full", $where: strict ? `row_id in (${b.flatMap((p) => years.map((y) => `'${p}${y}'`)).join(",")})` : `pin in (${list}) AND year >= 2023` }), f).catch(miss)
    ]);
    for (const r of c) {
      const k2 = pin14(r.pin), prev = chars.get(k2);
      if (!prev || Number(r.year) > Number(prev.year) || Number(r.year) === Number(prev.year) && Number(r.card) < Number(prev.card)) chars.set(k2, r);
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
      sqft: c ? num2(c.char_bldg_sf) : null,
      yearBuilt: c ? num2(c.char_yrblt) : null,
      lat: u?.lat != null ? Number(u.lat) : null,
      lng: u?.lon != null ? Number(u.lon) : null,
      facts: sale?.facts
    }];
  }));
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
var STATES = { ALABAMA: "AL", ALASKA: "AK", ARIZONA: "AZ", ARKANSAS: "AR", CALIFORNIA: "CA", COLORADO: "CO", CONNECTICUT: "CT", DELAWARE: "DE", "DISTRICT OF COLUMBIA": "DC", FLORIDA: "FL", GEORGIA: "GA", HAWAII: "HI", IDAHO: "ID", ILLINOIS: "IL", INDIANA: "IN", IOWA: "IA", KANSAS: "KS", KENTUCKY: "KY", LOUISIANA: "LA", MAINE: "ME", MARYLAND: "MD", MASSACHUSETTS: "MA", MICHIGAN: "MI", MINNESOTA: "MN", MISSISSIPPI: "MS", MISSOURI: "MO", MONTANA: "MT", NEBRASKA: "NE", NEVADA: "NV", "NEW HAMPSHIRE": "NH", "NEW JERSEY": "NJ", "NEW MEXICO": "NM", "NEW YORK": "NY", "NORTH CAROLINA": "NC", "NORTH DAKOTA": "ND", OHIO: "OH", OKLAHOMA: "OK", OREGON: "OR", PENNSYLVANIA: "PA", "RHODE ISLAND": "RI", "SOUTH CAROLINA": "SC", "SOUTH DAKOTA": "SD", TENNESSEE: "TN", TEXAS: "TX", UTAH: "UT", VERMONT: "VT", VIRGINIA: "VA", WASHINGTON: "WA", "WEST VIRGINIA": "WV", WISCONSIN: "WI", WYOMING: "WY" };
var STATE_CODES2 = /* @__PURE__ */ new Set([...Object.values(STATES), "PR", "VI", "GU"]);
function arcPoint(feature) {
  const g = feature?.centroid ?? feature?.geometry;
  const lng = typeof g?.x === "number" ? g.x : NaN, lat = typeof g?.y === "number" ? g.y : NaN;
  return lat >= 17 && lat <= 72 && lng >= -180 && lng <= -64 ? { lat, lng } : null;
}
var ARC_COUNTIES = ARC_COUNTY_LIST;

// packages/engine/src/sources/cityHomes.ts
var text = (v) => String(v ?? "").replace(/\s+/g, " ").trim();
var num3 = (v) => {
  const n = Number(String(v ?? "").replace(/[$,]/g, ""));
  return Number.isFinite(n) && n > 0 ? n : null;
};
var size = (v) => {
  const n = num3(v);
  return n != null && n >= 300 && n <= 15e3 ? n : null;
};
var zip5 = (v) => text(v).match(/^\d{5}/)?.[0] ?? "";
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
var arc = async (layer, q2, f, ms) => (await getJson3(`${layer}/query`, f, { method: "POST", body: new URLSearchParams({ f: "json", returnGeometry: "false", ...q2 }) }, ms)).features ?? [];
async function byId(layer, col, list, fields, f, where = "1=1") {
  const parts = chunks2([...new Set(list)], 200), out = [];
  for (const three of chunks2(parts, 3)) out.push(...(await Promise.all(three.map(async (part) => {
    const l = ids(part);
    return l ? (await arc(layer, { where: `${col} IN (${l}) AND (${where})`, outFields: fields }, f)).map((x) => x.attributes) : [];
  }))).flat());
  return out;
}
async function pageOf(layer, where, fields, after, f, n = 2e3) {
  const rows = (await arc(layer, { where: `(${where}) AND OBJECTID>${after}`, outFields: `OBJECTID,${fields}`, orderByFields: "OBJECTID", resultRecordCount: String(n) }, f)).map((x) => x.attributes);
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
  const yearBuilt = num3(o.built);
  return { parcelId: o.id, address: text(o.address), zip: o.zip, sqft: size(o.sqft), yearBuilt, location: o.at?.x != null && o.at?.y != null ? { lat: o.at.y, lng: o.at.x } : null, facts: { yearBuilt } };
};
var safe = (a) => /^\d{1,6}$/.test(a.number) && /^\d{5}$/.test(a.zip);
var DENVER = "https://services1.arcgis.com/zdB7qR0BtYrg0Xpl/arcgis/rest/services";
var DENVER_LOTS = `${DENVER}/ODC_PROP_PARCELS_A/FeatureServer/245`;
var DENVER_HOUSES = "RES_ABOVE_GRADE_AREA>0 AND TOT_UNITS=1 AND (D_CLASS_CN LIKE 'SFR%' OR D_CLASS_CN='RESIDENTIAL-ROWHOUSE')";
var DENVER_COLS = "SCHEDNUM,SITUS_ADDRESS_LINE1,SITUS_ZIP,RES_ABOVE_GRADE_AREA,RES_ORIG_YEAR_BUILT";
var denverHouse = (a, at) => house({ id: text(a.SCHEDNUM), address: a.SITUS_ADDRESS_LINE1, zip: zip5(a.SITUS_ZIP), sqft: a.RES_ABOVE_GRADE_AREA, built: a.RES_ORIG_YEAR_BUILT, at });
var DENVER_DEEDS = /^(WD|SW|GW|BS)\b/;
var denver = {
  id: "co-denver",
  state: "CO",
  /** The parcel file itself: each house's newest sale. The list of every transfer needs a join that can take minutes (it graded 11.7%, this 12.6%). */
  async page(after, since, f = fetch) {
    const { rows, next } = await pageOf(DENVER_LOTS, `${DENVER_HOUSES} AND SALE_YEAR>=${since.slice(0, 4)} AND SALE_PRICE>=${MIN_PRICE}`, `${DENVER_COLS},SALE_YEAR,SALE_MONTHDAY,SALE_PRICE,ASAL_INSTR,RECEPTION_NUM`, after, f);
    const lots = /* @__PURE__ */ new Map();
    for (const r of rows) lots.set(text(r.RECEPTION_NUM), (lots.get(text(r.RECEPTION_NUM)) ?? 0) + 1);
    return { returned: rows.length, next, sales: rows.flatMap((r) => {
      const h = denverHouse(r), md = text(r.SALE_MONTHDAY).padStart(4, "0"), date = `${r.SALE_YEAR}-${md.slice(0, 2)}-${md.slice(2)}`, price = num3(r.SALE_PRICE), deed = text(r.RECEPTION_NUM);
      if (!h.zip || !price || date < since || !Number.isFinite(Date.parse(date))) return [];
      return [made(h, date, price, DENVER_DEEDS.test(text(r.ASAL_INSTR)) && (!deed || lots.get(deed) === 1), deed ? `deed:${deed}|${date}|${Math.round(price)}` : void 0)];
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
var columbusHouse = (a) => house({ id: text(a.PARCELID), address: a.SITEADDRESS, zip: zip5(a.ZIPCD), sqft: a.RESFLRAREA_AG, built: a.RESYRBLT });
var columbus = {
  id: "oh-franklin",
  state: "OH",
  /** The Auditor's own list of valid sales of one property: every row is a market sale. Each house's newest only. */
  async page(after, since, f = fetch) {
    const { rows, next } = await pageOf(COLUMBUS_SALES, `SALE_DATE>=DATE '${since}' AND SALE_PRICE>=${MIN_PRICE}`, "PARCELID,SALE_DATE,SALE_PRICE", after, f);
    const at = new Map((await byId(COLUMBUS_LOTS, "PARCELID", rows.map((r) => text(r.PARCELID)), COLUMBUS_COLS, f, COLUMBUS_HOUSES)).map((a) => [text(a.PARCELID), columbusHouse(a)]));
    return { returned: rows.length, next, sales: rows.flatMap((r) => {
      const h = at.get(text(r.PARCELID)), p = num3(r.SALE_PRICE);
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
  const [a, b, ...rest] = text(id).split(" ");
  return b && !rest.length ? a.padEnd(12 - b.length) + b : text(id);
};
async function dcHouses(lots, f) {
  const sized = /* @__PURE__ */ new Map();
  for (const a of await byId(DC_SIZES, "SSL", lots.map((x) => dcParcel(x.SSL)), "SSL,GBA,AYB,BLDG_NUM", f, "BLDG_NUM=1")) sized.set(text(a.SSL), a);
  return lots.map((x) => {
    const a = text(x.PREMISEADD), z = a.match(/^(.*?) WASHINGTON DC (\d{5})/), s = sized.get(text(x.SSL));
    return house({ id: text(x.SSL), address: z?.[1] ?? a, zip: z?.[2] ?? "", sqft: s?.GBA, built: s?.AYB });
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
      const h = at.get(text(r.SSL)), p = num3(r.SALE_PRICE);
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
var mkeId = (key) => `079${text(key).padStart(10, "0")}`;
var mkeHouse = (a) => house({ id: mkeId(a.TAXKEY), address: [a.HOUSE_NR_LO, a.HOUSE_NR_SFX, a.SDIR, a.STREET, a.STTYPE].map(text).filter(Boolean).join(" "), zip: zip5(a.GEO_ZIP_CODE), sqft: a.BLDG_AREA, built: a.YR_BUILT });
function csvRows(s) {
  const lines = s.replace(/^\uFEFF/, "").split(/\r?\n/).filter(Boolean).map((l) => (l.match(/("([^"]|"")*"|[^,]*)(,|$)/g) ?? []).slice(0, l.endsWith(",") ? void 0 : -1).map((c) => c.replace(/,$/, "").replace(/^"|"$/g, "").replace(/""/g, '"').trim()));
  const head = lines[0] ?? [];
  return lines.slice(1).map((r) => Object.fromEntries(head.map((h, i) => [h, r[i] ?? ""])));
}
var mkeDay = (v) => {
  const m = text(v).match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  return m ? `${m[3]}-${m[1].padStart(2, "0")}-${m[2].padStart(2, "0")}` : text(v).slice(0, 10);
};
var milwaukee = {
  id: "wi-milwaukee",
  state: "WI",
  /** One file a year, every row an arm's-length sale by the Assessor's check. A page is a year, oldest first. */
  async page(year, since, f = fetch) {
    const from = Number(since.slice(0, 4)), y = Math.max(year, from);
    const all = (await getJson3(MKE, f)).result?.resources ?? [], years = all.filter((r2) => /^20\d\d$/.test(text(r2.name)) && Number(r2.name) >= y).sort((a, b) => Number(a.name) - Number(b.name));
    if (!years.length) throw new Error("no sales file on the city's page");
    const r = await f(years[0].url, { signal: AbortSignal.timeout(4e4) });
    if (!r.ok) throw new Error(`county service failed: HTTP ${r.status}`);
    const rows = csvRows(await r.text()).filter((x) => x.PropType === "Residential" && Number(x.Units) === 1);
    if (!rows.length) throw new Error("no sales in the city's file");
    const lots = new Map((await byId(MKE_LOTS, "TAXKEY", rows.map((x) => text(x.taxkey).padStart(10, "0")), MKE_COLS, f)).map((a) => [mkeId(a.TAXKEY), mkeHouse(a)]));
    return { returned: rows.length, next: years[1] ? Number(years[1].name) : null, sales: rows.flatMap((x) => {
      const h = lots.get(mkeId(x.taxkey)), p = num3(x.Sale_price), d = mkeDay(x.Sale_date);
      return h?.zip && p && p >= MIN_PRICE && d >= since ? [made({ ...h, address: text(x.Address) || h.address, sqft: size(x.FinishedSqft), yearBuilt: num3(x.Year_Built) }, d, p, true)] : [];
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

// supabase/functions/_shared/autoValues.ts
var COLS2 = "market,sale_key,parcel_id,address,street,zip,sale_date,price,sqft,lat,lng,arms_length,buyer_business,seller_business,facts";
var chunks3 = (xs, n) => Array.from({ length: Math.ceil(xs.length / n) }, (_, i) => xs.slice(i * n, i * n + n));
var num4 = (v) => {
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
      const year = num4(x.attributes[c.fields.yearBuilt ?? ""]);
      out.set(String(x.attributes[c.fields.id]).trim(), { sqft: num4(x.attributes[c.fields.sqft]), yearBuilt: year, lat: at?.lat ?? null, lng: at?.lng ?? null, facts: { yearBuilt: year } });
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
      for (const r of rows) if (r.sqft != null || !filling) out.set(r.parcel_id, { sqft: num4(r.sqft), yearBuilt: r.year_built, lat: r.lat, lng: r.lng, facts: { yearBuilt: r.year_built, beds: num4(r.beds), baths: num4(r.baths) } });
    }
    const missing = s.from === "own-sale" || s.from === "fulton" ? part : filling ? part.filter((id) => !out.get(id)?.sqft) : [];
    if (missing.length) {
      const rows = await select(`market_sales?market=eq.${m.id}&parcel_id=in.${quoted(missing)}&sqft=gt.0&select=${COLS2}&order=sale_date.asc`);
      for (const r of rows) if (r.parcel_id) out.set(r.parcel_id, { sqft: num4(r.sqft), yearBuilt: r.facts?.yearBuilt ?? null, lat: r.lat, lng: r.lng, facts: r.facts ?? void 0 });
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
async function valueHouses(m, houses, box, network = [], deadline = Infinity, f = fetch, now = /* @__PURE__ */ new Date()) {
  const out = /* @__PURE__ */ new Map();
  const sizes = await houseSizes(m, [...new Set(houses.map((h) => h.parcel_id))], f);
  const cache = /* @__PURE__ */ new Map();
  const box5 = (n) => Math.round(n * 50) / 50;
  for (const h of houses) {
    if (deadline - Date.now() < 1e4 || out.size && workSpent()) break;
    const z = sizes.get(h.parcel_id);
    if (!z && m.size.from === "parcels" && m.size.filling) continue;
    if (!z?.sqft) {
      out.set(h.parcel_id, { note: HOUSE_NOTES.noSize });
      continue;
    }
    const area = areaOf(m, h);
    const at = z.lat != null && z.lng != null ? { lat: z.lat, lng: z.lng } : null;
    const key = at ? `${area}|${box5(at.lat)}|${box5(at.lng)}` : area;
    if (!cache.has(key)) cache.set(key, areaSales(m, area, at ? { lat: box5(at.lat), lng: box5(at.lng) } : null, now));
    const sales = (await cache.get(key)).filter((s) => s.parcelId !== h.parcel_id);
    try {
      const a = timed(() => answer({ address: h.address, zip: area, sqft: z.sqft, yearBuilt: z.yearBuilt ?? void 0, lat: z.lat, lng: z.lng, facts: z.facts }, sales, box, now, network, m.value ?? {}));
      if (a.valuation.confidence !== "county-verified") {
        out.set(h.parcel_id, { note: HOUSE_NOTES.thin });
        continue;
      }
      out.set(h.parcel_id, { a: cleaned(a, h.zip) });
    } catch (e) {
      if (!/No renovated county sales/.test(String(e))) throw e;
      out.set(h.parcel_id, { note: HOUSE_NOTES.noSales });
    }
  }
  return out;
}

// supabase/functions/_shared/envoy.ts
var money3 = (n) => n == null ? "" : `$${Math.round(n).toLocaleString("en-US")}`;
var SYSTEM = `You are Envoy, the messaging agent inside AcqDesk, an AI acquisitions team for real estate investors and first-time homebuyers.
You draft ONE text message reply for the user to review, edit and send from their own texting number.
Rules:
- Plain, friendly, short: under 300 characters, no emoji, no hashtags, no links unless a deal link is given.
- Write as the user, in first person. Never say you are an AI or mention AcqDesk.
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
  const safe2 = who === "buyer" ? facts : { address: facts.address, shareLink: null, askingPrice: null };
  const key = env("ANTHROPIC_API_KEY");
  if (!key) return { text: fallbackReply(last, who, safe2), ai: false };
  if (!await allowAi().catch(() => false)) return { text: fallbackReply(last, who, safe2), ai: false };
  const lines = [
    `Talking to: ${who === "buyer" ? "a BUYER" : who === "seller" ? "a SELLER/OWNER" : "a contact on the deal (title, attorney, agent...)"}${contactName ? ` named ${contactName}` : ""}`,
    safe2.address ? `Property: ${safe2.address}${facts.zip ? `, ${[cityForZip(facts.zip), facts.zip].filter(Boolean).join(" ")}` : ""}` : null,
    safe2.askingPrice ? `Asking price to buyers: ${money3(safe2.askingPrice)}` : null,
    safe2.shareLink ? `Deal link (photos, comps): ${safe2.shareLink}` : null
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
    let text2 = (j.content ?? []).filter((c) => c.type === "text").map((c) => c.text ?? "").join("").trim().replace(/^"|"$/g, "");
    if (!text2) throw new Error("empty");
    if (who !== "buyer" && /\$\s?\d|\b\d{2,3}(,\d{3}|k)\b/i.test(text2)) text2 = fallbackReply(last, who, safe2);
    return { text: text2.slice(0, 480), ai: true };
  } catch {
    return { text: fallbackReply(last, who, safe2), ai: false };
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
var JOBS_PER_TICK = 50;
var LEASE_SECONDS = 200;
var SCAN_EVERY_MS = 20 * 36e5;
var LEADS_PER_RUN = 60;
var PRICE_AT_ONCE = 3;
var DEALS_PER_RUN = 8;
var ACTIVE = "(lead,analyzing,offer_sent,under_contract,marketing,assigned,at_title)";
var WORKED = "(analyzing,offer_sent,under_contract,marketing,assigned,at_title)";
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
    if (have.has(t.key) || have.has(sameStep(t.key) ?? "")) continue;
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
  const leads = await countOf(`deals?user_id=${eq(userId)}&stage=eq.lead&select=id`);
  const body = ownersTaskBody(leads);
  const open2 = await select(`deal_events?user_id=${eq(userId)}&kind=eq.followup&task_key=eq.${OWNERS_TASK_KEY}&done_at=is.null&select=id,body&limit=1`);
  const now = (/* @__PURE__ */ new Date()).toISOString();
  if (!body) {
    if (open2[0]) await update("deal_events", `id=${eq(open2[0].id)}`, { done_at: now });
  } else if (open2[0]) {
    if (open2[0].body !== body) await update("deal_events", `id=${eq(open2[0].id)}`, { body });
  } else {
    await insert("deal_events", { user_id: userId, agent: "offer", kind: "followup", body, task_key: OWNERS_TASK_KEY, due_at: now }, { returning: false });
  }
  await update("deal_events", `user_id=${eq(userId)}&kind=eq.followup&done_at=is.null&task_key=like.lead-offer:*`, { done_at: now });
}
var SHARED_FRESH_MS = 7 * 24 * HOUR2;
var SHAREABLE_NOTES = ["Not found in Detroit parcel records", ...Object.values(HOUSE_NOTES)];
var pgList = (ids2) => `(${ids2.map((i) => `"${i.replace(/["\\]/g, "")}"`).join(",")})`;
async function sharedValues(parcelIds) {
  const ids2 = [...new Set(parcelIds.filter(Boolean))];
  if (!ids2.length) return /* @__PURE__ */ new Map();
  const since = new Date(Date.now() - SHARED_FRESH_MS).toISOString();
  const rows = await select(`parcel_values?parcel_id=in.${encodeURIComponent(pgList(ids2))}&priced_at=gt.${since}&select=*`).catch(() => []);
  return new Map(rows.map((r) => [r.parcel_id, r]));
}
async function shareValue(parcelId, r, fallback) {
  if (!parcelId) return;
  const now = (/* @__PURE__ */ new Date()).toISOString();
  let row;
  if ("note" in r) {
    if (!SHAREABLE_NOTES.includes(r.note)) return;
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
async function valueZip(zip, deadline) {
  const todo = await rpc("zip_to_value", { p_zip: zip, n: VALUES_PER_RUN }) ?? [];
  const box = boxFromProfile({});
  const out = { picked: todo.length, valued: 0, noted: 0, failed: 0 };
  const save = async (t, r) => {
    await shareValue(t.parcel_id, r, { address: t.address, zip: t.zip });
    if ("note" in r) out.noted++;
    else out.valued++;
  };
  const missed = async (t, e) => {
    out.failed++;
    await insert("parcel_value_tries", { parcel_id: t.parcel_id, tried_at: (/* @__PURE__ */ new Date()).toISOString(), error: String(e).slice(0, 200) }, { upsert: "parcel_id", returning: false }).catch(() => null);
  };
  if (!todo.length) return out;
  if (!isDetroit(zip)) {
    const m = autoMarketFor(zip);
    if (!m) return out;
    const got = await valueHouses(m, todo, box, [], deadline);
    for (const t of todo) {
      const r = got.get(t.parcel_id);
      if (r) await save(t, r);
    }
    return out;
  }
  const county = countyFetch(12e3, /* @__PURE__ */ new Map());
  let misses = 0;
  const queue = [...todo];
  await Promise.all(
    Array.from({ length: VALUE_AT_ONCE }, async () => {
      while (queue.length && !workSpent() && deadline - Date.now() > 2e4 && misses < 6) {
        const t = queue.shift();
        try {
          await save(t, await priceAddress(t.address, box, [], county, t.parcel_id, t.zip));
          misses = 0;
        } catch (e) {
          misses++;
          await missed(t, e);
        }
      }
    })
  );
  return out;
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
async function priceAddress(address, box, network, county, parcelId, zip) {
  if (zip && !isDetroit(zip)) {
    const m = autoMarketFor(zip);
    if (!m) return { note: noValueWhy(zip) };
    if (!parcelId) return { note: "No county parcel number on file for this house" };
    return (await valueHouses(m, [{ parcel_id: parcelId, address, zip }], box, network)).get(parcelId) ?? { note: "This house's size isn't loaded yet" };
  }
  const parcel = (parcelId ? await detroitParcelById(parcelId, county) : null) ?? await detroitParcel(address, county);
  if (!parcel) return { note: "Not found in Detroit parcel records" };
  if (!parcel.sqft) return { note: "The county has no size on file" };
  const { sales } = await detroitSales(parcel.zip, /* @__PURE__ */ new Date(), county, parcel.location);
  try {
    const a = timed(() => answer(
      { address: parcel.address, zip: parcel.zip, sqft: parcel.sqft, yearBuilt: parcel.yearBuilt ?? void 0, lat: parcel.location?.lat ?? null, lng: parcel.location?.lng ?? null },
      sales,
      box,
      /* @__PURE__ */ new Date(),
      network
    ));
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
async function planGate(userId, action, used2 = 0) {
  try {
    return await rpc("plan_gate", { p_user: userId, p_action: action, p_used: used2 });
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
  const kept = /* @__PURE__ */ new Map();
  const scans = new Map((await select(`scout_scans?user_id=${eq(p.id)}&select=zip,scanned_at`)).map((x) => [x.zip, Date.parse(x.scanned_at)]));
  const dueZips = markets.filter((z) => Date.now() - (scans.get(z) ?? 0) > SCAN_EVERY_MS).sort((a, b) => (scans.get(a) ?? 0) - (scans.get(b) ?? 0));
  if (gate.scout !== false && dueZips.length && left() > 4e4) {
    await phase(run, "scout", async () => {
      const done = [];
      let found = 0, land = 0;
      try {
        for (const zip of dueZips) {
          if (left() < 4e4 || workSpent()) break;
          const fresh = await insertNewLeads((await scoutZip(zip, countyFetch(2e4))).map((l) => ({ ...l, user_id: p.id })));
          await insert("scout_scans", { user_id: p.id, zip, scanned_at: (/* @__PURE__ */ new Date()).toISOString() }, { upsert: "user_id,zip", returning: false });
          done.push(zip);
          found += fresh.length;
          land += fresh.filter((l) => l.market === "on").length;
        }
      } finally {
        s.scout = found;
        s.scanned = done.length;
        if (done.length) {
          await log(
            p.id,
            "scout",
            "scan",
            found ? `Scanned ${done.join(", ")} and found ${found} new lead${found === 1 ? "" : "s"}${land ? ` (${found - land} off-market, ${land} land bank)` : ""}` : `Scanned ${done.join(", ")}: no new leads since the last scan`
          );
          if (done.length === dueZips.length) await update("profiles", `id=${eq(p.id)}`, { scout_ran_at: (/* @__PURE__ */ new Date()).toISOString() });
        }
      }
    });
  }
  await phase(run, "analyst", async () => {
    let priced = 0, fits = 0, added = 0, misses = 0, noted = 0;
    const opened = markets.filter((z) => autoMarketFor(z));
    if (opened.length) await update("leads", `user_id=${eq(p.id)}&zip=in.(${opened.join(",")})&priced_at=not.is.null&price_note=like.${encodeURIComponent(`${NOT_HERE}*`)}`, { priced_at: null, price_note: null });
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
            await update("leads", `id=${eq(l.id)}`, { priced_at: (/* @__PURE__ */ new Date()).toISOString(), price_note: hit.note ?? HOUSE_NOTES.noSales });
            noted++;
            return;
          }
          v = toShared(hit);
          lat = hit.lat;
          lng = hit.lng;
        } else {
          if (l.zip && !isDetroit(l.zip) && autoMarketFor(l.zip) && l.parcel_id) return;
          const r = await priceAddress(l.address, box, network, countyFetch(12e3, kept), l.parcel_id, l.zip);
          misses = 0;
          await shareValue(l.parcel_id, r, { address: l.address });
          if ("note" in r) {
            await update("leads", `id=${eq(l.id)}`, { priced_at: (/* @__PURE__ */ new Date()).toISOString(), price_note: r.note });
            noted++;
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
          await log(p.id, "offer", "offer", o.maxOffer > 0 ? `${l.address} fits your buy box: offer up to ${money4(o.maxOffer)}` : `${l.address}: ${o.why.charAt(0).toLowerCase()}${o.why.slice(1)}`, { lead_id: l.id });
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
        while (queue.length && !workSpent() && left() > 35e3 && misses < 4) await priceLead(queue.shift());
      })
    );
    if (left() > 3e4 && gate.mao !== false) {
      const fitting = await select(
        `leads?user_id=${eq(p.id)}&fits_box=is.true&status=in.(new,saved)&priced_at=not.is.null&max_offer=gte.0&select=id,parcel_id,address,zip,lat,lng,sqft,arv_low,arv_high,rehab,max_offer,score&order=score.desc&limit=200`
      );
      const addedToday = fitting.length && p.mode === "homebuyer" ? (await select(`deal_events?user_id=${eq(p.id)}&agent=eq.offer&kind=eq.stage&created_at=gt.${new Date(Date.now() - 24 * HOUR2).toISOString()}&select=id`)).length : 0;
      const joining = pickForPipeline(fitting.map((l) => ({ ...l, see_first: (l.max_offer ?? 0) <= 0 })), pipelineRoom(p.mode, addedToday));
      const known2 = await sharedValues(joining.map((l) => l.parcel_id ?? ""));
      for (const l of joining) {
        if (left() < 25e3) break;
        try {
          const existing = await select(`deals?user_id=${eq(p.id)}&address=ilike.${encodeURIComponent(l.address.replace(/[%_*,()]/g, ""))}${l.zip ? `&or=(zip.eq.${encodeURIComponent(l.zip)},zip.is.null)` : ""}&select=id&order=created_at.desc&limit=1`);
          let dealId = existing[0]?.id ?? null;
          if (!dealId) {
            const [d] = await insert("deals", {
              user_id: p.id,
              address: l.address,
              zip: l.zip,
              lat: l.lat,
              lng: l.lng,
              sqft: l.sqft,
              year_built: known2.get(l.parcel_id ?? "")?.year_built ?? null,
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
              await log(p.id, "offer", "stage", `Added ${l.address} to your pipeline: fixed-up ${money4(l.arv_low ?? 0)}\u2013${money4(l.arv_high ?? l.arv_low ?? 0)}, ${l.see_first ? "see it first: nothing left if it needs a full gut" : `offer up to ${money4(l.max_offer ?? 0)}`}`, { deal_id: dealId, lead_id: l.id });
            }
          }
          await update("leads", `id=${eq(l.id)}`, { status: "deal" });
        } catch (e) {
          s.pricerError = `add to deals: ${String(e).slice(0, 180)}`;
        }
      }
    }
    if (left() > 15e3) await rollOwnersTask(p.id);
    s.priced = priced;
    s.noted = noted;
    s.reused = reused;
    s.fits = fits;
    s.added = added;
  });
  await phase(run, "deals", async () => {
    const weekAgo = new Date(Date.now() - 7 * 24 * HOUR2).toISOString();
    const COLS3 = "id,address,zip,stage,created_at,contract_path,max_offer,offer_price,contract_price,assignment_price,buyer_price,assigned_buyer,sqft,year_built,lat,lng,arv_low,arv_high,rehab,rehab_level,share_id,priced_at,has_comps:answer->valuation->lowArv";
    const [worked, fresh] = await Promise.all([
      select(`deals?user_id=${eq(p.id)}&stage=in.${WORKED}&select=${COLS3}&order=updated_at.desc&limit=200`),
      select(`deals?user_id=${eq(p.id)}&stage=eq.lead&select=${COLS3}&order=created_at.desc&limit=50`)
    ]);
    const deals = [...worked, ...fresh];
    let repriced = 0, checked = 0;
    const dayAgo = new Date(Date.now() - 24 * HOUR2).toISOString();
    const due = await select(
      `deals?user_id=${eq(p.id)}&stage=in.${ACTIVE}&or=(priced_at.is.null,priced_at.lt.${weekAgo},and(answer.is.null,priced_at.lt.${dayAgo}))&select=id,address,zip,stage,sqft,year_built,rehab,max_offer,rehab_level,repair_bid,arv_low,arv_high,priced_at,has_comps:answer->valuation->lowArv&order=priced_at.asc.nullsfirst&limit=${DEALS_PER_RUN}`
    );
    for (const d of due.slice(0, DEALS_PER_RUN)) {
      if (left() < 15e3 || workSpent()) break;
      try {
        const away = d.zip != null && !isDetroit(d.zip);
        const from = away ? (await select(`leads?user_id=${eq(p.id)}&address=${eq(d.address)}&zip=${eq(d.zip)}&select=parcel_id&limit=1`))[0] : void 0;
        const r = await priceAddress(d.address, boxFor(p, d.rehab_level ?? DEFAULT_REPAIR_LEVEL), network, countyFetch(12e3, kept), from?.parcel_id, away ? d.zip : null);
        const now = (/* @__PURE__ */ new Date()).toISOString();
        checked++;
        if ("note" in r) {
          await update("deals", `id=${eq(d.id)}`, { priced_at: now });
          continue;
        }
        const a = r.a;
        const o = d.repair_bid != null ? maxOffer(a.valuation.lowArv, d.repair_bid, boxFor(p, d.rehab_level ?? DEFAULT_REPAIR_LEVEL)) : a.offer;
        const moved = d.arv_low != null && Math.abs(a.valuation.lowArv - d.arv_low) / d.arv_low >= 0.03;
        if (d.arv_low == null || moved) {
          await update("deals", `id=${eq(d.id)}`, { arv_low: a.valuation.lowArv, arv_high: a.valuation.highArv, rehab: o.rehab, max_offer: o.maxOffer, answer: a, priced_at: now, ...d.year_built == null && a.subject.yearBuilt ? { year_built: a.subject.yearBuilt } : {} });
          await log(
            p.id,
            "pricer",
            "price",
            d.arv_low == null ? `Priced ${d.address} from county sales: fixed-up ${money4(a.valuation.lowArv)}\u2013${money4(a.valuation.highArv)}, max offer ${money4(o.maxOffer)}` : `New county sales moved ${d.address}: fixed-up value now ${money4(a.valuation.lowArv)}\u2013${money4(a.valuation.highArv)} (was ${money4(d.arv_low)}\u2013${money4(d.arv_high ?? d.arv_low)}), max offer ${money4(o.maxOffer)}`,
            { deal_id: d.id }
          );
          repriced++;
        } else {
          await update("deals", `id=${eq(d.id)}`, { priced_at: now, ...d.has_comps != null ? {} : { answer: a }, ...d.year_built == null && a.subject.yearBuilt ? { year_built: a.subject.yearBuilt } : {} });
          if (REPRICE_STAGES.includes(d.stage) && (repairsNow({ ...d, year_built: d.year_built ?? a.subject.yearBuilt ?? null }, p) !== d.rehab || savedOffer(d, p)?.maxOffer !== d.max_offer)) {
            const evs = await select(`deal_events?deal_id=${eq(d.id)}&${encodeURI(APPROVAL_EVENTS)}`);
            const [fix] = repriceSaved([{ ...d, year_built: d.year_built ?? a.subject.yearBuilt ?? null }], evs, p);
            if (fix) {
              await update("deals", `id=${eq(d.id)}`, { max_offer: fix.max_offer, buyer_price: fix.buyer_price, ...fix.rehab != null ? { rehab: fix.rehab } : {} });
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
    s.checked = checked;
    const finished = await select(`deals?user_id=${eq(p.id)}&stage=in.(closed,dead)&select=id&order=updated_at.desc&limit=150`);
    if (finished.length) await update("deal_events", `user_id=${eq(p.id)}&kind=eq.followup&done_at=is.null&deal_id=in.(${finished.map((d) => d.id).join(",")})`, { done_at: (/* @__PURE__ */ new Date()).toISOString() });
    const signed = deals.filter((d) => ["under_contract", "marketing", "assigned", "at_title"].includes(d.stage));
    if (signed.length) {
      const open2 = await select(`deal_events?user_id=${eq(p.id)}&kind=eq.followup&done_at=is.null&deal_id=in.(${signed.map((d) => d.id).join(",")})&select=id,deal_id,task_key,body`);
      const passed = open2.filter((t) => passedStep(signed.find((d) => d.id === t.deal_id).stage, t)).map((t) => t.id);
      if (passed.length) await update("deal_events", `id=in.(${passed.join(",")})`, { done_at: (/* @__PURE__ */ new Date()).toISOString() });
    }
    const ids2 = deals.map((d) => d.id);
    const inList = `(${ids2.join(",")})`;
    const [stageEvents, parties, campaigns] = ids2.length ? await Promise.all([
      select(`deal_events?deal_id=in.${inList}&kind=eq.stage&select=deal_id,created_at&order=created_at.desc`),
      select(`deal_parties?deal_id=in.${inList}&select=deal_id,role`),
      select(`sms_campaigns?user_id=${eq(p.id)}&deal_id=in.${inList}&status=neq.draft&select=deal_id`)
    ]) : [[], [], []];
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
          hasCampaign: campaigns.some((x) => x.deal_id === d.id),
          mode: p.mode === "wholesaler" || p.mode === "homebuyer" ? p.mode : "investor"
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
      const mine = `user_id=${eq(p.id)}`;
      const [valued, fitsToday, matched, newLeads] = await Promise.all([
        countOf(`leads?${mine}&priced_at=gt.${since}&max_offer=not.is.null&select=id`),
        countOf(`leads?${mine}&fits_box=is.true&priced_at=gt.${since}&select=id`),
        countOf(`deal_events?${mine}&agent=eq.matchmaker&kind=neq.followup&created_at=gt.${since}&select=id`),
        countOf(`leads?${mine}&found_at=gt.${since}&select=id`)
      ]);
      const counts = { pricer: valued, matchmaker: matched };
      const end = /* @__PURE__ */ new Date();
      end.setUTCHours(23, 59, 59, 999);
      const due = await countOf(`deal_events?${mine}&kind=eq.followup&done_at=is.null&due_at=lte.${end.toISOString()}&select=id`);
      const waiting = await countOf(`sms_messages?${mine}&status=eq.draft&select=id`);
      await log(p.id, "logger", "brief", morningBrief(counts, newLeads, fitsToday, due, waiting));
      await update("profiles", `id=${eq(p.id)}`, { brief_on: today });
      s.brief = 1;
    }
  });
  await closeRun(p.id, run, lessons);
  return s;
}
var PROFILE_COLS = "id,markets,strategy,mode,buyer_percent_of_arv,min_fee,price_min,price_max,max_budget,sqft_min,sqft_max,year_built_min,rehab_light,rehab_medium,rehab_heavy,scout_ran_at,brief_on";
var COUNTS = ["scout", "scanned", "priced", "noted", "added", "repriced", "checked", "tasks", "drafts", "brief"];
var jobReport = (s) => ({
  trouble: Object.keys(s).some((k2) => k2.endsWith("Error")),
  progress: COUNTS.some((k2) => Number(s[k2] ?? 0) > 0)
});
async function finishJob(id, ok, more = {}) {
  const args = { p_id: id, p_ok: ok, p_trouble: more.trouble ?? false, p_progress: more.progress ?? true, p_result: more.result ?? null, p_error: more.error ?? null };
  await rpc("finish_agent_job", args).catch(() => rpc("finish_agent_job", args)).catch((e) => console.error("job not finished", id, String(e).slice(0, 200)));
}
async function runAccountJob(id, p, deadline) {
  await update("profiles", `id=${eq(p.id)}`, { agents_ran_at: (/* @__PURE__ */ new Date()).toISOString() }).catch(() => null);
  const { out, summary, error } = await runOne(p, deadline);
  await finishJob(id, !error, { ...summary ? jobReport(summary) : { progress: false }, result: out, error });
  return out;
}
async function workJob(id, deadline) {
  const [j] = await select(`agent_jobs?id=eq.${id}&state=eq.working&select=id,kind,key`);
  if (!j) return { skipped: "not working" };
  if (workSpent()) {
    await finishJob(id, true, { trouble: true, progress: false, result: { skipped: "worker spent" } });
    return { skipped: "worker spent" };
  }
  try {
    if (j.kind === "value_zip") {
      const r = await valueZip(j.key, deadline);
      await finishJob(id, true, { trouble: r.failed > 0, progress: r.valued + r.noted > 0, result: r });
      return r;
    }
    const [p] = await select(`profiles?id=${eq(j.key)}&select=${PROFILE_COLS}`);
    if (!p || !await hasAccess(p.id)) {
      await update("profiles", `id=${eq(j.key)}`, { agents_ran_at: (/* @__PURE__ */ new Date()).toISOString() });
      await finishJob(id, true, { progress: false, result: { skipped: "no access" } });
      return { skipped: "no access" };
    }
    return await runAccountJob(id, p, deadline);
  } catch (e) {
    const msg = String(e instanceof Error ? e.message : e);
    console.error("job failed", id, j.kind, msg.slice(0, 200));
    await finishJob(id, false, { progress: false, error: msg });
    return { error: "failed" };
  }
}
async function runOne(p, deadline) {
  const [run] = await insert("agent_runs", { user_id: p.id });
  try {
    const summary = await runUser(p, deadline);
    await update("agent_runs", `id=eq.${run.id}`, { finished_at: (/* @__PURE__ */ new Date()).toISOString(), summary });
    const n = (k2) => Number(summary[k2] ?? 0) || 0;
    return { summary, out: { scout: n("scout"), priced: n("priced"), reused: n("reused"), fits: n("fits"), added: n("added"), repriced: n("repriced"), tasks: n("tasks"), drafts: n("drafts"), brief: n("brief") } };
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    console.error("agents run failed", p.id, msg);
    await update("agent_runs", `id=eq.${run.id}`, { finished_at: (/* @__PURE__ */ new Date()).toISOString(), error: msg.slice(0, 500) }).catch(() => null);
    return { out: { error: "failed" }, error: msg };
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
      const jobs = await rpc("claim_agent_jobs", { p_n: JOBS_PER_TICK, p_lease_seconds: LEASE_SECONDS }) ?? [];
      const results = await Promise.allSettled(
        jobs.map(async (j) => {
          const r = await fetch(`${env("SUPABASE_URL")}/functions/v1/agents`, {
            method: "POST",
            headers: { Authorization: `Bearer ${env("SUPABASE_SERVICE_ROLE_KEY")}`, "Content-Type": "application/json" },
            body: JSON.stringify({ action: "job", id: j.id }),
            signal: AbortSignal.timeout(14e4)
          });
          return r.status;
        })
      );
      return json({ ran: jobs.length, ok: results.filter((r) => r.status === "fulfilled" && r.value === 200).length });
    }
    if (b.action === "job" || b.action === "user") {
      if ((req.headers.get("Authorization") ?? "") !== `Bearer ${env("SUPABASE_SERVICE_ROLE_KEY")}`) return json({ error: "Not allowed." }, 403);
      if (b.action === "job") return json(await workJob(Number(b.id), deadline));
      const [p] = await select(`profiles?id=${eq(String(b.id ?? ""))}&select=${PROFILE_COLS}`);
      if (!p) return json({ error: "No such account." }, 404);
      if (!await hasAccess(p.id)) return json({ skipped: "no access" });
      const job = await rpc("start_account_job", { p_user: p.id, p_lease_seconds: LEASE_SECONDS });
      return json(job ? await runAccountJob(job, p, deadline) : { busy: true });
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
      const job = await rpc("start_account_job", { p_user: p.id, p_lease_seconds: LEASE_SECONDS });
      if (!job) return json({ busy: true, error: "Your agents are working right now. Their results show up in the log as they land." });
      return json(await runAccountJob(job, p, deadline));
    }
    return json({ error: "Unknown action." }, 400);
  } catch (e) {
    console.error("agents failed", e instanceof Error ? e.message : String(e));
    return json({ error: "Your agents hit a snag. They'll try again shortly." }, 500);
  }
}

// supabase/functions/agents/entry.ts
globalThis.Deno.serve(handle);
