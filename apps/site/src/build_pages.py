"""Builds the blog, press page, sitemap and robots.txt for acqdesk.app.

Run from the repo root:  python3 apps/site/src/build_pages.py
Writes into apps/site/. Articles live in apps/site/src/posts.py.
"""
import html
import json
import pathlib

from posts import POSTS

SITE = pathlib.Path(__file__).resolve().parent.parent
BASE = "https://acqdesk.app"

PIXEL = """<!-- Meta Pixel Code -->
<script>
!function(f,b,e,v,n,t,s)
{if(f.fbq)return;n=f.fbq=function(){n.callMethod?
n.callMethod.apply(n,arguments):n.queue.push(arguments)};
if(!f._fbq)f._fbq=n;n.push=n;n.loaded=!0;n.version='2.0';
n.queue=[];t=b.createElement(e);t.async=!0;
t.src=v;s=b.getElementsByTagName(e)[0];
s.parentNode.insertBefore(t,s)}(window, document,'script',
'https://connect.facebook.net/en_US/fbevents.js');
fbq('init', '1267893002564871');
fbq('track', 'PageView');
</script>
<noscript><img height="1" width="1" style="display:none" src="https://www.facebook.com/tr?id=1267893002564871&ev=PageView&noscript=1" /></noscript>
<!-- End Meta Pixel Code -->
<!-- Metricool tracker -->
<script>function loadScript(a){var b=document.getElementsByTagName("head")[0],c=document.createElement("script");c.type="text/javascript",c.src="https://tracker.metricool.com/resources/be.js",c.onreadystatechange=a,c.onload=a,b.appendChild(c)}loadScript(function(){beTracker.t({hash:"ea2676c773f499297aba2a0137dd661f"})});</script>"""


def page(path, title, description, body, ld=None, og_type="website"):
    url = f"{BASE}{path}"
    ld_tag = f'<script type="application/ld+json">{json.dumps(ld)}</script>' if ld else ""
    t, d = html.escape(title), html.escape(description)
    return f"""<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>{t}</title>
<meta name="description" content="{d}" />
<meta name="theme-color" content="#366948" />
<link rel="canonical" href="{url}" />
<link rel="icon" href="/favicon.ico" sizes="any" />
<link rel="apple-touch-icon" href="/apple-touch-icon.png" />
<meta property="og:type" content="{og_type}" />
<meta property="og:site_name" content="Acq. Desk AI" />
<meta property="og:title" content="{t}" />
<meta property="og:description" content="{d}" />
<meta property="og:url" content="{url}" />
<meta property="og:image" content="{BASE}/og.png" />
<meta name="twitter:card" content="summary_large_image" />
<meta name="twitter:title" content="{t}" />
<meta name="twitter:description" content="{d}" />
<meta name="twitter:image" content="{BASE}/og.png" />
<script src="/config.js"></script>
<script src="/analytics.js" defer></script>
<link rel="preconnect" href="https://fonts.googleapis.com" />
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
<link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;700;800&display=swap" rel="stylesheet" />
<link rel="stylesheet" href="/legal.css" />
{ld_tag}
{PIXEL}
</head>
<body>
<nav><div class="wrap">
  <a class="brand" href="/?home" aria-label="Acq. Desk AI home"><img src="/logo-512.png" alt="" /><span>Acq. <b>Desk</b><i class="ai">AI</i></span></a>
  <div class="navlinks"><a class="t" href="/blog">Blog</a><a class="t" href="/press">Press</a><a class="pill" href="/#waitlist">Join the waitlist</a></div>
</div></nav>
{body}
<footer><div class="wrap">
  <span>© 2026 Acq. Desk AI</span>
  <span class="links"><a href="/?home">Home</a><a href="/blog">Blog</a><a href="/press">Press</a><a href="/contact">Contact</a><a href="/terms">Terms</a><a href="/privacy">Privacy</a><a href="mailto:hello@acqdesk.app">hello@acqdesk.app</a></span>
</div></footer>
<script src="/waitlist.js" defer></script>
</body>
</html>
"""


CTA = """<div class="cta-box">
  <h2 style="margin:0;color:#fff">Get your deal with just an address</h2>
  <p>Acq. Desk AI is your AI acquisitions team: agents that find off-market houses, price them from county sales, set your max offer and keep sellers and buyers moving. Waitlist members can subscribe January 1, 2027. The first 100 monthly subscribers lock in $100 a month for life. Public signup opens January 2.</p>
  <a class="btn" href="/#waitlist">Join the waitlist</a>
</div>"""


def nice_date(iso):
    import datetime
    return datetime.date.fromisoformat(iso).strftime("%B %-d, %Y")


