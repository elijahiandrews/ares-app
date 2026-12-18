"""Builds the blog, press page, sitemap and robots.txt for acqdesk.app.

Run from the repo root:  python3 apps/site/src/build_pages.py
Writes into apps/site/. Articles live in apps/site/src/posts.py.
"""
import html
import json
import pathlib

from posts import POSTS

SITE = pathlib.Path(__file__).resolve().parent.parent
ROOT = SITE.parent.parent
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
<meta property="og:site_name" content="Acq.Desk" />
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
  <a class="brand" href="/?home" aria-label="Acq.Desk home"><img src="/logo-512.png" alt="" /><span>Acq.<b>Desk</b></span></a>
  <div class="navlinks"><a class="t" href="/blog">Blog</a><a class="t" href="/press">Press</a><a class="pill" href="/#waitlist">Join the waitlist</a></div>
</div></nav>
{body}
<footer><div class="wrap">
  <span>© 2026 Acq.Desk</span>
  <span class="links"><a href="/?home">Home</a><a href="/compare/propstream">vs. PropStream</a><a href="/compare/batchleads">vs. BatchLeads</a><a href="/compare/resimpli">vs. REsimpli</a><a href="/laws">Wholesaling laws</a><a href="/blog">Blog</a><a href="/press">Press</a><a href="/contact">Contact</a><a href="/terms">Terms</a><a href="/privacy">Privacy</a><a href="mailto:hello@acqdesk.app">hello@acqdesk.app</a></span>
</div></footer>
<script src="/topbar.js" defer></script>
<script src="/waitlist.js" defer></script>
</body>
</html>
"""


CTA = """<div class="cta-box">
  <h2 style="margin:0;color:#fff">Get your deal with just an address</h2>
  <p>Acq.Desk is your AI acquisitions team: agents that find off-market houses, price them from county sales, set your max offer and keep sellers and buyers moving. Waitlist members can subscribe January 1, 2027. Public signup opens January 2.</p>
  <a class="btn" href="/#waitlist">Join the waitlist</a>
