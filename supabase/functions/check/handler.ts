// Source for the `check` Edge Function: the public, no-sign-up address check on acqdesk.app/check and the
// max offer calculator (Elijah, Dec 13: "lets people use it without signing up"; chose "value now, offer for an email").
// Bundled into index.js by `npm run build:functions`. Deploy with JWT verification OFF: the site sends no account token.
//
//   {"action":"value", address, turnstile}
//     -> the fixed-up value range, the dated renovated sales behind it, the verdict and how many cash buyers bought
//        nearby (a count, no names). No offer number: anyone can type any address, homeowners included.
//   {"action":"offer", address, email, maoPct?, repairs?, level?, fee?}
//     -> the max offer for that house at the visitor's numbers, only for an email already on the waitlist
//        (the page joins it through the `waitlist` function first, which checks Turnstile and sends the welcome email).
//
// Guards: Cloudflare Turnstile on every value check, rate_allow per network (value 20/hour, offer 30/hour),
// county answers through the shared county_cache. Values houses everywhere the app's own search does (Elijah, Jan 1, 2027:
// "make the free check work everywhere"): Detroit and every place in app_config `markets_live`, found and valued with the
// same code and settings as `lookup`. Anywhere else gets an honest "not yet" with the places that work.
import { answer, analystVerdict, REHAB_RATES, type DealAnswer } from "../../../packages/engine/src/index";
import { countyLine, readAddress } from "../../../packages/engine/src/addressSearch";
import type { DetroitParcel } from "../../../packages/engine/src/sources/detroit";
import type { BuyBox } from "../../../packages/engine/src/types";
import { autoMarketById } from "../../../packages/engine/src/autoValues";
import { LIVE_MARKETS, type MarketParcel } from "../../../packages/engine/src/markets";
import { valueTyped } from "../_shared/autoValues";
import { findTypedHouse, withZip } from "../_shared/findHouse";
import { findMarketParcel, liveMarkets, marketForAddress, marketIdForZip, marketSalesNear, marketSource, valueOptionsFor } from "../_shared/markets";
import { countyFetch } from "../_shared/countyCache";
import { detroitParcel, detroitSales } from "../_shared/detroitCopy";
import { verifyTurnstile } from "../_shared/turnstile";
import { env, eq, rpc, select } from "../_shared/db";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });

const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
const SOURCE = "City of Detroit Office of the Assessor, property sales";
type Level = keyof typeof REHAB_RATES;

async function turnstileOk(token: string | undefined, ip: string): Promise<boolean> {
  return (await verifyTurnstile(token, ip, "check", env)) !== "fail";
}

async function allowed(key: string, limit: number): Promise<boolean> {
  try {
    return !!(await rpc<boolean>("rate_allow", { p_key: key, p_limit: limit, p_seconds: 3600 }));
  } catch (e) {
    console.error("check rate_allow failed", String(e));
    return true;
  }
}

const DOWN = "The county's records aren't answering right now. Try again in a few minutes.";
const NO_SALES = "Not enough renovated sales near this house to value it yet.";
const fail = (error: string, status: number, extra: Record<string, unknown> = {}) => ({ error: json({ error, ...extra }, status) });
type Priced = { error: Response } | { house: MarketParcel; result: DealAnswer; countyAsOf: string | null; source: string; salesThrough: string | null; buyersNamed: boolean };

const CITY: Record<string, string> = { cook: "Chicago", philadelphia: "Philadelphia", cuyahoga: "Cleveland and Cuyahoga County" };
async function notHere(): Promise<Priced> {
  const names = ["Detroit", ...[...(await liveMarkets())].map((id) => CITY[id] ?? autoMarketById(id)?.name).filter(Boolean)];
  const list = names.length > 1 ? `${names.slice(0, -1).join("; ")}; and ${names[names.length - 1]}` : names[0];
  return fail(`We can't value homes there yet. Today it works in ${list}.`, 404, { notCovered: true });
}

/** Finds the house and its county sales, then runs the same engine as the app's Analyze. */
async function priced(typedIn: string, box: BuyBox): Promise<Priced> {
  const address = await withZip(typedIn);
  const t = readAddress(address);
  const byZip = marketForAddress(address);
  const id = byZip ? marketIdForZip(byZip.zip) : t.zip ? "detroit" : t.market ?? (t.elsewhere || t.state ? null : "detroit");
  if (id === "detroit") return pricedDetroit(address, box, !t.zip && !t.state && !t.market);
  // a city without its state, or one the map service couldn't place: ask, never guess which town was meant
  if (!id && !t.zip) return fail("Add the ZIP code so we find the right house, like 12 Oak St, Tampa, FL 33602.", 404, { needsPlace: true });
  if (!id || !(await liveMarkets()).has(id)) return notHere();
  return pricedMarket(id, address, t.zip, box);
}

