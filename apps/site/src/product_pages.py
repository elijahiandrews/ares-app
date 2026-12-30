"""/pricing and /learn: pages of the site that the app also shows as its Pricing and Learn tabs (Elijah, 2026-12-22).

Every price, limit and billing line here restates /terms (section "Plans") and the engine's plans.ts and team.ts:
change them together. Built by build_pages.py.
"""
import html

CSS = """<style>
.wide, body:has(.wide) footer .wrap { max-width: 1120px; }
.top { padding: 56px 0 8px; }
.top h1 { font-size: clamp(38px, 6vw, 68px); letter-spacing: -.035em; line-height: 1.04; }
.top .lede { max-width: 40em; font-size: clamp(17px, 2vw, 20px); }
.sec { margin-top: 64px; }
.sec > h2 { font-size: clamp(26px, 3.4vw, 38px); letter-spacing: -.03em; line-height: 1.1; margin: 0 0 6px; }
.sec > p { margin-top: 6px; color: var(--muted); }
.grid { display: grid; gap: 16px; margin-top: 24px; }
.g2 { grid-template-columns: repeat(2, 1fr); } .g3 { grid-template-columns: repeat(3, 1fr); }
.tile { display: flex; flex-direction: column; background: var(--card); border: 1px solid var(--line); border-radius: 28px; padding: 28px; color: var(--ink); text-decoration: none; }
a.tile { transition: transform .15s ease, border-color .15s ease; } a.tile:hover { transform: translateY(-2px); border-color: var(--green); }
.tile h3 { font-size: 21px; letter-spacing: -.02em; line-height: 1.25; margin: 0; }
.tile p { color: var(--muted); font-size: 16px; line-height: 1.55; margin-top: 8px; }
.tile .go { margin-top: auto; padding-top: 18px; color: var(--green); font-weight: 700; font-size: 15px; }
.tile .k { color: var(--green); font-weight: 700; font-size: 14px; margin-bottom: 10px; }
.sage { background: var(--sage); border-color: var(--sage-line); } .sage p { color: var(--ink); }
.plan h2 { margin: 0; font-size: 24px; } .plan .price { font-size: 60px; font-weight: 800; letter-spacing: -.04em; line-height: 1; margin-top: 18px; }
.plan .price small { font-size: 17px; font-weight: 500; letter-spacing: 0; color: var(--muted); } .plan.sage .price small { color: var(--ink); }
.plan .price s { font-size: 30px; font-weight: 600; color: var(--muted); margin-right: 8px; }
.plan ul { margin: 18px 0 24px 20px; color: var(--ink); font-size: 16px; }
.badge { align-self: flex-start; background: var(--green); color: var(--on-green); font-size: 13px; font-weight: 700; padding: 5px 12px; border-radius: 999px; margin-bottom: 14px; }
.btn2 { display: inline-flex; align-items: center; justify-content: center; min-height: 48px; padding: 0 24px; border-radius: 999px; background: var(--green); color: var(--on-green); font-weight: 700; font-size: 16px; text-decoration: none; }
.btn2.quiet { background: transparent; color: var(--ink); border: 1px solid var(--field); }
.plan .price + p { margin-top: 14px; }
.plan .btn2 { margin-top: 18px; } .plan .deal { color: var(--ink); font-weight: 600; min-height: 3.1em; } .plan .btn2 + p { margin-top: 22px; } .plan ul { margin-bottom: 0; } .plan ul + .fine { margin-top: 18px; }
.plans .price { font-size: 52px; white-space: nowrap; } .plans .price s { font-size: 26px; margin-right: 6px; } .plans .btn2 { padding: 0 16px; }
@media (max-width: 1040px) and (min-width: 861px) { .plans .price { font-size: 42px; } .plans .price s { font-size: 22px; } .plans .price small { font-size: 15px; } .plans .tile { padding: 24px 20px; } .plan .deal { font-size: 14px; } }
.bill { display: flex; width: max-content; gap: 4px; margin: 28px auto 0; padding: 4px; border: 1px solid var(--line); border-radius: 999px; background: var(--card); }
.bill legend { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
.bill input { position: absolute; opacity: 0; } .bill label { display: flex; align-items: center; min-height: 44px; padding: 0 22px; border-radius: 999px; font-weight: 700; font-size: 16px; cursor: pointer; }
.bill input:checked + label { background: var(--ink); color: var(--card); } .bill input:focus-visible + label { outline: 3px solid var(--green); outline-offset: 2px; }
.yr-only, main:has(#bill-year:checked) .mo-only { display: none; } main:has(#bill-year:checked) .yr-only { display: inline; } main:has(#bill-year:checked) p.yr-only { display: block; }
.plans .price .yr-only { font-size: .82em; } .bill + .plans { margin-top: 12px; }
.cmp { width: 100%; border-collapse: collapse; font-size: 16px; min-width: 480px; }
.cmp th, .cmp td { padding: 14px 16px; border-bottom: 1px solid var(--line); text-align: left; } .cmp tr:last-child > * { border-bottom: 0; }
.cmp thead th { font-size: 15px; } .cmp tbody th { font-weight: 500; } .cmp td, .cmp thead th + th { text-align: center; width: 24%; }
.cmp .y { color: var(--green); font-weight: 800; } .cmp .n { color: var(--muted); }
.box { background: var(--card); border: 1px solid var(--line); border-radius: 28px; padding: 10px 14px; margin-top: 24px; overflow-x: auto; position: relative; }
.qa details { border-bottom: 1px solid var(--line); } .qa summary { cursor: pointer; padding: 18px 2px; font-size: 18px; font-weight: 700; }
.qa details p { margin: 0 2px 18px; color: var(--muted); max-width: 65ch; }
.words { display: grid; grid-template-columns: repeat(2, 1fr); gap: 0 40px; margin-top: 16px; }
.words div { border-top: 1px solid var(--line); padding: 18px 0; } .words dt { font-weight: 700; font-size: 17px; } .words dd { margin: 4px 0 0; color: var(--muted); font-size: 16px; line-height: 1.55; }
.top + .fo { margin: 20px 0 24px; } .sec > .cta-box { margin-top: 0; }
@media (max-width: 860px) { .top + .fo { gap: 8px; padding: 16px 20px; margin: 16px 0; } .top + .fo .fo-c, .top + .fo .fo-s i { display: none; } }
.fine { font-size: 15px; color: var(--muted); }
@media (max-width: 860px) { .g3 { grid-template-columns: 1fr; } }
@media (max-width: 720px) { .top { padding-top: 32px; } .g2, .words { grid-template-columns: 1fr; } .tile { padding: 22px; border-radius: 24px; } .sec { margin-top: 48px; } .plan .price { font-size: 50px; } .cmp { min-width: 0; font-size: 15px; } .cmp th, .cmp td { padding: 12px 6px; } }
@media (max-width: 380px) { .box { padding: 4px 6px; } .cmp, .cmp thead th { font-size: 12.5px; } .cmp th, .cmp td { padding: 10px 2px; } }
@media (prefers-reduced-motion: reduce) { a.tile { transition: none; } a.tile:hover { transform: none; } }
</style>"""


