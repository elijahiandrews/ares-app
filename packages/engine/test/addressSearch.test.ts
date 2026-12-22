import { afterEach, describe, expect, it, vi } from "vitest";
import { addressKeys, canSuggest, countyLine, houseLine, streetOf, matchScore, pickHouse, rankHouses, readAddress, type House } from "../src/addressSearch";
import { findDetroitParcel } from "../src/sources/detroit";
import { LIVE_MARKETS, parcelFromSales, splitAddress } from "../src/markets";
import { handle } from "../../../supabase/functions/lookup/handler";

const H = (address: string, zip = "48202", market = "detroit"): House => ({ address, zip, market, parcelId: address });
const pick = (q: string, hs: House[]) => pickHouse(readAddress(q), hs)?.address ?? null;
const rank = (q: string, hs: House[]) => rankHouses(readAddress(q), hs).map((h) => h.address);

describe("readAddress", () => {
  it("never takes a five-digit house number for the ZIP", () => {
    for (const a of ["15910 Warwick", "15910 WARWICK", "15910 Warwick St, Detroit, MI"]) expect(readAddress(a).zip).toBeNull();
    expect(splitAddress("15910 Warwick").zip).toBeNull();
    expect(readAddress("15910 Warwick 48223")).toMatchObject({ number: "15910", zip: "48223", line: "15910 WARWICK" });
  });
  it("reads an address with or without commas the same way", () => {
    for (const a of ["303 Marston St, Detroit, MI 48202", "303 Marston St Detroit MI 48202", "303 marston st. detroit mi 48202-1234"])
      expect(readAddress(a)).toMatchObject({ number: "303", line: "303 MARSTON ST", zip: "48202", market: "detroit" });
    expect(readAddress("1000 N Kedvale Ave Chicago IL 60651")).toMatchObject({ line: "1000 N KEDVALE AVE", zip: "60651", market: "cook" });
    expect(readAddress("303 Marston St Apt 2, Detroit")).toMatchObject({ line: "303 MARSTON ST", unit: "2" });
  });
  it("keeps streets that are named after cities and states", () => {
    expect(readAddress("3235 W Philadelphia 48202").line).toBe("3235 W PHILADELPHIA");
    expect(readAddress("3235 W Philadelphia St Detroit").line).toBe("3235 W PHILADELPHIA ST");
    expect(readAddress("15743 Ohio 48238").line).toBe("15743 OHIO");
    expect(readAddress("4600 W Chicago").line).toBe("4600 W CHICAGO");
  });
  it("leaves county spellings alone", () => {
    for (const a of ["2974 ST CLAIR", "5536 S CLARENDON", "2820 EWALD CIR", "4386 W EUCLID", "80 E BOSTON BLVD", "9103 THIRD"]) expect(readAddress(a).line).toBe(a);
    expect(countyLine(readAddress("9721 East Outer Drive"))).toBe("9721 E OUTER");
    expect(countyLine(readAddress("2974 Saint Clair St"))).toBe("2974 ST CLAIR");
  });
});

