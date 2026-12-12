# Admission form, terms and form scan Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Members hold the paper admission form's fields, new members fill them and accept the terms on the join page, and the owner can scan page 1 of a paper form to fill Add member.

**Architecture:** One new pure module `public/fields.js` owns the field list, limits, phone normalising, the terms text and the scan whitelist; the app, join page, backup sanitizer and tests all use it. Firestore rules mirror its limits. The scan lives in `public/scan.js`, loaded lazily, and talks to Gemini through Firebase AI Logic with App Check.

**Tech Stack:** Vanilla JS ES modules, Firebase JS SDK 13.5.0 from gstatic, Firestore rules, node --test, Playwright e2e with the fake SDK in tests/fake.

**Spec:** docs/superpowers/specs/2026-12-13-admission-form-scan-design.md

## Global Constraints

- Vanilla JS, existing style, no framework, no npm runtime deps.
- Firebase JS SDK version `13.5.0` for every module (app, auth, firestore, ai, app-check) and in sw.js.
- Model id `gemini-3.8-flash`, read from `KRATOS_ENV.scan.model`.
- Scan on only where `KRATOS_ENV.scan.enabled === true` and `recaptchaKey` is set and not `REPLACE_ME`: TEST yes, PROD no.
- Never store religion, caste, DOB, height, weight, chest, arms, or the photo.
- Phones: digits only after removing spaces, dashes, a leading +91 or 0; 10 digits or empty.
- Every stored-field change updates `sanitizeBackup`, `firestore.rules`, and their tests.
- Keep CRLF files CRLF (edit with scratchpad/ed.py).
- No secrets in the repo; the reCAPTCHA site key is public.

## Review Focus

1. Real SDK 13 behaviour the fake SDK cannot show (sign-in, sync, offline, clearIndexedDbPersistence) — verify by hand on TEST after deploy; Task 1 lists the checks.
2. Join pages cached by old service workers keep sending the old request shape — rules must still accept `{name, phone, planId, key, createdAt}`; test in Task 3.
3. Existing members with none of the new fields — profile, edit and save must not add empty keys; test in Task 4.
4. Scan failure (network, App Check refusal, quota 429, non-JSON reply) — toast, form untouched; test in Task 6.
5. Phones like `+91 98765-43210`, `09876543210`, 11 digits, letters — normalise or reject; test in Task 2.

---

### Task 1: Firebase SDK 13.5.0 and CSP

**Files:**
- Modify: `public/app.js`, `public/join.js`, `public/sw.js` (version string), `firebase.json` (CSP)

- [ ] **Step 1:** Replace every `10.14.1` with `13.5.0` in the three files.
- [ ] **Step 2:** CSP (all three header blocks): add `https://www.google.com https://www.gstatic.com/recaptcha/` to script-src, `https://www.google.com https://recaptcha.google.com` to frame-src. connect-src already covers `*.googleapis.com`.
- [ ] **Step 3:** Run `node --test tests/` and `python tests/e2e.py`. Expected: all pass (fake SDK is matched by file name).
- [ ] **Step 4:** Commit `chore: Firebase JS SDK 13.5.0`.
- Manual check after the TEST deploy (Review Focus 1): sign in, add and edit a member, reload offline, sign out.

### Task 2: `public/fields.js`

**Files:**
- Create: `public/fields.js`, `tests/fields.test.mjs`

**Interfaces — Produces:**
- `normPhone(v: any) -> string | null` — `''` for empty, 10-digit string when valid, `null` when invalid.
- `PROFILE: {key, label, max?, type}[]` for keys `admissionNo`(text 20), `address`(text 300), `phone2`(phone), `gender`(one of `male`,`female`,`other`), `age`(int 5..100), `guardianName`(text 100), `guardianPhone`(phone), `experience`(text 100), `goal`(text 200), `health`(text 500).
- `cleanProfile(d: object) -> object` — only PROFILE keys plus `termsAt`(date), `termsVersion`(int 1..99), `termsHow`(`online`|`paper`); trims, caps lengths, drops empty and invalid values (invalid phone dropped).
- `SCAN_KEYS = ['name','phone','joined','admissionNo','address','phone2','gender','age','guardianName','guardianPhone','experience','goal']`
- `pickScan(o: object) -> object` — keeps only SCAN_KEYS, runs `cleanProfile` rules, name capped 100, `joined` kept only if a real date.
- `TERMS: string[]` (the 12 English terms from the spec, verbatim), `TERMS_VERSION = 1`.

