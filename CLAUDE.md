# AcqDesk app

Type in an address, get the deal: what it's really worth, what to offer, and who will buy it.
For real estate investors and wholesalers. Detroit first (free county data), more markets later.

## Layout
- `packages/engine` — pure TypeScript: valuation from county sales, max offer, buyer ranking from deeds, data sources (`src/sources/detroit.ts`). All business math lives here, with tests.
- `apps/mobile` — Expo (React Native) app for iPhone, Android and web. Thin cockpit; no business math in the app.
- `supabase/migrations` — database schema. Every user table has row-level security.

## Rules
- The product and company name is "AcqDesk" (domain acqdesk.app, decided 2026-11-21). "A.R.E.S." is only an internal name for the agent network: no "powered by A.R.E.S." or other A.R.E.S. text in anything users see (decided 2026-11-28). No founder or personal names anywhere in code, copy, data or config.
- Logo (2026-11-28): green circle `#366948`, cream roof chevron `#F4F3EE`, silver door `#CACDD2`, on page background `#ECEBE6`. App icons are in `apps/mobile/assets`; `Wordmark` shows the mark plus "Acq" (ink) "Desk" (green).
- Built for thousands of users: nothing is hardcoded to one person, market defaults come from each user's onboarding, and every user table is scoped to its owner by row-level security.
- Every number shown to a user links back to the dated county sales behind it.
- No agent sends, signs or spends anything until the user taps yes.
- Text messages only to contacts who opted in; honor STOP. Recorded calls play a "this call is recorded" notice.
- Contracts and disclosures follow the user's state (onboarding `home_state`).
- Agents: Pricer, Offer, Matchmaker answer the search; Scout, Envoy, Logger, Auditor, Closer work deals. All eight are in the beta.
- Onboarding collects: name, email, phone (call listening), markets, strategy, buy box, state, optional buyer list.

## Commands
- `npm install` at the repo root (npm workspaces).
- `npm test` — engine tests (vitest).
- `npm run typecheck`
- App: `cd apps/mobile && npx expo start`. Use `npx expo install <pkg>` for app dependencies.

## Supabase
- Project: `ares-app`, ref `hnonwatsxxmhwypbjtzt`, region us-east-2 (Ohio). Created 2026-11-18.
- `supabase/migrations/0001_init.sql` is applied there (7 tables, row-level security on all).
- County answers are saved in `county_cache` (service role only). Lookup and Scout use a fresh copy first, ask the county with a 9–20 s limit, and fall back to the last good copy (`countyAsOf`) when it's slow or down. pg_cron job `warm-county-cache` refreshes sales for every user ZIP every 4 hours. The app falls back to the user's saved searches/deals if nothing else answers.
- Messages (`supabase/migrations/0008_messages.sql`, `0009_sms_lines.sql`; functions `messages`, `telnyx-hook`, `dialpad-hook`): each user's texting line is in `sms_lines`. Default provider is Telnyx on AcqDesk's own account: "Get my number" buys a local number (secret `TELNYX_API_KEY`; optional `TELNYX_PUBLIC_KEY`, `TELNYX_CAMPAIGN_ID`, and `TELNYX_MESSAGING_PROFILE_ID` — without it the profile named "AcqDesk" is used); inbound arrives at `telnyx-hook`, accepted if the Ed25519 signature checks out (when the public key is set) or the `?k=` token matches stored in `app_config` (key `telnyx_webhook_token`), and is routed by number. Users who already have Dialpad can connect their own key instead (stored server-side only in `dialpad_accounts`). Envoy drafts replies (Anthropic API if the `ANTHROPIC_API_KEY` secret is set, rules otherwise); the user approves every send. Blasts go only to `buyer_contacts.opted_in`; STOP opts out; cron job `sms-worker` sends queued texts every minute.
- Web hosting: the GitHub Actions `web` job deploys to Cloudflare Pages project `acqdesk` (acqdesk.app): the marketing page `apps/site/index.html` is served at `/`, and the Expo web app at `/app` (`apps/site/build.sh` renames the export's index.html to app.html and adds a `_redirects` rewrite). `/confirm` (`apps/site/confirm.html`) is where the sign-up email lands: it confirms the email with `verifyOtp(token_hash)`, signs the user in, and links to the dashboard. The email itself is `supabase/templates/confirm-signup.html`, pasted into Supabase → Authentication → Emails. The marketing page forwards signed-in visitors, `?d=` deal links and sign-in email links to `/app`. Meta pixel `1267893002564871` is on every page (PageView); `CompleteRegistration` fires on sign-up (or on /confirm), `Search` on each successful analysis (`apps/mobile/src/pixel.ts`, web only, no personal details). Marketing copy uses no invented users, ratings or reviews; phone mockups are labeled as samples. The web build when the `CLOUDFLARE_API_TOKEN` secret exists (account ID is in the workflow). The Expo deploy (ares-deal-desk.expo.app) and EAS updates keep running for the phone app.
- The older project named `ARES` (ref `yfqcmosdmurewxvstgso`) was paused over 400 days and can't be restored; don't use it.
