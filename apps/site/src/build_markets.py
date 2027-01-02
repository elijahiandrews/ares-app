"""Public market pages, homeowner pages and free tools for acqdesk.app (Scale Plan 10M; Elijah, Dec 9).

    python3 apps/site/src/build_markets.py <snapshot.json> <out-dir> [city-prices.json]

Runs in the deploy job after tools/market-pages/snapshot.ts has written the night's snapshot. Writes static files
into <out-dir> (the Cloudflare Pages build), so visitors never reach the app's database:

  /markets/detroit            every ZIP with enough sales, investor prices, trend and active cash buyers
  /markets/detroit/<zip>      one ZIP, for investors and wholesalers
  /sell/detroit               for homeowners thinking of selling
  /sell/detroit/<zip>         what cash buyers paid in that ZIP and how a cash sale works (no per-house number)
  /check                      address check: value + sales + buyer count free, max offer after an email
  /tools/max-offer            max offer calculator (no sign-in; fill the value from an address)
  /tools/rehab-estimator      rehab estimate by condition (no sign-in)
  /markets/data.json          the snapshot itself (tomorrow's fallback when the county is slow)
  /markets, /markets/<city>…  home prices by ZIP beyond Detroit (build_city_prices.py)
  /sitemap-markets.xml        every page above, in one file
  /sitemap-index.xml          lists one sitemap per section, so Search Console reports each section by itself:
                              sitemap-pages, -blog (both split from sitemap.xml), -tools, -investors and -homeowners
                              (Detroit), -prices (the other cities)

Aggregates only: medians, ranges and counts. Never an address, an owner or buyer name, or a Lead ID. Homeowner
pages never price a house: numbers go to sellers by phone only, after a user approves a max offer.
With no snapshot (first run, county down) only the tools are written, and nothing breaks.
"""
import html
import json
import pathlib
import re
import subprocess
import sys

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
import build_city_prices  # noqa: E402
from build_pages import BASE, page  # noqa: E402
from product_pages import VALUED_PLACES, cta_box  # noqa: E402

ESC = html.escape


def money(n):
    return "—" if n is None else f"${int(round(n)):,}"


def date_long(iso):
    import datetime

    d = datetime.date.fromisoformat(iso[:10])
    return f"{d.strftime('%B')} {d.day}, {d.year}"


TIER = {"entry": "under $100k", "mid": "$100k–$500k", "upper": "$500k–$1M", "luxury": "$1M+"}


# The six-month trend is kept in the snapshot but not published: on Dec 9 the first real run showed swings of
# +49% to +60% in ZIPs where Zillow and Redfin show Detroit flat to down, i.e. a change in which houses sold, not
# in prices. It goes public only once a mix-adjusted trend is checked against an outside index (Command request).
def trend_text(t):
    if not t:
        return "Not enough sales with a known size in the last 12 months to show a trend."
    c = t["changePct"]
    d = "flat" if c == 0 else (f"up {c}%" if c > 0 else f"down {abs(c)}%")
    return (
        f"Price per square foot is {d} over six months: a median ${t['priorPpsf']}/sq ft "
        f"({t['priorSales']} sales) six to twelve months ago, ${t['recentPpsf']}/sq ft ({t['recentSales']} sales) in the last six."
    )


def tiers_text(b):
    parts = [f"{b['byTier'][k]} {v}" for k, v in TIER.items() if b["byTier"].get(k)]
    return ", ".join(parts)


def source_line(z, snap):
    return (
        f"Source: {ESC(snap['source'])}, {date_long(z['from'])} to {date_long(z['to'])}. "
        f"Cash buyers found from the same deed records (2+ market-rate buys in 12 months; 3+ for a person). "
        f"Updated {date_long(z['asOf'])}. Medians and ranges are rounded to $1,000 and shown only with 8+ sales behind them."
    )


CTA_INVESTOR = cta_box("See the deals in this ZIP", "AcqDesk's agents find off-market houses here every day, value each one from these county sales and set your max offer for you to approve.")