- [ ] **Step 1: tests** in `tests/fields.test.mjs`:
  - `normPhone('+91 98765-43210') === '9876543210'`, `normPhone('09876543210') === '9876543210'`, `normPhone('') === ''`, `normPhone('98765') === null`, `normPhone('abc9876543210') === null`
  - `cleanProfile({age:'34', gender:'Female', caste:'x', address:' a '.repeat(200)})` → `{age:34, gender:'female', address: <300 chars>}`, no `caste`
  - `cleanProfile({age:3})` → `{}`; `cleanProfile({phone2:'123'})` → `{}`; `cleanProfile({})` → `{}`
  - `pickScan({name:'A', religion:'x', dob:'2000-01-01', phone:'+919876543210', joined:'2026-02-30'})` → `{name:'A', phone:'9876543210'}`
  - `TERMS.length === 12`, `TERMS[8]` contains `Kratos Gym`
- [ ] **Step 2:** `node --test tests/fields.test.mjs` — FAIL (module missing).
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** PASS. **Step 5:** Commit `feat: admission form fields module`.

### Task 3: Storage — backup and rules

**Files:**
- Modify: `public/backup.js`, `firestore.rules`, `tests/backup.test.mjs`, `tests/rules.emu.mjs`

**Interfaces — Consumes:** `cleanProfile` (Task 2).

- [ ] **Step 1: tests**
  - backup: a member with every PROFILE field plus `caste` and `phone2:'12'` round-trips the valid fields and drops `caste` and `phone2`; a member with no new fields gains no keys.
  - rules: owner can save a member with all new fields; `age: 200`, `gender:'x'`, `address` of 301 chars, unknown key `caste` are denied. Join request with the old shape `{name, phone, planId, key, createdAt}` still allowed; with new fields plus `terms: 1` allowed; with `caste` denied; `health` of 501 chars denied.
- [ ] **Step 2:** Run unit + rules emulator — the new cases FAIL.
- [ ] **Step 3:** backup: `{...r, ...cleanProfile(m)}` per member. Rules: `validMember` and joinRequests `hasOnly` gain the new keys with matching limits (`age is int && 5..100`, `gender in [...]`, `termsVersion is int`, `termsHow in ['online','paper']`, joinRequests `terms is int`).
- [ ] **Step 4:** PASS. **Step 5:** Commit `feat: store admission form fields`.

### Task 4: Owner side — member form, profile, export

**Files:**
- Modify: `public/app.js`, `public/index.html` (styles), `tests/e2e.py`

**Interfaces — Consumes:** `PROFILE`, `cleanProfile`, `normPhone`, `TERMS_VERSION` (Task 2).
**Produces:** `memberForm(m?, prefill?: object, fromScan?: Set<string>)`; `nextAdmissionNo() -> string`; `dupesFor(d) -> string[]` (warning lines).

- [ ] **Step 1: e2e tests**
  - Add member shows a "Admission details" group with all PROFILE fields; Admission no. prefilled with highest numeric + 1 (sample data has none → `'1'`).
  - Saving with phone `98765 4321` (9 digits) shows "Enter a 10-digit phone" and does not save.
  - Duplicate phone, name or admission no. shows a warning line before Save; Save still works.
  - "Signed the paper terms" tick sets `termsHow:'paper'`, `termsVersion:1`, `termsAt` today.
  - Existing sample member opened and saved unchanged gains no new keys in fakefs (Review Focus 3).
  - Member page shows filled fields only, terms line "Terms accepted 13 Dec 2026 (paper)" or "Terms: not recorded".
  - Excel download has the new columns after the existing ones: Admission no, Address, Second phone, Gender, Age, Guardian, Guardian phone, Experience, Goal, Health notes, Terms.
