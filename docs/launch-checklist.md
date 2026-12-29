# Launch checklist for Sage

**Update, 2026-12-28:** every plan sold has a yearly price at the same rate as monthly: `home_annual` ($600), `standard_annual` ($1,800), `founder_annual` ($1,200), `desk_pro_annual` ($5,400). Checkout sells both, and `ready` needs all eight prices. Where the notes below say monthly only, or that annual prices do not exist, this replaces them. In the portals, a switch from yearly to monthly must wait for the end of the paid year, and Stripe's own pause must be off: a pause over a yearly renewal voids the whole year.

The repo does not create Stripe products, send mail, or change Cloudflare DNS. Prices already in Stripe: `founder_monthly` ($100/month, Founder on Desk), `standard_monthly` ($150/month, Desk), `custom_annual` ($3,000/year until it is replaced). Checkout sells monthly prices only. After the plan PRs are reviewed, create `home_monthly` ($10), `starter_monthly` ($49) and `desk_pro_monthly` ($300), and replace `custom_annual` so the charge matches the "from $6,000/yr" page. Do not create those prices before review. Health stays ready without the new keys.

**Annual Standard was dropped.** The old app offered a "10 months for the price of 12" annual plan. Stripe has no `standard_annual` price, and Founder is monthly only (there is no `founder_annual` price in live). Inventing a $1,490 Standard annual plan would advertise a price that Checkout cannot charge. Custom is the annual plan, sold from the pricing section ("Talk to us") into `custom_requests`, not through Checkout.

Apply database changes from the repo only. Do not paste these migrations by hand into a second copy. `supabase db push` (or the Supabase migration UI against the files in `supabase/migrations`) is the path. This list does not run them.

## 1. Database

Apply `supabase/migrations/0023_launch_access.sql` to project `ares-app` (`hnonwatsxxmhwypbjtzt`).

That migration:

- Sets `app_config.signup_requires_waitlist` to `true` if the row is missing. While it is `true`, and before `billing_public_open_at` (2027-01-02 06:00 UTC, which is January 2, 2027 00:00 Central), a **new** account must use an email already on `waitlist` or `signup_invites`. Sign-in for accounts that already exist is unchanged.
- Adds the waitlist unsubscribe token and the custom-plan request table.
- Stamps `closed_at` from `updated_at` on closed deals that never got a close time.

To invite someone who is not on the waitlist:

```sql
insert into public.signup_invites (email, note) values ('person@example.com', 'why');
```

To turn the signup gate off (open signup for everyone):

```sql
update public.app_config set value = 'false', updated_at = now() where key = 'signup_requires_waitlist';
```

## 2. Live Stripe webhook

There is no live webhook yet. Sandbox already has one. Create the live endpoint in the Stripe Dashboard with **live mode** on (test mode off).

- Endpoint URL: `https://hnonwatsxxmhwypbjtzt.supabase.co/functions/v1/billing-hook`
- Events, the same seven the handler reads:
  1. `checkout.session.completed`
  2. `checkout.session.expired`
  3. `customer.subscription.created`
  4. `customer.subscription.updated`
  5. `customer.subscription.deleted`
  6. `invoice.paid`
  7. `invoice.payment_failed`
- Deploy `billing-hook` with JWT verification **off**. Stripe does not send a Supabase token. The function checks `Stripe-Signature` with `STRIPE_WEBHOOK_SECRET`.

```bash
supabase functions deploy billing-hook --no-verify-jwt --project-ref hnonwatsxxmhwypbjtzt
```

Secrets (Supabase → Edge Functions → Secrets, or the CLI). Use the **live** values. Do not commit them.

| Secret | What to put |
| --- | --- |
| `STRIPE_SECRET_KEY` | Live restricted key (`rk_live_...`) or secret key (`sk_live_...`). The health check accepts either. |
| `STRIPE_WEBHOOK_SECRET` | The `whsec_...` signing secret of the **live** endpoint above. The sandbox secret will not verify live events. |
| `STRIPE_PORTAL_FOUNDER` | Live Customer Portal configuration id (`bpc_...`) that offers **only** the Founder monthly price. Allow cancel, update the card, and see invoices. Do not offer an annual price or a switch to Standard. |
| `STRIPE_PORTAL_STANDARD` | Live portal configuration id that offers **only** the Standard monthly price. Same limits. Do not offer an annual price or a switch to Founder. |
| `STRIPE_MANAGED_PAYMENTS` | Leave unset (Managed Payments stays on). Set to `off` only to opt out. |
| `SITE_URL` | Optional. Defaults to `https://acqdesk.app`. |
| `RESEND_API_KEY` | From Resend, after the domain verifies. See section 3. |

The old portal setups were described as monthly ↔ annual switches inside one tier. Those annual prices do not exist. If a portal still lists an annual price, a customer who picks it will fail. Edit the two live portal configurations so each one contains only its monthly price.

Health check, after the secrets are set (the cron token is `app_config.cron_token`; do not paste it into git):

```bash
curl -s -X POST https://hnonwatsxxmhwypbjtzt.supabase.co/functions/v1/billing \
  -H "content-type: application/json" \
  -H "x-cron-key: THE_CRON_TOKEN" \
  -d '{"action":"health"}'
```

