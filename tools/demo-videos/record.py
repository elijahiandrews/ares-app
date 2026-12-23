import asyncio, sys, base64, os, shutil, json
from playwright.async_api import async_playwright
from mock import Backend, setup
GLIDE = """([y, ms]) => new Promise(done => {
  const el = [...document.querySelectorAll('div')].filter(d => d.scrollHeight > d.clientHeight + 40 && getComputedStyle(d).overflowY.match(/auto|scroll/)).sort((a, b) => b.clientHeight - a.clientHeight)[0];
  y = Math.min(y, el.scrollHeight - el.clientHeight); const y0 = el.scrollTop, t0 = performance.now(), e = t => t < .5 ? 4*t*t*t : 1 - Math.pow(-2*t + 2, 3) / 2;
  const step = now => { const k = Math.min(1, (now - t0) / ms); el.scrollTop = y0 + (y - y0) * e(k); k < 1 ? requestAnimationFrame(step) : done(); };
  requestAnimationFrame(step); })"""
async def glide(pg, y, ms): await pg.evaluate(GLIDE, [y, ms])
async def main(name):
    phone = name.startswith("phone"); W, H = (390, 844) if phone else (1280, 784)
    out = f"frames-{name}"; shutil.rmtree(out, ignore_errors=True); os.makedirs(out)
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--no-sandbox", "--hide-scrollbars"])
        ctx = await b.new_context(viewport={"width": W, "height": H}, device_scale_factor=2 if phone else 1, is_mobile=phone, has_touch=phone, timezone_id=os.environ.get("REC_TZ", "America/Chicago"))
        pg = await ctx.new_page(); be = Backend(); await setup(pg, be)
        await pg.goto("http://127.0.0.1:8790/?desk"); await pg.wait_for_timeout(4500)
        cdp = await ctx.new_cdp_session(pg); frames = []; going = True
        async def grab():
            import time
            while going:
                r = await cdp.send("Page.captureScreenshot", {"format": "jpeg", "quality": 93, "clip": {"x": 0, "y": 0, "width": W, "height": H, "scale": 2 if phone else 1}}); frames.append((time.time(), r["data"]))
        marks = {}
        async def mark(k):
            import time; marks[k] = time.time()
        task = asyncio.ensure_future(grab())
        await pg.wait_for_timeout(300)
        if name == "phone-analyze":
            await pg.get_by_role("button", name="Search", exact=False).first.tap(); await pg.wait_for_timeout(1400)
            box = pg.get_by_placeholder("Address, owner or contact").first; await box.tap(); await pg.wait_for_timeout(300)
            await pg.keyboard.type("1450 Sample Ave", delay=85); await pg.wait_for_timeout(450)
            await pg.keyboard.press("Enter"); await pg.wait_for_timeout(700); await mark("scan")
            await pg.get_by_text("Property found").first.wait_for(timeout=20000); await mark("found")
            await pg.wait_for_timeout(3000)
            for y in (395, 930, 1440): await glide(pg, y, 2200); await pg.wait_for_timeout(2300)
            await glide(pg, 0, 2600); await pg.wait_for_timeout(300); await mark("end")
        elif name == "phone-command":
            await pg.wait_for_timeout(3000)
            for y in (700, 1150): await glide(pg, y, 2600); await pg.wait_for_timeout(3500)
            await glide(pg, 0, 2600)
            await pg.wait_for_timeout(1500)
        elif name == "analyze":
            await pg.mouse.move(640, 500); await pg.wait_for_timeout(1500)
            box = pg.get_by_placeholder("Analyze an address").first
            bb = await box.bounding_box(); await pg.mouse.move(bb["x"] + 90, bb["y"] + bb["height"]/2, steps=20); await pg.wait_for_timeout(250)
            await box.click(); await pg.wait_for_timeout(300)
            await pg.keyboard.type("1450 Sample Ave", delay=85); await pg.wait_for_timeout(450)
            await pg.keyboard.press("Enter"); await pg.wait_for_timeout(700); await mark("scan")
            await pg.get_by_text("Start this deal").first.wait_for(timeout=20000); await mark("found")
            await pg.mouse.move(700, 560, steps=25); await pg.wait_for_timeout(3600)
            await glide(pg, 640, 2600); await pg.wait_for_timeout(3400)
            await glide(pg, 0, 2200); await pg.wait_for_timeout(600)
        else:  # the day and its deals, run the agents, the command center visual at work, the funnel and the eight agents, back up
            await pg.mouse.move(700, 420, steps=10); await pg.wait_for_timeout(2600)
            await pg.get_by_text("8 agents on").first.click(); await pg.wait_for_timeout(700)  # the agents panel in the top bar
            btn = pg.get_by_text("Run agents now").first; bb = await btn.bounding_box()
            await pg.mouse.move(bb["x"] + 40, bb["y"] + 8, steps=30); await pg.wait_for_timeout(300); await btn.click()
            await pg.wait_for_timeout(1700); await pg.keyboard.press("Escape")
            await pg.mouse.move(640, 640, steps=20)
            y = await pg.evaluate("document.querySelector('canvas').getBoundingClientRect().top")
            await glide(pg, y - 67 - 60, 2400); await pg.wait_for_timeout(13000)
            await glide(pg, 9999, 2600); await pg.wait_for_timeout(3600)
            await glide(pg, 0, 2600); await pg.wait_for_timeout(900)
        going = False; await task
        await b.close()
    for i, (t, d) in enumerate(frames): open(f"{out}/{i:05d}.jpg", "wb").write(base64.b64decode(d))
    json.dump({"ts": [t for t, _ in frames], "marks": marks}, open(f"{out}.json", "w"))
    print(name, len(frames), "frames", frames[-1][0] - frames[0][0], "s", marks)
asyncio.run(main(sys.argv[1]))
