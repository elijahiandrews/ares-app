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
// county answers through the shared county_cache, Detroit addresses only (the rest get an honest "not yet").
import { answer, analystVerdict, REHAB_RATES } from "../../../packages/engine/src/index";
import { fetchDetroitSales, findDetroitParcel, normalizeAddress, type DetroitParcel } from "../../../packages/engine/src/sources/detroit";
import type { BuyBox } from "../../../packages/engine/src/types";
import { countyFetch } from "../_shared/countyCache";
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
  const secret = env("TURNSTILE_SECRET_KEY");
  if (!secret) return true;
  if (!token) return false;
  const r = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ secret, response: token, remoteip: ip }),
    signal: AbortSignal.timeout(8000),
  });
  const j = (await r.json().catch(() => null)) as { success?: boolean } | null;
  return !!j?.success;
}

async function allowed(key: string, limit: number): Promise<boolean> {
  try {
    return !!(await rpc<boolean>("rate_allow", { p_key: key, p_limit: limit, p_seconds: 3600 }));
  } catch (e) {
    console.error("check rate_allow failed", String(e));
    return true;
  }
}

/** Finds the house and its county sales, then runs the same engine as the app's Analyze. */
async function priced(address: string, box: BuyBox) {
  const county = countyFetch(9000);
  let parcel: DetroitParcel | null;
  try {
    parcel = await findDetroitParcel(address, county);
  } catch {
    return { error: json({ error: "The county's records aren't answering right now. Try again in a few minutes.", countyDown: true }, 502) };
  }
  if (!parcel) {
    return {
      error: json({ error: "We don't have free county sales for that address yet. Check the house number and street, or get early access and we'll tell you when your county is live.", notCovered: true }, 404),
    };
  }
  if (!parcel.sqft) return { error: json({ error: `The county has no size on file for ${parcel.address}, so it can't be valued yet.` }, 422) };
  let sales;
  try {
    sales = await fetchDetroitSales(parcel.zip, new Date(), county, parcel.location);
  } catch {
    return { error: json({ error: "The county's records aren't answering right now. Try again in a few minutes.", countyDown: true }, 502) };
  }
  try {
    const result = answer(
      { address: parcel.address, zip: parcel.zip, sqft: parcel.sqft, yearBuilt: parcel.yearBuilt ?? undefined, lat: parcel.location?.lat ?? null, lng: parcel.location?.lng ?? null },
      sales,
      box,
      new Date(),
    );
    return { parcel, result, countyAsOf: county.staleSince() };
  } catch (e) {
    if (/No renovated county sales/.test(String(e))) return { error: json({ error: "Not enough renovated sales near this house to value it yet." }, 422) };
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
  if (!/^\d+\s+\S/.test(normalizeAddress(address))) return json({ error: "Type the house number and street, like 123 Main St." }, 400);
  if (!(await allowed(`check:value:${ip || "unknown"}`, 20))) return json({ error: "Too many checks from this network. Please wait a bit and try again." }, 429);
  if (!(await turnstileOk(b.turnstile, ip))) return json({ error: "Confirm you're a person, then try again." }, 400);
  const p = await priced(address, boxFor({}));
  if ("error" in p) return p.error;
  const { parcel, result } = p;
  const v = result.valuation;
  const comps = [...v.renovatedComps]
    .sort((a, b) => b.saleDate.localeCompare(a.saleDate))
    .slice(0, 6)
    .map((s) => ({ address: s.address, saleDate: s.saleDate, price: s.price, sqft: s.sqft, miles: s.miles != null ? Math.round(s.miles * 10) / 10 : null }));
  const verdict = analystVerdict({ comps: v.renovatedComps.length, maxOffer: null, spread: v.spread ?? null });
  return json({
    address: parcel.address,
    zip: parcel.zip,
    sqft: parcel.sqft,
    yearBuilt: parcel.yearBuilt,
    lowArv: v.lowArv,
    highArv: v.highArv,
    asIsMedian: v.asIsMedian,
    confidence: v.confidence,
    compsCount: v.renovatedComps.length,
    comps,
    verdict,
    // how many buyers bought near this house in the last year: a count only, no names on the public page
    buyersNearby: result.buyers.filter((x) => x.purchasesNearby > 0).length,
    rehabRates: REHAB_RATES,
    source: SOURCE,
    countyAsOf: p.countyAsOf,
  });
}

async function offer(b: { address?: string; email?: string; maoPct?: unknown; level?: unknown; fee?: unknown }, ip: string): Promise<Response> {
  const address = String(b.address ?? "").trim().slice(0, 120);
  const email = String(b.email ?? "").trim().toLowerCase();
  if (!EMAIL.test(email) || email.length > 254) return json({ error: "Enter a valid email." }, 400);
  if (!/^\d+\s+\S/.test(normalizeAddress(address))) return json({ error: "Type the house number and street, like 123 Main St." }, 400);
  if (!(await allowed(`check:offer:${ip || "unknown"}`, 30))) return json({ error: "Too many checks from this network. Please wait a bit and try again." }, 429);
  const [row] = await select<{ email: string }>(`waitlist?email=${eq(email)}&unsubscribed_at=is.null&select=email`);
  if (!row) return json({ error: "Get early access with this email first.", needsEmail: true }, 403);
  const p = await priced(address, boxFor(b));
  if ("error" in p) return p.error;
  const { result } = p;
  const v = result.valuation;
  const verdict = analystVerdict({ comps: v.renovatedComps.length, maxOffer: result.offer.maxOffer, spread: v.spread ?? null });
  return json({
    address: p.parcel.address,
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
