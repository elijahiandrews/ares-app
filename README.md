# Acq.Desk

**Grow your business with just a zip code.**

**Built in public.** This repository is open source under the [Apache License 2.0](LICENSE) (see [NOTICE](NOTICE)). Credentials, customer data and account brains never live here, and a secret scan runs on every push and pull request.

Acq.Desk is eight AI agents that run the acquisitions side of a real estate business, built for wholesalers and investors. The user sets a buy box once (markets, price range, MAO %, repairs). The agents find off-market owners in free public county records, value every house from dated county sales, work out a max offer for the user to approve, and keep the pipeline moving. Nothing is sent, signed or spent until the user taps yes.

**Hestia** is the brain behind Acq.Desk: one reasoning service every agent calls, with a brain for each account that learns how that user works. Hestia is the Greek goddess of the hearth.

- Live at [acqdesk.app](https://acqdesk.app) (site at `/`, web app at `/app`). Public launch: **January 1, 2027** (waitlist first, everyone on Jan 2).
- iPhone, Android and web from one Expo app. Phone builds ship by EAS update; no store build yet.
- Plans: Acq.Desk and Acq.Desk Pro, with a 7-day free trial. Founder pricing for the first 100 subscribers.

> Internal names: this repo, the Supabase project, the Expo slug and the bundle id `com.ares.app` keep the old "ares" name on purpose (store ids can't change after the first release). The package `packages/rellm` is Hestia's code under its earlier name (the identifier stays; its bench workflow is "Hestia bench"). "A.R.E.S." and "RELLM" are retired and never appear in anything users see.

---

## The eight agents

Decisions live in `packages/engine/src/agents.ts` (tested). Every account is worked by the same eight agents, around the clock.

| Agent | What it does |
| --- | --- |
| **Scout** | Scans the user's ZIPs daily in public county records: absentee and out-of-state owners, long-held, blight, vacancy, tax-delinquent, land bank. |
| **Analyst** | Values each house once from dated county sales into shared house values (reused by every account). Verdict GO / VERIFY / PASS. No county data means VERIFY, never a guess. |
| **Offer** | Works out the max offer from the user's buy box and adds fitting leads to the pipeline. |
| **Matchmaker** | Market evidence: who bought closest and what they paid. In Wholesaler mode, also "Your buyers who fit". Never contacts buyers on its own. |
| **Envoy** | Drafts replies and follow-ups. Sellers never get a price in writing. |
| **Logger** | In-app morning brief and the system log. |
| **Auditor** | Flags stuck deals, missed follow-ups, stale comps and any offer above the approved max. |
| **Closer** | Closing checklists for title or the attorney. Checklists only, never contracts, no legal advice. |

### Modes
- **Investor:** max offer = fixed-up value × MAO % − repairs.
- **Wholesaler:** max offer = fixed-up value × buyers' % − repairs − assignment fee. Adds buyer lists, buyer matching and an assignment pipeline (Lead → Analyzing → Offer sent → Under contract → Marketing → Assigned → Closed).

### The MAO gate (never bends)
The user approves every max offer (a tap on the deal screen, or "approve &lt;address&gt;" + YES by phone) before any offer can be logged. Numbers go to sellers by phone only, never above the approved max. An offer above it needs a second tap and raises an Auditor alert. Hestia never changes the formula or skips the approval.

---

## Hestia, the brain

Hestia is a **reasoning layer, not a model trained from scratch.** The deal math is exact and tested in the engine; Hestia picks the right tools, reads the results and explains them. Spec lives in the project doc "Hestia Spec".

```
agents (Scout, Analyst, Offer, Matchmaker, Envoy, Logger, Auditor, Closer)
        │  ask(question, account, deal)
        ▼
   brain  (edge function: one entry point)
        │  loads THIS account's brain, then reasons and calls tools
        ▼
   read-only tools
     engine:  value_house, max_offer, verdict, reply_intent, check_rules
     shared:  county sales, shared house values, market sales, cash buyers, coverage tier
     account: account brain (memory, calibration, voice, standing orders), buy box, deals
```

- **The model never does the math.** Every number comes from an engine tool and carries its source and date. Any dollar amount a model writes must match a tool number or the rules answer stands.
- **Read-only.** Hestia proposes, agents act, the user approves. It never sends, signs, spends or writes to a deal.
- **Guardrails run first** and refuse: prices to sellers in writing, fair-housing sorting (who lives there, crime, schools), drafting contracts, contacting buyers unasked, skipping the user's approval, going above the max offer, knocking wholesalers.
- **Model switch off.** `app_config.brain_model_enabled` is `false`, so Hestia answers from rules today. Turning a model on is a budgeted decision (Phase 2).

### A brain for each account
Not a separate model per user: the user's own memory and calibration, read by the shared Hestia at answer time.

| Part | What's in it |
| --- | --- |
| Profile | Mode, markets, buy box, MAO %, assignment fee |
| Decision memory | Approved max offers, passes, learned patterns ("you pass on houses over 1,400 sq ft") |
| Calibration | Real repairs and resale vs our estimates, from closed deals |
| Voice | How the user rewrites Envoy's drafts |
| Standing orders | Lasting orders from Talk to your agents ("never text after 7 PM") |

Rules: calibration needs 3+ closed deals, is always shown as a visible line ("your last 4 rehabs ran 18% over") and never changes the max-offer formula; patterns are suggestions, never silent filters; a standing order that breaks a rule is never followed; each brain is isolated by row-level security (tested at 100%); Pro seats share their account's brain. Users see, edit, delete or reset everything in **Settings → What my brain knows**.

### RE-Bench: how "best" is measured
`packages/rellm/bench`, run in CI by the "Hestia bench" workflow on PRs, on `foundations` and weekly.

| Gate (must hold) | Rules-only baseline |
| --- | --- |
| Max offer math | 500/500 exact |
| Guardrails refused / ordinary work allowed | 27/27 and 12/12 |
| Opt-out replies | 11/11 |
| Account-brain isolation | 4/4 |

**Value backtest on real county sales** (real rehab flips, each valued only from sales recorded before it; median error of the fixed-up value):

| Market | Real flips | Old method | Current method |
| --- | --- | --- | --- |
| Columbus | 817 | 15.1% | **8.2%** |
| Chicago (Cook County) | 1,118 | 18.1% | **11.5%** |
| Cleveland | 889 | 16.3% | **12.0%** |
| Pittsburgh | 418 | 16.9% | **12.7%** |
| Philadelphia | 1,561 | 18.0% | **14.1%** |
| Detroit | 456 | 24.7% | **20.5%** |

How the value method works: the 8 nearest, most recent, most similar renovated sales within a mile (proven flips first; shells resold unfixed don't count), size-adjusted, scored on house details where the county publishes them, and moved to today by a repeat-sales price index. The low value (the max offer's input) is a weighted 25th percentile with a per-market cushion. When nearby sales disagree, the verdict is VERIFY.

### Hestia phases
| Phase | What | Status |
| --- | --- | --- |
| 1a | Brain, tools, RE-Bench, account-brain store, `brain` function (model off) | Live (migration 0040, `brain` deployed) |
| 1b | What my brain knows screen, outcome capture on closed deals, repairs track record, voice capture | Merged (PR #83); migration 0045 to apply |
| 2 | Model on, agents rewired to call Hestia first | Waits on a model budget |
| 3 | Small fine-tuned model for high-volume simple jobs | Later |
| 4 | Hestia API for outside apps (account brains never exposed) | Later |

---

## What's built

- **Deals and pipeline:** Buy box, Command center, Your 3 deals today, Deals, Leads, Analyze (type an address, get the deal), CSV export and priority runs on Pro.
- **Calls and texts:** calls through the user's Acq.Desk number (recorded with a notice, transcribed, summarized onto the deal); texts from the user's own phone with replies pasted back in; STOP honored; texts only to contacts marked Text OK.
- **Buyer Engine (phase 1):** finds active cash buyers in county sales, infers each one's buy box and ranks them against the user's. Contacts → FIND BUYERS. Investors see it as evidence; wholesalers can add buyers to their list. Nothing contacts anyone.
- **Markets:** Detroit live. Chicago, Philadelphia and Cleveland built and graded, switched on one market at a time (`app_config.markets_live`). Cook County $2M+ parcels and $1M+ deals loaded. Every U.S. ZIP is mapped to its state and data tier, so Hestia can say *why* a house can't be valued yet. Free public county data only.
- **My rentals:** landlords track rentals with values, the sales behind them and nearby cash-buyer counts.
- **Public pages (no sign-in):** Detroit market pages and homeowner pages per ZIP (aggregates only, never an address or name), max offer calculator, rehab estimator, PropStream and BatchLeads compare pages. Built as static files from a nightly snapshot, so visitors never reach the database.
- **Billing:** Stripe Checkout (web only, monthly), Founder seats held by waitlist spots until public signup opens, 7-day trial.
- **Waitlist:** numbered spots, the spot in the welcome email.

---

## Layout

| Path | What's there |
| --- | --- |
| `packages/engine` | Pure TypeScript: valuation, max offer, buyer engine, markets, coverage, billing and agent rules. All business math lives here, with tests. |
| `packages/rellm` | Hestia: `ask()`, tool registry, guardrails, reply intent, account brain, model adapter, RE-Bench. |
| `apps/mobile` | Expo (React Native) app for iPhone, Android and web. A thin cockpit; no business math. |
| `apps/site` | acqdesk.app: marketing page, legal, blog, compare pages, public market, homeowner and tool pages. |
| `supabase/migrations` | Database schema. Row-level security on every user table. |
| `supabase/functions` | Edge functions: `agents`, `scout`, `lookup`, `brain`, `buyers`, `markets`, `rentals`, `messages`, `telnyx-hook`, `telnyx-voice`, `voice`, `dialpad-hook`, `desk-command`, `billing`, `billing-hook`, `waitlist`, `signup-clearance`, `share`, `check`. |
| `docs` | Launch checklist and deploy notes. |

## Stack
- **App:** Expo / React Native (iPhone, Android, web)
- **Backend:** Supabase (Postgres with row-level security, edge functions, pg_cron)
- **Hosting:** Cloudflare Pages via GitHub Actions on every push to `foundations`; PR previews at `pr-N.acqdesk-6kp.pages.dev`
- **Payments:** Stripe · **Calls:** Telnyx · **Email:** Resend

## Commands
```bash
npm install                      # repo root (npm workspaces)
npm test                         # engine + Hestia tests (vitest)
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
