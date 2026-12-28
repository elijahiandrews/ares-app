import { afterEach, describe, expect, it, vi } from "vitest";
import { readAddress, townReadings } from "../src/addressSearch";
import { ARC_COUNTIES } from "../src/sources/arcCounties";
import { LOOKUP_LAYERS } from "../src/sources/lookupLayers";
import { findAnywhere, pickOne, roads } from "../../../supabase/functions/_shared/anyHouse";
import { handle } from "../../../supabase/functions/lookup/handler";

type Ask = { url: URL; q: URLSearchParams };
interface World { batch?: (state: string, city: string) => string | null; census?: unknown[] | "down"; nad?: unknown[]; zipNad?: unknown[]; fema?: (q: URLSearchParams) => unknown[]; layer?: (a: Ask) => unknown; db?: (path: string, q: URLSearchParams) => unknown }
/** Stands in for every public service; made-up houses only. */
function world(o: World) {
  const asked: Ask[] = [];
  const f = vi.fn(async (u: string | URL, init?: RequestInit) => {
    const url = new URL(String(u)), q = url.searchParams;
    asked.push({ url, q });
    const ok = (b: unknown) => new Response(JSON.stringify(b));
    if (url.host === "db") return ok(o.db?.(url.pathname, q) ?? []);
    if (url.pathname.endsWith("/addressbatch")) {
      const rows = (await ((init!.body as FormData).get("addressFile") as Blob).text()).split("\n").map((l) => l.split(","));
      return new Response(rows.map(([id, street, city, state]) => { const m = o.batch?.(state, city.trim()); return `"${id}","${street}, ${city}, ${state}, ",${!m ? '"No_Match"' : m === "tie" ? '"Tie"' : `"Match","Exact","${m}","-97.8,30.2","1","L"`}`; }).join("\n"));
    }
    if (url.host.startsWith("geocoding")) return o.census === "down" ? new Response("no", { status: 503 }) : ok({ result: { addressMatches: o.census ?? [] } });
    if (url.host.startsWith("tigerweb")) return ok({ extent: { xmin: -98, ymin: 30, xmax: -97, ymax: 31 } });
    if (url.pathname.includes("National_Address_Database")) return ok({ features: (q.get("geometryType")!.includes("Envelope") ? o.zipNad : o.nad) ?? [] });
    if (url.pathname.includes("USA_Structures")) return ok({ features: o.fema?.(q) ?? [] });
    return ok(o.layer?.({ url, q }) ?? { features: [], results: [] });
  });
  vi.stubGlobal("fetch", f);
  vi.stubGlobal("Deno", { env: { get: (k: string) => (k === "SUPABASE_URL" ? "http://db" : "k") } });
  return asked;
}
const census = (street: string, zip = "78799", state = "TX") => ({ matchedAddress: `${street}, TESTTOWN, ${state}, ${zip}`, coordinates: { x: -97.8, y: 30.2 }, addressComponents: { zip, city: "TESTTOWN", state }, geographies: { Counties: [{ NAME: "Test County" }] } });
const point = (number: string, street: string, zip = "78799") => ({ attributes: { AddNo_Full: number, StNam_Full: street, Post_City: "Testtown", Inc_Muni: "Not stated", County: "Test", State: "TX", Zip_Code: zip, Longitude: -97.8001, Latitude: 30.2001 } });
const building = (addr: string | null, sqft = 1800) => ({ attributes: { OCC_CLS: "Residential", PRIM_OCC: "Single Family Dwelling", PROP_ADDR: addr, PROP_ZIP: "78799", PROP_CITY: "TESTTOWN", SQFEET: sqft, LATITUDE: 30.2, LONGITUDE: -97.8 } });

describe("numbered roads", () => {
  it("spells the same road one way", () => {
    for (const a of ["33 County Road 315", "33 CO RD 315", "33 cr 315"]) expect(roads(a)).toBe("33 CR 315");
    for (const a of ["8 MS HWY 35", "8 State Route 35", "8 Highway 35", "8 US RT 35", "8 STATE ROAD 35 HIGHWAY"]) expect(roads(a)).toBe("8 HWY 35");
    expect(roads("20 FARM TO MARKET ROAD 1162")).toBe("20 FM 1162");
    expect(roads("20 FM 1162 ROAD")).toBe("20 FM 1162");
  });
  it("leaves named streets alone", () => {
    for (const a of ["12 STATE ST", "12 COUNTY LINE RD", "12 HIGHWAY AVE", "12 ST CLAIR AVE", "12 RANCH RD"]) expect(roads(a)).toBe(a);
  });
});

