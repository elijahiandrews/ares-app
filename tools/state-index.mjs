// Rewrites packages/engine/src/stateIndex.ts from FHFA's quarterly state file. Run it when a new quarter is out.
import { readFileSync, writeFileSync } from "node:fs";
const URL_ = "https://www.fhfa.gov/hpi/download/quarterly_datasets/hpi_po_state.txt", FILE = "packages/engine/src/stateIndex.ts";
const r = await fetch(URL_);
if (!r.ok) throw new Error(`FHFA answered ${r.status}`);
const by = {};
for (const line of (await r.text()).split("\n").slice(1)) {
  const [state, year, , nsa] = line.split("\t");
  if (/^[A-Z]{2}$/.test(state) && Number(year) >= 2010) (by[state] ??= []).push(Math.round(Number(nsa) * 10));
}
const sizes = new Set(Object.values(by).map((v) => v.length));
if (Object.keys(by).length !== 51 || sizes.size !== 1) throw new Error("The file's layout changed; nothing was written.");
const head = readFileSync(FILE, "utf8").split("= {\n")[0].replace(/read \d{4}-\d\d-\d\d/, `read ${new Date().toISOString().slice(0, 10)}`);
writeFileSync(FILE, `${head}= {\n${Object.keys(by).sort().map((k) => `  ${k}: [${by[k].join(",")}],`).join("\n")}\n};\n`);