describe("matching", () => {
  it("never picks a longer street name for a shorter one", () => {
    expect(pick("123 Main St", [H("123 MAINE")])).toBeNull();
    expect(rank("123 Main St", [H("123 MAINE")])).toEqual(["123 MAINE"]);
  });
  it("matches directions, suffixes, ordinals and padded numbers across spellings", () => {
    expect(pick("9721 East Outer Drive", [H("9721 E OUTER DR"), H("9721 WHITCOMB")])).toBe("9721 E OUTER DR");
    expect(pick("4720 E 90th St", [H("04720 E 90 ST", "44105", "cuyahoga")])).toBe("04720 E 90 ST");
    expect(pick("9103 3rd", [H("9103 THIRD")])).toBe("9103 THIRD");
    expect(pick("1 N Bishop St 6", [H("1 N BISHOP ST 6"), H("1 N BISHOP ST 7")])).toBe("1 N BISHOP ST 6");
  });
  it("asks when several houses fit what was typed", () => {
    const two = [H("1321 W 71ST PL", "60636", "cook"), H("1321 W 71ST ST", "60636", "cook")];
    expect(pick("1321 W 71st", two)).toBeNull();
    expect(rank("1321 W 71st", two)).toHaveLength(2);
    expect(pick("1321 W 71st Pl", two)).toBe("1321 W 71ST PL");
  });
  it("offers a missing direction or a typo, and never prices it on its own", () => {
    expect(pick("9721 Outer Dr", [H("9721 E OUTER DR")])).toBeNull();
    expect(rank("9721 Outer Dr", [H("9721 E OUTER DR"), H("9721 WHITCOMB")])).toEqual(["9721 E OUTER DR"]);
    expect(rank("303 Martson", [H("303 MARSTON"), H("303 HAGUE")])).toEqual(["303 MARSTON"]);
    expect(pick("303 Martson", [H("303 MARSTON")])).toBeNull();
    expect(matchScore(readAddress("10 W 71st"), H("10 W 72ND"))).toBe(0);
  });
  it("completes a street while it's being typed and respects a typed ZIP", () => {
    expect(rank("303 mar", [H("303 MARSTON"), H("303 MARLBOROUGH"), H("303 HAGUE")]).sort()).toEqual(["303 MARLBOROUGH", "303 MARSTON"]);
    expect(pick("303 Marston 48211", [H("303 MARSTON", "48202")])).toBeNull();
  });
  it("finds a Cleveland house from its padded sale row", () => {
    const sale = { address: "04720 E 90 ST", zip: "44105", saleDate: "2026-01-01", price: 1, sqft: 1000, parcelId: "p" } as never;
    expect(parcelFromSales([sale], "4720 E 90th St, Cleveland, OH 44105")).toMatchObject({ parcelId: "p" });
  });
});

// Spellings as each county publishes them (public records, streets only), typed back the way people write addresses.
const REAL: Record<string, string> = {
  detroit: "9721 E OUTER DR|2974 ST CLAIR|9376 ST CYRIL|2220 S LA SALLE GARDENS|15371 LASALLE BLVD|803 W BOSTON BLVD|3235 W PHILADELPHIA|3501 THREE MILE DR|8090 MORROW CIR|2051 GLYNN CT|11383 OHIO|12369 INDIANA|579 E KIRBY|18826 KELLY RD|9103 THIRD|5536 S CLARENDON|15910 WARWICK",
  cook: "1874 N BURLING ST|7249 N CAMPBELL AVE B|1326 E HYDE PARK BLVD|2142 W WELLINGTON AVE 1|125 E 118TH PL|9426 S SAINT LAWRENCE AVE|7935 S EAST END AVE|5909 N EAST CIRCLE AVE|11325 S AVENUE H|3812 N PARIS AVE HSE|2820 N MONT CLARE AVE|3838 N ALTA VISTA TER|2220 W AUGUSTA BLVD 1|1321 W 71ST ST",
  philadelphia: "2011 N 5TH ST|1743 SAINT PAUL ST|1330 66TH AVE|3418 F ST|125 EAST ST|888 N STILLMAN ST|1717 E HUNTING PARK AVE|5739 COMMERCE ST|149 E TULPEHOCKEN ST|1 BLACKWELL PL UNIT 1|2007 W INDIANA AVE",
  cuyahoga: "03438 E 146 ST|02506 NORTH TAYLOR RD|29475 SOUTH WOODLAND RD|00074 CARRIAGE STONE DR|10709 ST MARK AVE|08981 SASSAFRAS OVAL|13066 OLYMPUS WAY|02366 FOX RUN|06450 GATES MILLS BLVD|05011 SOUTH SEDGEWICK RD|14230 LAKEWOOD HEIGHTS BLVD|05066 W 6 ST",
};
const LONG: Record<string, string> = { N: "North", S: "South", E: "East", W: "West", ST: "Street", AVE: "Avenue", BLVD: "Boulevard", RD: "Road", DR: "Drive", PL: "Place", CT: "Court", CIR: "Circle" };
const longhand = (a: string) => {
  const w = a.replace(/^0+/, "").split(" ");
  return w.map((x, i) => (i === 0 ? x : i === 1 && w.length > 2 && /^[NSEW]$/.test(x) ? LONG[x] : i === w.length - 1 && i > 1 ? LONG[x] ?? x : x)).join(" ").toLowerCase();
};
const TOWN: Record<string, string> = { detroit: "Detroit MI", cook: "Chicago IL", philadelphia: "Philadelphia PA", cuyahoga: "Cleveland OH" };
const ZIPS: Record<string, string> = { detroit: "48202", cook: "60614", philadelphia: "19122", cuyahoga: "44120" };

