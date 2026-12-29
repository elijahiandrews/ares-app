"""Rule check for one Herald video script. python3 lint.py video.json -> {"ok", "fails", "warns"}; exit 1 on a fail.
Moved here from the project's Herald Lint (Nov 30 to Dec 18, 2026) when Herald became video-only (Elijah, Dec 26, 2026)."""
import datetime, json, re, sys
BANNED = [
    r"detroit address",  # "any address" (Elijah, Dec 26, 2026)
    r"a\.r\.e\.s", r"\brellm\b", r"\bpricer\b", r"\bherald\b", r"\bdeal desk\b", r"\bandrews\b", r"\belijah\b",  # internal names, the founder
    r"\bhest[ae]a?\b", r"hestia[^.\n]{0,40}\b(llm|language model|trained model|ai model)\b", r"\b(llm|language model|trained model|ai model)[^.\n]{0,40}hestia",
    r"open[- ]?sourced? (ai |a\.i\. )?(model|llm|weights)", r"\bopen weights\b",
    r"\b\d{1,3}(\.\d+)?% (accura|right|correct)", r"\bmost accurate\b", r"\b(first|only|best) (ai|app|software|tool)\b",
    r"buyer blast", r"\bblast(s|ing)?\b", r"\bdispo\b", r"texts? (your )?buyers (for you|automatically|on its own)",
    r"fire your wholesaler", r"stop paying (a |the |your )?wholesaler", r"\bkeep the fee\b", r"wholesaler['’]?s? fee",
    r"(instead of|without|skip|ditch|cut out|no more|don't need|do not need) (paying )?(a |the |your )?wholesalers?", r"\bmiddle ?m[ae]n\b",
    r"first[- ]time (home ?)?buyers?", r"\bfirst home\b",
    r"passive income", r"get rich", r"guarantee", r"\b(make|earn|made|earned) \$", r"financial freedom", r"\bquit your job\b", r"\ba month wholesaling\b",
    r"game[- ]?chang", r"\bunlock", r"\bleverag", r"revolutionar", r"cutting[- ]edge", r"supercharge", r"\bseamless", r"\bdelve", r"next[- ]level",
    r"\bday \d+\b", r"still being built", r"\bno users\b", r"\b0 (deals|users|customers)", r"\bbeta\b", r"\bmvp\b",
    r"\blicensed\b", r"\bbrokerage\b", r"\blaw firm\b", r"\blegal advice\b", r"(drafts?|writes?) (the |your |a )?(contract|purchase agreement)", r"\bmortgage rate", r"\btax advice\b",
    r"cold[- ]call", r"auto[- ]?dial", r"calls (sellers|owners|leads) for you", r"\bcrypto", r"\bequity stake\b", r"\binvest in (us|acq)",
    r"\bact now\b", r"\blast chance\b", r"\btoday only\b", r"\bhurry\b", r"profit target", r"\bprojected profit\b", r"zillow|propstream|batchleads|redfin|dealmachine",
]
WRONG_NAME = re.compile(r"Acq\.\s+Desk|AcqDesk|Acq Desk|ACQ\.?\s?DESK")
URL = re.compile(r"(https?://\S+|www\.\S+|\b[a-z0-9-]+\.(?:com|app|io|net|org|co|ai)\b\S*)", re.I)
OURS = re.compile(r"^(https?://)?acqdesk\.app(/\S*)?$", re.I)
STREET = re.compile(r"\b\d{2,6}\s+[A-Z][a-z]+(\s[A-Z][a-z]+)?\s(St|Street|Ave|Avenue|Rd|Road|Blvd|Dr|Drive|Ln|Lane|Ct|Court|Way|Pl|Place)\b")
PHONE = re.compile(r"\(?\b\d{3}\)?[-.\s]\d{3}[-.\s]\d{4}\b"); TAG = re.compile(r"(?<![\w&])#\w+")
# Parts of each recording that may be shown (clean in two separate recordings; the scrolling drifts by up to 2 s). The deal cards at the start and end of phone-command say "projected profit".
CLIPS = {"phone-analyze": (0, 17.5), "phone-command": (11.3, 14.5)}
TYPES = {"hook", "clip", "math", "stat", "end"}

def screen(s):
    out = [s.get(k, "") for k in ("kicker", "text", "num", "source", "ask", "cta", "sub")] + [x for r in s.get("rows", []) for x in r] + list(s.get("total", []))
    return " ".join(str(x) for x in out if x).replace("*", "")

def money(x): return float(re.sub(r"[^\d.]", "", x) or 0)