# Where homes can be valued today: app_config.markets_live plus Detroit. /pricing, /press and the homepage FAQ print it.
VALUED_PLACES = "Connecticut, Florida, Maryland, Chicago and its Cook County suburbs, Cleveland, Columbus, Denver, Detroit, Milwaukee, New York City (not Manhattan), Philadelphia, Pittsburgh, Washington, DC, most of Fulton County (Georgia), York County (Virginia), and New Jersey homes sold in the last two years"

# The Founder offer: the numbers are the terms' own ($100 instead of $150 for the first 100, while subscribed).
# topbar.js fills in the real seats left and the clock, and hides it once the seats are gone.
OFFER = """<div class="fo founder-only" role="group" aria-label="Founder price">
    <div class="fo-t"><b>33% off Pro. <em>For life.</em></b><span>For the first 100 subscribers, as long as they stay subscribed.</span></div>
    <div class="fo-s" data-seats-box hidden><b data-seats-n></b> of 100 Founder seats left<i aria-hidden="true"><u data-seats-bar></u></i></div>
    <div class="fo-c pre-only" data-count-box hidden>Founder seats open in<b data-count></b></div>
  </div>"""


def cta_box(title="Your next deal won't find itself.", text="Eight AI agents find off-market owners, price the house from dated county sales and set your max offer. You approve it."):
    """The closing ask on every guide, law, tool and market page."""
    return f"""<div class="cta-box">
  <h2 style="margin:0;color:#fff">{title}</h2>
  <p>{text} <b class="pre-only" style="color:#F1FFF9">Free until January 1. No card needed.</b><b class="live-only" style="color:#F1FFF9">Every plan starts with 7 days free.</b></p>
  <p class="founder-only"><b style="color:#39FF88">33% off Pro for life</b> for the first 100 subscribers, as long as they stay subscribed.<span data-seats-box hidden> <b style="color:#F1FFF9"><span data-seats-n></span> seats left.</b></span></p>
  <a class="btn pre-only" href="/home#waitlist">Start free today</a><a class="btn live-only" href="/?signup">Start 7 days free</a>
</div>"""


