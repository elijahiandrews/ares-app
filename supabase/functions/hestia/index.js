// packages/engine/src/buyers.ts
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

// packages/engine/src/marketLoop.ts
var DAY = 864e5;
var isoDay = (d) => d.toISOString().slice(0, 10);
var round = (n, to = 1e3) => Math.round(n / to) * to;
var money = (n) => `$${Math.round(n).toLocaleString("en-US")}`;
var monthYear = (iso) => iso ? (/* @__PURE__ */ new Date(`${iso.slice(0, 10)}T12:00:00Z`)).toLocaleDateString("en-US", { month: "short", year: "numeric", timeZone: "UTC" }) : "";
var quantile = (values, q) => {
  const s = [...values].sort((a, b) => a - b);
  if (!s.length) return 0;
  const i = (s.length - 1) * q;
  const lo = Math.floor(i), hi = Math.ceil(i);
  return s[lo] + (s[hi] - s[lo]) * (i - lo);
};
var norm = (a) => a.toUpperCase().replace(/\s+/g, " ").trim();
var houseKey = (s) => s.parcelId ?? `${s.address.toUpperCase().replace(/\s+/g, " ").trim()}|${s.zip}`;
function flipPairs(sales, ratio = 1.6, minGain = 3e4, minGainPerSqft = 20) {
  const byHouse = /* @__PURE__ */ new Map();
  for (const s of sales) {
    if (!(s.price > 0)) continue;
    const k = houseKey(s);
    const l = byHouse.get(k);
    if (l) l.push(s);
    else byHouse.set(k, [s]);
  }
  const out = [];
  for (const list of byHouse.values()) {
    if (list.length < 2) continue;
    for (const resale of list) {
      if (!resale.armsLength) continue;
      const t = Date.parse(resale.saleDate);
      const need = Math.max(minGain, minGainPerSqft * (resale.sqft ?? 0));
      const buys = list.filter((b) => {
        const days = (t - Date.parse(b.saleDate)) / DAY;
        return b !== resale && b.price * ratio <= resale.price && resale.price - b.price >= need && days >= 60 && days <= 730;
      }).sort((a, b) => b.saleDate.localeCompare(a.saleDate));
      if (buys[0]) out.push({ buy: buys[0], resale });
    }
  }
  return out;
}
var months = (days) => {
  const m = Math.max(1, Math.round(days / 30.4));
  return `${m} month${m === 1 ? "" : "s"}`;
};
function dealTwins(subject, sales, today = /* @__PURE__ */ new Date(), n = 3, maxMiles = 1, monthsBack = 24) {
  const since = today.getTime() - monthsBack * 30.4 * DAY;
  const scored = flipPairs(sales).filter(({ resale }) => {
    const t = Date.parse(resale.saleDate);
    return t >= since && t <= today.getTime() && !(norm(resale.address) === norm(subject.address) && resale.zip === subject.zip);
  }).map((p) => {
    const miles = milesFrom(subject, p.resale);
    const near = miles === null ? p.resale.zip === subject.zip : miles <= maxMiles;
    const ageYears = (today.getTime() - Date.parse(p.resale.saleDate)) / (365 * DAY);
    const sizeGap = p.resale.sqft && subject.sqft ? Math.abs(Math.log(p.resale.sqft / subject.sqft)) : 0.5;
    const distance = (miles ?? 0.75) + ageYears + sizeGap / Math.log(2);
    return { p, miles, near, distance };
  }).filter((x) => x.near).sort((a, b) => a.distance - b.distance || b.p.resale.saleDate.localeCompare(a.p.resale.saleDate));
  return scored.slice(0, n).map(({ p, miles }) => {
    const daysHeld = Math.round((Date.parse(p.resale.saleDate) - Date.parse(p.buy.saleDate)) / DAY);
    const twin = {
      address: p.resale.address,
      zip: p.resale.zip,
      boughtDate: p.buy.saleDate,
      boughtPrice: p.buy.price,
      resoldDate: p.resale.saleDate,
      resoldPrice: p.resale.price,
      daysHeld,
      spread: p.resale.price - p.buy.price,
      sqft: p.resale.sqft,
      miles: miles === null ? null : Math.round(miles * 10) / 10
    };
    return { ...twin, line: twinLine(twin) };
  });
}
function twinLine(t) {
  const where = t.miles === null ? `in ${t.zip}` : `${t.miles.toFixed(1)} miles away`;
  return `Bought ${money(t.boughtPrice)} in ${monthYear(t.boughtDate)}, resold ${money(t.resoldPrice)} in ${monthYear(t.resoldDate)} (${months(t.daysHeld)} later), ${where}.`;
}
var TWINS_NOTE = "From county deed records. The gap between the two prices isn't profit: repairs, holding and closing costs aren't recorded.";
var BID_MIN_BUYERS = 3;
var BID_MIN_BUYS = 5;
var BID_NOTE = "What active buyers have been paying, from county deeds. Evidence of demand, not an offer or a promise to buy.";
function standingBid(house, buyers, today = /* @__PURE__ */ new Date(), source = "county deed records") {
  const zip = house.zip;
  const since = today.getTime() - 366 * DAY;
  const fits = buyers.filter((b) => (b.active || b.confirmed) && b.zips.includes(zip));
  const buys = fits.flatMap(
    (b) => (b.purchases ?? []).filter((p) => {
      const t = Date.parse(p.saleDate);
      return p.zip === zip && p.price > 0 && (p.parcels ?? 1) === 1 && p.condition === "as-is" && t >= since && t <= today.getTime();
    })
  );
  const confirmed = fits.filter((b) => b.confirmed).length;
  const base2 = { zip, buyers: fits.length, confirmed, basis: buys.length, newest: buys.map((p) => p.saleDate).sort().at(-1) ?? null, source };
  const none = (why) => ({ ...base2, status: "unknown", low: null, high: null, sized: false, why, line: why });
  if (fits.length === 0) return none(`No active cash buyers have ${zip} in their buy box yet.`);
  if (fits.length < BID_MIN_BUYERS) return none(`Only ${fits.length} active buyer${fits.length === 1 ? " buys" : "s buy"} in ${zip}: too few to state a bid.`);
  if (buys.length < BID_MIN_BUYS) return none(`${fits.length} active buyers buy in ${zip}, but only ${buys.length} recent as-is purchase${buys.length === 1 ? "" : "s"} to price from.`);
  const sizedBuys = buys.filter((p) => (p.sqft ?? 0) > 0);
  const sized = !!house.sqft && house.sqft > 0 && sizedBuys.length >= BID_MIN_BUYS;
  const values = sized ? sizedBuys.map((p) => p.price / p.sqft * house.sqft) : buys.map((p) => p.price);
  const low = round(quantile(values, 0.25));
  const high = Math.max(low, round(quantile(values, 0.75)));
  const range = low === high ? money(low) : `${money(low)} to ${money(high)}`;
  const who = `${fits.length} active cash buyers buy in ${zip}${confirmed ? ` (${confirmed} confirmed their buy box)` : ""}`;
  const basis = sized ? sizedBuys.length : buys.length;
  return {
    ...base2,
    basis,
    status: "bid",
    low,
    high,
    sized,
    line: `${who}. They paid ${range} for as-is houses${sized ? " this size" : ""} there (${basis} purchases, newest ${monthYear(base2.newest ?? "")}).`
  };
}
var BID_PUBLIC_MIN = 8;
function zipBidPublic(zip, buyers, today = /* @__PURE__ */ new Date()) {
  const b = standingBid({ zip }, buyers, today);
  const show = b.status === "bid" && b.basis >= BID_PUBLIC_MIN;
  const line = show ? `${b.buyers} active cash buyers bought as-is houses in ${zip} for ${money(b.low)} to ${money(b.high)} over the last 12 months (${b.basis} purchases).` : b.buyers > 0 ? `${b.buyers} active cash buyer${b.buyers === 1 ? " buys" : "s buy"} in ${zip}. Not enough recent purchases to show a price range.` : `No active cash buyers found in ${zip} in county records yet.`;
  return { zip, buyers: b.buyers, low: show ? b.low : null, high: show ? b.high : null, basis: b.basis, newest: show ? b.newest : null, line };
}
function cleanBox(input) {
  const raw = Array.isArray(input.zips) ? input.zips : String(input.zips ?? "").split(/[\s,;]+/);
  const zips = [...new Set(raw.map((z) => String(z).trim()).filter((z) => /^\d{5}$/.test(z)))];
  if (!zips.length) return { problem: "Add at least one 5-digit ZIP you buy in." };
  if (zips.length > 60) return { problem: "That's more than 60 ZIPs. Keep it to the ones you really buy in." };
  const num = (v) => v === null || v === void 0 || v === "" ? null : Math.round(Number(String(v).replace(/[$,\s]/g, "")));
  const priceMin = num(input.priceMin), priceMax = num(input.priceMax);
  if (priceMin !== null && !(priceMin >= 0) || priceMax !== null && !(priceMax > 0)) return { problem: "Prices need to be dollar amounts." };
  if (priceMin !== null && priceMax !== null && priceMin > priceMax) return { problem: "The lowest price is above the highest." };
  const funds = input.funds === "hard_money" || input.funds === "either" ? input.funds : "cash";
  return { zips, priceMin, priceMax, asIs: input.asIs !== false, funds };
}
var SELLER_CONSENT_VERSION = "2026-12-18";
var SELLER_CONSENT = "I own this house or have authority to sell it. I'm asking to be contacted about it by up to 3 local investors who use Acq.Desk, by the phone or email I gave, including by call or text. This is not a listing, an appraisal or an offer, and I'm not agreeing to sell. I can stop at any time by replying STOP or asking them to stop.";
var EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
function cleanSellerRequest(input) {
  const name = String(input.name ?? "").trim().slice(0, 80);
  const address = String(input.address ?? "").trim().slice(0, 120);
  const zip = String(input.zip ?? "").trim();
  const email = String(input.email ?? "").trim().toLowerCase().slice(0, 160);
  const digits = String(input.phone ?? "").replace(/\D/g, "").replace(/^1(?=\d{10}$)/, "");
  if (name.length < 2) return { problem: "Tell us your name." };
  if (!/^\d+\s+\S/.test(address)) return { problem: "Type the house number and street, like 123 Main St." };
  if (!/^\d{5}$/.test(zip)) return { problem: "Type the 5-digit ZIP." };
  if (email && !EMAIL.test(email)) return { problem: "That email doesn't look right." };
  if (digits && digits.length !== 10) return { problem: "Type a 10-digit phone number." };
  if (!email && !digits) return { problem: "Add an email or a phone number so an investor can reach you." };
  if (input.consent !== true) return { problem: "Tick the box to say you want local investors to contact you." };
  if (String(input.consentVersion ?? "") !== SELLER_CONSENT_VERSION) return { problem: "This page is out of date. Reload it and try again." };
  const note = String(input.note ?? "").trim().slice(0, 500) || null;
  return { name, address, zip, email: email || null, phone: digits ? `+1${digits}` : null, note, consentText: SELLER_CONSENT, consentVersion: SELLER_CONSENT_VERSION };
}
var SELLER_ROUTE_MAX = 3;
function routeSellerRequest(zip, desks, max = SELLER_ROUTE_MAX) {
  return desks.filter((d) => d.hasAccess && d.zips.includes(zip)).sort((a, b) => (a.lastRoutedAt ?? "").localeCompare(b.lastRoutedAt ?? "") || a.id.localeCompare(b.id)).slice(0, Math.max(0, max)).map((d) => d.id);
}
var LEVEL = { light: "Light", medium: "Medium", heavy: "Full gut" };
function fingerprint(text) {
  const run = (seed) => {
    let h = seed >>> 0;
    for (let i = 0; i < text.length; i++) {
      h ^= text.charCodeAt(i);
      h = Math.imul(h, 16777619) >>> 0;
    }
    return h.toString(16).padStart(8, "0");
  };
  return `${run(2166136261)}${run(1315423911)}`;
}
var DEAL_FILE_NOTE = "Made by Hestia from public county records and what the user recorded. Not an appraisal, a title report, a contract or legal advice. Every number names its source; check them before you rely on them.";
function buildDealFile(input) {
  const madeOn = input.madeOn ?? isoDay(/* @__PURE__ */ new Date());
  const sections = [];
  const add = (s) => sections.push(s);
  const facts = [input.sqft ? `${input.sqft.toLocaleString("en-US")} sq ft` : null, input.yearBuilt ? `built ${input.yearBuilt}` : null].filter(Boolean).join(", ");
  add({ key: "house", title: "The house", ready: !!input.sqft, missing: input.sqft ? void 0 : "The county has no size on file for this house.", lines: [{ text: `${input.address}, ${input.zip}${facts ? ` (${facts})` : ""}`, source: input.value?.source ?? "county records" }] });
  const v = input.value;
  add({
    key: "value",
    title: "Fixed-up value",
    ready: !!v && v.confidence === "county-verified",
    missing: !v ? "No value yet: analyze the house first." : v.confidence === "thin" ? "The nearby sales are too few or disagree. Walk it or get photos, then re-check." : void 0,
    lines: v ? [
      { text: `${money(v.low)} to ${money(v.high)} fixed up, from ${v.comps.length} renovated county sale${v.comps.length === 1 ? "" : "s"} nearby.`, source: v.source },
      ...v.comps.slice(0, 6).map((c) => ({
        text: `${c.address}: sold ${money(c.price)}${c.sqft ? `, ${c.sqft.toLocaleString("en-US")} sq ft` : ""}${c.miles != null ? `, ${c.miles.toFixed(1)} mi` : ""}`,
        source: v.source,
        date: c.saleDate
      }))
    ] : []
  });
  const twins = input.twins ?? [];
  add({
    key: "twins",
    title: "Finished flips nearby",
    ready: twins.length > 0,
    missing: twins.length ? void 0 : "No finished flips within a mile in the last 24 months.",
    lines: twins.length ? [...twins.map((t2) => ({ text: `${t2.address}: ${t2.line}`, source: "county deed records", date: t2.resoldDate })), { text: TWINS_NOTE }] : []
  });
  const bid = input.bid;
  add({
    key: "bid",
    title: "Who buys here",
    ready: !!bid && bid.status === "bid",
    missing: !bid ? "Buyers haven't been profiled in this market yet." : bid.status === "unknown" ? bid.why : void 0,
    lines: bid ? [{ text: bid.line, source: bid.source, date: bid.newest ?? void 0 }, { text: BID_NOTE }] : []
  });
  const r = input.repairs;
  add({
    key: "repairs",
    title: "Repairs",
    ready: !!r && r.seen,
    missing: !r ? "No repair estimate yet." : r.seen ? void 0 : "Priced as a full gut until someone has walked the house or has photos.",
    lines: r ? [{ text: `${money(r.amount)} (${LEVEL[r.level]}${r.math ? `: ${r.math}` : ""}). ${r.seen ? "The user has walked it or has photos." : "Not seen yet."}`, source: "the user's repair prices" }] : []
  });
  const price = input.contractPrice ?? null;
  const exitLine = input.mode === "wholesaler" ? input.exit === "double_close" ? " The wholesaler will double close." : input.exit === "assignment" ? " The contract will be assigned." : "" : "";
  add({
    key: "price",
    title: "Contract",
    ready: !!price && (input.mode === "investor" || !!input.exit),
    missing: !price ? "Not under contract yet: there's no accepted price." : input.mode === "wholesaler" && !input.exit ? "Say whether this is an assignment or a double close." : void 0,
    lines: price ? [{ text: `Seller accepted ${money(price)}.${exitLine}`, source: "recorded by the user" }] : []
  });
  const t = input.taxes;
  const taxText = !t ? "" : t.status === "current" ? "Property taxes are current." : t.status === "behind" ? `Property taxes are behind${t.owed ? `: ${money(t.owed)} owed` : ""}.` : t.status === "forfeited" ? `The house is tax-forfeited${t.owed ? `: ${money(t.owed)} owed` : ""}.` : "The tax status couldn't be told from the county's site.";
  add({
    key: "taxes",
    title: "Taxes and liens",
    ready: !!t && t.status !== "unknown",
    missing: !t ? "Look the house up at the county treasurer and record what it shows." : t.status === "unknown" ? "The tax status is still unknown: ask the title company." : void 0,
    lines: t ? [{ text: taxText, source: t.source ?? "county treasurer", date: t.checkedAt ?? void 0 }] : []
  });
  add({
    key: "closing",
    title: "Closing",
    ready: !!input.titleCompany,
    missing: input.titleCompany ? void 0 : "Pick the title company or attorney who will close it.",
    lines: [
      ...input.titleCompany ? [{ text: `Title: ${input.titleCompany}.`, source: "recorded by the user" }] : [],
      ...input.lender ? [{ text: `Lender: ${input.lender}.`, source: "recorded by the user" }] : []
    ]
  });
  const missing = sections.filter((s) => !s.ready).map((s) => `${s.title}: ${s.missing}`);
  const canonical = JSON.stringify({ mode: input.mode, madeOn, sections: sections.map((s) => [s.key, s.ready, s.lines.map((l) => [l.text, l.source ?? "", l.date ?? ""])]) });
  return { version: 1, madeOn, mode: input.mode, sections, ready: sections.length - missing.length, total: sections.length, missing, fingerprint: fingerprint(canonical), note: DEAL_FILE_NOTE };
}
function dealFileIntact(file) {
  const canonical = JSON.stringify({ mode: file.mode, madeOn: file.madeOn, sections: file.sections.map((s) => [s.key, s.ready, s.lines.map((l) => [l.text, l.source ?? "", l.date ?? ""])]) });
  return fingerprint(canonical) === file.fingerprint;
}
var DEAL_FILE_STAGES = ["under_contract", "marketing", "assigned", "at_title", "closed"];
var dealFileStageOk = (stage) => DEAL_FILE_STAGES.includes(String(stage ?? ""));
function cleanQuote(input) {
  const kind = input.kind === "title" ? "title" : input.kind === "lender" ? "lender" : null;
  if (!kind) return { problem: "Say whether you're a lender or a title company." };
  const company = String(input.company ?? "").trim().slice(0, 100);
  const name = String(input.name ?? "").trim().slice(0, 80);
  const email = String(input.email ?? "").trim().toLowerCase().slice(0, 160);
  if (company.length < 2) return { problem: "Add your company's name." };
  if (name.length < 2) return { problem: "Add your name." };
  if (!EMAIL.test(email)) return { problem: "Add a work email so they can answer you." };
  const num = (v) => v === null || v === void 0 || v === "" ? null : Number(String(v).replace(/[$,%\s]/g, ""));
  const amount = num(input.amount), rate = num(input.rate), points = num(input.points), months2 = num(input.months), fee = num(input.fee);
  for (const [label, n] of [["amount", amount], ["rate", rate], ["points", points], ["months", months2], ["fee", fee]]) {
    if (n !== null && !(Number.isFinite(n) && n >= 0)) return { problem: `The ${label} needs to be a number.` };
  }
  if (kind === "lender") {
    if (!(amount && amount >= 1e3)) return { problem: "Add the loan amount." };
    if (!(rate !== null && rate > 0 && rate <= 40)) return { problem: "Add the interest rate as a percent." };
    if (points !== null && points > 20) return { problem: "Points look too high. Check the number." };
    if (months2 !== null && (months2 < 1 || months2 > 480)) return { problem: "Add the term in months." };
  } else if (!(fee && fee > 0)) return { problem: "Add your closing fee." };
  return { kind, company, name, email, amount: amount ? Math.round(amount) : null, rate, points, months: months2 ? Math.round(months2) : null, fee: fee ? Math.round(fee) : null, note: String(input.note ?? "").trim().slice(0, 600) || null };
}
function quoteCost(q) {
  if (q.kind === "title") return q.fee;
  if (!q.amount || q.rate === null) return null;
  const m = Math.min(12, q.months ?? 12);
  return Math.round(q.amount * (q.rate / 100) * (m / 12) + q.amount * ((q.points ?? 0) / 100));
}
function sortQuotes(quotes) {
  return [...quotes].sort((a, b) => a.kind.localeCompare(b.kind) || (quoteCost(a) ?? Infinity) - (quoteCost(b) ?? Infinity));
}
var TRACK_RECORD_NOTE = "From recorded deeds only. It shows what closed, not what fell through, and a company can buy under more than one name.";
function trackRecord(b, today = /* @__PURE__ */ new Date(), source = "county deed records") {
  const list = b.purchases.filter((p) => p.price > 0 && !Number.isNaN(Date.parse(p.saleDate)));
  const buys = Math.max(b.buysTotal ?? 0, list.length);
  if (b.kind === "person" && buys < 3) return null;
  if (!buys) return null;
  const since = today.getTime() - 366 * DAY;
  const buys12m = Math.max(b.buys12m ?? 0, list.filter((p) => Date.parse(p.saleDate) >= since).length);
  const holds = list.filter((p) => p.resoldAt && (p.parcels ?? 1) === 1).map((p) => (Date.parse(p.resoldAt) - Date.parse(p.saleDate)) / DAY).filter((d) => d > 0 && d < 5 * 365);
  const dates = list.map((p) => p.saleDate).sort();
  const zipCount = /* @__PURE__ */ new Map();
  for (const p of list) if (p.zip) zipCount.set(p.zip, (zipCount.get(p.zip) ?? 0) + 1);
  const zips = [...zipCount].sort((a, c) => c[1] - a[1] || a[0].localeCompare(c[0])).slice(0, 5).map(([z]) => z);
  const medianHoldDays = holds.length >= 2 ? Math.round(quantile(holds, 0.5)) : null;
  const standing = buys12m >= 6 ? "closes_often" : buys12m >= 2 ? "closes" : "new";
  const lines = [
    `${buys} recorded purchase${buys === 1 ? "" : "s"}${dates[0] ? ` since ${monthYear(dates[0])}` : ""}; ${buys12m} in the last 12 months.`,
    holds.length ? `${holds.length} bought and sold again${medianHoldDays ? `, typically after ${months(medianHoldDays)}` : ""}.` : "No resales recorded yet.",
    ...zips.length ? [`Buys mostly in ${zips.slice(0, 3).join(", ")}.`] : [],
    ...dates.length ? [`Last purchase recorded ${monthYear(dates.at(-1))}.`] : []
  ];
  return { name: b.name, buys, buys12m, resales: holds.length, medianHoldDays, firstBuy: dates[0] ?? null, lastBuy: dates.at(-1) ?? null, zips, standing, lines, source, asOf: isoDay(today) };
}
var STANDING_LABEL = { new: "New here", closes: "Closes", closes_often: "Closes often" };
function deskRecord(closed, today = /* @__PURE__ */ new Date()) {
  const dated = closed.filter((d) => d.closedAt && !Number.isNaN(Date.parse(d.closedAt)));
  const since = today.getTime() - 366 * DAY;
  const closed12m = dated.filter((d) => Date.parse(d.closedAt) >= since).length;
  const n = dated.length;
  return {
    closed: n,
    closed12m,
    line: n ? `${n} deal${n === 1 ? "" : "s"} marked closed on Acq.Desk; ${closed12m} in the last 12 months.` : "No deals marked closed on Acq.Desk yet.",
    source: "recorded by the user on Acq.Desk"
  };
}
var HESTIA_PARTS = ["bids", "sellers", "files", "quotes", "records"];
function hestiaLive(value) {
  const on = /* @__PURE__ */ new Set();
  for (const w of String(value ?? "").split(/[\s,]+/)) if (HESTIA_PARTS.includes(w)) on.add(w);
  if (!on.has("files")) on.delete("quotes");
  return on;
}

