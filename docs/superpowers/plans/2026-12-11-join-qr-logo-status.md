# Join QR, Logo and Status Filter Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** New joinees scan a QR code to send a join request that the owner approves. The app gets a Kratos logo and status filter chips on Members.

**Architecture:**
- A pure QR encoder (`public/qr.js`) and pure status helpers (`public/billing.js`) are unit-tested in Node.
- A public `join.html`/`join.js` page writes `joinRequests` docs, guarded by a key in the URL and by Firestore rules.
- `app.js` listens to the requests, offers Approve and Delete, and shows the QR card in Settings.

**Tech Stack:** Vanilla JS ES modules, Firebase 10.14.1 from gstatic, node:test, Python Playwright e2e, `segno` (already installed) only to build test fixtures.

**Spec:** `docs/superpowers/specs/2026-12-11-join-qr-logo-status-design.md`

## Global Constraints

- Work only in `C:\Users\Aamir\Documents\Projects\kratos-gym`. Branch `feature/rolling-billing`. No merge. No remote; `git remote -v` must print nothing.
- No new runtime dependencies or frameworks. Vanilla JS in the existing style.
- No real Firebase config. `REPLACE_ME` placeholders stay, and so does the deploy skip.
- Every stored-field change updates `sanitizeBackup` in `public/backup.js` and its tests.
- The forbidden names must not appear anywhere (the branding test enforces this).
- CSP `default-src 'self'` plus the existing gstatic/Firebase entries. No inline scripts.
- Copy: plain, sentence case, no middle-dot meta joins, no em dashes in UI text.

## Review Focus

1. **Settings save wipes `joinKey`.** `save()` writes the whole settings doc from `settingsOf()`. `joinKey` must be in `settingsOf()` and loaded in the settings listener, or every plan edit kills the QR. Test: edit a plan, the key is unchanged.
2. **Restore must keep the current key.** `sanitizeBackup` drops `joinKey`, and the restore path puts the live `state.joinKey` back before `save()`. Test in e2e.
3. **Long or hostile names in a request** (100 characters, `<script>`, emoji). They are escaped on every render, and Approve copies them through the same limits as the member form.
4. **Approving a request twice** (two devices, or a double tap). The second Approve must not create a second member. The request is gone, so the button does nothing and shows "Already handled".
5. **Join page with no network or a wrong key.** Plain error, the form stays filled, no crash.

---

### Task 1: Logo and icons

**Files:**
- Create: `public/logo.svg`, `tools/render-icons.py`, `public/icon-maskable-512.png`
- Modify: `public/icon-192.png`, `public/icon-512.png`, `public/manifest.json` (add the maskable entry), `public/sw.js` FILES, `public/index.html` (`<link rel=icon href=logo.svg>`, header img), `tests/branding.test.mjs`

- [ ] Draw `logo.svg`:
  - viewBox 0 0 512 512, rounded square `#121212`,
  - a geometric K in `#D7263D`, with the lower leg ending in a barbell plate (circle and bar),
  - no text, safe zone at 80% for maskable.
- [ ] Show it to the user in the browser pane. Adjust until approved.
- [ ] `tools/render-icons.py`: Playwright screenshots of `logo.svg` at 192 and 512, and a maskable 512 at 70% scale on `#121212`.
- [ ] Branding test, `'manifest icons exist and include a maskable 512'`: every manifest icon `src` exists and one has `purpose: "maskable"`.
- [ ] Run `node --test tests/*.test.mjs`. Expect PASS. Commit.

### Task 2: QR encoder

**Files:** Create `public/qr.js`, `tests/qr.test.mjs`, `tests/fixtures/qr.json`, `tools/make-qr-fixtures.py`

**Interfaces:**
- Produces `encodeQR(text: string) -> boolean[][]`. Square, `true` = dark, no quiet zone. ECC level M, byte mode (UTF-8), smallest version 1–10, best mask by the standard penalty.
- Produces `qrSvg(text: string, px = 4) -> string`. An SVG with a 4-module quiet zone, one `<path>`, white background, black modules, `shape-rendering="crispEdges"`.

- [ ] `tools/make-qr-fixtures.py`: segno with `error='m', boost_error=False, mode='byte'`, writing the matrices for these inputs:
  - `"A"`,
  - `"https://kratos.example/join.html?k=AbCdEfGhIjKlMnOpQrStUvWx"`,
  - a 150-byte string,
  - `"नमस्ते"` (multi-byte).

  Output goes to `tests/fixtures/qr.json`.
- [ ] Tests:
  - `'matches reference matrices'`: deepEqual for each fixture.
  - `'picks the smallest version'`: `"A"` gives size 21.
  - `'throws when text is too long for version 10'`: 300 bytes throws `/too long/`.
  - `'svg has quiet zone and one path'`.