CTA_CITY = cta_box("Price the house, not the ZIP.", "Eight AI agents find off-market owners, price the house from dated county sales and set your max offer. You approve it.")


def stat_rows(z):
    rows = [
        ("Investor purchases, last 12 months", f"{z['investorBuys']:,}"),
        ("What investors paid (median)", money(z["investorMedian"]) if z["investorMedian"] else "Fewer than 8 sales: not shown"),
    ]
    if z["investorLow"] and z["investorHigh"]:
        rows.append(("Most investor purchases fell between", f"{money(z['investorLow'])} and {money(z['investorHigh'])}"))
    rows.append(("Fixed-up houses sold (median)", f"{money(z['renovatedMedian'])} ({z['renovatedSales']:,} sales)" if z["renovatedMedian"] else f"{z['renovatedSales']:,} sales"))
    rows.append(("Active cash buyers working this ZIP", f"{z['buyers']['active']:,}" + (f" ({tiers_text(z['buyers'])})" if z["buyers"]["active"] else "")))
    if z["medianDaysToResale"]:
        rows.append(("Typical days from investor purchase to resale", f"{z['medianDaysToResale']} days ({z['resales']} resales)"))
    rows.append(("All arm's-length sales, last 12 months", f"{z['allSales']:,}"))
    return "\n".join(f"      <tr><th>{ESC(a)}</th><td>{ESC(b)}</td></tr>" for a, b in rows)


def investor_page(z, snap):
    zip_, city = z["zip"], snap["label"]
    title = f"Cash buyers and investor prices in {city} {zip_}"
    desc = f"What investors paid for houses in {city} {zip_} over the last 12 months and how many active cash buyers work this ZIP, from county sales records."
    body = f"""<main class="wrap" id="main">
  <article class="doc" style="margin-top:40px">
    <p class="date"><a href="/markets/detroit">{city} markets</a> · ZIP {zip_}</p>
    <h1>{ESC(title)}</h1>
    <p class="lede">Every number on this page comes from public county sales records, rounded and counted. Here is what the last 12 months say about buying in {zip_}.</p>
    <div style="overflow-x:auto;margin-top:24px">
    <table>
{stat_rows(z)}
    </table>
    </div>
    <h2>What this means for your offers</h2>
    <p>A max offer starts from what the house is worth fixed up, from renovated sales like the ones counted above, times your MAO %, minus repairs (and your assignment fee if you wholesale). Try it with the <a href="/tools/max-offer">max offer calculator</a> and the <a href="/tools/rehab-estimator">rehab estimator</a>.</p>
    <p class="date">{source_line(z, snap)}</p>
    <p class="date">Homeowner in {zip_}? <a href="/sell/detroit/{zip_}">See what cash buyers paid here and how a cash sale works.</a></p>
  </article>
  {CTA_INVESTOR}
</main>"""
    ld = {"@context": "https://schema.org", "@type": "Dataset", "name": title, "description": desc, "url": f"{BASE}/markets/detroit/{zip_}",
          "temporalCoverage": f"{z['from']}/{z['to']}", "spatialCoverage": f"{city}, MI {zip_}", "isAccessibleForFree": True,
          "creator": {"@type": "Organization", "name": "AcqDesk", "url": BASE}}
    return page(f"/markets/detroit/{zip_}", f"{title} · AcqDesk", desc, body, ld)


