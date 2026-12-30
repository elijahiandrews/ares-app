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
    const k = houseKey(s);
    const l = byHouse.get(k);
    if (l) l.push(s);
    else byHouse.set(k, [s]);
  }
  const pairs = [];
  for (const list2 of byHouse.values()) {
    if (list2.length < 2) continue;
    list2.sort((x, y) => x.saleDate.localeCompare(y.saleDate));
    for (let i = 1; i < list2.length; i++) {
      const a = list2[i - 1], b = list2[i];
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
  for (const list2 of byHouse.values()) {
    if (list2.length < 2) continue;
    for (const s of list2) {
      if (!s.armsLength) continue;
      const t = Date.parse(s.saleDate);
      const gainNeeded = Math.max(minGain, minGainPerSqft * (s.sqft ?? 0));
      if (list2.some((b) => {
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
  const near = (s, r) => hasXY && s.miles != null ? s.miles <= r : s.zip === subject.zip;
  const tierPool = withMiles.filter((s) => near(s, o.tierMiles));
  const classified = classifySales(tierPool.length >= 10 ? tierPool : withMiles.filter((s) => s.zip === subject.zip));
  const flips = o.comps === "flips-first" ? provenFlips(sales.filter((s) => !o.before || s.saleDate < o.before), o.flipRatio, o.flipMinGain, o.flipMinGainPerSqft) : /* @__PURE__ */ new Set();
  const flipKeys = new Set([...flips].map((s) => `${houseKey2(s)}|${s.saleDate}|${s.price}`));
  const isFlip = (s) => flipKeys.has(`${houseKey2(s)}|${s.saleDate}|${s.price}`);
  const nearFlips = withMiles.filter((s) => isFlip(s) && near(s, o.maxMiles)).map((s) => ({ ...s, condition: "renovated" }));
  const permitted = (s) => o.permits && (rehabTier(s) === "medium" || rehabTier(s) === "full");
  const tierRenovated = classified.filter((s) => (s.condition === "renovated" || permitted(s)) && near(s, o.maxMiles) && !isFlip(s));
  const renovatedAll = nearFlips.length >= 3 ? [...nearFlips, ...tierRenovated.map((s) => ({ ...s, flipPenalty: true }))] : [...nearFlips, ...tierRenovated];
  const asIs = classified.filter((s) => s.condition === "as-is" && near(s, o.maxMiles));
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
    const k = keyOf2(target);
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
  const list2 = parcelIds.map((id) => `'${id.replace(/'/g, "")}'`).join(",");
  const p = new URLSearchParams({
    where: `parcel_id IN (${list2})`,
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
  let y = s.getUTCFullYear(), q = Math.floor(s.getUTCMonth() / 3);
  const iso = (yy, m) => `${yy + Math.floor(m / 12)}-${String(m % 12 + 1).padStart(2, "0")}-01`;
  const end = today.toISOString().slice(0, 10);
  while (iso(y, q * 3) <= end) {
    out.push({ from: out.length ? iso(y, q * 3) : sinceIso, to: iso(y, q * 3 + 3) });
    if (++q === 4) {
      q = 0;
      y++;
    }
  }
  return out;
}
async function fetchDetroitSales(zip, today = /* @__PURE__ */ new Date(), fetchImpl = fetch, near, months = SALES_MONTHS) {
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
  const quarters = salesQuarters(sinceIso, today);
  const [zipRows, nearRows] = await Promise.all([
    Promise.all(quarters.map((q) => pages((o) => salesPageUrl(zip, q.from, q.to, o)))).then((r) => r.flat()),
    // sales within a mile across ZIP lines, also a quarter at a time; a slow or failed quarter only drops those
    near ? Promise.all(quarters.map((q) => pages((o) => nearbySalesPageUrl(near.lat, near.lng, q.from, q.to, o)).catch(() => []))).then((r) => r.flat()) : Promise.resolve([])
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
  const at = (k) => rows.find((r) => r.kind === k)?.finished_at ?? null;
  known = { at: Date.now(), ready: { parcels: at("parcels"), sales: at("sales") } };
  return known.ready;
}
async function ours(needs, read, city) {
  try {
    const r = await ready();
    if (needs.every((k) => r[k])) return await read(r);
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
var detroitSales = (zip, today, county, near) => ours(["parcels", "sales"], async (r) => {
  const since = new Date(today);
  since.setUTCMonth(since.getUTCMonth() - SALES_MONTHS);
  const rows = await rpc("detroit_sales_for", { p_zip: zip.replace(/\D/g, "").slice(0, 5), p_since: since.toISOString().slice(0, 10), p_lat: near?.lat ?? null, p_lng: near?.lng ?? null });
  return { sales: timed(() => copiedSales(rows ?? [])), asOf: Date.now() - Date.parse(r.sales) > 3 * DAY2 ? r.sales : null };
}, async () => ({ sales: await fetchDetroitSales(zip, today, county, near), asOf: county.staleSince() }));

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
  if (!/^\d+\s+\S/.test(countyLine(readAddress(address)))) return json({ error: "Type the house number and street, like 123 Main St." }, 400);
  if (zip && zip.length !== 5) return json({ error: "A ZIP code is five digits." }, 400);
  let row = null;
  if (!zip || LOADED.test(zip)) {
    try {
      const p = await detroitParcel(address, countyFetch(9e3));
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
    row = { address: countyLine(readAddress(address)), zip, parcel_id: null, sqft: null, year_built: null, lat: null, lng: null, note };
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
  let asOf = null;
  const perZip = /* @__PURE__ */ new Map();
  await Promise.all(
    zips.map(async (zip) => {
      let sales = null;
      let down = false;
      if (LOADED.test(zip)) {
        try {
          const got = await detroitSales(zip, /* @__PURE__ */ new Date(), county);
          sales = got.sales;
          if (got.asOf) asOf = got.asOf;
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
    const value = !LOADED.test(r.zip) ? { note: "Values come when this county is loaded. AcqDesk is adding counties state by state." } : z.down || !z.sales ? { note: "Detroit's county records aren't answering right now. The value will show on your next visit." } : !r.parcel_id ? { note: "This house wasn't found in the county records, so it can't be valued yet." } : rentalValue({ address: r.address, zip: r.zip, sqft: r.sqft ?? 0, yearBuilt: r.year_built ?? void 0, lat: r.lat, lng: r.lng }, z.sales);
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
  return json({ rentals, limit, countyAsOf: asOf ?? county.staleSince(), checkedAt: (/* @__PURE__ */ new Date()).toISOString() });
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