def button(quiet=False):
    """One button per plan: the waitlist before launch, sign-up after, the plan screen for a signed-in customer."""
    q = " quiet" if quiet else ""
    return (
        f'<a class="btn2{q} signed-out pre-only" href="/home#waitlist">Start free today</a>'
        f'<a class="btn2{q} signed-out live-only" href="/?signup">Start 7 days free</a>'
        f'<a class="btn2{q} signed-in-only" href="/?desk=billing" data-app-tab="billing">See your plan</a>'
    )


# Columns: Starter, Pro, Ultra (Elijah, Dec 24; were Homebuyer, AcqDesk, AcqDesk Pro). Yearly (Elijah, Dec 28) is twelve months at the same rate: never call it a saving. Starter (Elijah, Dec 22): $50 a month, 3-month minimum after the 7 free days (Dec 23),
# 7 address checks a day, Scout in 3 ZIP codes, the morning brief and closing checklists.
COMPARE = [
    ("Who it's for", "Buying a home to live in", "Investors and wholesalers", "Teams and volume"),
    ("AI agents working for you", "4: Scout, Analyst, Logger and Closer", "All 8", "All 8, with priority"),
    ("Analyze a house: search any U.S. address", "7 a day", "Unlimited", "Unlimited"),
    ("Values from dated county sales, with every sale shown", True, True, True),
    ("Scout, the morning brief and closing checklists", True, True, True),
    ("What to offer, ready for your approval", "An offer range at or under what the home is worth", "Your max offer", "Your max offer"),
    ("Your best deals first, starting with 3 a day", False, True, True),
    ("Active buyers from recorded sales, in Detroit and Illinois", False, True, True),
    ("Call script and 4 seller emails for each owner", False, True, True),
    ("Bulk analyze", False, False, "500 addresses a list, 1,000 a day"),
    ("Buyer intros in Wholesaler mode", False, False, True),
    ("CSV export", False, False, True),
    ("Seats", "1", "1", "5, with roles"),
    ("ZIP codes Scout watches", "3", "Unlimited", "Unlimited"),
    ("Off-market leads", "In your 3 ZIP codes", "Unlimited", "Unlimited"),
    ("Saved homes and deals", "Unlimited", "Unlimited", "Unlimited"),
    ("Free trial", "7 days", "7 days", "7 days"),
    ("Pay monthly or yearly", True, True, True),
    ("Pause for 1 to 3 months and keep your price", "On monthly, after the minimum", "On monthly", "On monthly"),
]


def cell(v):
    if v is True:
        return '<td><span class="y" aria-hidden="true">✓</span><span class="sr">Yes</span></td>'
    if v is False:
        return '<td><span class="n" aria-hidden="true">–</span><span class="sr">No</span></td>'
    return f"<td>{html.escape(v)}</td>"


