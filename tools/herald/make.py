"""Herald's video maker: a script (JSON) in, a finished 1080x1920 video out. Free: no paid model, no stock, no voice.
  python3 make.py video.json --clips <folder with demo-phone-analyze.mp4, demo-phone-command.mp4> --out <folder>
Writes <id>.mp4, <id>-cover.jpg and <id>-check.jpg (stills from every scene: look at it before posting).
Refuses a script that fails lint.py, and a scene whose text leaves the safe area. Clips come from tools/demo-videos."""
import argparse, asyncio, glob, json, os, re, shutil, subprocess, sys, tempfile, wave
import numpy as np
from playwright.async_api import async_playwright
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from lint import lint
HERE = os.path.dirname(os.path.abspath(__file__)); FPS = 30

def music(path, sec, cuts, seed):
    """An original bed made from sine waves here, so there is no licence to clear."""
    sr = 44100; n = int(sec * sr); out = np.zeros(n + sr); r = np.random.default_rng(seed); beat = 60 / 104
    def add(at, x):
        i = int(at * sr)
        if 0 <= i < n: out[i:i + len(x)] += x[:len(out) - i]
    def tone(f, d, a, dec): t = np.arange(int(d * sr)) / sr; return a * np.sin(2 * np.pi * f * t) * np.exp(-t * dec) * np.minimum(1, t * 200)
    roots = [55.0, 43.65, 65.41, 49.0]; b = 0
    while b * beat < sec:
        root = roots[(b // 8) % 4]
        if b % 2 == 0:
            t = np.arange(int(.28 * sr)) / sr; add(b * beat, .5 * np.sin(2 * np.pi * (48 * t + 9 * (1 - np.exp(-t * 32)))) * np.exp(-t * 13))
        else: add(b * beat, r.normal(0, .035, int(.09 * sr)) * np.exp(-np.arange(int(.09 * sr)) / sr * 50))
        add(b * beat, tone(root, beat, .16, 3))
        for h in (0, .5): add((b + h) * beat, tone(root * 4 * [1, 1.5, 2, 2.4 if root == 55 else 2.5][int(r.integers(4))], .5, .05, 7))
        b += 1
    for c in cuts: add(c, tone(880, .35, .07, 14))
    out = out[:n]; f = int(.8 * sr); out[-f:] *= np.linspace(1, 0, f); out = np.tanh(out * 1.2) * .7
    with wave.open(path, "wb") as w: w.setnchannels(1); w.setsampwidth(2); w.setframerate(sr); w.writeframes((out * 32767).astype("<i2").tobytes())

async def main(a):
    spec = json.load(open(a.script)); res = lint(spec); print(json.dumps(res, indent=1))
    if not res["ok"]: sys.exit("not made: fix the fails above")
    os.makedirs(a.out, exist_ok=True); tmp = tempfile.mkdtemp(); frames = {}
    for s in spec["scenes"]:
        if s["type"] == "clip" and s["clip"] not in frames:
            d = f"{tmp}/{s['clip']}"; os.makedirs(d)
            subprocess.run(["ffmpeg", "-v", "error", "-i", f"{a.clips}/demo-{s['clip']}.mp4", "-vf", f"fps={FPS}", "-q:v", "2", f"{d}/%05d.jpg"], check=True)
            frames[s["clip"]] = sorted(glob.glob(d + "/*.jpg"))
    base = f"{a.out}/{spec['id']}"
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path=os.environ.get("CHROME", "/usr/bin/google-chrome"), args=["--no-sandbox", "--allow-file-access-from-files"])
        pg = await b.new_page(viewport={"width": 1080, "height": 1920}); await pg.goto("file://" + HERE + "/page.html")
        total = await pg.evaluate("s => load(s)", spec["scenes"]); starts = np.cumsum([0] + [s["sec"] for s in spec["scenes"]])
        def src(t):
            i = min(int(np.searchsorted(starts, t, "right")) - 1, len(spec["scenes"]) - 1); s = spec["scenes"][i]
            if s["type"] != "clip": return ""
            fs = frames[s["clip"]]; return "file://" + fs[min(len(fs) - 1, int((s["from"] + t - starts[i]) * FPS))]
        async def shot(t): await pg.evaluate("([t, f]) => draw(t, f)", [t, src(t)]); return await pg.screenshot(type="jpeg", quality=94)
        bad = []; stills = []
        for i, s in enumerate(spec["scenes"]):  # stills, checked before the long render
            t = float(starts[i + 1]) - .15; f = f"{tmp}/still{len(stills)}.jpg"; open(f, "wb").write(await shot(t)); stills.append(f)
            if s["type"] == "clip": f = f"{tmp}/still{len(stills)}.jpg"; open(f, "wb").write(await shot(float(starts[i]) + .5)); stills.append(f)  # where the clip starts, too
            bad += [f"scene {i + 1}: {x}" for x in await pg.evaluate("audit()")]
        subprocess.run(["ffmpeg", "-v", "error", "-y", "-framerate", "1", "-i", f"{tmp}/still%d.jpg", "-vf", f"scale=360:-1,tile={len(stills)}x1", "-frames:v", "1", f"{base}-check.jpg"], check=True)
        if bad: sys.exit("not made, text outside the safe area:\n" + "\n".join(bad))
        shutil.copy(stills[0], f"{base}-cover.jpg")
        if a.stills: return
        music(f"{tmp}/m.wav", total, starts[1:-1], sum(map(ord, spec["id"])))
        ff = subprocess.Popen(["ffmpeg", "-v", "error", "-y", "-f", "image2pipe", "-c:v", "mjpeg", "-framerate", str(FPS), "-i", "-", "-i", f"{tmp}/m.wav", "-vf", "scale=out_color_matrix=bt709:out_range=tv,format=yuv420p", "-c:v", "libx264", "-preset", "veryfast", "-crf", "18", "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709", "-c:a", "aac", "-b:a", "160k", "-af", "loudnorm=I=-16:TP=-1.5", "-ar", "44100", "-shortest", "-movflags", "+faststart", f"{base}.mp4"], stdin=subprocess.PIPE)
        for k in range(int(total * FPS)): ff.stdin.write(await shot(k / FPS))
        ff.stdin.close()
        if ff.wait(): sys.exit("ffmpeg failed")
        await b.close()
    shutil.rmtree(tmp); print(f"{base}.mp4", round(float(total), 1), "s")
ap = argparse.ArgumentParser(); ap.add_argument("script"); ap.add_argument("--clips", required=True); ap.add_argument("--out", default="out"); ap.add_argument("--stills", action="store_true", help="only the check image")
asyncio.run(main(ap.parse_args()))
