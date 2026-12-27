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
var monthYear = (iso2) => iso2 ? (/* @__PURE__ */ new Date(`${iso2.slice(0, 10)}T12:00:00Z`)).toLocaleDateString("en-US", { month: "short", year: "numeric", timeZone: "UTC" }) : "";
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
function standingBid(house2, buyers, today = /* @__PURE__ */ new Date(), source = "county deed records") {
  const zip = house2.zip;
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
  const sized = !!house2.sqft && house2.sqft > 0 && sizedBuys.length >= BID_MIN_BUYS;
  const values = sized ? sizedBuys.map((p) => p.price / p.sqft * house2.sqft) : buys.map((p) => p.price);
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
  const num4 = (v) => v === null || v === void 0 || v === "" ? null : Math.round(Number(String(v).replace(/[$,\s]/g, "")));
  const priceMin = num4(input.priceMin), priceMax = num4(input.priceMax);
  if (priceMin !== null && !(priceMin >= 0) || priceMax !== null && !(priceMax > 0)) return { problem: "Prices need to be dollar amounts." };
  if (priceMin !== null && priceMax !== null && priceMin > priceMax) return { problem: "The lowest price is above the highest." };
  const funds = input.funds === "hard_money" || input.funds === "either" ? input.funds : "cash";
  return { zips, priceMin, priceMax, asIs: input.asIs !== false, funds };
}
var SELLER_CONSENT_VERSION = "2026-12-18";
var SELLER_CONSENT = "I own this house or have authority to sell it. I'm asking to be contacted about it by up to 3 local investors who use Acq.Desk, by the phone or email I gave, including by call or text. This is not a listing, an appraisal or an offer, and I'm not agreeing to sell. I can stop at any time by replying STOP or asking them to stop.";
function isEmail(e) {
  if (e.length > 160 || e.includes(" ") || e.includes("	") || e.includes("\n") || e.includes("\r")) return false;
  const at = e.indexOf("@");
  if (at < 1 || at !== e.lastIndexOf("@")) return false;
  const domain = e.slice(at + 1);
  const dot = domain.lastIndexOf(".");
  return dot > 0 && dot < domain.length - 1;
}
function cleanSellerRequest(input) {
  const name = String(input.name ?? "").trim().slice(0, 80);
  const address = String(input.address ?? "").trim().slice(0, 120);
  const zip = String(input.zip ?? "").trim();
  const email = String(input.email ?? "").trim().toLowerCase().slice(0, 160);
  const digits = String(input.phone ?? "").replace(/\D/g, "").replace(/^1(?=\d{10}$)/, "");
  if (name.length < 2) return { problem: "Tell us your name." };
  if (!/^\d+\s+\S/.test(address)) return { problem: "Type the house number and street, like 123 Main St." };
  if (!/^\d{5}$/.test(zip)) return { problem: "Type the 5-digit ZIP." };
  if (email && !isEmail(email)) return { problem: "That email doesn't look right." };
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
  if (!isEmail(email)) return { problem: "Add a work email so they can answer you." };
  const num4 = (v) => v === null || v === void 0 || v === "" ? null : Number(String(v).replace(/[$,%\s]/g, ""));
  const amount = num4(input.amount), rate = num4(input.rate), points = num4(input.points), months2 = num4(input.months), fee = num4(input.fee);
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
function cleanEmail(v) {
  const e = String(v ?? "").trim().toLowerCase();
  return isEmail(e) ? e : null;
}
function confirmEmail(kind, link) {
  const what = kind === "buyer" ? "your buy box" : "your listing as a lender or title company";
  const then = kind === "buyer" ? "Once you confirm, you count as a cash buyer in the ZIPs you chose. You're counted, never listed, and nobody is given your name or email." : "Once you confirm, your listing waits for a person at Acq.Desk to check it. After that you can see the deals investors have opened to lenders in your states.";
  return {
    subject: kind === "buyer" ? "Confirm your buy box on Hestia" : "Confirm your Hestia listing",
    text: `Someone, hopefully you, asked to save ${what} on Hestia, the market behind Acq.Desk.

Confirm it here:
${link}

${then}

Keep this email: the link is also how you change or remove it later. If you didn't ask for this, ignore it and nothing is saved.

Acq.Desk \xB7 hello@acqdesk.app`
  };
}
var STATES = " AL AK AZ AR CA CO CT DE DC FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY ";
var isState = (x) => /^[A-Z]{2}$/.test(x) && STATES.includes(` ${x} `);
function cleanFunder(input) {
  const kind = input.kind === "title" ? "title" : input.kind === "lender" ? "lender" : null;
  if (!kind) return { problem: "Say whether you're a lender or a title company." };
  const company = String(input.company ?? "").trim().slice(0, 100);
  const name = String(input.name ?? "").trim().slice(0, 80);
  const email = cleanEmail(input.email);
  if (company.length < 2) return { problem: "Add your company's name." };
  if (name.length < 2) return { problem: "Add your name." };
  if (!email) return { problem: "Add a work email." };
  const raw = Array.isArray(input.states) ? input.states : String(input.states ?? "").split(/[\s,;]+/);
  const states = [...new Set(raw.map((x) => String(x).trim().toUpperCase()).filter(isState))];
  if (!states.length) return { problem: "Add at least one state you work in, like MI or OH." };
  const num4 = (v) => v === null || v === void 0 || v === "" ? null : Math.round(Number(String(v).replace(/[$,\s]/g, "")));
  const loanMin = kind === "lender" ? num4(input.loanMin) : null;
  const loanMax = kind === "lender" ? num4(input.loanMax) : null;
  if (loanMin !== null && !(loanMin >= 0) || loanMax !== null && !(loanMax > 0)) return { problem: "Loan sizes need to be dollar amounts." };
  if (loanMin !== null && loanMax !== null && loanMin > loanMax) return { problem: "The smallest loan is above the largest." };
  return { kind, company, name, email, states, loanMin, loanMax, note: String(input.note ?? "").trim().slice(0, 600) || null };
}
function funderSees(f, file) {
  if (!f.confirmed || !f.approved || f.paused || !file.open || !file.state || !f.states.includes(file.state)) return false;
  if (f.kind === "lender" && file.contractPrice) {
    if (f.loanMin != null && file.contractPrice < f.loanMin) return false;
    if (f.loanMax != null && file.contractPrice > f.loanMax) return false;
  }
  return true;
}
var OPEN_TO_LENDERS_NOTE = "Opening this file lets lenders and title companies that Acq.Desk has checked, in this house's state, see the whole file: the address, the accepted price and every number in it. They can send terms. Nothing is agreed until you choose one and sign with them. You can close it again at any time.";
function mergeConfirmed(deed, confirmed) {
  const out = deed.map((b) => ({ ...b }));
  for (const c of confirmed) {
    const same = c.claimVerified && c.claimKey ? out.find((b) => b.key === c.claimKey) : void 0;
    if (same) {
      same.confirmed = true;
      same.zips = [.../* @__PURE__ */ new Set([...same.zips, ...c.zips])];
    } else out.push({ key: c.key, active: c.active, zips: c.zips, confirmed: true, priceMin: c.priceMin, priceMax: c.priceMax });
  }
  return out;
}
var HESTIA_PARTS = ["bids", "sellers", "files", "quotes", "records", "buyers", "lenders"];
function hestiaLive(value) {
  const on = /* @__PURE__ */ new Set();
  for (const w of String(value ?? "").split(/[\s,]+/)) if (HESTIA_PARTS.includes(w)) on.add(w);
  if (!on.has("files")) {
    on.delete("quotes");
    on.delete("lenders");
  }
  return on;
}

// packages/engine/src/coverage.ts
var MARKETS = [
  { id: "detroit", name: "Detroit", state: "MI", zips: ["482"], tier: "A", status: "live", prices: "City of Detroit sales records", sizes: true },
  { id: "cook", name: "Chicago", state: "IL", zips: ["606"], tier: "A", status: "bench", prices: "Cook County Assessor sales", sizes: true, note: "Graded on the City of Chicago townships; suburban Cook not yet", value: { lowCushion: 0.15 } },
  { id: "philadelphia", name: "Philadelphia", state: "PA", zips: ["191"], tier: "A", status: "bench", prices: "Philadelphia Department of Records transfers", sizes: true, note: "No county validity code: non-market deeds dropped by rule", value: { lowCushion: 0.15 } },
  { id: "allegheny", name: "Pittsburgh and Allegheny County", state: "PA", zips: ["150", "151", "152"], tier: "A", status: "bench", prices: "Allegheny County sales (WPRDC)", sizes: true, note: "No owner names (county ordinance)", value: { lowCushion: 0.2 } },
  { id: "cuyahoga", name: "Cleveland and Cuyahoga County", state: "OH", zips: ["440", "441"], tier: "A", status: "bench", prices: "Cuyahoga County Fiscal Office sales", sizes: true, note: "No validity flag or buyer names" },
  { id: "va-york", name: "York County", state: "VA", zips: ["23690", "23692", "23693", "23696", "23185", "23188"], tier: "A", status: "bench", prices: "York County property records", sizes: true, note: "Williamsburg ZIPs 23185 and 23188 are shared with James City County, whose houses aren't on York's records", value: { lowCushion: 0.15 } },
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
    const live2 = market.status === "live";
    return {
      zip: z,
      state,
      market,
      tier: market.tier,
      valuesHouses: live2,
      why: live2 ? `${market.name}: values from ${market.prices}.` : `${market.name}: ${market.prices} are mapped and graded, and go live with the markets loader. Until then, VERIFY.`
    };
  }
  if (state && NON_DISCLOSURE.has(state)) {
    return { zip: z, state, market: null, tier: "B", valuesHouses: false, why: `${state} doesn't make sale prices public, so there are no free county sales to value from. VERIFY with your own comps.` };
  }
  const n = state ? STATE_NOTES[state] : void 0;
  if (n) return { zip: z, state, market: null, tier: n.tier, valuesHouses: false, why: `${n.note}. VERIFY.` };
  return { zip: z, state, market: null, tier: "C", valuesHouses: false, why: `${state ?? "This area"} isn't mapped yet (Atlas adds a state a night). VERIFY.` };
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
var num = (v) => {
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

// packages/engine/src/sources/atlasHomes.ts
var ATLAS_SOURCES = {
  phillyCarto: "https://phl.carto.com/api/v2/sql",
  cuyahogaSales: "https://services7.arcgis.com/GXM8JipKyc0m6HBi/arcgis/rest/services/CuyahogaSalesData/FeatureServer/0/query",
  franklinSales: "https://gis.franklincountyohio.gov/hosting/rest/services/RealEstate/Sales_Information/MapServer/0/query",
  wprdcSql: "https://data.wprdc.org/api/3/action/datastore_search_sql",
  alleghenySales: "5bbe6c55-bce6-4edb-9d04-68edeb6bf7b1",
  alleghenyAssessments: "9a1c60bd-f9f7-4aba-aeb7-af8c3aaa44e5"
};
var num2 = (v) => {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : null;
};
var iso = (v) => {
  if (v == null || v === "") return null;
  const t = typeof v === "number" ? v : Date.parse(String(v));
  return Number.isFinite(t) ? new Date(t).toISOString().slice(0, 10) : null;
};
var zip5 = (z) => String(z ?? "").replace(/\D/g, "").slice(0, 5);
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
  const doc = iso(documentDate), rec = iso(recordingDate);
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
    const price = num2(r.adjusted_total_consideration) ?? num2(r.total_consideration);
    const date = phillySaleDate(r.document_date, r.recording_date);
    if (!price || !date) continue;
    const fmv = num2(r.fair_market_value);
    const arms = Number(r.property_count ?? 1) <= 1 && price >= 1e4 && (!fmv || price >= 0.5 * fmv);
    out.push({
      address: String(r.street_address || r.opa_account_num),
      zip: zip5(r.zip_code) || zip5(r.opa_zip),
      saleDate: date,
      price,
      sqft: num2(r.total_livable_area),
      buyer: r.grantees ?? "",
      seller: r.grantors ?? "",
      armsLength: arms,
      condition: "unknown",
      lat: num2(r.lat),
      lng: r.lng != null ? Number(r.lng) || null : null,
      parcelId: String(r.opa_account_num),
      facts: {
        yearBuilt: num2(r.year_built),
        lotSqft: num2(r.total_area),
        beds: num2(r.number_of_bedrooms),
        baths: num2(r.number_of_bathrooms),
        stories: num2(r.number_stories),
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
  const city = String(a.PAR_CITY ?? "").trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const noState = full.replace(/,?\s*OH\s+\d{5}(-\d{4})?\s*$/i, "");
  return (city ? noState.replace(new RegExp(`\\s+${city}\\s*$`, "i"), "") : noState).trim();
}
var oneFamily = (a) => [510, 5100].includes(Number(a.TAX_LUC)) || /ONE.?FAMILY|SINGLE.?FAMILY|1.?FAMILY/i.test(String(a.TAX_LUC_DESCRIPTION ?? ""));
function cuyahogaToSales(features) {
  features = features.filter((f) => oneFamily(f.attributes));
  const bundle = /* @__PURE__ */ new Map();
  for (const f of features) {
    const k = `${iso(f.attributes.SALE_DATE)}|${f.attributes.SALE_AMOUNT}`;
    bundle.set(k, (bundle.get(k) ?? 0) + 1);
  }
  const out = [];
  for (const f of features) {
    const a = f.attributes;
    const date = iso(a.SALE_DATE), price = num2(a.SALE_AMOUNT);
    if (!date || !price) continue;
    const arms = price >= 1e4 && !NON_MARKET_DEED.test(String(a.DEED_TYPE ?? "")) && (bundle.get(`${date}|${a.SALE_AMOUNT}`) ?? 1) === 1;
    const age = num2(a.MIN_AGE);
    const at = featurePoint(f);
    out.push({
      // no ZIP field: the ZIP in the address when there is one, else the city (the area comps fall back to)
      address: cuyahogaStreet(a),
      zip: String(a.PCL_ADDR_FULL ?? "").match(/\b(4[34]\d{3})\b/)?.[1] ?? String(a.PAR_CITY ?? "").trim().toUpperCase(),
      saleDate: date,
      price,
      sqft: num2(a.TOTAL_RES_LIV_AREA),
      buyer: "",
      seller: "",
      armsLength: arms,
      condition: "unknown",
      lat: at.lat,
      lng: at.lng,
      parcelId: String(a.PARCEL_ID),
      facts: {
        yearBuilt: age ? Number(date.slice(0, 4)) - age : null,
        lotSqft: num2(a.PAR_LOT_SZE),
        beds: num2(a.RES_BEDROOMS),
        baths: num2(a.RES_BATHS),
        stories: num2(a.MAX_RES_HEIGHTS),
        style: a.RES_STYLES?.trim() || null
      }
    });
  }
  return out;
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
function nearbySalesQueryUrl(lat, lng, sinceIso2, miles = 1) {
  const p = new URLSearchParams({
    where: `sale_date>=DATE '${sinceIso2}'`,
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
function salesQuarters(sinceIso2, today) {
  const out = [];
  const s = /* @__PURE__ */ new Date(`${sinceIso2}T00:00:00Z`);
  let y = s.getUTCFullYear(), q = Math.floor(s.getUTCMonth() / 3);
  const iso2 = (yy, m) => `${yy + Math.floor(m / 12)}-${String(m % 12 + 1).padStart(2, "0")}-01`;
  const end = today.toISOString().slice(0, 10);
  while (iso2(y, q * 3) <= end) {
    out.push({ from: out.length ? iso2(y, q * 3) : sinceIso2, to: iso2(y, q * 3 + 3) });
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
  const sinceIso2 = isoDate(since.getTime());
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
  const quarters = salesQuarters(sinceIso2, today);
  const [zipRows, nearRows] = await Promise.all([
    Promise.all(quarters.map((q) => pages2((o) => salesPageUrl(zip, q.from, q.to, o)))).then((r) => r.flat()),
    // sales within a mile across ZIP lines, also a quarter at a time; a slow or failed quarter only drops those
    near ? Promise.all(quarters.map((q) => pages2((o) => nearbySalesPageUrl(near.lat, near.lng, q.from, q.to, o)).catch(() => []))).then((r) => r.flat()) : Promise.resolve([])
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
var num3 = (v) => {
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
      sqft: num3(r.total_livable_area),
      yearBuilt: num3(r.year_built),
      location: r.lat != null && r.lng != null ? { lat: Number(r.lat), lng: Number(r.lng) } : null,
      facts: { yearBuilt: num3(r.year_built), lotSqft: num3(r.total_area), beds: num3(r.number_of_bedrooms), baths: num3(r.number_of_bathrooms), stories: num3(r.number_stories) }
    };
    return null;
  }
};
async function cookPlaces(pins, f) {
  const chars = /* @__PURE__ */ new Map();
  const places = /* @__PURE__ */ new Map();
  const streets = /* @__PURE__ */ new Map();
  for (const b of chunks(pins, 200)) {
    const list = b.map((p) => `'${p}'`).join(",");
    const q = (base2, p) => `${base2}?${new URLSearchParams({ ...p, $limit: "5000" })}`;
    const [c, u, a] = await Promise.all([
      getJson2(q(COOK_HOMES.chars, { $select: "pin,year,card,char_yrblt,char_bldg_sf,char_land_sf,char_beds,char_fbath,char_hbath,char_cnst_qlty,char_type_resd", $where: `pin in (${list}) AND year >= 2023` }), f).catch(() => []),
      getJson2(q(COOK_HOMES.universe, { $select: "pin,lat,lon,zip_code", $where: `pin in (${list})` }), f).catch(() => []),
      getJson2(q(COOK_HOMES.addresses, { $select: "pin,year,prop_address_full", $where: `pin in (${list}) AND year >= 2023` }), f).catch(() => [])
    ]);
    for (const r of c) {
      const k = pin14(r.pin), prev = chars.get(k);
      if (!prev || Number(r.year) > Number(prev.year) || Number(r.year) === Number(prev.year) && Number(r.card) < Number(prev.card)) chars.set(k, r);
    }
    for (const r of u) places.set(pin14(r.pin), r);
    for (const r of a) if (r.prop_address_full) streets.set(pin14(r.pin), r.prop_address_full.trim());
  }
  return { chars, places, streets };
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
      sqft: c ? num3(c.char_bldg_sf) : null,
      yearBuilt: c ? num3(c.char_yrblt) : null,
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
function boxAround(lat, lng, miles) {
  const dLat = miles / 69;
  const dLng = miles / (69 * Math.cos(lat * Math.PI / 180));
  return { minLat: lat - dLat, maxLat: lat + dLat, minLng: lng - dLng, maxLng: lng + dLng };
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
  }
];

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
var seesBuyers = (deskId) => rpc("desk_sees_buyers", { p_desk: deskId });
var NO_BUYERS = "The cash buyer list comes with Pro and Ultra. Start a plan in Settings, Plan & billing.";
var eq = (v) => `eq.${encodeURIComponent(v)}`;

// supabase/functions/_shared/markets.ts
var COLS = "market,sale_key,parcel_id,address,street,zip,sale_date,price,sqft,lat,lng,arms_length,buyer_business,seller_business,facts";
var liveCache = null;
async function liveMarkets() {
  if (liveCache && Date.now() - liveCache.at < 6e4) return liveCache.ids;
  const v = (await select("app_config?key=eq.markets_live&select=value").catch(() => []))[0]?.value ?? "";
  liveCache = { at: Date.now(), ids: new Set(v.split(",").map((s) => s.trim()).filter((id) => id in LIVE_MARKETS || AUTO_MARKETS.some((m) => m.id === id))) };
  return liveCache.ids;
}
var sinceIso = (now = /* @__PURE__ */ new Date()) => {
  const d = new Date(now);
  d.setUTCMonth(d.getUTCMonth() - SALES_MONTHS);
  return d.toISOString().slice(0, 10);
};
async function pages(path, max = 3e4) {
  const out = [];
  for (let off = 0; off < max; off += 5e3) {
    const page = await select(`${path}&limit=5000&offset=${off}`);
    out.push(...page);
    if (page.length < 5e3) break;
  }
  return out;
}
async function marketSalesNear(market, at, zip) {
  const base2 = `market_sales?market=eq.${market}&sale_date=gte.${sinceIso()}&select=${COLS}&order=sale_date.desc`;
  if (!at) return fromMarketRows(await pages(`${base2}&zip=eq.${encodeURIComponent(zip)}`));
  const b = boxAround(at.lat, at.lng, 1.6);
  return fromMarketRows(await pages(`${base2}&lat=gte.${b.minLat}&lat=lte.${b.maxLat}&lng=gte.${b.minLng}&lng=lte.${b.maxLng}`));
}

// packages/engine/src/buyerEngine.ts
var BUYER_MARKETS = [
  { key: "detroit", label: "Detroit", state: "MI", zip: /^482\d{2}$/, source: "City of Detroit sales records, last 24 months", minPrice: 0 },
  { key: "cook", label: "Chicago (Cook County)", state: "IL", zip: /^60[0-8]\d{2}$/, source: "Cook County Assessor sales of $1M+, last 24 months", minPrice: 1e6 }
];

// supabase/functions/_shared/countyCache.ts
var env2 = (k) => (typeof Deno !== "undefined" ? Deno.env.get(k) : void 0) ?? "";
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
    const r = await fetch(`${env("SUPABASE_URL")}/auth/v1/user`, { headers: { Authorization: auth, apikey: env("SUPABASE_ANON_KEY") }, signal: AbortSignal.timeout(5e3) });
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
    // a box counts when its buyer is signed in or proved their email
    select(`buyer_boxes?active=is.true&as_is=is.true&zips=cs.${z}&or=(user_id.not.is.null,confirmed_at.not.is.null)&select=id,zips,price_min,price_max,market_key,claim&limit=400`).catch(() => [])
  ]);
  const market = BUYER_MARKETS.find((m) => m.zip.test(zip));
  return {
    rows,
    source: market?.source ?? "county deed records",
    // a buyer whose claim to a deed profile was checked is counted once, not twice
    bid: mergeConfirmed(
      rows.map((r) => ({ key: r.key, active: true, zips: r.zips, purchases: r.purchases ?? [] })),
      boxes.map((b) => ({ key: `box:${b.id}`, active: false, confirmed: true, zips: b.zips, priceMin: b.price_min, priceMax: b.price_max, claimKey: b.market_key, claimVerified: b.claim === "verified" }))
    )
  };
}
async function salesAround(zip, at) {
  const market = coverageFor(zip).market?.id;
  try {
    if (market === "detroit") return await fetchDetroitSales(zip, /* @__PURE__ */ new Date(), countyFetch(9e3), at);
    if (market && market in LIVE_MARKETS && (await liveMarkets()).has(market)) return await marketSalesNear(market, at, zip);
  } catch (e) {
    console.error("hestia twins: sales didn't load", String(e));
  }
  return [];
}
var SITE = () => (env("SITE_URL") || "https://acqdesk.app").replace(/\/$/, "");
async function sendMail(to, msg) {
  const key = env("RESEND_API_KEY");
  if (!key) return false;
  try {
    const r = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({ from: "Acq.Desk <hello@acqdesk.app>", to: [to], reply_to: "hello@acqdesk.app", subject: msg.subject, text: msg.text }),
      signal: AbortSignal.timeout(8e3)
    });
    return r.ok;
  } catch {
    return false;
  }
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
  if (await verifyTurnstile(b.turnstile, ip, "check", env) === "fail") return json({ error: "Confirm you're a person, then try again." }, 400);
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
  return json({ file: row.file, intact: dealFileIntact(row.file) && row.file.fingerprint === row.fingerprint, madeAt: row.created_at, expiresAt: row.expires_at, quotesOpen: parts.has("quotes"), lendersOpen: parts.has("lenders") });
}
async function quote(b, ip, parts) {
  const funder = parts.has("lenders") && UUID.test(String(b.funder ?? "")) ? await funderByInbox(String(b.funder)) : null;
  const listed = funder && funder.confirmed_at && funder.approved_at && !funder.paused ? funder : null;
  if (!listed && !parts.has("quotes")) return json({ error: NOT_OPEN, notOpen: true }, 403);
  const clean = cleanQuote(listed ? { ...b, kind: listed.kind, company: listed.company, name: listed.name, email: listed.email } : b);
  if ("problem" in clean) return json({ error: clean.problem }, 400);
  if (!await allowed(`hestia:quote:${ip || "unknown"}`, 10)) return json({ error: "Too many requests from this network. Please wait a bit and try again." }, 429);
  if (!listed && await verifyTurnstile(b.turnstile, ip, "check", env) === "fail") return json({ error: "Confirm you're a person, then try again." }, 400);
  const row = await fileByToken(String(b.token ?? ""));
  if (!row) return json({ error: "This deal file isn't available. The link may have expired or been taken back." }, 404);
  const had = await select(`deal_file_quotes?file_id=${eq(row.id)}&select=id&limit=25`);
  if (had.length >= 25) return json({ error: "This deal file already has all the terms it can take." }, 409);
  await insert("deal_file_quotes", { file_id: row.id, funder_id: listed?.id ?? null, ...clean }, { returning: false });
  return json({ ok: true });
}
async function houseBid(userId, b) {
  const zip = String(b.zip ?? "").trim();
  if (!ZIP.test(zip)) return json({ error: "Type a 5-digit ZIP." }, 400);
  const sqft = Number(b.sqft) > 0 ? Math.round(Number(b.sqft)) : null;
  if (!await seesBuyers((await deskOf(userId)).deskId)) return json({ error: NO_BUYERS }, 402);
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
async function twinsFor(deal) {
  const zip = deal.zip ?? "";
  if (!ZIP.test(zip) || !deal.sqft) return [];
  const at = deal.lat != null && deal.lng != null ? { lat: deal.lat, lng: deal.lng } : null;
  return dealTwins({ address: deal.address, zip, sqft: deal.sqft, lat: deal.lat, lng: deal.lng }, await salesAround(zip, at));
}
async function house(userId, b) {
  const { deskId } = await deskOf(userId);
  const dealId = String(b.deal_id ?? "");
  if (!UUID.test(dealId)) return json({ error: "Pick a deal." }, 400);
  const [deal] = await select(`deals?id=${eq(dealId)}&user_id=${eq(deskId)}&select=id,user_id,address,zip,stage,sqft,lat,lng`);
  if (!deal) return json({ error: "That deal isn't on your desk." }, 404);
  if (!await seesBuyers(deskId)) return json({ error: NO_BUYERS }, 402);
  const zip = deal.zip ?? "";
  if (!ZIP.test(zip)) return json({ bid: null, twins: [], note: BID_NOTE, twinsNote: TWINS_NOTE });
  const [buyers, twins] = await Promise.all([buyersIn(zip), twinsFor(deal)]);
  return json({ bid: standingBid({ zip, sqft: deal.sqft }, buyers.bid, /* @__PURE__ */ new Date(), buyers.source), twins, note: BID_NOTE, twinsNote: TWINS_NOTE });
}
async function fileOpen(userId, b) {
  const { deskId, viewer } = await deskOf(userId);
  if (viewer) return json({ error: "You have view-only access to this desk. Ask the owner to make you Acquisitions." }, 403);
  const id = String(b.id ?? "");
  if (!UUID.test(id)) return json({ error: "Pick a deal file." }, 400);
  const [row] = await select(`deal_files?id=${eq(id)}&user_id=${eq(deskId)}&revoked_at=is.null&select=id,market_state`);
  if (!row) return json({ error: "That deal file isn't on your desk." }, 404);
  if (b.open === true && !row.market_state) return json({ error: "This house's state isn't known, so it can't be matched to lenders." }, 409);
  await update("deal_files", `id=${eq(id)}`, { market_open_at: b.open === true ? (/* @__PURE__ */ new Date()).toISOString() : null });
  return json({ ok: true, open: b.open === true });
}
var BOX_COLS = "id,email,company,zips,price_min,price_max,as_is,funds,active,confirmed_at,confirm_token,manage_token,claim";
var boxView = (r) => ({ company: r.company, zips: r.zips, price_min: r.price_min, price_max: r.price_max, as_is: r.as_is, funds: r.funds, active: r.active, email: r.email, confirmed: !!r.confirmed_at, claim: r.claim });
async function buyerJoin(b, ip) {
  const email = cleanEmail(b.email);
  if (!email) return json({ error: "Add your email so we can send you one link to confirm it's you." }, 400);
  const clean = cleanBox(b);
  if ("problem" in clean) return json({ error: clean.problem }, 400);
  if (!await allowed(`hestia:buyer:${ip || "unknown"}`, 5)) return json({ error: "Too many requests from this network. Please wait a bit and try again." }, 429);
  if (await verifyTurnstile(b.turnstile, ip, "check", env) === "fail") return json({ error: "Confirm you're a person, then try again." }, 400);
  const company = String(b.company ?? "").trim().slice(0, 100) || null;
  const [had] = await select(`buyer_boxes?email=${eq(email)}&select=${BOX_COLS}`);
  let row = had;
  if (!had) {
    [row] = await insert("buyer_boxes", { email, company, zips: clean.zips, price_min: clean.priceMin, price_max: clean.priceMax, as_is: clean.asIs, funds: clean.funds });
  } else if (!had.confirmed_at) {
    await update("buyer_boxes", `id=${eq(had.id)}`, { company, zips: clean.zips, price_min: clean.priceMin, price_max: clean.priceMax, as_is: clean.asIs, funds: clean.funds, updated_at: (/* @__PURE__ */ new Date()).toISOString() });
  }
  const link = row.confirmed_at ? `${SITE()}/hestia/buy.html?m=${row.manage_token}` : `${SITE()}/hestia/buy.html?c=${row.confirm_token}`;
  const emailed = await sendMail(email, confirmEmail("buyer", link));
  return json({ ok: true, emailed });
}
async function buyerConfirm(b) {
  const token = String(b.token ?? "");
  if (!UUID.test(token)) return json({ error: "That link isn't right." }, 400);
  const [row] = await select(`buyer_boxes?confirm_token=${eq(token)}&select=${BOX_COLS}`);
  if (!row) return json({ error: "That link has expired. Fill in the form again and we'll send a new one." }, 404);
  if (!row.confirmed_at) await update("buyer_boxes", `id=${eq(row.id)}`, { confirmed_at: (/* @__PURE__ */ new Date()).toISOString(), active: true });
  return json({ ok: true, manage: row.manage_token, box: boxView({ ...row, confirmed_at: row.confirmed_at ?? (/* @__PURE__ */ new Date()).toISOString(), active: true }) });
}
async function buyerByManage(token) {
  const t = String(token ?? "");
  if (!UUID.test(t)) return null;
  return (await select(`buyer_boxes?manage_token=${eq(t)}&confirmed_at=not.is.null&select=${BOX_COLS}`))[0] ?? null;
}
async function buyerManage(action, b) {
  const row = await buyerByManage(b.manage);
  if (!row) return json({ error: "That link isn't right. Use the link from your confirmation email." }, 404);
  if (action === "buyer_remove") {
    await remove("buyer_boxes", `id=${eq(row.id)}`);
    return json({ ok: true, removed: true });
  }
  if (action === "buyer_pause") await update("buyer_boxes", `id=${eq(row.id)}`, { active: b.active === true, updated_at: (/* @__PURE__ */ new Date()).toISOString() });
  if (action === "buyer_save") {
    const clean = cleanBox(b);
    if ("problem" in clean) return json({ error: clean.problem }, 400);
    const company = String(b.company ?? "").trim().slice(0, 100) || null;
    await update("buyer_boxes", `id=${eq(row.id)}`, { company, zips: clean.zips, price_min: clean.priceMin, price_max: clean.priceMax, as_is: clean.asIs, funds: clean.funds, active: true, updated_at: (/* @__PURE__ */ new Date()).toISOString() });
  }
  const fresh = await buyerByManage(b.manage);
  return json({ ok: true, box: fresh ? boxView(fresh) : null });
}
var FUNDER_COLS = "id,kind,company,name,email,states,loan_min,loan_max,confirm_token,inbox_token,confirmed_at,approved_at,paused";
async function funderByInbox(token) {
  return (await select(`funders?inbox_token=${eq(token)}&select=${FUNDER_COLS}`))[0] ?? null;
}
async function funderJoin(b, ip) {
  const clean = cleanFunder(b);
  if ("problem" in clean) return json({ error: clean.problem }, 400);
  if (!await allowed(`hestia:funder:${ip || "unknown"}`, 5)) return json({ error: "Too many requests from this network. Please wait a bit and try again." }, 429);
  if (await verifyTurnstile(b.turnstile, ip, "check", env) === "fail") return json({ error: "Confirm you're a person, then try again." }, 400);
  const [had] = await select(`funders?email=${eq(clean.email)}&select=${FUNDER_COLS}`);
  let row = had;
  const fields = { kind: clean.kind, company: clean.company, name: clean.name, states: clean.states, loan_min: clean.loanMin, loan_max: clean.loanMax, note: clean.note };
  if (!had) [row] = await insert("funders", { email: clean.email, ...fields });
  else if (!had.confirmed_at) await update("funders", `id=${eq(had.id)}`, fields);
  const link = row.confirmed_at ? `${SITE()}/hestia/lenders.html?i=${row.inbox_token}` : `${SITE()}/hestia/lenders.html?c=${row.confirm_token}`;
  const emailed = await sendMail(clean.email, confirmEmail("lender", link));
  return json({ ok: true, emailed });
}
async function funderConfirm(b) {
  const token = String(b.token ?? "");
  if (!UUID.test(token)) return json({ error: "That link isn't right." }, 400);
  const [row] = await select(`funders?confirm_token=${eq(token)}&select=${FUNDER_COLS}`);
  if (!row) return json({ error: "That link has expired. Fill in the form again and we'll send a new one." }, 404);
  if (!row.confirmed_at) await update("funders", `id=${eq(row.id)}`, { confirmed_at: (/* @__PURE__ */ new Date()).toISOString() });
  return json({ ok: true, inbox: row.inbox_token });
}
async function funderInbox(b, ip) {
  const token = String(b.token ?? "");
  if (!UUID.test(token)) return json({ error: "That link isn't right." }, 400);
  if (!await allowed(`hestia:inbox:${ip || "unknown"}`, 120)) return json({ error: "Too many requests from this network. Please wait a bit." }, 429);
  const f = await funderByInbox(token);
  if (!f || !f.confirmed_at) return json({ error: "That link isn't right. Use the link from your confirmation email." }, 404);
  const me2 = { kind: f.kind, company: f.company, name: f.name, states: f.states };
  if (!f.approved_at) return json({ status: "waiting", me: me2, files: [] });
  if (f.paused) return json({ status: "paused", me: me2, files: [] });
  const rows = await select(
    `deal_files?market_open_at=not.is.null&revoked_at=is.null&expires_at=gt.${(/* @__PURE__ */ new Date()).toISOString()}&market_state=in.(${f.states.join(",")})&select=token,file,created_at,expires_at,market_state,contract_price,market_open_at&order=market_open_at.desc&limit=100`
  );
  const sees = rows.filter((r) => funderSees({ kind: f.kind, states: f.states, confirmed: true, approved: true, paused: f.paused, loanMin: f.loan_min, loanMax: f.loan_max }, { open: true, state: r.market_state, contractPrice: r.contract_price }));
  return json({
    status: "open",
    me: me2,
    files: sees.map((r) => ({ token: r.token, state: r.market_state, openedAt: r.market_open_at, house: r.file.sections.find((s) => s.key === "house")?.lines[0]?.text ?? "", ready: r.file.ready, total: r.file.total, contractPrice: r.contract_price }))
  });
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
  const twins = await twinsFor(deal);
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
    taxes: deal.tax_status ? { status: deal.tax_status === "delinquent" ? "behind" : deal.tax_status, owed: deal.tax_owed ?? null, source: deal.tax_source ?? null, checkedAt: deal.tax_checked_at?.slice(0, 10) ?? null } : null,
    titleCompany: profile?.title_company ?? null,
    lender: profile?.lender ?? null
  });
  const [row] = await insert("deal_files", {
    user_id: deskId,
    deal_id: dealId,
    file,
    fingerprint: file.fingerprint,
    created_by: userId,
    market_state: coverageFor(zip).state,
    contract_price: deal.contract_price
  });
  return json({ id: row.id, token: row.token, file });
}
async function files(userId) {
  const { deskId } = await deskOf(userId);
  const rows = await select(`deal_files?user_id=${eq(deskId)}&revoked_at=is.null&select=id,deal_id,token,file,fingerprint,created_at,expires_at,revoked_at,market_open_at,market_state&order=created_at.desc&limit=50`);
  const quotes = rows.length ? await select(
    `deal_file_quotes?file_id=in.(${rows.map((r) => r.id).join(",")})&select=*&order=created_at.desc&limit=500`
  ) : [];
  return json({
    openNote: OPEN_TO_LENDERS_NOTE,
    files: rows.map((r) => ({
      id: r.id,
      dealId: r.deal_id,
      token: r.token,
      madeAt: r.created_at,
      expiresAt: r.expires_at,
      open: !!r.market_open_at,
      state: r.market_state,
      address: r.file.sections.find((s) => s.key === "house")?.lines[0]?.text ?? "",
      ready: r.file.ready,
      total: r.file.total,
      missing: r.file.missing,
      // `listed` marks terms from a funder Acq.Desk has checked
      quotes: sortQuotes(quotes.filter((q) => q.file_id === r.id)).map(({ funder_id, ...q }) => ({ ...q, listed: !!funder_id }))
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
    if (action === "quote") return await quote(b, ip, parts);
    if (action === "buyer_join") return gate("buyers") ?? await buyerJoin(b, ip);
    if (action === "buyer_confirm") return await buyerConfirm(b);
    if (action === "buyer_box" || action === "buyer_save" || action === "buyer_pause" || action === "buyer_remove") return await buyerManage(action, b);
    if (action === "funder_join") return gate("lenders") ?? await funderJoin(b, ip);
    if (action === "funder_confirm") return await funderConfirm(b);
    if (action === "funder_inbox") return gate("lenders") ?? await funderInbox(b, ip);
    const userId = await signedIn(req);
    if (!userId) return json({ error: "Sign in to Acq.Desk first." }, 401);
    if (action === "bid") return await houseBid(userId, b);
    if (action === "house") return await house(userId, b);
    if (action === "file_open") return b.open === true ? gate("lenders") ?? await fileOpen(userId, b) : await fileOpen(userId, b);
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
