# Homepage demo videos

The clips on acqdesk.app are the real web app, run against a sample-data backend (`mock.py`): every street is "Sample ...", every buyer is invented, the ZIPs are 12345-12347 so no market is named, no account is touched.

1. `npx esbuild gen.ts --bundle --platform=node --outfile=/tmp/gen.js && node /tmp/gen.js > answer.json` (the Analyze answer, made by the engine from invented sales)
2. Put Rajdhani 500/600/700 and Share Tech Mono 400 woff2 files (from @fontsource) in `fonts/` as named in `mock.py`.
3. `cd apps/mobile && npx expo export -p web --output-dir /tmp/appweb`, then serve it: `cd /tmp/appweb && python3 -m http.server 8790`
4. `python3 record.py analyze|command|phone-analyze|phone-command` (Playwright + Chrome), then `python3 assemble.py <same name>` → `out/demo-<name>.mp4/.webm`
5. Copy to `apps/site/video/` (`demo-analyze-v3`, `demo-command-center-v3`, `phone-analyze-v3`, `phone-command-center-v3`; bump the suffix and the names in `index.html` on each re-record so browsers and the CDN fetch the new clips) and take a poster `.jpg` from each.

Desktop clips are 1280×784 (the app down to the funnel row, nothing cut mid-line); phone clips are 390×844 at 2x. The homepage frames use exactly these aspect ratios. The satellite map tiles (Esri, or basemap.nationalmap.gov without the key) aren't reachable from the recording workspace, so the Analyze clips cut from pressing GO straight to the answer.
