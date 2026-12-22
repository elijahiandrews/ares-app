import { afterEach, describe, expect, it, vi } from "vitest";
import { countyLine, matchScore, pickHouse, rankHouses, readAddress, type House } from "../src/addressSearch";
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