MI_RIGHTS = """<h2>Your rights as a seller in Michigan</h2>
    <ul>
      <li><b>You don't have to take the first offer.</b> Get more than one, and compare each against what listing with a real estate agent would bring after fees and repairs.</li>
      <li><b>Ask who you're dealing with.</b> Some cash buyers buy to keep or fix up. Others sign a contract and assign it to another investor (wholesaling). Both are common; you're entitled to know which, and to see the contract terms in writing before you sign.</li>
      <li><b>Michigan law today.</b> Michigan has no wholesaling disclosure law in force. A bill (HB 5366, introduced December 2025) would add licensing, disclosures and a 5-business-day cancellation right if it passes.</li>
      <li><b>Lost the house to tax foreclosure?</b> You may be owed money from the auction (surplus proceeds). Michigan law (MCL 211.78t) lets former owners claim it by filing Form 5743 by July 1 after the foreclosure. The State Bar of Michigan legal referral line can help: 800-968-0738.</li>
      <li><b>Get help before you sign.</b> A real estate attorney or a title company can review any purchase agreement.</li>
    </ul>
    <p class="date">General information, not legal advice. Laws change; check with an attorney for your situation.</p>"""


def seller_page(z, snap):
    zip_, city = z["zip"], snap["label"]
    title = f"Selling a house in {city} {zip_}? What cash buyers paid here"
    desc = f"What cash buyers paid for houses in {city} {zip_} in the last 12 months, how a cash sale works next to listing with an agent, and your rights as a Michigan seller."
    paid = (
        f"Over the last 12 months, investors bought {z['investorBuys']:,} houses in {zip_}. The median price they paid was {money(z['investorMedian'])}"
        + (f", and most purchases fell between {money(z['investorLow'])} and {money(z['investorHigh'])}." if z["investorLow"] else ".")
        if z["investorMedian"]
        else f"Over the last 12 months, investors bought {z['investorBuys']:,} houses in {zip_}: too few to show a fair median price."
    )
    fixed = f" Fixed-up houses here sold for a median {money(z['renovatedMedian'])}." if z["renovatedMedian"] else ""
    body = f"""<main class="wrap" id="main">
  <article class="doc" style="margin-top:40px">
    <p class="date"><a href="/sell/detroit">Selling in {city}</a> · ZIP {zip_}</p>
    <h1>{ESC(title)}</h1>
    <p class="lede">{ESC(paid + fixed)} {z['buyers']['active']:,} active cash buyers bought more than one house around here this year.</p>
    <p>These are prices for houses in every condition, from county records. They aren't a price for your house: condition, size and repairs change what any buyer will pay, and only a buyer who has seen the house can make a real offer.</p>
    <h2>Cash sale or listing with an agent?</h2>
    <div style="overflow-x:auto">
    <table>
      <tr><th></th><th>Selling for cash to an investor</th><th>Listing with an agent</th></tr>
      <tr><th>Price</th><td>Usually below fixed-up value, because the buyer pays for repairs and carries the risk</td><td>Often higher for a house in good shape, minus commission and closing costs</td></tr>
      <tr><th>Repairs and showings</th><td>None: sold as it is</td><td>Usually some repairs, cleaning and showings</td></tr>
      <tr><th>Time to close</th><td>Often a few weeks</td><td>Often one to three months, depending on the market</td></tr>
      <tr><th>Certainty</th><td>No mortgage approval needed</td><td>The buyer's loan has to be approved</td></tr>
    </table>
    </div>
    <p>Neither is right for everyone. If the house needs a lot of work, or you need to sell fast, cash can make sense. If it's in good shape and you have time, listing may net more.</p>
    {MI_RIGHTS}
    <p class="date">{source_line(z, snap)}</p>
  </article>
</main>"""
    return page(f"/sell/detroit/{zip_}", f"{title} · AcqDesk", desc, body)


def zip_table(snap, base, cols):
    head = "".join(f"<th>{ESC(c)}</th>" for c in cols)
    rows = []
    for z in snap["zips"]:
        cells = [f'<a href="{base}/{z["zip"]}">{z["zip"]}</a>', money(z["investorMedian"]), f"{z['investorBuys']:,}", f"{z['buyers']['active']:,}"]
        rows.append("<tr>" + "".join(f"<td>{c}</td>" for c in cells) + "</tr>")
    return f'<div class="scroll-x" role="region" aria-label="Every ZIP" tabindex="0" style="margin-top:24px"><table><tr>{head}</tr>{"".join(rows)}</table></div>'