- [ ] **Step 2:** e2e — new checks FAIL.
- [ ] **Step 3:** Implement with /build-ui. Profile fields in a `<details open>` group for new members, closed when editing.
- [ ] **Step 4:** e2e + unit PASS. **Step 5:** Commit `feat: admission details on members`.

### Task 5: Join page fields and terms

**Files:**
- Modify: `public/join.js`, `public/join.html` (styles), `public/app.js` (request card, approve), `tests/e2e.py`

**Interfaces — Consumes:** `PROFILE`, `cleanProfile`, `normPhone`, `TERMS`, `TERMS_VERSION`.

- [ ] **Step 1: e2e tests**
  - Join page shows groups You, Guardian, Training, Terms; terms box lists 12 items.
  - Submit without the tick → error "Tick to accept the terms." and nothing written.
  - Submit with fields → fakefs request holds the fields and `terms: 1`; no empty keys.
  - In To collect the request card shows age and gender; Add copies fields onto the member with `termsHow:'online'`, `termsVersion:1`, `termsAt` today.
- [ ] **Step 2:** FAIL. **Step 3:** Implement with /build-ui; joinReqs mapping passes fields through `cleanProfile`. **Step 4:** PASS. **Step 5:** Commit `feat: join page admission form and terms`.

### Task 6: Scan

**Files:**
- Create: `public/scan.js`, `tests/fake/firebase-ai.js`, `tests/fake/firebase-app-check.js`, `tests/fixtures/fake-form-1.jpg` … `-3.jpg`, `tools/make-fake-forms.py`
- Modify: `public/app.js`, `public/sw.js` (cache scan.js), `env/test.js`, `env/prod.js`, `tests/e2e.py` (config gets `scan`), `docs/SETUP.md`

**Interfaces — Consumes:** `pickScan`, `memberForm(m, prefill, fromScan)`.
**Produces:** `scanOn() -> boolean`; `readForm(file: File) -> Promise<object>` in scan.js (resizes to longest side 1600px JPEG 0.85, calls `getGenerativeModel(getAI(app,{backend:new GoogleAIBackend(),useLimitedUseAppCheckTokens:true}),{model, generationConfig:{responseMimeType:'application/json', responseSchema}})`, returns parsed JSON; throws Error with a user message).

- [ ] **Step 1: e2e tests** (fake AI returns `localStorage['fake-scan']` JSON; `'fail'` makes it throw)
  - Scan button shows at the top of Add member and on the empty Members screen when scan is on; hidden with `scan.enabled:false`.
  - Fake reply `{name:'Test Person', phone:'+91 98765 43210', caste:'x', religion:'y', age:'27', gender:'male'}` fills name, phone `98765 43210`, age, gender; scanned fields carry "From scan, check"; nothing is saved until Save; `caste`/`religion` appear nowhere in fakefs.
  - `fake-scan='fail'` → toast "Couldn't read the form. Try a clearer photo." and the form keeps what was typed (Review Focus 4).
  - App Check initialised only when scan is on.
- [ ] **Step 2:** FAIL. **Step 3:** Implement with /build-ui; prompt tells the model to return only SCAN_KEYS and leave unreadable fields empty; scan.js imported with `import()` on first use. Env: test `scan:{enabled:true, recaptchaKey:'REPLACE_ME', model:'gemini-3.8-flash'}`, prod `scan:{enabled:false}`. SETUP.md: create a reCAPTCHA Enterprise key for the TEST domain, register it in Firebase App Check, enable Firebase AI Logic with the Gemini Developer API, paste the site key into env/test.js. Fake forms: drawn with Pillow, fake names, handwriting-style font.
- [ ] **Step 4:** PASS. **Step 5:** Commit `feat: scan admission forms (TEST only)`.

### Task 7: Review and ship

- [ ] Run /review-ui, fix what the user picks, full suite (unit, e2e, rules emulator), PR into `dev`.
