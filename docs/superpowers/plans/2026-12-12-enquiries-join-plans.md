# Enquiries, join-form plans, QR nav button, toast fix Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add the 6/12-month plans, fix the stuck toast, let join-form users pick a plan, add an Enquiries list with WhatsApp marketing messages, and put a raised Join QR button in the middle of the bottom bar.

**Architecture:** Pure helpers in `public/billing.js` (unit-tested), storage rules in `firestore.rules` (emulator-tested), restore whitelist in `public/backup.js`, UI in `public/app.js` / `public/index.html` / `public/join.js` (e2e-tested with the fake SDK in `tests/fake`). Enquiries sync exactly like members by joining `COLS`.

**Tech Stack:** Vanilla JS ES modules, Firebase SDK 10.14.1, node:test, Playwright (python) e2e, Firestore emulator.

**Spec:** `docs/superpowers/specs/2026-12-12-enquiries-join-plans-design.md`

## Global Constraints

- No new dependencies or frameworks; keep the existing compact vanilla style.
- Every stored-field change updates `sanitizeBackup` + `firestore.rules`, with tests.
- `studios/kratos` stays owner-only; only `studios/kratos/public/plans` is publicly readable.
- Old join pages that send `consent:true` must still be accepted.
- New plans: `{id:'half',name:'6 months',price:5000,days:180,joinFee:0}`, `{id:'year',name:'12 months',price:9000,days:365,joinFee:0}` after Monthly and Quarterly (unchanged).
- Marketing default: `Hi {name}, this is Kratos Gym. Thanks for visiting us. Come in this week to start your membership.`
- Test commands: `node --test tests/*.test.mjs`; `python tests/e2e.py`; rules: `npx --yes firebase-tools@13 emulators:exec --only firestore --project demo-kratos "node --test tests/rules.emu.mjs"` (needs JDK 21 on PATH).

## Review Focus

1. A join request whose `planId` no longer exists (plan deleted) → Approve / Make member uses the first plan, no crash. (Task 4 e2e)
2. Public plan list fails to load (offline, rules not yet deployed) → join form still submits with "Not sure yet". (Task 3 e2e)
3. Enquiry with no valid phone is ticked → excluded from the message queue and the count says so. (Task 4 unit test on `marketingQueue`)
4. Very long toast text (three lines) → fully hidden after the timeout. (Task 1 e2e)
5. Restoring an old backup without `enquiries` / `marketingTemplate` → restores with an empty list and the default template. (Task 2 unit test)

---

### Task 1: Seed plans and toast fix

