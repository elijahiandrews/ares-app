"""Home prices by ZIP for the cities beyond Detroit (Elijah, Dec 30, 2026: "point google to more pages").

  /markets                 every place with prices, Detroit included
  /markets/<city>          every listed ZIP, side by side
  /markets/<city>/<zip>    one ZIP
  /markets/city-prices.json  the numbers themselves (the next build's fallback)

Called by build_markets.py in the deploy job with what tools/market-pages/city-prices.mjs saved. Totals only, from
recorded sales: never an address or a name. A page is worth publishing only for the numbers that are its own, so a ZIP needs
40 sales in the year and a figure needs 8 sales behind it (both in migration 0083). No trend, no forecast, no words about who
lives there or how good an area is. What each file holds and how fresh it is, is said on the page.
"""
import datetime
import html

ESC = html.escape
# slug, the name used in a sentence, the ZIP label in titles, what the file covers, its publisher, its terms line
PLACES = {
    "cook": ("chicago", "Chicago", "Chicago", "houses and townhouses in the city; condos and two- to six-flats aren't in it", "Cook County Assessor open data", ""),
    "philadelphia": ("philadelphia", "Philadelphia", "Philadelphia", "homes the city classes as single-family, rowhouses included", "City of Philadelphia real estate transfers and property records", "The city marks no sale as valid or not, so transfers far under the state's fair market value are left out."),
    "cuyahoga": ("cleveland", "the Cleveland area", "Cleveland area", "one-family houses in Cuyahoga County", "Cuyahoga County Fiscal Office parcel sales", "The county marks no sale as valid or not, so quitclaim, sheriff and similar deeds are left out."),
    "pa-allegheny": ("pittsburgh", "the Pittsburgh area", "Pittsburgh area", "homes in Allegheny County: houses, rowhouses, condos and two- to four-family homes", "Allegheny County sales and assessments, Western Pennsylvania Regional Data Center", ""),
    "oh-franklin": ("columbus", "the Columbus area", "Columbus area", "one-family houses in Franklin County, each house's newest valid sale", "Franklin County Auditor valid sales", "The Auditor publishes these by whole years."),
    "co-denver": ("denver", "Denver", "Denver", "houses and rowhouses with one home on the lot, each home's newest sale; condos aren't in it", "City and County of Denver property records", ""),
    "wi-milwaukee": ("milwaukee", "Milwaukee", "Milwaukee", "one-family houses in the city", "City of Milwaukee property sales data (CC BY)", ""),
    "dc-washington": ("washington-dc", "Washington, DC", "Washington, DC", "rowhouses, detached and semi-detached homes; condos aren't in it", "DC Office of Tax and Revenue, Open Data DC (CC BY 4.0)", ""),
}
SIZES = ["Under 1,000 sq ft", "1,000 to 1,499 sq ft", "1,500 to 1,999 sq ft", "2,000 sq ft and up"]
BANDS = ["Under $100,000", "$100,000 to $199,999", "$200,000 to $349,999", "$350,000 to $499,999", "$500,000 and up"]
FEW = "Fewer than 8 sales: not shown"


def money(n):
    return "—" if n is None else f"${int(round(n)):,}"


def day(iso):
    d = datetime.date.fromisoformat(iso[:10])
    return f"{d.strftime('%B')} {d.day}, {d.year}"


def against(a, b):
    """How one median sits beside the whole place's, in plain words."""
    if not a or not b:
        return ""
    r = a / b
    if r >= 2:
        return f"{r:.1f} times"
    p = round(abs(r - 1) * 100)
    return "about the same as" if p < 3 else f"{p}% {'above' if r > 1 else 'below'}"


def rows(pairs):
    return "\n".join(f"      <tr><th>{ESC(a)}</th><td>{ESC(b)}</td></tr>" for a, b in pairs)


def source(m, p):
    _, _, _, covers, publisher, terms = p
    return (f"Source: {ESC(publisher)}. Recorded sales at a market price, {day(m['from'])} to {day(m['to'])}, the newest year in the file we hold; "
            f"counties record sales weeks or months late. Covers {ESC(covers)}. {ESC(terms)} Prices are rounded to $1,000. AcqDesk worked out the totals; "
            f"the publisher hasn't reviewed them.").replace("  ", " ")