FAQ = [
    ("When am I charged?", "Your card is taken at checkout and nothing is charged for 7 days. On day 8 your plan starts: you pay for the month, or for the full year if you chose yearly. It renews every month or every year until you cancel in Manage billing. Each account gets one free trial."),
    ("Is yearly cheaper?", "No. Yearly is the same rate as monthly, paid once: Starter $600, Pro $1,800 (Founder $1,200) and Ultra $5,400 a year. You get one bill a year instead of twelve, and yearly Starter has no 3-month minimum."),
    ("Which plan is for me?", "Starter is for buying a home to live in, with or without an agent: you check up to 7 addresses a day and see what each is worth and what to offer. Pro and Ultra are for investors and wholesalers, with all eight agents finding and working deals."),
    ("What's unlimited?", "On Pro and Ultra: ZIP codes, off-market leads, saved deals, address checks, max offers, call scripts, seller emails and closing checklists. There are no credits and no per-lead fees. What has a number: Starter checks 7 addresses a day in 3 ZIP codes; on Ultra, bulk analyze takes 500 addresses a list and 1,000 a day, buyer intros go to 100 buyers a day, and the plan has 5 seats."),
    ("How does Founder pricing work?", "The first 100 Pro subscribers pay $100 a month instead of $150, or $1,200 a year instead of $1,800, for life, while the subscription stays active. The first 100 waitlist spots each hold a Founder seat until public signup opens. Founder covers the Pro plan."),
    ("When can I subscribe?", "Waitlist members can subscribe on January 1, 2027. Public signup and subscriptions open January 2. Until then the full desk is free for waitlist members."),
    ("Can I pause or cancel?", "Yes. A paid monthly plan can be paused for 1 to 3 months: billing and your agents stop, and your data, price and any Founder seat are kept. Cancel Pro or Ultra anytime in Manage billing, and the plan runs to the end of the month or year you paid for. Yearly plans can't be paused. Starter paid monthly has a 3-month minimum; the terms have the details."),
    ("Are there refunds?", "Past charges aren't refunded except where the law requires it. If a charge looks wrong, email hello@acqdesk.app within 14 days."),
    ("Is tax included?", "No. Prices are before tax, and Stripe adds any tax at checkout."),
]


def pricing_body():
    rows = "\n".join(f'<tr><th scope="row">{html.escape(n)}</th>{cell(h)}{cell(a)}{cell(b)}</tr>' for n, h, a, b in COMPARE)
    faq = "\n".join(f"<details><summary>{html.escape(q)}</summary><p>{html.escape(a)}</p></details>" for q, a in FAQ)
    return f"""{CSS}
<style>.sr {{ position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }}</style>
<main class="wrap wide" id="main">
  <header class="top">
    <h1>Pricing</h1>
    <p class="lede"><b style="color:var(--ink)">Every plan starts with 7 days free.</b> No credits, no per-lead fees. Pay monthly or yearly. Cancel Pro or Ultra anytime.</p>
  </header>
  {OFFER}
  <fieldset class="bill"><legend>How to pay</legend><input type="radio" name="bill" id="bill-month" checked><label for="bill-month">Monthly</label><input type="radio" name="bill" id="bill-year"><label for="bill-year">Yearly</label></fieldset>
  <div class="grid g3 plans">
    <section class="tile plan" aria-label="Starter plan">
      <span class="badge" style="background:var(--raise);color:var(--ink)">Buying a home to live in</span>
      <h2>Starter</h2>
      <div class="price"><span class="mo-only">$50 <small>/ month</small></span><span class="yr-only">$600 <small>/ year</small></span></div>
      <p class="deal">7 days free,<br><span class="mo-only">then a 3-month minimum.</span><span class="yr-only">then a full year.</span> <a href="/terms#billing">Terms</a></p>
      {button(True)}
      <p><b>Don't overpay for your home.</b> Walk into every offer knowing what it's really worth, with or without an agent.</p>
      <ul><li><b>4 AI agents on your home search:</b> Scout, Analyst, Logger and Closer</li><li><b>Analyze a house:</b> search an address and see the county sales behind its value, 7 a day</li><li><b>Know what to offer:</b> a range that never tops the home's value or your budget</li><li><b>See what the neighbors paid,</b> sale by sale</li><li><b>3 ZIP codes watched,</b> with a brief every morning</li><li><b>A closing checklist,</b> with or without a real estate agent</li></ul>
    </section>
    <section class="tile plan sage" aria-label="Pro plan">
      <span class="badge"><span class="founder-only">33% off for life<span data-founder-left hidden></span></span><span class="gone-only">For investors and wholesalers</span></span>
      <h2>Pro</h2>
      <div class="price"><span class="mo-only"><span class="founder-only"><s aria-label="Regular price $150">$150</s>$100</span><span class="gone-only">$150</span> <small>/ month</small></span><span class="yr-only"><span class="founder-only"><s aria-label="Regular price $1,800">$1,800</s>$1,200</span><span class="gone-only">$1,800</span> <small>/ year</small></span></div>
      <p class="deal">7 days free.<br><span class="founder-only">Founders save $600 every year.</span></p>
      {button()}
      <p><b>Eight agents working your deals every day.</b> <span class="founder-only"><span class="mo-only">$100</span><span class="yr-only">$1,200</span> is the Founder price: yours for life while the subscription stays active. After the first 100, it's <span class="mo-only">$150 a month.</span><span class="yr-only">$1,800 a year.</span></span></p>
      <ul><li><b>All 8 AI agents:</b> Scout, Analyst, Offer, Matchmaker, Envoy, Logger, Auditor and Closer</li><li><b>Analyze a house:</b> search any U.S. address. See what's on record, plus its value and max offer where county sales support one</li><li><b>Your best deals first:</b> starting with 3 a day, each with its next step</li><li><b>Off-market owners</b> found in public records</li><li><b>Your max offer</b> on each deal, with the dated county sales behind it. You approve it.</li><li><b>Active buyers:</b> who's buying and what they pay, from recorded sales in Detroit and Illinois</li><li><b>Reach the owner:</b> a call script and 4 seller emails for each deal, sent by you</li><li><b>No limits</b> on ZIP codes, leads or searches</li></ul>
    </section>
    <section class="tile plan" aria-label="Ultra plan">
      <span class="badge" style="background:var(--raise);color:var(--ink)">For teams and volume</span>
      <h2>Ultra</h2>
      <div class="price"><span class="mo-only">$450 <small>/ month</small></span><span class="yr-only">$5,400 <small>/ year</small></span></div>
      <p class="deal">7 days free.<br>5 seats: <span class="mo-only">$90</span><span class="yr-only">$1,080</span> each when full.</p>
      {button(True)}
      <p><b>Drop in 500 addresses. Get back the best deals first.</b> One desk for your whole team. Everything in Pro, plus:</p>
      <ul><li><b>All 8 AI agents, with priority:</b> your desk goes to the front of the line</li><li><b>5 seats:</b> you and 4 teammates, each set to work deals or view only</li><li><b>Bulk analyze:</b> 500 addresses a list, 1,000 a day, with the best deals sorted to the top</li><li><b>Buyer intros</b> in Wholesaler mode: your buyers ranked for the deal and an email drafted to each, sent only when you approve</li><li><b>CSV export</b> of your leads and deals</li></ul>
    </section>
  </div>
  <p class="fine yr-only" style="margin-top:18px"><b>Same rate as monthly, paid once a year.</b> The full year is charged on day 8, and yearly plans can't be paused.</p>
  <p class="fine" style="margin-top:18px">Your card is taken at checkout and charged on day 8 unless you cancel, then every <span class="mo-only">month</span><span class="yr-only">year</span> until you cancel. Past charges aren't refunded except where the law requires it. One free trial per account. Prices are before tax. <a href="/terms#billing">Full billing terms</a></p>
  <p class="fine" style="margin-top:12px"><b>Where homes can be valued today,</b> when recent sales support it: {VALUED_PLACES}. Elsewhere you see what public records show.</p>

  <section class="sec"><h2>What each plan includes</h2>
    <div class="box" role="region" aria-label="Plan comparison" tabindex="0"><table class="cmp"><thead><tr><th scope="col">Feature</th><th scope="col">Starter</th><th scope="col">Pro</th><th scope="col">Ultra</th></tr></thead><tbody>
{rows}
    </tbody></table></div>
  </section>
  <section class="sec qa" style="margin-bottom:56px"><h2>Pricing questions</h2>
{faq}
  </section>
  <section class="sec" style="margin-bottom:56px">{cta_box()}</section>
</main>"""


