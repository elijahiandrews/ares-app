"""Builds the blog, press page, sitemap and robots.txt for acqdesk.app.

Run from the repo root:  python3 apps/site/src/build_pages.py
Writes into apps/site/. Articles live in apps/site/src/posts.py.
"""
import html
import json
import pathlib
import re

from posts import POSTS
from product_pages import VALUED_PLACES, cta_box, learn_body, pricing_body

SITE = pathlib.Path(__file__).resolve().parent.parent
ROOT = SITE.parent.parent
BASE = "https://acqdesk.app"
# The browser-tab and search title of every page ends with the name and this line
# (Elijah, 2026-12-22). Share titles (og, twitter) keep the page's own title.
# Wording and the name without its period: Elijah, 2026-12-26.
SITE_TITLE = "AcqDesk - Agentic Operating System"


def tab_title(title):
    name = title.removesuffix("AcqDesk").removesuffix(" · ")
    return f"{name} · {SITE_TITLE}" if name else SITE_TITLE


def page(path, title, description, body, ld=None, og_type="website", head_extra=""):
    url = f"{BASE}{path}"
    ld_tag = f'<script type="application/ld+json">{json.dumps(ld)}</script>' if ld else ""
    t, d = html.escape(title), html.escape(description)
    tt = html.escape(tab_title(title))
    return f"""<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>{tt}</title>
<meta name="description" content="{d}" />
<meta name="theme-color" content="#366948" />
<link rel="canonical" href="{url}" />
<link rel="icon" href="/favicon.ico" sizes="any" />
<link rel="apple-touch-icon" href="/apple-touch-icon.png" />
<meta property="og:type" content="{og_type}" />
<meta property="og:site_name" content="AcqDesk" />
<meta property="og:title" content="{t}" />
<meta property="og:description" content="{d}" />
<meta property="og:url" content="{url}" />
<meta property="og:image" content="{BASE}/og.png?v=20261229" />
<meta name="twitter:card" content="summary_large_image" />
<meta name="twitter:title" content="{t}" />
<meta name="twitter:description" content="{d}" />
<meta name="twitter:image" content="{BASE}/og.png?v=20261229" />
<script src="/config.js"></script>
<script src="/embed.js"></script>
<script src="/analytics.js" defer></script>
<link rel="preconnect" href="https://fonts.googleapis.com" />
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
<link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;700;800&display=swap" rel="stylesheet" />
<link rel="stylesheet" href="/legal.css" />
{head_extra}{ld_tag}
</head>
<body>
<a class="skip" href="#main">Skip to content</a>
<nav aria-label="Main"><div class="wrap">
  <a class="brand" href="/?home" aria-label="AcqDesk home"><img src="/logo-512.png" alt="" /></a>
  <div class="navlinks"><a class="t" href="/pricing">Pricing</a><a class="t" href="/learn">Learn</a><a class="t signed-out" href="/?login">Log in</a><a class="pill" href="/home#waitlist">Start free today</a></div>
</div></nav>
{body}
<footer><div class="wrap">
  <span>© 2026 AcqDesk</span>
  <span class="links"><a href="/?home">Home</a><a href="/pricing">Pricing</a><a href="/learn">Learn</a><a href="/laws">Wholesaling laws</a><a href="/blog">Blog</a><a href="/about">About</a><a href="/press">Press</a><a href="/contact">Contact</a><a href="/terms">Terms</a><a href="/privacy">Privacy</a><a href="/privacy#cookie-choices" data-cookie-choices>Cookie choices</a><a href="mailto:hello@acqdesk.app">hello@acqdesk.app</a></span>
</div></footer>
<script src="/topbar.js" defer></script>
<script src="/waitlist.js" defer></script>
</body>
</html>
"""


CTA = cta_box()