def zip_page(z, m, p, page, base, cta):
    slug, name, label, *_ = p
    zip_, whole = z["zip"], m["all"]
    title = f"{label} {zip_} home prices from recorded sales"
    desc = f"Median sale price {money(z['median'])} in ZIP {zip_} across {z['sales']:,} recorded home sales, with price per square foot, prices by house size and how it compares with {name}."
    rel = against(z["median"], whole["median"])
    versus = f" That is {rel} the {money(whole['median'])} median across {name}." if rel else ""
    top = [("Median sale price", money(z["median"])), ("Middle half of sales", f"{money(z['low'])} to {money(z['high'])}"), ("Recorded home sales", f"{z['sales']:,}")]
    if z["ppsf"]:
        top.append(("Median price per square foot", f"${int(z['ppsf']):,} ({name}: ${int(whole['ppsf']):,})" if whole.get("ppsf") else f"${int(z['ppsf']):,}"))
    if z["sqft"]:
        top.append(("Typical size of a home sold", f"{int(z['sqft']):,} sq ft"))
    if z["built"]:
        top.append(("Typical year built", str(z["built"])))
    if z.get("companies") is not None:
        n = z["companies"]
        top.append(("Bought by a company", f"{n:,} of {z['sales']:,} ({round(100 * n / z['sales'])}%)" + (f", median {money(z['companyMedian'])}" if z.get("companyMedian") else "")))
    sizes = "".join(f"<tr><td>{s}</td><td>{x['n']:,}</td><td>{money(x['median']) if x['median'] else (FEW if x['n'] else '—')}</td></tr>" for s, x in zip(SIZES, z["sizes"]))
    bands = "".join(f"<tr><td>{b}</td><td>{n:,}</td><td>{round(100 * n / z['sales'])}%</td></tr>" for b, n in zip(BANDS, z["bands"]))
    near = sorted((o for o in m["zips"] if o["zip"] != zip_), key=lambda o: (abs(o["median"] - z["median"]), o["zip"]))[:6]
    close = "".join(f'<tr><td><a href="/markets/{slug}/{o["zip"]}">{o["zip"]}</a></td><td>{money(o["median"])}</td><td>{o["sales"]:,}</td></tr>' for o in near)
    body = f"""<main class="wrap" id="main">
  <article class="doc" style="margin-top:40px">
    <p class="date"><a href="/markets">Home prices</a> · <a href="/markets/{slug}">{ESC(label)}</a> · ZIP {zip_}</p>
    <h1>{ESC(title)}</h1>
    <p class="lede">The middle home sold for {money(z['median'])} in {zip_}, from {z['sales']:,} sales recorded in the year to {day(m['to'])}.{ESC(versus)}</p>
    <div class="scroll-x" role="region" aria-label="Prices in {zip_}" tabindex="0" style="margin-top:24px"><table>
{rows(top)}
    </table></div>
    <h2>Prices by house size</h2>
    <div class="scroll-x" role="region" aria-label="Prices by house size" tabindex="0"><table><tr><th>Size</th><th>Sales</th><th>Median price</th></tr>{sizes}</table></div>
    <h2>What homes sold for</h2>
    <div class="scroll-x" role="region" aria-label="Sales by price" tabindex="0"><table><tr><th>Sale price</th><th>Sales</th><th>Share</th></tr>{bands}</table></div>
    <h2>{ESC(label)} ZIPs with the closest prices</h2>
    <div class="scroll-x" role="region" aria-label="ZIPs with the closest prices" tabindex="0"><table><tr><th>ZIP</th><th>Median price</th><th>Sales</th></tr>{close}</table></div>
    <h2>Using these numbers</h2>
    <p>They cover homes in every condition, so they aren't a value for any one house. To set a price, use the sales nearest the house, then the <a href="/tools/max-offer">max offer calculator</a> and the <a href="/tools/rehab-estimator">rehab estimator</a>.</p>
    <p class="date">{source(m, p)}</p>
  </article>
  {cta}
</main>"""
    ld = {"@context": "https://schema.org", "@type": "Dataset", "name": title, "description": desc, "url": f"{base}/markets/{slug}/{zip_}",
          "temporalCoverage": f"{m['from']}/{m['to']}", "spatialCoverage": f"ZIP {zip_}", "isAccessibleForFree": True,
          "creator": {"@type": "Organization", "name": "AcqDesk", "url": base}}
    return page(f"/markets/{slug}/{zip_}", f"{title} · AcqDesk", desc, body, ld)


