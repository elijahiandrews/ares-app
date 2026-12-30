"""The AI test user's browser: keeps one Chrome open on the private copy and answers one command at a time.
Text of the screen with numbered buttons and fields, or a picture. Nothing off this machine loads."""
import json, os, re, sys, time
from http.server import BaseHTTPRequestHandler, HTTPServer
from playwright.sync_api import sync_playwright

BASE = os.environ.get("APP_BASE", "http://127.0.0.1:5600")
DIR = os.environ.get("TEST_USER_DIR", "/tmp/sim")
SHOTS = os.path.join(DIR, "shots"); os.makedirs(SHOTS, exist_ok=True)

INIT = """(() => {
  if (window.__sim) return; window.__sim = 1;
  const R = Date; let off = 0;
  const get = () => { try { const x = new XMLHttpRequest(); x.open('GET', '%s/__sim/now', false); x.send(); off = JSON.parse(x.responseText).offset; } catch (e) {} };
  get(); setInterval(() => { fetch('%s/__sim/now').then(r => r.json()).then(j => { off = j.offset; }).catch(() => {}); }, 1000);
  class D extends R { constructor(...a) { if (a.length) super(...a); else super(R.now() + off); } static now() { return R.now() + off; } }
  window.Date = D;
  window.__opened = [];
  window.open = (u) => { window.__opened.push(String(u)); return null; };
  document.addEventListener('click', (e) => { const a = e.target.closest && e.target.closest('a[href]'); if (a && /^(tel|sms|mailto):/.test(a.href)) { e.preventDefault(); window.__opened.push(a.href); } }, true);
})()""" % (BASE, BASE)

LOOK = """(start) => {
  let n = start; const out = [];
  const ROLES = 'a[href],button,input,textarea,select,[role=button],[role=link],[role=tab],[role=checkbox],[role=radio],[role=switch],[role=menuitem],[role=textbox]';
  const shown = (e) => { const s = getComputedStyle(e); if (s.visibility === 'hidden' || s.display === 'none' || Number(s.opacity) === 0) return false; const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
  const words = (e) => (e.innerText || '').replace(/\\s+/g, ' ').trim();
  const walk = (e) => {
    if (e.nodeType === 3) { const t = e.data.replace(/\\s+/g, ' ').trim(); if (t) out.push({ t }); return; }
    if (e.nodeType !== 1 || /^(SCRIPT|STYLE|NOSCRIPT|SVG|CANVAS|IFRAME)$/i.test(e.tagName) || e.getAttribute('aria-hidden') === 'true') return;
    if (getComputedStyle(e).display === 'none') return;
    if (e.matches(ROLES) || (e.getAttribute('tabindex') === '0' && !e.querySelector(ROLES))) {
      if (!shown(e)) return;
      n++; e.setAttribute('data-sim', n);
      const role = e.getAttribute('role') || ({ A: 'link', INPUT: e.type === 'checkbox' ? 'checkbox' : 'field', TEXTAREA: 'field', SELECT: 'choice' })[e.tagName] || 'button';
      const field = /^(INPUT|TEXTAREA)$/.test(e.tagName), al = e.getAttribute('aria-label') || '', tx = words(e);
      let s = field ? (al || e.placeholder || '') + ' = "' + (e.type === 'password' ? '*'.repeat(e.value.length) : e.value) + '"' + (al && e.placeholder && !e.value ? ' (hint: ' + e.placeholder + ')' : '') : (tx || al || '(no words)');
      if (!field && al && tx && al !== tx && !tx.includes(al)) s += ' {' + al.slice(0, 90) + '}';
      const st = []; if (e.getAttribute('aria-checked') === 'true' || e.checked) st.push('on'); if (e.getAttribute('aria-selected') === 'true') st.push('selected'); if (e.getAttribute('aria-expanded') === 'true') st.push('open'); if (e.getAttribute('aria-disabled') === 'true' || e.disabled) st.push('greyed out');
      out.push({ t: '[' + n + '] ' + (field ? 'field: ' : role === 'link' ? 'link: ' : '') + s.slice(0, 400) + (st.length ? ' (' + st.join(', ') + ')' : ''), k: 1 });
      if (!field) for (const c of e.querySelectorAll(ROLES)) if (shown(c) && !c.hasAttribute('data-simskip')) { n++; c.setAttribute('data-sim', n); out.push({ t: '   [' + n + '] ' + (words(c) || c.getAttribute('aria-label') || c.placeholder || '').slice(0, 120), k: 1 }); }
      return;
    }
    if (e.childNodes.length) {
      if ([...e.childNodes].every((c) => c.nodeType === 3 || (c.nodeType === 1 && getComputedStyle(c).display.startsWith('inline') && !c.querySelector(ROLES) && !c.matches(ROLES)))) { if (!shown(e)) return; const t = words(e); if (t) out.push({ t }); return; }
      for (const c of e.childNodes) walk(c);
    }
  };
  for (const e of document.querySelectorAll('[data-sim]')) e.removeAttribute('data-sim');
  walk(document.body);
  return { n, out: out.map((o) => o.t) };
}"""

pw = sync_playwright().start()
size = {"width": int(os.environ.get("APP_W", 1440)), "height": int(os.environ.get("APP_H", 900))}
ctx = pw.chromium.launch_persistent_context(os.path.join(DIR, "chrome"), executable_path="/usr/bin/google-chrome", args=["--no-sandbox"], viewport=size, timezone_id="America/Detroit", locale="en-US", accept_downloads=True, reduced_motion="reduce")
ctx.add_init_script(INIT)
blocked = {}
def route(r):
    u = r.request.url
    if u.startswith(BASE) or u.startswith("data:") or u.startswith("blob:"): return r.continue_()
    h = re.sub(r"^https?://([^/]+).*", r"\1", u); blocked[h] = blocked.get(h, 0) + 1; r.abort()
