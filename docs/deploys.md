# Deploys

Production (acqdesk.app and the Expo preview) deploys from the `foundations` branch. `main` may only hold a README. Do not push straight to `foundations`. Open a pull request.

## What the workflow does

`.github/workflows/preview.yml`:

- Job `test` runs `npm test` and `npm run typecheck` on every push to `foundations` or `main`, and on every pull request. Production jobs wait for it.
- Jobs `update` and `web` publish to Expo and to the Cloudflare Pages **production** branch only when the event is not a pull request.
- Job `preview` publishes a pull request to a Pages branch named `pr-<number>`. The URL is on `*.pages.dev`, not acqdesk.app. It runs only when the `CLOUDFLARE_API_TOKEN` secret is available to that pull request (pull requests from forks do not get secrets).

## Guards (Operating Rules checked by CI)

`.github/workflows/guards.yml` runs `tools/guards` (see its README): migration numbers and fresh function bundles on every PR (job `files`), and live Supabase against `foundations` on every push, nightly and by hand (job `drift`, needs the repository secret `SUPABASE_ACCESS_TOKEN`). Before deploying a function or applying a migration from a chat session, run `node tools/guards/predeploy.mjs <function>`.

Deploying through the Supabase MCP (which takes file contents inline): instead of pasting an 80 KB bundle, deploy a one-line `index.js` that imports this repo's committed bundle at a full commit hash, e.g. `import "https://raw.githubusercontent.com/elijahiandrews/ares-app/<40-hex commit>/supabase/functions/<slug>/index.js";` (the repo is public). Check first that the file at that URL is byte-identical to a fresh `npm run build:functions` at that commit. The drift check resolves such a pinned import and compares the file it points to. Only full hashes of this repo count; a branch name or another repo is compared as-is and fails.

## Settings this repo cannot change

In GitHub → Settings, for this repository:

1. **General → Default branch:** set it to `foundations` until `main` actually contains the app. Merging the app into `main` and switching the default branch is a later decision. The workflow already builds `main` if something is pushed there, but production today is `foundations`.
2. **Rules → Branch ruleset** on `foundations`: require the status checks named `test` and `files` (workflow Guards) before merging. Also require a pull request. The workflow file cannot turn that on.
3. **Actions → General:** allow GitHub Actions to create pull request previews. The Cloudflare token must be a repository secret (`CLOUDFLARE_API_TOKEN`), which already deploys production.

Leaked-password protection is a Supabase Auth setting, not a migration: Authentication → Providers → Email → **Leaked password protection** (HaveIBeenPwned). Turn it on.

Turnstile (widget site key `0x4AAAAAAGfCsmXTlUsW8Yoi`, already in `apps/site/config.js` and `apps/mobile/src/screens/Auth.tsx`):

- One server check for every form: `supabase/functions/_shared/turnstile.ts` (tested in `packages/engine/test/turnstile.test.ts`). It rejects missing tokens and tokens over 2048 characters, calls siteverify with an 8 s timeout and fails closed on any error, and requires `success`, the matching `action` and a hostname of `acqdesk.app` or `www.acqdesk.app`.
- Actions: `waitlist` (homepage and popup waitlist forms, and the email unlock on the address check and market pages), `check` (the address value check), `signup` (web app signup). Page and server must use the same name.
- Extra hostnames (a staging host, say) go in the comma-separated secret `TURNSTILE_EXTRA_HOSTNAMES`. `localhost` is always refused. PR previews on `*.acqdesk-6kp.pages.dev` will fail the check once the secret is set unless the widget allows that host and it is added here.
- Turning it on: set the Edge Function secret `TURNSTILE_SECRET_KEY` (from the widget in the Cloudflare dashboard → Turnstile; never paste it in chat), then deploy `waitlist`, `check` and `signup-clearance` from a branch that has this change and the site build that sends the actions. Until the secret is set, forms don't require a token. Signup only requires the clearance once `app_config.signup_turnstile` = 'true'.
- Check: one form submit succeeds; sending the same token again is refused (Cloudflare answers `timeout-or-duplicate`).

Google Analytics 4 and the X pixel stay off until `gaMeasurementId` and `xPixelId` in `apps/site/config.js` are filled in. Those are public ids, not secrets.