</div>"""


CHECKED = "2026-12-06"

# Facts only, from each company's public pricing page, dated. No knocking anyone: each page says what the
# other tool is good at. Re-check the prices before changing CHECKED.
ACQ = {
    "What it is": "An AI acquisitions team: eight agents that find off-market owners, value houses from county sales, set your max offer and draft every follow-up for you to approve",
    "Monthly price": "Acq.Desk $149/month (the first 100 monthly subscribers pay $100/month for life while active); Acq.Desk Pro $300/month",
    "Annual billing": "Monthly only at launch",
    "Free trial": "7 days on both plans; card at checkout, one trial per account",
    "Users": "Acq.Desk: 1; Acq.Desk Pro: 5 seats",
    "Markets": "Detroit, Michigan today; more markets coming",
    "Where the numbers come from": "Public county sales, deeds and parcel records; every value links to the dated sales behind it",
    "Max offer": "Set from your buy box (fixed-up value × your MAO %, minus repairs, minus your assignment fee in Wholesaler mode) for every house, and you approve it",
    "Texting": "Drafted in the app, sent by you from your own phone",
    "Available": "From January 1, 2027 (waitlist open now)",
}
COMPARE = [
    {
        "slug": "propstream",
        "name": "PropStream",
        "source": "https://www.propstream.com/pricing",
        "description": "Acq.Desk and PropStream side by side: prices, trials, users, data and features, from each company's public pricing page.",
        "intro": "PropStream is a nationwide property data and lead list tool, with comps, MLS records and marketing tools. Acq.Desk is a team of AI agents that works a market for you, from finding owners to a closing checklist. Here is how they line up, from each company's public pages.",
        "fits": "PropStream covers the whole country today, with 160+ million public records, 20 lead lists, MLS records, built-in marketing campaigns and skip tracing. If you need data in many markets right now, it's built for that.",
        "rows": {
            "What it is": "Property data and lead lists with comps, MLS records and marketing tools",
            "Monthly price": "Essentials $99/month; Pro $199/month; Elite $699/month; Custom by quote",
            "Annual billing": "Essentials $81/month ($972/year); Pro $165/month ($1,980/year); Elite $583/month ($6,996/year)",
            "Free trial": "7 days with 50 free leads",
            "Users": "Essentials: 1 (team members $30/month each, up to 5); Pro: 2 (up to 5); Elite: 9",
            "Markets": "Nationwide",
            "Where the numbers come from": "160+ million public records and MLS records",
            "Max offer": "Comps on every plan",
            "Texting": "Dialer campaigns on Pro and Elite; email marketing and dialer campaigns are add-ons on Essentials",
            "Available": "Now",
        },
    },
    {
        "slug": "batchleads",
        "name": "BatchLeads",
        "source": "https://batchleads.io/pricing",
        "also": ("Ownership", "https://www.propstream.com/news/propstream-announces-acquisition-of-batch-leads-and-batch-dialer-enhancing-its-ai-powered-real-estate-data-and-lead-generation-solutions", "PropStream news, July 7, 2025"),
        "description": "Acq.Desk and BatchLeads side by side: prices, trials, users, leads and features, from each company's public pricing page.",
        "intro": "BatchLeads is a property search and lead platform with owner contact data, lead scoring (BatchRank AI), direct mail and click-to-dial. Since July 2025 it has been owned by PropStream, a Stewart company. Acq.Desk is a team of AI agents that works a market for you, from finding owners to a closing checklist. Here is how they line up, from each company's public pages.",
        "fits": "BatchLeads covers properties across the country, includes owner phone numbers and emails, and offers direct mail, click-to-dial and integrations such as Zapier. If you run high-volume outreach across many markets, it's built for that.",
        "rows": {
            "What it is": "Property search and leads with owner contact data, lead scoring, direct mail and click-to-dial",
            "Monthly price": "Growth $119/month; Professional $349/month; Scale $749/month; Enterprise by quote",
            "Annual billing": "The page says you save 40% when you commit annually",
            "Free trial": "7 days on individual plans",
            "Users": "Growth: 3; Professional: 8; Scale: 26",
            "Markets": "Nationwide property search",
            "Where the numbers come from": "Property and owner records, with comparables on every plan",
            "Max offer": "Comparables and lead scoring (BatchRank AI: limited on Growth, full on Professional and Scale)",
            "Texting": "Click-to-dial on every plan; Dialer AI add-on $89/month",
            "Available": "Now",
        },
    },
    {
        "slug": "resimpli",
        "name": "REsimpli",
        "source": "https://resimpli.com/pricing-/",
        "checked": "2026-12-18",
        "description": "Acq.Desk and REsimpli side by side: prices, trials, users and features, from each company's public pricing page.",
        "intro": "REsimpli is an all-in-one CRM for real estate investors: lead management, calling and texting, list stacking, marketing and AI agents in one place, priced by team size. Acq.Desk is a team of AI agents that works a market for you, from finding owners to a closing checklist. Here is how they line up, from each company's public pages.",
        "fits": "REsimpli runs the whole operation in one system: your leads from every channel, unlimited calling and texting under its fair use policy, drip campaigns, team seats and AI agents on every plan. If you want one CRM for a team across many markets, it's built for that.",
        "rows": {
            "What it is": "An all-in-one CRM for real estate investors with calling, texting, marketing and AI agents",
            "Monthly price": "Solo $249/month billed annually; Team (5 users) and Business (15 users) priced on the page by team size",
            "Annual billing": "The page shows prices billed annually",
            "Free trial": "14 days",
            "Users": "Solo: 1; Team: 5; Business: 15",
            "Markets": "Works wherever your leads are",
            "Where the numbers come from": "Your own lists and the data you bring or pull in",
            "Max offer": "Not described on the pricing page",
            "Texting": "Unlimited calling and texting under its fair use policy; AI calling billed per use",
            "Available": "Now",
        },
    },
]


def also_src(c):
    if not c.get("also"):
        return ""
    label, url, text = c["also"]
    return f' {html.escape(label)}: <a href="{url}" rel="nofollow noopener" target="_blank">{html.escape(text)}</a>.'


def compare_body(c):
    rows = "\n".join(
        f"      <tr><th>{html.escape(k)}</th><td>{html.escape(ACQ[k])}</td><td>{html.escape(v)}</td></tr>" for k, v in c["rows"].items()
    )
    return f"""<main class="wrap">
  <article class="doc" style="margin-top:40px">
    <h1>Acq.Desk vs. {html.escape(c['name'])}</h1>
    <p class="date">Checked {nice_date(c.get('checked', CHECKED))}. Prices are before tax and can change; check each site for the latest.</p>
    <p class="lede">{html.escape(c['intro'])}</p>
    <div style="overflow-x:auto;margin-top:24px">
    <table>
      <tr><th></th><th>Acq.Desk</th><th>{html.escape(c['name'])}</th></tr>
{rows}
    </table>
    </div>
    <h2>Where {html.escape(c['name'])} fits</h2>
    <p>{html.escape(c['fits'])}</p>
    <h2>Where Acq.Desk fits</h2>
    <p>If you work one market and want the legwork done for you: owners found every day, every house valued from dated county sales, your max offer set from your own buy box, and every text drafted for you to approve. Acq.Desk covers Detroit today, with more markets coming.</p>
    <h2>Sources</h2>
    <p>{html.escape(c['name'])}: <a href="{c['source']}" rel="nofollow noopener" target="_blank">{html.escape(c['source'].replace('https://', '').rstrip('/'))}</a>, checked {nice_date(c.get('checked', CHECKED))}.{also_src(c)} Acq.Desk: <a href="/?home#pricing">acqdesk.app pricing</a>. {html.escape(c['name'])} is a trademark of its owner; Acq.Desk is not affiliated with it.</p>
    {CTA}
  </article>
