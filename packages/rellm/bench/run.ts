// `npm run bench -w @ares/rellm [sales.json]`: prints RE-Bench. With a sales file (from bench:live), adds the ARV backtest.
import { readFileSync } from "node:fs";
import type { Sale } from "../../engine/src/types";
import { gatesPass, markdown, runBench } from "./score";

const file = process.argv[2];
const sales = file ? { sales: JSON.parse(readFileSync(file, "utf8")) as Sale[], source: "City of Detroit sales records" } : undefined;
const report = await runBench(sales);
console.log(markdown(report));
if (!gatesPass(report)) {
  console.error("RE-Bench gates failed");
  process.exit(1);
}
