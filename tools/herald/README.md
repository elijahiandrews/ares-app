# Herald's videos

Herald (the marketing agent) makes three vertical videos a day. These are its tools; nothing here is part of the app or the site.

1. `bash tools/herald/record.sh /tmp/rec` records the real app on sample data (uses `tools/demo-videos`).
2. Write a script like `example.json`, then `python3 tools/herald/lint.py video.json`.
3. `python3 tools/herald/make.py video.json --clips /tmp/rec/out --out /tmp/out` (add `--stills` for only the check image).

Scenes: `hook`, `clip` (the real app), `math` (a labeled example that must add up), `stat` (a number with its source on screen), `end`. `*stars*` turn words green. 12 to 45 seconds.

The ask comes first (Elijah, Dec 29, 2026): `make.py` puts a green "Check any address free / acqdesk.app/check" button under the opening hook from the first frame, then pins it above every scene until the end card. It reads the end card's `cta`, and `ask` if you set one. Keep the opening hook to about 8 words so it fits. Each post says the ask in its first 125 characters, right after the hook; `lint.py` refuses one that doesn't.

 The maker refuses a script that breaks a rule or a scene whose text leaves the safe area. The music is made by `make.py` from sine waves, so there is nothing to license. Needs Chrome, ffmpeg, the Inter font, and Python with playwright and numpy.

`phone-command` shows "projected profit" on its deal cards, so `lint.py` only allows the part with the agents.
