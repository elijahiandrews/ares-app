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
function valueFromSales(subject, sales) {
  const usable = classifySales(
    sales.filter((s) => s.armsLength && s.zip === subject.zip && pricePerSqft(s) !== null)
  );
  const renovated = usable.filter((s) => s.condition === "renovated").sort((a, b) => pricePerSqft(a) - pricePerSqft(b));
  const asIs = usable.filter((s) => s.condition === "as-is");
  if (renovated.length === 0) {
    throw new Error(`No renovated county sales with a known size in ${subject.zip}`);
  }
  const ppsf = renovated.map((s) => pricePerSqft(s));
  const lowPpsf = ppsf.length >= 2 ? (ppsf[0] + ppsf[1]) / 2 : ppsf[0];
  return {
    lowArv: roundTo(lowPpsf * subject.sqft),
    highArv: roundTo(median(ppsf) * subject.sqft),
    asIsMedian: asIs.length ? roundTo(median(asIs.map((s) => s.price))) : null,
    renovatedComps: renovated,
    asIsComps: asIs,
    confidence: renovated.length >= 3 ? "county-verified" : "thin"
  };
}

// packages/engine/src/offer.ts
var roundDown = (n, step = 100) => Math.floor(n / step) * step;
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
  const fee = Math.max(0, box.minFee || 0);
  const max = Math.max(0, roundDown(buyerMaxPrice - rehab - fee));
  const pct = Math.round(box.buyerPercentOfArv * 100);
  return {
    maxOffer: max,
    buyerMaxPrice,
    rehab,
    fee,
    math: `${pct}% of ${$(lowArv)} = ${$(buyerMaxPrice)} - rehab ${$(rehab)}` + (fee ? box.mode === "wholesaler" ? ` - your assignment fee ${$(fee)}` : ` - your profit ${$(fee)}` : "") + ` = ${$(max)}`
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
function rankBuyers(subject, sales, targetPrice, today2 = /* @__PURE__ */ new Date(), limit = 3) {
  const sixMonthsAgo = new Date(today2);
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
  if (max <= 0) return { fits: false, why: box.mode === "homebuyer" ? "Repairs eat the whole value" : box.mode === "wholesaler" ? "Repairs and your fee eat the whole margin" : "Repairs and your profit eat the whole margin" };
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
function boxFromProfile(p, level = "medium") {
  const rates = { light: p.rehab_light ?? 25, medium: p.rehab_medium ?? 40, heavy: p.rehab_heavy ?? 60 };
  const mode = p.mode === "homebuyer" || p.mode === "wholesaler" ? p.mode : "investor";
  const strategy = mode === "wholesaler" ? "wholesale" : p.strategy === "flip" || p.strategy === "rental" ? p.strategy : "flip";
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
function dealUpside(d, mode) {
  if (mode === "wholesaler") {
    if (d.price == null) return null;
    if (d.buyerPrice != null) return { label: "Assignment fee", amount: d.buyerPrice - d.price };
    if (d.arvLow == null) return null;
    const buyer = Math.floor((d.arvLow * (d.pct || 0.7) - (d.rehab ?? 0)) / 100) * 100;
    return { label: "Projected fee", amount: buyer - d.price };
  }
  if (d.arvLow == null || d.price == null) return null;
  if (mode === "homebuyer") {
    const room = d.arvLow - (d.rehab ?? 0) - d.price;
    return { label: room >= 0 ? "Under fair value by" : "Over fair value by", amount: Math.abs(room) };
  }
  const line = Math.floor((d.arvLow * (d.pct || 0.7) - (d.rehab ?? 0)) / 100) * 100;
  return { label: "Projected profit", amount: line - d.price };
}
function analystVerdict(n) {
  const comps2 = n.comps ?? 0;
  if (!comps2) return { verdict: "VERIFY", why: "No renovated county sales to value it from yet" };
  if (n.maxOffer != null && n.maxOffer <= 0) return { verdict: "PASS", why: "Repairs eat the whole value at your numbers" };
  if (comps2 < 3) return { verdict: "VERIFY", why: `Only ${comps2} renovated county sale${comps2 === 1 ? "" : "s"} nearby; walk it or get photos before you offer` };
  return { verdict: "GO", why: `${comps2} renovated county sales back the value` };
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

// packages/engine/src/focus.ts
var FOCUS_STAGES = ["lead", "analyzing", "offer_sent"];
function pickFocus(deals, workedToday, n = 3) {
  if (n <= 0) return { picks: [], worked: 0 };
  const open = deals.filter((d) => d.stage !== "closed" && d.stage !== "dead");
  const byValue = (a, b) => (b.upside ?? 0) - (a.upside ?? 0) || String(b.updatedAt ?? "").localeCompare(String(a.updatedAt ?? "")) || a.id.localeCompare(b.id);
  const worked = open.filter((d) => workedToday.has(d.id)).sort(byValue).slice(0, n);
  const fill = open.filter((d) => !workedToday.has(d.id) && FOCUS_STAGES.includes(d.stage) && (d.upside ?? 0) > 0).sort(byValue).slice(0, n - worked.length);
  return { picks: [...worked, ...fill], worked: worked.length };
}

// packages/engine/src/index.ts
function answer(subject, sales, box, today2 = /* @__PURE__ */ new Date(), networkBuyers = []) {
  const withMiles = sales.map((s) => ({ ...s, miles: milesFrom(subject, s) }));
  const classified = classifySales(withMiles);
  const valuation = valueFromSales(subject, classified);
  const perSqft = box.rehabPerSqft ?? 40;
  const rehab = estimateRehab(subject, perSqft);
  const offer = { ...maxOffer(valuation.lowArv, rehab, box), rehabMath: rehabMath(subject, perSqft, box.rehabLevel) };
  const buyers = rankBuyers(subject, classified, offer.maxOffer || offer.buyerMaxPrice, today2, 5);
  const network = matchNetwork(networkBuyers, subject, offer.maxOffer + offer.fee);
  return { subject, valuation, offer, buyers, network };
}

// packages/engine/src/sources/detroit.ts
var DETROIT = {
  sales: "https://services2.arcgis.com/qvkbeam7Wirps6zC/ArcGIS/rest/services/assessor_property_sales_view/FeatureServer/0/query",
  parcels: "https://services2.arcgis.com/qvkbeam7Wirps6zC/ArcGIS/rest/services/parcel_file_current/FeatureServer/0/query"
};
var ARMS_LENGTH = /^(03|19)-/;
var BUSINESS2 = /\b(LLC|L L C|INC|CORP|CO|COMPANY|LTD|LP|TRUST|HOLDINGS|PROPERTIES|GROUP|INVESTMENTS?|CAPITAL|REALTY|VENTURES)\b/i;
var isBusiness2 = (name) => BUSINESS2.test(name);
function classify(buyer, seller) {
  if (isBusiness2(buyer)) return "as-is";
  if (isBusiness2(seller)) return "renovated";
  return "unknown";
}
function salesQueryUrl(zip, sinceIso) {
  const where = `sale_date>=DATE '${sinceIso}' AND zip_code='${zip.replace(/\D/g, "")}'`;
  const p = new URLSearchParams({
    where,
    outFields: "parcel_id,address,sale_date,amt_sale_price,grantor,grantee,term_of_sale,property_class_description,zip_code,latitude,longitude",
    returnGeometry: "false",
    resultRecordCount: "2000",
    f: "json"
  });
  return `${DETROIT.sales}?${p}`;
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
function floorAreaQueryUrl(parcelIds) {
  const list = parcelIds.map((id) => `'${id.replace(/'/g, "")}'`).join(",");
  const p = new URLSearchParams({
    where: `parcel_id IN (${list})`,
    outFields: "parcel_id,total_floor_area,year_built",
    returnGeometry: "false",
    f: "json"
  });
  return `${DETROIT.parcels}?${p}`;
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
    lng: typeof r.longitude === "number" ? r.longitude : null
  }));
}
function normalizeAddress(input) {
  const first = input.split(",")[0] ?? "";
  return first.toUpperCase().replace(/[.#]/g, " ").replace(/\b(STREET|ST|AVENUE|AVE|ROAD|RD|BOULEVARD|BLVD|DRIVE|DR|COURT|CT|PLACE|PL|LANE|LN|PARKWAY|PKWY|TERRACE|TER)\b\s*$/, "").replace(/\s+/g, " ").trim();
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
async function findDetroitParcel(input, fetchImpl = fetch) {
  const norm2 = normalizeAddress(input);
  if (!/^\d+\s+\S/.test(norm2)) return null;
  for (const exact of [true, false]) {
    const hit = toParcel(await getJson(parcelQueryUrl(norm2, exact), fetchImpl));
    if (hit) return hit;
  }
  return null;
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
async function fetchDetroitSales(zip, today2 = /* @__PURE__ */ new Date(), fetchImpl = fetch, near2) {
  const since = new Date(today2);
  since.setFullYear(since.getFullYear() - 1);
  const sinceIso = isoDate(since.getTime());
  const [body, nearBody] = await Promise.all([
    getJson(salesQueryUrl(zip, sinceIso), fetchImpl),
    near2 ? getJson(nearbySalesQueryUrl(near2.lat, near2.lng, sinceIso), fetchImpl).catch(() => ({ features: [] })) : Promise.resolve({ features: [] })
  ]);
  if (!body.features) throw new Error("Detroit sales service returned no rows");
  const rows = [...body.features, ...nearBody.features ?? []].map((f) => f.attributes);
  const ids = [...new Set(rows.map((r) => r.parcel_id))];
  const floorArea = {};
  for (let i = 0; i < ids.length; i += 100) {
    const r = await fetchImpl(floorAreaQueryUrl(ids.slice(i, i + 100)), { signal: AbortSignal.timeout(15e3) }).catch(() => null);
    if (!r) continue;
    if (!r.ok) continue;
    const b = await r.json();
    for (const f of b.features ?? []) {
      if (f.attributes.total_floor_area > 0) floorArea[f.attributes.parcel_id] = f.attributes.total_floor_area;
    }
  }
  return toSales(rows, floorArea);
}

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
  land_bank: 2
};
var clean = (s) => (s ?? "").toUpperCase().replace(/[^A-Z0-9 ]/g, " ").replace(/\s+/g, " ").trim();
var NOT_PRIVATE = /\b(CITY OF|COUNTY|STATE OF|LAND BANK|HOUSING COMMISSION|HUD|SECRETARY OF HOUSING|FANNIE|FREDDIE|FEDERAL|BOARD OF EDUCATION|CHURCH|MINISTR)\b/;
function sameStreetAddress(mailing, address) {
  const m = clean(mailing), a = clean(address);
  return m === a || m.startsWith(a + " ");
}
function parcelSignals(p, today2 = /* @__PURE__ */ new Date()) {
  const out = [];
  const state = clean(p.taxpayer_state);
  if (state && state !== "MI") out.push("out_of_state");
  else if (p.taxpayer_address && !sameStreetAddress(p.taxpayer_address, p.address)) out.push("absentee");
  const cutoff = new Date(today2);
  cutoff.setFullYear(cutoff.getFullYear() - 15);
  if (p.sale_date == null || new Date(p.sale_date) < cutoff) out.push("long_held");
  return out;
}
var scoreSignals = (signals) => signals.reduce((a, s) => a + SIGNAL_POINTS[s], 0);
function buildLeads(parcels, extra, today2 = /* @__PURE__ */ new Date(), limit = Infinity) {
  const leads = [];
  const seen = /* @__PURE__ */ new Set();
  for (const p of parcels) {
    if (!p.parcel_id || seen.has(p.parcel_id)) continue;
    seen.add(p.parcel_id);
    if (NOT_PRIVATE.test(clean(p.taxpayer_1))) continue;
    if (p.property_class_description && !/RESIDENTIAL-IMPROVED/i.test(p.property_class_description)) continue;
    const signals = parcelSignals(p, today2);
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
function leadQueryUrls(zips, today2 = /* @__PURE__ */ new Date()) {
  const fifteen = new Date(today2);
  fifteen.setFullYear(fifteen.getFullYear() - 15);
  const two = new Date(today2);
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
async function scoutDetroit(zips, today2 = /* @__PURE__ */ new Date(), fetchImpl = fetch) {
  const z = zips.filter((x) => /^\d{5}$/.test(x));
  if (!z.length) return [];
  const u = leadQueryUrls(z, today2);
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
  return buildLeads([...parcels, ...more], { blight: blightSet, vacant: vacantSet, landBank: lbMap }, today2);
}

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

// supabase/functions/_shared/countyCache.ts
var env = (k2) => (typeof Deno !== "undefined" ? Deno.env.get(k2) : void 0) ?? "";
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
    const k2 = keyOf(target);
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

// supabase/functions/_shared/db.ts
var env2 = (k2) => (typeof Deno !== "undefined" ? Deno.env.get(k2) : void 0) ?? "";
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

// supabase/functions/_shared/cron.ts
var token = null;
async function fromCron(req) {
  if ((req.headers.get("Authorization") ?? "") === `Bearer ${env2("SUPABASE_SERVICE_ROLE_KEY")}`) return true;
  const got = req.headers.get("x-cron-key") ?? "";
  if (!got) return false;
  if (!token) token = (await select("app_config?key=eq.cron_token&select=value"))[0]?.value ?? null;
  if (!token || got.length !== token.length) return false;
  let diff = 0;
  for (let i = 0; i < got.length; i++) diff |= got.charCodeAt(i) ^ token.charCodeAt(i);
  return diff === 0;
}

// packages/engine/src/commands.ts
var YES_WINDOW_MS = 10 * 60 * 1e3;
var COMMAND_HELP = 'Try: "my deals today", "pipeline", "run my agents", "tell me about 1185 Seward", "approve 1185 Seward", or "note 1185 Seward: owner wants 30 days".';
var clean2 = (s) => s.toLowerCase().replace(/[’']/g, "").replace(/[^a-z0-9#:,\- ]+/g, " ").replace(/\s+/g, " ").trim();
function parseCommand(raw) {
  const t = clean2(raw ?? "");
  if (!t) return { kind: "unknown" };
  const bare = t.replace(/[,.:\-]+/g, " ").replace(/\s+/g, " ").trim();
  if (/^(yes|yes please|yep|yeah|y|confirm|confirmed|do it|approve it|go ahead)$/.test(bare)) return { kind: "yes" };
  if (/^(no|nope|n|cancel|cancel that|never ?mind|dont)$/.test(bare)) return { kind: "no" };
  if (/^(bye|goodbye|good bye|thats all|that is all|hang up|im done|done|thanks bye|thank you bye)$/.test(bare)) return { kind: "bye" };
  if (/^(help|commands|what can you do|what can i say|menu)\b/.test(bare)) return { kind: "help" };
  const note = t.match(/^(?:add (?:a )?)?note(?: on| for| to)? (.+?)\s*[:\-,]\s*(.+)$/);
  if (note) return { kind: "note", q: note[1].trim(), text: note[2].trim() };
  const approve = bare.match(/^approve(?: the)?(?: max)?(?: offer)?(?: on| for)? (.+)$/);
  if (approve && approve[1] !== "it") return { kind: "approve", q: approve[1].trim() };
  if (/\b(run|start|wake)( up)?( my| the)? (agents|scout|desk)\b|\bgo to work\b|\bfind (me )?(new |more )?leads\b/.test(bare)) return { kind: "run" };
  if (/\b(3|three) deals\b|\b(my )?deals (for )?today\b|\bwhat should i work( on)?\b|\btodays deals\b|^today$/.test(bare)) return { kind: "today" };
  if (/\b(pipeline|how many (deals|leads)|my numbers|status report|stats)\b|^status$/.test(bare)) return { kind: "pipeline" };
  const about = bare.match(/^(?:tell me about|what about|how is|hows|status of|look up|pull up|open|deal|show me) (.+)$/);
  if (about) return { kind: "deal", q: about[1].trim() };
  if (/^\d+ [a-z]/.test(bare)) return { kind: "deal", q: bare };
  return { kind: "unknown" };
}
var norm = (s) => clean2(s).replace(/[,#:\-]/g, " ").replace(/\s+/g, " ").trim();
var STREET_WORDS = /* @__PURE__ */ new Set(["st", "street", "ave", "avenue", "rd", "road", "dr", "drive", "blvd", "ct", "court", "ln", "lane", "pl", "place", "way", "detroit", "mi", "michigan", "the", "on", "at"]);
function matchDeal(q2, deals) {
  const words = norm(q2).split(" ").filter(Boolean);
  const num = words.find((w) => /^\d+$/.test(w));
  const street = words.filter((w) => !/^\d+$/.test(w) && !STREET_WORDS.has(w) && w.length > 1);
  if (!num && !street.length) return { match: null, options: [] };
  const hits = deals.filter((d) => {
    const a = norm(d.address).split(" ");
    if (num && a[0] !== num) return false;
    return street.every((w) => a.some((x) => x === w || x.startsWith(w)));
  });
  if (hits.length === 1) return { match: hits[0], options: [] };
  return { match: null, options: hits.slice(0, 3) };
}
function approvalCheck(f) {
  if (!["lead", "analyzing"].includes(f.stage)) return { ok: false, why: "Its max offer can only be approved while it's a Lead or Analyzing" };
  if (f.alreadyApproved) return { ok: false, why: "Its max offer is already approved" };
  if (f.maxOffer == null) return { ok: false, why: "Analyst hasn't valued it yet" };
  const v = analystVerdict({ comps: f.comps, maxOffer: f.maxOffer });
  if (v.verdict !== "GO") return { ok: false, why: `Analyst says ${v.verdict}: ${v.why}. Approve it in the app after you've checked it` };
  return { ok: true };
}
var money3 = (n) => n == null ? "not valued yet" : "$" + Math.round(n).toLocaleString("en-US");
var STAGES = {
  lead: "Lead",
  analyzing: "Analyzing",
  offer_sent: "Offer sent",
  under_contract: "Under contract",
  marketing: "Marketing",
  assigned: "Assigned",
  at_title: "At title",
  closed: "Closed",
  dead: "Dead"
};
var stageName = (s) => STAGES[s] ?? s;
function pipelineLine(counts) {
  const order = ["lead", "analyzing", "offer_sent", "under_contract", "marketing", "assigned", "at_title", "closed"];
  const parts = order.filter((s) => counts[s]).map((s) => `${stageName(s)}, ${counts[s].toLocaleString("en-US")}`);
  return parts.length ? `Your pipeline: ${parts.join("; ")}.` : "Your pipeline is empty. Your agents add deals that fit your buy box.";
}

// supabase/functions/_shared/envoy.ts
var money4 = (n) => n == null ? "" : `$${Math.round(n).toLocaleString("en-US")}`;
var SYSTEM = `You are Envoy, the messaging agent inside Acq. Desk, an AI acquisitions team for real estate investors and first-time homebuyers.
You draft ONE text message reply for the user to review, edit and send from their own texting number.
Rules:
- Plain, friendly, short: under 300 characters, no emoji, no hashtags, no links unless a deal link is given.
- Write as the user, in first person. Never say you are an AI or mention Acq. Desk.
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
  const key = env2("ANTHROPIC_API_KEY");
  if (!key) return { text: fallbackReply(last, who, safe), ai: false };
  if (!await allowAi().catch(() => false)) return { text: fallbackReply(last, who, safe), ai: false };
  const lines = [
    `Talking to: ${who === "buyer" ? "a BUYER" : who === "seller" ? "a SELLER/OWNER" : "a contact on the deal (title, attorney, agent...)"}${contactName ? ` named ${contactName}` : ""}`,
    safe.address ? `Property: ${safe.address}${facts.zip ? `, Detroit, MI ${facts.zip}` : ""}` : null,
    safe.askingPrice ? `Asking price to buyers: ${money4(safe.askingPrice)}` : null,
    safe.shareLink ? `Deal link (photos, comps): ${safe.shareLink}` : null
  ].filter(Boolean).join("\n");
  const convo = history.slice(-12).map((h) => `${h.direction === "in" ? "THEM" : "ME"}: ${h.body}`).join("\n");
  try {
    const r = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: { "x-api-key": key, "anthropic-version": "2023-06-01", "content-type": "application/json" },
      body: JSON.stringify({
        model: env2("ENVOY_MODEL") || "claude-haiku-5-5",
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
var site = () => env2("SITE_URL") || "https://acqdesk.app";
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

// supabase/functions/_shared/inbound.ts
function later(p) {
  const rt = globalThis.EdgeRuntime;
  const safe = p.catch((e) => console.error("background job failed", e instanceof Error ? e.message : String(e)));
  if (rt?.waitUntil) rt.waitUntil(safe);
  return safe;
}

// supabase/functions/_shared/commands.ts
var OPEN = "stage=in.(lead,analyzing,offer_sent,under_contract,marketing,assigned,at_title)";
var DEAL_COLS = "id,address,stage,arv_low,rehab,max_offer,offer_price,updated_at";
async function profileOf(userId) {
  return (await select(`profiles?id=${eq(userId)}&select=mode,buyer_percent_of_arv`))[0] ?? null;
}
async function openDeals(userId) {
  return await select(`deals?user_id=${eq(userId)}&${OPEN}&select=${DEAL_COLS}&order=updated_at.desc&limit=5000`);
}
async function oneDeal(userId, id) {
  return (await select(`deals?user_id=${eq(userId)}&id=${eq(id)}&select=${DEAL_COLS},answer`))[0] ?? null;
}
async function approvedAlready(userId, dealId) {
  const e = await select(`deal_events?user_id=${eq(userId)}&deal_id=${eq(dealId)}&kind=eq.offer&body=like.Max%20offer%20approved*&select=id&limit=1`);
  return e.length > 0;
}
var comps = (d) => d.answer ? d.answer.valuation?.renovatedComps?.length ?? 0 : null;
async function find(userId, q2) {
  const { match, options } = matchDeal(q2, await openDeals(userId));
  if (match) return { deal: match };
  if (options.length) return { deal: null, reply: `Which one: ${options.map((d) => d.address).join(", or ")}? Say the house number and street.` };
  return { deal: null, reply: `I couldn't find "${q2}" in your open deals. Say the house number and street, like "1185 Seward".` };
}
async function today(userId) {
  const p = await profileOf(userId);
  const mode = p?.mode ?? "investor";
  const deals = (await openDeals(userId)).map((d) => ({
    ...d,
    upside: dealUpside({ arvLow: d.arv_low, rehab: d.rehab, price: d.offer_price ?? d.max_offer, pct: p?.buyer_percent_of_arv }, mode)?.amount ?? null,
    updatedAt: d.updated_at
  }));
  const { picks } = pickFocus(deals, /* @__PURE__ */ new Set());
  if (!picks.length) return "No deals to work today yet. Your agents add deals that fit your buy box as they find them.";
  return `Your ${picks.length === 1 ? "deal" : `${picks.length} deals`} today: ${picks.map((d, i) => `${i + 1}, ${d.address}, ${stageName(d.stage)}, max offer ${money3(d.max_offer)}`).join(". ")}.`;
}
async function pipeline(userId) {
  const rows = await select(`deals?user_id=${eq(userId)}&${OPEN.replace(")", ",closed)")}&select=stage&limit=20000`);
  const counts = {};
  for (const r of rows) counts[r.stage] = (counts[r.stage] ?? 0) + 1;
  return pipelineLine(counts);
}
async function runAgents(userId) {
  if (!await hasAccess(userId)) return "Your agents work for subscribed accounts. Subscribe at acqdesk.app to switch them on.";
  const [last] = await select(`agent_runs?user_id=${eq(userId)}&select=started_at,finished_at&order=started_at.desc&limit=1`);
  const since = last ? Date.now() - Date.parse(last.started_at) : Infinity;
  if (since < 12e4 || last && !last.finished_at && since < 18e4) return "Your agents are already working. Their results land in the log as they come in.";
  await update("profiles", `id=${eq(userId)}`, { agents_ran_at: (/* @__PURE__ */ new Date()).toISOString() });
  later(
    fetch(`${env2("SUPABASE_URL")}/functions/v1/agents`, {
      method: "POST",
      headers: { Authorization: `Bearer ${env2("SUPABASE_SERVICE_ROLE_KEY")}`, "Content-Type": "application/json" },
      body: JSON.stringify({ action: "user", id: userId }),
      signal: AbortSignal.timeout(14e4)
    }).catch(() => null)
  );
  return "On it. Scout, Analyst and the rest are running now. New leads and deals show up in a couple of minutes.";
}
async function dealLine(userId, q2) {
  const f = await find(userId, q2);
  if (!f.deal) return f.reply;
  const d = await oneDeal(userId, f.deal.id);
  const ok = await approvedAlready(userId, d.id);
  const tasks = await select(`deal_events?user_id=${eq(userId)}&deal_id=${eq(d.id)}&kind=eq.followup&done_at=is.null&select=body&order=due_at&limit=1`);
  return [
    `${d.address}: ${stageName(d.stage)}.`,
    d.arv_low != null ? `Fixed-up value ${money3(d.arv_low)}, repairs ${money3(d.rehab)}, max offer ${money3(d.max_offer)}${ok ? ", approved" : ""}.` : "Analyst hasn't valued it yet.",
    tasks[0] ? `Next: ${tasks[0].body.replace(/\s*\(mails to [^)]*\)/gi, "")}.` : ""
  ].filter(Boolean).join(" ");
}
async function askApproval(userId, q2, channel) {
  const f = await find(userId, q2);
  if (!f.deal) return { reply: f.reply };
  const d = await oneDeal(userId, f.deal.id);
  const check = approvalCheck({ stage: d.stage, maxOffer: d.max_offer, comps: comps(d), alreadyApproved: await approvedAlready(userId, d.id) });
  if (!check.ok) return { reply: `${d.address}: ${check.why}.` };
  const how = channel === "app" ? "Tap YES" : "Say or text YES";
  return {
    reply: `Approve the max offer of ${money3(d.max_offer)} on ${d.address}? ${how} within 10 minutes. This only sets your ceiling: no offer goes to anyone until you make it.`,
    action: { type: "approve", deal_id: d.id, amount: d.max_offer, address: d.address }
  };
}
async function confirm(userId, channel) {
  const [p] = await select(`agent_commands?user_id=${eq(userId)}&status=eq.awaiting_yes&select=id,status,action,expires_at&order=created_at.desc&limit=1`);
  if (!p || !p.action) return "There's nothing waiting for a yes.";
  if (!p.expires_at || Date.parse(p.expires_at) < Date.now()) {
    await update("agent_commands", `id=${eq(p.id)}`, { status: "expired" });
    return "That approval timed out. Ask again if you still want it.";
  }
  const a = p.action;
  const d = await oneDeal(userId, a.deal_id);
  const check = d ? approvalCheck({ stage: d.stage, maxOffer: d.max_offer, comps: comps(d), alreadyApproved: await approvedAlready(userId, d.id) }) : { ok: false, why: "That deal is gone" };
  if (!d || !check.ok || d.max_offer !== a.amount) {
    await update("agent_commands", `id=${eq(p.id)}`, { status: "cancelled" });
    return `Not approved: ${!d ? "that deal is gone" : !check.ok ? check.why : "its max offer changed since you asked"}. Ask again to see the new number.`;
  }
  const how = channel === "app" ? "from the Talk panel" : channel === "voice" ? "by voice from your phone" : "by text from your phone";
  await insert("deal_events", { user_id: userId, deal_id: d.id, kind: "offer", agent: "offer", body: `Max offer approved: ${money3(a.amount)} (YES ${how})` }, { returning: false });
  await update("agent_commands", `id=${eq(p.id)}`, { status: "done" });
  return `Approved. ${d.address} has a max offer of ${money3(a.amount)}. Make the offer by phone when you're ready, never above that.`;
}
async function cancel(userId) {
  const [p] = await select(`agent_commands?user_id=${eq(userId)}&status=eq.awaiting_yes&select=id,status,action,expires_at&order=created_at.desc&limit=1`);
  if (!p) return "Nothing to cancel.";
  await update("agent_commands", `id=${eq(p.id)}`, { status: "cancelled" });
  return "Cancelled. Nothing was approved.";
}
async function addNote(userId, q2, text, channel) {
  const f = await find(userId, q2);
  if (!f.deal) return f.reply;
  await insert("deal_events", { user_id: userId, deal_id: f.deal.id, kind: "note", agent: "logger", body: `${text.slice(0, 1e3)} (${channel === "app" ? "from the Talk panel" : channel === "voice" ? "by voice" : "by text"})` }, { returning: false });
  return `Noted on ${f.deal.address}.`;
}
async function runCommand(userId, channel, text, providerId = null) {
  const body = (text ?? "").trim().slice(0, 500);
  const intent = parseCommand(body);
  let reply = "";
  let action;
  try {
    switch (intent.kind) {
      case "help":
        reply = `I can read you your deals, run your agents, look up a deal, approve a max offer after your yes, and add notes. ${COMMAND_HELP}`;
        break;
      case "today":
        reply = await today(userId);
        break;
      case "pipeline":
        reply = await pipeline(userId);
        break;
      case "run":
        reply = await runAgents(userId);
        break;
      case "deal":
        reply = await dealLine(userId, intent.q);
        break;
      case "approve": {
        const r = await askApproval(userId, intent.q, channel);
        reply = r.reply;
        action = r.action;
        break;
      }
      case "note":
        reply = await addNote(userId, intent.q, intent.text, channel);
        break;
      case "yes":
        reply = await confirm(userId, channel);
        break;
      case "no":
        reply = await cancel(userId);
        break;
      case "bye":
        reply = "Talk soon. Your agents keep working.";
        break;
      default:
        reply = `I didn't catch that. ${COMMAND_HELP}`;
    }
  } catch (e) {
    console.error("command failed", intent.kind, e instanceof Error ? e.message : String(e));
    reply = "Something went wrong on my side. Try again in a minute.";
    action = void 0;
  }
  if (body) {
    if (action) await update("agent_commands", `user_id=${eq(userId)}&status=eq.awaiting_yes`, { status: "cancelled" }).catch(() => null);
    await insert(
      "agent_commands",
      {
        user_id: userId,
        channel,
        body,
        reply,
        status: action ? "awaiting_yes" : "answered",
        action: action ?? null,
        expires_at: action ? new Date(Date.now() + YES_WINDOW_MS).toISOString() : null,
        provider_id: providerId
      },
      { returning: false }
    ).catch((e) => console.error("command not saved", e instanceof Error ? e.message : String(e)));
  }
  return { reply, awaitingYes: !!action, bye: intent.kind === "bye" };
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
var money5 = (n) => "$" + Math.round(n).toLocaleString("en-US");
var boxFor = (p, level = "medium") => boxFromProfile(p, level);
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
async function addToPipeline(userId, d, fee, address) {
  const existing = await select(`deals?user_id=${eq(userId)}&address=ilike.${encodeURIComponent(address.replace(/[%_*,()]/g, ""))}&select=id&order=created_at.desc&limit=1`);
  if (existing.length) return { id: existing[0].id, created: false };
  const [row] = await insert("deals", {
    user_id: userId,
    address: d.address,
    zip: d.zip,
    lat: d.lat,
    lng: d.lng,
    sqft: d.sqft,
    year_built: d.yearBuilt,
    arv_low: d.lowArv,
    arv_high: d.highArv,
    rehab: d.rehab,
    rehab_level: "medium",
    max_offer: d.maxOffer,
    buyer_price: d.maxOffer + fee,
    answer: d.answer,
    priced_at: (/* @__PURE__ */ new Date()).toISOString(),
    stage: "lead",
    next_step: `Reach the owner: offer up to ${money5(d.maxOffer)}`
  });
  return row?.id ? { id: row.id, created: true } : null;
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
          const r = await priceAddress(t.address, box, [], county, t.parcel_id);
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
  const key = env2("SUPABASE_SERVICE_ROLE_KEY");
  const out = [];
  for (let i = 0; i < rows.length; i += 500) {
    const r = await fetch(`${env2("SUPABASE_URL")}/rest/v1/leads?on_conflict=user_id,parcel_id&select=market`, {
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
async function priceAddress(address, box, network, county, parcelId) {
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
async function phase(s, name, fn) {
  try {
    await fn();
  } catch (e) {
    s[`${name}Error`] = String(e instanceof Error ? e.message : e).slice(0, 200);
    console.error("agents step failed", name, s[`${name}Error`]);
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
  const gate = await planGate(p.id, "agents");
  if (gate.allow === false) return s;
  const markets = (p.markets ?? []).filter((z) => /^\d{5}$/.test(z)).slice(0, gate.zip_scans == null ? 10 : gate.zip_scans);
  const contacts = await select(`buyer_contacts?user_id=${eq(p.id)}&select=id,name,phone,email,zips,max_price,do_not_contact,opted_in`);
  const network = toNetwork(contacts);
  const left = () => deadline - Date.now();
  if (gate.scout !== false && markets.length && (!p.scout_ran_at || Date.now() - new Date(p.scout_ran_at).getTime() > 20 * HOUR2) && left() > 4e4) {
    try {
      const found = [];
      const seen = /* @__PURE__ */ new Set();
      let scanned = 0;
      for (const zip of markets) {
        if (left() < 4e4) break;
        for (const l of await scoutDetroit([zip], /* @__PURE__ */ new Date(), countyFetch(2e4))) {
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
    } catch (e) {
      s.scoutError = String(e).slice(0, 200);
    }
  }
  await phase(s, "analyst", async () => {
    let priced = 0, fits = 0, added = 0, misses = 0;
    const leads = await select(
      `leads?user_id=${eq(p.id)}&priced_at=is.null&status=in.(new,saved)&select=id,address,parcel_id,owner_mailing&order=price_note.nullsfirst,score.desc,found_at.desc&limit=${LEADS_PER_RUN}`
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
          const r = await priceAddress(l.address, box, network, countyFetch(12e3), l.parcel_id);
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
          await log(p.id, "offer", "offer", `${l.address} fits your buy box: offer up to ${money5(o.maxOffer)}`, { lead_id: l.id });
          if (v.buyersNearby && v.topBuyer) {
            await log(p.id, "matchmaker", "match", `${v.buyersNearby} cash buyer${v.buyersNearby === 1 ? "" : "s"} bought near ${l.address}, led by ${v.topBuyer}`, { lead_id: l.id });
          }
          const deal = await addToPipeline(p.id, { address: v.address, zip: v.zip, lat, lng, sqft: v.sqft, yearBuilt: v.yearBuilt ?? null, lowArv: v.lowArv, highArv: v.highArv, rehab: o.rehab, maxOffer: o.maxOffer, answer: a }, o.fee, l.address);
          const dealId = deal?.id ?? null;
          if (deal) await update("leads", `id=${eq(l.id)}`, { status: "deal" });
          if (deal?.created) {
            added++;
            await log(p.id, "offer", "stage", `Added ${l.address} to your pipeline: fixed-up ${money5(v.lowArv)}\u2013${money5(v.highArv)}, offer up to ${money5(o.maxOffer)}`, { deal_id: dealId, lead_id: l.id });
          }
          await addTasks(p.id, [{ key: `lead-offer:${l.id}`, agent: "offer", body: `Reach the owner of ${l.address}${l.owner_mailing ? ` (mails to ${l.owner_mailing})` : ""}: your max offer is ${money5(o.maxOffer)}`, dueInDays: 0, lead_id: l.id, deal_id: dealId }]);
        }
      } catch (e) {
        s.pricerError = String(e).slice(0, 200);
        misses++;
        await update("leads", `id=${eq(l.id)}`, { price_note: "The county didn't answer; Analyst will try again" }).catch(() => null);
      }
    };
    await Promise.all(
      Array.from({ length: PRICE_AT_ONCE }, async () => {
        while (queue.length && left() > 35e3 && misses < 4) await priceLead(queue.shift());
      })
    );
    if (left() > 3e4) {
      const fitting = await select(
        `leads?user_id=${eq(p.id)}&fits_box=is.true&status=in.(new,saved)&priced_at=not.is.null&max_offer=gt.0&select=id,address,zip,lat,lng,sqft,arv_low,arv_high,rehab,max_offer,owner_mailing&order=score.desc&limit=20`
      );
      for (const l of fitting) {
        if (gate.mao === false) break;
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
            rehab_level: "medium",
            max_offer: l.max_offer,
            buyer_price: (l.max_offer ?? 0) + (box.mode === "homebuyer" ? 0 : box.minFee),
            stage: "lead",
            next_step: `Reach the owner: offer up to ${money5(l.max_offer ?? 0)}`
          });
          dealId = d?.id ?? null;
          if (dealId) {
            added++;
            await log(p.id, "offer", "stage", `Added ${l.address} to your pipeline: it fits your new buy box, offer up to ${money5(l.max_offer ?? 0)}`, { deal_id: dealId, lead_id: l.id });
          }
        }
        await update("leads", `id=${eq(l.id)}`, { status: "deal" });
        await addTasks(p.id, [{ key: `lead-offer:${l.id}`, agent: "offer", body: `Reach the owner of ${l.address}${l.owner_mailing ? ` (mails to ${l.owner_mailing})` : ""}: your max offer is ${money5(l.max_offer ?? 0)}`, dueInDays: 0, lead_id: l.id, deal_id: dealId }]);
      }
    }
    s.priced = priced;
    s.reused = reused;
    s.fits = fits;
    s.added = added;
  });
  await phase(s, "deals", async () => {
    const weekAgo = new Date(Date.now() - 7 * 24 * HOUR2).toISOString();
    const deals = await select(
      `deals?user_id=${eq(p.id)}&stage=in.${ACTIVE}&select=id,address,zip,stage,created_at,contract_path,max_offer,offer_price,contract_price,assignment_price,buyer_price,assigned_buyer,sqft,year_built,lat,lng,arv_low,arv_high,rehab,rehab_level,share_id,priced_at,has_comps:answer->valuation->lowArv&order=created_at.desc&limit=50`
    );
    let repriced = 0;
    const hourAgo = new Date(Date.now() - HOUR2).toISOString();
    const due = await select(
      `deals?user_id=${eq(p.id)}&stage=in.${ACTIVE}&or=(priced_at.is.null,priced_at.lt.${weekAgo},and(answer.is.null,priced_at.lt.${hourAgo}))&select=id,address,zip,rehab_level,arv_low,arv_high,priced_at,has_comps:answer->valuation->lowArv&order=priced_at.asc.nullsfirst&limit=${DEALS_PER_RUN}`
    );
    for (const d of due.slice(0, DEALS_PER_RUN)) {
      if (left() < 15e3) break;
      try {
        const r = await priceAddress(d.address, boxFor(p, d.rehab_level ?? "medium"), network, countyFetch(12e3));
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
            d.arv_low == null ? `Priced ${d.address} from county sales: fixed-up ${money5(a.valuation.lowArv)}\u2013${money5(a.valuation.highArv)}, max offer ${money5(a.offer.maxOffer)}` : `New county sales moved ${d.address}: fixed-up value now ${money5(a.valuation.lowArv)}\u2013${money5(a.valuation.highArv)} (was ${money5(d.arv_low)}\u2013${money5(d.arv_high ?? d.arv_low)}), max offer ${money5(a.offer.maxOffer)}`,
            { deal_id: d.id }
          );
          repriced++;
        } else {
          await update("deals", `id=${eq(d.id)}`, d.has_comps != null ? { priced_at: now } : { answer: a, priced_at: now });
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
  await phase(s, "envoy", async () => {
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
  await phase(s, "logger", async () => {
    const local = new Date((/* @__PURE__ */ new Date()).toLocaleString("en-US", { timeZone: "America/Detroit" }));
    const today2 = `${local.getFullYear()}-${String(local.getMonth() + 1).padStart(2, "0")}-${String(local.getDate()).padStart(2, "0")}`;
    if (gate.brief !== false && local.getHours() >= 6 && local.getHours() < 12 && p.brief_on !== today2) {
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
      await update("profiles", `id=${eq(p.id)}`, { brief_on: today2 });
      s.brief = 1;
    }
  });
  return s;
}
var PROFILE_COLS = "id,markets,strategy,mode,buyer_percent_of_arv,min_fee,price_min,price_max,max_budget,sqft_min,sqft_max,year_built_min,rehab_light,rehab_medium,rehab_heavy,scout_ran_at,brief_on";
async function runOne(p, deadline) {
  const [run] = await insert("agent_runs", { user_id: p.id });
  try {
    const summary = await runUser(p, deadline);
    await update("agent_runs", `id=eq.${run.id}`, { finished_at: (/* @__PURE__ */ new Date()).toISOString(), summary });
    return summary;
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
      const key = env2("SUPABASE_SERVICE_ROLE_KEY");
      const results = await Promise.allSettled(
        users.map(async (u) => {
          await update("profiles", `id=${eq(u.id)}`, { agents_ran_at: (/* @__PURE__ */ new Date()).toISOString() });
          const r = await fetch(`${env2("SUPABASE_URL")}/functions/v1/agents`, {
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
      if ((req.headers.get("Authorization") ?? "") !== `Bearer ${env2("SUPABASE_SERVICE_ROLE_KEY")}`) return json({ error: "Not allowed." }, 403);
      const [p] = await select(`profiles?id=${eq(String(b.id ?? ""))}&select=${PROFILE_COLS}`);
      if (!p) return json({ error: "No such account." }, 404);
      if (!await hasAccess(p.id)) return json({ skipped: "no access" });
      return json(await runOne(p, deadline));
    }
    if (b.action === "run") {
      const userId = userIdFrom(req);
      if (!userId) return json({ error: "Sign in again to run your agents." }, 401);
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
    if (b.action === "command") {
      const userId = userIdFrom(req);
      if (!userId) return json({ error: "Sign in again to talk to your agents." }, 401);
      const text = String(b.text ?? "").trim();
      if (!text) return json({ error: "Say what you want your agents to do." }, 400);
      const minuteAgo = new Date(Date.now() - 6e4).toISOString();
      const recent = await select(`agent_commands?user_id=${eq(userId)}&created_at=gt.${minuteAgo}&select=id&limit=21`);
      if (recent.length >= 20) return json({ error: "That's a lot of orders in a minute. Give it a moment." }, 429);
      return json(await runCommand(userId, "app", text));
    }
    return json({ error: "Unknown action." }, 400);
  } catch (e) {
    console.error("agents failed", e instanceof Error ? e.message : String(e));
    return json({ error: "Your agents hit a snag. They'll try again shortly." }, 500);
  }
}

// supabase/functions/agents/entry.ts
globalThis.Deno.serve(handle);