def build():
    written = []
    posts = sorted(POSTS, key=lambda p: p["date"], reverse=True)
    for p in posts:
        path = f"/blog/{p['slug']}"
        ld = {
            "@context": "https://schema.org",
            "@type": "Article",
            "headline": p["title"],
            "description": p["description"],
            "datePublished": p["date"],
            "dateModified": p["date"],
            "author": {"@type": "Organization", "name": "Acq. Desk AI"},
            "publisher": {"@type": "Organization", "name": "Acq. Desk AI", "logo": {"@type": "ImageObject", "url": f"{BASE}/logo-512.png"}},
            "mainEntityOfPage": f"{BASE}{path}",
            "image": f"{BASE}/og.png",
        }
        body = f"""<main class="wrap">
  <div class="crumbs"><a href="/blog">Blog</a> · {html.escape(p['tag'])}</div>
  <article class="doc">
    <h1>{html.escape(p['title'])}</h1>
    <p class="meta">{nice_date(p['date'])} · {p['minutes']} min read · Acq. Desk AI Team</p>
    {p['body']}
    {CTA}
  </article>
</main>"""
        (SITE / "blog" / f"{p['slug']}.html").write_text(page(path, f"{p['title']} · Acq. Desk AI", p["description"], body, ld, "article"))
        written.append((path, p["date"]))

    cards = "\n".join(
        f"""  <a class="post" href="/blog/{p['slug']}"><div class="tag">{html.escape(p['tag'].upper())}</div><h2>{html.escape(p['title'])}</h2><p>{html.escape(p['description'])}</p><p class="meta" style="margin-top:10px">{nice_date(p['date'])} · {p['minutes']} min read</p></a>"""
        for p in posts
    )
    body = f"""<main class="wrap">
  <div style="margin-top:40px">
    <h1>The Acq. Desk AI Blog</h1>
    <p class="lede">Plain-English guides for real estate investors and wholesalers: valuing houses from county records, making offers that work, and finding the buyers who close.</p>
  </div>
  <div class="posts">
{cards}
  </div>
</main>"""
    ld = {"@context": "https://schema.org", "@type": "Blog", "name": "The Acq. Desk AI Blog", "url": f"{BASE}/blog"}
    (SITE / "blog" / "index.html").write_text(page("/blog", "Blog · Acq. Desk AI", "Guides for real estate investors and wholesalers on ARV, max offers, cash buyers and AI deal analysis.", body, ld))
    written.append(("/blog", posts[0]["date"]))

    press_body = """<main class="wrap">
  <article class="doc" style="margin-top:40px">
    <h1>Press</h1>
    <p class="lede">Everything you need to write about Acq. Desk AI.</p>

    <h2>About Acq. Desk AI</h2>
    <p>Acq. Desk AI runs the acquisition side of a real estate investing business. A team of eight AI agents works each user's markets around the clock: finding off-market owners in public county records, valuing houses from recent renovated sales, setting a maximum offer from the user's own buy box, lining up the cash buyers active nearby, drafting every text to sellers and buyers, and tracking each deal to closing. Wholesalers use it to find and price more off-market deals, and investors use it to find and buy deals for themselves.</p>
    <p>Every number links back to the dated public record behind it, and nothing is sent, signed or spent until the user approves it.</p>

    <h2>Fast facts</h2>
    <table>
      <tr><th>Product</th><td>Acq. Desk AI, an AI acquisitions team for real estate investors and wholesalers</td></tr>
      <tr><th>Website</th><td><a href="/?home">acqdesk.app</a></td></tr>
      <tr><th>Launch</th><td>January 1, 2027 (waitlist open now)</td></tr>
      <tr><th>Available</th><td>On the web, with iPhone and Android apps coming</td></tr>
      <tr><th>Markets</th><td>Detroit, Michigan, with more markets coming</td></tr>
      <tr><th>Data</th><td>Public county property sales, deeds and parcel records</td></tr>
      <tr><th>Price</th><td>Explore is free. Home is $10/month for first-time homebuyers. Desk is $149/month. Founder is $100/month for the first 100 monthly subscribers, locked for life while active. Custom markets from $6,000/year.</td></tr>
    </table>

    <h2>Boilerplate</h2>
    <p><i>Acq. Desk AI is an AI acquisitions team for real estate investors and wholesalers. Its agents find off-market deals in public county records, price them from recent sales, set a maximum offer and keep sellers and buyers moving, for wholesalers and investors alike. Learn more at acqdesk.app.</i></p>

    <h2>Logo and images</h2>
    <p>Please use the logo as provided: don't stretch, recolor or add effects. The mark is a green circle (#366948) with a cream roof (#F4F3EE) and a silver door (#CACDD2).</p>
    <div class="kit">
      <a href="/logo-512.png" download="acqdesk-logo.png"><img src="/logo-512.png" alt="Acq. Desk AI logo mark" />Logo mark (PNG)</a>
      <a href="/apple-touch-icon.png" download="acqdesk-app-icon.png"><img src="/apple-touch-icon.png" alt="Acq. Desk AI app icon" />App icon (PNG)</a>
      <a href="/og.png" download="acqdesk-banner.png"><img src="/og.png" alt="Acq. Desk AI banner" />Banner (PNG)</a>
    </div>

    <h2>Press contact</h2>
    <p>For interviews, demos or more information, email <a href="mailto:hello@acqdesk.app">hello@acqdesk.app</a>.</p>
  </article>
</main>"""
    ld = {"@context": "https://schema.org", "@type": "Organization", "name": "Acq. Desk AI", "url": BASE, "logo": f"{BASE}/logo-512.png", "email": "hello@acqdesk.app"}
    (SITE / "press.html").write_text(page("/press", "Press · Acq. Desk AI", "Acq. Desk AI press kit: company facts, boilerplate, logos and contact.", press_body, ld))
    written.append(("/press", "2026-11-28"))

    urls = [("/", "2026-12-02"), ("/terms", "2026-12-02"), ("/privacy", "2026-12-02"), ("/contact", "2026-12-02"), ("/unsubscribe", "2026-12-02")] + written
    sitemap = '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n'
    sitemap += "".join(f"  <url><loc>{BASE}{u}</loc><lastmod>{d}</lastmod></url>\n" for u, d in urls)
    sitemap += "</urlset>\n"
    (SITE / "sitemap.xml").write_text(sitemap)
    (SITE / "robots.txt").write_text(f"User-agent: *\nAllow: /\nDisallow: /app\nDisallow: /confirm\n\nSitemap: {BASE}/sitemap.xml\n")
    print("\n".join(u for u, _ in urls))


if __name__ == "__main__":
    build()