def market_index(snap):
    title = f"{snap['label']} real estate investor prices by ZIP code"
    desc = f"What investors paid and how many active cash buyers work every {snap['label']} ZIP code, from county sales records. Updated nightly."
    body = f"""<main class="wrap" id="main">
  <article class="doc" style="margin-top:40px">
    <p class="date"><a href="/markets">Home prices</a> · {snap['label']}</p>
    <h1>{ESC(title)}</h1>
    <p class="lede">For every {snap['label']} ZIP with enough sales: what investors paid over the last 12 months and how many active cash buyers work it. Pick a ZIP for the details.</p>
    {zip_table(snap, "/markets/detroit", ["ZIP", "Investors paid (median)", "Investor buys, 12 months", "Active cash buyers"])}
    <p class="date">Source: {ESC(snap['source'])}. Updated {date_long(snap['builtAt'])}. "—" means fewer than 8 sales: not enough to show a fair number.</p>
  </article>
  {CTA_INVESTOR}
</main>"""
    return page("/markets/detroit", f"{title} · AcqDesk", desc, body)


def seller_index(snap):
    title = f"Selling a house in {snap['label']}: what cash buyers paid by ZIP code"
    desc = f"What cash buyers paid for houses in each {snap['label']} ZIP code, how a cash sale works and your rights as a Michigan seller."
    body = f"""<main class="wrap" id="main">
  <article class="doc" style="margin-top:40px">
    <h1>{ESC(title)}</h1>
    <p class="lede">Thinking about selling? Here is what cash buyers paid for houses in each {snap['label']} ZIP over the last 12 months, from county records. Pick your ZIP to see how a cash sale compares with listing, and your rights as a seller.</p>
    {zip_table(snap, "/sell/detroit", ["ZIP", "Cash buyers paid (median)", "Houses bought, 12 months", "Active cash buyers"])}
    <p class="date">Source: {ESC(snap['source'])}. Updated {date_long(snap['builtAt'])}. Prices for houses in every condition; not a price for any one house.</p>
  </article>
</main>"""
    return page("/sell/detroit", f"{title} · AcqDesk", desc, body)


TOOL_CSS = """<style>
.calc{display:grid;grid-template-columns:minmax(0,1fr);gap:14px;max-width:520px;margin-top:24px}
.calc label{display:grid;gap:6px;font-weight:700;font-size:14px}
.calc label{min-width:0}.calc select{width:100%;min-width:0}
.calc input,.calc select{font:inherit;padding:12px;border:1px solid var(--field);border-radius:6px;background:var(--card);color:var(--ink)}
.calc .out{background:var(--card);color:var(--ink);border:1px solid var(--field);border-radius:6px;padding:16px}
.calc .big{font-size:32px;font-weight:800;color:var(--deep)}
.ck-form,.ck-fill{margin-top:24px;max-width:640px}
.ck-form label,.ck-fill label{display:block;font-weight:700;font-size:14px;margin-bottom:6px}
.ck-row{display:flex;gap:10px;flex-wrap:wrap}
.ck-row input{flex:1 1 260px;font:inherit;padding:12px;border:1px solid var(--field);border-radius:6px;background:var(--card);color:var(--ink)}
.ck-btn{font:inherit;font-weight:700;padding:12px 18px;border:0;border-radius:6px;background:var(--green);color:var(--on-green);cursor:pointer}
.ck-btn[disabled]{opacity:.6}
.ck-ts{margin-top:10px}
.ck-msg{margin-top:8px;font-weight:600;min-height:1px}.ck-msg.err{color:var(--red)}
.ck-card{background:var(--card);color:var(--ink);border:1px solid var(--field);border-radius:8px;padding:20px;margin-top:20px}
.ck-card h2{margin-top:4px}.ck-card h3{margin-top:18px}
.ck-eyebrow{font-size:13px;font-weight:700;letter-spacing:.06em;color:var(--green);text-transform:uppercase}
.ck-verdict b{display:inline-block;padding:2px 8px;border-radius:4px;background:var(--sage);color:var(--deep);margin-right:6px}
.ck-verdict.verify b{background:#F6EFE0;color:#7A5A12}.ck-verdict.pass b{background:#F6E3E4;color:#8B1A1F}
.ck-note{color:var(--muted);font-size:14px}
.ck-scroll{overflow-x:auto}.ck-scroll table{width:100%;border-collapse:collapse;font-size:14px}
.ck-scroll th,.ck-scroll td{text-align:left;padding:8px;border-bottom:1px solid var(--line);white-space:nowrap}
.ck-nums{display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:12px;margin:12px 0}
.ck-nums label{display:grid;gap:6px;font-weight:700;font-size:14px}
.ck-nums input,.ck-nums select{font:inherit;padding:10px;border:1px solid var(--field);border-radius:6px;background:var(--card);color:var(--ink)}
.ck-big{font-size:36px;font-weight:800;color:var(--deep)}
.ck-lock form p{font-weight:600}
</style>"""


