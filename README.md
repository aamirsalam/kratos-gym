# Kratos Gym — Members & Renewals

A web app (PWA on Firebase) for Kratos Gym: members, rolling membership plans, renewal reminders on
WhatsApp, payment receipts and income reports. One gym per Firebase project. Vanilla JS, no build step.

| | TEST | PROD |
|---|---|---|
| Branch | `dev` | `main` |
| Firebase project | new project, config in `env/test.js` | new project, config in `env/prod.js` |

Push to `dev` deploys TEST; push to `main` deploys PROD; pull requests to `main` run the tests only.
Deploys are skipped while `env/*.js` still has `projectId: 'REPLACE_ME'` or the GitHub environment has
no `FIREBASE_SERVICE_ACCOUNT` secret. This repo has no git remote yet; see `docs/SETUP.md` to set one
up together with the two Firebase projects.

## How billing works

Billing is rolling, not by calendar month. Each member has a `paidUntil` date (the last covered day).

- Taking a payment: `coverStart = max(paidUntil + 1 day, payment date)` and
  `paidUntil = coverStart + plan days - 1`. Early renewals continue; late ones restart on the payment date.
- The joining fee (Monthly plan: ₹1,000) is charged on a member's first payment only, as its own record.
- Status: **Active**, **Expires soon** (3 days or less left), **Expired**, **New** (never paid).
- Plans are edited in Settings. Seeded with Monthly (₹1,000, 30 days, joining fee ₹1,000) and
  Quarterly (₹3,000, 90 days, no joining fee).
- The To collect screen lists members expiring in 3 days, expiring today, and expired (with days
  overdue). "Send reminders" opens one WhatsApp chat at a time with the message filled in.

## Data model (Firestore)

```
studios/kratos                 { plans:[{id,name,price,days,joinFee}], waTemplate, receiptTemplate, lastBackup }
studios/kratos/members/{id}    { name, phone, joined, planId, paidUntil|null, active, notes, left? }
studios/kratos/payments/{id}   { memberId, kind:'join'|'plan', planId, amount, date, mode,
                                 coverStart?, coverEnd?, prevPaidUntil? }   (cover fields on plan payments)
access/allowlist               { emails:[...] }   (edited in the Firebase console only)
```

Dates are `YYYY-MM-DD` local dates. `paidUntil` is kept on the member document so a scheduled job
can query it later (for example, members expiring in 3 days).

## Theme

`env/*.js` holds a `theme` object (`name`, `accent`, `accentDark`, `accentText`, `logoText`). It is
applied at startup as CSS custom properties, the browser theme colour and the page title. If you
change the accent, also change `theme_color` in `public/manifest.json` (a test checks they match) and
keep the contrast tests in `tests/branding.test.mjs` passing.

## Tests

```
node --test tests/*.test.mjs
pip install playwright && python -m playwright install chromium && python tests/e2e.py
```