describe("picking a house", () => {
  const h = (address: string, zip = "30399") => ({ address, zip });
  const pick = (q: string, ...a: string[]) => pickOne(readAddress(q), a.map((x) => h(x)))?.address ?? null;
  it("a direction the record leaves out is fine, one the person left out is asked about", () => {
    expect(pick("16 Testing Trl NE, GA 30399", "16 TESTING TRL")).toBe("16 TESTING TRL");
    expect(pick("16 Testing Trl, GA 30399", "16 TESTING TRL NE")).toBeNull();
    expect(pick("16 W Testing St, GA 30399", "16 E TESTING ST")).toBeNull();
  });
  it("never takes another suffix or number", () => {
    expect(pick("16 Testing Pl, GA 30399", "16 TESTING RD")).toBeNull();
    expect(pick("16 Testing Pl, GA 30399", "18 TESTING PL")).toBeNull();
  });
});

describe("a house anywhere in the country", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("is confirmed by the address database, with the building on the lot", async () => {
    world({ census: [census("12 TESTING LN")], nad: [point("12", "Testing Lane"), point("12", "Other Lane")], fema: () => [building("12 TESTING LANE")] });
    const { record } = await findAnywhere("12 Testing Ln, Testtown, TX 78799");
    expect(record).toMatchObject({ address: "12 Testing Lane", zip: "78799", state: "TX", city: "Testtown", confirmedBy: "nad", building: { footprint: 1800, use: "Single Family Dwelling" }, sqft: null, countyValue: null });
    expect(record!.why).toMatch(/sale prices/);
  });
  it("Texas: the state's own parcel map answers for the exact spot, and its record wins", async () => {
    const asked = world({ census: [census("12 TESTING LN")], nad: [point("12", "Testing Lane")], layer: ({ url }) => (url.pathname.endsWith("/identify") ? { results: [{ attributes: { PROP_ID: "9", COUNTY: "TEST", SITUS_ADDR: "12 TESTING LN, TESTTOWN, TX 78799", SITUS_ZIP: "78799", OWNER_NAME: "SAMPLE OWNER", MAIL_LINE2: "Null", YEAR_BUILT: "1999", MKT_VALUE: "250000" } }] } : { features: [] }) });
    const { record } = await findAnywhere("12 Testing Ln, TX 78799");
    expect(record).toMatchObject({ confirmedBy: "parcel", owner: "SAMPLE OWNER", yearBuilt: 1999, countyValue: 250000, parcelId: "TEST|9" });
    expect(record!.mailing ?? "").not.toMatch(/null/i);
    expect(asked.some((a) => a.url.pathname.endsWith("/identify"))).toBe(true);
  });
  it("a number only Census can place is marked unconfirmed, never as a known house", async () => {
    world({ census: [census("13 TESTING LN")] });
    expect((await findAnywhere("13 Testing Ln, TX 78799")).record?.confirmedBy).toBe("census");
  });
  it("Census doesn't know it: the ZIP's own lists do", async () => {
    world({ zipNad: [point("33", "County Road 315"), point("33", "County Road 317")] });
    expect((await findAnywhere("33 CR 315, TX 78799")).record).toMatchObject({ address: "33 County Road 315", confirmedBy: "nad" });
  });
  it("a near miss is a choice, and a made-up address is nothing", async () => {
    world({ census: [census("12 E TESTING LN")] });
    const near = await findAnywhere("12 Testing Ln, TX 78799");
    expect(near.record).toBeNull();
    expect(near.choices.map((c) => c.address)).toEqual(["12 E TESTING LN"]);
    world({});
    expect(await findAnywhere("99 Nowhere Ln, TX 78799")).toEqual({ record: null, choices: [], unsure: false });
  });
  it("a service that is down is never reported as no such house", async () => {
    world({ census: "down" });
    expect((await findAnywhere("12 Testing Ln, TX 78799")).unsure).toBe(true);
  });
  it("keeps every layer's own filter, which holds the county's privacy marks", async () => {
    const asked = world({ census: [census("12 TESTING LN")], nad: [point("12", "Testing Lane")] });
    await findAnywhere("12 Testing Ln, TX 78799");
    const tarrant = ARC_COUNTIES.find((c) => c.id === "tx-tarrant")!;
    expect(asked.find((a) => a.url.href.startsWith(tarrant.layer))!.q.get("where")).toContain("SENSITIVE<>'YES'");
  });
  it("the search-only layers have their own ids and are never loaded as leads", () => {
    const loaded = new Set(ARC_COUNTIES.map((c) => c.id));
    for (const l of LOOKUP_LAYERS) {
      expect(loaded.has(l.id)).toBe(false);
      expect(l.layer).not.toMatch(/CA_Statewide_Parcels_Public/); // CAL FIRE: no commercial use
      expect(l.terms).toBeTruthy();
    }
  });
});