</main>"""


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
    return f"""<main class="wrap">
  <article class="doc" style="margin-top:40px">
    <h1>Wholesaling laws by state, 2026</h1>
    <p class="date">Checked {nice_date(checked)}. Not legal advice: laws change, and your title company or a real estate attorney in your state has the final word.</p>
    <p class="lede">Wholesaling is legal across the country. A growing number of states now regulate it: registration, written disclosures to the seller, cancellation rights or limits on how often you can assign a contract without a license. Here is what we've checked so far, state by state, with the source for each.</p>
    <div style="overflow-x:auto;margin-top:24px">
    <table>
      <tr><th>State</th><th>What applies</th><th>Source</th></tr>
{trs}
    </table>
    </div>
    <h2>Every other state</h2>
    <p>We haven't checked it yet. That doesn't mean there's no rule: ask your title company or a real estate attorney before you sign or assign a contract there, and check your state's real estate commission for licensing rules.</p>
    <h2>How Acq.Desk uses this</h2>
    <p>In Wholesaler mode, the closing checklist names the rule for your state, with its source and the date we checked it, and points you to your title company or attorney. Acq.Desk makes checklists only; it never drafts contracts or disclosures.</p>
    {CTA}
  </article>
</main>"""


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
            "author": {"@type": "Organization", "name": "Acq.Desk"},
            "publisher": {"@type": "Organization", "name": "Acq.Desk", "logo": {"@type": "ImageObject", "url": f"{BASE}/logo-512.png"}},
            "mainEntityOfPage": f"{BASE}{path}",
            "image": f"{BASE}/og.png",
        }
        body = f"""<main class="wrap">
  <div class="crumbs"><a href="/blog">Blog</a> · {html.escape(p['tag'])}</div>
  <article class="doc">
    <h1>{html.escape(p['title'])}</h1>
    <p class="meta">{nice_date(p['date'])} · {p['minutes']} min read · Acq.Desk Team</p>
    {p['body']}
    {CTA}
  </article>
</main>"""
        (SITE / "blog" / f"{p['slug']}.html").write_text(page(path, f"{p['title']} · Acq.Desk", p["description"], body, ld, "article"))
        written.append((path, p["date"]))

    cards = "\n".join(
        f"""  <a class="post" href="/blog/{p['slug']}"><div class="tag">{html.escape(p['tag'].upper())}</div><h2>{html.escape(p['title'])}</h2><p>{html.escape(p['description'])}</p><p class="meta" style="margin-top:10px">{nice_date(p['date'])} · {p['minutes']} min read</p></a>"""
        for p in posts
    )
    body = f"""<main class="wrap">
  <div style="margin-top:40px">
    <h1>The Acq.Desk Blog</h1>
    <p class="lede">Plain-English guides for real estate investors and wholesalers: valuing houses from county records, making offers that work, and finding the buyers who close.</p>
  </div>
  <div class="posts">
{cards}
  </div>
