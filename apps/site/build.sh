#!/usr/bin/env bash
# Builds acqdesk.app: the marketing page at / and the web app at /app.
# Run from apps/mobile after `npx expo export --platform web --output-dir dist`.
set -euo pipefail
OUT="${1:-dist}"
mv "$OUT/index.html" "$OUT/app.html"
cp ../site/index.html ../site/confirm.html ../site/og.png ../site/logo-512.png ../site/apple-touch-icon.png "$OUT/"
printf '/app/*  /app.html  200\n' > "$OUT/_redirects"
