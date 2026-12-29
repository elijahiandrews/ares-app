// Fulton County, GA public map layers for the bench: paging, and which ZIP a spot is in.
export const GIS = "https://services1.arcgis.com/AQDHTHDrZzfsFsB5/arcgis/rest/services";
export const post = async (url: string, body: Record<string, string>): Promise<any> => {
  for (let i = 0; ; i++) try {
    const b = await (await fetch(`${url}/query`, { method: "POST", body: new URLSearchParams({ f: "json", ...body }), signal: AbortSignal.timeout(90_000) })).json() as any;
    if (b.error) throw new Error(JSON.stringify(b.error));
    return b;
  } catch (e) { if (i > 4) throw e; await new Promise((s) => setTimeout(s, 3000 * (i + 1))); }
};

type Ring = [number, number][];
const inside = (r: Ring, x: number, y: number) => { let i = false; for (let k = 0, j = r.length - 1; k < r.length; j = k++) if (r[k][1] > y !== r[j][1] > y && x < ((r[j][0] - r[k][0]) * (y - r[k][1])) / (r[j][1] - r[k][1]) + r[k][0]) i = !i; return i; };
const zips = ((await post(`${GIS}/ZipCodes/FeatureServer/0`, { where: "1=1", outFields: "ZipCode", outSR: "4326", maxAllowableOffset: "0.0001" })).features as any[])
  .flatMap((f) => (f.geometry.rings as Ring[]).map((r) => ({ zip: String(f.attributes.ZipCode), r, x0: Math.min(...r.map((p) => p[0])), x1: Math.max(...r.map((p) => p[0])), y0: Math.min(...r.map((p) => p[1])), y1: Math.max(...r.map((p) => p[1])) })));
export const zipAt = (x: number, y: number) => zips.find((z) => x >= z.x0 && x <= z.x1 && y >= z.y0 && y <= z.y1 && inside(z.r, x, y))?.zip ?? "";