def wholesale_rules():
    """The dated, sourced state rules Closer uses (packages/engine/src/wholesaleRules.ts): one table for both."""
    import re
    src = (ROOT / "packages" / "engine" / "src" / "wholesaleRules.ts").read_text()
    rows = re.findall(r'(\w\w): \{ state: "\w\w", rule: "([^"]+)", source: "([^"]+)", checked: "([\d-]+)" \}', src)
    if not rows:
        raise SystemExit("wholesaleRules.ts: no rules found")
    return rows


STATE_NAMES = {"CT": "Connecticut", "MO": "Missouri", "LA": "Louisiana", "OH": "Ohio", "OR": "Oregon", "IL": "Illinois", "MI": "Michigan"}


def laws_body(rows):
    checked = max(r[3] for r in rows)
    trs = "\n".join(
        f"      <tr><th>{html.escape(STATE_NAMES.get(st, st))}</th><td>{html.escape(rule[0].upper() + rule[1:])}.</td><td>{html.escape(source)}, checked {nice_date(day)}</td></tr>"
        for st, rule, source, day in rows
    )
    return f"""<main class="wrap" id="main">
  <div class="crumbs"><a href="/learn">‹ Learn</a></div>
  <article class="doc">
    <h1>Wholesaling laws by state, 2026</h1>
    <p class="date">Checked {nice_date(checked)}. Not legal advice: laws change, and your title company or a real estate attorney in your state has the final word.</p>
    <p class="lede">Wholesaling is legal across the country. A growing number of states now regulate it: registration, written disclosures to the seller, cancellation rights or limits on how often you can assign a contract without a license. Here is what we've checked so far, state by state, with the source for each.</p>
    <div class="scroll-x" role="region" aria-label="Table" tabindex="0" style="margin-top:24px">
    <table>
      <tr><th>State</th><th>What applies</th><th>Source</th></tr>
{trs}
    </table>
    </div>
    <h2>Every other state</h2>
    <p>We haven't checked it yet. That doesn't mean there's no rule: ask your title company or a real estate attorney before you sign or assign a contract there, and check your state's real estate commission for licensing rules.</p>
    <h2>How AcqDesk uses this</h2>
    <p>In Wholesaler mode, the closing checklist names the rule for your state, with its source and the date we checked it, and points you to your title company or attorney. AcqDesk makes checklists only; it never drafts contracts or disclosures.</p>
    {CTA}
  </article>
</main>"""


# Machine-readable copies of what a blog page shows (2026-12-23). Search and AI engines read these.
# Rule: nothing goes in here that a reader can't also see on the page. No hidden text, no text
# written for crawlers only, no instructions to other software.
FEED_LINK = f'<link rel="alternate" type="application/atom+xml" title="The AcqDesk Blog" href="{BASE}/blog/feed.xml" />\n'
ORG = {"@type": "Organization", "name": "AcqDesk", "url": BASE, "logo": {"@type": "ImageObject", "url": f"{BASE}/logo-512.png"}}
# Blog posts are signed by the founder (Elijah, 2026-12-23: "sign the post with my name Elijah Andrews, the author
# and founder of acqdesk at the end"). The name also appears on /about and in the homepage's "Who makes AcqDesk?"
# answer, and in the structured data that repeats them; nowhere else on the site. Posts dated
# before SIGNED_FROM keep the "AcqDesk Team" byline; a post can opt out with "signed": False.
FOUNDER = "Elijah Andrews"
SIGNED_FROM = "2026-12-23"
# Who makes AcqDesk, for people and for search and AI engines. The owner is the one NOTICE names.
# The official accounts are the ones linked in the homepage footer, plus the public code.
PROFILES = [
    ("X", "https://x.com/acqdesk"),
    ("Instagram", "https://www.instagram.com/acqdesk.app/"),
    ("Facebook", "https://www.facebook.com/profile.php?id=1493022423894511"),
    ("YouTube", "https://www.youtube.com/channel/UCFCZnuTOGWE1ynSi7PiC-9Q"),
    ("GitHub", "https://github.com/elijahiandrews/ares-app"),
]
MAKER = f"AcqDesk is made and owned by {FOUNDER}, its founder."
# Other ways people type the name, so a search for "acq desk" finds the site too (Elijah, 2026-12-30). /about prints
# the first two; copy everywhere else says "AcqDesk". The domain comes last, as Google's site-name guide suggests.
ALSO_WRITTEN = ["Acq Desk", "Acq.Desk", "acqdesk.app"]
ABOUT_LEDE = "AcqDesk (also written Acq Desk or Acq.Desk) is real estate software for wholesalers, investors and homebuyers. Its eight AI agents find off-market owners in public county records, value houses from dated county sales and work out a maximum offer for the user to approve."
ABOUT_FAQ = [
    ("Who created AcqDesk?", f"{FOUNDER} created AcqDesk and is its founder."),
    ("Who owns AcqDesk?", MAKER),
    ("Is it AcqDesk, Acq Desk or Acq.Desk?", "AcqDesk, one word. Acq Desk and Acq.Desk are the same product. The official website is acqdesk.app."),
    ("Is AcqDesk open source?", "Yes. The code is public on GitHub under the Apache 2.0 license."),
    ("When does AcqDesk launch?", "Paid plans open on January 1, 2027 for the waitlist and January 2, 2027 for everyone."),
]


