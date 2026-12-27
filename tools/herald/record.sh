#!/usr/bin/env bash
# Records today's app (sample data) for Herald's videos: bash tools/herald/record.sh <work folder> -> <work folder>/out/demo-phone-*.mp4
set -euo pipefail
repo="$(cd "$(dirname "$0")/../.." && pwd)"; work="$(mkdir -p "$1" && cd "$1" && pwd)"
cd "$repo"; [ -d node_modules ] || npm ci --no-audit --no-fund
cp tools/demo-videos/*.py "$work/"; mkdir -p "$work/fonts" "$work/npm"
npx esbuild tools/demo-videos/gen.ts --bundle --platform=node --outfile="$work/gen.js" --log-level=error; node "$work/gen.js" > "$work/answer.json"
(cd "$work/npm" && npm init -y >/dev/null && npm i --silent --no-audit --no-fund @fontsource/rajdhani @fontsource/share-tech-mono)
cp "$work"/npm/node_modules/@fontsource/rajdhani/files/rajdhani-latin-{500,600,700}-normal.woff2 "$work"/npm/node_modules/@fontsource/share-tech-mono/files/share-tech-mono-latin-400-normal.woff2 "$work/fonts/"
(cd apps/mobile && npx expo export -p web --output-dir "$work/appweb" >/dev/null)
python3 -m http.server 8790 --directory "$work/appweb" >/dev/null 2>&1 & srv=$!; trap 'kill $srv' EXIT; sleep 1
cd "$work"; for c in phone-analyze phone-command; do python3 record.py $c; python3 assemble.py $c; done
