# Kratos Gym Rolling Billing Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Rebrand the copied PWA to Kratos Gym and replace calendar-month fees with rolling membership billing.

**Architecture:** Pure date/billing functions in `public/billing.js` (Node-testable). `public/app.js` keeps its single in-memory `state` + diff-sync to Firestore, now with `members`, `payments` and settings `plans`. Attendance and batches are deleted.

**Tech Stack:** Vanilla JS ES modules, Firebase 10.14.1 (fake SDK in tests), `node --test`, Python Playwright.

**Spec:** `docs/superpowers/specs/2026-12-11-rolling-billing-design.md` (approved 2026-12-11 with the recommended answers to all 8 questions).

## Global Constraints

- Work only in this repo; `git remote -v` must print nothing; branch `feature/rolling-billing`; no merge.
- No secrets, REPLACE_ME firebase values; deploy job still skips REPLACE_ME.
- Vanilla JS, existing style, no framework, no new dependencies.
- Every stored-field change updates `sanitizeBackup` (whitelist, caps, tests).
- Dates `YYYY-MM-DD`, local, no timezone maths.
- Wording: member / members. Currency ₹, +91 WhatsApp default.
- No old-brand or other-app name anywhere (case-insensitive), file names included.

## Review Focus

1. Payment dated before the member's current cover (back-dated entry) → cover continues from paidUntil+1, never shortens it. Test in Task 2.
2. Undo of the latest payment → paidUntil returns to the previous coverEnd (or null). Test in Task 2 (`paidUntilFrom`).
3. Impossible dates (2026-02-30) in backups → rejected. Test in Task 3.
4. Reminder queue with members lacking a phone → skipped, queue does not stall. E2E in Task 5.
5. Plan edited or removed after members use it → member keeps planId; payment dialog falls back to first plan. E2E in Task 5.

---

### Task 1: Rebrand + theme config + branding test

**Files:** Modify every file holding the old brand; Create `tests/branding.test.mjs`.

- [ ] Write `tests/branding.test.mjs`: (a) no tracked file content or path matches the two forbidden names (strings built from pieces), via `git ls-files` + read; (b) `manifest.json` `name`=`Kratos Gym`, `short_name`=`Kratos`, `theme_color` equals `theme.accent` read from `env/test.js` and `env/prod.js`; (c) contrast(`#ffffff`,accent) ≥ 4.5, contrast(accentText,bg `#121212`) ≥ 4.5, contrast(`#ffffff`,accentDark) ≥ 4.5.
- [ ] Run `node --test tests/` → FAIL.
- [ ] Rename: `KRATOS_ENV`, `studios/kratos`, cache `kratos-__BUILD__`, filenames `kratos-*.csv/json`, title, manifest, README/SETUP, rules comment, e2e strings. env files get `theme:{name:'Kratos Gym',accent:'#D7263D',accentDark:'#A61B2E',accentText:'#FF6B7D',logoText:'KRATOS'}`.
- [ ] Run tests → PASS. Commit.

### Task 2: `public/billing.js`

**Produces:** `addDays(ymd, n) -> ymd`, `daysBetween(a, b) -> int` (b−a), `isRealDate(s) -> bool`, `coverFor(paidUntil|null, payDate, days) -> {coverStart, coverEnd}`, `paymentRecords({member, plan, payments, date, amount, joinFee, mode, newId}) -> payment[]`, `statusOf(paidUntil|null, today) -> 'new'|'expired'|'today'|'soon'|'active'`, `paidUntilFrom(payments, memberId) -> ymd|null`, `SEED_PLANS`.

- [ ] Write `tests/billing.test.mjs` with the spec cases: Monthly 2026-01-01 → coverEnd 2026-01-30; renew 2026-01-25 → 2026-03-01; late 2026-02-10 after 2026-01-30 → 2026-02-10..2026-03-11; Quarterly 90 days and 1 record; Monthly first → 2 records [join 1000, plan 1000], second → 1; status at today+4/+3/0/−1/null; back-dated payment; addDays over month/year/leap; isRealDate rejects 2026-02-30; paidUntilFrom after removing last payment.
- [ ] Run → FAIL. Implement. Run → PASS. Commit.

### Task 3: backup whitelist

**Consumes:** `isRealDate`, `SEED_PLANS`.
- [ ] Rewrite `tests/backup.test.mjs` for version 4 (members, payments with kind/cover dates, plans); bad `paidUntil` / impossible date throws; oversize text clamped; plan days 1–3650; old-shape file rejected; malicious ids rejected; unknown fields dropped.
- [ ] Run → FAIL. Rewrite `sanitizeBackup`. Run → PASS. Commit.

### Task 4: app.js data model, screens, theme

- [ ] Replace state shape (`fresh()` → `{version:4, members:[], payments:[], plans:SEED_PLANS, waTemplate, receiptTemplate, lastBackup}`), COLS `members,payments`, settings `plans`.
- [ ] Delete attendance/batches/legacy code; nav Collect · Members · Settings.
- [ ] Collect view: three lists (+ "Not paid yet"), Send reminders queue dialog, Remind, Take payment.
- [ ] Payment dialog: plan select, amount, joining fee (first payment only), date, mode, live paid-until, receipt checkbox; writes `paymentRecords`, sets member `paidUntil`.
- [ ] Members list + profile (status chip, history, undo → `paidUntilFrom`), member form with optional paid-until.
- [ ] Settings: plans editor, templates `{name} {amount} {expiry}`, backup, account. Reports: money received + CSV (payments, members).
- [ ] Theme applied at startup: CSS vars, meta theme-color, title, header text; dark palette in index.html.

### Task 5: e2e tests

- [ ] Update `tests/e2e.py`: core + resilience + tab bar + SW + restore suites rebranded; new `billing` suite (payment dialog paid-until preview, 2 then 1 records, undo), `collect` suite (lists, reminder queue, phone-less skip), plan edit fallback.
- [ ] Run `python tests/e2e.py` → all PASS. Commit.

### Task 6: docs, deploy workflow, UI skills, verification

- [ ] deploy.yml: `KRATOS_ENV`, syntax-check billing.js, `node --test tests/`.
- [ ] README + SETUP rewritten.
- [ ] Run `/build-ui` then `/review-ui` on UI; apply approved fixes; re-run tests.
- [ ] Verify: all tests, grep, `git remote -v` empty. Finish branch without merging.