def signed(p):
    return p.get("signed", p["date"] >= SIGNED_FROM)


def byline(p):
    return FOUNDER if signed(p) else "AcqDesk Team"


def sign_off(p):
    if not signed(p):
        return ""
    return f'<p style="margin-top:36px"><b>{FOUNDER}</b><br />Author and founder of AcqDesk</p>'


def maker_graph():
    """Who makes AcqDesk, as structured data. Every fact here is printed on /about."""
    return [
        {"@type": "Organization", "@id": f"{BASE}/#organization", "name": "AcqDesk", "alternateName": ALSO_WRITTEN, "url": BASE,
         "logo": f"{BASE}/logo-512.png", "email": "hello@acqdesk.app", "founder": {"@id": f"{BASE}/about#founder"},
         "sameAs": [u for _, u in PROFILES]},
        {"@type": "Person", "@id": f"{BASE}/about#founder", "name": FOUNDER, "jobTitle": "Founder", "url": f"{BASE}/about",
         "worksFor": {"@id": f"{BASE}/#organization"}},
        {"@type": "SoftwareApplication", "@id": f"{BASE}/#app", "name": "AcqDesk", "alternateName": ALSO_WRITTEN, "url": BASE,
         "description": ABOUT_LEDE, "applicationCategory": "BusinessApplication", "operatingSystem": "Web",
         "creator": {"@id": f"{BASE}/about#founder"}, "publisher": {"@id": f"{BASE}/#organization"}},
    ]


def about_body():
    faq = "\n".join(f"    <h3>{html.escape(q)}</h3>\n    <p>{html.escape(a)}</p>" for q, a in ABOUT_FAQ)
    links = ", ".join(f'<a href="{html.escape(u)}">{n}</a>' for n, u in PROFILES)
    return f"""<main class="wrap" id="main">
  <article class="doc" style="margin-top:40px">
    <h1>About AcqDesk</h1>
    <p class="lede">{html.escape(ABOUT_LEDE)}</p>
    <p><b>{html.escape(MAKER)}</b></p>

    <h2>Fast facts</h2>
    <table>
      <tr><th>Product</th><td>AcqDesk, a business app that runs on the web</td></tr>
      <tr><th>Founder and owner</th><td>{FOUNDER}</td></tr>
      <tr><th>Official website</th><td><a href="/?home">acqdesk.app</a></td></tr>
      <tr><th>Official accounts</th><td>{links}</td></tr>
      <tr><th>Contact</th><td><a href="mailto:hello@acqdesk.app">hello@acqdesk.app</a></td></tr>
    </table>

    <h2>Questions</h2>
{faq}
    <p>Writing about AcqDesk? The <a href="/press">press page</a> has the logo and a short description.</p>
    {CTA}
  </article>
</main>"""


