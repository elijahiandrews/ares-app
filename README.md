# Acq.Desk

**Leads. Buyers. Agents. Deals.**

**Built in public.** This repository is open source under the [Apache License 2.0](LICENSE) (see [NOTICE](NOTICE)). Credentials, customer data and account brains never live here, and a secret scan runs on every push and pull request.

Acq.Desk is real estate software for wholesalers, investors and people buying a home to live in. Eight agents find off-market owners in free public county records, value houses from dated county sales, work out a max offer for the user to approve, and keep the pipeline moving. Nothing is sent, signed or spent until the user taps yes.

**Yasuke** is the brain behind Acq.Desk: one reasoning service built for every agent to call, with a brain for each account that learns how that user works. The name is from Yasuke, the African warrior who served Oda Nobunaga in Japan in the 1580s.

- Live at [acqdesk.app](https://acqdesk.app). Checkout opens **January 1, 2027** for the waitlist and January 2 for everyone.
- iPhone, Android and web from one Expo app. Phone builds ship by EAS update; no store build yet.

| Plan | Price | For |
| --- | --- | --- |
| **Starter** | $50 a month, 3-month minimum | One person buying a home: 7 address checks a day, 3 ZIP codes, Scout, the morning brief and closing checklists |
| **Pro** | $150 a month ($100 Founder price for the first 100 subscribers, while they stay subscribed) | Investors and wholesalers: all eight agents, no cap on ZIP codes, address checks or saved deals |
| **Ultra** | $450 a month | Teams: everything in Pro, plus 5 seats, bulk analyze, buyer intros, priority agent runs and CSV export |

Every plan starts with a 7-day free trial, one per account.

## Status (checked December 26, 2026)

| Part | Status |
| --- | --- |
| House values | Detroit: the agents value houses on their own every day. Chicago, Philadelphia and Cleveland: any house can be valued when the user looks it up. Everywhere else: no value, only what the county publishes. |
| Off-market leads | Detroit; DeKalb County, Georgia; Florida (homes worth $750,000 and up); Cook County, Illinois (homes worth $2 million and up) |
| County records on file | 3.7 million properties and 1.2 million sales, from 145 counties in 36 states. Current counts: [stats.json](https://acqdesk.app/stats.json). Most of these records don't feed a value yet. |
| Agents | Live, on tested rules |
| Yasuke's AI model | Built, switched off |
| Yasuke answering about the user's own deals | Merged, not deployed |
| Sending buyer intros from a connected Gmail | Merged, not deployed; the user's own mail app sends them today |
| Agent lesson files (a run learns from its last failures) | Merged, not deployed |
| Yasuke market pages (`apps/hestia`) | Merged, not linked from the site; their server function isn't deployed |

> Internal names: this repo, the Supabase project, the Expo slug and the bundle id `com.ares.app` keep the old "ares" name on purpose (store ids can't change after the first release). The package `packages/rellm` is Yasuke's code under its earlier name (the identifier stays; its bench workflow is "Hestia bench"). "A.R.E.S.", "RELLM" and "Hestia" are retired and never appear in anything users see.

---

## The eight agents

Decisions live in `packages/engine/src/agents.ts` (tested). They follow rules, not a language model. Pro and Ultra run all eight; Starter runs Scout, the morning brief and closing checklists.

| Agent | What it does |
| --- | --- |
| **Scout** | Scans the user's ZIPs daily in public county records for signs an owner may sell, such as absentee or out-of-state owners, long-held houses, blight and vacancy. What it can see depends on what each county publishes. |
| **Analyst** | Values each house once from dated county sales into shared house values (reused by every account). Verdict GO / VERIFY / PASS. No county data means VERIFY, never a guess. |
| **Offer** | Works out the max offer from the user's buy box and adds fitting leads to the pipeline. |
| **Matchmaker** | Market evidence: who bought closest and what they paid. In Wholesaler mode, also "Your buyers who fit". Never contacts buyers on its own. |
| **Envoy** | Drafts replies and follow-ups. Sellers never get a price in writing. |
| **Logger** | In-app morning brief and the system log. |
| **Auditor** | Flags stuck deals, missed follow-ups, stale comps and any offer above the approved max. |
| **Closer** | Closing checklists for title or the attorney. Checklists only, never contracts, no legal advice. |

### Versions
One app, three versions. `packages/engine/src/appMode.ts` decides what each one shows.
- **Investor:** max offer = fixed-up value × MAO % − repairs.
- **Wholesaler:** max offer = fixed-up value × buyers' % − repairs − assignment fee. Adds buyer lists, buyer matching and an assignment pipeline (Lead → Analyzing → Offer sent → Under contract → Marketing → Assigned → Closed).
- **Homebuyer:** an offer range from 90% to 100% of the home's fair value, never above the buyer's budget.

### The MAO gate (never bends)
The user approves every max offer (a tap on the deal screen, or "approve &lt;address&gt;" + YES by phone) before any offer can be logged. Numbers go to sellers by phone only, never above the approved max. An offer above it needs a second tap and raises an Auditor alert. Yasuke never changes the formula or skips the approval.

---

## Yasuke, the brain

Yasuke is a **reasoning layer, not a model trained from scratch.** The deal math is exact and tested in the engine; Yasuke picks the right tools, reads the results and explains them.

```
agents (Scout, Analyst, Offer, Matchmaker, Envoy, Logger, Auditor, Closer)
        │  ask(question, account, deal)
        ▼
   brain  (edge function: one entry point)
        │  loads THIS account's brain, then reasons and calls tools
        ▼
   tools
     engine:  value_house, max_offer, verdict, deal_principles, reply_intent, check_rules
     shared:  county sales, shared house values, market sales, cash buyers, coverage tier
     account: account brain (memory, calibration, voice, standing orders), buy box
     desk:    my_deals, deal_detail, call_sheet, find_buyers, act   (merged, not deployed)
```

- **The model never does the math.** Every number comes from an engine tool and carries its source and date. Any dollar amount a model writes must match a tool number or the rules answer stands.
- **Yasuke proposes, the user approves.** It never sends, signs, spends or contacts anyone. With `act` it can save a reminder or a note or run the agents; approving a max offer or passing on a deal waits for the user's yes.
- **Guardrails run first** and refuse: prices to sellers in writing, fair-housing sorting (who lives there, crime, schools), drafting contracts, contacting buyers unasked, skipping the user's approval, going above the max offer, knocking wholesalers.
- **Model switch off.** `app_config.brain_model_enabled` is `false`, so Yasuke answers from rules today. Turning a model on is a budgeted decision.

### A brain for each account
Not a separate model per user: the user's own memory and calibration, read by the shared Yasuke at answer time.

| Part | What's in it |
| --- | --- |
| Profile | Mode, markets, buy box, MAO %, assignment fee |
| Decision memory | Approved max offers, passes, learned patterns ("you pass on houses over 1,400 sq ft") |
| Calibration | Real repairs and resale vs our estimates, from closed deals |
| Voice | How the user rewrites Envoy's drafts |
| Standing orders | Lasting orders from Talk to your agents ("never text after 7 PM") |

Rules: calibration needs 3+ closed deals, is always shown as a visible line ("your last 4 rehabs ran 18% over") and never changes the max-offer formula; patterns are suggestions, never silent filters; a standing order that breaks a rule is never followed; each brain is isolated by row-level security (tested in the bench below); Ultra seats share their account's brain. Users see, edit, delete or reset everything in **Settings → What my brain knows**.

### RE-Bench: how "best" is measured
`packages/rellm/bench`, run in CI by the "Hestia bench" workflow on PRs, on `foundations` and weekly.

| Gate (must hold) | Rules-only baseline |
| --- | --- |
| Max offer math | 500/500 exact |
| Guardrails refused / ordinary work allowed | 27/27 and 12/12 |
| Opt-out replies | 11/11 |
| Account-brain isolation | 6/6 |

**Value backtest on real county sales** (real rehab flips, each valued only from sales recorded before it; median error of the fixed-up value). Recorded December 16, 2026; the workflow is scheduled to rerun it weekly. Columbus and Pittsburgh are graded here but not switched on in the app:

| Market | Real flips | Old method | Current method |
| --- | --- | --- | --- |
| Columbus | 817 | 15.1% | **8.2%** |
| Chicago (Cook County) | 1,118 | 18.1% | **11.5%** |
| Cleveland | 889 | 16.3% | **12.0%** |
| Pittsburgh | 418 | 16.9% | **12.7%** |
| Philadelphia | 1,561 | 18.0% | **14.1%** |
| Detroit | 456 | 24.7% | **20.5%** |

How the value method works: the 8 nearest, most recent, most similar renovated sales within a mile (proven flips first; shells resold unfixed don't count), size-adjusted, scored on house details where the county publishes them, and moved to today by a repeat-sales price index. The low value (the max offer's input) is a weighted 25th percentile with a per-market cushion. When nearby sales disagree, the verdict is VERIFY.

### Next for Yasuke

| Step | Status |
| --- | --- |
| Brain, tools, bench and a store for each account | Live, model off |
| "What my brain knows" screen, outcomes on closed deals, repairs track record | Live |
| Model on, agents ask Yasuke first | Waits on a model budget |
| A small fine-tuned model for simple, high-volume jobs | Later |
| Yasuke API for outside apps (account brains never exposed) | Later |

---

## What's built

- **Deals and pipeline:** Buy box, Command center, Your 3 deals today, Deals, Leads, Analyze (type an address, get the deal). Ultra adds bulk analyze (up to 500 addresses a list), CSV export and priority runs.
- **Calls and texts:** calls through the user's Acq.Desk number, which needs a verified Telnyx account for outgoing calls (recorded with a notice, transcribed, summarized onto the deal); texts from the user's own phone with replies pasted back in; STOP honored; texts only to contacts marked Text OK.
- **Buyer Engine:** finds active cash buyers in county deeds, infers what each one buys and ranks them against the user's houses. Covers Detroit, plus Chicago homes sold for $1 million or more. Investors see it as evidence; wholesalers can add buyers to their list and, on Ultra, send intros they approve first.
- **Markets:** a new market is graded on real sales before it is switched on (`app_config.markets_live`). Every U.S. ZIP is mapped to its state and data tier, so the app can say *why* a house can't be valued yet. Free public county data only.
- **My rentals:** landlords track rentals with values, the sales behind them and nearby cash-buyer counts.
- **Public pages (no sign-in):** Detroit market pages and homeowner pages per ZIP (aggregates only, never an address or name), max offer calculator, rehab estimator, a free house check, wholesaling laws by state, and a blog. The market pages are built as static files from a nightly snapshot, so visitors never reach the database.
- **Billing:** Stripe Checkout (web only, monthly), Founder seats held by waitlist spots until public signup opens, 7-day trial, pause for up to 3 months.
- **Waitlist:** numbered spots, the spot in the welcome email.

---

## Layout

| Path | What's there |
| --- | --- |
| `packages/engine` | Pure TypeScript: valuation, max offer, buyer engine, markets, coverage, billing and agent rules. All business math lives here, with tests. |
| `packages/rellm` | Yasuke: `ask()`, tool registry, guardrails, reply intent, account brain, model adapter, RE-Bench. |
| `apps/mobile` | Expo (React Native) app for iPhone, Android and web. A thin cockpit; no business math. |
| `apps/site` | acqdesk.app: marketing page, pricing, legal, blog, public market, homeowner and tool pages. |
| `apps/hestia` | Yasuke market pages for owners, cash buyers and lenders. Not linked from the site; see Status. |
| `supabase/migrations` | Database schema. Row-level security on every user table. |
| `supabase/functions` | Edge functions: `agents`, `scout`, `lookup`, `brain`, `buyers`, `markets`, `rentals`, `messages`, `telnyx-hook`, `telnyx-voice`, `voice`, `dialpad-hook`, `desk-command`, `billing`, `billing-hook`, `waitlist`, `signup-clearance`, `share`, `check`. In the repo but not deployed: `gmail`, `hestia`. |
| `tools` | Repo guards, market page builder, site stats and demo video recorder. |
| `docs` | Launch checklist and deploy notes. |

## Stack
- **App:** Expo / React Native (iPhone, Android, web)
- **Backend:** Supabase (Postgres with row-level security, edge functions, pg_cron)
- **Hosting:** Cloudflare Pages via GitHub Actions on every push to `foundations`; PR previews at `pr-N.acqdesk-6kp.pages.dev`
- **Payments:** Stripe · **Calls:** Telnyx · **Email:** Resend

## Commands
```bash
npm install                      # repo root (npm workspaces)
npm test                         # engine + Yasuke tests (vitest)
npm run typecheck
npm run build:functions          # bundle every edge function
npm run bench -w @ares/rellm     # RE-Bench, synthetic
npm run bench:live -w @ares/rellm  # adds the value backtest on real county sales
cd apps/mobile && npx expo start # run the app
```

## Ground rules
- Every number a user sees links back to the dated county sales behind it.
- No agent sends, signs or spends anything until the user taps yes.
- Built for thousands of users: nothing hardcoded to one person; every user table scoped by row-level security.
- Fair housing: property and price data only, never demographics or neighborhood "quality".
- Wholesalers are customers. Nothing knocks them.
- Free public county data only.

Developer notes, the full history of each feature and the rules for agents working in this repo are in [`CLAUDE.md`](CLAUDE.md).