- [ ] Run. Expect FAIL (no module).
- [ ] Implement `qr.js`:
  - GF(256) Reed-Solomon,
  - block table for versions 1–10 at level M,
  - function patterns, format and version info,
  - zigzag placement,
  - 8 masks plus the penalty rules N1–N4.
- [ ] Run. Expect PASS. Commit.

### Task 3: Status helpers

**Files:** Modify `public/billing.js` and `tests/billing.test.mjs`

**Interfaces:** Produces:
- `STATUS_FILTERS = ['all','expired','today','soon','active','new']`,
- `filterByStatus(members, key, today) -> member[]`, sorted per spec: expired newest first; today, soon and active by `paidUntil` ascending; all and new by name.
- `statusCounts(members, today) -> {all, expired, today, soon, active, new}`.

- [ ] Test `'filters and sorts by status'` with 6 members, one per status plus one extra expired. Assert the ids for each key and the counts.
- [ ] FAIL, implement (using the existing `statusOf`), PASS, commit.

### Task 4: Join page, rules and fake SDK

**Files:**
- Create: `public/join.html`, `public/join.js`
- Modify: `firestore.rules`, `tests/fake/firebase-firestore.js` (add `setDoc` and `serverTimestamp`; `setDoc` on `*/joinRequests/*` rejects with `{code:'permission-denied'}` unless `data.key === store()['studios/kratos'].joinKey`), `tests/e2e.py`, `tests/branding.test.mjs` (scan the new files)

**Interfaces:**
- `join.js` reads `window.KRATOS_ENV` (from `config.js`) and the `k` URL parameter.
- It writes `doc(db,'studios','kratos','joinRequests',<20-char id>)` with `{name, phone, consent:true, key, createdAt: serverTimestamp()}`.

- [ ] e2e suite `join` (needs a settings doc with `joinKey: 'K'*24` seeded through `__fakeRemote`):
  - `'join page submits a request'`: fill and submit, see "Show this screen at the desk", and one doc exists with the exact keys.
  - `'wrong key shows out-of-date message'`.
  - `'honeypot writes nothing'`.
  - `'missing consent blocks submit'`.
  - `'no JS errors (join)'`.
- [ ] Run. Expect FAIL.
- [ ] Build `join.html` and `join.js` per spec. Use the same CSP meta and `<script src=config.js>` as `index.html`, and the logo.
- [ ] Rules: the `joinRequests` match per spec. Add `joinKey` to nothing else.
- [ ] Run. Expect PASS. Commit.

### Task 5: Join requests and QR card in the app

**Files:** Modify `public/app.js`, `public/backup.js`, `tests/backup.test.mjs`, `tests/e2e.py`

**Interfaces:**
- Consumes `qrSvg` (Task 2).
- `state.joinKey` goes in `fresh()`, `settingsOf()` and the settings listener. `joinReqs` is a separate array (not in `state`, not in COLS saves), filled by its own `onSnapshot` and written with `writeBatch` delete.

- [ ] Backup test `'restore ignores joinKey'`: a file with `joinKey:'X'` produces output without `joinKey`.
- [ ] e2e checks:
  - `'QR card renders svg and link'`,
  - `'make a new code changes key'`,
  - `'plan edit keeps joinKey'`,
  - `'restore keeps joinKey'`,
  - `'request shows in To collect with same-phone hint'`,
  - `'approve creates member and opens Take payment'`,
  - `'second approve does nothing'`,
  - `'delete removes request'`,
  - `'hostile name is escaped'`.
- [ ] FAIL, then implement:
  - the Settings card (Copy uses `navigator.clipboard`; Print opens a print-only section via `@media print`),
  - the To collect section,
  - the Approve and Delete actions,
  - the nav badge count.
- [ ] PASS. Commit.

### Task 6: Members status chips

**Files:** Modify `public/app.js`, `public/index.html` (chip CSS), `tests/e2e.py`

- [ ] e2e `'status chips filter and order members'` on sample data with a fixed clock:
  - Expired = [Sana, Karan] (newest first),
  - Expiring soon = [Divya, Vikram, Neha],
  - counts shown,
  - `aria-pressed` set.
- [ ] FAIL, implement using Task 3, PASS. Commit.

### Task 7: Docs and verification

- [ ] README and SETUP: the join QR, the `joinKey`, the rules deploy note, and that rules are unverified without the emulator.
- [ ] Run all unit tests, all e2e, the forbidden-name grep, and `git remote -v` (empty). Commit.
- [ ] Then /build-ui on the new screens (join page, QR card, requests, chips), then /review-ui.