def home_maker():
    """Keeps the structured data on / and /home in step with /about (both pages are written by hand).

    Google reads a site's name only from the page at the root of the domain, which is the web app's page."""
    path = SITE / "home.html"
    app = ROOT / "apps" / "mobile" / "public" / "index.html"
    graph = [{"@type": "WebSite", "@id": f"{BASE}/#website", "name": "AcqDesk", "alternateName": ALSO_WRITTEN, "url": f"{BASE}/",
              "publisher": {"@id": f"{BASE}/#organization"}}] + maker_graph()[:2]
    tag = json.dumps({"@context": "https://schema.org", "@graph": graph})

    def fill(file):
        return re.subn(r"(<!-- maker:start[^>]*-->\n).*?(<!-- maker:end -->)",
                       lambda m: f'{m[1]}<script type="application/ld+json">{tag}</script>\n{m[2]}', file.read_text(), flags=re.S)

    app_text, n = fill(app)
    if n != 1:
        raise SystemExit("apps/mobile/public/index.html: the maker block is missing")
    text, n = fill(path)
    if n != 1 or MAKER not in text:
        raise SystemExit("home.html: the maker block or the \"Who makes AcqDesk?\" answer is missing or out of step")
    if VALUED_PLACES not in text:
        raise SystemExit("home.html: the \"Which markets\" answer doesn't list the places in product_pages.VALUED_PLACES")
    path.write_text(text)
    app.write_text(app_text)


def plain(markup):
    """Visible text of an HTML fragment (tags and inline SVG drawing removed)."""
    text = re.sub(r"<svg.*?</svg>", " ", markup, flags=re.S)
    return html.unescape(re.sub(r"\s+", " ", re.sub(r"<[^>]+>", " ", text))).strip()


def findings_block(p):
    """Optional post field "findings": a list of plain sentences, shown at the top of the post."""
    items = p.get("findings") or []
    if not items:
        return ""
    lis = "".join(f"<li>{html.escape(f)}</li>" for f in items)
    return f'<div class="formula" style="font-weight:500"><b>Key findings</b><ul>{lis}</ul></div>'


def faq_block(p):
    """Optional post field "faq": a list of (question, answer) in plain text, shown at the end of the post."""
    items = p.get("faq") or []
    if not items:
        return ""
    rows = "".join(f"<h3>{html.escape(q)}</h3><p>{html.escape(a)}</p>" for q, a in items)
    return f"<h2>Questions</h2>{rows}"


def post_ld(p, path):
    url = f"{BASE}{path}"
    article = {
        "@type": "Article",
        "@id": f"{url}#article",
        "headline": p["title"],
        "description": p["description"],
        "datePublished": p["date"],
        "dateModified": p.get("updated", p["date"]),
        "author": ({"@type": "Person", "name": FOUNDER, "jobTitle": "Founder", "worksFor": {"@type": "Organization", "name": "AcqDesk", "url": BASE}}
                   if signed(p) else {"@type": "Organization", "name": "AcqDesk", "url": BASE}),
        "publisher": ORG,
        "mainEntityOfPage": url,
        "image": f"{BASE}/og.png?v=20261229",
        "articleSection": p["tag"],
        "inLanguage": "en-US",
        "isAccessibleForFree": True,
        "wordCount": len(plain(p["body"]).split()),
        "timeRequired": f"PT{p['minutes']}M",
    }
    if p.get("findings"):
        article["abstract"] = " ".join(p["findings"])
    if p.get("sources"):  # list of (name, url): the sources linked in the post
        article["citation"] = [{"@type": "CreativeWork", "name": n, "url": u} for n, u in p["sources"]]
    graph = [
        article,
        {"@type": "BreadcrumbList", "itemListElement": [
            {"@type": "ListItem", "position": 1, "name": "Blog", "item": f"{BASE}/blog"},
            {"@type": "ListItem", "position": 2, "name": p["title"], "item": url},
        ]},
    ]
    if p.get("faq"):
        graph.append({"@type": "FAQPage", "mainEntity": [
            {"@type": "Question", "name": q, "acceptedAnswer": {"@type": "Answer", "text": a}} for q, a in p["faq"]
        ]})
    if p.get("dataset"):  # dict: name, description, and optionally temporalCoverage, spatialCoverage
        d = p["dataset"]
        graph.append({"@type": "Dataset", "name": d["name"], "description": d["description"], "url": url,
                      "creator": ORG, "isAccessibleForFree": True,
                      **{k: d[k] for k in ("temporalCoverage", "spatialCoverage") if k in d}})
    return {"@context": "https://schema.org", "@graph": graph}