def max_offer_tool():
    title = "Max offer calculator (MAO) for real estate investors and wholesalers"
    desc = "Free max allowable offer calculator: fixed-up value times your MAO %, minus repairs, minus your assignment fee if you wholesale. No sign-in."
    body = f"""{TOOL_CSS}
<main class="wrap" id="main">
  <div class="crumbs"><a href="/learn">‹ Learn</a></div>
  <article class="doc">
    <h1>Max offer calculator</h1>
    <p class="lede">Max offer = fixed-up value × your MAO % − repairs. Wholesaling? Subtract your assignment fee too. Type your own numbers, or fill the value from an address: it uses the same value method as the AcqDesk app, from renovated county sales near the house.</p>
    <form class="ck-fill" id="fill" novalidate>
      <label for="fill-addr">Fill the value from an address</label>
      <div class="ck-row"><input id="fill-addr" name="address" autocomplete="street-address" placeholder="1234 Example St, City, ST 12345" /><button class="ck-btn" type="submit">Fill from county sales</button></div>
      <div class="ck-ts" id="fill-ts"></div><p class="ck-msg" id="fill-msg" role="status" aria-live="polite"></p>
    </form>
    <form class="calc" oninput="calc()" onsubmit="return false">
      <label>Fixed-up value (ARV) <input id="arv" inputmode="numeric" placeholder="150,000" /></label>
      <label>MAO % <input id="pct" inputmode="decimal" value="70" /></label>
      <label>Repairs <input id="rep" inputmode="numeric" placeholder="40,000" /></label>
      <label>Assignment fee (wholesalers) <input id="fee" inputmode="numeric" placeholder="0" /></label>
      <div class="out"><div>Your max offer</div><div class="big" id="mao">$0</div><div id="how" class="date"></div><div id="lock"></div></div>
    </form>
    <h2>How to use it</h2>
    <p>Set the fixed-up value from renovated sales near the house, not from the asking price. Count repairs from a walkthrough or the <a href="/tools/rehab-estimator">rehab estimator</a>. The max offer is a ceiling: start below it, and never go above it.</p>
    <p>Want to see what investors pay in a ZIP? <a href="/markets/detroit">Detroit investor prices by ZIP</a>. More on the formula: <a href="/blog/how-to-calculate-max-allowable-offer">how to calculate max allowable offer</a>.</p>
    {cta_box("That's one house. Put eight agents on the next one.")}
  </article>
</main>
<script src="/check.js" defer></script>
<script>
var filled=null; // {{address, arv}} when the value came from an address
function n(id){{return Number(String(document.getElementById(id).value).replace(/[^0-9.]/g,''))||0}}
function calc(){{var arv=n('arv'),p=n('pct'),rep=n('rep'),fee=n('fee');var pct=p>1?p/100:p;
if(filled&&arv!==filled.arv)filled=null; // they typed their own value: plain math, free
var locked=!!filled&&!(window.AcqCheck&&window.AcqCheck.savedEmail());
var m=arv>0&&pct>0?Math.max(0,Math.round((arv*pct-rep-fee)/100)*100):0;
document.getElementById('mao').textContent=locked?'$•••,•••':'$'+m.toLocaleString('en-US');
document.getElementById('how').textContent=arv&&!locked?('$'+arv.toLocaleString('en-US')+' × '+Math.round(pct*100)+'% − $'+rep.toLocaleString('en-US')+' repairs'+(fee?' − $'+fee.toLocaleString('en-US')+' fee':'')):'';
var lk=document.getElementById('lock');if(!locked){{lk.innerHTML='';return;}}
if(lk.querySelector('form'))return;
window.AcqCheck.step('calc_email_ask');
lk.innerHTML='<form class="ck-email" novalidate><p class="date">Enter your email to see the max offer on '+window.AcqCheck.esc(filled.address)+'.</p><div class="ck-row"><input type="email" name="email" placeholder="Your email" autocomplete="email" aria-label="Your email" /><button class="ck-btn" type="submit">Show my max offer</button></div><p class="ck-note">This joins the waitlist: we send launch emails, and you can unsubscribe anytime. <a href="/privacy">Privacy Policy</a></p><div class="ck-ts"></div><p class="ck-msg" role="status" aria-live="polite"></p></form>';
var f=lk.querySelector('form'),msg=f.querySelector('.ck-msg'),w=window.AcqCheck.widget(f.querySelector('.ck-ts'),'waitlist');
f.addEventListener('submit',function(ev){{ev.preventDefault();var e=f.email.value.trim();
if(!/^\\S+@\\S+\\.\\S+$/.test(e)){{msg.className='ck-msg err';msg.textContent='Enter a valid email.';return;}}
var t=w.token();if(window.ACQ&&window.ACQ.turnstileSiteKey&&!t){{msg.className='ck-msg err';msg.textContent="Confirm you're a person, then try again.";return;}}
f.querySelector('button').disabled=true;
window.AcqCheck.join(e,t).then(function(){{window.AcqCheck.step('calc_joined');calc();}}).catch(function(err){{msg.className='ck-msg err';msg.textContent=err.message;f.querySelector('button').disabled=false;w.reset();}});}});}}
window.addEventListener('DOMContentLoaded',function(){{
var form=document.getElementById('fill'),msg=document.getElementById('fill-msg'),w=window.AcqCheck.widget(document.getElementById('fill-ts'));
form.addEventListener('submit',function(ev){{ev.preventDefault();var a=form.address.value.trim();
if(!/^\\d+\\s+\\S/.test(a)){{msg.className='ck-msg err';msg.textContent='Type the house number, street, city and state, like 1234 Example St, City, ST.';return;}}
var t=w.token();if(window.ACQ&&window.ACQ.turnstileSiteKey&&!t){{msg.className='ck-msg err';msg.textContent="Confirm you're a person, then try again.";return;}}
form.querySelector('button').disabled=true;msg.className='ck-msg';msg.textContent="Reading the county's sales…";
window.AcqCheck.step('calc_fill');
window.AcqCheck.value(a,t).then(function(v){{window.AcqCheck.step('calc_value');
document.getElementById('arv').value=v.lowArv.toLocaleString('en-US');
if(v.sqft)document.getElementById('rep').value=(Math.round(v.sqft*v.rehabRates.medium/100)*100).toLocaleString('en-US');
filled={{address:v.address,arv:v.lowArv}};
msg.className='ck-msg';msg.innerHTML=window.AcqCheck.esc(v.address)+': fixed-up value '+window.AcqCheck.money(v.lowArv)+' – '+window.AcqCheck.money(v.highArv)+' from '+v.compsCount+' renovated county sales (the low end is used). Repairs set at medium, $'+v.rehabRates.medium+'/sq ft x '+v.sqft.toLocaleString('en-US')+' sq ft. <a href="/check?a='+encodeURIComponent(v.line||v.address)+'">See the sales behind it</a>.';
calc();}}).catch(function(e){{msg.className='ck-msg err';msg.textContent=e.message;}}).then(function(){{form.querySelector('button').disabled=false;w.reset();}});}});
window.AcqCheck.step('calc_view');
calc();}});
</script>"""
    return page("/tools/max-offer", f"{title} · AcqDesk", desc, body)