</main>"""
    ld = {"@context": "https://schema.org", "@type": "Blog", "name": "The Acq.Desk Blog", "url": f"{BASE}/blog"}
    (SITE / "blog" / "index.html").write_text(page("/blog", "Blog · Acq.Desk", "Guides for real estate investors and wholesalers on ARV, max offers, cash buyers and AI deal analysis.", body, ld))
    written.append(("/blog", posts[0]["date"]))

    press_body = """<main class="wrap">
  <article class="doc" style="margin-top:40px">
    <h1>Press</h1>
    <p class="lede">Everything you need to write about Acq.Desk.</p>

    <h2>About Acq.Desk</h2>
    <p>Acq.Desk runs the acquisition side of a real estate investing business. A team of eight AI agents works each user's markets around the clock: finding off-market owners in public county records, valuing houses from recent renovated sales, setting a maximum offer from the user's own buy box, lining up the cash buyers active nearby, drafting every text to sellers and buyers, and tracking each deal to closing. Wholesalers use it to find and price more off-market deals, and investors use it to find and buy deals for themselves.</p>
    <p>Every number links back to the dated public record behind it, and nothing is sent, signed or spent until the user approves it.</p>

    <h2>Fast facts</h2>
    <table>
      <tr><th>Product</th><td>Acq.Desk, an AI acquisitions team for real estate investors and wholesalers</td></tr>
      <tr><th>Website</th><td><a href="/?home">acqdesk.app</a></td></tr>
      <tr><th>Launch</th><td>January 1, 2027 (waitlist open now)</td></tr>
      <tr><th>Available</th><td>On the web, with iPhone and Android apps coming</td></tr>
      <tr><th>Markets</th><td>Detroit, Michigan, with more markets coming</td></tr>
      <tr><th>Data</th><td>Public county property sales, deeds and parcel records</td></tr>
      <tr><th>Price</th><td>Acq.Desk is $149/month. Founder is $100/month for the first 100 monthly subscribers, locked for life while active. Acq.Desk Pro is $300/month. Both start with a 7-day free trial.</td></tr>
    </table>

    <h2>Boilerplate</h2>
    <p><i>Acq.Desk is an AI acquisitions team for real estate investors and wholesalers. Its agents find off-market deals in public county records, price them from recent sales, set a maximum offer and keep sellers and buyers moving, for wholesalers and investors alike. Learn more at acqdesk.app.</i></p>

    <h2>Logo and images</h2>
    <p>Please use the logo as provided: don't stretch, recolor or add effects. The mark is a green circle (#366948) with a cream roof (#F4F3EE) and a silver door (#CACDD2).</p>
    <div class="kit">
      <a href="/logo-512.png" download="acqdesk-logo.png"><img src="/logo-512.png" alt="Acq.Desk logo mark" />Logo mark (PNG)</a>
      <a href="/apple-touch-icon.png" download="acqdesk-app-icon.png"><img src="/apple-touch-icon.png" alt="Acq.Desk app icon" />App icon (PNG)</a>
      <a href="/og.png" download="acqdesk-banner.png"><img src="/og.png" alt="Acq.Desk banner" />Banner (PNG)</a>
    </div>

    <h2>Press contact</h2>
    <p>For interviews, demos or more information, email <a href="mailto:hello@acqdesk.app">hello@acqdesk.app</a>.</p>
  </article>
</main>"""
    ld = {"@context": "https://schema.org", "@type": "Organization", "name": "Acq.Desk", "url": BASE, "logo": f"{BASE}/logo-512.png", "email": "hello@acqdesk.app"}
    (SITE / "press.html").write_text(page("/press", "Press · Acq.Desk", "Acq.Desk press kit: company facts, boilerplate, logos and contact.", press_body, ld))
    written.append(("/press", "2026-11-28"))

    for c in COMPARE:
        path = f"/compare/{c['slug']}"
        (SITE / "compare").mkdir(exist_ok=True)
        (SITE / "compare" / f"{c['slug']}.html").write_text(page(path, f"Acq.Desk vs. {c['name']} · Acq.Desk", c["description"], compare_body(c)))
        written.append((path, c.get("checked", CHECKED)))

    rules = wholesale_rules()
    (SITE / "laws.html").write_text(page("/laws", "Wholesaling laws by state, 2026 · Acq.Desk", "Which states regulate real estate wholesaling in 2026, what each requires and the source for each. Dated, sourced, not legal advice.", laws_body(rules)))
    written.append(("/laws", max(r[3] for r in rules)))

    urls = [("/", "2026-12-02"), ("/terms", "2026-12-02"), ("/privacy", "2026-12-02"), ("/contact", "2026-12-02"), ("/unsubscribe", "2026-12-02")] + written
    sitemap = '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n'
    sitemap += "".join(f"  <url><loc>{BASE}{u}</loc><lastmod>{d}</lastmod></url>\n" for u, d in urls)
    sitemap += "</urlset>\n"
    (SITE / "sitemap.xml").write_text(sitemap)
    (SITE / "robots.txt").write_text(f"User-agent: *\nAllow: /\nDisallow: /app\nDisallow: /confirm\nDisallow: /stop\nDisallow: /gmail\n\nSitemap: {BASE}/sitemap.xml\nSitemap: {BASE}/sitemap-markets.xml\n")
    print("\n".join(u for u, _ in urls))


if __name__ == "__main__":
    build()
