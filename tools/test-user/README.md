# The AI test user

A made-up wholesaler who gets a full desk and 60 days to close deals in a made-up town. Use it before a release to see where a real customer gets stuck between "here's a lead" and "title wired the fee".

- `world.ts`: the town (Port Ellery, MI). 7,200 invented houses, two years of invented county sales, 48 buyers, and owners who each have a hidden wish to sell and a hidden lowest price.
- `game.ts`: two commands. `desk` answers with AcqDesk's own engine (values, max offers, verdicts, scripts, emails, reminders, checklists). `life` is everything outside the app: calls, doors, letters, walkthroughs, title, buyers, money and time.
- `cli.ts`: one command per call, saved between calls, with a log of everything typed and answered.
- `many.ts`: a plain rule-following user in many towns, to tell luck from the product, with one thing changed at a time.

## Run it
```
TEST_USER_DIR=/tmp/desk npx tsx tools/test-user/cli.ts new 7
TEST_USER_DIR=/tmp/desk npx tsx tools/test-user/cli.ts desk help
npx tsx tools/test-user/many.ts 30        # 30 towns, every variant
npx tsx tools/test-user/many.ts 30 0,1    # only the first two variants
```
For an AI user, give an agent only the `desk` and `life` commands and a character. It must not read this folder or the saved file, or it learns the hidden prices. Check its log afterwards.

## What is real and what is a guess
Real: every number, script, email, reminder and checklist line comes from `packages/engine`, called the way the `agents` function and the deal screen call it.

Set to match AcqDesk's own Detroit records (read Dec 30, 2026):

| | Detroit | Town |
| --- | --- | --- |
| Typical miss of the fixed-up value | 20% | 18.5% |
| Houses with a max offer above $0 (wholesaler, $60 a sq ft, $10,000 fee) | 22% | 24% |
| What companies pay, share of our low value (middle half) | 0.37 to 0.73 | 0.35 to 0.66 |
| Company purchases at or under our max offer (no fee) at $60 / $40 / $25 a sq ft | 2% / 7% / 28% | 1% / 10% / 32% |

Guesses, all in `ASSUME` in `world.ts`: how many owners would sell, how often a phone number turns up and is right, how many are on the Do Not Call registry, who answers, letter replies, competitors, title trouble. **Fees and deal counts from a run are not a forecast and never go in marketing.** Compare runs with each other.

Not tested by `cli.ts`: the screens, the database, the edge functions, texting, billing, and real people.

## Through the real app
`app-up.sh` starts a private copy of AcqDesk on this machine: the built web app, the real function bundles and every migration on a throwaway Postgres, with the town in place of the city's records and its own clock. Nothing leaves 127.0.0.1, and nothing can reach the live database: the live address is swapped when files are served, and any outside call is refused and logged in `server.log`.

- `app-server.mts`: the server (the part of PostgREST, sign-in and the schedules the app needs). A query it doesn't know fails loudly as `DBERR`.
- `app-db.sql`, `app-seed.mts`: the hosted pieces the migrations expect, then the town and one made-up comped account.
- `browser.py`, `app-cli.py`: Chrome, driven one command at a time (`look`, `click 7`, `type 5 text`, `photo`).
- `outside.mts`: the `life` half, by address. It reads the app's database only to see which deals were dropped.

`REPO=<another checkout> SITE=<its build>` runs that version instead, which is how a fix is compared with today's app on the same night. Not covered: map pictures, real texting and calling, payments, uploads being kept, live updates between tabs, and the installed phone app. ZIPs 48291 to 48293 read as Detroit in some places; that is the town, not a bug.

## First run (Dec 30, 2026)
One AI user in town 7 and the rule-following user in 40 towns: `claude/Test User.md` in the project docs. The AI user played an earlier build of the desk. Since then: a dead deal's follow-ups all close overnight, the deal shows how repairs add up, and owners' numbers no longer repeat by accident. None of these changes who sells or for how much.