describe("real county spellings", () => {
  for (const market of Object.keys(REAL)) {
    const houses = REAL[market].split("|").map((a) => H(a, ZIPS[market], market));
    it(`${market}: every record finds itself, short or long, with or without commas`, () => {
      for (const h of houses) {
        expect(pick(`${h.address}, ${h.zip}`, houses), h.address).toBe(h.address);
        expect(pick(h.address, houses), h.address).toBe(h.address);
        for (const q of [`${longhand(h.address)}, ${TOWN[market]} ${h.zip}`, `${longhand(h.address)} ${TOWN[market]} ${h.zip}`]) expect(pick(q, houses), q).toBe(h.address);
      }
    });
  }
  it("asks Chicago and Philadelphia for SAINT and Detroit for ST", () => {
    expect(splitAddress("9426 S St Lawrence Ave, Chicago, IL 60619").street).toBe("9426 S SAINT LAWRENCE");
    expect(countyLine(readAddress("9376 Saint Cyril"))).toBe("9376 ST CYRIL");
  });
});

const parcel = (address: string, zip = "48202") => ({ attributes: { parcel_id: `id-${address}`, address, zip_code: zip, total_floor_area: 1000, year_built: 1920 } });
/** A stand-in county that answers the three parcel queries from a list. */
const county = (list: ReturnType<typeof parcel>[]) => vi.fn(async (u: string | URL | Request) => {
  const w = new URL(String(u)).searchParams.get("where") ?? "";
  const eq = /^address='(.*)'$/.exec(w)?.[1], like = /^address LIKE '(.*)%'$/.exec(w)?.[1], id = /^parcel_id='(.*)'$/.exec(w)?.[1];
  const features = list.filter((p) => (eq != null ? p.attributes.address === eq : like != null ? p.attributes.address.startsWith(like) : p.attributes.parcel_id === id));
  return new Response(JSON.stringify({ features }));
}) as unknown as typeof fetch;

describe("findDetroitParcel", () => {
  const list = [parcel("303 MARSTON"), parcel("9721 E OUTER DR", "48213"), parcel("123 MAINE")];
  it("finds the house, or nothing rather than a neighbour", async () => {
    expect((await findDetroitParcel("303 Marston St Detroit MI 48202", county(list)))?.address).toBe("303 MARSTON");
    expect((await findDetroitParcel("9721 East Outer Drive", county(list)))?.address).toBe("9721 E OUTER DR");
    expect(await findDetroitParcel("123 Main", county(list))).toBeNull();
  });
});

describe("Philadelphia and Chicago lookups", () => {
  it("asks for whole street names and picks the typed one", async () => {
    let asked = "";
    const f = (async (u: string) => { asked = decodeURIComponent(String(u)); return new Response(JSON.stringify({ rows: [{ parcel_number: "1", location: "1712 S 16TH ST", zip_code: "191451234", total_livable_area: 900 }] })); }) as unknown as typeof fetch;
    expect(await LIVE_MARKETS.philadelphia.findParcel!("1712 South 16th Street Philadelphia PA 19145", "19145", f)).toMatchObject({ address: "1712 S 16TH ST", zip: "19145", sqft: 900 });
    expect(asked).toContain("LIKE '1712 S 16TH %'");
  });
});