**Files:** Modify `public/billing.js` (SEED_PLANS), `public/index.html` (#toast CSS); Test `tests/billing.test.mjs`, `tests/e2e.py`.

- [ ] Test: `SEED_PLANS` equals the four plans in Global Constraints (ids `monthly, quarterly, half, year`). Update e2e "settings hold the seeded plans" to the four tuples.
- [ ] e2e `toast fully hidden`: call the app's toast with a 3-line message at 375px, wait 3s, assert the toast's bounding box top ≥ viewport height or computed `visibility` is `hidden`.
- [ ] Run both; expect FAIL. Implement: hidden state `transform:translate(-50%,calc(100% + 140px));opacity:0;visibility:hidden` with `visibility` transitioned (`.25s step-end` on hide, `step-start` on show) and `opacity` in the transition list; reduced-motion keeps the fade. Run; PASS. Commit.

### Task 2: Rules and backup for enquiries, join planId, public plans

**Files:** Modify `firestore.rules`, `public/backup.js`; Test `tests/rules.emu.mjs`, `tests/backup.test.mjs`.

**Produces:** enquiry shape `{name, phone, planId, received, lastMessaged, notes}`; settings field `marketingTemplate`; doc `studios/kratos/public/plans` = `{plans:[{id,name,price,days}]}`.

- [ ] Rules tests: (a) join request with `planId:'half'` and no `consent` → allowed; with `consent:true` → allowed; `planId` of 41 chars → denied; extra key → denied. (b) owner creates valid enquiry → allowed; enquiry with `received:'bad'` → denied; stranger read of enquiries → denied. (c) unauthenticated read of `public/plans` → allowed; unauthenticated write → denied; owner write → allowed; unauthenticated read of `studios/kratos` still denied.
- [ ] Backup tests: enquiries kept with caps (name 100, phone 20, planId '' if not ID-shaped, notes 500); invalid `received` date throws "Invalid enquiry date"; > 5000 enquiries throws; missing `enquiries` → `[]`; `marketingTemplate` kept (≤1000) else `defaults.marketingTemplate`.
- [ ] Run; FAIL. Implement `validEnquiry(d)` in the rules (like `validMember`), `match /enquiries/{id}` and `match /public/{docId}` (read: true; write: allowed()) inside `studios/{studio}`; relax the joinRequests rule per spec. In `sanitizeBackup` add `enquiries` (MAX 5000) and `marketingTemplate`. Run; PASS. Commit.

### Task 3: Public plan list and join form

**Files:** Modify `public/billing.js`, `public/app.js` (save/settings), `public/join.js`, `public/join.html` (styles if needed), `tests/fake/firebase-firestore.js` (add `getDoc`); Test `tests/billing.test.mjs`, `tests/e2e.py`.

**Produces:** `export const publicPlans = plans => [{id,name,price,days}]` (drops joinFee and anything else).

- [ ] Unit: `publicPlans(SEED_PLANS)` returns 4 items with exactly keys `id,name,price,days`.
- [ ] e2e: after sign-in and load, `studios/kratos/public/plans` in fake storage equals `publicPlans` of the settings plans; editing a plan price updates it; the join page shows a "Plan" select with each plan (name and price) plus "Not sure yet, just asking", no checkbox; submitting with "6 months" stores `planId:'half'` and no `consent`; with the public doc removed the select has only the "Not sure yet" option and submit still works.
- [ ] Run; FAIL. Implement: in `save()` write `public/plans` when `stable(publicPlans(state.plans))` differs from the last written copy (also on first ready load); join.js `getDoc` with a 5s timeout, builds the select, sends `planId`. Fake `getDoc(ref)` returns `{exists(),data()}` from localStorage. Run; PASS. Commit.

### Task 4: Enquiries list, join-request Enquiry action, marketing messages

**Files:** Modify `public/billing.js`, `public/app.js`, `public/index.html` (styles); Test `tests/billing.test.mjs`, `tests/e2e.py`.

**Consumes:** Task 2 shapes. **Produces:** `export const marketingQueue = (enquiries, ids) => ids.filter(...)` (ids in list order whose enquiry has a valid `waNumber`); view id `enquiries`; action names `jr-enquiry`, `enq-member`, `enq-delete`, `enq-toggle`, `enq-all`, `enq-send`.

- [ ] Unit: `marketingQueue` keeps order, drops unknown ids and enquiries with no valid phone.
- [ ] e2e: join request row has buttons Approve, Enquiry, Delete with names "Approve X", "Move X to enquiries", "Delete request from X"; Enquiry removes the request and creates an enquiry with the request's planId and today as `received`, in one batch; Enquiries view lists it with plan name; Make member creates an active member on that plan and removes the enquiry; request with deleted planId → member gets the first plan; tick two enquiries (one without phone) → button reads "Send message (1)", queue dialog opens WhatsApp link containing the filled marketing template, and `lastMessaged` is today on the sent one; Delete asks confirm and removes it; Settings shows "Marketing message" textarea saving `marketingTemplate`; Approve on a request carries its planId.
- [ ] Run; FAIL. Implement: `'enquiries'` in `COLS`; `fresh()` gains `enquiries:[]`, `marketingTemplate`; joinReqs mapping keeps `planId`; reuse the reminder queue dialog with a message function parameter; stamp `lastMessaged` when a chat opens. Run; PASS. Commit.

### Task 5: Bottom bar with raised QR button and Enquiries badge

**Files:** Modify `public/index.html`, `public/app.js`; Test `tests/e2e.py`.

- [ ] e2e: nav has 5 buttons in order To collect, Members, Join QR code, Enquiries, Settings; the QR button is larger than the others and centred; clicking it opens the QR dialog without changing the selected tab (`aria-current`); Enquiries shows a badge with the count of enquiries where `lastMessaged` is null, hidden at 0; works at 375px with no horizontal overflow; update the existing "nav button count" check from 3 to 5.
- [ ] Run; FAIL. Implement the button (`data-act="qr"`, QR glyph SVG, `aria-label="Join QR code"`), keep the sliding pill on tabs only. Run; PASS. Commit.

### Task 6: Docs

- [ ] README: Enquiries and the join plan choice in the feature list; SETUP step 11 mentions picking a plan. Mention in SETUP that on existing projects the owner adds 6/12-month plans in Settings → Plans. Commit.

Then /build-ui polish, /review-ui, fix on approval, push branch and open a PR into `dev`.
