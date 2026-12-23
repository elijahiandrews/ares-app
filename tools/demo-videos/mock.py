"""Sample-data backend for recording the real Acq.Desk web build. Every street is 'Sample ...', every buyer invented."""
import json, time, base64, uuid, datetime as dt, random
random.seed(4)
UID = "00000000-0000-4000-8000-000000000002"  # not the app's own sample visitor (…0001), so the signed-in app opens
EXP = int(time.time()) + 86400 * 3
def b64(d): return base64.urlsafe_b64encode(json.dumps(d).encode()).decode().rstrip("=")
JWT = b64({"alg": "HS256", "typ": "JWT"}) + "." + b64({"sub": UID, "role": "authenticated", "exp": EXP, "aud": "authenticated", "email": "sample@acqdesk.app"}) + ".sig"
USER = {"id": UID, "aud": "authenticated", "role": "authenticated", "email": "sample@acqdesk.app", "app_metadata": {}, "user_metadata": {}, "created_at": "2026-11-01T00:00:00Z"}
SESSION = {"access_token": JWT, "refresh_token": "r", "expires_at": EXP, "expires_in": 86400, "token_type": "bearer", "user": USER}
NOW = dt.datetime.now(dt.timezone.utc)
iso = lambda t: t.isoformat().replace("+00:00", "Z")
PROFILE = {"id": UID, "full_name": "Sample Investor", "email": "sample@acqdesk.app", "phone": "+15555550100", "title_company": "Example Title Co", "sender_name": "Sample Investor", "call_listening": False, "home_state": "MI",
  "markets": ["12345", "12346", "12347"], "strategy": "flip", "price_min": 20000, "price_max": 150000, "min_fee": 10000, "buyer_percent_of_arv": 0.7,
  "onboarded_at": "2026-11-01T00:00:00Z", "rehab_light": 25, "rehab_medium": 40, "rehab_heavy": 60, "mode": "investor", "max_budget": None,
  "sqft_min": None, "sqft_max": None, "year_built_min": None, "off_market": False, "comped": True, "agents_ran_at": iso(NOW - dt.timedelta(minutes=6))}