describe("lookup function", () => {
  afterEach(() => vi.unstubAllGlobals());
  const token = `x.${Buffer.from(JSON.stringify({ sub: "00000000-0000-0000-0000-000000000001", role: "authenticated" })).toString("base64")}.x`;
  function world(list: ReturnType<typeof parcel>[], sales: Record<string, unknown>[] = []) {
    const asked: string[] = [];
    const c = county(list);
    vi.stubGlobal("Deno", { env: { get: (k: string) => ({ SUPABASE_URL: "https://db.example", SUPABASE_SERVICE_ROLE_KEY: "s", SUPABASE_ANON_KEY: "a" })[k] } });
    vi.stubGlobal("fetch", vi.fn(async (u: string | URL | Request, i?: RequestInit) => {
      const s = String(u);
      asked.push(s);
      if (s.includes("arcgis")) return c(s);
      if (s.includes("/rpc/rate_allow")) return new Response("true");
      if (s.includes("/rpc/take_analysis")) return new Response('{"allow":true}');
      if (s.includes("app_config")) return new Response('[{"value":"cook,philadelphia,cuyahoga"}]');
      if (s.includes("find_addresses")) return new Response("[]");
      if (s.includes("market_sales")) return new Response(JSON.stringify(sales));
      return new Response(i?.method === "POST" ? "" : "[]");
    }));
    return asked;
  }
  const post = (body: unknown, auth = true) => handle(new Request("https://f.example", { method: "POST", headers: auth ? { Authorization: `Bearer ${token}` } : {}, body: JSON.stringify(body) }));

  it("suggests houses without spending an analysis, and only to signed-in people", async () => {
    const asked = world([parcel("303 MARSTON"), parcel("303 HAGUE")], [{ market: "cook", address: "303 MARSHFIELD AVE", zip: "60607", parcel_id: "c" }]);
    const b = await (await post({ action: "suggest", q: "303 mars" })).json();
    expect(b.houses.map((h: { line: string }) => h.line)).toEqual(["303 MARSTON, 48202", "303 MARSHFIELD AVE, 60607"]);
    expect(b.houses[1].place).toBe("Chicago, IL");
    expect(asked.some((u) => u.includes("take_analysis"))).toBe(false);
    expect((await post({ action: "suggest", q: "303 mars" }, false)).status).toBe(401);
  });
  it("asks which house instead of pricing a near match", async () => {
    world([parcel("123 MAINE")]);
    const r = await post({ address: "123 Main St" });
    expect(r.status).toBe(404);
    expect(await r.json()).toMatchObject({ code: "choose", choices: [{ line: "123 MAINE, 48202" }] });
  });
  it("sends a five-digit Detroit house number to Detroit, not to a ZIP elsewhere", async () => {
    const asked = world([]);
    const b = await (await post({ address: "15910 Warwick" })).json();
    expect(b.error).not.toMatch(/isn't open/);
    expect(asked.some((u) => u.includes("arcgis"))).toBe(true);
  });
});

// One street per county file, as published (public parcel files, Dec 2026).
export const NATIONWIDE = "737 CROWNE RD|206 LUMPKIN ALLEY|5825 N VISTA VALVERDE|2217 S JASPER WAY Ste B|2647 W BRADLEY PL|73 SOUTH FOURTH AVE|5018 NORTH CAPITOL ST NW WASHINGTON DC 20011|4936 BELLTHORN DR|1681 Moncrief Circle Decatur, GA 30033|3306 FAIRBURN RD SW|17459 W GAGES LAKE RD|204-106 S 6TH ST|3145 5th Avenue South|830 Van Buren Avenue|744 PONCE AV|1317 11 AVE N|869 S 45TH ST, LINCOLN, NE, 68510|90 PORT ELIZ CUMB RD|1086 Harvard St|164 S SECOND ST|17505 EAST PARK DR, CLEVELAND, OH, 44119|1249 HALL LN 1602|3116 LINDEN ST NW UNIONTOWN, OH 44685|2517 E 30 PL N|12 GURLEY|14911 CARDIGAN WHEEL SAN ANTONIO, TX 78254|1407 SE 25TH LN|1651-55 S BAILEY ST|3347 LOVERS LANE ROAD|16965 OKEECHOBEE BLVD, LOXAHATCHEE|4018 J ST|468-470 Avenue D|25 44TH AVE|410 Candler Park Drive Unit C8 Atlanta, GA 30307|410 Candler Park Drive Unit D1 Atlanta, GA 30307|134 SAINT ANDREWS TRAIL|821 RIVA RIDGE BL|162 CROSSING CREEK WY|9500 NW 25 ST|2308 E IRLO BRONSON MEMORIAL HWY, KISSIMMEE|3503 LAKEVIEW TRL 1210|3351 LANDINGS SOUTH DR|167 EAST 54TH STREET|3404 MOUNT OLIVE RD|WEST ST 011|N1435 810TH ST|1 NE 87 ST, El Portal|10 WEST ST DECATUR, GA 30030|1637-39 POPLAR ST UNIT 2F".split("|");

describe("every county's spelling", () => {
  const houses = NATIONWIDE.map((a) => H(a, "30030", "somewhere"));
  it("each record is found again from the line the list shows", () => {
    for (const h of houses) {
      const line = houseLine({ address: streetOf(h.address), zip: h.zip });
      expect(rank(line, houses)[0], line).toBe(h.address);
      expect(canSuggest(readAddress(line)), line).toBe(true);
      expect(addressKeys(readAddress(line)).exact.length, line).toBeGreaterThan(0);
    }
  });
  it("finds them from the way people type", () => {
    const say: [string, string][] = [
      ["5018 N Capitol St NW", "5018 NORTH CAPITOL ST NW WASHINGTON DC 20011"], ["1681 moncrief cir, decatur ga 30030", "1681 Moncrief Circle Decatur, GA 30033"],
      ["3145 5th Ave S", "3145 5th Avenue South"], ["1317 11th Ave N", "1317 11 AVE N"], ["164 South 2nd St", "164 S SECOND ST"], ["2517 East 30th Place North", "2517 E 30 PL N"],
      ["9500 Northwest 25th Street", "9500 NW 25 ST"], ["134 St Andrews Trl", "134 SAINT ANDREWS TRAIL"], ["3404 Mt Olive Road", "3404 MOUNT OLIVE RD"], ["167 E 54th St New York NY 30030", "167 EAST 54TH STREET"],
      ["11 West St", "WEST ST 011"], ["n1435 810th st", "N1435 810TH ST"], ["1 NE 87th St, El Portal, FL", "1 NE 87 ST, El Portal"], ["10 West St, Decatur, GA", "10 WEST ST DECATUR, GA 30030"], ["410 Candler Park Dr Unit C8", "410 Candler Park Drive Unit C8 Atlanta, GA 30307"],
    ];
    for (const [q, a] of say) expect(pick(q, houses), q).toBe(a);
    expect(rank("1637 Poplar St", houses)).toEqual(["1637-39 POPLAR ST UNIT 2F"]);
    expect(pick("1637 Poplar St", houses)).toBeNull(); // offered, not assumed
  });
  it("stays fast on hostile text", () => {
    expect(streetOf("WEST ST 011")).toBe("11 WEST ST");
    const t = Date.now();
    for (const bad of [`A 0${"00".repeat(50_000)}x`, `A${" 0".repeat(50_000)}`]) {
      streetOf(bad);
      matchScore(readAddress("1 A St"), H(bad));
    }
    expect(Date.now() - t).toBeLessThan(2000);
  });
  it("reads any state and a city it doesn't know", () => {
    expect(readAddress("100 Main St, Davenport, IA")).toMatchObject({ state: "IA", elsewhere: true, zip: null, line: "100 MAIN ST" });
    expect(readAddress("100 Main St Hoboken New Jersey 07030")).toMatchObject({ state: "NJ", zip: "07030", line: "100 MAIN ST" });
    expect(readAddress("100 Main St St Louis MO")).toMatchObject({ state: "MO", line: "100 MAIN ST" });
    expect(readAddress("726 Glynn Ct 48202")).toMatchObject({ state: null, line: "726 GLYNN CT" });
    expect(readAddress("726 Glynn Ct")).toMatchObject({ state: null, line: "726 GLYNN CT" });
    expect(readAddress("1 S Main St NE")).toMatchObject({ state: null });
  });
  it("puts the desk's own ZIPs first and counts a house once", () => {
    const m = [H("100 MAIN ST", "07001", "nj-statewide"), H("100 MAIN ST", "52801", "ia-scott"), H("0100 MAIN STREET", "52801", "x")];
    expect(rankHouses(readAddress("100 Main St"), m, 8, ["52801"]).map((h) => h.zip)).toEqual(["52801", "07001"]);
  });
});

describe("lookup outside the valued places", () => {
  afterEach(() => vi.unstubAllGlobals());
  const token = `x.${Buffer.from(JSON.stringify({ sub: "00000000-0000-0000-0000-000000000002", role: "authenticated" })).toString("base64")}.x`;
  const row = { market: "nj-statewide", parcel_id: "77", owner: "SAMPLE OWNER LLC", zip: "07030", use_kind: "RESIDENTIAL-IMPROVED", year_built: 1950, source_as_of: "2026-12-20", data: { address: "100 MAIN ST", mailing: "9 SAMPLE RD, TAMPA, FL", ownerState: "FL", marketState: "NJ", marketValue: 400000, marketValueSource: "NJ assessment", lastSaleDate: "2001-02-03", lastSalePrice: 0, lat: 40.7, lng: -74 } };
  function world(found: Record<string, unknown>[], allow = true) {
    const asked: string[] = [];
    vi.stubGlobal("Deno", { env: { get: (k: string) => ({ SUPABASE_URL: "https://db.example", SUPABASE_SERVICE_ROLE_KEY: "s", SUPABASE_ANON_KEY: "a" })[k] } });
    vi.stubGlobal("fetch", vi.fn(async (u: string | URL | Request, i?: RequestInit) => {
      const s = String(u);
      asked.push(s + (i?.body ?? ""));
      if (s.includes("arcgis")) return new Response('{"features":[]}');
      if (s.includes("rate_allow")) return new Response(String(allow || !String(i?.body).includes("record:")));
      if (s.includes("/rpc/find_addresses")) return new Response(JSON.stringify(found));
      if (s.includes("market_parcels?")) return new Response(JSON.stringify([row]));
      if (s.includes("app_config")) return new Response('[{"value":"cook,philadelphia,cuyahoga"}]');
      return new Response(s.includes("/rpc/") ? "null" : "[]");
    }));
    return asked;
  }
  const post = (body: unknown) => handle(new Request("https://f.example", { method: "POST", headers: { Authorization: `Bearer ${token}` }, body: JSON.stringify(body) }));
  const hit = { kind: "p", market: "nj-statewide", id: "77", n: 0, address: "100 MAIN ST", zip: "07030", state: "NJ" };

  it("lists houses from any loaded county", async () => {
    world([hit]);
    const b = await (await post({ action: "suggest", q: "100 main" })).json();
    expect(b.houses).toEqual([{ address: "100 MAIN ST", zip: "07030", place: "NJ", line: "100 MAIN ST, 07030", ref: "p|nj-statewide|77" }]);
  });
  it("shows the county record, spends no analysis and never a price", async () => {
    const asked = world([hit]);
    for (const body of [{ address: "100 Main St, Hoboken, NJ 07030" }, { address: "100 MAIN ST, 07030", ref: "p|nj-statewide|77" }]) {
      const r = await post(body);
      expect(r.status).toBe(200);
      const { record } = await r.json();
      expect(record).toMatchObject({ address: "100 MAIN ST", owner: "SAMPLE OWNER LLC", countyValue: 400000, lastSale: { date: "2001-02-03", price: null }, signals: ["out_of_state", "long_held"] });
      expect(record.why).not.toMatch(/VERIFY|Atlas/);
    }
    expect(asked.some((u) => u.includes("take_analysis"))).toBe(false);
  });
  it("asks when two towns have the address, and limits records an hour", async () => {
    world([hit, { ...hit, id: "78", zip: "07040" }]);
    const r = await post({ address: "100 Main St, Springfield, NJ" });
    expect(await r.json()).toMatchObject({ code: "choose", choices: [{ zip: "07030" }, { zip: "07040" }] });
    world([hit], false);
    expect((await post({ address: "100 MAIN ST, 07030", ref: "p|nj-statewide|77" })).status).toBe(429);
  });
});
