// Grades `lastSales.ts` on Illinois: every market home sale of a year, valued from what was recorded before it.
//   npx tsx packages/rellm/bench/last-sales.ts <mydec.csv> [year] [every nth sale]
// The file is the state's own export (data.illinois.gov it54-y4c6, homes, deed recorded); it holds names, so it stays out
// of the repo and only counts are printed.
import { createReadStream } from "node:fs";
import { createInterface } from "node:readline";
import { keyOf, readAddress } from "../../engine/src/addressSearch";
import { SALE_VALUE, valueFromSales, type RecordedSale, type SaleValue } from "../../engine/src/lastSales";

const [file, year = "2026", nth = "1"] = process.argv.slice(2);
const cells = (l: string) => { const o: string[] = []; let c = "", q = false; for (const ch of l) { if (ch === '"') q = !q; else if (ch === "," && !q) { o.push(c); c = ""; } else c += ch; } o.push(c); return o; };
type Row = RecordedSale & { county: string };
const streets = new Map<string, Row[]>(), tests: { row: Row; key: string }[] = [], seen = new Set<string>();
let head: string[] = [], total = 0, buf = "";
for await (const part of createInterface({ input: createReadStream(file) })) {
  buf = buf ? `${buf} ${part}` : part; // a quoted field can run over a line
  if ((buf.match(/"/g)?.length ?? 0) % 2) continue;
  const c = cells(buf); buf = "";
  if (!head.length) { head = c; continue; }
  const g = (k: string) => c[head.indexOf(k)] ?? "";
  const price = Number(g("price")), day = g("d").slice(0, 10), zip = g("zip").slice(0, 5), parcel = g("pin").replace(/\D/g, "");
  const bad = c.slice(head.indexOf("c0"), head.indexOf("c16") + 1).includes("true") || Number(g("parcels") || 1) > 1;
  const id = `${g("county")}|${g("doc")}|${parcel}`;
  if (bad || !(price >= 20_000) || !day || !zip || seen.has(id)) continue;
  seen.add(id);
  const row: Row = { address: g("street"), zip, day, price, market: true, parcel: parcel || undefined, county: g("county") };
  const t = readAddress(row.address), k = keyOf(t.line, t.unit), key = `${zip}|${k.name.join(" ")}`;
  if (!k.name.length || !k.number) { if (day.startsWith(year)) total++; continue; }
  (streets.get(key) ?? streets.set(key, []).get(key)!).push(row);
  if (day.startsWith(year)) { total++; if (total % Number(nth) === 0) tests.push({ row, key }); }
}
interface Got { price: number; v: SaleValue; county: string }
const got: Got[] = [], why = new Map<string, number>();
for (const { row, key } of tests) {
  const a = valueFromSales("IL", row, streets.get(key)!, row.day, 2);
  if (a.value) got.push({ price: row.price, v: a.value, county: row.county });
  else { const w = a.why.replace(/\$[\d,]+ on [\d-]+/, "$X"); why.set(w, (why.get(w) ?? 0) + 1); }
}
const med = (x: number[]) => x.sort((a, b) => a - b)[Math.floor(x.length / 2)], pc = (n: number) => `${(100 * n).toFixed(1)}%`;
const show = (name: string, r: Got[]) => r.length >= 50 && console.log(`${name.padEnd(30)} n=${String(r.length).padStart(6)}  typical miss ${pc(med(r.map((x) => Math.abs(x.v.mid / x.price - 1))))}  low 15%+ too high ${pc(r.filter((x) => x.v.low / x.price > 1.15).length / r.length)}  middle 15%+ too high ${pc(r.filter((x) => x.v.mid / x.price > 1.15).length / r.length)}  in range ${pc(r.filter((x) => x.price >= x.v.low && x.price <= x.v.high).length / r.length)}`);
console.log(`Illinois ${year}: ${total} market home sales, ${tests.length} tried, ${got.length} valued (${pc(got.length / tests.length)}); limits ${JSON.stringify(SALE_VALUE)}`);
show("all", got);
show("own sale and street", got.filter((x) => x.v.own && x.v.street)); show("own sale only", got.filter((x) => x.v.own && !x.v.street)); show("street only", got.filter((x) => !x.v.own));
for (const [n, lo, hi] of [["$100k to $250k", 1e5, 2.5e5], ["$250k to $500k", 2.5e5, 5e5], ["$500k and up", 5e5, 1e12]] as const) show(`valued ${n}`, got.filter((x) => x.v.mid >= lo && x.v.mid < hi));
for (const c of ["Cook", "DuPage", "Lake", "Will", "Kane", "McHenry", "Winnebago", "Madison", "St. Clair", "Sangamon", "Peoria", "Champaign", "Boone"]) show(c, got.filter((x) => x.county === c));
const cheap = got.filter((x) => x.v.boughtUnder); show("bought cheap for its street", cheap);
const by = new Map<string, Got[]>(); for (const g of got) (by.get(g.county) ?? by.set(g.county, []).get(g.county)!).push(g);
const graded = [...by].filter(([, r]) => r.length >= 200), fails = graded.filter(([, r]) => med(r.map((x) => Math.abs(x.v.mid / x.price - 1))) > 0.181 || r.filter((x) => x.v.low / x.price > 1.15).length / r.length > 0.187);
console.log(`counties with 200+ graded: ${graded.length}; missing the bar: ${fails.map(([c]) => c).join(", ") || "none"}`);
for (const [w, n] of [...why].sort((a, b) => b[1] - a[1])) console.log(`no value (${pc(n / tests.length)}): ${w}`);
