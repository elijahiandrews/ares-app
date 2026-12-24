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
    {
        "slug": "the-math-behind-ai-real-estate-pricing",
        "title": "The Math Behind AI Real Estate Pricing: Eight Nearby Sales",
        "description": "How Acq.Desk's open-source code values a house: up to eight nearby renovated county sales, adjusted for size and date, give a low and a high value.",
        "tag": "Engineering",
        "date": "2026-12-23",
        "minutes": 13,
        "findings": [
            "Acq.Desk values a house from up to eight renovated county sales that score closest by distance, age, size and house details.",
            "A house that resold 60 days to 2 years after its purchase for at least 1.6 times the price, gaining at least $30,000 and at least $20 per square foot, counts as a proven flip; when three or more are nearby, other sales carry a penalty in the ranking.",
            "The high value is the weighted median of the chosen sales; the low value, which the max offer uses, is their weighted 25th percentile, held at least 10% under the high value before both are rounded.",
            "When fewer than three of the comps are close, or the top quarter sold for more than 1.6 times the bottom quarter per square foot, the value is marked thin instead of county-verified.",
        ],
        "sources": [
            ("Fannie Mae Selling Guide, B4-1.3-08, Comparable Sales", "https://selling-guide.fanniemae.com/sel/b4-1.3-08/comparable-sales"),
            ("IAAO, Standard on Automated Valuation Models", "https://www.iaao.org/wp-content/uploads/Standard_on_Automated_Valuation_Models.pdf"),
            ("Federal Reserve Bank of St. Louis, A Closer Look at House Price Indexes", "https://www.stlouisfed.org/publications/regional-economist/july-2011/a-closer-look-at-house-price-indexes"),
        ],
        "faq": [
            ("Does Acq.Desk use a machine-learning model to value a house?", "Not in this step. The value comes from arithmetic on recorded county sales: pick up to eight renovated sales, adjust each for size and date, and take weighted percentiles. The code is open source, so the method can be read line by line."),
            ("Why eight sales and not three?", "Three is the floor: with fewer than three close comps the result is marked thin. Eight is a setting, picked by replaying past sales with different settings, and each comp is weighted by how close a match it is."),
            ("What happens when no renovated houses have sold nearby?", "The code widens the search to renovated sales in the whole ZIP code. If the ZIP has no usable sale in the last 12 months, it returns an error instead of a number, and the lookup answers that there are not enough renovated sales to price the house yet."),
            ("Which value does the max offer use?", "The low one. The max offer starts from the low value, then applies the percentage and repair prices the user set. The user approves each max offer; nothing is sent without the user's tap."),
        ],
        "body": """
<p>Ask what a run-down house will be worth once it's fixed up, and the honest answer is: about what the fixed-up houses around it just sold for. The trouble is in the words "around it", "just" and "fixed-up". A county's records list every sale, but they don't say which houses were renovated. One ZIP code can hold boarded-up shells and finished rehabs a block apart. Average them together and the number describes no house at all.</p>
<p>Acq.Desk's answer: pick up to eight renovated sales that are nearest, newest and most like the house, adjust each one for size and date, and return two numbers, a high value from the weighted middle of those sales and a low value from their weighted bottom quarter.</p>
<p>There is no machine-learning model in this step. It is arithmetic, in one 281-line TypeScript file, <a href="https://github.com/elijahiandrews/ares-app/blob/e266dae900e7153751936d2f2734dc5a53a87c61/packages/engine/src/valuation.ts#L199-L200"><code>valuation.ts</code></a>, that anyone can read: Acq.Desk's code is open source under Apache 2.0. This post walks through it, with the code as it stood on December 23, 2026.</p>

<h2>The obvious way, and where it breaks</h2>
<p>The obvious way to price a house from public records is one price per square foot for the whole ZIP code: take the median, multiply by the house's size. It breaks in three places.</p>
<ul>
  <li><b>The mix.</b> A ZIP's sales are a blend of shells, rentals and finished rehabs. The median moves with whatever happened to sell, and it sits somewhere between "as it is" and "fixed up", which is neither number an investor needs.</li>
  <li><b>The lines.</b> ZIP codes were drawn for mail routes. The sale across the street can be in another ZIP, and a sale three miles away can be in the same one.</li>
  <li><b>The size.</b> Bigger houses sell for less per square foot. Price a 2,000 sq ft house with the rate that 900 sq ft houses got and the value comes out too high.</li>
</ul>
<p>A second shortcut is to call a sale "renovated" when a company sold it to a person, on the theory that it was a flip. That fails too: companies also sell fixer-uppers to people, cheaply and untouched. The code decides what is renovated by price tier and by what happened to the same house, not by who is on the deed.</p>

<h2>The whole path in one picture</h2>
<svg viewBox="0 0 360 448" role="img" aria-label="The six steps from county sales to a low and a high value" style="display:block;width:100%;max-width:520px;margin:18px auto 0;font-family:Inter,system-ui,sans-serif"><title>From county sales to a low and a high value</title><rect x="0" y="0" width="360" height="448" rx="16" fill="#F8F8FF" /><rect x="20" y="16" width="320" height="52" rx="10" fill="#FFFFFF" stroke="#CACDD2" /><text x="180" y="38" text-anchor="middle" font-size="14" font-weight="700" fill="#1B1F1D">County sales near the house</text><text x="180" y="56" text-anchor="middle" font-size="12" fill="#1B1F1D">arm&#39;s length, size known, last 12 months</text><path d="M180 70 V86 M174 80 L180 87 L186 80" fill="none" stroke="#366948" stroke-width="2" /><rect x="20" y="88" width="320" height="52" rx="10" fill="#FFFFFF" stroke="#CACDD2" /><text x="180" y="110" text-anchor="middle" font-size="14" font-weight="700" fill="#1B1F1D">Which ones are renovated?</text><text x="180" y="128" text-anchor="middle" font-size="12" fill="#1B1F1D">proven flips, then the local top tier</text><path d="M180 142 V158 M174 152 L180 159 L186 152" fill="none" stroke="#366948" stroke-width="2" /><rect x="20" y="160" width="320" height="52" rx="10" fill="#FFFFFF" stroke="#CACDD2" /><text x="180" y="182" text-anchor="middle" font-size="14" font-weight="700" fill="#1B1F1D">Score every candidate</text><text x="180" y="200" text-anchor="middle" font-size="12" fill="#1B1F1D">distance, age, size, house details</text><path d="M180 214 V230 M174 224 L180 231 L186 224" fill="none" stroke="#366948" stroke-width="2" /><rect x="20" y="232" width="320" height="52" rx="10" fill="#FFFFFF" stroke="#CACDD2" /><text x="180" y="254" text-anchor="middle" font-size="14" font-weight="700" fill="#1B1F1D">Keep the 8 lowest scores</text><text x="180" y="272" text-anchor="middle" font-size="12" fill="#1B1F1D">adjust each $/sq ft for size and date</text><path d="M180 286 V302 M174 296 L180 303 L186 296" fill="none" stroke="#366948" stroke-width="2" /><rect x="20" y="304" width="320" height="52" rx="10" fill="#FFFFFF" stroke="#CACDD2" /><text x="180" y="326" text-anchor="middle" font-size="14" font-weight="700" fill="#1B1F1D">Weighted percentiles × house size</text><text x="180" y="344" text-anchor="middle" font-size="12" fill="#1B1F1D">50th = high value, 25th = low value</text><path d="M180 358 V374 M174 368 L180 375 L186 368" fill="none" stroke="#366948" stroke-width="2" /><rect x="20" y="376" width="320" height="52" rx="10" fill="#FFFFFF" stroke="#CACDD2" /><text x="180" y="398" text-anchor="middle" font-size="14" font-weight="700" fill="#1B1F1D">Do the comps agree?</text><text x="180" y="416" text-anchor="middle" font-size="12" fill="#1B1F1D">3+ close comps and spread ≤ 1.6, else thin</text></svg>

<h2>Step 1: which sales count</h2>
<p>The function <code>valueFromSales</code> takes the house (address, ZIP, size, and coordinates and county details when the county has them) and a list of recorded sales. It keeps a sale when three things are true: the county's record marks it arm's length (a real sale between unrelated parties, not a $1 transfer to a relative or a tax deed), it has a price and a floor area, and it was recorded in the 12 months before the newest such sale in the list.</p>
<p>"Near" means within one mile in a straight line, across ZIP lines, when the house and the sale both have coordinates. Without coordinates it means the house's own ZIP. There is one more condition, covered in the edge cases below: in a sparse area the candidates come from the house's ZIP alone.</p>

<h2>Step 2: which of those are renovated</h2>
<p>County records carry no "renovated" flag, so the code infers it two ways. The first is a price tier. It takes the sales within 1.5 miles (or the ZIP, when fewer than 10 sales are that close), finds the 90th percentile of price per square foot, meaning the level that nine in ten of those sales sold at or below, and calls a sale renovated when it sold at or above 70% of that level.</p>
<pre style="overflow-x:auto;background:var(--raise);border-radius:12px;padding:14px 16px;margin-top:14px;font-size:13px;line-height:1.5"><code>export function classifySales(sales: Sale[]): Sale[] {
  const ppsf = sales
    .filter((s) =&gt; s.armsLength)
    .map(pricePerSqft)
    .filter((v): v is number =&gt; v !== null)
    .sort((a, b) =&gt; a - b);
  if (ppsf.length === 0) return sales;
  const p90 = ppsf[Math.min(ppsf.length - 1, Math.ceil(0.9 * ppsf.length) - 1)];
  const tier = 0.7 * p90;
  return sales.map((s) =&gt; {
    const v = pricePerSqft(s);
    let condition: Sale["condition"];
    if (v !== null &amp;&amp; v &gt;= tier) condition = "renovated";
    else if (isBusiness(s.buyer) || isBusiness(s.seller)) condition = "as-is";
    else condition = v === null ? s.condition : "unknown";
    return condition === s.condition ? s : { ...s, condition };
  });
}</code></pre>
<p class="meta"><a href="https://github.com/elijahiandrews/ares-app/blob/e266dae900e7153751936d2f2734dc5a53a87c61/packages/engine/src/valuation.ts#L25-L42">valuation.ts, lines 25 to 42</a></p>
<p>Below the tier, a sale with a business on either side of the deed is marked as an as-is investor purchase. Those are not thrown away: the ten nearest feed a separate as-is median that is returned beside the fixed-up values.</p>
<p>The second way is stronger evidence: the same house sold twice. If a house was bought and then resold 60 days to 2 years later for at least 1.6 times the purchase price, somebody very likely fixed it. We call that a proven flip.</p>
<pre style="overflow-x:auto;background:var(--raise);border-radius:12px;padding:14px 16px;margin-top:14px;font-size:13px;line-height:1.5"><code>export function provenFlips(sales: Sale[], ratio = 1.6, minGain = 30000, minGainPerSqft = 20): Set&lt;Sale&gt; {
  const byHouse = new Map&lt;string, Sale[]&gt;();
  for (const s of sales) {
    if (!(s.price &gt; 0)) continue;
    const k = houseKey(s);
    const l = byHouse.get(k);
    if (l) l.push(s);
    else byHouse.set(k, [s]);
  }
  const out = new Set&lt;Sale&gt;();
  for (const list of byHouse.values()) {
    if (list.length &lt; 2) continue;
    for (const s of list) {
      if (!s.armsLength) continue;
      const t = Date.parse(s.saleDate);
      const gainNeeded = Math.max(minGain, minGainPerSqft * (s.sqft ?? 0));
      if (list.some((b) =&gt; {
        const days = (t - Date.parse(b.saleDate)) / DAY_MS;
        return b !== s &amp;&amp; b.price * ratio &lt;= s.price &amp;&amp; s.price - b.price &gt;= gainNeeded &amp;&amp; days &gt;= 60 &amp;&amp; days &lt;= 730;
      })) out.add(s);
    }
  }
  return out;
}</code></pre>
<p class="meta"><a href="https://github.com/elijahiandrews/ares-app/blob/e266dae900e7153751936d2f2734dc5a53a87c61/packages/engine/src/valuation.ts#L151-L174">valuation.ts, lines 151 to 174</a></p>
<p>Two details in that function matter. The buy side can be any recorded purchase, including a tax or bank sale; the resale has to be arm's length. And the ratio alone is not enough: a shell bought for $10,000 and resold untouched for $30,000 is a 3x resale and no rehab. So the gain must also be at least $30,000, and at least $20 for every square foot of the house.</p>
<p>The comps are drawn from the last 12 months, but the flip check sees every sale the caller passes in. That is why the Detroit loader reads 24 months of sales (<a href="https://github.com/elijahiandrews/ares-app/blob/e266dae900e7153751936d2f2734dc5a53a87c61/packages/engine/src/sources/detroit.ts#L312-L313"><code>SALES_MONTHS</code></a>): a flip's purchase is usually older than its resale.</p>
<p>When three or more proven flips sit within a mile, they lead: plain tier sales are still candidates, but each carries a penalty in the next step. With fewer than three, both kinds compete on equal terms.</p>

<h2>Step 3: score every candidate, keep eight</h2>
<p>Each renovated sale gets a score. Lower is closer to the house.</p>
<pre style="overflow-x:auto;background:var(--raise);border-radius:12px;padding:14px 16px;margin-top:14px;font-size:13px;line-height:1.5"><code>  const scored = renovated.map((s) =&gt; {
    const ratio = s.sqft! / subject.sqft;
    const inBand = ratio &gt;= 1 - o.sizeBand &amp;&amp; ratio &lt;= 1 + o.sizeBand;
    const dist = s.miles ?? (s.zip === subject.zip ? 0.75 : 2);
    // with 3+ proven flips nearby, plain tier comps rank behind them
    const penalty = (s as { flipPenalty?: boolean }).flipPenalty ? 0.75 : 0;
    const t = o.permits &amp;&amp; plan ? rehabTier(s) : null;
    const tierGap = t ? Math.abs(TIER_RANK[t] - TIER_RANK[plan!]) * 0.4 : 0;
    const score = dist + 0.05 * ageMonths(s.saleDate) + 0.5 * Math.abs(Math.log(ratio)) + (inBand ? 0 : 1) + penalty
      + o.factsWeight * factsDistance(subjectFacts, s.facts) + tierGap;
    const timeF = newest ? indexFactor(ix, s.saleDate.slice(0, 7), newest.slice(0, 7)) : 1;
    return { s, score, adj: pricePerSqft(s)! * Math.pow(ratio, o.sizeElasticity) * timeF };
  });
  scored.sort((a, b) =&gt; a.score - b.score);
  const picked = scored.slice(0, Math.max(1, o.k));
  const pairs = picked.map((p) =&gt; ({ v: p.adj, w: 1 / (p.score + 0.25) }));</code></pre>
<p class="meta"><a href="https://github.com/elijahiandrews/ares-app/blob/e266dae900e7153751936d2f2734dc5a53a87c61/packages/engine/src/valuation.ts#L237-L252">valuation.ts, lines 237 to 252</a></p>
<p>Read as a table, the score is a sum of distances, all in rough "miles":</p>
<div class="scroll-x" role="region" aria-label="Table" tabindex="0">
<table>
  <tr><th>Term</th><th>What it adds</th></tr>
  <tr><td>Distance</td><td>Straight-line miles from the house</td></tr>
  <tr><td>Age</td><td>0.05 for each month since the sale</td></tr>
  <tr><td>Size</td><td>0.5 × the log of the size ratio (so twice as big and half as big count the same), plus 1 if the comp is more than 40% bigger or smaller</td></tr>
  <tr><td>Not a proven flip</td><td>0.75, when three or more proven flips are nearby</td></tr>
  <tr><td>House details</td><td>Differences in year built, lot, beds, baths, stories, quality and style, counting a detail when the county has it for both houses</td></tr>
</table>
</div>
<p>So a sale a year old counts as if it were 0.6 miles farther away, and a sale outside the size band as if it were a full mile farther. The eight lowest scores become the comps, or all of them when fewer than eight qualify.</p>
<p>Each comp's price per square foot is then adjusted twice. For size, it is multiplied by (comp size ÷ house size) raised to the power 0.4, which lowers the rate when the house is bigger than the comp and raises it when the house is smaller. For date, it is multiplied by a factor from a repeat-sales price index, which measures how prices moved by looking at houses that sold twice; the factor is held between 0.67 and 1.5, and it is 1 when the area has too few such pairs to fit an index.</p>
<p>Finally each comp gets a weight of 1 ÷ (score + 0.25). An example with made-up numbers, for a 1,000 sq ft house:</p>
<div class="scroll-x" role="region" aria-label="Table" tabindex="0">
<table>
  <tr><th>Example comp</th><th>Score</th><th>Weight</th><th>$/sq ft, sold</th><th>$/sq ft, adjusted for size</th></tr>
  <tr><td>0.4 miles away, 3 months ago, 1,100 sq ft</td><td>0.60</td><td>1.18</td><td>$130</td><td>$135</td></tr>
  <tr><td>0.9 miles away, 10 months ago, 1,500 sq ft</td><td>2.60</td><td>0.35</td><td>$120</td><td>$141</td></tr>
</table>
</div>
<p>The near, recent, similar sale counts more than three times as much as the far, old, oversized one.</p>

<h2>Step 4: two values, and a check on whether to trust them</h2>
<pre style="overflow-x:auto;background:var(--raise);border-radius:12px;padding:14px 16px;margin-top:14px;font-size:13px;line-height:1.5"><code>  const high = weightedPercentile(pairs, o.highPercentile) * subject.sqft;
  const low = Math.min(high * (1 - o.lowCushion), weightedPercentile(pairs, o.lowPercentile) * subject.sqft);
  const spread = weightedPercentile(pairs, 0.75) / weightedPercentile(pairs, 0.25);</code></pre>
<p class="meta"><a href="https://github.com/elijahiandrews/ares-app/blob/e266dae900e7153751936d2f2734dc5a53a87c61/packages/engine/src/valuation.ts#L254-L256">valuation.ts, lines 254 to 256</a></p>
<p>A weighted percentile lines the comps up by adjusted price and walks along them, adding up weights, until it has reached the share asked for. The <b>high value</b> is the weighted median (the 50th percentile) times the house's size. The <b>low value</b> is the weighted 25th percentile times the size, and at least 10% under the high value, however tightly the comps agree. Both are then rounded to the nearest $1,000, so the gap between the rounded numbers can come out a little under 10%.</p>
<p>The third line is the <b>spread</b>: the 75th percentile divided by the 25th. If the top quarter of the comps sold for much more per square foot than the bottom quarter, they are not describing one kind of house. The result is labeled county-verified when at least three of the comps are close (within a mile, where distances are known) and the spread is 1.6 or less. Otherwise it is labeled <a href="https://github.com/elijahiandrews/ares-app/blob/e266dae900e7153751936d2f2734dc5a53a87c61/packages/engine/src/valuation.ts#L270-L271">thin</a>.</p>

<h2>The edge cases, and the guard for each</h2>
<ul>
  <li><b>Nothing renovated sold within a mile.</b> The code widens to renovated sales in the whole ZIP. If the ZIP has no usable sale in the 12 months, it <a href="https://github.com/elijahiandrews/ares-app/blob/e266dae900e7153751936d2f2734dc5a53a87c61/packages/engine/src/valuation.ts#L224-L230">throws an error</a> instead of returning a number, and the lookup function tells the user there aren't enough renovated sales to price the house yet.</li>
  <li><b>No coordinates.</b> The ZIP stands in for "near", and a same-ZIP comp is scored as if it were 0.75 miles away.</li>
  <li><b>A thin neighborhood.</b> With fewer than 10 sales within 1.5 miles, the renovated tier is set from the house's ZIP instead, so one or two sales don't define the top of the market. In that case the tier candidates also come from that ZIP alone; a sale across the ZIP line is used when it is a proven flip.</li>
  <li><b>Comps that agree too well.</b> Three identical sales would make the low value equal the high one. The cushion keeps a gap.</li>
  <li><b>Comps that disagree.</b> Each priced house gets one of three verdicts: GO, VERIFY or PASS. <a href="https://github.com/elijahiandrews/ares-app/blob/e266dae900e7153751936d2f2734dc5a53a87c61/packages/engine/src/agents.ts#L338-L347"><code>analystVerdict</code></a> returns VERIFY when there are no renovated comps. When the max offer comes out at zero or less, it returns PASS: repairs eat the whole value. Otherwise, with one or two comps, or a spread past 1.6, it returns VERIFY, with a message that says to walk the house or get photos before making an offer.</li>
  <li><b>Looking ahead.</b> For testing on past sales, the <code>before</code> option hides every sale on or after a date from the comps, the flip check and the price index the function fits for itself.</li>
  <li><b>Missing details.</b> A county that publishes no bedrooms or lot sizes doesn't break the score. A detail counts when both houses have it and adds nothing when either lacks it.</li>
</ul>

<h2>What the tests prove, and what they don't</h2>
<p>Six tests in <a href="https://github.com/elijahiandrews/ares-app/blob/e266dae900e7153751936d2f2734dc5a53a87c61/packages/engine/test/engine.test.ts#L34-L96"><code>engine.test.ts</code></a> cover this function, all on made-up sales, and all passed when we ran the suite for this post. They check that the value comes from nearby renovated sales with the low value at least the cushion under the high one; that the function refuses to guess with no comparable sales in the ZIP; that proven flips are chosen over plain top-tier sales; that the closest sales weigh most and a bigger house gets a lower rate; that nothing past <code>before</code> is used; and that comps which disagree come back thin and lead to VERIFY.</p>
<p>Those tests pin six behaviors. They do not cover every term described above: the house-details term and the size band, for example, have no test of their own in that file. And they do not prove the values are right on real houses. That is a different kind of check: the repo has a backtest (<a href="https://github.com/elijahiandrews/ares-app/blob/e266dae900e7153751936d2f2734dc5a53a87c61/packages/rellm/bench/arv.ts#L32-L34"><code>bench/arv.ts</code></a>) that values past sales using nothing recorded after each one. We are not publishing its numbers here.</p>

<h2>What is standard here, and what is our own choice</h2>
<p>Most of this is the sales comparison approach that appraisers have long used, written down as code. Fannie Mae's <a href="https://selling-guide.fanniemae.com/sel/b4-1.3-08/comparable-sales">Selling Guide</a> asks appraisers for at least three closed comparable sales, prefers sales from the last 12 months, measures distance in a straight line and sets no fixed radius. The IAAO's <a href="https://www.iaao.org/wp-content/uploads/Standard_on_Automated_Valuation_Models.pdf">Standard on Automated Valuation Models</a> describes the comparable sales method as two steps, select the most similar sales with a measure of dissimilarity and then adjust them, and recommends testing on sales held out from tuning. Moving old prices with a repeat-sales index is the idea behind widely used home price indexes; the St. Louis Fed's <a href="https://www.stlouisfed.org/publications/regional-economist/july-2011/a-closer-look-at-house-price-indexes">explainer</a> covers why a median misleads when the mix of homes sold keeps changing.</p>
<p>Our own choices are these. Treating a same-house resale as the strongest sign of a renovation, with a dollar floor to keep shells out. Returning a deliberately low value, from the bottom quarter of the comps, as a separate number. Returning an error, not a number, when an area has no usable sale. And the numbers themselves. The main ones (8 comps, 1 mile, the 0.4 size power, the 1.6 spread) sit in one settings object, <a href="https://github.com/elijahiandrews/ares-app/blob/e266dae900e7153751936d2f2734dc5a53a87c61/packages/engine/src/valuation.ts#L100-L119"><code>VALUE_DEFAULTS</code></a>, so a market can override one without touching the method; the weights inside the score are written into the function.</p>

<h2>What it costs, and what it doesn't do</h2>
<ul>
  <li><b>"Renovated" is relative.</b> The tier is 70% of the area's own top, so the highest sales of any area count as renovated, even where nothing was rebuilt. In an area with no real rehabs the function still returns a value, built from the area's top sales. The proven-flip rule and the spread check narrow this; they don't remove it.</li>
  <li><b>It never sees inside a house.</b> "Renovated" is inferred from prices and resales. A top-tier sale can be a house that was simply always in good shape.</li>
  <li><b>It needs sizes.</b> A sale with no floor area on record can't be a comp, and a house with no size on file can't be valued. Counties that publish prices without sizes can't feed it.</li>
  <li><b>It trusts the county's arm's-length flag.</b> Where a county publishes no such flag, the loader for that county has to decide by rule before sales reach this function.</li>
  <li><b>The 12 months are counted from the newest usable sale it is given</b>, not from today's date. If a county's feed runs behind, so do the comps.</li>
  <li><b>The business-name check is a word list.</b> It can miss a company with an unusual name or catch a person whose name contains one of the words.</li>
  <li><b>Building permits are built in but switched off.</b> The code can treat a sale after a permitted rehab as renovated, and the setting is off until permit records match sales reliably.</li>
</ul>

<h2>Why this matters if you buy houses</h2>
<p>The low value is the one that carries weight. It is the number the offer math starts from: the engine passes it, not the high value, <a href="https://github.com/elijahiandrews/ares-app/blob/e266dae900e7153751936d2f2734dc5a53a87c61/packages/engine/src/index.ts#L21-L26">into the max offer</a>. You set your own percentage and repair prices, and you approve each max offer yourself; nothing is sent, signed or spent without your tap. A value built from the cautious end of real nearby sales leaves room for the things records can't show.</p>
<p>The function also returns the sales it used, with their dates and prices. A value you can't trace back to sales is an opinion; one that arrives with its comps can be checked, argued with and overruled by someone who has stood in the house.</p>

<h2>Related reading</h2>
<ul>
  <li><a href="/blog/how-to-calculate-arv-from-county-records">How to Calculate ARV From County Sales Records</a>: the same job done by hand.</li>
  <li><a href="/blog/how-to-calculate-max-allowable-offer">How to Calculate Your Maximum Allowable Offer (MAO) With the 70% Rule</a>: what happens to the low value next.</li>
</ul>
""",
    },
    {
        "slug": "the-approval-gate-behind-ai-real-estate-offers",
        "title": "The Approval Gate Behind AI Real Estate Offers",
        "description": "How Acq.Desk's open-source code makes a max offer wait for the user's approval, and why a changed repair estimate cancels an approval already given.",
        "tag": "Engineering",
        "date": "2026-12-24",
        "minutes": 11,
        "findings": [
            "In Acq.Desk, approving a max offer adds a dated line to the deal's activity log, and whether the deal is approved is worked out by reading that log.",
            "An approval counts only if no repairs change was logged after it, so changing a deal's repair level means the user approves the new max offer again.",
            "On a deal, repairs are priced as a full gut by default, and a request for a lighter level is held until the deal has a photo or the user confirms they walked the house or have photos.",
            "A YES given by voice or text is checked again when it arrives and is cancelled if the deal's max offer changed since the question was asked.",
        ],
        "sources": [
            ("MITRE, CWE-367: Time-of-check Time-of-use (TOCTOU) Race Condition", "https://cwe.mitre.org/data/definitions/367.html"),
            ("Martin Fowler, Event Sourcing", "https://martinfowler.com/eaaDev/EventSourcing.html"),
            ("GitHub Docs, About protected branches", "https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-protected-branches/about-protected-branches"),
            ("LangChain Docs, Human-in-the-loop", "https://docs.langchain.com/oss/python/langchain/human-in-the-loop"),
        ],
        "faq": [
            ("Does Acq.Desk send offers to sellers on its own?", "No. The user makes the offer by phone and logs what they offered. Approving a max offer sets a ceiling for that conversation. Nothing is sent, signed or spent without the user's tap."),
            ("What cancels an approved max offer?", "A change to the deal's repair level. The change is logged, and an approval made before it no longer counts, so the user approves the new number. Editing the buy box does not cancel it: an approved deal keeps its approved ceiling."),
            ("Can I log an offer above my approved max offer?", "Yes, with a second tap. The first tap shows a warning. The second saves the offer and adds an alert to the deal's log. The ceiling warns; it does not lock."),
            ("Is there a machine-learning model in this step?", "No. The max offer is a formula on the user's own settings, and the approval check is a short function that reads the deal's activity log. The code is open source under Apache 2.0."),
        ],
        "body": """
<p>Software can work out the most you should pay for a house in a second. The number is only as good as what went into it, and the shakiest input is repairs: nobody knows what a house needs until someone has stood in it or seen photos. So the number moves. If you said yes to a max offer when repairs were priced one way, and the repair estimate later changes, your yes now sits on a number you never looked at.</p>
<p>Acq.Desk's answer: an approval is not a switch on the deal. It is a dated line in the deal's activity log, and the question "is this approved?" is answered by reading that log: the newest approval counts only if no change to repairs came after it.</p>
<p>The agents value houses and work out max offers in the background. This step, the gate between that number and an offer, is rules and arithmetic with no machine-learning model in it. It lives in a few short TypeScript files that anyone can read, because Acq.Desk's code is open source under Apache 2.0. This post walks through them as they stood on December 24, 2026.</p>

<h2>The obvious way, and where it breaks</h2>
<p>The obvious design is one column on the deal: <code>approved</code>, true or false. Tap Approve and it turns true. Every screen checks it.</p>
<p>It breaks the first time a number changes. Three different things can change a deal's max offer: the user sets a new repair level, the user edits the buy box (the percentage and repair prices the math uses), or new county sales move the house's value. With a true-or-false column, each of those code paths has to remember to switch it back. Miss one and the deal says "approved" beside a number nobody approved.</p>
<p>Security engineers have a name for the general shape of this bug: time-of-check to time-of-use. <a href="https://cwe.mitre.org/data/definitions/367.html">MITRE's entry for it</a> begins "The product checks the state of a resource before using that resource", and goes on to say the state can change in between, so the check no longer holds. Here the check is the user's yes, and the resource is the max offer.</p>

<h2>The whole path in one picture</h2>
<svg viewBox="0 0 360 470" role="img" aria-label="The five steps from a valued house to a logged offer, and the loop back when repairs change" style="display:block;width:100%;max-width:520px;margin:18px auto 0;font-family:Inter,system-ui,sans-serif"><title>From a valued house to an offer, with the loop back when repairs change</title><rect x="0" y="0" width="360" height="470" rx="16" fill="#F8F8FF" /><rect x="16" y="14" width="284" height="52" rx="10" fill="#FFFFFF" stroke="#CACDD2" /><text x="158" y="36" text-anchor="middle" font-size="14" font-weight="700" fill="#1B1F1D">1. Work out the max offer</text><text x="158" y="54" text-anchor="middle" font-size="12" fill="#1B1F1D">low value, your %, repairs, fee</text><path d="M158 68 V84 M152 78 L158 85 L164 78" fill="none" stroke="#366948" stroke-width="2" /><rect x="16" y="86" width="284" height="52" rx="10" fill="#FFFFFF" stroke="#CACDD2" /><text x="158" y="108" text-anchor="middle" font-size="14" font-weight="700" fill="#1B1F1D">2. Price repairs as a full gut</text><text x="158" y="126" text-anchor="middle" font-size="12" fill="#1B1F1D">until someone has seen the house</text><path d="M158 140 V156 M152 150 L158 157 L164 150" fill="none" stroke="#366948" stroke-width="2" /><rect x="16" y="158" width="284" height="52" rx="10" fill="#FFFFFF" stroke="#CACDD2" /><text x="158" y="180" text-anchor="middle" font-size="14" font-weight="700" fill="#1B1F1D">3. Verdict: GO, VERIFY or PASS</text><text x="158" y="198" text-anchor="middle" font-size="12" fill="#1B1F1D">VERIFY waits until you have seen it</text><path d="M158 212 V228 M152 222 L158 229 L164 222" fill="none" stroke="#366948" stroke-width="2" /><rect x="16" y="230" width="284" height="52" rx="10" fill="#FFFFFF" stroke="#366948" stroke-width="2" /><text x="158" y="252" text-anchor="middle" font-size="14" font-weight="700" fill="#1B1F1D">4. You approve the max offer</text><text x="158" y="270" text-anchor="middle" font-size="12" fill="#1B1F1D">saved as a dated line in the log</text><path d="M158 284 V300 M152 294 L158 301 L164 294" fill="none" stroke="#366948" stroke-width="2" /><rect x="16" y="302" width="284" height="52" rx="10" fill="#FFFFFF" stroke="#CACDD2" /><text x="158" y="324" text-anchor="middle" font-size="14" font-weight="700" fill="#1B1F1D">5. You make the offer by phone</text><text x="158" y="342" text-anchor="middle" font-size="12" fill="#1B1F1D">and log it, under your ceiling</text><rect x="16" y="384" width="284" height="70" rx="10" fill="#FFFFFF" stroke="#CACDD2" stroke-dasharray="5 4" /><text x="158" y="406" text-anchor="middle" font-size="14" font-weight="700" fill="#1B1F1D">Repairs change at any point</text><text x="158" y="424" text-anchor="middle" font-size="12" fill="#1B1F1D">a "Repairs set to" line is logged;</text><text x="158" y="441" text-anchor="middle" font-size="12" fill="#1B1F1D">earlier approvals stop counting</text><path d="M300 419 H334 V256 H304 M311 250 L303 256 L311 262" fill="none" stroke="#366948" stroke-width="2" /><text x="348" y="338" text-anchor="middle" font-size="12" fill="#1B1F1D" transform="rotate(-90 348 338)">back to step 4</text></svg>

<h2>Step 1: the number being approved</h2>
<p>The max offer starts from the low end of what the house should be worth fixed up, which an <a href="/blog/the-math-behind-ai-real-estate-pricing">earlier post</a> covers. From there it is one formula, with the user's own settings:</p>
<pre style="overflow-x:auto;background:var(--raise);border-radius:12px;padding:14px 16px;margin-top:14px;font-size:13px;line-height:1.5"><code>  const buyerMaxPrice = roundDown(lowArv * box.buyerPercentOfArv);
  // only a wholesaler's assignment fee comes off; profiles.min_fee means nothing for investors any more
  const wholesale = box.mode === "wholesaler" || (box.mode == null &amp;&amp; box.strategy === "wholesale");
  const fee = wholesale ? Math.max(0, box.minFee || 0) : 0;
  const max = Math.max(0, roundDown(buyerMaxPrice - rehab - fee));
  const pct = Math.round(box.buyerPercentOfArv * 100);
  return {
    maxOffer: max,
    buyerMaxPrice,
    rehab,
    fee,
    math:
      `${pct}% of ${$(lowArv)} = ${$(buyerMaxPrice)}` +
      ` - rehab ${$(rehab)}` +
      (fee ? ` - your assignment fee ${$(fee)}` : "") +
      ` = ${$(max)}`,
  };</code></pre>
<p class="meta"><a href="https://github.com/elijahiandrews/ares-app/blob/e266dae900e7153751936d2f2734dc5a53a87c61/packages/engine/src/offer.ts#L47-L63">offer.ts, lines 47 to 63</a></p>
<p>An investor's max offer is the low fixed-up value times the user's percentage, minus repairs. A wholesaler's also takes off the assignment fee the user set. Homebuyers get a different branch a few lines up: the fair as-is value (fixed-up value minus repairs), never above their budget, and the screen turns it into an offer range from 90% of fair value up to fair value.</p>
<p>Repairs are the user's price per square foot for the chosen level, times the house's size, with 15% added for a house built before 1950. Here is one made-up house (1,200 sq ft, built 1960, low fixed-up value $180,000) at the starting settings of 70% and $25, $40 and $60 per square foot:</p>
<div class="scroll-x" role="region" aria-label="Table" tabindex="0">
<table>
  <tr><th>Repair level</th><th>Repairs</th><th>Investor max offer</th></tr>
  <tr><td>Full gut ($60)</td><td>$72,000</td><td>$126,000 − $72,000 = <b>$54,000</b></td></tr>
  <tr><td>Medium ($40)</td><td>$48,000</td><td>$126,000 − $48,000 = <b>$78,000</b></td></tr>
  <tr><td>Light ($25)</td><td>$30,000</td><td>$126,000 − $30,000 = <b>$96,000</b></td></tr>
</table>
</div>
<p>The same value, and a $42,000 swing in the max offer from one choice. That is why the repair level is the thing the gate watches.</p>
<p>One detail in the first line of the excerpt: <code>roundDown</code>. A computer works out 70% of $180,000 as 125,999.99999999999, and a plain round-down to the nearest $100 turns that into $125,900. The helper <a href="https://github.com/elijahiandrews/ares-app/blob/e266dae900e7153751936d2f2734dc5a53a87c61/packages/engine/src/offer.ts#L3-L4">rounds to the nearest cent first</a>, then down, so the answer is $126,000.</p>

<h2>Step 2: a full gut until someone has seen the house</h2>
<p>The engine's default repair level is the heaviest one, and it is what the agents use when they add a deal. The user can lower the level on the deal, but the request passes through this function first:</p>
<pre style="overflow-x:auto;background:var(--raise);border-radius:12px;padding:14px 16px;margin-top:14px;font-size:13px;line-height:1.5"><code>/** The level the deal may use: what the user picked once they've seen the house, a full gut until then. */
export function allowedLevel(chosen: RepairLevel, seen: boolean): { level: RepairLevel; held: boolean; why: string } {
  if (chosen === DEFAULT_REPAIR_LEVEL || seen) return { level: chosen, held: false, why: "" };
  return { level: DEFAULT_REPAIR_LEVEL, held: true, why: "Add photos or walk the house first. Until then repairs stay priced as a full gut." };
}</code></pre>
<p class="meta"><a href="https://github.com/elijahiandrews/ares-app/blob/e266dae900e7153751936d2f2734dc5a53a87c61/packages/engine/src/rehabCondition.ts#L28-L32">rehabCondition.ts, lines 28 to 32</a></p>
<p><code>DEFAULT_REPAIR_LEVEL</code> is the full gut. <code>seen</code> comes from a <a href="https://github.com/elijahiandrews/ares-app/blob/e266dae900e7153751936d2f2734dc5a53a87c61/packages/engine/src/rehabCondition.ts#L20-L26">function beside it</a> that is true when the deal has at least one photo or the user has tapped "I walked it or have photos". Asking for light or medium on an unseen house returns the full gut, with a sentence saying why. So on the deal screen, a lighter repair level waits until someone has seen the house.</p>

<h2>Step 3: a verdict before any approval</h2>
<p>Each valued house gets one of three verdicts from <a href="https://github.com/elijahiandrews/ares-app/blob/e266dae900e7153751936d2f2734dc5a53a87c61/packages/engine/src/agents.ts#L338-L347"><code>analystVerdict</code></a>. With no renovated county sales behind the value, it is VERIFY. With a max offer of zero or less, it is PASS: repairs eat the whole value at the user's numbers. With only one or two renovated sales, or sales that disagree too much (the top quarter sold for more than 1.6 times the bottom quarter per square foot), it is VERIFY again. Otherwise it is GO.</p>
<p>The <a href="https://github.com/elijahiandrews/ares-app/blob/e266dae900e7153751936d2f2734dc5a53a87c61/apps/mobile/src/screens/DealScreen.tsx#L543-L548">deal screen</a> reads the verdict first. On PASS it offers one button, to drop the deal. On VERIFY it shows one button, "I walked it or have photos", and no Approve button until that is tapped. On GO it goes straight to the approval.</p>

<h2>Step 4: the approval is a line in a log</h2>
<p>When the user taps Approve, the app adds one row to the deal's activity log: kind <code>offer</code>, text "Max offer approved: $54,000". Nothing on the deal itself is switched.</p>
<p>When the user changes the repair level, the app reprices the deal from its own saved value (no new county lookup), saves the new repairs and max offer, and adds another row. For the house above, moved to medium, it reads: "Repairs set to medium (2 photos on the deal): $48,000. Max offer now $78,000; approve it again before any offer."</p>
<p>Whether the deal is approved is then worked out fresh, every time, by this function:</p>
<pre style="overflow-x:auto;background:var(--raise);border-radius:12px;padding:14px 16px;margin-top:14px;font-size:13px;line-height:1.5"><code>/**
 * The approval that still counts: the latest "Max offer approved" / "Offer range approved" made after the last
 * repairs change. Null when there's none, so the MAO gate asks again.
 */
export function currentApproval&lt;E extends Ev&gt;(events: E[]): E | null {
  const sorted = [...events].sort((x, y) =&gt; y.created_at.localeCompare(x.created_at));
  for (const e of sorted) {
    const b = e.body ?? "";
    if (b.startsWith("Repairs set to")) return null;
    if (e.kind === "offer" &amp;&amp; (b.startsWith("Max offer approved") || b.startsWith("Offer range approved"))) return e;
  }
  return null;
}</code></pre>
<p class="meta"><a href="https://github.com/elijahiandrews/ares-app/blob/e266dae900e7153751936d2f2734dc5a53a87c61/packages/engine/src/rehabCondition.ts#L53-L65">rehabCondition.ts, lines 53 to 65</a></p>
<p>It sorts the deal's events newest first and walks down. If it meets a repairs change before it meets an approval, the answer is "no approval". If it meets an approval first, that approval counts.</p>
<p>The gain is that the code which changes repairs does not have to cancel anything. Writing the "Repairs set to" line <em>is</em> the cancellation. There is no flag to forget.</p>
<p>The ceiling works the same way. The screen takes the dollar figure <a href="https://github.com/elijahiandrews/ares-app/blob/e266dae900e7153751936d2f2734dc5a53a87c61/apps/mobile/src/screens/DealScreen.tsx#L549-L553">out of the approval line itself</a>, so the ceiling is the number the user saw when they tapped, not whatever the deal shows today.</p>

<h2>Step 5: three readers, one answer</h2>
<p>Three parts of the product ask the same question and get the same answer from the log.</p>
<p><b>The deal screen.</b> The field for logging an offer appears only once there is a current approval. Acq.Desk does not send the offer: the user makes it, by phone, and records what they said. If the amount typed is above the approved ceiling, the first tap <a href="https://github.com/elijahiandrews/ares-app/blob/e266dae900e7153751936d2f2734dc5a53a87c61/apps/mobile/src/screens/DealScreen.tsx#L604-L615">shows a warning instead of saving</a>; a second tap saves it and adds an alert to the deal's log.</p>
<p><b>The call script.</b> The script the user reads from on a call to an owner names a number <a href="https://github.com/elijahiandrews/ares-app/blob/e266dae900e7153751936d2f2734dc5a53a87c61/packages/engine/src/sellerOutreach.ts#L188">only when there is an approved max offer and the verdict isn't an unverified VERIFY</a>. Otherwise its answer to "what's your offer?" is a request to see the house. The seller emails the same file drafts carry no number at all; numbers go to sellers by phone only.</p>
<p><b>Background repricing.</b> When the user edits the buy box, every saved deal in the early stages is run through the formula again, and the agents' weekly re-check does the same for a deal whose value hasn't moved. An approved deal is skipped:</p>
<pre style="overflow-x:auto;background:var(--raise);border-radius:12px;padding:14px 16px;margin-top:14px;font-size:13px;line-height:1.5"><code>/** Deals whose saved max offer isn't what the formula gives today, leaving out the ones the user approved. */
export function repriceSaved(deals: SavedDeal[], events: Ev[], p: BuyBoxProfile): RepricedDeal[] {
  const byDeal = new Map&lt;string, Ev[]&gt;();
  for (const e of events) if (e.deal_id) byDeal.set(e.deal_id, [...(byDeal.get(e.deal_id) ?? []), e]);
  const out: RepricedDeal[] = [];
  for (const d of deals) {
    const o = savedOffer(d, p);
    if (!o || o.maxOffer === d.max_offer || currentApproval(byDeal.get(d.id) ?? [])) continue;
    out.push({ id: d.id, max_offer: o.maxOffer, buyer_price: o.maxOffer + o.fee });
  }
  return out;
}</code></pre>
<p class="meta"><a href="https://github.com/elijahiandrews/ares-app/blob/e266dae900e7153751936d2f2734dc5a53a87c61/packages/engine/src/repriceSaved.ts#L40-L51">repriceSaved.ts, lines 40 to 51</a></p>
<p>The <code>continue</code> on the third condition is the point. A max offer the user approved is the ceiling they agreed to, so a later change to the buy box does not quietly rewrite it.</p>

<h2>Approving by voice or text</h2>
<p>A user can also give the order in words, by voice, by text or in the app's Talk panel: "approve" and the street. That path has a gap in time built into it: the app reads back the number and waits up to 10 minutes for a YES. A <a href="https://github.com/elijahiandrews/ares-app/blob/e266dae900e7153751936d2f2734dc5a53a87c61/packages/engine/src/commands.ts#L95-L103">rule function</a> decides whether to ask at all: the deal must be in an early stage, valued, not already approved, and GO by the verdict it works out. Then, when the YES arrives, the server does not trust what it read back:</p>
<pre style="overflow-x:auto;background:var(--raise);border-radius:12px;padding:14px 16px;margin-top:14px;font-size:13px;line-height:1.5"><code>  const a = p.action;
  const d = await oneDeal(userId, a.deal_id);
  const check = d ? approvalCheck({ stage: d.stage, maxOffer: d.max_offer, comps: comps(d), alreadyApproved: await approvedAlready(userId, d.id) }) : { ok: false as const, why: "That deal is gone" };
  if (!d || !check.ok || d.max_offer !== a.amount) {
    await update("agent_commands", `id=${eq(p.id)}`, { status: "cancelled" });
    return `Not approved: ${!d ? "that deal is gone" : !check.ok ? check.why : "its max offer changed since you asked"}. Ask again to see the new number.`;
  }</code></pre>
<p class="meta"><a href="https://github.com/elijahiandrews/ares-app/blob/e266dae900e7153751936d2f2734dc5a53a87c61/supabase/functions/_shared/commands.ts#L141-L147">commands.ts, lines 141 to 147</a></p>
<p>It loads the deal again, runs the same rule again, and compares today's max offer with the amount it asked about. If anything moved in those minutes, the approval is cancelled with the reason, and the user asks again to hear the new number. On success it writes a log line that starts with the same words as the one the Approve button writes, so everything above treats both the same way.</p>

<h2>The edge cases, and the guard for each</h2>
<ul>
  <li><b>Repairs cost more than the house supports.</b> The formula floors the max offer at $0, never a negative number. When there are renovated sales behind the value, the verdict is then PASS.</li>
  <li><b>A deal with no size or no value yet.</b> The reprice function <a href="https://github.com/elijahiandrews/ares-app/blob/e266dae900e7153751936d2f2734dc5a53a87c61/packages/engine/src/rehabCondition.ts#L35-L46">returns nothing</a>, and the screen tells the user the house needs a size and a value before repairs can change.</li>
  <li><b>Events that arrive out of order.</b> The function sorts by time before it reads, so the order the database returns rows in doesn't matter.</li>
  <li><b>Thin sales with an old approval.</b> The call script holds the number on a VERIFY the user hasn't cleared, even when an approval exists.</li>
  <li><b>A homebuyer whose budget is under 90% of fair value.</b> The range collapses to one number at the budget, instead of a range that starts above it.</li>
</ul>

<h2>What the tests prove, and what they don't</h2>
<p>We ran the engine's test suite at this commit: 608 tests passed. The ones that cover this gate, by name: "drops an approval made before a change, so the MAO gate asks again" and "keeps an approval made after the last change"; "holds light and medium until the house has been seen"; "can't reprice without a size or a value"; "never touches a max offer the user approved, until repairs change"; "gives no number until the max offer is approved" and "holds the number on a VERIFY even with an approval"; "approves only the formula number on a GO deal in an early stage"; and, for the rounding, "70% of $180,000 is $126,000".</p>
<p>What they don't prove: they test the rule functions on made-up deals. They don't drive the screen, so the wiring of buttons to those functions is not covered by them, and neither is the server step that handles a YES. And no test can say a repair estimate is right. The gate checks that the user approved the number in front of them; it has no opinion on whether $60 a square foot is enough.</p>

<h2>What is standard here, and what is our own choice</h2>
<p>Keeping a history of events and working out the present from it is a well-known pattern. Martin Fowler's <a href="https://martinfowler.com/eaaDev/EventSourcing.html">description of event sourcing</a> opens with "Capture all changes to an application state as a sequence of events". We use a small piece of that idea. The deal's current numbers are still stored on the deal; only the question "is this approved?" is answered from the log.</p>
<p>Cancelling an approval when the approved thing changes is also standard. Code review tools do it: GitHub's <a href="https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-protected-branches/about-protected-branches">protected branches</a> can dismiss a review when new commits arrive, after which "the pull request cannot be merged until someone approves the work again". And pausing an AI agent for a person's decision before it acts is a documented feature of agent frameworks; LangChain's <a href="https://docs.langchain.com/oss/python/langchain/human-in-the-loop">human-in-the-loop guide</a> describes pausing before a tool runs so a person can approve, edit or reject the call.</p>
<p>Our own choices are narrower. What voids an approval is a change to repairs, and nothing else. A buy-box edit leaves an approved deal alone instead of voiding it. On a deal, repairs default to the worst case and come down once the house has been seen. And the approval sets a ceiling for the user's own conversation; it does not release an action by the software, because on this path the user makes the offer themselves, by phone.</p>

<h2>What it costs, and what it doesn't do</h2>
<ul>
  <li><b>The log's wording is part of the code.</b> The function recognizes events by how their text starts. The same phrases appear in the query that fetches these events and in a database migration. Changing the wording means changing all of them together.</li>
  <li><b>A value change does not void an approval.</b> When new county sales move a house's value by 3% or more, the weekly re-check updates the deal's numbers. The approved ceiling stays the figure in the approval line, and the code does not ask for a new approval in that case.</li>
  <li><b>The spoken path checks less.</b> Its "already approved" test looks for any approval line on the deal, not the current one. So after a repairs change it answers that the deal is already approved, and the new number has to be approved on the deal screen.</li>
  <li><b>The ceiling warns; it doesn't lock.</b> A second tap logs an offer above it, with an alert. The user is the one talking to the seller, and the software records what happened.</li>
  <li><b>"Seen" is the user's word.</b> A photo on the deal or a tap counts. Nothing inspects the photo.</li>
  <li><b>Repairs are three price levels times size.</b> They are the user's own prices per square foot, not a contractor's bid.</li>
</ul>

<h2>Why this matters if you buy houses</h2>
<p>The expensive mistake in this business is rarely the arithmetic. It is saying a number out loud that was built on a guess about a house nobody had seen, or on an estimate that changed last week. The gate is there so the figure you carry into a call is one you looked at, at the repair level you believe, after someone saw the house.</p>
<p>You set the percentage and the repair prices. You approve every max offer. Nothing is sent, signed or spent without your tap, and the number reaches a seller only when you say it.</p>

<h2>Related reading</h2>
<ul>
  <li><a href="/blog/the-math-behind-ai-real-estate-pricing">The Math Behind AI Real Estate Pricing: Eight Nearby Sales</a>: where the low value in step 1 comes from.</li>
  <li><a href="/blog/how-to-calculate-max-allowable-offer">How to Calculate Your Maximum Allowable Offer (MAO) With the 70% Rule</a>: the same formula worked by hand.</li>
  <li><a href="/blog/how-to-calculate-arv-from-county-records">How to Calculate ARV From County Sales Records</a>: finding the fixed-up value yourself.</li>
</ul>
""",
    },
]
