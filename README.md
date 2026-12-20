# SpedPilot

A plain-language co-pilot that helps parents with IEPs and 504 plans: an IEP review, meeting prep, letters, deadlines, a law library, complaint drafts, a Case Binder and an advocate chat, in English and Spanish.

**Privacy model.** Children's records stay on the parent's device:

- IEPs, notes, the Case Binder and the profile live in the browser's local storage.
- The server sees only two things:
  1. **Account and plan** (Supabase): email address, Free or Pro, and AI review counts.
  2. **AI review** (optional, Pro): IEP text **after** names and identifiers are removed on the device. The parent previews exactly what will be sent, and nothing is stored.

## How it's built

```
public/index.html        the whole app (single file; also works opened directly as a file, in demo mode)
public/lib/redact.js     on-device redaction, also loaded by the server as a safety net
api/config.js            GET  /api/config  → public settings (Supabase URL + anon key, whether AI review is on)
api/audit.js             POST /api/audit   → AI reading of redacted IEP text (signed-in Pro accounts only)
lib/extract.js           prompt + output schema for the AI reading
lib/supabase.js          token check and plan lookup for the server
supabase/migrations/     database: profiles (plan only), row-level security, helper functions
eval/                    test IEPs, hand-labeled answers, scoring harness, self-test
```

No build step: Vercel serves `public/` and runs the functions in `api/`.

## Setup

### 1. Supabase (about 10 minutes)

1. Create a project at supabase.com.
2. In the **SQL Editor**, run `supabase/migrations/0001_accounts_and_plans.sql`.
3. Under **Authentication → Sign In / Providers**, make sure **Email** is on. Parents sign in with an emailed link; there are no passwords.
4. Under **Authentication → URL Configuration**, set the **Site URL** to your Vercel address, for example `https://spedpilot.vercel.app`, and add it under **Redirect URLs** too.
5. From **Project Settings → API**, copy the Project URL, the `anon` key and the `service_role` key. The service-role key is secret.

**Before real families use it:** Supabase's built-in email sender is rate-limited and meant for testing. Set up custom SMTP, such as Resend or Postmark, under **Authentication → Emails**.

### 2. Vercel

1. In Vercel, choose **Add New → Project → Import** the `Incub8or-Labs/sped-pilot` repository. If the org isn't listed, install the Vercel GitHub app for Incub8or-Labs.
2. Leave **Framework Preset** as **Other**, with no build command. `vercel.json` sets the output folder to `public`.
3. Add the environment variables from `.env.example`:
   - `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`
   - `ANTHROPIC_API_KEY` (optional; the AI review button stays hidden without it), plus `SPEDPILOT_MODEL` and `AI_MONTHLY_LIMIT`
4. Deploy. Every push to `main` deploys again, and pull requests get preview links.

### 3. Give someone Pro (until payments are connected)

Payments aren't connected yet, so turn on Pro by hand in Supabase's **Table Editor**, or with SQL:

```sql
update public.profiles set plan = 'pro', plan_source = 'case_pass', plan_expires_at = now() + interval '3 months'
where id = (select id from auth.users where email = 'parent@example.com');
```

For no end date (monthly, yearly or a scholarship), leave `plan_expires_at` empty.

## What's enforced where

| Feature | Enforced by |
|---|---|
| AI review | **Server.** Requires a signed-in Pro account, has a monthly cap (`AI_MONTHLY_LIMIT`, default 10 per account), and refuses text with leftover contact details. |
| Other Pro tools (corrected goals, progress tracker, Case Binder tools, meeting agenda) | **Browser only**, honor system. They run on the device with no server, so a determined user could unlock them. That's acceptable for now: nothing costs you money and no one else's data is exposed. |

## Still to do before launch

- **Payments.** Stripe Checkout plus a webhook (`api/stripe-webhook.js`) that sets `plan`, `plan_source` and `plan_expires_at` with the service-role key. Then fill in `checkoutUrl` in `PLAN_CONFIG` in `public/index.html`.
- **Monthly reset** of AI review counts: a Vercel Cron (`vercel.json`) calls `/api/cron/reset-ai-reviews` on the 1st of each month. Optionally set `CRON_SECRET` in Vercel to lock it down.
- **Privacy policy and terms pages**, covering what's stored (email and plan), what's sent for AI review (redacted text only, not kept) and the not-legal-advice disclaimer.
- **Review by a Texas special education attorney** of the legal wording and complaint drafts.
- **Custom SMTP** for sign-in emails (see step 1).
- **A Content Security Policy.** The app loads Tailwind, Lucide, PDF.js, fonts and supabase-js from jsDelivr and unpkg; pin versions and add a CSP once the list is final.

## Tests

```bash
npm test                     # self-test of the AI code path, plus the redaction check (offline)
npm i -D playwright && npx playwright install chromium
npm run eval:rules           # score the built-in rule-based IEP review
ANTHROPIC_API_KEY=... npm run eval:ai   # score the AI reading on the same test IEPs
```

The test IEPs in `eval/ieps/` are reconstructed public samples plus synthetic ones. The rule-based scores are optimistic because the rules were tuned on these files. Add real, redacted IEPs, especially Texas ARD documents, before comparing.

---

*Educational guidance, not legal advice.*

## Payments (Stripe)

Checkout stays off until every Stripe value below is set. Start in **test mode**, where no real money moves.

1. **Database:** run `supabase/migrations/0002_billing.sql` in the Supabase SQL Editor.
2. **Products:** in Stripe (test mode), create three prices:
   - Case Pass: $25, **one-time**. It gives 90 days of Pro; buying again adds another 90 days.
   - Monthly: $9.99, **recurring monthly**.
   - Annual: $79, **recurring yearly**.
3. **Webhook:** Developers → Webhooks → add endpoint `https://spedpilot-app.vercel.app/api/stripe-webhook` with events
   `checkout.session.completed`, `customer.subscription.updated`, `customer.subscription.deleted`. Copy its signing secret.
4. **Customer portal:** Settings → Billing → Customer portal → turn it on (lets parents cancel and change cards).
5. **Vercel env vars:** `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `STRIPE_PRICE_PASS`, `STRIPE_PRICE_MONTHLY`, `STRIPE_PRICE_ANNUAL`. Redeploy.
6. **Test:** buy each plan with card `4242 4242 4242 4242`, any future date, any CVC. Then cancel the subscription from "Manage billing".

Going live repeats steps 2–5 in live mode with live keys. Card details never touch SpedPilot; the database stores only Stripe customer and subscription ids.

## Google and Facebook sign-in (optional)

The app asks Supabase which providers are on and shows a "Continue with …" button for each one, so no code change is needed.

- **Callback URL** for both: `https://onzzvceejomplqvkvrpz.supabase.co/auth/v1/callback`
- **Google:** in Google Cloud Console, set up the OAuth consent screen (app name, support email, privacy policy link). Create an OAuth client ID of type *Web application* with the callback URL above as an authorized redirect URI. Paste the client ID and secret into Supabase → Authentication → Sign In / Providers → Google, and turn it on.
- **Facebook:** at developers.facebook.com, create an app with the "Authenticate and request data from users with Facebook Login" use case. Add the callback URL under Valid OAuth Redirect URIs, and paste the App ID and secret into Supabase → Providers → Facebook. The app must be switched to **Live** (privacy policy URL required) before anyone else can use it.
- Accounts are matched by email. Someone who signs in with Google and later with an email link to the same address uses the same account.
