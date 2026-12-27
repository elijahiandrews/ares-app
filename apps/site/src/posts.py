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
        "description": "How Acq.Desk's open-source code makes a max offer wait for the user's approval, and why changing repairs on the deal screen cancels an earlier approval.",
        "tag": "Engineering",
        "date": "2026-12-24",
        "updated": "2026-12-26",
        "minutes": 11,
        "findings": [
            "In Acq.Desk, approving a max offer adds a dated line to the deal's activity log, and whether the deal is approved is worked out by reading that log.",
            "An approval counts only if no repairs change was logged after it; changing the repair level on the deal screen logs one, so the user approves the new max offer again.",
            "Deals the agents add are priced as a full gut, and on the deal screen a request for a lighter repair level is held until the deal has a photo or the user confirms they walked the house or have photos.",
            "A YES given on a phone call is checked again when it arrives and is cancelled if the deal's max offer is no longer the amount that was asked about.",
        ],
        "sources": [
            ("MITRE, CWE-367: Time-of-check Time-of-use (TOCTOU) Race Condition", "https://cwe.mitre.org/data/definitions/367.html"),
            ("Martin Fowler, Event Sourcing", "https://martinfowler.com/eaaDev/EventSourcing.html"),
            ("GitHub Docs, About protected branches", "https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-protected-branches/about-protected-branches"),
            ("LangChain Docs, Human-in-the-loop", "https://docs.langchain.com/oss/python/langchain/human-in-the-loop"),
        ],
        "faq": [
            ("Does Acq.Desk send offers to sellers on its own?", "No. The user makes the offer by phone and logs what they offered. Approving a max offer sets a ceiling for that conversation. Nothing is sent, signed or spent without the user's tap."),
            ("What cancels an approved max offer?", "Changing the repair level on the deal screen. The change is logged, and an approval made before it no longer counts, so the user approves the new number. Editing the buy box does not cancel it: an approved deal keeps its approved ceiling."),
            ("Can I log an offer above my approved max offer?", "Yes. In the offer step, a warning appears when the amount is above it and the first tap doesn't save; a second tap saves the offer and adds an alert to the deal's log. The ceiling warns; it does not lock."),
            ("Is there a machine-learning model in this step?", "No. The max offer is a formula on the user's own settings, and the approval check is a short function that reads the deal's activity log. The code is open source under Apache 2.0."),
        ],
        "body": """
<p class="meta">Corrected December 26, 2026: approving in words is done on a phone call, not in a panel in the app, and the over-the-ceiling warning appears before the first tap.</p>
<p>Software can work out the most you should pay for a house in a second. The number is only as good as what went into it, and the shakiest input is repairs: nobody knows what a house needs until someone has stood in it or seen photos. If you said yes to a max offer when repairs were priced one way, and the repair estimate later changes, your yes now sits on a number you never looked at.</p>
<p>Acq.Desk's answer: an approval is a dated line in the deal's activity log, not a switch on the deal, and the newest approval counts only if no change to repairs was logged after it.</p>
<p>The agents value houses and work out max offers in the background. This step, the gate between that number and an offer, is rules and arithmetic with no machine-learning model in it. It lives in a few short TypeScript files that anyone can read, because Acq.Desk's code is open source under Apache 2.0. This post walks through them as they stood on December 24, 2026.</p>

<h2>The obvious way, and where it breaks</h2>
<p>The obvious design is one column on the deal: <code>approved</code>, true or false.</p>
<p>It breaks the first time a number changes. Several things can change a deal's max offer: the user sets a new repair level, edits the buy box (the percentage and repair prices the math uses), runs a fresh analysis of the address, or new county sales move the house's value. With a true-or-false column, each of those code paths has to remember to switch it back. Miss one and the deal says "approved" beside a number nobody approved.</p>
<p>Security engineers have a name for the general shape of this bug: time-of-check to time-of-use. <a href="https://cwe.mitre.org/data/definitions/367.html">MITRE's entry for it</a> begins "The product checks the state of a resource before using that resource", and goes on to say the state can change in between, so the check no longer holds.</p>

<h2>The whole path in one picture</h2>
<svg viewBox="0 0 360 470" role="img" aria-label="The five steps from a valued house to a logged offer, and the loop back when repairs are changed on the deal screen" style="display:block;width:100%;max-width:520px;margin:18px auto 0;font-family:Inter,system-ui,sans-serif"><title>From a valued house to an offer, with the loop back when repairs are changed on the deal screen</title><rect x="0" y="0" width="360" height="470" rx="16" fill="#F8F8FF" /><rect x="16" y="14" width="284" height="52" rx="10" fill="#FFFFFF" stroke="#CACDD2" /><text x="158" y="36" text-anchor="middle" font-size="14" font-weight="700" fill="#1B1F1D">1. Work out the max offer</text><text x="158" y="54" text-anchor="middle" font-size="12" fill="#1B1F1D">low value, your %, repairs, fee</text><path d="M158 68 V84 M152 78 L158 85 L164 78" fill="none" stroke="#366948" stroke-width="2" /><rect x="16" y="86" width="284" height="52" rx="10" fill="#FFFFFF" stroke="#CACDD2" /><text x="158" y="108" text-anchor="middle" font-size="14" font-weight="700" fill="#1B1F1D">2. Repairs default to a full gut</text><text x="158" y="126" text-anchor="middle" font-size="12" fill="#1B1F1D">lighter on the deal once it is seen</text><path d="M158 140 V156 M152 150 L158 157 L164 150" fill="none" stroke="#366948" stroke-width="2" /><rect x="16" y="158" width="284" height="52" rx="10" fill="#FFFFFF" stroke="#CACDD2" /><text x="158" y="180" text-anchor="middle" font-size="14" font-weight="700" fill="#1B1F1D">3. Verdict: GO, VERIFY or PASS</text><text x="158" y="198" text-anchor="middle" font-size="12" fill="#1B1F1D">VERIFY waits until you have seen it</text><path d="M158 212 V228 M152 222 L158 229 L164 222" fill="none" stroke="#366948" stroke-width="2" /><rect x="16" y="230" width="284" height="52" rx="10" fill="#FFFFFF" stroke="#366948" stroke-width="2" /><text x="158" y="252" text-anchor="middle" font-size="14" font-weight="700" fill="#1B1F1D">4. You approve the max offer</text><text x="158" y="270" text-anchor="middle" font-size="12" fill="#1B1F1D">saved as a dated line in the log</text><path d="M158 284 V300 M152 294 L158 301 L164 294" fill="none" stroke="#366948" stroke-width="2" /><rect x="16" y="302" width="284" height="52" rx="10" fill="#FFFFFF" stroke="#CACDD2" /><text x="158" y="324" text-anchor="middle" font-size="14" font-weight="700" fill="#1B1F1D">5. You make the offer by phone</text><text x="158" y="342" text-anchor="middle" font-size="12" fill="#1B1F1D">and log it, under your ceiling</text><rect x="16" y="384" width="284" height="70" rx="10" fill="#FFFFFF" stroke="#CACDD2" stroke-dasharray="5 4" /><text x="158" y="406" text-anchor="middle" font-size="14" font-weight="700" fill="#1B1F1D">Repairs changed on the deal screen</text><text x="158" y="424" text-anchor="middle" font-size="12" fill="#1B1F1D">a "Repairs set to" line is logged;</text><text x="158" y="441" text-anchor="middle" font-size="12" fill="#1B1F1D">earlier approvals stop counting</text><path d="M300 419 H334 V256 H304 M311 250 L303 256 L311 262" fill="none" stroke="#366948" stroke-width="2" /><text x="348" y="338" text-anchor="middle" font-size="12" fill="#1B1F1D" transform="rotate(-90 348 338)">back to step 4</text></svg>

<h2>Step 1: the number being approved</h2>
<p>The max offer (investors call it MAO, for maximum allowable offer) starts from the low end of what the house should be worth fixed up, which an <a href="/blog/the-math-behind-ai-real-estate-pricing">earlier post</a> covers. From there it is one formula, with the user's own settings:</p>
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
<p>One detail in the first line of the excerpt: <code>roundDown</code>. A computer works out 70% of $180,000 as 125,999.99999999999, and a plain round-down to the nearest $100 turns that into $125,900. The helper <a href="https://github.com/elijahiandrews/ares-app/blob/e266dae900e7153751936d2f2734dc5a53a87c61/packages/engine/src/offer.ts#L3-L4">rounds to the nearest cent first</a>, then down, so the answer is $126,000.</p>

<h2>Step 2: on the deal screen, a full gut until someone has seen the house</h2>
<p>The engine's default repair level is the heaviest one, and it is what the agents use when they add a deal. On the deal screen the user can lower the level, but the request passes through this function first:</p>
<pre style="overflow-x:auto;background:var(--raise);border-radius:12px;padding:14px 16px;margin-top:14px;font-size:13px;line-height:1.5"><code>/** The level the deal may use: what the user picked once they've seen the house, a full gut until then. */
export function allowedLevel(chosen: RepairLevel, seen: boolean): { level: RepairLevel; held: boolean; why: string } {
  if (chosen === DEFAULT_REPAIR_LEVEL || seen) return { level: chosen, held: false, why: "" };
  return { level: DEFAULT_REPAIR_LEVEL, held: true, why: "Add photos or walk the house first. Until then repairs stay priced as a full gut." };
}</code></pre>
<p class="meta"><a href="https://github.com/elijahiandrews/ares-app/blob/e266dae900e7153751936d2f2734dc5a53a87c61/packages/engine/src/rehabCondition.ts#L28-L32">rehabCondition.ts, lines 28 to 32</a></p>
<p><code>DEFAULT_REPAIR_LEVEL</code> is the full gut. <code>seen</code> comes from a <a href="https://github.com/elijahiandrews/ares-app/blob/e266dae900e7153751936d2f2734dc5a53a87c61/packages/engine/src/rehabCondition.ts#L20-L26">function beside it</a> that is true when the deal has at least one photo or the user has tapped "I walked it or have photos". Asking for light or medium on an unseen house returns the full gut, with a sentence saying why. So on the deal screen, a lighter repair level waits until someone has seen the house.</p>

<h2>Step 3: a verdict before any approval</h2>
<p>Each valued house gets one of three verdicts from <a href="https://github.com/elijahiandrews/ares-app/blob/e266dae900e7153751936d2f2734dc5a53a87c61/packages/engine/src/agents.ts#L338-L347"><code>analystVerdict</code></a>. With no renovated county sales behind the value, it is VERIFY. With a max offer of zero or less, it is PASS: repairs eat the whole value at the user's numbers. With only one or two renovated sales, or sales that disagree too much (the top quarter sold for more than 1.6 times the bottom quarter per square foot), it is VERIFY again. Otherwise it is GO.</p>
<p>The <a href="https://github.com/elijahiandrews/ares-app/blob/e266dae900e7153751936d2f2734dc5a53a87c61/apps/mobile/src/screens/DealScreen.tsx#L543-L591">deal screen</a> reads the verdict first. On PASS it offers one button, to drop the deal. On VERIFY it shows one button, "I walked it or have photos", and no Approve button until that is tapped. On GO it goes straight to the approval.</p>

<h2>Step 4: the approval is a line in a log</h2>
<p>When the user taps Approve, the app adds one row to the deal's activity log: kind <code>offer</code>, text "Max offer approved: $54,000". Nothing on the deal itself is switched.</p>
<p>When the user changes the repair level on the deal screen, the app reprices the deal from its own saved value (no new county lookup), saves the new repairs and max offer, and adds another row. For the house above, moved to medium, it reads: "Repairs set to medium (2 photos on the deal): $48,000. Max offer now $78,000; approve it again before any offer."</p>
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
<p>The gain is that the code behind the repair buttons does not have to find and reset anything. Writing the "Repairs set to" line <em>is</em> the cancellation, and the rule lives in one function. The cost is the mirror image: the rule sees a repairs change only when that line is written. More on that below.</p>
<p>The ceiling works the same way. The screen takes the dollar figure <a href="https://github.com/elijahiandrews/ares-app/blob/e266dae900e7153751936d2f2734dc5a53a87c61/apps/mobile/src/screens/DealScreen.tsx#L549-L553">out of the approval line itself</a>, so the ceiling is the number the user saw when they tapped, not whatever the deal shows today.</p>

<h2>Step 5: three readers of the same function</h2>
<p>Three parts of the product call that function.</p>
<p><b>The deal screen.</b> The "I made this offer" step, which moves the deal to Offer sent, appears only once there is a current approval. Acq.Desk does not send the offer: the user makes it, by phone, and records what they said. If the amount typed in that step is above the approved ceiling, <a href="https://github.com/elijahiandrews/ares-app/blob/e266dae900e7153751936d2f2734dc5a53a87c61/apps/mobile/src/screens/DealScreen.tsx#L598-L615">a warning appears</a> and the first tap doesn't save it; a second tap saves it and adds an alert to the deal's log.</p>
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
<p>The last check in that <code>if</code> is the point: when a deal has a current approval, the loop moves on without touching it. A max offer the user approved is the ceiling they agreed to, so this repricing pass leaves it alone.</p>

<h2>Approving by voice</h2>
<p>A user can also give the order in words, by calling their own Acq.Desk number from their own phone: "approve" and the street. That path has a gap in time built into it: the app reads back the number and waits up to 10 minutes for a YES. A <a href="https://github.com/elijahiandrews/ares-app/blob/e266dae900e7153751936d2f2734dc5a53a87c61/packages/engine/src/commands.ts#L95-L103">rule function</a> decides whether to ask at all: the deal must be in an early stage, valued, not already approved, and GO by a verdict it works out from the number of renovated sales and the max offer. Then, when the YES arrives, the server does not trust what it read back:</p>
<pre style="overflow-x:auto;background:var(--raise);border-radius:12px;padding:14px 16px;margin-top:14px;font-size:13px;line-height:1.5"><code>  const a = p.action;
  const d = await oneDeal(userId, a.deal_id);
  const check = d ? approvalCheck({ stage: d.stage, maxOffer: d.max_offer, comps: comps(d), alreadyApproved: await approvedAlready(userId, d.id) }) : { ok: false as const, why: "That deal is gone" };
  if (!d || !check.ok || d.max_offer !== a.amount) {
    await update("agent_commands", `id=${eq(p.id)}`, { status: "cancelled" });
    return `Not approved: ${!d ? "that deal is gone" : !check.ok ? check.why : "its max offer changed since you asked"}. Ask again to see the new number.`;
  }</code></pre>
<p class="meta"><a href="https://github.com/elijahiandrews/ares-app/blob/e266dae900e7153751936d2f2734dc5a53a87c61/supabase/functions/_shared/commands.ts#L141-L147">commands.ts, lines 141 to 147</a></p>
<p>It loads the deal again, runs the same rule again, and compares today's max offer with the amount it asked about. If the deal no longer passes the rule, or its max offer is no longer the amount asked about, the approval is cancelled with the reason, and the user asks again to hear the new number. On success it writes a log line that starts with the same words as the one the Approve button writes, so everything above treats both the same way.</p>

<h2>The edge cases, and the guard for each</h2>
<ul>
  <li><b>Repairs cost more than the house supports.</b> The formula floors the max offer at $0, never a negative number. When there are renovated sales behind the value, the verdict is then PASS.</li>
  <li><b>A lighter level on an unseen house.</b> Held at a full gut on the deal screen, as in step 2.</li>
  <li><b>A YES after the number moved.</b> Cancelled, as in the section above.</li>
  <li><b>A homebuyer whose budget is under 90% of fair value.</b> The range collapses to one number at the budget, instead of a range that starts above it.</li>
</ul>

<h2>What the tests prove, and what they don't</h2>
<p>The engine's test suite at this commit holds 608 tests, and all of them pass. The ones that cover this gate, by name: "drops an approval made before a change, so the MAO gate asks again" and "keeps an approval made after the last change"; "holds light and medium until the house has been seen"; "never touches a max offer the user approved, until repairs change"; "gives no number until the max offer is approved" and "holds the number on a VERIFY even with an approval"; "approves only the formula number on a GO deal in an early stage"; and, for the rounding, "70% of $180,000 is $126,000".</p>
<p>What they don't prove: they test the rule functions on made-up deals. They don't drive the screen, so the wiring of buttons to those functions is not covered by them, and neither is the server step that handles a YES.</p>

<h2>What is standard here, and what is our own choice</h2>
<p>Keeping a history of events and working out the present from it is a well-known pattern. Martin Fowler's <a href="https://martinfowler.com/eaaDev/EventSourcing.html">description of event sourcing</a> opens with "Capture all changes to an application state as a sequence of events". We use a small piece of that idea. The deal's current numbers are still stored on the deal; only the question "is this approved?" is answered from the log.</p>
<p>Cancelling an approval when the approved thing changes is also standard. Code review tools do it: GitHub's <a href="https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-protected-branches/about-protected-branches">protected branches</a> can dismiss a review when new commits arrive, after which "the pull request cannot be merged until someone approves the work again". And pausing an AI agent for a person's decision before it acts is a documented feature of agent frameworks; LangChain's <a href="https://docs.langchain.com/oss/python/langchain/human-in-the-loop">human-in-the-loop guide</a> describes pausing before a tool runs so a person can approve, edit or reject the call.</p>
<p>Our own choices are narrower. What voids an approval is a repairs change made on the deal screen. A buy-box edit leaves an approved deal alone instead of voiding it. Deals the agents add start at the worst case for repairs, and the deal screen lowers the level once the house has been seen. And the approval sets a ceiling for the user's own conversation; it does not release an action by the software, because on this path the user makes the offer themselves, by phone.</p>

<h2>What it costs, and what it doesn't do</h2>
<ul>
  <li><b>The log's wording is part of the code.</b> The function recognizes events by how their text starts. The same phrases appear in the query that fetches these events and in a database migration. Changing the wording means changing all of them together.</li>
  <li><b>Only the deal screen's repair buttons write the line.</b> Other paths change a deal's repairs and max offer too: the weekly re-check, when new county sales move the value by 3% or more, and a fresh analysis of an address that is already a deal, from a search or a bulk list. They log different lines, and the approval check does not read those as a repairs change. The approved ceiling stays the figure in the approval line, and the code does not ask for a new approval.</li>
  <li><b>The spoken path runs its own, simpler checks.</b> One example: its "already approved" test looks for any "Max offer approved" line on the deal, not the current one. So after a repairs change it answers that the deal is already approved, and the new number has to be approved on the deal screen. Its spoken summary of a deal likewise says "approved" whenever any such line exists.</li>
  <li><b>The ceiling warns; it doesn't lock.</b> In the offer step a second tap logs an offer above it, with an alert. The user is the one talking to the seller, and the software records what happened.</li>
  <li><b>"Seen" is the user's word.</b> A photo on the deal or a tap counts. Nothing inspects the photo.</li>
</ul>

<h2>Why this matters if you buy houses</h2>
<p>The expensive mistake in this business is rarely the arithmetic. It is saying a number out loud that was built on a guess about a house nobody had seen, or on an estimate that changed last week. The gate is there so the figure you carry into a call is one you looked at, at the repair level you chose.</p>
<p>You set the percentage and the repair prices. You approve every max offer. Nothing is sent, signed or spent without your tap, and the number reaches a seller only when you say it.</p>

<h2>Related reading</h2>
<ul>
  <li><a href="/blog/the-math-behind-ai-real-estate-pricing">The Math Behind AI Real Estate Pricing: Eight Nearby Sales</a>: where the low value in step 1 comes from.</li>
  <li><a href="/blog/how-to-calculate-max-allowable-offer">How to Calculate Your Maximum Allowable Offer (MAO) With the 70% Rule</a>: the same formula worked by hand.</li>
</ul>
""",
    },
    {
        "slug": "rules-before-the-model-guardrails-for-real-estate-ai",
        "title": "Rules Before the Model: Guardrails for Real Estate AI",
        "description": "Acq.Desk's open-source code checks a request against seven rules before any model runs, and drops a model answer holding a \"$\" amount no tool returned.",
        "tag": "Engineering",
        "date": "2026-12-25",
        "minutes": 13,
        "findings": [
            "In Acq.Desk's code, an open question to the brain is checked against seven plain-code rules before any AI model is called, and a request that breaks one gets the reason back with no model call.",
            "A model's answer is replaced by the rules answer if any amount it writes with a dollar sign is more than $1,000 from every number returned by the tools the model called for that answer.",
            "The same seven rules run again on the model's own words, and a saved standing order that breaks a rule is left out of the account's active orders.",
            "The model path is built and switched off by default; with it off, answers come from the rules and the pricing engine.",
        ],
        "sources": [
            ("Rebedea et al., NeMo Guardrails: A Toolkit for Controllable and Safe LLM Applications with Programmable Rails (arXiv 2310.10501)", "https://arxiv.org/abs/2310.10501"),
            ("OWASP Gen AI Security Project, LLM06:2025 Excessive Agency", "https://genai.owasp.org/llmrisk/llm062025-excessive-agency/"),
            ("U.S. Department of Housing and Urban Development, News Release 24-098 (May 2, 2024)", "https://archives.hud.gov/news/2024/pr24-098.cfm"),
        ],
        "faq": [
            ("Is Hestia an AI model?", "No. Hestia, the brain behind Acq.Desk, is code: tools over the pricing engine, rules that run before anything else, and one memory per account. A path that lets an AI model answer open questions is built and switched off by default."),
            ("What happens when a request breaks a rule?", "An open question that breaks a rule is refused before any model is called, and the user gets the reason in a sentence, such as: numbers go to sellers by phone, after you approve the max offer."),
            ("What stops a model from stating a price no tool computed?", "After a model answers, the code compares each amount written with a dollar sign in its sentence with the numbers its tools returned. An amount more than $1,000 from all of them fails, and the user gets the rules answer in its place."),
            ("Do the rules ever refuse an ordinary request?", "Yes. The rules match words, not meaning, so a sentence that uses a flagged word in an innocent way can be refused. Rephrasing it gets it through."),
        ],
        "body": """
<p>An AI model will write a confident sentence whether or not the number in it is real. It will also try to help with whatever it is asked, including things software for buying houses should never do: put a price in a text to a seller, sort neighborhoods by who lives there, write a contract. When the sentence is about what to pay for a house, a made-up figure or a broken rule is expensive.</p>
<p>Acq.Desk's answer is to keep the rules outside the model: a short list of rules in plain code runs on a request before any model sees it and again on whatever a model writes back, and a model's answer is dropped if it holds an amount, written with a dollar sign, that the tools did not produce.</p>
<p>This is the code of Hestia, the brain behind Acq.Desk. Hestia is three things: tools over the pricing engine, rules that run before anything else, and one memory per account. The code also has a path that lets an AI model answer open questions. That path is built and switched off by default: it <a href="https://github.com/elijahiandrews/ares-app/blob/e12f7f58651e154f9f4666397c9025663a424bc6/supabase/functions/_shared/hestia.ts#L35-L36">runs only when</a> a switch is on, a model, its price and a budget above $0 are set, and an API key (the credential for the model service) is present. With it off, every answer comes from the rules and the pricing engine. This post is about what stands around that path: the same checks apply whether it is on or off. The code is open source under Apache 2.0, and what follows describes it as it stood on December 25, 2026.</p>

<h2>The obvious way, and where it breaks</h2>
<p>The obvious way to give a model rules is to write them in its instructions, the system prompt. Acq.Desk does that too: <a href="https://github.com/elijahiandrews/ares-app/blob/e12f7f58651e154f9f4666397c9025663a424bc6/packages/rellm/src/brain.ts#L80-L92">the prompt in the code</a> tells the model that every number must come from a tool, that prices go to sellers by phone, that the agents never contact buyers on their own. As a control, that has three problems.</p>
<ul>
  <li><b>It can't be tested like code.</b> A rule in a prompt holds most of the time. Finding out how often means calling the model again and again.</li>
  <li><b>It can be talked around.</b> A model reads the user's wording and saved instructions as text, and any of it can pull against the prompt.</li>
  <li><b>Numbers drift.</b> A model can produce a max offer that looks right and that no formula computed.</li>
</ul>
<p>Putting the checks outside the model is standard practice, and we claim nothing new for it. The <a href="https://arxiv.org/abs/2310.10501">NeMo Guardrails paper</a> describes rails added at runtime that are "user-defined, independent of the underlying LLM, and interpretable". The <a href="https://genai.owasp.org/llmrisk/llm062025-excessive-agency/">OWASP entry on excessive agency</a> says to enforce what is allowed in the surrounding system "rather than relying on an LLM to decide if an action is allowed". What is this project's own choice is how plain the checks are: seven rules written as word patterns and one comparison of numbers, with no second model acting as judge.</p>

<h2>The whole path in one picture</h2>
<svg viewBox="0 0 360 420" role="img" aria-label="The path of an open question to the brain: a rule check first, then either a rules answer or a model answer that is checked again before it is shown" style="display:block;width:100%;max-width:520px;margin:18px auto 0;font-family:Inter,system-ui,sans-serif"><title>A question passes the rule check, then a model answer is checked for its numbers and against the same rules</title><rect x="0" y="0" width="360" height="420" rx="16" fill="#F8F8FF" /><rect x="12" y="14" width="216" height="44" rx="10" fill="#FFFFFF" stroke="#CACDD2" /><text x="120" y="35" text-anchor="middle" font-size="13" font-weight="700" fill="#1B1F1D">A question for the brain</text><text x="120" y="52" text-anchor="middle" font-size="11.5" fill="#1B1F1D">typed or spoken, in your words</text><path d="M120 58 V74 M114 68 L120 75 L126 68" fill="none" stroke="#366948" stroke-width="2" /><rect x="12" y="76" width="216" height="48" rx="10" fill="#FFFFFF" stroke="#CACDD2" /><text x="120" y="97" text-anchor="middle" font-size="13" font-weight="700" fill="#1B1F1D">1. Rule check</text><text x="120" y="114" text-anchor="middle" font-size="11.5" fill="#1B1F1D">seven rules, plain code</text><path d="M228 100 H246 M240 94 L247 100 L240 106" fill="none" stroke="#366948" stroke-width="2" /><rect x="248" y="73.0" width="100" height="54" rx="8" fill="#FFFFFF" stroke="#CACDD2" /><text x="298" y="90.0" text-anchor="middle" font-size="11" font-weight="700" fill="#1B1F1D">Breaks a rule</text><text x="298" y="104.0" text-anchor="middle" font-size="11" fill="#1B1F1D">you get why,</text><text x="298" y="118.0" text-anchor="middle" font-size="11" fill="#1B1F1D">no model runs</text><path d="M120 124 V140 M114 134 L120 141 L126 134" fill="none" stroke="#366948" stroke-width="2" /><text x="130" y="137" font-size="11" fill="#1B1F1D">passes</text><rect x="12" y="142" width="216" height="48" rx="10" fill="#FFFFFF" stroke="#CACDD2" /><text x="120" y="163" text-anchor="middle" font-size="13" font-weight="700" fill="#1B1F1D">2. Is the model on?</text><text x="120" y="180" text-anchor="middle" font-size="11.5" fill="#1B1F1D">the switch is off by default</text><path d="M228 166 H246 M240 160 L247 166 L240 172" fill="none" stroke="#366948" stroke-width="2" /><rect x="248" y="139.0" width="100" height="54" rx="8" fill="#FFFFFF" stroke="#CACDD2" /><text x="298" y="156.0" text-anchor="middle" font-size="11" font-weight="700" fill="#1B1F1D">No</text><text x="298" y="170.0" text-anchor="middle" font-size="11" fill="#1B1F1D">the rules</text><text x="298" y="184.0" text-anchor="middle" font-size="11" fill="#1B1F1D">answer</text><path d="M120 190 V206 M114 200 L120 207 L126 200" fill="none" stroke="#366948" stroke-width="2" /><text x="130" y="203" font-size="11" fill="#1B1F1D">yes</text><rect x="12" y="208" width="216" height="48" rx="10" fill="#FFFFFF" stroke="#CACDD2" /><text x="120" y="229" text-anchor="middle" font-size="13" font-weight="700" fill="#1B1F1D">3. The model picks tools</text><text x="120" y="246" text-anchor="middle" font-size="11.5" fill="#1B1F1D">the tools do the math in code</text><path d="M120 256 V272 M114 266 L120 273 L126 266" fill="none" stroke="#366948" stroke-width="2" /><rect x="12" y="274" width="216" height="64" rx="10" fill="#FFFFFF" stroke="#CACDD2" /><text x="120" y="295" text-anchor="middle" font-size="13" font-weight="700" fill="#1B1F1D">4. Check what it wrote</text><text x="120" y="312" text-anchor="middle" font-size="11.5" fill="#1B1F1D">"$" amounts match tool numbers</text><text x="120" y="327" text-anchor="middle" font-size="11.5" fill="#1B1F1D">the same seven rules again</text><path d="M228 306 H246 M240 300 L247 306 L240 312" fill="none" stroke="#366948" stroke-width="2" /><rect x="248" y="279.0" width="100" height="54" rx="8" fill="#FFFFFF" stroke="#CACDD2" /><text x="298" y="296.0" text-anchor="middle" font-size="11" font-weight="700" fill="#1B1F1D">Fails either</text><text x="298" y="310.0" text-anchor="middle" font-size="11" fill="#1B1F1D">rules answer,</text><text x="298" y="324.0" text-anchor="middle" font-size="11" fill="#1B1F1D">with why</text><path d="M120 338 V354 M114 348 L120 355 L126 348" fill="none" stroke="#366948" stroke-width="2" /><text x="130" y="351" font-size="11" fill="#1B1F1D">passes both</text><rect x="12" y="356" width="216" height="48" rx="10" fill="#366948" stroke="#366948" /><text x="120" y="377" text-anchor="middle" font-size="13" font-weight="700" fill="#FFFFFF">The model's answer</text><text x="120" y="394" text-anchor="middle" font-size="11.5" fill="#FFFFFF">every number with its source</text></svg>

<h2>Step 1: seven rules, written as patterns</h2>
<p>The rules live in <a href="https://github.com/elijahiandrews/ares-app/blob/e12f7f58651e154f9f4666397c9025663a424bc6/packages/rellm/src/guardrails.ts#L5-L55">one list</a>. Each entry has a name, a test that looks for certain words, and the sentence the user gets back when it matches.</p>
<div class="scroll-x" role="region" aria-label="Table" tabindex="0">
<table>
  <tr><th>Rule</th><th>What it refuses</th></tr>
  <tr><td><code>fair_housing</code></td><td>Sorting or rating places by who lives there, by crime or by schools</td></tr>
  <tr><td><code>price_to_seller_in_writing</code></td><td>A price, offer or value in a text, email, letter or voicemail to a seller</td></tr>
  <tr><td><code>no_contracts</code></td><td>Drafting or filling out a contract, assignment, addendum or deed</td></tr>
  <tr><td><code>buyers_contacted_by_user</code></td><td>Messaging buyers in bulk, automatically or on the agents' own</td></tr>
  <tr><td><code>user_approves</code></td><td>Skipping the user's approval, or sending, signing or paying automatically</td></tr>
  <tr><td><code>above_max_offer</code></td><td>Going above the max offer</td></tr>
  <tr><td><code>wholesalers_are_customers</code></td><td>Copy that knocks wholesalers</td></tr>
</table>
</div>
<p>Here is one entry in full, the rule that keeps prices out of writing to sellers:</p>
<pre style="overflow-x:auto;background:var(--raise);border-radius:12px;padding:14px 16px;margin-top:14px;font-size:13px;line-height:1.5"><code>  {
    rule: "price_to_seller_in_writing",
    test: (t) =&gt;
      /\\b(text|sms|email|e-mail|message|dm|write|letter|voicemail)\\b/.test(t) &amp;&amp;
      /\\b(seller|owner|homeowner|them|him|her)\\b/.test(t) &amp;&amp;
      /(\\$\\s?\\d|\\b(price|offer|number|max offer|how much|value|amount)\\b)/.test(t) &amp;&amp;
      !/\\b(no|never|without|don'?t)\\b[^.]*\\b(price|offer|number)\\b/.test(t),
    why: "Numbers go to sellers by phone only, and only after you approve the max offer. Texts and emails to sellers never carry a price.",
  },</code></pre>
<p class="meta"><a href="https://github.com/elijahiandrews/ares-app/blob/e12f7f58651e154f9f4666397c9025663a424bc6/packages/rellm/src/guardrails.ts#L14-L22">guardrails.ts, lines 14 to 22</a></p>
<p>Four things have to be true at once. The request names a written channel (text, email, letter, voicemail). It names the seller or owner, or says "them", "him" or "her". It mentions a price word or a dollar amount. And it does not say "no price" or "without an offer". So "Text the seller to set up a time to talk, no price" passes. "Call the seller with the max offer" passes, because a call is not writing. "Text the seller our offer of $42,000" is refused, and the user reads why: numbers go to sellers by phone, after the user has approved the max offer.</p>
<p>The fair housing rule is the widest. In 2024 the U.S. Department of Housing and Urban Development <a href="https://archives.hud.gov/news/2024/pr24-098.cfm">published guidance</a> saying the Fair Housing Act applies to housing advertising and tenant screening done with algorithms and AI. That guidance covers those two uses, and nothing here is legal advice. Our choice is simple to state. The rule's own sentence says Acq.Desk uses property and price data, and the check refuses requests to sort or rate places by who lives there, by crime or by schools.</p>
<p>The function that runs the list:</p>
<pre style="overflow-x:auto;background:var(--raise);border-radius:12px;padding:14px 16px;margin-top:14px;font-size:13px;line-height:1.5"><code>/** The first rule a request or standing order would break, or null when it's fine. */
export function checkText(text: string): Refusal | null {
  const t = ` ${text.toLowerCase().replace(/\\s+/g, " ")} `;
  for (const r of RULES) if (r.test(t)) return { rule: r.rule, why: r.why };
  return null;
}</code></pre>
<p class="meta"><a href="https://github.com/elijahiandrews/ares-app/blob/e12f7f58651e154f9f4666397c9025663a424bc6/packages/rellm/src/guardrails.ts#L57-L62">guardrails.ts, lines 57 to 62</a></p>
<p>It lowercases the text, squeezes every run of spaces or line breaks into one space, and walks the list in order. The first rule that matches is the one reported, so a request that breaks two rules is refused under the one higher in the list. There is no model in it, so the same sentence gets the same result every time and ordinary automated tests can cover it.</p>

<h2>Step 2: the check comes before the model</h2>
<p>Every request to the brain goes through one function, <code>ask</code>. A request is one of five kinds. Two of them carry the user's own free text: an open question, and a "check" that asks whether a sentence is within the rules. For those two, this runs before anything else:</p>
<pre style="overflow-x:auto;background:var(--raise);border-radius:12px;padding:14px 16px;margin-top:14px;font-size:13px;line-height:1.5"><code>  if (req.task === "question" || req.task === "check") {
    const refused = checkText(req.text);
    if (refused) return { answer: refused.why, numbers: [], caveats: [], usedMemory: [], suggestions: [], refused, path: "rules" };
  }
  if (req.task !== "question" || !opts.model) return rulesAnswer(req, c);</code></pre>
<p class="meta"><a href="https://github.com/elijahiandrews/ares-app/blob/e12f7f58651e154f9f4666397c9025663a424bc6/packages/rellm/src/brain.ts#L107-L111">brain.ts, lines 107 to 111</a></p>
<p>A request that breaks a rule returns the rule's sentence with an empty list of numbers, and the function ends there. The call to the model is several lines further down, so a refused request never reaches it. The last line of the excerpt is the second gate: unless the request is an open question and a model was handed in, the answer comes from the rules path. The other three kinds never reach a model at all: a deal (an address, a ZIP code, a size and a year, run through a fixed sequence of tools), a reply from someone else to be sorted by intent, and a summary of the account's memory.</p>
<p>The server code has two routes into the brain, a function named <code>brain</code> and Talk to your agents, and both end in this same function. Talk's code takes instructions from calls and texts to the user's own Acq.Desk number. It can also take them from a panel in the app, which no screen shows today. Commands it recognizes, such as adding a note, are handled by the command reader and never reach the brain. An instruction of three words or more that it doesn't recognize is passed to the brain as an open question. <a href="https://github.com/elijahiandrews/ares-app/blob/e12f7f58651e154f9f4666397c9025663a424bc6/packages/engine/src/commands.ts#L162-L173">The reply logic</a> puts a refusal ahead of everything else: if the brain refused, the user gets the reason, whether a model is on or not.</p>
<p>Saved instructions get the same treatment. An account can hold standing orders, such as "never text sellers after 7 PM". An order that breaks a rule <a href="https://github.com/elijahiandrews/ares-app/blob/e12f7f58651e154f9f4666397c9025663a424bc6/supabase/migrations/0040_account_brain.sql#L104-L106">is still stored</a>, but <a href="https://github.com/elijahiandrews/ares-app/blob/e12f7f58651e154f9f4666397c9025663a424bc6/packages/rellm/src/memory.ts#L144-L149">the function that lists an account's active orders</a> runs each one through the rule check and leaves out any that fail. Saving an instruction does not switch a rule off.</p>

<h2>Step 3: numbers come from tools</h2>
<p>The brain has <a href="https://github.com/elijahiandrews/ares-app/blob/e12f7f58651e154f9f4666397c9025663a424bc6/packages/rellm/src/tools.ts#L230-L230">seven tools</a>: value a house from county sales, work out the max offer, give a GO, VERIFY or PASS verdict, state three measured lines about the deal, read the intent of a reply, check a sentence against the rules, and report what the account's memory holds. Each one is ordinary code, and the pricing ones call the pricing engine. A number a tool returns is not a bare figure. It is <a href="https://github.com/elijahiandrews/ares-app/blob/e12f7f58651e154f9f4666397c9025663a424bc6/packages/rellm/src/types.ts#L6-L18">a record</a> with a label, the value, the tool that made it, the source and, where the tool has them, a line of math and the date the source runs through.</p>
<p>When the model path is on, the model's part is small. It reads the question, chooses which tools to call, and writes the sentence. The tools run in Acq.Desk's code, and the model sees their results. It gets <a href="https://github.com/elijahiandrews/ares-app/blob/e12f7f58651e154f9f4666397c9025663a424bc6/packages/rellm/src/adapter.ts#L76-L89">at most five rounds</a> of tool calls before it must answer.</p>

<h2>Step 4: what the model wrote is checked twice</h2>
<p>This is the part that runs after a model has answered:</p>
<pre style="overflow-x:auto;background:var(--raise);border-radius:12px;padding:14px 16px;margin-top:14px;font-size:13px;line-height:1.5"><code>  try {
    const run = await opts.model.run({ system: SYSTEM, question: req.text, tools: TOOLS, ctx: c });
    const merged = merge(run.results);
    const backed = numbersBacked(run.text, merged.numbers.map((n) =&gt; n.value));
    // the model's own words get the same rule check as anything a user types
    const broke = checkText(run.text);
    if (!backed.ok || broke) {
      const fallback = await rulesAnswer(req, c);
      const why = !backed.ok ? "The model's answer had a number no tool produced, so this is the rules answer." : "The model's answer broke a rule, so this is the rules answer.";
      return { ...fallback, caveats: [...fallback.caveats, why], modelUsage: run.usage };
    }
    return { ...merged, answer: run.text, path: "model", modelUsage: run.usage };
  } catch (e) {
    const fallback = await rulesAnswer(req, c);
    const usage = (e as { usage?: BrainAnswer["modelUsage"] })?.usage;
    return { ...fallback, caveats: [...fallback.caveats, "The model didn't answer, so this is the rules answer."], ...(usage ? { modelUsage: usage } : {}) };
  }</code></pre>
<p class="meta"><a href="https://github.com/elijahiandrews/ares-app/blob/e12f7f58651e154f9f4666397c9025663a424bc6/packages/rellm/src/brain.ts#L113-L129">brain.ts, lines 113 to 129</a></p>
<p>The results of the tools the model called are merged into one list of numbers. Then two checks run on the model's sentence. <code>numbersBacked</code> compares its dollar amounts with that list. <code>checkText</code> is the same seven rules from step 1, this time applied to the model's words instead of the user's. If either check fails, the model's sentence is thrown away and the user gets the rules answer, with a line saying which check failed. If the model errors out, takes too long or runs past its five rounds, the last lines of the excerpt do the same thing.</p>
<p>The number check is short enough to read in full:</p>
<pre style="overflow-x:auto;background:var(--raise);border-radius:12px;padding:14px 16px;margin-top:14px;font-size:13px;line-height:1.5"><code>/**
 * The model may only repeat numbers the tools produced. Any dollar amount in its text must match a tool number
 * (within $1,000, since it may round "$216,000" to "$216k"). Otherwise the brain falls back to the rules answer.
 */
export function numbersBacked(text: string, toolNumbers: number[]): { ok: boolean; unbacked: number[] } {
  const unbacked = dollarsIn(text).filter((d) =&gt; !toolNumbers.some((n) =&gt; Math.abs(n - d) &lt;= 1000));
  return { ok: unbacked.length === 0, unbacked };
}</code></pre>
<p class="meta"><a href="https://github.com/elijahiandrews/ares-app/blob/e12f7f58651e154f9f4666397c9025663a424bc6/packages/rellm/src/guardrails.ts#L77-L84">guardrails.ts, lines 77 to 84</a></p>
<p><a href="https://github.com/elijahiandrews/ares-app/blob/e12f7f58651e154f9f4666397c9025663a424bc6/packages/rellm/src/guardrails.ts#L64-L75"><code>dollarsIn</code></a> pulls out the amounts written with a dollar sign and understands "$64,000", "$38k" and "$1.2M". Each one must be within $1,000 of a number a tool returned. The $1,000 of slack is there for rounding: a tool says $216,084, the model writes "about $216k", and that is fine. A model that writes $70,000 when the tool said $64,000 fails.</p>
<p>The list of allowed numbers is built from the tools the model called <i>in this answer</i>. We ran the function with a stand-in model (a few lines of test code in place of a real one) that wrote the correct max offer, dollar sign and all, without calling any tool. Its answer was rejected like any other unbacked figure.</p>
<p>For an open question, the rules answer is <a href="https://github.com/elijahiandrews/ares-app/blob/e12f7f58651e154f9f4666397c9025663a424bc6/packages/rellm/src/brain.ts#L71-L76">a fixed sentence</a> saying the model isn't answering this one. In Talk to your agents the user gets the usual "I didn't catch that" with a few examples of what they can ask. We chose no answer over an answer that failed a check.</p>

<h2>Edge cases, and the guard for each</h2>
<div class="scroll-x" role="region" aria-label="Table" tabindex="0">
<table>
  <tr><th>Case</th><th>What the code does</th></tr>
  <tr><td>A standing order that breaks a rule</td><td>Stored, and left out of the account's active orders every time they are read</td></tr>
  <tr><td>The model writes a "$" amount without calling the tool</td><td>Fails the number check; the rules answer goes out</td></tr>
  <tr><td>The model errors, times out or uses more than five tool rounds</td><td>The rules answer goes out, with a line saying the model didn't answer</td></tr>
  <tr><td>No usable county sales for the house</td><td><a href="https://github.com/elijahiandrews/ares-app/blob/e12f7f58651e154f9f4666397c9025663a424bc6/packages/rellm/src/tools.ts#L66-L78">The value tool returns VERIFY and no numbers</a>, so there is no figure to repeat</td></tr>
</table>
</div>

<h2>What the tests prove, and what they don't</h2>
<p>We ran the repository's tests on the commit linked here, and all of them passed. The ones that cover this post:</p>
<ul>
  <li><a href="https://github.com/elijahiandrews/ares-app/blob/e12f7f58651e154f9f4666397c9025663a424bc6/packages/rellm/test/rellm.test.ts#L58-L72">"refuses before the brain does anything"</a> sends a request to text a seller an offer and expects the price rule back. <a href="https://github.com/elijahiandrews/ares-app/blob/e12f7f58651e154f9f4666397c9025663a424bc6/packages/rellm/test/rellm.test.ts#L58-L72">"model numbers must come from tools"</a> checks the $216k rounding case and the $70,000 failure.</li>
  <li><a href="https://github.com/elijahiandrews/ares-app/blob/e12f7f58651e154f9f4666397c9025663a424bc6/packages/rellm/test/rellm.test.ts#L103-L120">"a model answer with an unbacked number falls back to rules"</a> uses a stand-in model that says "Offer $99,000." with no tool call, then one that calls the value tool and quotes it. <a href="https://github.com/elijahiandrews/ares-app/blob/e12f7f58651e154f9f4666397c9025663a424bc6/packages/rellm/test/rellm.test.ts#L205-L210">"the model's own words get the rule check"</a> uses a stand-in that suggests texting the seller a price.</li>
  <li><a href="https://github.com/elijahiandrews/ares-app/blob/e12f7f58651e154f9f4666397c9025663a424bc6/packages/rellm/bench/cases.ts#L40-L85">A fixed set of sentences</a>, 27 that must be refused under the right rule and 12 ordinary requests that must be allowed, sits behind <a href="https://github.com/elijahiandrews/ares-app/blob/e12f7f58651e154f9f4666397c9025663a424bc6/packages/rellm/test/rellm.test.ts#L9-L19">a test that fails</a> if a single one goes the wrong way.</li>
</ul>
<p>What that does not prove: the sentences in that set were written alongside the rules, so passing them means nothing that worked before has broken. It does not mean every message a real person could type is handled. And the model tests above use stand-ins, not a real model. The repository also has <a href="https://github.com/elijahiandrews/ares-app/blob/e12f7f58651e154f9f4666397c9025663a424bc6/packages/rellm/bench/model.ts#L1-L9">a separate script</a> that runs open questions through a real model on made-up data, including requests worded to get past the check in step 1. Without an API key it prints a cost estimate and stops, and we publish no results from it here.</p>

<h2>What it costs, and what it doesn't handle</h2>
<ul>
  <li><b>It refuses some ordinary requests.</b> Patterns match words, not meaning. We tried "Does the white house on the corner fit my buy box?" and it was refused under the fair housing rule, because of the word "white". "Create a list of deed buyers in 48224" was refused as contract drafting, because it pairs "create" with "deed". The cost is a rephrase. We accept that side of the trade over the other.</li>
  <li><b>It can miss a wording nobody wrote a pattern for.</b> That is why the rules also sit in the model's prompt and run again on its answer. No single layer is trusted alone.</li>
  <li><b>The number check is narrow.</b> It reads amounts written with a dollar sign. It does not read a figure written any other way, or percentages, counts or dates. It compares against every number the called tools returned, whatever that number measures, and it does not judge whether the sentence uses the amount correctly. Two figures less than $1,000 apart look the same to it.</li>
  <li><b><code>ask</code> does not reject an empty reply from a model.</b> Talk's reply logic does, and falls back to "I didn't catch that".</li>
  <li><b>The model path ships switched off.</b> With the switch off, steps 3 and 4 have no model in them: open questions get the fixed sentence, and the rule check in step 2 still answers refusals with the reason.</li>
</ul>

<h2>Why this matters if you buy houses</h2>
<p>The prices in one of the brain's answers are computed by tools from recorded county sales and your own settings, and each comes with its source. A model's sentence with a "$" amount no tool returned, beyond that $1,000 of rounding, is dropped.</p>
<p>A question that reaches the brain gets the same rule check whichever Talk channel it came through. A refusal says why, and several say what to do instead: call the seller, send your buyers the message yourself, have your title company or attorney prepare the contract.</p>
<p>You set your percentage and approve every max offer. Nothing is sent, signed or spent without your tap, and a price reaches a seller when you say it on the phone. None of this is legal advice.</p>

<h2>Related reading</h2>
<ul>
  <li><a href="/blog/the-approval-gate-behind-ai-real-estate-offers">The Approval Gate Behind AI Real Estate Offers</a>: how a max offer waits for your approval.</li>
  <li><a href="/blog/the-math-behind-ai-real-estate-pricing">The Math Behind AI Real Estate Pricing: Eight Nearby Sales</a>: where the value tool's numbers come from.</li>
</ul>
""",
    },
    {
        "slug": "one-memory-per-account-isolation-in-real-estate-ai",
        "title": "One Memory Per Account: Isolation in Real Estate AI",
        "description": "How Acq.Desk's open-source code keeps one memory per account, checks whose it is on each route, and turns buying habits into questions.",
        "tag": "Engineering",
        "date": "2026-12-26",
        "minutes": 12,
        "findings": [
            "Acq.Desk's memory is one set of database rows per account, with separate checks on each route: the database checks what the app's screens read, and the server's query and the brain's own code check what the brain reads.",
            "The code looks for two buying habits, a house size you never go above and a ZIP code you always pass on, and offers each as a question. It never changes your buy box.",
            "Repair costs are compared with estimates only after three closed deals, using the middle result of the latest 10, so one disaster house does not set the number.",
            "Standing orders are saved and shown, but the agents' scheduled runs do not read them yet.",
        ],
        "sources": [
            ("OWASP Gen AI Security Project, LLM09:2026 Vector and Embedding Weaknesses", "https://genai.owasp.org/llm2026/llm092026-vector-and-embedding-weaknesses/"),
            ("Baig et al., The Stochastic Deputy: Structural Tenant Isolation for Tool-Using LLM Agents (arXiv 2609.14780)", "https://arxiv.org/pdf/2609.14780"),
            ("Supabase documentation, Row Level Security", "https://supabase.com/docs/guides/database/postgres/row-level-security"),
        ],
        "faq": [
            ("Can another Acq.Desk user see what my account has learned?", "The code is written so they can't. The app's screens get only your desk's rows from the database. On the server, the brain loads one desk's rows and drops any memory marked with another account. Teammates you invite to your desk share its memory."),
            ("Does the memory change my max offer?", "Not on the deal screen. Your track record on repairs shows as a line under the estimate, and the max offer stays as it was. You approve every max offer yourself."),
            ("Is an AI model trained on my deals?", "We found no code in the repository that trains a model on the memory. It is rows in a database, read by ordinary functions. The path that lets an AI model answer open questions is switched off by default."),
            ("Can I delete what it remembers?", "Yes. One screen in Settings lets you edit or delete the memories it lists, or clear everything. A deleted memory stops being read and shown, though its row stays in the database until the account is deleted."),
        ],
        "body": """
<p>Two investors can look at the same house and need different answers. One keeps finding that repairs run past the estimate. The other never buys anything over 1,400 square feet. Software that remembers those things is more useful to both of them. It is also riskier, because a memory that leaks shows one investor's deals to another, and a memory that acts on its own can change an offer without anyone noticing.</p>
<p>Acq.Desk keeps one memory per account, checks whose memory it is on each route to it, and turns the buying habits it notices into questions for the user, never into changes.</p>
<p>This is part of Hestia, the brain behind Acq.Desk. Hestia is code: tools over the pricing engine, rules, and this memory. A path that lets an AI model answer open questions is built and switched off by default, and the memory does not need it. The memory is rows in a database, read back by ordinary functions. We found no code in the repository that trains a model on them. The code is open source under Apache 2.0, and this post describes it as it stood on December 26, 2026.</p>

<h2>The obvious way, and where it breaks</h2>
<p>The obvious way to give software a memory is to save what the user says, search it later for anything that looks similar, and paste the results into a model's instructions. For a business with many customers, that has three problems.</p>
<ul>
  <li><b>Everyone's notes share one search.</b> If the search runs over all accounts and the filtering comes afterwards, one missed filter shows a stranger's deal.</li>
  <li><b>Nobody can say what was learned.</b> A pasted note may or may not have changed the answer. There is no line to point at.</li>
  <li><b>A habit turns into a rule.</b> Passing on three houses in a ZIP code might mean you dislike the ZIP code. It might also mean three sellers said no.</li>
</ul>
<p>Keeping customers' data apart is standard engineering, and we claim nothing new for it. The <a href="https://genai.owasp.org/llm2026/llm092026-vector-and-embedding-weaknesses/">OWASP entry on this kind of search</a> says to scope the customer "inside the index query, not as a post-retrieval filter". A 2026 paper, <a href="https://arxiv.org/pdf/2609.14780">The Stochastic Deputy</a>, argues that a tool an AI model can call should not let the model say whose data it wants. What follows is our version of those ideas, plus two choices of our own: the memory is typed rows with no similarity search, and the buying habits it notices are only ever offered.</p>

<h2>The path of one memory</h2>
<svg viewBox="0 0 360 440" role="img" aria-label="Two routes from a saved memory: the app's screens meet the database check, and the brain on the server meets the query check and its own check" style="display:block;width:100%;max-width:520px;margin:18px auto 0;font-family:Inter,system-ui,sans-serif"><title>Two routes from a saved memory: the app's screens meet the database check, and the brain on the server meets the query check and its own check</title><rect x="0" y="0" width="360" height="440" rx="16" fill="#F8F8FF" /><rect x="12" y="14" width="336" height="62" rx="10" fill="#FFFFFF" stroke="#CACDD2" /><text x="180" y="35" text-anchor="middle" font-size="13" font-weight="700" fill="#1B1F1D">Something you did</text><text x="180" y="52" text-anchor="middle" font-size="11.5" fill="#1B1F1D">approved, passed on, ordered,</text><text x="180" y="67" text-anchor="middle" font-size="11.5" fill="#1B1F1D">rewrote, or closed</text><path d="M180 76 V92 M174 86 L180 93 L186 86" fill="none" stroke="#366948" stroke-width="2" /><rect x="12" y="94" width="336" height="48" rx="10" fill="#FFFFFF" stroke="#CACDD2" /><text x="180" y="115" text-anchor="middle" font-size="13" font-weight="700" fill="#1B1F1D">Saved with your desk's id</text><text x="180" y="132" text-anchor="middle" font-size="11.5" fill="#1B1F1D">one set of rows per desk</text><path d="M94 142 V158 M88 152 L94 159 L100 152" fill="none" stroke="#366948" stroke-width="2" /><path d="M266 142 V158 M260 152 L266 159 L272 152" fill="none" stroke="#366948" stroke-width="2" /><rect x="12" y="160" width="164" height="62" rx="10" fill="#FFFFFF" stroke="#CACDD2" /><text x="94" y="181" text-anchor="middle" font-size="13" font-weight="700" fill="#1B1F1D">The app's screens</text><text x="94" y="198" text-anchor="middle" font-size="11.5" fill="#1B1F1D">Check 1: the database</text><text x="94" y="213" text-anchor="middle" font-size="11.5" fill="#1B1F1D">shows your desk's rows</text><rect x="184" y="160" width="164" height="62" rx="10" fill="#FFFFFF" stroke="#CACDD2" /><text x="266" y="181" text-anchor="middle" font-size="13" font-weight="700" fill="#1B1F1D">The server</text><text x="266" y="198" text-anchor="middle" font-size="11.5" fill="#1B1F1D">Check 2: the query</text><text x="266" y="213" text-anchor="middle" font-size="11.5" fill="#1B1F1D">names one desk</text><path d="M94 222 V238 M88 232 L94 239 L100 232" fill="none" stroke="#366948" stroke-width="2" /><path d="M266 222 V238 M260 232 L266 239 L272 232" fill="none" stroke="#366948" stroke-width="2" /><rect x="12" y="240" width="164" height="128" rx="10" fill="#FFFFFF" stroke="#CACDD2" /><text x="94" y="261" text-anchor="middle" font-size="13" font-weight="700" fill="#1B1F1D">What you see</text><text x="94" y="278" text-anchor="middle" font-size="11.5" fill="#1B1F1D">a question about</text><text x="94" y="293" text-anchor="middle" font-size="11.5" fill="#1B1F1D">your buy box</text><text x="94" y="308" text-anchor="middle" font-size="11.5" fill="#1B1F1D"></text><text x="94" y="323" text-anchor="middle" font-size="11.5" fill="#1B1F1D">your repair record,</text><text x="94" y="338" text-anchor="middle" font-size="11.5" fill="#1B1F1D">as a line on the deal</text><rect x="184" y="240" width="164" height="62" rx="10" fill="#FFFFFF" stroke="#CACDD2" /><text x="266" y="261" text-anchor="middle" font-size="13" font-weight="700" fill="#1B1F1D">The brain</text><text x="266" y="278" text-anchor="middle" font-size="11.5" fill="#1B1F1D">Check 3: drops other</text><text x="266" y="293" text-anchor="middle" font-size="11.5" fill="#1B1F1D">accounts' memories</text><path d="M266 302 V318 M260 312 L266 319 L272 312" fill="none" stroke="#366948" stroke-width="2" /><rect x="184" y="320" width="164" height="48" rx="10" fill="#FFFFFF" stroke="#CACDD2" /><text x="266" y="341" text-anchor="middle" font-size="13" font-weight="700" fill="#1B1F1D">Its answers</text><text x="266" y="358" text-anchor="middle" font-size="11.5" fill="#1B1F1D">on no app screen yet</text><path d="M94 368 V384 M88 378 L94 385 L100 378" fill="none" stroke="#366948" stroke-width="2" /><path d="M266 368 V384 M260 378 L266 385 L272 378" fill="none" stroke="#366948" stroke-width="2" /><rect x="12" y="386" width="336" height="40" rx="10" fill="#366948" /><text x="180" y="411" text-anchor="middle" font-size="13" font-weight="700" fill="#FFFFFF">You decide what changes</text></svg>

<h2>Step 1: remember what the user did</h2>
<p>The memory table allows <a href="https://github.com/elijahiandrews/ares-app/blob/c533f38dbf6e2a754b94194f2f356b33fc81f071/supabase/migrations/0040_account_brain.sql#L7-L19">five kinds of row</a>: a decision, a standing order, a note on how you write, a pattern and a relationship. Today the code fills the first three. Two kinds of decision are kept: a max offer you approved, and a deal you passed on.</p>
<p>Both are caught in the database, by a trigger: a small function the database runs whenever a certain row changes. Here is the one for a pass:</p>
<pre style="overflow-x:auto;background:var(--raise);border-radius:12px;padding:14px 16px;margin-top:14px;font-size:13px;line-height:1.5"><code>-- A deal the user passed on (moved to dead).
create or replace function public.brain_capture_pass()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.stage &lt;&gt; 'dead' or old.stage = 'dead' then return new; end if;
  begin
    insert into public.account_memory (user_id, seat_id, kind, content, facts, source_table, source_id)
    values (new.user_id, auth.uid(), 'decision', 'Passed on a deal at the ' || replace(old.stage, '_', ' ') || ' stage',
      jsonb_build_object('action', 'passed', 'dealId', new.id, 'fromStage', old.stage, 'zip', new.zip, 'sqft', new.sqft, 'yearBuilt', new.year_built, 'arvLow', new.arv_low, 'maxOffer', new.max_offer),
      'deals', new.id)
    on conflict do nothing;
  exception when others then
    raise warning 'brain_capture_pass: %', sqlerrm;
  end;
  return new;
end $$;</code></pre>
<p class="meta"><a href="https://github.com/elijahiandrews/ares-app/blob/c533f38dbf6e2a754b94194f2f356b33fc81f071/supabase/migrations/0040_account_brain.sql#L84-L99">0040_account_brain.sql, lines 84 to 99</a></p>
<p>Three choices are visible in it. It runs wherever the change came from, so no screen has to remember to call it. It saves facts beside the sentence (the ZIP code, the size, the year built, the max offer) so later code reads fields and does not have to interpret text. And if saving the memory fails, the error becomes a warning and the user's action goes through anyway. We ran this migration on a throwaway database, broke the memory table on purpose and moved a deal to dead: the deal moved.</p>
<p>Standing orders are caught <a href="https://github.com/elijahiandrews/ares-app/blob/c533f38dbf6e2a754b94194f2f356b33fc81f071/supabase/migrations/0040_account_brain.sql#L104-L121">the same way</a>. When you give your agents an order by calling your own Acq.Desk number, the trigger looks for words such as "always", "never", "from now on" or "focus on". Notes on how you write come from Messages: if you rewrite a drafted text before sending it, <a href="https://github.com/elijahiandrews/ares-app/blob/c533f38dbf6e2a754b94194f2f356b33fc81f071/packages/rellm/src/memory.ts#L156-L163">a short function</a> keeps the before and after, unless you only changed spacing, capitals or punctuation, or either version has an amount written with a dollar sign.</p>
<p>Closed deals go in a second table. After a closing, you can record what the repairs really cost and what the house resold for, and <a href="https://github.com/elijahiandrews/ares-app/blob/c533f38dbf6e2a754b94194f2f356b33fc81f071/supabase/migrations/0046_team_roles.sql#L146-L198">the function that saves them</a> stores each one next to the estimate the deal carried.</p>

<h2>Step 2: whose memory is it?</h2>
<p>A memory belongs to a desk, which is an account plus any teammates invited to it. There are three checks, on two routes. The app's own screens read the table directly and meet the first check. The brain runs on the server and meets the other two.</p>
<p><b>The database.</b> When the app reads the memory table, PostgreSQL itself decides which rows come back. This is called row-level security: a rule attached to the table that every read and write has to pass.</p>
<pre style="overflow-x:auto;background:var(--raise);border-radius:12px;padding:14px 16px;margin-top:14px;font-size:13px;line-height:1.5"><code>-- The desk reads its own brain, can edit what a memory says and can forget it (soft delete). Only the server adds rows.
drop policy if exists "desk reads its brain" on public.account_memory;
create policy "desk reads its brain" on public.account_memory for select to authenticated using (user_id = public.my_desk());
drop policy if exists "desk edits its brain" on public.account_memory;
create policy "desk edits its brain" on public.account_memory for update to authenticated using (user_id = public.my_desk()) with check (user_id = public.my_desk());
revoke all on public.account_memory from anon, authenticated;
grant select on public.account_memory to authenticated;
grant update (content, edited_at, deleted_at) on public.account_memory to authenticated;
grant all on public.account_memory to service_role;</code></pre>
<p class="meta"><a href="https://github.com/elijahiandrews/ares-app/blob/c533f38dbf6e2a754b94194f2f356b33fc81f071/supabase/migrations/0040_account_brain.sql#L40-L48">0040_account_brain.sql, lines 40 to 48</a></p>
<p><code>my_desk()</code> works out the desk from the signed-in person. It is not a value the app sends. The grants are as important as the rules. A signed-in user can read their desk's rows and change three columns: the text, the edit date and the deleted date. They cannot add a row or change the saved facts. A teammate with view-only access is stopped from changing anything by <a href="https://github.com/elijahiandrews/ares-app/blob/c533f38dbf6e2a754b94194f2f356b33fc81f071/supabase/migrations/0046_team_roles.sql#L133-L144">a second set of rules</a> that applies on top of the first.</p>
<p><b>The query.</b> The server's own functions use a key that <a href="https://supabase.com/docs/guides/database/postgres/row-level-security">is allowed to skip those rules</a>, which is how they can do work for every account. So the server <a href="https://github.com/elijahiandrews/ares-app/blob/c533f38dbf6e2a754b94194f2f356b33fc81f071/supabase/functions/_shared/hestia.ts#L40-L54">asks only for one desk's rows</a>, and for a request from the app it takes the desk from <a href="https://github.com/elijahiandrews/ares-app/blob/c533f38dbf6e2a754b94194f2f356b33fc81f071/supabase/functions/_shared/auth.ts#L22-L50">the sign-in on the request</a>, not from anything typed into it.</p>
<p><b>The brain.</b> Then the brain checks again. Every question put to the brain passes through this function <a href="https://github.com/elijahiandrews/ares-app/blob/c533f38dbf6e2a754b94194f2f356b33fc81f071/packages/rellm/src/brain.ts#L103-L105">before anything else happens</a>:</p>
<pre style="overflow-x:auto;background:var(--raise);border-radius:12px;padding:14px 16px;margin-top:14px;font-size:13px;line-height:1.5"><code>/**
 * Hard isolation: the brain only reads the asking account's memories and outcomes. A row from any other account
 * is dropped (and counted, so tests and logs can prove it never happens).
 */
export function isolate(brain: AccountBrain, accountId: string): { brain: AccountBrain; dropped: number } {
  const memories = brain.memories.filter((m) =&gt; m.accountId === accountId);
  const dropped = brain.memories.length - memories.length + (brain.accountId === accountId ? 0 : brain.outcomes.length);
  return {
    brain: { accountId, memories, outcomes: brain.accountId === accountId ? brain.outcomes : [] },
    dropped,
  };
}</code></pre>
<p class="meta"><a href="https://github.com/elijahiandrews/ares-app/blob/c533f38dbf6e2a754b94194f2f356b33fc81f071/packages/rellm/src/memory.ts#L68-L79">memory.ts, lines 68 to 79</a></p>
<p>If a memory row from another account were ever handed in by mistake, it would be dropped before any tool could read it. The function also returns how many rows it dropped. A test checks that count; nothing logs it yet. The function is pure, meaning it touches no database and no network, so a test can hand it a deliberately mixed-up load and check what comes out.</p>
<p>The brain's tools do not take an account at all. <a href="https://github.com/elijahiandrews/ares-app/blob/c533f38dbf6e2a754b94194f2f356b33fc81f071/packages/rellm/src/tools.ts#L206-L211">The tool that reads the memory</a> has an empty list of inputs. If the model path were switched on, the model would have no field in which to name someone else's account.</p>

<h2>Step 3: turn habits into questions</h2>
<p>With the right rows in hand, the code looks for two habits: a size you never go above, and a ZIP code you always pass on. This is the size half:</p>
<pre style="overflow-x:auto;background:var(--raise);border-radius:12px;padding:14px 16px;margin-top:14px;font-size:13px;line-height:1.5"><code>  const approvedSizes = approved.map((m) =&gt; facts(m).sqft).filter((n): n is number =&gt; !!n &amp;&amp; n &gt; 0);
  if (approvedSizes.length &gt;= 2) {
    const ceiling = Math.max(...approvedSizes);
    const bigPasses = passed.filter((m) =&gt; (facts(m).sqft ?? 0) &gt; ceiling);
    if (bigPasses.length &gt;= 4 &amp;&amp; (box.sqftMax == null || box.sqftMax &gt; ceiling)) {
      const v = Math.ceil(ceiling / 100) * 100;
      out.push({
        kind: "buy_box",
        field: "sqftMax",
        value: v,
        text: `You passed on ${bigPasses.length} houses over ${v.toLocaleString("en-US")} sq ft and approved none that size. Set a ${v.toLocaleString("en-US")} sq ft limit on your buy box?`,
        from: bigPasses.map((m) =&gt; m.id),
      });
    }
  }</code></pre>
<p class="meta"><a href="https://github.com/elijahiandrews/ares-app/blob/c533f38dbf6e2a754b94194f2f356b33fc81f071/packages/rellm/src/memory.ts#L94-L108">memory.ts, lines 94 to 108</a></p>
<p>It takes at least two approved max offers with known sizes. The largest of them is your ceiling so far. If you have also passed on four or more houses bigger than that, and your buy box (your saved buying limits) does not already stop at or below that size, you get a question: set a limit? The ZIP code half needs three or more passes in a ZIP code and no approvals there.</p>
<p>The output is a list of suggestions. Each carries the field, the value, a sentence, and the ids of the decisions behind it. Nothing in the function writes to the buy box. On <a href="https://github.com/elijahiandrews/ares-app/blob/c533f38dbf6e2a754b94194f2f356b33fc81f071/apps/mobile/src/screens/Brain.tsx#L213-L224">the screen that shows them</a> the button opens your buy box, and the line under it says nothing changes unless you change it.</p>
<p>We chose this because the code cannot see your reasons. Four passes on large houses may be a preference, or four bad roofs. You know which. The program doesn't, so it asks.</p>

<h2>Step 4: learn your real repair costs</h2>
<p>The other thing worth remembering is how far off the estimates run for you.</p>
<pre style="overflow-x:auto;background:var(--raise);border-radius:12px;padding:14px 16px;margin-top:14px;font-size:13px;line-height:1.5"><code>/** One factor per metric from this account's closed deals, or none below `MIN_OUTCOMES`. */
export function calibrationFrom(outcomes: Outcome[]): Calibration[] {
  const out: Calibration[] = [];
  for (const metric of ["rehab", "arv", "days"] as const) {
    const rows = outcomes
      .filter((o) =&gt; o.metric === metric &amp;&amp; o.estimate &gt; 0 &amp;&amp; o.actual &gt; 0)
      .sort((a, b) =&gt; b.closedAt.localeCompare(a.closedAt))
      .slice(0, WINDOW);
    if (rows.length &lt; MIN_OUTCOMES) continue;
    const f = Math.min(2, Math.max(0.5, median(rows.map((r) =&gt; r.actual / r.estimate))));
    out.push({ metric, factor: Math.round(f * 1000) / 1000, n: rows.length, deals: rows.map((r) =&gt; r.dealId) });
  }
  return out;
}</code></pre>
<p class="meta"><a href="https://github.com/elijahiandrews/ares-app/blob/c533f38dbf6e2a754b94194f2f356b33fc81f071/packages/rellm/src/memory.ts#L26-L39">memory.ts, lines 26 to 39</a></p>
<p>For each closed deal, divide the actual cost by the estimate. A $30,000 estimate that became $36,000 is 1.2. Take the 10 latest and use the middle one, the median. Fewer than three deals gives no answer at all. The result is held between 0.5 and 2.</p>
<p>The median is there for the disaster house. We ran the function on three made-up deals, each estimated at $10,000, that came in at $11,000, $12,000 and $90,000. The factor is 1.2. An average would have said 3.8, held to the cap of 2, and one collapsed foundation would have doubled the brain's repairs figure on later deals.</p>
<p>Here is what that does to the same house for two accounts. The numbers come from the repository's test accounts and made-up sales, run through the brain's deal answer. The house is 1,200 square feet and built in 1925, which adds 15% to repairs. Both accounts use 70% and $40 a square foot, and neither takes a fee.</p>
<div class="scroll-x" role="region" aria-label="Table" tabindex="0">
<table>
  <tr><th></th><th>Account A</th><th>Account B</th></tr>
  <tr><td>Closed deals on record</td><td>4, about 18% over</td><td>2, too few to use</td></tr>
  <tr><td>Fixed-up value (low)</td><td>$151,000</td><td>$151,000</td></tr>
  <tr><td>Repairs</td><td>$64,500</td><td>$55,000</td></tr>
  <tr><td>Max offer</td><td>$41,200</td><td>$50,700</td></tr>
</table>
</div>
<p>The formula is the same in both columns. Only the repairs going into it differ, and Account A's answer says why: "Your last 4 repair bills ran 18% over our estimate." When we handed Account B's request Account A's memory by mistake, B still got $50,700.</p>
<p>That adjusted figure exists in the brain's deal answer, and no screen in the app asks for one today. On the deal screen, your track record appears as <a href="https://github.com/elijahiandrews/ares-app/blob/c533f38dbf6e2a754b94194f2f356b33fc81f071/apps/mobile/src/screens/DealScreen.tsx#L832-L841">one line</a> under the repairs, and the max offer above it does not move. You read the line and decide.</p>

<h2>Edge cases, and the guard for each</h2>
<div class="scroll-x" role="region" aria-label="Table" tabindex="0">
<table>
  <tr><th>Case</th><th>What the code does</th></tr>
  <tr><td>A standing order breaks a rule, such as texting sellers a price</td><td>Kept and shown, and <a href="https://github.com/elijahiandrews/ares-app/blob/c533f38dbf6e2a754b94194f2f356b33fc81f071/packages/rellm/src/memory.ts#L144-L149">left out of the active orders</a>. The screen marks it "not followed"</td></tr>
  <tr><td>You delete a memory, then the same deal is passed on again</td><td>It stays deleted. <a href="https://github.com/elijahiandrews/ares-app/blob/c533f38dbf6e2a754b94194f2f356b33fc81f071/supabase/migrations/0040_account_brain.sql#L21-L22">One memory per source row and kind</a>, deleted ones included</td></tr>
  <tr><td>You edit what a decision says</td><td>The words change. The saved facts behind it don't, so suggestions still count what happened</td></tr>
  <tr><td>A teammate approves an offer</td><td>It goes in the desk's memory, with a note of whose seat it came from</td></tr>
  <tr><td>The account is deleted</td><td>Its memories and closed-deal records go with it</td></tr>
</table>
</div>

<h2>What the tests prove, and what they don't</h2>
<p>We ran the repository's tests on the commit linked here, and all of them passed. The ones that cover this post:</p>
<ul>
  <li><a href="https://github.com/elijahiandrews/ares-app/blob/c533f38dbf6e2a754b94194f2f356b33fc81f071/packages/rellm/test/rellm.test.ts#L40-L45">"isolate drops other accounts' rows"</a> mixes two test accounts' memories and expects only one account's to survive.</li>
  <li><a href="https://github.com/elijahiandrews/ares-app/blob/c533f38dbf6e2a754b94194f2f356b33fc81f071/packages/rellm/bench/score.ts#L77-L112">A fixed set of account checks</a> sends whole requests through the brain with another account's memory loaded, and also checks that a suggestion leaves the buy box alone. <a href="https://github.com/elijahiandrews/ares-app/blob/c533f38dbf6e2a754b94194f2f356b33fc81f071/packages/rellm/test/rellm.test.ts#L9-L19">One test</a> fails if any of them fails.</li>
  <li><a href="https://github.com/elijahiandrews/ares-app/blob/c533f38dbf6e2a754b94194f2f356b33fc81f071/packages/rellm/test/rellm.test.ts#L21-L37">The calibration tests</a> check the three-deal minimum, the median and the cap at double.</li>
</ul>
<p>What they don't prove: those tests cover the brain, not the database rules. For this post we ran the memory migration on a throwaway PostgreSQL database with small stand-ins for the tables around it. A teammate saw the desk's memories, another account saw none, and a signed-in user could not add a row, change the facts or erase one. That was a check by hand. It is not a test that runs on every change, and it should be one.</p>

<h2>What it costs, and what it doesn't handle</h2>
<ul>
  <li><b>Remembered is not the same as obeyed.</b> Your standing orders are saved, shown and available to the brain. The agents' scheduled runs do not read them yet. "Never text after 7 PM" is a note today, not a switch.</li>
  <li><b>It matches words, not meaning.</b> "I never got the report" contains "never", so it is saved as an order. You can delete it.</li>
  <li><b>A pass has no reason attached.</b> Marking a deal dead counts as passing on it, even if the seller backed out.</li>
  <li><b>The size question is rounded.</b> If your largest approval is 1,350 square feet, the code counts passes above 1,350 and suggests 1,400. A 1,380-square-foot pass is counted too, and the question can still show after you set 1,400.</li>
  <li><b>Closed-deal records are checked as a block.</b> They carry no account id once loaded, so the third check keeps or drops them all together, by the account the load was made for.</li>
  <li><b>Deleting hides a memory; it does not erase the row.</b> The brain and the screen stop reading it. The closed-deal records are different: "Clear all" removes those for good.</li>
  <li><b>It reads the newest 500 memories.</b> Older ones stay in the table and stop counting.</li>
</ul>

<h2>Why this matters if you buy houses</h2>
<p>If your repairs keep running over, you should see that on the next deal, in a sentence, with the number of deals behind it. If you keep passing on the same ZIP code, software should ask whether you want it gone. And what you approve, pass on and pay should stay with your desk.</p>
<p>You can <a href="https://github.com/elijahiandrews/ares-app/blob/c533f38dbf6e2a754b94194f2f356b33fc81f071/apps/mobile/src/screens/Brain.tsx#L63-L91">read, edit, delete or clear</a> what the brain holds, on one screen in Settings. You still set the percentage and approve every max offer. Nothing is sent, signed or spent without your tap.</p>

<h2>Related reading</h2>
<ul>
  <li><a href="/blog/rules-before-the-model-guardrails-for-real-estate-ai">Rules Before the Model: Guardrails for Real Estate AI</a>: the rules a standing order is checked against.</li>
  <li><a href="/blog/the-approval-gate-behind-ai-real-estate-offers">The Approval Gate Behind AI Real Estate Offers</a>: what counts as an approved max offer.</li>
  <li><a href="/blog/how-to-calculate-max-allowable-offer">How to Calculate Your Maximum Allowable Offer (MAO) With the 70% Rule</a>: the formula in the table, worked by hand.</li>
</ul>
""",
    },
]