def check_page():
    title = "Check a house: fixed-up value from county sales, free"
    desc = "Type an address and see what the house is worth fixed up, and the dated renovated sales behind it. No account needed."
    body = f"""{TOOL_CSS}
<main class="wrap" id="main">
  <div class="crumbs"><a href="/learn">‹ Learn</a></div>
  <article class="doc">
    <h1>Check a house</h1>
    <p class="lede">Type an address. You get what it's worth fixed up and the renovated county sales behind that number. Where the records name buyers, you also see how many bought nearby. Free, no account.</p>
    <div id="check"></div>
    <p><b>Where it works today,</b> when recent sales support a value: {VALUED_PLACES}.</p>
    <h2>How the value works</h2>
    <p>AcqDesk prices each house from the nearest, most recent renovated sales in the county records, adjusted for size and date, and shows you every sale it used. When the sales nearby disagree, the verdict says so instead of guessing.</p>
    <p>Want to try your own numbers? Use the <a href="/tools/max-offer">max offer calculator</a> or the <a href="/tools/rehab-estimator">rehab estimator</a>.</p>
    {cta_box("Stop checking houses one at a time.")}
  </article>
</main>
<script src="/check.js" defer></script>"""
    return page("/check", f"{title} · AcqDesk", desc, body)


def rehab_tool():
    title = "Rehab cost estimator by condition"
    desc = "Free rehab estimate from square footage and condition (light, medium, full gut), with your own cost per square foot. No sign-in."
    body = f"""{TOOL_CSS}
<main class="wrap" id="main">
  <div class="crumbs"><a href="/learn">‹ Learn</a></div>
  <article class="doc">
    <h1>Rehab cost estimator</h1>
    <p class="lede">A quick repair budget from the house's size and condition. Use your own contractors' prices when you have them. Nothing you type leaves this page.</p>
    <form class="calc" oninput="calc()" onsubmit="return false">
      <label>Square feet <input id="sqft" inputmode="numeric" placeholder="1,200" /></label>
      <label>Condition
        <select id="lvl"><option value="25">Light: paint, floors, fixtures ($25/sq ft)</option><option value="40" selected>Medium: kitchen, bath, systems touch-ups ($40/sq ft)</option><option value="60">Full gut: down to the studs ($60/sq ft)</option></select>
      </label>
      <label>Your own $ per sq ft (optional) <input id="own" inputmode="decimal" placeholder="" /></label>
      <label><span><input id="old" type="checkbox" /> Built before 1950 (adds 15%)</span></label>
      <div class="out"><div>Estimated repairs</div><div class="big" id="est">$0</div></div>
    </form>
    <p>Then put the number in the <a href="/tools/max-offer">max offer calculator</a>. A walkthrough or photos beat any estimate: older houses hide surprises.</p>
    {cta_box()}
  </article>
</main>
<script>
function v(id){{return Number(String(document.getElementById(id).value).replace(/[^0-9.]/g,''))||0}}
function calc(){{var s=v('sqft'),r=v('own')||Number(document.getElementById('lvl').value);var e=s*r*(document.getElementById('old').checked?1.15:1);
document.getElementById('est').textContent='$'+(Math.round(e/100)*100).toLocaleString('en-US');}}
calc();
</script>"""
    return page("/tools/rehab-estimator", f"{title} · AcqDesk", desc, body)