/** The house someone just checked, kept a few minutes: changing repairs or the MAO % must not ask a state's server again. */
const found = new Map<string, { at: number; house: MarketParcel }>();
async function findHouse(id: string, address: string, zip: string | null): Promise<MarketParcel | null> {
  const key = `${id}|${address.toUpperCase()}`, kept = found.get(key);
  if (kept && Date.now() - kept.at < 600_000) return kept.house;
  const auto = id in LIVE_MARKETS ? null : autoMarketById(id);
  const house = auto ? (zip ? await findTypedHouse(auto, address, zip) : null) : await findMarketParcel(id, address, zip);
  if (house) {
    if (found.size > 300) found.clear();
    found.set(key, { at: Date.now(), house });
  }
  return house;
}

async function pricedMarket(id: string, address: string, zip: string | null, box: BuyBox): Promise<Priced> {
  const auto = id in LIVE_MARKETS ? null : autoMarketById(id);
  try {
    const house = await findHouse(id, address, zip);
    if (!house) return fail("We couldn't find a house at that address in the public records (single-family houses only in most places). Check the house number, street and ZIP.", 404);
    if (!house.sqft) return fail(auto?.size.from === "own-sale" ? `${auto.name} only publishes a house's size when it sells, and ${house.address} hasn't sold in the last two years, so it can't be valued yet.` : `The county has no size on file for ${house.address}, so it can't be valued yet.`, 422);
    const result = auto
      ? await valueTyped(auto, house, box, [])
      : answer(
          { address: house.address, zip: house.zip, sqft: house.sqft, yearBuilt: house.yearBuilt ?? undefined, lat: house.location?.lat ?? null, lng: house.location?.lng ?? null, facts: house.facts },
          await marketSalesNear(id, house.location, house.zip), box, new Date(), [], valueOptionsFor(id),
        );
    return { house, result, countyAsOf: null, source: marketSource(id), salesThrough: auto?.salesThrough ?? null, buyersNamed: false };
  } catch (e) {
    const why = e instanceof Error ? e.message : String(e);
    if (/No renovated county sales/.test(why)) return fail(NO_SALES, 422);
    console.error("check market failed", id, why);
    return fail(DOWN, 502, { countyDown: true });
  }
}

async function pricedDetroit(address: string, box: BuyBox, placeless: boolean): Promise<Priced> {
  const county = countyFetch(9000);
  let parcel: DetroitParcel | null;
  try {
    parcel = await detroitParcel(address, county);
  } catch {
    return fail(DOWN, 502, { countyDown: true });
  }
  if (!parcel) {
    return placeless
      ? fail("Add the city and state or the ZIP so we find the right house, like 12 Oak St, Tampa, FL 33602.", 404, { needsPlace: true })
      : fail("We couldn't find a house at that address in Detroit's records. Check the house number and street.", 404);
  }
  if (!parcel.sqft) return fail(`The county has no size on file for ${parcel.address}, so it can't be valued yet.`, 422);
  let sales, asOf: string | null;
  try {
    ({ sales, asOf } = await detroitSales(parcel.zip, new Date(), county, parcel.location));
  } catch {
    return fail(DOWN, 502, { countyDown: true });
  }
  try {
    const result = answer(
      { address: parcel.address, zip: parcel.zip, sqft: parcel.sqft, yearBuilt: parcel.yearBuilt ?? undefined, lat: parcel.location?.lat ?? null, lng: parcel.location?.lng ?? null },
      sales,
      box,
      new Date(),
    );
    return { house: parcel, result, countyAsOf: asOf ?? county.staleSince(), source: SOURCE, salesThrough: null, buyersNamed: true };
  } catch (e) {
    if (/No renovated county sales/.test(String(e))) return fail(NO_SALES, 422);
    throw e;
  }
}

function boxFor(b: { maoPct?: unknown; level?: unknown; fee?: unknown }): BuyBox {
  const raw = Number(b.maoPct);
  const pct = raw > 1 ? raw / 100 : raw;
  const level: Level = b.level === "light" || b.level === "heavy" ? b.level : "medium";
  const fee = Math.max(0, Math.min(500000, Number(b.fee) || 0));
  return {
    strategy: "wholesale",
    // with a fee the breakdown reads "your assignment fee"; without one it's the plain investor formula
    mode: fee > 0 ? "wholesaler" : undefined,
    buyerPercentOfArv: pct > 0.3 && pct <= 1 ? pct : 0.7,
    minFee: fee,
    rehabPerSqft: REHAB_RATES[level],
    rehabLevel: level,
  };
}

