# Deploys

Production (acqdesk.app and the Expo preview) deploys from the `foundations` branch. `main` may only hold a README. Do not push straight to `foundations`. Open a pull request.

## What the workflow does

`.github/workflows/preview.yml`:

- Job `test` runs `npm test` and `npm run typecheck` on every push to `foundations` or `main`, and on every pull request. Production jobs wait for it.
- Jobs `update` and `web` publish to Expo and to the Cloudflare Pages **production** branch only when the event is not a pull request.
- Job `preview` publishes a pull request to a Pages branch named `pr-<number>`. The URL is on `*.pages.dev`, not acqdesk.app. It runs only when the `CLOUDFLARE_API_TOKEN` secret is available to that pull request (pull requests from forks do not get secrets).

## Settings this repo cannot change

In GitHub → Settings, for this repository:

1. **General → Default branch:** set it to `foundations` until `main` actually contains the app. Merging the app into `main` and switching the default branch is a later decision. The workflow already builds `main` if something is pushed there, but production today is `foundations`.
2. **Rules → Branch ruleset** on `foundations`: require the status check named `test` before merging. Also require a pull request. The workflow file cannot turn that on.
3. **Actions → General:** allow GitHub Actions to create pull request previews. The Cloudflare token must be a repository secret (`CLOUDFLARE_API_TOKEN`), which already deploys production.

Leaked-password protection is a Supabase Auth setting, not a migration: Authentication → Providers → Email → **Leaked password protection** (HaveIBeenPwned). Turn it on.

Turnstile, after you create a widget for acqdesk.app:

- Put the site key in `apps/site/config.js` as `turnstileSiteKey` and deploy the site.
- Set the Edge Function secret `TURNSTILE_SECRET_KEY` and redeploy `waitlist`. Until the secret is set, the form does not require a token. The function still rate-limits once migration `0024` is applied (8 joins per IP per hour).

Google Analytics 4 and the X pixel stay off until `gaMeasurementId` and `xPixelId` in `apps/site/config.js` are filled in. Those are public ids, not secrets.