`ready` should be true when `founder_monthly` and `standard_monthly` are found. `home_monthly`, `starter_monthly`, `desk_pro_monthly` and `custom_annual` are reported and a missing one does not mark checkout unready.

Also deploy the updated `billing` function (JWT verification stays **on** for that one) and the waitlist function:

```bash
supabase functions deploy billing --project-ref hnonwatsxxmhwypbjtzt
supabase functions deploy waitlist --no-verify-jwt --project-ref hnonwatsxxmhwypbjtzt
```

`waitlist` is public on purpose, same as `join_waitlist`. JWT off is what lets a mail client's one-click unsubscribe POST without a Supabase token. The human link on `/unsubscribe` uses the database function and works even if you forget `--no-verify-jwt`. Joining the list from the site also falls back to `join_waitlist` if the function is not deployed yet, but then no email is sent.

## 3. Resend and DNS

The site has no mailer until `RESEND_API_KEY` is set. Joining the waitlist still saves the row.

1. In Resend, add the domain **acqdesk.app** (the root, so the from-address can be `hello@acqdesk.app`). Pick the US East region unless you have a reason not to. Supabase is in Ohio; Resend's matching region host is `us-east-1`.
2. Open that domain's **Records** tab and add **exactly** the records it shows. Do not invent a DKIM key. The public key is unique to the domain Resend created.

What that tab usually shows, for a domain created before August 2026:

| Type | Name (Cloudflare) | Value |
| --- | --- | --- |
| TXT | `resend._domainkey` | The full `p=...` value from Resend. One line, no extra quotes, not truncated. |
| MX | `send` | Priority **10**, host `feedback-smtp.us-east-1.amazonses.com` (use the host Resend shows if the region differs). |
| TXT | `send` | `v=spf1 include:amazonses.com ~all` |

Domains created after August 2026 may show **CNAME** records for `send` and `rsend` instead of the MX and TXT pair. Add both, **DNS only** (grey cloud). A CNAME cannot share a name with any other record.

SPF for sending lives on `send.acqdesk.app`, not on the apex. The apex already has an SPF record for Cloudflare Email Routing, and a name can have only one SPF record.

- Do **not** add a second TXT on `@` that starts with `v=spf1`.
- Do **not** replace the apex SPF with `include:amazonses.com`. That would break Cloudflare Email Routing.
- Leave the existing apex SPF as it is (Cloudflare's record, typically `v=spf1 include:_spf.mx.cloudflare.net ~all`).

DMARC is already `p=reject`. Leave it. Once the Resend DKIM TXT is published, mail from `hello@acqdesk.app` aligns on DKIM and passes DMARC. Do not set `p=none`. If you want aggregate reports, you may add `rua=mailto:hello@acqdesk.app` to the existing DMARC TXT without changing `p=reject`.

Send a test only after Resend shows the domain as verified. Until DKIM is in DNS, `p=reject` will reject the message.

Set the secret, then redeploy `waitlist` if it was deployed before the secret existed:

```bash
supabase secrets set RESEND_API_KEY=re_your_key --project-ref hnonwatsxxmhwypbjtzt
```

The from-address in code is `Acq.Desk <hello@acqdesk.app>`. It has to be on the verified domain or Resend returns 403 and the join still succeeds with no email.

## 4. www and HTTPS

The repo deploys the Pages project `acqdesk`. It does not control the DNS zone, so `www.acqdesk.app` stays NXDOMAIN until these dashboard steps.

1. Cloudflare → the `acqdesk.app` zone → **DNS** → add `CNAME` `www` → `acqdesk.pages.dev` (or the target Pages shows), **Proxied** (orange cloud).
2. Cloudflare → **Workers & Pages** → project `acqdesk` → **Custom domains** → add `www.acqdesk.app`. Wait until the certificate is active.
3. **Rules** → **Redirect Rules** → Create rule:
   - If: Hostname equals `www.acqdesk.app`
   - Then: Dynamic redirect, status **301**, preserve query string
   - Expression: `concat("https://acqdesk.app", http.request.uri.path)`
4. **SSL/TLS** → **Overview** → encryption mode **Full (strict)**.
5. **SSL/TLS** → **Edge Certificates** → **Always Use HTTPS**: On.
6. **HSTS**: Enable. Max age `15552000` (6 months). Include subdomains: On. Preload: **Off** until `https://www.acqdesk.app` and `https://acqdesk.app` both answer, because preload is hard to undo.
7. Retest `http://acqdesk.app` (should redirect to https) and `https://www.acqdesk.app/pricing` (should 301 to `https://acqdesk.app/pricing`). An earlier audit saw HTTP 500 from one network. If it still 500s after Always Use HTTPS, check the Pages deployment log for that request; the zone settings above are the ones this repo cannot set.

## 5. After this PR is merged

Merging to `foundations` deploys acqdesk.app. Do the database migration and the function deploys in the same window, or the new signup check and the custom form will show their fallbacks (the waitlist form still saves through `join_waitlist`; custom asks the visitor to email hello@acqdesk.app) until the migration and `waitlist` function are live.