async function value(b: { address?: string; turnstile?: string }, ip: string): Promise<Response> {
  const address = String(b.address ?? "").trim().slice(0, 120);
  if (!/^\d+\s+\S/.test(countyLine(readAddress(address)))) return json({ error: "Type the house number and street, like 123 Main St." }, 400);
  if (!(await allowed(`check:value:${ip || "unknown"}`, 20))) return json({ error: "Too many checks from this network. Please wait a bit and try again." }, 429);
  if (!(await turnstileOk(b.turnstile, ip))) return json({ error: "Confirm you're a person, then try again." }, 400);
  const p = await priced(address, boxFor({}));
  if ("error" in p) return p.error;
  const { house, result } = p;
  const v = result.valuation;
  const comps = [...v.renovatedComps]
    .sort((a, b) => b.saleDate.localeCompare(a.saleDate))
    .slice(0, 6)
    .map((s) => ({ address: s.address, saleDate: s.saleDate, price: s.price, sqft: s.sqft, miles: s.miles != null ? Math.round(s.miles * 10) / 10 : null }));
  const verdict = analystVerdict({ comps: v.renovatedComps.length, maxOffer: null, spread: v.spread ?? null });
  return json({
    address: house.address,
    zip: house.zip,
    // what the page sends back for the max offer: the street alone would be read as a Detroit house
    line: [house.address, house.zip].filter(Boolean).join(", "),
    sqft: house.sqft,
    yearBuilt: house.yearBuilt,
    lowArv: v.lowArv,
    highArv: v.highArv,
    asIsMedian: v.asIsMedian,
    confidence: v.confidence,
    compsCount: v.renovatedComps.length,
    comps,
    verdict,
    // how many buyers bought near this house in the last year: a count only, no names on the public page.
    // null where the sales we hold don't name buyers, so the page never says "nobody bought here"
    buyersNearby: p.buyersNamed ? result.buyers.filter((x) => x.purchasesNearby > 0).length : null,
    rehabRates: REHAB_RATES,
    source: p.source,
    salesThrough: p.salesThrough,
    countyAsOf: p.countyAsOf,
  });
}

async function offer(b: { address?: string; email?: string; maoPct?: unknown; level?: unknown; fee?: unknown }, ip: string): Promise<Response> {
  const address = String(b.address ?? "").trim().slice(0, 120);
  const email = String(b.email ?? "").trim().toLowerCase();
  if (!EMAIL.test(email) || email.length > 254) return json({ error: "Enter a valid email." }, 400);
  if (!/^\d+\s+\S/.test(countyLine(readAddress(address)))) return json({ error: "Type the house number and street, like 123 Main St." }, 400);
  if (!(await allowed(`check:offer:${ip || "unknown"}`, 30))) return json({ error: "Too many checks from this network. Please wait a bit and try again." }, 429);
  const [row] = await select<{ email: string }>(`waitlist?email=${eq(email)}&unsubscribed_at=is.null&select=email`);
  if (!row) return json({ error: "Get early access with this email first.", needsEmail: true }, 403);
  const p = await priced(address, boxFor(b));
  if ("error" in p) return p.error;
  const { result } = p;
  const v = result.valuation;
  const verdict = analystVerdict({ comps: v.renovatedComps.length, maxOffer: result.offer.maxOffer, spread: v.spread ?? null });
  return json({
    address: p.house.address,
    maxOffer: result.offer.maxOffer,
    lowArv: v.lowArv,
    rehab: result.offer.rehab,
    rehabMath: result.offer.rehabMath ?? null,
    fee: result.offer.fee,
    math: result.offer.math,
    verdict,
  });
}

export async function handle(req: Request): Promise<Response> {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "POST only." }, 405);
  let b: Record<string, unknown>;
  try {
    b = await req.json();
  } catch {
    return json({ error: "Send JSON." }, 400);
  }
  const ip = (req.headers.get("cf-connecting-ip") || req.headers.get("x-forwarded-for") || "").split(",")[0].trim();
  try {
    if (b.action === "offer") return await offer(b as Parameters<typeof offer>[0], ip);
    return await value(b as Parameters<typeof value>[0], ip);
  } catch (e) {
    console.error("check failed", e instanceof Error ? e.message : String(e));
    return json({ error: "That check didn't finish. Please try again in a minute." }, 500);
  }
}
