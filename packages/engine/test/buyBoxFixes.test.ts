import { afterEach, describe, expect, it, vi } from "vitest";
import { boxFromProfile, dealUpside, maxOffer, scoreBuyBox } from "../src";
import { estimateRehab } from "../src/offer";
import { handle } from "../../../supabase/functions/lookup/handler";

const profile = { strategy: "flip", mode: "investor", buyer_percent_of_arv: 0.7, min_fee: 0, price_min: null, price_max: null, max_budget: null, sqft_min: null, sqft_max: null, year_built_min: 1950 as number | null, rehab_light: 25, rehab_medium: 40, rehab_heavy: 60 };

describe("money rounds down from the real number, not the computer's 125,999.99", () => {
  const box = boxFromProfile({ ...profile, year_built_min: null });
  it("70% of $180,000 is $126,000", () => {
    expect(maxOffer(180000, 72000, box)).toMatchObject({ buyerMaxPrice: 126000, maxOffer: 54000 });
  });
  it("matches whole-number math at every value and percent people use", () => {
    for (let arv = 50000; arv <= 400000; arv += 1000)
      for (const pct of [60, 65, 68, 70, 72, 75, 80])
        expect(maxOffer(arv, 0, { ...box, buyerPercentOfArv: pct / 100 }).buyerMaxPrice).toBe(Math.floor((arv * pct) / 10000) * 100);
  });
  it("still rounds down, never up", () => {
    expect(maxOffer(180250, 0, box).maxOffer).toBe(126100); // 126,175
  });
  it("repairs on an older house: 1,000 sq ft x $60 + 15% is $69,000", () => {
    for (let sqft = 600; sqft <= 3000; sqft++) expect(estimateRehab({ address: "", zip: "", sqft, yearBuilt: 1920 }, 60)).toBe(Math.floor((sqft * 60 * 115) / 50000) * 500);
  });
  it("projected profit agrees with the max offer", () => {
    expect(dealUpside({ arvLow: 180000, rehab: 72000, price: 54000, pct: 0.7 }, "investor")?.amount).toBe(0);
  });
});

describe("Built in or after, when the buy box is saved", () => {
  const lead = (id: string, extra = {}) => ({ id, parcel_id: `P${id}`, arv_low: 180000, rehab: 72000, sqft: 1200, comps: 4, max_offer: 54000, fits_box: true, price_note: "Max offer $54,000 fits your buy box", ...extra });
  it("an old house misses, a newer one fits, an unknown year isn't ruled out", () => {
    const r = scoreBuyBox([lead("a", { year_built: 1924 }), lead("b", { year_built: 1962 }), lead("c")], profile as never);
    expect(r.fit).toBe(2);
    expect(r.misses).toEqual([["Older than your oldest year", 1]]);
    expect(r.changed).toEqual([expect.objectContaining({ id: "a", fits_box: false, price_note: "Built in 1924, before 1950" })]);
  });

  afterEach(() => vi.unstubAllGlobals());
  const run = async (action: string, o: { min?: number | null; box?: object; down?: boolean } = {}) => {
    const asked: string[] = [];
    let saved: { id: string; fits_box: boolean }[] | null = null;
    vi.stubGlobal("Deno", { env: { get: (k: string) => ({ SUPABASE_URL: "https://db.test", SUPABASE_ANON_KEY: "anon", SUPABASE_SERVICE_ROLE_KEY: "svc" })[k] } });
    vi.stubGlobal("fetch", async (u: string | URL, init?: RequestInit) => {
      const url = decodeURIComponent(String(u));
      const ok = (b: unknown, h = {}) => new Response(JSON.stringify(b), { status: 200, headers: h });
      if (url.includes("/auth/v1/user")) return ok({ id: "11111111-1111-4111-8111-111111111111" });
      if (url.includes("/profiles?")) return ok([{ ...profile, year_built_min: o.min === undefined ? 1950 : o.min }]);
      if (url.includes("/parcel_values?")) {
        asked.push(url);
        expect(new Headers(init?.headers).get("apikey")).toBe("svc");
        return o.down ? new Response("no", { status: 500 }) : ok([{ parcel_id: "Pa", year_built: 1924 }]);
      }
      if (url.includes("/rpc/rescore_leads")) { saved = JSON.parse(String(init?.body)).rows; return ok(saved!.length); }
      if (url.includes("/leads?")) return ok(url.includes("priced_at=is.null") ? [] : [lead("a"), lead("b")], { "content-range": "0-0/0" });
      return ok(null);
    });
    const claims = btoa(JSON.stringify({ sub: "11111111-1111-4111-8111-111111111111", role: "authenticated", exp: 4102444800 }));
    const res = await handle(new Request("https://fn.test/lookup", { method: "POST", headers: { Authorization: `Bearer h.${claims}.s` }, body: JSON.stringify({ action, box: o.box }) }));
    return { status: res.status, body: await res.json(), asked, saved: saved as { id: string; fits_box: boolean }[] | null };
  };
  it("saving marks the old house as a miss", async () => {
    const r = await run("box_rescore");
    expect(r.body).toMatchObject({ total: 2, fit: 1 });
    expect(r.saved).toEqual([expect.objectContaining({ id: "a", fits_box: false })]);
    expect(r.asked[0]).toContain("year_built=lt.1950");
  });
  it("the preview uses the year being typed", async () => {
    const r = await run("box_preview", { min: null, box: { year_built_min: 1950 } });
    expect(r.body).toMatchObject({ fit: 1, misses: [["Older than your oldest year", 1]] });
  });
  it("no year set: nothing extra is read", async () => {
    const r = await run("box_rescore", { min: null });
    expect(r.asked).toEqual([]);
    expect(r.body.fit).toBe(2);
  });
  it("if the years can't be read, nothing is saved rather than saving wrong answers", async () => {
    const r = await run("box_rescore", { down: true });
    expect(r.status).toBe(500);
    expect(r.saved).toBeNull();
  });
});
