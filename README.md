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
   - For the AI review (optional; the button stays hidden without a key), set **one** of:
     - `GROQ_API_KEY`: free tier at console.groq.com. **Turn on Zero Data Retention** under Settings → Data Controls. The model defaults to `openai/gpt-oss-120b`; change it with `GROQ_MODEL`. Free-tier limits allow only a handful of reviews a day, which is fine for a beta.
     - `ANTHROPIC_API_KEY`: paid, and more accurate in testing. Set the model with `SPEDPILOT_MODEL`.
     - If both are set, `AI_PROVIDER=groq` or `anthropic` picks one. `AI_MONTHLY_LIMIT` caps reviews per account.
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
| AI review | **Server.** Requires a signed-in Pro account, has a monthly cap (`AI_MONTHLY_LIMIT`), and refuses text with leftover contact details. |
| Other Pro tools (corrected goals, progress tracker, Case Binder tools, meeting agenda) | **Browser only**, honor system. They run on the device with no server, so a determined user could unlock them. That's acceptable for now: nothing costs you money and no one else's data is exposed. |

## Still to do before launch

- **Payments.** Stripe Checkout plus a webhook (`api/stripe-webhook.js`) that sets `plan`, `plan_source` and `plan_expires_at` with the service-role key. Then fill in `checkoutUrl` in `PLAN_CONFIG` in `public/index.html`.
- **Monthly reset** of AI review counts: a Vercel Cron or Supabase scheduled job running `select public.reset_monthly_ai_reviews();`.
- **Privacy policy and terms pages**, covering what's stored (email and plan), what's sent for AI review (redacted text only, not kept) and the not-legal-advice disclaimer.
- **Review by a Texas special education attorney** of the legal wording and complaint drafts.
- **Custom SMTP** for sign-in emails (see step 1).
- **A Content Security Policy.** The app loads Tailwind, Lucide, PDF.js, fonts and supabase-js from jsDelivr and unpkg; pin versions and add a CSP once the list is final.

## Tests

```bash
npm test                     # self-test of the AI code path, plus the redaction check (offline)
npm i -D playwright && npx playwright install chromium
npm run eval:rules           # score the built-in rule-based IEP review
GROQ_API_KEY=... node eval/run_eval.mjs ai --provider groq   # score Groq on the same test IEPs
ANTHROPIC_API_KEY=... npm run eval:ai                       # score Claude
```

The test IEPs in `eval/ieps/` are reconstructed public samples plus synthetic ones. The rule-based scores are optimistic because the rules were tuned on these files. Add real, redacted IEPs, especially Texas ARD documents, before comparing.

---

*Educational guidance, not legal advice.*