def write(out, rel, text):
    p = out / rel
    p.parent.mkdir(parents=True, exist_ok=True)
    p.write_text(text)


def urlset(entries):
    items = "".join(f"<url><loc>{BASE}{u}</loc>" + (f"<lastmod>{d}</lastmod>" if d else "") + "</url>\n" for u, d in entries)
    return f'<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n{items}</urlset>\n'


def write_sitemaps(out, entries):
    """entries: (path, last change or None) for the pages this script wrote. Dates are real or left out."""
    write(out, "sitemap-markets.xml", urlset(entries))
    main_map = out / "sitemap.xml"  # written by build_pages.py, copied in by build.sh
    core = re.findall(rf"<loc>{re.escape(BASE)}(/[^<]*)</loc><lastmod>([^<]+)</lastmod>", main_map.read_text()) if main_map.exists() else []

    def is_blog(u):
        return u == "/blog" or u.startswith("/blog/")

    sections = {
        "pages": [e for e in core if not is_blog(e[0])],
        "blog": [e for e in core if is_blog(e[0])],
        "tools": [e for e in entries if e[0] == "/check" or e[0].startswith("/tools/")],
        "investors": [e for e in entries if e[0].startswith("/markets/detroit")],
        "prices": [e for e in entries if e[0].startswith("/markets") and not e[0].startswith("/markets/detroit")],
        "homeowners": [e for e in entries if e[0].startswith("/sell/")],
    }
    maps = ""
    for name, es in sections.items():
        if not es:
            continue
        write(out, f"sitemap-{name}.xml", urlset(es))
        newest = max((d for _, d in es if d), default=None)
        maps += f"<sitemap><loc>{BASE}/sitemap-{name}.xml</loc>" + (f"<lastmod>{newest}</lastmod>" if newest else "") + "</sitemap>\n"
    write(out, "sitemap-index.xml", f'<?xml version="1.0" encoding="UTF-8"?>\n<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n{maps}</sitemapindex>\n')


