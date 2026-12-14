// `npm run bench -w @ares/rellm [market=sales.json ...]`: prints RE-Bench. With market files (from bench/snapshot.ts),
// adds the ARV backtest for each market.
import { existsSync, readFileSync, writeFileSync, appendFileSync } from "node:fs";
import { MARKETS } from "../../engine/src/coverage";
import type { Sale } from "../../engine/src/types";
import { gatesPass, markdown, runBench } from "./score";

const SOURCES: Record<string, string> = Object.fromEntries(MARKETS.map((m) => [m.id, `${m.prices} (${m.name})`]));
const markets = process.argv.slice(2).filter((a) => a.includes("=")).flatMap((a) => {
  const [market, file] = a.split("=");
  // A market whose county didn't answer in the snapshot is skipped, not a failed bench.
  if (!existsSync(file)) { console.error(`${market}: no sales file (${file}), skipped`); return []; }
  return [{ market, sales: JSON.parse(readFileSync(file, "utf8")) as Sale[], source: SOURCES[market] ?? market }];
});
const report = await runBench(markets);
const md = markdown(report);
console.log(md);
if (process.env.BENCH_OUT) {
  writeFileSync(`${process.env.BENCH_OUT}/report.md`, md);
  writeFileSync(`${process.env.BENCH_OUT}/report.json`, JSON.stringify(report, null, 2));
}
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, md);
if (!gatesPass(report)) {
  console.error("RE-Bench gates failed");
  process.exit(1);
}
