"""Blog articles for acqdesk.app/blog. Body is HTML. Keep every number honest and the math consistent.

Optional fields on a post (build_pages.py shows each on the page and repeats it in the page's structured data,
so search and AI engines read exactly what a reader sees; never put anything in them that isn't true of the post):
  "updated":  "YYYY-MM-DD" when the post last changed.
  "signed":   False to leave off the founder's sign-off. Posts dated 2026-12-23 or later are signed by build_pages.py
              itself ("Elijah Andrews, Author and founder of Acq.Desk" at the end); never type the sign-off into a body.
  "findings": ["One sentence.", ...]  2 to 4 plain sentences with the post's main numbers; shown as "Key findings" at the top.
  "faq":      [("Question?", "Plain-text answer."), ...]  shown as "Questions" at the end.
  "sources":  [("Name of the source", "https://..."), ...]  the primary sources the post links.
  "dataset":  {"name": ..., "description": ..., "temporalCoverage": "2025-12/2026-12", "spatialCoverage": "Detroit, Michigan"}
              only when the post publishes original numbers.
"""

POSTS = [
    {
        "slug": "how-to-calculate-max-allowable-offer",
        "title": "How to Calculate Your Maximum Allowable Offer (MAO) With the 70% Rule",
        "description": "The maximum allowable offer formula for wholesalers and flippers, step by step, with a worked example and the mistakes that kill deals.",
        "tag": "Offers",
        "date": "2026-11-28",
        "minutes": 6,
        "body": """
<p>Every profitable wholesale or flip starts with one number: the most you can pay for the house and still make the deal work. That number is your <b>maximum allowable offer</b>, or MAO. Offer more and the deal dies at the closing table or your buyer walks. Offer much less and a competitor gets the contract.</p>

<h2>The MAO formula</h2>
<p>The most common rule of thumb among investors is the <b>70% rule</b>: a cash buyer should pay no more than 70% of the after-repair value, minus the cost of repairs.</p>
<div class="formula">MAO = (ARV × 70%) − repairs − your fee</div>
<ul>
  <li><b>ARV (after-repair value):</b> what the house will sell for once it's fixed up, based on recent sales of renovated homes nearby.</li>
  <li><b>70%:</b> the share of ARV a flipper can pay and still cover holding costs, closing costs, selling costs and profit. The other 30% is their margin.</li>
  <li><b>Repairs:</b> what it will cost to bring the house up to the condition of those renovated comps.</li>
  <li><b>Your fee:</b> if you're wholesaling, your assignment fee comes out of the buyer's price, so it has to come out of your offer too. Flippers buying for themselves leave this at zero.</li>
</ul>

<h2>A worked example</h2>
<p>Say renovated houses near your lead have recently sold for about $120,000, the house needs about $30,000 of work, and you want a $10,000 assignment fee.</p>
<table>
  <tr><th>Step</th><th>Math</th><th>Result</th></tr>
  <tr><td>What a cash buyer can pay</td><td>$120,000 × 70%</td><td>$84,000</td></tr>
  <tr><td>Minus repairs</td><td>$84,000 − $30,000</td><td>$54,000</td></tr>
  <tr><td>Minus your fee</td><td>$54,000 − $10,000</td><td><b>$44,000 MAO</b></td></tr>
</table>
<p>So $44,000 is your ceiling, not your opening offer. Start below it to leave room to negotiate, and walk away if the seller needs more.</p>

<h2>When 70% isn't the right number</h2>
<p>The 70% rule is a starting point. Adjust it for your market and your buyers:</p>
<ul>
  <li><b>Lower-priced houses</b> often need a lower percentage, because fixed costs like closing and holding take a bigger bite out of a small sale price.</li>
  <li><b>Hot markets</b> with lots of buyers may support 75% or more.</li>
  <li><b>Rental buyers</b> care about rent and cash flow more than resale value, so check what landlords in the area actually pay.</li>
</ul>
<p>The best way to set your percentage is to look at what real investors have paid. If cash buyers in a ZIP code keep buying distressed houses at around 65% of renovated values, that's your number there.</p>

<h2>The three mistakes that break the math</h2>
<ol>
  <li><b>Inflated ARV.</b> Using the single highest sale on the street, or comps from a better neighborhood, makes every number after it wrong. Use several renovated sales close by and from the last 6 to 12 months, and lean toward the lower end.</li>
  <li><b>Lowball repairs.</b> Repairs almost always come in higher than the walkthrough guess. Use a price per square foot that matches the level of work (light, medium or heavy) and add a cushion for older houses.</li>
  <li><b>Forgetting your fee.</b> Wholesalers who calculate the buyer's price and then add their fee on top end up with a contract nobody will take.</li>
</ol>

<h2>How Acq.Desk does it</h2>
<p>Acq.Desk runs this same math for every address you type in. It finds the renovated sales in the ZIP from the last 12 months of county records to set the ARV, prices repairs from the house's size using your own light, medium or heavy rate, applies your buy-box percentage and fee, and writes the whole calculation out so you can check every step. Each comp links to the dated county sale behind it.</p>
""",
    },
    {
        "slug": "how-to-calculate-arv-from-county-records",
        "title": "How to Calculate ARV From County Sales Records",
        "description": "A step-by-step way to find after-repair value using public sales data: picking renovated comps, using price per square foot, and avoiding bad comps.",
        "tag": "Valuation",
        "date": "2026-11-28",
        "minutes": 7,
        "body": """
<p>After-repair value (ARV) is the foundation of every offer you make. Get it wrong and your max offer, your buyer's profit and your fee are all wrong with it. The good news is that you don't need an expensive data subscription to get a solid ARV. In many places, the county already publishes every sale.</p>

<h2>What ARV actually is</h2>
<p>ARV is what a house should sell for after it has been fixed up to the standard of the neighborhood. It's not what the house is worth today, and it's not what the nicest house on the block sold for. It's what a typical renovated house like this one sells for, right here, right now.</p>

<h2>Step 1: Pull recent sales near the house</h2>
<p>Start with sales from the last 6 to 12 months, as close to the subject property as you can get. The same ZIP code is a minimum; the same neighborhood or within about a mile is better. Many counties and cities publish sales through an assessor or open-data portal, usually with the sale date, price, address, and the names of the buyer and seller.</p>

<h2>Step 2: Keep only real, arm's-length sales</h2>
<p>Public sales data is full of transactions that tell you nothing about market value. Throw out:</p>
<ul>
  <li>sales between family members or related companies;</li>
  <li>foreclosures, sheriff's sales and tax-sale transfers;</li>
  <li>sales for $1 or other token amounts;</li>
  <li>bulk or portfolio sales of several houses at once.</li>
</ul>
<p>Many assessor records include a sale type or "terms of sale" field that marks arm's-length sales. Use it.</p>

<h2>Step 3: Separate renovated sales from as-is sales</h2>
<p>This is where most ARVs go wrong. A street might have a $40,000 sale of a gutted house and a $130,000 sale of a rehabbed one. Averaging them gives you a number that describes neither. You want the renovated ones for ARV.</p>
<p>Clues in the public record help:</p>
<ul>
  <li><b>An investor sells to an individual.</b> When an LLC or company sells to a person, it's often a finished flip.</li>
  <li><b>An individual sells to an investor.</b> That's usually an as-is purchase, which tells you what distressed houses go for, not ARV.</li>
  <li><b>Price per square foot near the top of the area's range</b> usually means renovated condition.</li>
</ul>

<h2>Step 4: Use price per square foot</h2>
<p>Houses differ in size, so compare them by price per square foot. Divide each renovated sale's price by its living area, then apply that rate to your subject house.</p>
<div class="formula">ARV ≈ renovated price per sq ft × subject house's sq ft</div>
<p>Example: three renovated comps sold at $95, $100 and $110 per square foot. For a 1,200 sq ft house, that suggests a range of about $114,000 to $132,000. A careful investor anchors on the lower end, about $114,000 to $120,000, because it's safer to be pleasantly surprised than stuck with a house that won't sell.</p>

<h2>Step 5: Sanity-check the range</h2>
<ul>
  <li>Do you have at least three renovated comps? With fewer, treat the ARV as a rough estimate.</li>
  <li>Are the comps similar in age, style and bedroom count?</li>
  <li>Does anything in the area pull values up or down, like a busy road, a park, or a block of vacant lots?</li>
</ul>

<h2>Let the county records do the work</h2>
<p>Acq.Desk automates these steps for Detroit. It pulls the last 12 months of sales from the city's public assessor data, keeps only arm's-length sales, separates renovated from as-is sales, and calculates a low and high ARV from price per square foot. It also flags when there are too few renovated sales to be confident. Every comp it uses links back to the dated county record, so you can check the work yourself.</p>
""",
    },
    {
        "slug": "find-cash-buyers-with-public-deed-records",
        "title": "How to Find Cash Buyers for Wholesale Deals Using Public Deed Records",
        "description": "Stop blasting your whole buyer list. Here's how to use public deeds to find the investors who are actually buying near your property.",
        "tag": "Buyers",
        "date": "2026-11-28",
        "minutes": 6,
        "body": """
<p>A wholesale deal is only as good as the buyer who closes it. Most wholesalers build a giant list from meetups and Facebook groups and send every deal to everyone. The result is low response, unsubscribes, and buyers who stop opening your texts. There's a better source hiding in plain sight: the deed records.</p>

<h2>Why deeds beat buyer lists</h2>
<p>A buyer list tells you who said they buy houses. Deed records tell you who actually did, where, when and for how much. An investor who bought three houses within a mile of your property in the last six months is a far better first call than someone who joined your list two years ago.</p>

<h2>Step 1: Get recent sales around your property</h2>
<p>Pull sales from the last 6 to 12 months near the house, ideally within about a mile. County assessor or recorder data usually includes the buyer (grantee) and seller (grantor) names on each deed.</p>

<h2>Step 2: Spot the investors</h2>
<p>Look for patterns in who's buying:</p>
<ul>
  <li><b>Company names:</b> LLCs, holdings companies, trusts and "properties" or "investments" companies are usually investors.</li>
  <li><b>Repeat buyers:</b> the same name showing up on several purchases is a strong signal, even when it's a person.</li>
  <li><b>As-is purchases:</b> buyers paying well below renovated prices are buying fixer-uppers, which is exactly what you're selling.</li>
</ul>
<p>Leave out the noise: banks, government agencies, land banks, churches and utilities show up in deed records but won't buy your deal.</p>

<h2>Step 3: Rank them</h2>
<p>Not every investor is equally likely to take this deal. Rank them by:</p>
<ol>
  <li><b>Distance:</b> how close their purchases are to your property.</li>
  <li><b>Recency:</b> buyers active in the last few months are still in the market.</li>
  <li><b>Price fit:</b> buyers whose past purchases are near your asking price.</li>
  <li><b>Volume:</b> how many houses they've bought nearby.</li>
</ol>
<p>Your top five ranked buyers will usually outperform a blast to five hundred names.</p>

<h2>Step 4: Reach out the right way</h2>
<p>Deed records give you names, not consent to text. Find the business's public contact information, introduce yourself with the specific deal, and ask whether they want to get deals from you. Only add people to text blasts after they agree, and always honor STOP. Respectful outreach builds a list of buyers who actually want to hear from you.</p>

<h2>How Acq.Desk ranks buyers</h2>
<p>For every address, Acq.Desk reads the last 12 months of public deed records around it, filters out banks, agencies and other non-investors, and ranks the investors by how close, how recent and how many their purchases are, and how well their prices fit your deal. It shows why each buyer made the list, like "bought a house 0.3 miles away," and matches buyers from your own list whose buy box fits. When you're ready, you can text the ones who opted in from your own phone. Nothing is sent until you send it. A business number isn't offered yet.</p>
""",
    },
    {
        "slug": "what-is-an-ai-deal-desk",
        "title": "What Is an AI Deal Desk for Real Estate Investors?",
        "description": "An AI deal desk turns one address into a value, an offer and a list of buyers. Here's what it does, what it doesn't, and how to judge one.",
        "tag": "AI in real estate",
        "date": "2026-11-28",
        "minutes": 5,
        "body": """
<p>"AI real estate" can mean anything from a chatbot on an agent's website to software that writes listing descriptions. For investors and wholesalers, the most useful version is narrower and more practical: an <b>AI deal desk</b>.</p>

<h2>What a deal desk does</h2>
<p>In investing firms, the deal desk is the team that decides whether a deal makes sense: what the property is worth, what to offer, and who will buy it. An AI deal desk does that work in software, in seconds, for one investor:</p>
<ul>
  <li><b>Values the property</b> from recent sales of comparable houses.</li>
  <li><b>Calculates the offer</b> from the value, repair costs and your target margin or fee.</li>
  <li><b>Finds the exit</b>, meaning the buyers most likely to take the deal.</li>
  <li><b>Works the deal</b> after that: drafting messages, tracking conversations and preparing paperwork.</li>
</ul>

<h2>What makes one trustworthy</h2>
<p>A deal desk is only useful if you can trust its numbers. Before you rely on one, ask:</p>
<ol>
  <li><b>Where does the data come from?</b> Public county records and recent sales are checkable. "Proprietary estimates" often aren't.</li>
  <li><b>Can you see the math?</b> You should be able to see every comp, every adjustment and every step of the offer.</li>
  <li><b>Who's in control?</b> AI should do the legwork and leave the decisions to you. Nothing should be sent, signed or spent without your approval.</li>
  <li><b>Does it fit your strategy?</b> Your buy box, repair prices and fee should drive the numbers, not a one-size-fits-all formula.</li>
</ol>

<h2>What AI won't replace</h2>
<p>An AI deal desk speeds up the analysis and the busywork. It doesn't replace walking the property, talking to the seller, knowing your local market, or your judgment about whether a deal is worth doing. The best results come from using it to get to good decisions faster.</p>

<h2>How Acq.Desk works</h2>
<p>Acq.Desk is an AI deal desk built for investors and wholesalers, starting in Detroit. Type in an address and its agents get to work: Analyst values the house from county sales, Offer calculates your max offer, and Matchmaker ranks the cash buyers who bought nearby. Scout finds new leads, Envoy drafts your texts, Logger keeps the records, Auditor checks the numbers, and Closer gets the paperwork ready. Every number links back to the public record behind it, and nothing goes out until you say yes.</p>
""",
    },
]