def lint(v, today=None):
    today = today or datetime.date.today(); F, W = [], []; sc = v.get("scenes", []); posts = v.get("posts", {})
    if not re.fullmatch(r"\d{4}-\d\d-\d\d-[a-z0-9-]+", v.get("id", "")): F.append("id must look like 2026-12-27-short-name")
    if v.get("avatar") not in ("Investors", "Wholesalers"): F.append("avatar must be Investors or Wholesalers")
    if not v.get("claims"): F.append("claims is empty: list every number and product claim with where it came from")
    if not sc or sc[0]["type"] != "hook" or sc[-1]["type"] != "end": F.append("must open with a hook and close with an end card")
    sec = sum(s.get("sec", 0) for s in sc)
    if not 12 <= sec <= 45: F.append(f"{sec:.1f} s long (12 to 45)")
    if not any(s["type"] == "clip" for s in sc): F.append("no clip of the real app")
    for i, s in enumerate(sc, 1):
        if s["type"] not in TYPES: F.append(f"scene {i}: unknown type {s['type']}"); continue
        n = len(screen(s).split())
        if n / 3.6 > s["sec"]: F.append(f"scene {i}: {n} words need {n / 3.6:.1f} s, has {s['sec']}")
        if s["type"] == "hook" and (len(s["text"].split()) > 12 or s["sec"] > 3.5): F.append(f"scene {i}: hook over 12 words or 3.5 s")
        if s["type"] == "clip":
            lo, hi = CLIPS.get(s.get("clip"), (0, -1))
            if v.get("avatar") == "Wholesalers":  # the recordings are the Investor version: keep its label and its fee-less max offer off screen
                lo, hi = {"phone-analyze": (10, 14.5)}.get(s.get("clip"), (0, -1))
                if s.get("focusY", 0) < 110: F.append(f"scene {i}: Wholesalers clip needs focusY 110 or more")
            if not (lo <= s.get("from", -1) and s.get("from", 0) + s["sec"] <= hi): F.append(f"scene {i}: {s.get('clip')} may only be shown from {lo} to {hi} s")
        if s["type"] == "stat" and not s.get("source"): F.append(f"scene {i}: a number with no source on screen")
        if s["type"] == "math":
            if "example" not in s.get("kicker", "Example").lower(): F.append(f"scene {i}: math must be labeled Example")
            r = [money(x[1]) for x in s["rows"]]
            want = 4 if v.get("avatar") == "Wholesalers" else 3  # a wholesaler's max offer also subtracts the fee they set
            if len(r) != want or abs(r[1] - sum(r[2:]) - money(s["total"][1])) > 1: F.append(f"scene {i}: rows must be value, value x %, repairs{', your fee' if want == 4 else ''}, and must add up"); continue
            m = re.search(r"(\d+)%", s["rows"][1][0])
            if not m or abs(r[0] * int(m[1]) / 100 - r[1]) > 1: F.append(f"scene {i}: the % line doesn't match its numbers")
    for net in ("instagram", "youtube", "x", "facebook"):
        if not posts.get(net, {}).get("text"): F.append(f"no {net} text")
    # The ask comes first (Elijah, Dec 29, 2026): the maker shows it from the first frame; each post says it before "more" cuts it off
    end = sc[-1] if sc else {}; ask = end.get("ask", "Check any address free")
    if not OURS.match(end.get("cta", "")): F.append("end card cta must be an acqdesk.app address: it is on screen the whole video")
    if len(ask) > 24 or len(end.get("cta", "")) > 18: F.append("ask over 24 characters or cta over 18: too long for the bar on screen")
    for net in ("instagram", "youtube", "x", "facebook"):
        if ask.lower() not in posts.get(net, {}).get("text", "")[:125].lower(): F.append(f"{net} text must say '{ask}' in its first 125 characters")
    text = "\n".join([screen(s) for s in sc] + [str(p.get(k, "")) for p in posts.values() for k in ("title", "text")]); low = text.lower()
    for pat in BANNED:
        m = re.search(pat, low)
        if m: F.append(f"banned phrase: '{m[0]}'")
    if WRONG_NAME.search(text): F.append(f"name must be 'Acq.Desk', found '{WRONG_NAME.search(text)[0]}'")
    for u in (u.rstrip(".,;:!?)") for u in URL.findall(text.replace("Acq.Desk", ""))):
        if not OURS.match(u): F.append(f"link other than acqdesk.app: {u}")
    for name, rx in (("street address", STREET), ("phone number", PHONE)):
        if rx.search(text): F.append(f"{name}: {rx.search(text)[0]}")
    if today >= datetime.date(2027, 1, 1) and re.search(r"free (until|till|through) (launch|jan)|no card needed", low): F.append("before-launch offer used after January 1, 2027")
    x, ig, yt = (posts.get(k, {}) for k in ("x", "instagram", "youtube"))
    if len(re.sub(r"https?://\S+", "u" * 23, x.get("text", ""))) > 280: F.append("X text over 280")
    if len(TAG.findall(x.get("text", ""))) > 1: F.append("more than 1 hashtag on X")
    if x and "utm_source=x" not in x.get("text", ""): F.append("X text needs one https://acqdesk.app link with utm_source=x")
    if "utm_source=facebook" not in posts.get("facebook", {}).get("text", ""): F.append("Facebook text needs one https://acqdesk.app link with utm_source=facebook")
    if not 3 <= len(TAG.findall(ig.get("text", ""))) <= 5: F.append("Instagram needs 3 to 5 hashtags")
    if URL.search(ig.get("text", "").replace("Acq.Desk", "")): F.append("no link in an Instagram caption")
    if not 1 <= len(yt.get("title", "")) <= 70: F.append("YouTube title must be 1 to 70 characters")
    if re.search(r"\bmao\b", low) and "max" not in low: W.append("spell out max allowable offer once")
    if "$" in text: W.append("dollar figures: each one must be in claims, from data.json, a published price, or the sample house")
    return {"id": v.get("id"), "ok": not F, "fails": F, "warns": W, "seconds": round(sec, 1)}

if __name__ == "__main__":
    r = lint(json.load(open(sys.argv[1]))); print(json.dumps(r, indent=1)); sys.exit(0 if r["ok"] else 1)