def main(argv):
    if len(argv) < 2:
        print("usage: build_markets.py <snapshot.json> <out-dir> [city-prices.json]")
        return 2
    snap_path, out = pathlib.Path(argv[0]), pathlib.Path(argv[1])
    urls = [("/check", None), ("/tools/max-offer", None), ("/tools/rehab-estimator", None)]
    write(out, "check.html", check_page())
    write(out, "tools/max-offer.html", max_offer_tool())
    write(out, "tools/rehab-estimator.html", rehab_tool())
    snap = None
    if snap_path.exists():
        try:
            snap = json.loads(snap_path.read_text())
        except ValueError:
            snap = None
    if snap and snap.get("zips"):
        write(out, "markets/data.json", json.dumps(snap))
        write(out, "markets/detroit.html", market_index(snap))
        write(out, "sell/detroit.html", seller_index(snap))
        built = snap["builtAt"][:10]
        urls += [("/markets/detroit", built), ("/sell/detroit", built)]
        for z in snap["zips"]:
            write(out, f"markets/detroit/{z['zip']}.html", investor_page(z, snap))
            write(out, f"sell/detroit/{z['zip']}.html", seller_page(z, snap))
            urls += [(f"/markets/detroit/{z['zip']}", z["asOf"][:10]), (f"/sell/detroit/{z['zip']}", z["asOf"][:10])]
    try:
        cities = json.loads(pathlib.Path(argv[2]).read_text()) if len(argv) > 2 else []
    except (OSError, ValueError):
        cities = []
    if cities:
        write(out, "markets/city-prices.json", json.dumps(cities))
    urls += [(u, None) for u in build_city_prices.build(cities, bool(snap and snap.get("zips")), lambda rel, text: write(out, rel, text), page, BASE, CTA_CITY)]
    write_sitemaps(out, urls)
    print(f"market pages: {len(urls)} pages" + ("" if snap else " (tools only: no snapshot)"))
    # the pages just added get the same versioned scripts and styles as the rest of the site
    subprocess.run(["node", str(pathlib.Path(__file__).with_name("stamp.mjs")), str(out)], check=True)
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