describe("an address with no state or ZIP", () => {
  afterEach(() => vi.unstubAllGlobals());
  const towns = (state: string, city: string) => (city ? (city === "TESTTOWN" ? "12 TESTING LN, TESTTOWN, TX, 78799" : null) : state === "TX" ? "12 TESTING LN, TESTTOWN, TX, 78799" : state === "LA" ? "12 TESTING LN, SAMPLE, LA, 70999" : state === "OH" ? "12 TESTING RD, SAMPLE, OH, 44999" : null);
  it("tells the street from the town", () => {
    expect(townReadings("12 testing ln testtown")).toEqual([{ street: "12 TESTING LN", city: "TESTTOWN" }]);
    expect(townReadings("12 testing ln, testtown")).toEqual([{ street: "12 TESTING LN", city: "TESTTOWN" }]);
    expect(townReadings("12 testing ln")).toEqual([{ street: "12 TESTING LN", city: "" }]);
    expect(townReadings("100 broadway new york")).toContainEqual({ street: "100 BROADWAY", city: "NEW YORK" });
  });
  it("offers every house in the country that says it, and picks none itself", async () => {
    world({ batch: towns });
    const r = await findAnywhere("12 testing ln");
    expect(r.record).toBeNull();
    expect(r.choices.map((c) => `${c.address} ${c.city} ${c.state}`)).toEqual(["12 TESTING LN SAMPLE LA", "12 TESTING LN TESTTOWN TX"]);
  });
  it("the town alone is enough when it has just one", async () => {
    world({ batch: towns, census: [census("12 TESTING LN")], nad: [point("12", "Testing Ln")] });
    expect((await findAnywhere("12 testing ln testtown")).record).toMatchObject({ zip: "78799", state: "TX", confirmedBy: "nad" });
  });
  it("a town that doesn't match is not guessed at", async () => {
    world({ batch: towns });
    const r = await findAnywhere("12 testing ln, wrongtown");
    expect(r.record).toBeNull();
    expect(r.choices).toHaveLength(2);
  });
  it("says so when it's in too many towns, or when Census is down", async () => {
    world({ batch: () => "tie" });
    expect((await findAnywhere("12 main st")).many).toBe(true);
    vi.stubGlobal("fetch", async () => new Response("no", { status: 503 }));
    expect((await findAnywhere("12 main st")).unsure).toBe(true);
  });
});

describe("the search itself", () => {
  afterEach(() => vi.unstubAllGlobals());
  const token = `x.${btoa(JSON.stringify({ sub: "11111111-1111-4111-8111-111111111111", role: "authenticated" })).replace(/=+$/, "")}.x`;
  const post = async (body: unknown) => {
    const r = await handle(new Request("https://f.example", { method: "POST", headers: { Authorization: `Bearer ${token}` }, body: JSON.stringify(body) }));
    return { status: r.status, body: (await r.json()) as { record?: { confirmedBy: string }; error?: string; code?: string; choices?: unknown[]; houses?: { line: string; place: string }[] } };
  };
  const db = (path: string) => (path.endsWith("rate_allow") ? true : []);

  it("answers for a state with nothing loaded, without spending an analysis", async () => {
    const asked = world({ db, census: [census("12 TESTING LN")], nad: [point("12", "Testing Lane")] });
    const r = await post({ address: "12 Testing Ln, Testtown, TX 78799" });
    expect(r.status).toBe(200);
    expect(r.body.record?.confirmedBy).toBe("nad");
    expect(asked.some((a) => /take_analysis|use_quota/.test(a.url.pathname))).toBe(false);
  });
  it("offers the address while it's typed, and asks for a place when there is none", async () => {
    world({ db, census: [census("12 TESTING LN")] });
    expect((await post({ action: "suggest", q: "12 Testing Ln, TX 78799" })).body.houses).toEqual([expect.objectContaining({ line: "12 TESTING LN, 78799", place: "TESTTOWN, TX" })]);
    world({ db });
    expect((await post({ address: "12 Testing Ln, Testtown" })).body.code).toBe("need_place");
    const asked = world({ db: (p) => (p.includes("county_cache") ? [] : db(p)), batch: (s) => (s === "TX" ? "12 TESTING LN, TESTTOWN, TX, 78799" : null) });
    const r = await post({ address: "12 Testing Ln" });
    expect(r.body).toMatchObject({ code: "choose", choices: [{ line: "12 TESTING LN, 78799", place: "TESTTOWN, TX" }] });
    expect(asked.some((a) => /take_analysis|use_quota/.test(a.url.pathname))).toBe(false);
    world({ db });
    expect((await post({ address: "99 Nowhere Ln, TX 78799" })).body.code).toBe("not_found");
  });
  it("stops someone copying records out", async () => {
    world({ db: (p) => (p.endsWith("rate_allow") ? false : []), census: [census("12 TESTING LN")] });
    expect((await post({ address: "12 Testing Ln, TX 78799" })).status).toBe(429);
  });
});
