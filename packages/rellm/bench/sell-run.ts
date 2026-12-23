// `npx tsx bench/sell-run.ts <snapshot.json ...>`: grades each sell-backtest snapshot and writes the report
// (`$BENCH_OUT/sell-report.md` and `.json`). It reports; it has no pass/fail gate, because nothing ships from it
// without a merge.
import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { runSell, sellMarkdown, type SellSnapshot } from "./sell";

const files = process.argv.slice(2).filter((f) => existsSync(f));
if (!files.length) {
  console.error("sell backtest: no snapshot file, nothing graded");
  process.exit(0);
}
const reports = files.map((f) => runSell(JSON.parse(readFileSync(f, "utf8")) as SellSnapshot));
const md = reports.map(sellMarkdown).join("\n");
console.log(md);
if (process.env.BENCH_OUT) {
  writeFileSync(`${process.env.BENCH_OUT}/sell-report.md`, md);
  writeFileSync(`${process.env.BENCH_OUT}/sell-report.json`, JSON.stringify(reports, null, 2));
}
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, md);