ctx.route("**/*", route)
page = ctx.pages[0] if ctx.pages else ctx.new_page()
dialogs, errors, downloads, where = [], [], [], {}
def on_dialog(d):
    dialogs.append(f'{d.type}: "{d.message}" (answered OK)'); d.accept()
page.on("dialog", on_dialog)
page.on("pageerror", lambda e: errors.append(str(e)[:300]))
page.on("console", lambda m: errors.append(m.text[:300]) if m.type == "error" and "ERR_FAILED" not in m.text and "WebSocket" not in m.text else None)
def on_download(d):
    p = os.path.join(DIR, "downloads", d.suggested_filename); os.makedirs(os.path.dirname(p), exist_ok=True); d.save_as(p); downloads.append(d.suggested_filename)
page.on("download", on_download)

def settle(ms=600):
    try: page.wait_for_load_state("networkidle", timeout=5000)
    except Exception: pass
    page.wait_for_timeout(ms)
def look(part=1):
    global where
    n, lines, where = 0, [], {}
    for f in page.frames:
        if f != page.main_frame and not f.url.startswith(BASE): continue
        try: r = f.evaluate(LOOK, n)
        except Exception: continue
        for i in range(n + 1, r["n"] + 1): where[i] = f
        if f != page.main_frame: lines.append("--- page shown inside the app ---")
        n = r["n"]; lines += r["out"]
    top = next((i for i, x in enumerate(lines[:24]) if x.endswith("{Settings}")), None)
    if top is not None: lines = [" ".join(x.strip() for x in lines[: top + 1])] + lines[top + 1 :]
    note = []
    try: note = [f"(it opened: {u[:900]})" for u in page.evaluate("() => { const o = window.__opened || []; window.__opened = []; return o; }")]
    except Exception: pass
    note += [f"(pop-up) {d}" for d in dialogs] + [f"(downloaded: {d})" for d in downloads]; dialogs.clear(); downloads.clear()
    size = 170; pages = max(1, -(-len(lines) // size)); part = min(max(1, part), pages)
    return "\n".join(note + lines[(part - 1) * size: part * size] + ([f"--- part {part} of {pages}; `app look {part + 1}` for more ---"] if part < pages else []))
def el(n):
    n = int(n)
    if n not in where: raise ValueError(f"There's no [{n}] on this screen. Look again.")
    return where[n].locator(f'[data-sim="{n}"]').first
last_shot = [0]
def run(a):
    c, r = a[0], a[1:]
    if c == "look": return look(int(r[0]) if r else 1)
    if c == "click": el(r[0]).click(timeout=5000); settle(); return look()
    if c == "type":
        e = el(r[0])
        if not e.evaluate("(x) => /^(INPUT|TEXTAREA)$/.test(x.tagName)"): raise ValueError(f"[{r[0]}] isn't a field you can type in.")
        e.click(timeout=5000); e.fill(" ".join(r[1:])); settle(700); return look()
    if c == "press": page.keyboard.press(r[0]); settle(); return look()
    if c == "wait": page.wait_for_timeout(min(60, float(r[0])) * 1000); return look()
    if c == "back": page.go_back(); settle(); return look()
    if c == "reload": page.reload(); settle(1500); return look()
    if c == "open": page.goto(BASE + (r[0] if r else "/")); settle(1500); return look()
    if c == "find":
        t = " ".join(r).lower(); size0 = look(1); out = []; p = 1
        while True:
            s = look(p); out += [x for x in s.split("\n") if t in x.lower()]
            if f"part {p} of" not in s: break
            p += 1
        return "\n".join(out[:40]) or "Not on this screen."
    if c == "photo":
        if r: el(r[0]).scroll_into_view_if_needed(); page.wait_for_timeout(300)
        last_shot[0] += 1; p = os.path.join(SHOTS, f"{last_shot[0]:03d}.png"); page.screenshot(path=p); return f"Saved {p}"
    if c == "upload":
        with page.expect_file_chooser(timeout=5000) as fc: el(r[0]).click()
        fc.value.set_files(r[1]); settle(1500); return look()
    if c == "do":
        out = ""
        for step in r:
            out = run(step.split(" ", 2) if step.startswith("type ") else step.split(" "))
            if out.startswith("That didn't"): break
        return out
    if c == "_errors": x = list(errors); errors.clear(); return json.dumps({"errors": x, "blocked": blocked}, indent=1)
    if c == "_size": page.set_viewport_size({"width": int(r[0]), "height": int(r[1])}); settle(); return look()
    return "do \"STEP\" \"STEP\".. (several of these in a row) | look [part] | click N | type N TEXT | press Enter | find WORDS | back | reload | wait SECONDS | photo [N] | open PATH | upload N FILE"
class H(BaseHTTPRequestHandler):
    def do_POST(self):
        a = json.loads(self.rfile.read(int(self.headers["Content-Length"]))); t = time.time()
        try: out = run(a)
        except Exception as e: out = "That didn't work: " + str(e).split("\n")[0][:300]; 
        if a and not a[0].startswith("_"):
            with open(os.path.join(DIR, "app.log"), "a") as f: f.write(json.dumps({"at": time.time(), "cmd": a, "ms": int((time.time() - t) * 1000), "out": out[:1500]}) + "\n")
        b = out.encode(); self.send_response(200); self.send_header("Content-Length", str(len(b))); self.end_headers(); self.wfile.write(b)
    def log_message(self, *a): pass
print("browser up", flush=True)
HTTPServer(("127.0.0.1", int(os.environ.get("BROWSER_PORT", 5601))), H).serve_forever()
