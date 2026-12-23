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
.plan .btn2 { margin-top: auto; }
.plans .price { font-size: 52px; white-space: nowrap; } .plans .price s { font-size: 26px; margin-right: 6px; } .plans .btn2 { padding: 0 16px; }
@media (max-width: 1040px) and (min-width: 861px) { .plans .price { font-size: 42px; } .plans .price s { font-size: 22px; } .plans .price small { font-size: 15px; } }
.cmp { width: 100%; border-collapse: collapse; font-size: 16px; min-width: 480px; }
.cmp th, .cmp td { padding: 14px 16px; border-bottom: 1px solid var(--line); text-align: left; } .cmp tr:last-child > * { border-bottom: 0; }
.cmp thead th { font-size: 15px; } .cmp tbody th { font-weight: 500; } .cmp td, .cmp thead th + th { text-align: center; width: 24%; }
.cmp .y { color: var(--green); font-weight: 800; } .cmp .n { color: var(--muted); }
.box { background: var(--card); border: 1px solid var(--line); border-radius: 28px; padding: 10px 14px; margin-top: 24px; overflow-x: auto; }
.qa details { border-bottom: 1px solid var(--line); } .qa summary { cursor: pointer; padding: 18px 2px; font-size: 18px; font-weight: 700; }
.qa details p { margin: 0 2px 18px; color: var(--muted); max-width: 65ch; }
.words { display: grid; grid-template-columns: repeat(2, 1fr); gap: 0 40px; margin-top: 16px; }
.words div { border-top: 1px solid var(--line); padding: 18px 0; } .words dt { font-weight: 700; font-size: 17px; } .words dd { margin: 4px 0 0; color: var(--muted); font-size: 16px; line-height: 1.55; }
.fine { font-size: 15px; color: var(--muted); }
@media (max-width: 860px) { .g3 { grid-template-columns: 1fr; } }
@media (max-width: 720px) { .top { padding-top: 32px; } .g2, .words { grid-template-columns: 1fr; } .tile { padding: 22px; border-radius: 24px; } .sec { margin-top: 48px; } .plan .price { font-size: 50px; } .cmp { min-width: 0; font-size: 15px; } .cmp th, .cmp td { padding: 12px 6px; } }
@media (prefers-reduced-motion: reduce) { a.tile { transition: none; } a.tile:hover { transform: none; } }
</style>"""


def button(quiet=False):
    """One button per plan: the waitlist before launch, sign-up after, the plan screen for a signed-in customer."""
    q = " quiet" if quiet else ""
    return (
        f'<a class="btn2{q} signed-out pre-only" href="/home#waitlist">Join the waitlist</a>'
        f'<a class="btn2{q} signed-out live-only" href="/?signup">Start 7 days free</a>'
        f'<a class="btn2{q} signed-in-only" href="/?desk" data-app-tab="billing">See your plan</a>'
    )


# Columns: Homebuyer, Acq.Desk, Acq.Desk Pro. Homebuyer (Elijah, Dec 22): $50 a month, 3-month minimum after the 7 free days (Dec 23),
# 7 address checks a day, Scout in 3 ZIP codes, the morning brief and closing checklists.
COMPARE = [
    ("Who it's for", "Buying a home to live in", "Investors and wholesalers", "Teams and volume"),
    ("Values from dated county sales, with every sale shown", True, True, True),
    ("Scout, the morning brief and closing checklists", True, True, True),
    ("All eight agents, every day", False, True, True),
    ("What to offer, ready for your approval", "An offer range at or under what the home is worth", "Your max offer", "Your max offer"),
    ("Call scripts and seller emails", False, "Unlimited", "Unlimited"),
    ("Address checks", "7 a day", "Unlimited", "Unlimited"),
    ("ZIP codes Scout watches", "3", "Unlimited", "Unlimited"),
    ("Off-market leads", "In your 3 ZIP codes", "Unlimited", "Unlimited"),
    ("Saved deals", "Unlimited", "Unlimited", "Unlimited"),
    ("Free trial", "7 days", "7 days", "7 days"),
    ("Minimum", "3 months", "None", "None"),
    ("Pause for 1 to 3 months and keep your price", "After the minimum", True, True),
    ("Bulk analyze", False, False, "500 addresses a list, 1,000 a day"),
    ("Buyer intros in Wholesaler mode", False, False, True),
    ("Priority agent runs", False, False, True),
    ("CSV export", False, False, "Unlimited"),
    ("Seats", "1", "1", "5, with roles"),
]


def cell(v):
    if v is True:
        return '<td><span class="y" aria-hidden="true">✓</span><span class="sr">Yes</span></td>'
    if v is False:
        return '<td><span class="n" aria-hidden="true">–</span><span class="sr">No</span></td>'
    return f"<td>{html.escape(v)}</td>"


FAQ = [
    ("When am I charged?", "Your card is taken at checkout and nothing is charged for 7 days. On day 8 your plan starts and renews every month until you cancel in Manage billing. Each account gets one free trial. Homebuyer has a 3-month minimum that starts on day 8: $50 a month for at least 3 months ($150 in all, plus tax), then until you cancel. Cancel during the 7 free days and you pay nothing."),
    ("Which plan is for me?", "Homebuyer is for buying a home to live in, with or without an agent: you check up to 7 addresses a day and see what each is worth and what to offer. Acq.Desk and Acq.Desk Pro are for investors and wholesalers, with all eight agents finding and working deals."),
    ("What's unlimited?", "On Acq.Desk and Acq.Desk Pro: ZIP codes, off-market leads, saved deals, address checks, max offers, call scripts, seller emails and closing checklists. There are no credits and no per-lead fees. What has a number: Homebuyer checks 7 addresses a day in 3 ZIP codes; on Pro, bulk analyze takes 500 addresses a list and 1,000 a day, buyer intros go to 100 buyers a day, and the plan has 5 seats."),
    ("How does Founder pricing work?", "The first 100 monthly subscribers pay $75 a month instead of $100, for life, while the subscription stays active. The first 100 waitlist spots each hold a Founder seat until public signup opens. Founder is monthly only and covers the Acq.Desk plan."),
    ("When can I subscribe?", "Waitlist members can subscribe on January 1, 2027. Public signup and subscriptions open January 2. Until then the full desk is free for waitlist members."),
    ("Can I pause or cancel?", "Yes. A paid plan can be paused for 1 to 3 months: billing and your agents stop, and your data, price and any Founder seat are kept. Cancel Acq.Desk or Acq.Desk Pro anytime in Manage billing, and the plan runs to the end of the month you paid for. Homebuyer can be canceled free during the 7 free days, then has a 3-month minimum: cancel during it and the plan ends when the 3 months are up. After that, pause or cancel anytime."),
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
    <p class="lede">No credits, no per-lead fees. Pause or cancel Acq.Desk anytime.</p>
  </header>
  <div class="grid g3 plans">
  <section class="tile plan" aria-label="Homebuyer plan">
    <span class="badge" style="background:var(--raise);color:var(--ink)">Buying a home to live in</span>
    <h2>Homebuyer</h2>
    <div class="price">$50 <small>/ month</small></div>
    <p style="color:var(--ink);font-weight:600;margin-bottom:0">3-month minimum</p>
    <p>For one buyer and one home, with or without an agent. See what a home is worth before you offer, and never offer above it or above your budget.</p>
    <ul><li>7 address checks a day, each valued from dated county sales</li><li>Pick the condition you saw: move-in ready, needs work or full gut</li><li>An offer range for you to approve</li><li>Scout in 3 ZIP codes and a morning brief</li><li>A closing checklist, including buying without an agent</li></ul>
    <p class="fine" style="margin-bottom:16px"><b>3-month minimum</b> ($150 in all, plus tax), billed monthly from day 8. Cancel during the 7 free days and you pay nothing. Homes can be valued today in Detroit, Chicago, Philadelphia and Cleveland; elsewhere you see the county record without a value.</p>
    <a class="btn2 quiet signed-out pre-only" href="/home#waitlist">Join the waitlist</a><a class="btn2 quiet signed-out live-only" href="/?signup">Start 7 days free</a><a class="btn2 quiet signed-in-only" href="/?desk" data-app-tab="billing">See your plan</a>
  </section>
    <section class="tile plan sage" aria-label="Acq.Desk plan">
      <span class="badge">First 100 subscribers<span data-founder-left hidden></span></span>
      <h2>Acq.Desk</h2>
      <div class="price"><s aria-label="Regular price $100">$100</s>$75 <small>/ month</small></div>
      <p>The full eight-agent desk. $75 is the Founder price: yours for life while the subscription stays active. After the first 100, it's $100 a month.</p>
      <ul><li>Unlimited ZIP codes, in every market we cover</li><li>Unlimited off-market leads from public records</li><li>Unlimited address checks and saved deals</li><li>Unlimited max offers, each ready for you to approve</li><li>Unlimited call scripts, seller emails and closing checklists</li></ul>
      {button()}
    </section>
    <section class="tile plan" aria-label="Acq.Desk Pro plan">
      <span class="badge" style="background:var(--raise);color:var(--ink)">For teams and volume</span>
      <h2>Acq.Desk Pro</h2>
      <div class="price">$150 <small>/ month</small></div>
      <p>Everything unlimited in Acq.Desk, plus:</p>
      <ul><li>Bulk analyze: up to 500 addresses a list</li><li>Buyer intros in Wholesaler mode</li><li>Priority agent runs</li><li>Unlimited CSV exports</li><li>5 seats, with a role for each teammate</li></ul>
      {button(True)}
    </section>
  </div>
  <p class="fine" style="margin-top:18px">Your card is taken at checkout and charged on day 8 unless you cancel, then every month until you cancel. Homebuyer runs for at least 3 months once it starts billing. Past charges aren't refunded except where the law requires it. One free trial per account. Prices are before tax. <a href="/terms#billing">Full billing terms</a></p>

  <section class="sec"><h2>What each plan includes</h2>
    <div class="box" role="region" aria-label="Plan comparison" tabindex="0"><table class="cmp"><thead><tr><th scope="col">Feature</th><th scope="col">Homebuyer</th><th scope="col">Acq.Desk</th><th scope="col">Pro</th></tr></thead><tbody>
{rows}
    </tbody></table></div>
  </section>
  <section class="sec qa" style="margin-bottom:56px"><h2>Pricing questions</h2>
{faq}
  </section>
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
        f'<a class="tile" href="/?desk" data-app-tab="{tab}"><span class="k">Step {n}</span><h3>{html.escape(t)}</h3><p>{html.escape(d)}</p><span class="go">{html.escape(go)}</span></a>'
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
</main>"""