ANSWER = json.load(open(__import__("os").path.join(__import__("os").path.dirname(__file__), "answer.json")))
NOW = dt.datetime.now(dt.timezone.utc)
iso = lambda t: t.isoformat().replace("+00:00", "Z")
STREETS = ["SAMPLE AVE", "SAMPLE ST", "SAMPLE CT", "SAMPLE PL", "SAMPLE BLVD", "SAMPLE DR", "SAMPLE LN", "SAMPLE RD"]
STAGES = ["lead"] * 6 + ["analyzing"] * 2 + ["offer_sent"] * 3 + ["under_contract", "at_title", "closed"]
DEALS = []
for i, st in enumerate(STAGES):
    sq = 1200 + random.randint(0, 800); lo = round(sq * random.uniform(158, 190), -3); hi = lo + round(lo * 0.12, -3); rehab = round(sq * 60 * 1.15, -2)  # full gut until seen, the app's default
    mo = max(0, round(lo * 0.7 - rehab) // 100 * 100)  # no profit target; rounded down like the engine
    addr = "1450 SAMPLE AVE" if i == 0 else f"{random.randint(2, 98) * 100 + random.randint(1, 60)} {STREETS[i % 8]}"
    d = {"id": str(uuid.UUID(int=1000 + i)), "address": addr, "zip": ["12345", "12346", "12347"][i % 3], "stage": st,
         "lat": None, "lng": None, "sqft": sq, "year_built": random.randint(1915, 1955),
         "arv_low": lo, "arv_high": hi, "rehab": rehab, "rehab_level": "heavy", "max_offer": mo, "offer_price": mo - [6500, 9000, 7500][i % 3] if st in ("offer_sent",) else None,
         "contract_price": mo - 4000 if st in ("under_contract", "at_title", "closed") else None, "assignment_price": None, "assigned_buyer": None, "buyer_price": None,
         "next_step": None, "next_step_at": None, "contract_path": None, "photo_paths": [], "share_id": f"s{i}", "answer": None, "notes": None,
         "closed_at": iso(NOW - dt.timedelta(days=3)) if st == "closed" else None, "created_at": iso(NOW - dt.timedelta(days=14 - i)), "updated_at": iso(NOW - dt.timedelta(hours=i)),
         "as_is": round(sq * 68, -3)}
    if i == 0: d.update(arv_low=ANSWER["valuation"]["lowArv"], arv_high=ANSWER["valuation"]["highArv"], max_offer=ANSWER["offer"]["maxOffer"], sqft=1680, year_built=1924, rehab=ANSWER["offer"]["rehab"], answer=ANSWER)
    DEALS.append(d)
def nice(a): return " ".join(w.capitalize() if not w.isdigit() else w for w in a.split())
def ev(agent, kind, body, mins, deal=None):
    return {"id": str(uuid.uuid4()), "agent": agent, "kind": kind, "body": body, "created_at": iso(NOW - dt.timedelta(minutes=mins)), "deal_id": deal and deal["id"], "deals": {"address": deal["address"]} if deal else None, "done_at": None, "due_at": None, "party": None}
def k(n): return f"${round(n/1000)}k"
def money(n): return f"${n:,.0f}"
BASE = [ev("logger", "brief", "Morning brief: Scout found 38 new leads, Analyst valued 24 (6 fit your buy box), 1 draft waiting for your OK, 4 tasks due today.", 190),
        ev("scout", "scan", "Scanned 12345, 12346, 12347 and found 38 new leads", 182)]
for j, d in enumerate(DEALS[2:8]):
    m = 170 - j * 22
    BASE += [ev("pricer", "price", f"Valued {d['address']}: fixed-up {k(d['arv_low'])}–{k(d['arv_high'])} from {random.randint(9,26)} renovated county sales, repairs about {k(d['rehab'])}, max offer {money(d['max_offer'])}", m, d),
             ev("offer", "offer", f"{d['address']} fits your buy box: offer up to {money(d['max_offer'])}", m - 2, d)]
BASE.sort(key=lambda e: e["created_at"], reverse=True)
d0 = DEALS[0]
LIVE = [ev("scout", "scan", "Scanned 12345, 12346, 12347 and found 12 new leads", 0),
        ev("pricer", "price", f"Valued {d0['address']}: fixed-up {k(d0['arv_low'])}–{k(d0['arv_high'])} from {len(ANSWER['valuation']['renovatedComps'])} renovated county sales, repairs about {k(ANSWER['offer']['rehab'])}, max offer {money(d0['max_offer'])}", 0, d0),
        ev("offer", "offer", f"{d0['address']} fits your buy box: offer up to {money(d0['max_offer'])}", 0, d0),
        ev("matchmaker", "match", f"{len(ANSWER['buyers'])} cash buyers bought near {d0['address']}, led by {ANSWER['buyers'][0]['name']}", 0, d0),
        ev("offer", "stage", f"Added {d0['address']} to your pipeline: fixed-up {money(d0['arv_low'])}–{money(d0['arv_high'])}, offer up to {money(d0['max_offer'])}", 0, d0),
        ev("envoy", "draft", "Drafted a reply to Sample Seller. It's waiting for your OK in Messages.", 0, DEALS[9]),
        ev("closer", "note", "Closing checklist ready: your title company or attorney prepares the purchase agreement", 0, DEALS[12])]
TASKS = [{"id": str(uuid.uuid4()), "deal_id": d["id"], "kind": "followup", "agent": a, "body": b, "due_at": iso(NOW), "done_at": None, "created_at": iso(NOW - dt.timedelta(hours=3)), "deals": {"address": d["address"]}, "party": None, "task_key": None}
         for d, a, b in [(DEALS[9], "envoy", "Call the seller back: they asked for a number by phone"), (DEALS[12], "closer", "Send the signed agreement to the title company"), (DEALS[10], "envoy", "No reply in 3 days. Follow up with the seller"), (DEALS[0], "offer", "Walk it or get photos before you make an offer")]]
WEEK = {"found": 214, "valued": 96, "fit": 31, "added": 14, "drafts": 22, "briefs": 7, "calls": 9, "texts": 26, "done": 18}

class Backend:
    def __init__(self): self.live = 0; self.lookup_delay = 1.8
    def events(self):
        out = []
        for j, e in enumerate(LIVE[: self.live]):
            e = dict(e); e["created_at"] = iso(dt.datetime.now(dt.timezone.utc) - dt.timedelta(seconds=(self.live - j) * 7)); out.append(e)
        return sorted(out, key=lambda e: e["created_at"], reverse=True) + BASE
    async def handle(self, route):
        r = route.request; u = r.url.split("supabase.co", 1)[1]; path = u.split("?")[0]
        single = "vnd.pgrst.object" in (r.headers.get("accept") or "")
        async def J(body, status=200, headers=None): await route.fulfill(status=status, json=body, headers={"access-control-allow-origin": "*", "access-control-expose-headers": "content-range", **(headers or {})})
        if r.method == "OPTIONS": return await route.fulfill(status=200, headers={"access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*"})
        if path.startswith("/auth/v1/user"): return await J(USER)
        if path.startswith("/auth/v1/"): return await J(SESSION)
        if path == "/functions/v1/lookup":
            import asyncio; await asyncio.sleep(self.lookup_delay); return await J(ANSWER)
        if path == "/functions/v1/agents":
            import asyncio; await asyncio.sleep(1.2); self.live = len(LIVE); PROFILE["agents_ran_at"] = iso(dt.datetime.now(dt.timezone.utc)); return await J({"scout": 12, "priced": 1, "added": 1, "tasks": 2})
        if path.startswith("/functions/v1/"): return await J({})
        if path == "/rest/v1/rpc/my_week": return await J(WEEK)
        if path.startswith("/rest/v1/rpc/"): return await J(None)
        t = path.split("/rest/v1/")[1]
        if r.method == "HEAD":
            if t == "deal_events": return await route.fulfill(status=200, headers={"content-range": f"0-0/{len(BASE) + self.live}", "access-control-allow-origin": "*", "access-control-expose-headers": "content-range"})
            n = {"status=neq.dismissed&fits_box": 31, "priced_at": 96}.get(next((x for x in ["status=neq.dismissed&fits_box", "priced_at"] if x in u), ""), 214) if t == "leads" else 0
            return await route.fulfill(status=200, headers={"content-range": f"0-0/{n}", "access-control-allow-origin": "*", "access-control-expose-headers": "content-range"})
        if r.method != "GET": return await J([] if not single else {}, 201)
        if t == "profiles": return await J(PROFILE if single else [PROFILE])
        if t == "deals":
            rows = DEALS
            if "id=eq." in u: rows = [d for d in DEALS if d["id"] in u]
            return await J(rows[0] if single and rows else rows)
        if t == "deal_events":
            if "kind=eq.followup" in u: return await J(TASKS)
            rows = self.events()
            if "deal_id=eq." in u: rows = [e for e in rows if e["deal_id"] and e["deal_id"] in u]
            if "limit=1" in u: rows = rows[:1]
            return await J(rows[0] if single and rows else rows)
        return await J({} if single else [])
FONT_CSS = """@font-face{font-family:Rajdhani;font-weight:500;src:url(https://fonts.gstatic.com/r500.woff2)}@font-face{font-family:Rajdhani;font-weight:600;src:url(https://fonts.gstatic.com/r600.woff2)}@font-face{font-family:Rajdhani;font-weight:700;src:url(https://fonts.gstatic.com/r700.woff2)}@font-face{font-family:'Share Tech Mono';src:url(https://fonts.gstatic.com/stm.woff2)}"""
FONTS = {"r500": "rajdhani-latin-500-normal.woff2", "r600": "rajdhani-latin-600-normal.woff2", "r700": "rajdhani-latin-700-normal.woff2", "stm": "share-tech-mono-latin-400-normal.woff2"}
async def setup(page, be):
    await page.route("**/*supabase.co/**", be.handle)
    async def fonts(route):
        if "googleapis" in route.request.url: return await route.fulfill(body=FONT_CSS, content_type="text/css")
        key = route.request.url.rsplit("/", 1)[1].split(".")[0]
        return await route.fulfill(path=__import__("os").path.join(__import__("os").path.dirname(__file__), "fonts", FONTS[key]), content_type="font/woff2")
    await page.route("**/fonts.googleapis.com/**", fonts); await page.route("**/fonts.gstatic.com/**", fonts)
    await page.route("**/*nationalmap.gov/**", lambda r: r.abort())
    await page.route("**/*arcgis.com/**", lambda r: r.abort())
    await page.add_init_script("localStorage.setItem('acq_cookie_choice', 'no')")
    await page.add_init_script(f"localStorage.setItem('sb-hnonwatsxxmhwypbjtzt-auth-token', {json.dumps(json.dumps(SESSION))})")