// packages/engine/src/buyerEngine.ts
var BUYER_MARKETS = [
  { key: "detroit", label: "Detroit", state: "MI", zip: /^482\d{2}$/, source: "City of Detroit sales records, last 24 months", minPrice: 0 },
  { key: "cook", label: "Chicago (Cook County)", state: "IL", zip: /^60[0-8]\d{2}$/, source: "Cook County Assessor sales of $1M+, last 24 months", minPrice: 1e6 }
];

// packages/engine/src/sources/detroit.ts
var DETROIT = {
  sales: "https://services2.arcgis.com/qvkbeam7Wirps6zC/ArcGIS/rest/services/assessor_property_sales_view/FeatureServer/0/query",
  parcels: "https://services2.arcgis.com/qvkbeam7Wirps6zC/ArcGIS/rest/services/parcel_file_current/FeatureServer/0/query",
  /** BSEED building permits, 2019 on. */
  permits: "https://services2.arcgis.com/qvkbeam7Wirps6zC/ArcGIS/rest/services/bseed_building_permits/FeatureServer/0/query"
};
var ARMS_LENGTH = /^(03|19)-/;
var BUSINESS = /\b(LLC|L L C|INC|CORP|CO|COMPANY|LTD|LP|TRUST|HOLDINGS|PROPERTIES|GROUP|INVESTMENTS?|CAPITAL|REALTY|VENTURES)\b/i;
var isBusiness2 = (name) => BUSINESS.test(name);
function classify(buyer, seller) {
  if (isBusiness2(buyer)) return "as-is";
  if (isBusiness2(seller)) return "renovated";
  return "unknown";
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
function nearbySalesPageUrl(lat, lng, fromIso, toIso, offset = 0, miles = 1) {
  const u = new URL(nearbySalesQueryUrl(lat, lng, fromIso, miles));
  u.searchParams.set("where", `sale_date>=DATE '${fromIso}' AND sale_date<DATE '${toIso}'`);
  u.searchParams.set("orderByFields", "sale_date,parcel_id");
  u.searchParams.set("resultOffset", String(offset));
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
async function fetchDetroitSales(zip, today = /* @__PURE__ */ new Date(), fetchImpl = fetch, near, months2 = SALES_MONTHS) {
  const since = new Date(today);
  since.setUTCMonth(since.getUTCMonth() - months2);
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

// supabase/functions/_shared/countyCache.ts
var env = (k) => (typeof Deno !== "undefined" ? Deno.env.get(k) : void 0) ?? "";
var HOUR = 36e5;
function freshFor(url) {
  if (/sale_date|sales/i.test(url)) return 6 * HOUR;
  return 30 * 24 * HOUR;
}
var keyOf = (url) => url.replace(/\d{4}-\d{2}-\d{2}/g, "D").slice(0, 2e3);
function countyFetch(timeoutMs = 9e3) {
  const url = env("SUPABASE_URL"), key = env("SUPABASE_SERVICE_ROLE_KEY");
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

// supabase/functions/_shared/turnstile.ts
var VERIFY_URL = "https://challenges.cloudflare.com/turnstile/v0/siteverify";
var MAX_TOKEN = 2048;
var PROD_HOSTS = ["acqdesk.app", "www.acqdesk.app"];
function allowedHosts(env3) {
  const extra = (env3("TURNSTILE_EXTRA_HOSTNAMES") ?? "").split(",").map((h) => h.trim().toLowerCase()).filter((h) => h && h !== "localhost" && h !== "127.0.0.1" && h !== "[::1]");
  return /* @__PURE__ */ new Set([...PROD_HOSTS, ...extra]);
}
function judge(answer, action, hosts) {
  if (!answer || typeof answer !== "object") return false;
  const a = answer;
  if (a.success !== true) return false;
  if (a.action !== action) return false;
  if (typeof a.hostname !== "string" || !hosts.has(a.hostname.toLowerCase())) return false;
  return true;
}
async function verifyTurnstile(token, ip, action, env3, fetchImpl = fetch) {
  const secret = env3("TURNSTILE_SECRET_KEY");
  if (!secret) return "off";
  if (typeof token !== "string" || !token || token.length > MAX_TOKEN) return "fail";
  try {
    const body = new URLSearchParams({ secret, response: token });
    if (ip) body.set("remoteip", ip);
    const r = await fetchImpl(VERIFY_URL, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body,
      signal: AbortSignal.timeout(8e3)
    });
    if (!r.ok) return "fail";
    const answer = await r.json().catch(() => null);
    return judge(answer, action, allowedHosts(env3)) ? "ok" : "fail";
  } catch {
    return "fail";
  }
}

// supabase/functions/_shared/db.ts
var env2 = (k) => (typeof Deno !== "undefined" ? Deno.env.get(k) : void 0) ?? "";
var base = () => `${env2("SUPABASE_URL")}/rest/v1`;
var headers = (extra = {}) => {
  const key = env2("SUPABASE_SERVICE_ROLE_KEY");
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
var eq = (v) => `eq.${encodeURIComponent(v)}`;

// supabase/functions/hestia/handler.ts
var CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS"
};
var json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });
var UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
var ZIP = /^\d{5}$/;
var NOT_OPEN = "This part of Hestia isn't open yet.";
async function live() {
  try {
    return hestiaLive((await select("app_config?key=eq.hestia_live&select=value"))[0]?.value);
  } catch {
    return /* @__PURE__ */ new Set();
  }
}
async function signedIn(req) {
  const auth = req.headers.get("Authorization") ?? "";
  if (!/^Bearer\s+\S+/.test(auth)) return null;
  try {
    const r = await fetch(`${env2("SUPABASE_URL")}/auth/v1/user`, { headers: { Authorization: auth, apikey: env2("SUPABASE_ANON_KEY") }, signal: AbortSignal.timeout(5e3) });
    if (!r.ok) return null;
    return (await r.json()).id ?? null;
  } catch {
    return null;
  }
}
async function deskOf(userId) {
  let deskId = userId, viewer = false;
  try {
    deskId = await rpc("desk_owner_of", { p_user: userId }) || userId;
    if (deskId !== userId) viewer = await rpc("desk_role_of", { p_user: userId }) === "viewer";
  } catch (e) {
    console.error("hestia desk lookup failed", String(e));
  }
  return { deskId, viewer };
}
async function allowed(key, limit) {
  try {
    return !!await rpc("rate_allow", { p_key: key, p_limit: limit, p_seconds: 3600 });
  } catch (e) {
    console.error("hestia rate_allow failed", String(e));
    return true;
  }
}
async function buyersIn(zip) {
  const z = encodeURIComponent(`{${zip}}`);
  const [rows, boxes] = await Promise.all([
    select(`market_buyers?active=is.true&zips=cs.${z}&select=key,name,kind,active,zips,buys_total,buys_12m,purchases,scanned_at&limit=400`),
    select(`buyer_boxes?active=is.true&as_is=is.true&zips=cs.${z}&select=user_id,zips,price_min,price_max,as_is,active&limit=400`).catch(() => [])
  ]);
  const market = BUYER_MARKETS.find((m) => m.zip.test(zip));
  return {
    rows,
    source: market?.source ?? "county deed records",
    bid: [
      ...rows.map((r) => ({ key: r.key, active: true, zips: r.zips, purchases: r.purchases ?? [] })),
      ...boxes.map((b) => ({ key: `box:${b.user_id}`, active: false, confirmed: true, zips: b.zips, priceMin: b.price_min, priceMax: b.price_max }))
    ]
  };
}
async function zipBid(b, ip) {
  const zip = String(b.zip ?? "").trim();
  if (!ZIP.test(zip)) return json({ error: "Type a 5-digit ZIP." }, 400);
  if (!await allowed(`hestia:zip:${ip || "unknown"}`, 60)) return json({ error: "Too many lookups from this network. Please wait a bit." }, 429);
  const { bid } = await buyersIn(zip);
  return json({ ...zipBidPublic(zip, bid), note: BID_NOTE });
}
async function sell(b, ip) {
  const clean = cleanSellerRequest(b);
  if ("problem" in clean) return json({ error: clean.problem }, 400);
  if (!await allowed(`hestia:sell:${ip || "unknown"}`, 5)) return json({ error: "Too many requests from this network. Please wait a bit and try again." }, 429);
  if (await verifyTurnstile(b.turnstile, ip, "check", env2) === "fail") return json({ error: "Confirm you're a person, then try again." }, 400);
  const z = encodeURIComponent(`{${clean.zip}}`);
  const desks = await select(`profiles?markets=cs.${z}&onboarded_at=not.is.null&select=id,markets&limit=60`);
  const access = await Promise.all(desks.map((d) => rpc("has_agent_access", { uid: d.id }).catch(() => false)));
  const last = desks.length ? await select(`seller_request_routes?desk_id=in.(${desks.map((d) => d.id).join(",")})&select=desk_id,routed_at&order=routed_at.desc&limit=1000`) : [];
  const lastBy = /* @__PURE__ */ new Map();
  for (const r of last) if (!lastBy.has(r.desk_id)) lastBy.set(r.desk_id, r.routed_at);
  const to = routeSellerRequest(clean.zip, desks.map((d, i) => ({ id: d.id, zips: d.markets ?? [], hasAccess: !!access[i], lastRoutedAt: lastBy.get(d.id) ?? null })));
  const [row] = await insert("seller_requests", {
    name: clean.name,
    address: clean.address,
    zip: clean.zip,
    email: clean.email,
    phone: clean.phone,
    note: clean.note,
    consent_text: clean.consentText,
    consent_version: clean.consentVersion
  });
  if (to.length) await insert("seller_request_routes", to.map((desk_id) => ({ request_id: row.id, desk_id })), { returning: false });
  return json({ ok: true, investors: to.length, stop: row.stop_token });
}
async function stop(b) {
  const token = String(b.token ?? "");
  if (!UUID.test(token)) return json({ error: "That link isn't right." }, 400);
  return json({ ok: !!await rpc("stop_seller_request", { p_token: token }) });
}
async function fileByToken(token) {
  if (!UUID.test(token)) return null;
  const [row] = await select(`deal_files?token=${eq(token)}&select=id,deal_id,token,file,fingerprint,created_at,expires_at,revoked_at`);
  if (!row || row.revoked_at || Date.parse(row.expires_at) < Date.now()) return null;
  return row;
}
async function fileView(b, ip, parts) {
  if (!await allowed(`hestia:file:${ip || "unknown"}`, 120)) return json({ error: "Too many requests from this network. Please wait a bit." }, 429);
  const row = await fileByToken(String(b.token ?? ""));
  if (!row) return json({ error: "This deal file isn't available. The link may have expired or been taken back." }, 404);
  return json({ file: row.file, intact: dealFileIntact(row.file) && row.file.fingerprint === row.fingerprint, madeAt: row.created_at, expiresAt: row.expires_at, quotesOpen: parts.has("quotes") });
}
async function quote(b, ip) {
  const clean = cleanQuote(b);
  if ("problem" in clean) return json({ error: clean.problem }, 400);
  if (!await allowed(`hestia:quote:${ip || "unknown"}`, 10)) return json({ error: "Too many requests from this network. Please wait a bit and try again." }, 429);
  if (await verifyTurnstile(b.turnstile, ip, "check", env2) === "fail") return json({ error: "Confirm you're a person, then try again." }, 400);
  const row = await fileByToken(String(b.token ?? ""));
  if (!row) return json({ error: "This deal file isn't available. The link may have expired or been taken back." }, 404);
  const had = await select(`deal_file_quotes?file_id=${eq(row.id)}&select=id&limit=25`);
  if (had.length >= 25) return json({ error: "This deal file already has all the terms it can take." }, 409);
  await insert("deal_file_quotes", { file_id: row.id, ...clean }, { returning: false });
  return json({ ok: true });
}
async function houseBid(b) {
  const zip = String(b.zip ?? "").trim();
  if (!ZIP.test(zip)) return json({ error: "Type a 5-digit ZIP." }, 400);
  const sqft = Number(b.sqft) > 0 ? Math.round(Number(b.sqft)) : null;
  const { bid, source } = await buyersIn(zip);
  return json({ bid: standingBid({ zip, sqft }, bid, /* @__PURE__ */ new Date(), source), note: BID_NOTE });
}
async function records(b) {
  const zip = String(b.zip ?? "").trim();
  if (!ZIP.test(zip)) return json({ error: "Type a 5-digit ZIP." }, 400);
  const { rows, source } = await buyersIn(zip);
  const out = rows.map((r) => {
    const t = trackRecord({ name: r.name, kind: r.kind, purchases: r.purchases ?? [], buysTotal: r.buys_total, buys12m: r.buys_12m }, /* @__PURE__ */ new Date(), source);
    return t ? { ...t, standingLabel: STANDING_LABEL[t.standing] } : null;
  }).filter((t) => !!t).sort((a, c) => c.buys12m - a.buys12m || c.buys - a.buys).slice(0, 40);
  return json({ zip, records: out, note: TRACK_RECORD_NOTE });
}
async function fileMake(userId, b) {
  const { deskId, viewer } = await deskOf(userId);
  if (viewer) return json({ error: "You have view-only access to this desk. Ask the owner to make you Acquisitions." }, 403);
  const dealId = String(b.deal_id ?? "");
  if (!UUID.test(dealId)) return json({ error: "Pick a deal." }, 400);
  const [deal] = await select(`deals?id=${eq(dealId)}&user_id=${eq(deskId)}&select=*`);
  if (!deal) return json({ error: "That deal isn't on your desk." }, 404);
  if (!dealFileStageOk(deal.stage)) return json({ error: "A deal file can be made once the deal is under contract." }, 409);
  const zip = deal.zip ?? "";
  const [[profile], events, buyers] = await Promise.all([
    select(`profiles?id=${eq(deskId)}&select=*`),
    select(`deal_events?deal_id=${eq(dealId)}&body=like.Checked%20in%20person*&select=body&limit=1`).catch(() => []),
    ZIP.test(zip) ? buyersIn(zip) : Promise.resolve(null)
  ]);
  const mode = profile?.mode === "wholesaler" ? "wholesaler" : "investor";
  const source = BUYER_MARKETS.find((m) => m.zip.test(zip))?.source ?? "county sales records";
  let twins = [];
  if (/^482\d{2}$/.test(zip) && deal.sqft) {
    try {
      const sales = await fetchDetroitSales(zip, /* @__PURE__ */ new Date(), countyFetch(9e3), deal.lat != null && deal.lng != null ? { lat: deal.lat, lng: deal.lng } : null);
      twins = dealTwins({ address: deal.address, zip, sqft: deal.sqft, lat: deal.lat, lng: deal.lng }, sales);
    } catch (e) {
      console.error("hestia twins: county didn't answer", String(e));
    }
  }
  const comps = deal.answer?.valuation?.renovatedComps ?? [];
  const bid = buyers ? standingBid({ zip, sqft: deal.sqft }, buyers.bid, /* @__PURE__ */ new Date(), buyers.source) : null;
  const file = buildDealFile({
    mode,
    address: deal.address,
    zip,
    sqft: deal.sqft,
    yearBuilt: deal.year_built,
    value: deal.arv_low && deal.arv_high ? {
      low: deal.arv_low,
      high: deal.arv_high,
      confidence: deal.answer?.valuation?.confidence ?? (comps.length >= 3 ? "county-verified" : "thin"),
      comps: comps.map((c) => ({ address: c.address, saleDate: c.saleDate, price: c.price, sqft: c.sqft, miles: c.miles ?? null })),
      source
    } : null,
    twins,
    bid,
    repairs: deal.rehab != null ? { amount: deal.rehab, level: deal.rehab_level ?? "heavy", seen: (deal.photo_paths?.length ?? 0) > 0 || events.length > 0 } : null,
    contractPrice: deal.contract_price,
    exit: b.exit === "double_close" ? "double_close" : b.exit === "assignment" ? "assignment" : null,
    taxes: deal.tax_status ? { status: deal.tax_status, owed: deal.tax_owed ?? null, source: deal.tax_source ?? null, checkedAt: deal.tax_checked_at?.slice(0, 10) ?? null } : null,
    titleCompany: profile?.title_company ?? null,
    lender: profile?.lender ?? null
  });
  const [row] = await insert("deal_files", { user_id: deskId, deal_id: dealId, file, fingerprint: file.fingerprint, created_by: userId });
  return json({ id: row.id, token: row.token, file });
}
async function files(userId) {
  const { deskId } = await deskOf(userId);
  const rows = await select(`deal_files?user_id=${eq(deskId)}&revoked_at=is.null&select=id,deal_id,token,file,fingerprint,created_at,expires_at,revoked_at&order=created_at.desc&limit=50`);
  const quotes = rows.length ? await select(
    `deal_file_quotes?file_id=in.(${rows.map((r) => r.id).join(",")})&select=*&order=created_at.desc&limit=500`
  ) : [];
  return json({
    files: rows.map((r) => ({
      id: r.id,
      dealId: r.deal_id,
      token: r.token,
      madeAt: r.created_at,
      expiresAt: r.expires_at,
      address: r.file.sections.find((s) => s.key === "house")?.lines[0]?.text ?? "",
      ready: r.file.ready,
      total: r.file.total,
      missing: r.file.missing,
      quotes: sortQuotes(quotes.filter((q) => q.file_id === r.id))
    }))
  });
}
async function requests(userId) {
  const { deskId } = await deskOf(userId);
  const routes = await select(`seller_request_routes?desk_id=${eq(deskId)}&select=request_id,routed_at&order=routed_at.desc&limit=200`);
  if (!routes.length) return json({ requests: [] });
  const reqs = await select(
    `seller_requests?id=in.(${routes.map((r) => r.request_id).join(",")})&select=id,name,address,zip,email,phone,note,consent_at,stopped_at`
  );
  const by = new Map(reqs.map((r) => [r.id, r]));
  return json({
    consent: SELLER_CONSENT,
    requests: routes.flatMap((t) => {
      const r = by.get(t.request_id);
      if (!r) return [];
      return [r.stopped_at ? { id: r.id, routedAt: t.routed_at, zip: r.zip, stopped: true } : { id: r.id, routedAt: t.routed_at, zip: r.zip, address: r.address, name: r.name, email: r.email, phone: r.phone, note: r.note, consentAt: r.consent_at, stopped: false }];
    })
  });
}
async function box(userId) {
  const [row] = await select(`buyer_boxes?user_id=${eq(userId)}&select=company,zips,price_min,price_max,as_is,funds,market,market_key,claim,active,updated_at`);
  return json({ box: row ?? null });
}
async function boxSave(userId, b) {
  const clean = cleanBox(b);
  if ("problem" in clean) return json({ error: clean.problem }, 400);
  const company = String(b.company ?? "").trim().slice(0, 100) || null;
  await insert("buyer_boxes", { user_id: userId, company, zips: clean.zips, price_min: clean.priceMin, price_max: clean.priceMax, as_is: clean.asIs, funds: clean.funds, active: true, updated_at: (/* @__PURE__ */ new Date()).toISOString() }, { upsert: "user_id", returning: false });
  return box(userId);
}
async function me(userId) {
  const { deskId } = await deskOf(userId);
  const closed = await select(`deals?user_id=${eq(deskId)}&stage=eq.closed&select=closed_at&limit=1000`);
  return json({ record: deskRecord(closed.map((d) => ({ closedAt: d.closed_at }))) });
}
async function handle(req) {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "POST only." }, 405);
  let b;
  try {
    b = await req.json();
  } catch {
    return json({ error: "Send JSON." }, 400);
  }
  const ip = (req.headers.get("cf-connecting-ip") || req.headers.get("x-forwarded-for") || "").split(",")[0].trim();
  const action = String(b.action ?? "");
  try {
    const parts = await live();
    if (action === "state") return json({ live: [...parts], consent: SELLER_CONSENT, consentVersion: SELLER_CONSENT_VERSION });
    if (action === "stop") return await stop(b);
    const gate = (p) => parts.has(p) ? null : json({ error: NOT_OPEN, notOpen: true }, 403);
    if (action === "zip") return gate("bids") ?? await zipBid(b, ip);
    if (action === "sell") return gate("sellers") ?? await sell(b, ip);
    if (action === "file") return gate("files") ?? await fileView(b, ip, parts);
    if (action === "quote") return gate("quotes") ?? await quote(b, ip);
    const userId = await signedIn(req);
    if (!userId) return json({ error: "Sign in to Acq.Desk first." }, 401);
    if (action === "bid") return await houseBid(b);
    if (action === "records") return gate("records") ?? await records(b);
    if (action === "box") return await box(userId);
    if (action === "box_save") return await boxSave(userId, b);
    if (action === "box_pause") {
      await update("buyer_boxes", `user_id=${eq(userId)}`, { active: b.active === true, updated_at: (/* @__PURE__ */ new Date()).toISOString() });
      return await box(userId);
    }
    if (action === "requests") return await requests(userId);
    if (action === "file_make") return await fileMake(userId, b);
    if (action === "files") return await files(userId);
    if (action === "me") return await me(userId);
    return json({ error: "Unknown action." }, 400);
  } catch (e) {
    console.error("hestia failed", action, e instanceof Error ? e.message : String(e));
    return json({ error: "That didn't finish. Please try again in a minute." }, 500);
  }
}

// supabase/functions/hestia/entry.ts
globalThis.Deno.serve(handle);