def city_page(m, p, page, cta):
    slug, name, label, *_ = p
    a, zips = m["all"], m["zips"]
    title = f"{label} home prices by ZIP code"
    lo, hi = min(zips, key=lambda z: z["median"]), max(zips, key=lambda z: z["median"])
    desc = f"Median sale price, price per square foot and number of sales in {len(zips)} {label} ZIP codes, from public sales records."
    table = "".join(f'<tr><td><a href="/markets/{slug}/{z["zip"]}">{z["zip"]}</a></td><td>{money(z["median"])}</td><td>{money(z["low"])} to {money(z["high"])}</td><td>{"$" + format(int(z["ppsf"]), ",") if z["ppsf"] else "—"}</td><td>{z["sales"]:,}</td></tr>' for z in zips)
    body = f"""<main class="wrap" id="main">
  <article class="doc" style="margin-top:40px">
    <p class="date"><a href="/markets">Home prices</a> · {ESC(label)}</p>
    <h1>{ESC(title)}</h1>
    <p class="lede">The middle home in {ESC(name)} sold for {money(a['median'])}, from {a['sales']:,} sales recorded in the year to {day(m['to'])}. By ZIP, medians run from {money(lo['median'])} in {lo['zip']} to {money(hi['median'])} in {hi['zip']}.</p>
    <div class="scroll-x" role="region" aria-label="Every ZIP" tabindex="0" style="margin-top:24px"><table><tr><th>ZIP</th><th>Median price</th><th>Middle half of sales</th><th>Per sq ft</th><th>Sales</th></tr>{table}</table></div>
    <p class="date">A ZIP is listed when it has at least 40 of these sales. {source(m, p)}</p>
  </article>
  {cta}
</main>"""
    return page(f"/markets/{slug}", f"{title} · AcqDesk", desc, body)


def hub_page(data, detroit, page, cta):
    title = "Home prices by ZIP code, from public sales records"
    items = [(PLACES[m["market"]][2], f"/markets/{PLACES[m['market']][0]}", len(m["zips"]), m["all"]["sales"], money(m["all"]["median"]), day(m["to"])) for m in data]
    table = "".join(f'<tr><td><a href="{u}">{ESC(n)}</a></td><td>{z}</td><td>{s:,}</td><td>{med}</td><td>{to}</td></tr>' for n, u, z, s, med, to in sorted(items))
    places = f"""<div class="scroll-x" role="region" aria-label="Every place" tabindex="0" style="margin-top:24px"><table><tr><th>Place</th><th>ZIPs</th><th>Sales in a year</th><th>Median price</th><th>Sales through</th></tr>{table}</table></div>""" if items else ""
    det = '<h2>Detroit</h2>\n    <p><a href="/markets/detroit">Detroit investor prices by ZIP</a> shows what investors paid and how many cash buyers are active. Selling a house there? <a href="/sell/detroit">See what cash buyers paid.</a></p>' if detroit else ""
    body = f"""<main class="wrap" id="main">
  <div class="crumbs"><a href="/learn">‹ Learn</a></div>
  <article class="doc">
    <h1>{ESC(title)}</h1>
    <p class="lede">Pick a place, then a ZIP, to see what homes sold for: the median, the middle half, price per square foot and prices by house size.</p>
    {places}
    {det}
    <p class="date">Each place counts the kinds of homes its own public file covers, so compare ZIPs inside a place rather than one place with another. Every page names its source and dates.</p>
  </article>
  {cta}
</main>"""
    return page("/markets", f"{title} · AcqDesk", "What homes sold for in each ZIP code, from public sales records: medians, price per square foot and prices by house size, with the source and dates.", body)


def build(data, detroit, write, page, base, cta):
    """Writes the pages; returns their addresses. Places this file doesn't describe are skipped, never guessed at."""
    data = [m for m in data if m.get("market") in PLACES and m.get("zips")]
    urls = ["/markets"]
    write("markets.html", hub_page(data, detroit, page, cta))
    for m in data:
        p = PLACES[m["market"]]
        write(f"markets/{p[0]}.html", city_page(m, p, page, cta))
        urls.append(f"/markets/{p[0]}")
        for z in m["zips"]:
            write(f"markets/{p[0]}/{z['zip']}.html", zip_page(z, m, p, page, base, cta))
            urls.append(f"/markets/{p[0]}/{z['zip']}")
    return urls