STEPS = [
    ("1", "Set your buy box", "Tell the agents where you buy, your top price, your MAO % and what repairs cost you. They only bring you houses that fit.", "Open Buy box", "buybox"),
    ("2", "Start with today's deals", "Command opens on up to 3 deals worth your day, best first, with the next step on each one.", "Open Command", "home"),
    ("3", "Check the number", "Open a deal and read the county sales behind its value. GO means they agree. VERIFY means see the house or get photos first.", "Open Deals", "deals"),
    ("4", "Approve the max offer", "Fixed-up value × your MAO % − repairs, and your assignment fee if you wholesale. No number goes out until you approve it.", "Open Deals", "deals"),
    ("5", "Reach the owner", "Use the call script on the deal. Prices are for the phone only, and never above the max offer you approved.", "Open Deals", "deals"),
    ("6", "Carry it to close", "Once an offer is accepted, Closer adds the checklist. Your title company or attorney prepares the contract.", "Open Deals", "deals"),
]

TOOLS = [
    ("Check a house", "Type an address: its fixed-up value and the county sales behind it. Detroit addresses for now.", "/check"),
    ("Max offer calculator", "Your numbers in, your ceiling out. Works for investors and wholesalers.", "/tools/max-offer"),
    ("Rehab estimator", "A first repair budget from square feet and condition.", "/tools/rehab-estimator"),
    ("Home prices by ZIP", "What homes sold for in each ZIP, from public sales records, city by city.", "/markets"),
]