def atom_feed(posts):
    entries = "".join(
        f"""  <entry>
    <title>{html.escape(p['title'])}</title>
    <link href="{BASE}/blog/{p['slug']}" />
    <id>{BASE}/blog/{p['slug']}</id>
    <published>{p['date']}T00:00:00Z</published>
    <updated>{p.get('updated', p['date'])}T00:00:00Z</updated>
    <author><name>{byline(p)}</name></author>
    <summary>{html.escape(p['description'])}</summary>
    <category term="{html.escape(p['tag'])}" />
  </entry>
""" for p in posts)
    newest = max(p.get("updated", p["date"]) for p in posts)
    return f"""<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <title>The AcqDesk Blog</title>
  <subtitle>Research and guides on AI and real estate, built on public county records.</subtitle>
  <link href="{BASE}/blog/feed.xml" rel="self" />
  <link href="{BASE}/blog" />
  <id>{BASE}/blog</id>
  <updated>{newest}T00:00:00Z</updated>
  <author><name>AcqDesk</name></author>
{entries}</feed>
"""


def llms_txt(posts):
    """/llms.txt: a plain index of the site for AI engines. Same facts as the pages; nothing extra."""
    lines = [
        "# AcqDesk",
        "",
        "> AcqDesk is an agentic operating system for real estate, built for wholesalers, investors and solo homebuyers. Eight AI agents find off-market owners in public county records, value houses from dated county sales and work out a maximum offer from the user's own numbers. The user approves every offer before any number goes out.",
        "",
        "Articles on the blog may be quoted with a link to the page they come from. Each article names its sources and the date range of its data.",
        "",
        "## Blog",
    ]
    lines += [f"- [{p['title']}]({BASE}/blog/{p['slug']}): {p['description']}" for p in posts]
    lines += [
        "",
        "## Pages",
        f"- [Learn]({BASE}/learn): guides, free tools and a six-step tour",
        f"- [Wholesaling laws by state]({BASE}/laws): which states regulate wholesaling, with the source for each; not legal advice",
        f"- [Pricing]({BASE}/pricing): plans and prices",
        f"- [About]({BASE}/about): {MAKER}",
        f"- [Press]({BASE}/press): company facts and contact",
        "",
        "## Feeds",
        f"- [Blog feed (Atom)]({BASE}/blog/feed.xml)",
        f"- [Sitemap]({BASE}/sitemap.xml)",
        "",
    ]
    return "\n".join(lines)


def nice_date(iso):
    import datetime
    return datetime.date.fromisoformat(iso).strftime("%B %-d, %Y")


