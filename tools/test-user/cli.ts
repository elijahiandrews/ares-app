// One command, one answer, saved between calls: desk <command> or life <command>. See README.md.
import { existsSync, readFileSync, writeFileSync, appendFileSync, mkdirSync } from "node:fs";
import { gunzipSync, gzipSync } from "node:zlib";
import { Game } from "./game";

const dir = process.env.TEST_USER_DIR ?? "/tmp/test-user";
const file = `${dir}/state.bin`;
const [who, ...rest] = process.argv.slice(2);
mkdirSync(dir, { recursive: true });
if (who === "new") {
  writeFileSync(file, gzipSync(JSON.stringify({ s: Game.fresh(Number(rest[0] ?? 7)), b: null })));
  writeFileSync(`${dir}/log.jsonl`, "");
  console.log("ready");
} else {
  if (!existsSync(file)) throw new Error("Start one first: cli.ts new SEED");
  const { s, b } = JSON.parse(gunzipSync(readFileSync(file)).toString());
  const g = new Game(s);
  if (b) g.setBrief(b);
  const at = { day: s.day, min: s.min }, out = g.run([who, ...rest]);
  console.log(out);
  writeFileSync(file, gzipSync(JSON.stringify({ s: g.s, b: g.briefText })));
  appendFileSync(`${dir}/log.jsonl`, JSON.stringify({ ...at, cmd: [who, ...rest].join(" "), out }) + "\n");
}