WORDS = [
    ("ARV (fixed-up value)", "What a house should sell for once it's renovated, judged from recent sales of renovated houses near it."),
    ("Max offer (MAO)", "The most you can pay and still make the deal work: ARV × your MAO % − repairs. Wholesalers also subtract their assignment fee."),
    ("MAO %", "The share of the fixed-up value your max offer starts from, before repairs come off. 70% is a common starting point."),
    ("Comps", "Comparable sales: nearby houses of similar size and condition that sold recently."),
    ("Arm's-length sale", "A sale between strangers at a market price. Transfers between relatives and foreclosures usually aren't, so they make poor comps."),
    ("Buy box", "The kind of house you buy: areas, price range, size and repairs you'll take on."),
    ("Absentee owner", "An owner whose mail goes somewhere other than the house."),
    ("Wholesaling", "Putting a house under contract, then passing that contract, or the house, to a buyer for a fee."),
    ("Assignment fee", "What a wholesaler is paid for handing a purchase contract to another buyer."),
    ("Double close", "Two back-to-back closings: the wholesaler buys the house, then sells it to the end buyer."),
    ("Title company", "The neutral company that checks who owns the house and what is owed on it, and handles the money at closing. Some states use an attorney."),
    ("GO, VERIFY and PASS", "Analyst's read on a deal. GO: enough renovated sales that agree. VERIFY: too few sales, or they disagree. PASS: there's no room for an offer."),
]


def learn_body(posts):
    # the order a new buyer needs them, not the order they were written
    order = ["how-to-calculate-arv-from-county-records", "how-to-calculate-max-allowable-offer", "find-cash-buyers-with-public-deed-records", "what-is-an-ai-deal-desk"]
    ranked = sorted(posts, key=lambda p: order.index(p["slug"]) if p["slug"] in order else len(order))
    guides = "\n".join(
        f'<a class="tile" href="/blog/{p["slug"]}"><span class="k">{p["minutes"]} min read</span><h3>{html.escape(p["title"])}</h3><p>{html.escape(p["description"])}</p><span class="go">Read the guide</span></a>'
        for p in ranked
    )
    steps = "\n".join(
        f'<a class="tile" href="/?desk={tab}" data-app-tab="{tab}"><span class="k">Step {n}</span><h3>{html.escape(t)}</h3><p>{html.escape(d)}</p><span class="go">{html.escape(go)}</span></a>'
        for n, t, d, go, tab in STEPS
    )
    tools = "\n".join(f'<a class="tile sage" href="{u}"><h3>{html.escape(t)}</h3><p>{html.escape(d)}</p><span class="go">Open it free</span></a>' for t, d, u in TOOLS)
    words = "\n".join(f"<div><dt>{html.escape(w)}</dt><dd>{html.escape(d)}</dd></div>" for w, d in WORDS)
    return f"""{CSS}
<main class="wrap wide" id="main">
  <header class="top">
    <h1>Learn the deal, then the desk.</h1>
    <p class="lede">Plain-English guides, free tools and a six-step tour, for wholesalers and investors.</p>
  </header>
  <section class="sec" id="desk"><h2>Your desk in six steps</h2><p>Each step opens the real screen. No account yet? You'll see it with sample data.</p><div class="grid g3">
{steps}
  </div></section>
  <section class="sec" id="tools"><h2>Free tools</h2><p>No account needed.</p><div class="grid g3">
{tools}
  </div></section>
  <section class="sec" id="laws"><h2>Know your state's rules</h2><div class="grid"><a class="tile" href="/laws"><h3>Wholesaling laws by state, 2026</h3><p>Which states we've checked, what each one asks for, and the source and date. Not legal advice.</p><span class="go">See the states</span></a></div></section>
  <section class="sec" id="words"><h2>Words you'll hear</h2><dl class="words">
{words}
  </dl></section>
  <section class="sec" id="guides" style="margin-bottom:56px"><h2>Guides</h2><p>Read them in order if you're new.</p><div class="grid g2">
{guides}
  </div></section>
  <section class="sec" style="margin-bottom:56px">{cta_box()}</section>
</main>"""