def build():
    written = []
    posts = sorted(POSTS, key=lambda p: p["date"], reverse=True)
    for p in posts:
        path = f"/blog/{p['slug']}"
        ld = post_ld(p, path)
        body = f"""<main class="wrap" id="main">
  <div class="crumbs"><a href="/learn">‹ Learn</a> · {html.escape(p['tag'])}</div>
  <article class="doc">
    <h1>{html.escape(p['title'])}</h1>
    <p class="meta">{nice_date(p['date'])} · {p['minutes']} min read · {byline(p)}</p>
    {findings_block(p)}
    {p['body']}
    {faq_block(p)}
    {sign_off(p)}
    {CTA}
  </article>
</main>"""
        (SITE / "blog" / f"{p['slug']}.html").write_text(page(path, f"{p['title']} · AcqDesk", p["description"], body, ld, "article", FEED_LINK))
        written.append((path, p["date"]))

    cards = "\n".join(
        f"""  <a class="post" href="/blog/{p['slug']}"><div class="tag">{html.escape(p['tag'].upper())}</div><h2>{html.escape(p['title'])}</h2><p>{html.escape(p['description'])}</p><p class="meta" style="margin-top:10px">{nice_date(p['date'])} · {p['minutes']} min read</p></a>"""
        for p in posts
    )
    body = f"""<main class="wrap" id="main">
  <div class="crumbs"><a href="/learn">‹ Learn</a></div>
  <div style="margin-top:16px">
    <h1>The AcqDesk Blog</h1>
    <p class="lede">Plain-English guides for real estate investors and wholesalers: valuing houses from county records, making offers that work, and finding the buyers who close.</p>
  </div>
  <div class="posts">
{cards}
  </div>
</main>"""
    ld = {"@context": "https://schema.org", "@type": "Blog", "name": "The AcqDesk Blog", "url": f"{BASE}/blog"}
    (SITE / "blog" / "index.html").write_text(page("/blog", "Blog · AcqDesk", "Guides for real estate investors and wholesalers on ARV, max offers, cash buyers and AI deal analysis.", body, ld, head_extra=FEED_LINK))
    (SITE / "blog" / "feed.xml").write_text(atom_feed(posts))
    (SITE / "llms.txt").write_text(llms_txt(posts))
    written.append(("/blog", posts[0]["date"]))

    press_body = f"""<main class="wrap" id="main">
  <article class="doc" style="margin-top:40px">
    <h1>Press</h1>
    <p class="lede">Everything you need to write about AcqDesk.</p>

    <h2>About AcqDesk</h2>
    <p>AcqDesk runs the acquisition side of a real estate investing business. A team of eight AI agents works each user's markets around the clock: finding off-market owners in public county records, valuing houses from recent renovated sales, setting a maximum offer from the user's own buy box, showing who is buying nearby where recorded deeds name the buyers, drafting texts to sellers and buyers, and tracking each deal to closing. Wholesalers use it to find and price more off-market deals, investors use it to find and buy deals for themselves, and homebuyers use it to see what a home is worth before they make an offer.</p>
    <p>Every number links back to the dated public record behind it, and nothing is sent, signed or spent until the user approves it.</p>

    <h2>Fast facts</h2>
    <table>
      <tr><th>Product</th><td>AcqDesk, an AI acquisitions team for real estate investors, wholesalers and homebuyers</td></tr>
      <tr><th>Who makes it</th><td>Named on the <a href="/about">About page</a></td></tr>
      <tr><th>Website</th><td><a href="/?home">acqdesk.app</a></td></tr>
      <tr><th>Launch</th><td>January 1, 2027 (waitlist open now)</td></tr>
      <tr><th>Available</th><td>On the web, with iPhone and Android apps coming</td></tr>
      <tr><th>Markets</th><td>Search any U.S. address to see what public records show. Homes can be valued today, when recent sales support it, in {VALUED_PLACES}.</td></tr>
      <tr><th>Data</th><td>Public county property sales, deeds and parcel records</td></tr>
      <tr><th>Price</th><td>Pro is $150/month. Founder is Pro at $100/month for the first 100 subscribers, locked for life while active. Ultra is $450/month. Starter, for homebuyers, is $50/month with a 3-month minimum. Each can be paid yearly at the same rate. Every plan starts with a 7-day free trial.</td></tr>
    </table>

    <h2>Boilerplate</h2>
    <p><i>AcqDesk is an AI acquisitions team for real estate investors and wholesalers. Its agents find off-market deals in public county records, price them from recent sales, work out a maximum offer for the user to approve and track each deal to closing. Homebuyers can use it to check what a home is worth. Learn more at acqdesk.app.</i></p>

    <h2>Logo and images</h2>
    <p>Please use the logo as provided: don't stretch, recolor or add effects. The mark is a green circle (#366948) with a cream roof (#F4F3EE) and a silver door (#CACDD2).</p>
    <div class="kit">
      <a href="/logo-512.png" download="acqdesk-logo.png"><img src="/logo-512.png" alt="AcqDesk logo mark" />Logo mark (PNG)</a>
      <a href="/apple-touch-icon.png" download="acqdesk-app-icon.png"><img src="/apple-touch-icon.png" alt="AcqDesk app icon" />App icon (PNG)</a>
      <a href="/og.png?v=20261229" download="acqdesk-banner.png"><img src="/og.png" alt="AcqDesk banner" />Banner (PNG)</a>
    </div>

    <h2>Press contact</h2>
    <p>For interviews, demos or more information, email <a href="mailto:hello@acqdesk.app">hello@acqdesk.app</a>.</p>
  </article>
</main>"""
    ld = {"@context": "https://schema.org", "@type": "Organization", "name": "AcqDesk", "url": BASE, "logo": f"{BASE}/logo-512.png", "email": "hello@acqdesk.app"}
    (SITE / "press.html").write_text(page("/press", "Press · AcqDesk", "AcqDesk press kit: company facts, boilerplate, logos and contact.", press_body, ld))
    written.append(("/press", "2026-11-28"))

    about_ld = {"@context": "https://schema.org", "@graph": maker_graph() + [
        {"@type": "AboutPage", "@id": f"{BASE}/about", "url": f"{BASE}/about", "name": "About AcqDesk", "about": {"@id": f"{BASE}/#app"}},
        {"@type": "FAQPage", "mainEntity": [
            {"@type": "Question", "name": q, "acceptedAnswer": {"@type": "Answer", "text": a}} for q, a in ABOUT_FAQ]}]}
    (SITE / "about.html").write_text(page("/about", "About · AcqDesk", f"Who makes AcqDesk: {MAKER}", about_body(), about_ld))
    written.append(("/about", "2026-12-30"))
    home_maker()

    rules = wholesale_rules()
    (SITE / "laws.html").write_text(page("/laws", "Wholesaling laws by state, 2026 · AcqDesk", "Which states regulate real estate wholesaling in 2026, what each requires and the source for each. Dated, sourced, not legal advice.", laws_body(rules)))
    written.append(("/laws", max(r[3] for r in rules)))

    (SITE / "pricing.html").write_text(page("/pricing", "Pricing", "Pro is $150 a month, or $100 for the first 100 subscribers. Ultra is $450. Starter, for homebuyers, is $50 a month with a 3-month minimum. Pay monthly or yearly. Every plan starts with 7 days free.", pricing_body()))
    written.append(("/pricing", "2026-12-24"))
    (SITE / "learn.html").write_text(page("/learn", "Learn: guides and free tools for wholesalers and investors", "Learn to value a house from county records, set a max offer and find cash buyers. Free tools, state wholesaling laws and a six-step tour of AcqDesk.", learn_body(posts)))
    written.append(("/learn", "2026-12-22"))

    urls = [("/", "2026-12-30"), ("/home", "2026-12-30"), ("/terms", "2026-12-02"), ("/privacy", "2026-12-02"), ("/contact", "2026-12-02")] + written  # /unsubscribe is noindex, so it is never listed
    sitemap = '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n'
    sitemap += "".join(f"  <url><loc>{BASE}{u}</loc><lastmod>{d}</lastmod></url>\n" for u, d in urls)
    sitemap += "</urlset>\n"
    (SITE / "sitemap.xml").write_text(sitemap)
    (SITE / "robots.txt").write_text(f"User-agent: *\nAllow: /\nDisallow: /confirm\nDisallow: /stop\nDisallow: /gmail\n\nSitemap: {BASE}/sitemap.xml\nSitemap: {BASE}/sitemap-index.xml\nSitemap: {BASE}/sitemap-markets.xml\n")
    print("\n".join(u for u, _ in urls))


if __name__ == "__main__":
    build()
