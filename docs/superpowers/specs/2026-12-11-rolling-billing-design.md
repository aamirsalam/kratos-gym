# Kratos Gym: rebrand + rolling billing — plan (STEP 1, awaiting approval)

Status: PLAN ONLY. No code written yet.

## What I found before planning

1. **This folder is not its own git repo.** `git rev-parse --show-toplevel` returns
   `C:/Users/Aamir` (the home-folder repo). That repo has two remotes (`master`, `origin`, both
   pointing at a GitHub repo), so `git remote -v` prints 4 lines here today. To meet the
   "no remote" rule I need to run `git init` inside `kratos-gym`, make a baseline commit of the
   copy as-is on `main`, then branch `feature/rolling-billing`. The home repo is not touched
   (kratos-gym is untracked there).
2. **Playwright is not installed** for Python 3.14 (`ModuleNotFoundError`). `python tests/e2e.py`
   needs `pip install playwright` + `python -m playwright install chromium` (downloads ~150 MB
   from PyPI and Microsoft's CDN).
3. The other app's name appears nowhere in the folder (contents or file names). 58 old-brand
   strings in 11 files; plus one "Product of Durlin" line in the README.
4. `node --test tests/backup.test.mjs` works (Node 26).
5. Contrast: `#D7263D` on a near-black background (`#121212`) is **3.8:1**, which fails WCAG AA
   for normal text (needs 4.5:1). White text on `#D7263D` is **5.0:1** (passes). So red can fill
   buttons with white text, but red *text* on the dark background needs a lighter tint.

## Data model (Firestore, one gym per Firebase project)

```
studios/kratos                 { plans:[{id,name,price,days,joinFee}], waTemplate, receiptTemplate, lastBackup }
studios/kratos/members/{id}    { name, phone, joined, planId, paidUntil|null, active, notes, left? }
studios/kratos/payments/{id}   { memberId, kind:'join'|'plan', planId, amount, date, mode, coverStart?, coverEnd? }
access/allowlist               { emails:[...] }
```

- Seed plans: `monthly` (Monthly, 1000, 30 days, joinFee 1000), `quarterly` (Quarterly, 3000,
  90 days, joinFee 0).
- `paidUntil` lives on the member doc (queryable by a later scheduled job; single-field
  indexes are automatic, so no `firestore.indexes.json` change).
- Plan payments store `coverStart`/`coverEnd`, so "undo payment" can recompute `paidUntil` as
  the latest remaining `coverEnd` (or `null`).
- Removed: `batches`, `attendance`, `fee`, `batchId`, `prevBatches`, `month`, `defaultFee`, `dueDay`.

## Billing logic: new module `public/billing.js` (pure ES functions, unit-tested in Node)

- Dates are `YYYY-MM-DD` strings. `addDays` uses `new Date(y, m-1, d+n)` local only, no UTC.
- `coverFor(paidUntil, payDate, days)` → `coverStart = max(paidUntil+1, payDate)`,
  `coverEnd = coverStart + days - 1`.
- `paymentRecords(member, plan, {date, amount, joinFee, mode})` → `[join?, plan]`. A join record is
  added only if the member has no earlier plan payment and joinFee > 0. Quarterly seeds joinFee 0,
  so it never adds one.
- `statusOf(paidUntil, today)` → `new` (null) | `expired` (< today) | `today` (= today) |
  `soon` (1–3 days left) | `active` (4+ days).
  Chips: Active / Expires soon (covers `today` + `soon`) / Expired / New.

## Files to change

| File | Change |
|---|---|
| `public/billing.js` | **new**: date + billing functions above |
| `public/app.js` | rebrand; members/plans/payments; remove attendance + batches; new Collect, Members, Member profile, Settings (plans editor), payment dialog, reminder queue; theme at startup |
| `public/backup.js` | new whitelist (see below) |
| `public/index.html` | title, header uses theme logo text, dark palette with CSS custom props, 3 nav tabs |
| `public/manifest.json` | name/short_name "Kratos Gym" / "Kratos", dark background, theme_color `#D7263D` |
| `public/sw.js` | cache `kratos-__BUILD__`, add `billing.js` to FILES |
| `env/test.js`, `env/prod.js` | `window.KRATOS_ENV`, name test/prod, REPLACE_ME firebase, `theme` object |
| `.github/workflows/deploy.yml` | `KRATOS_ENV`, syntax-check `billing.js`, run new unit tests; REPLACE_ME skip unchanged |
| `firestore.rules` | comment rebrand only |
| `README.md`, `docs/SETUP.md` | Kratos Gym, dev=test / main=prod, new-project setup steps |
| `tests/backup.test.mjs` | rewritten for the new shape |
| `tests/billing.test.mjs` | **new** |
| `tests/branding.test.mjs` | **new**: grep test + manifest/theme consistency |
| `tests/e2e.py` | rebrand; drop attendance suites; add billing/collect/reminder/payment flows |

## Hide or delete attendance + batches? → **Delete** (my recommendation)

Hiding would leave ~250 lines that read `batchId`, `fee`, `attendance` and monthly `dueDay`.
Those fields no longer exist, so the hidden code would break silently or need upkeep. This is a
new repo with no Kratos data yet, so nothing is lost. Deleting: Today tab, History-by-class,
batches, make-up, no-class, the attendance CSV, and the one-time "old offline version" upload.
History-by-student becomes the Member profile.

## UI

- **Nav:** To collect · Members · Settings. Reports stay under Settings.
- **To collect:** three lists: *Expiring in 3 days* (1–3 days left), *Expires today*,
  *Expired* ("12 days overdue"), active members only. Each row has Remind + Take payment.
  A **Send reminders** button at the top starts the queue.
- **Reminder queue:** a dialog "2 of 7 · Asha · expired 3 days ago" with the filled message preview
  and an **Open WhatsApp** button (`wa.me/<num>?text=…`, same `waNumber` as now). After it is tapped
  the main button becomes **Next**, plus a **Skip** button. Members without a valid phone are listed
  as skipped. Template variables are `{name}` `{amount}` (plan price) `{expiry}` (paid-until date).
- **Payment dialog:** plan select. Amount and joining fee are prefilled from the plan and editable;
  the joining fee field shows only on a first payment. Received-on date, mode, and a live
  "Paid until: 1 Mar 2026" line before saving. The optional receipt checkbox stays.
- **Members:** search, list with status chip, profile (details, paid until, payment history, undo).
- **Member form:** name, phone, joined, plan, notes, active. (See question 3 below about paid-until.)
- **Settings:** plans editor (add/edit; name, price, days, joining fee), WhatsApp templates,
  backup/restore, account.
- **Wording:** member / members everywhere.
- **Theme:** `ENV.theme = {name:'Kratos Gym', accent:'#D7263D', accentDark:'#A61B2E', logoText:'KRATOS'}`.
  At startup app.js sets `--accent`/`--accent-dark` on `:root`, `<meta name=theme-color>`,
  `document.title`, header text. `manifest.json` is static, so I set its theme_color to the same
  value, and a unit test checks they match. Dark-only palette (bg `#121212`, card `#1E1E1E`).
  Red text on dark uses a lighter tint (`#FF6B7D`, 6.8:1). Buttons are `#D7263D` with white text
  (5.0:1). `#A61B2E` on white is 7.4:1. A unit test computes these ratios.

## Backup (`sanitizeBackup`)

Version 4. Whitelisted fields only:
- members ≤5000: name 100, phone 20, notes 500, planId id-regex, `joined`/`paidUntil`/`left` must
  be **real calendar dates** (2026-02-30 is rejected). A bad `paidUntil` throws.
- payments ≤200000: `kind` in {join, plan}, amount clamped, mode 30, `coverStart`/`coverEnd` real
  dates, and payments for unknown members dropped.
- plans ≤20: name 50, price clamped, days integer 1–3650, joinFee clamped. Empty plans → seed plans.
- Templates 1000. Old-shape backups (students/batches) → "Not a Kratos Gym backup".

## Tests

Unit (`node --test tests/*.test.mjs`):
- paidUntil: Monthly on 2026-01-01 → 2026-01-30; early renewal 2026-01-25 → 2026-03-01;
  late renewal 2026-02-10 after 2026-01-30 → coverStart 2026-02-10, paidUntil 2026-03-11.
- Quarterly → 90 days, no join record. Monthly first payment → 2 records (1000 + 1000); second → 1.
- Status at today+4 (active), today+3 (soon), today (today), yesterday (expired), null (new).
- addDays across month/year end and 2028-02-29.
- Backup: new fields round-trip; bad/impossible dates rejected; oversize text clamped; unknown fields
  dropped; malicious ids rejected; old-shape file rejected.
- Branding: neither forbidden name (old brand, other app) in any tracked file or file name
  (case-insensitive; the test builds the strings from pieces so it doesn't match itself); manifest
  theme_color = env theme accent; contrast ratios ≥ 4.5.

E2E (`python tests/e2e.py`): sign-in gate, TEST tag, sample data → `studios/kratos`, one write per
action, reload persists, live remote change, search, settings templates sync, erase, sign-out,
no access; Collect shows the three lists with correct counts; reminder queue opens one wa.me URL at
a time with `{name}/{amount}/{expiry}` filled, then Next; payment dialog shows the right paid-until
and writes 2 records then 1; undo restores paidUntil; payments CSV `kratos-payments.csv`; date
rollover; offline / empty-cache / retry; service-worker offline; tab bar pill; restore refuses
malicious file; no CSP violations.

## Process after approval

1. `git init` in kratos-gym → baseline commit on `main` → `git checkout -b feature/rolling-billing`.
2. Detailed TDD task list (superpowers writing-plans), executed inline task by task, test first.
   Commits: rebrand → billing module → data model/backup → UI → theme → docs.
3. `/build-ui` on the UI work, then `/review-ui`.
4. Verify: all tests green, grep clean, `git remote -v` empty. Finish the branch **without merging**.

## Questions for you (most important first)

1. **OK to `git init` inside kratos-gym?** This is needed because the folder currently sits inside
   your home-folder repo, which has GitHub remotes.
2. **OK to install Playwright** (`pip install playwright`, then `python -m playwright install chromium`,
   ~150 MB download)? Without it the e2e suite can't run here.
3. **Existing members:** Kratos is already running. Should the member form let you type a
   "Paid until" date for people who paid before the app existed? I'd add it as an optional field.
4. **New members with no payment:** show them in a fourth "Not paid yet" list on To collect, or
   only on the Members screen? I'd add the fourth list.
5. **Delete vs hide** attendance/batches: I recommend delete (reason above). OK?
6. **Joining fee rule:** "first payment" = the member has no earlier plan payment. If someone stops
   for months and comes back, no joining fee again. Right?
7. Keep **₹ and the +91** default for WhatsApp numbers (as now)?
8. The app icons (`icon-192.png`, `icon-512.png`) are the old art. Do you have Kratos icons? If not,
   I keep them and list it as open.
