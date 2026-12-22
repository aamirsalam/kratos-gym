# Kratos Gym setup (TEST first, PROD later)

Do this once per environment, with a **separate** Firebase project for each:

| Environment | Firebase project | Git branch | Site |
|---|---|---|---|
| TEST | `kratos-gym-test` (done) | `dev` | https://kratos-gym-test.web.app |
| PROD | `kratos-gym-e5cf4` | `main` | https://kratosgym.web.app (also kratos-gym-e5cf4.web.app) |

Both projects belong to the gym's Google account (kaladykratos). The developer works in them through
their own Google account (step 0). Menu names below match the Firebase console as of December 2026;
the console groups products under **Product categories** in the left sidebar.

0. **Give the developer access (optional, do it whenever).** Signed in as the gym account: gear icon
   next to **Project Overview** → **Users and permissions** → **Add member** → the developer's Gmail.
   Role: **Owner** on TEST. On PROD, **Owner** if the developer does the PROD setup, otherwise
   **Editor** (then the gym account must do step 6). The developer accepts the invite email, and the
   project then shows in their own console. This is console access only; signing in to the app is
   controlled by the allowlist in step 4.
1. console.firebase.google.com → **Create a project** → e.g. `kratos-gym-test`. The project ID can't
   change later. Google Analytics is not needed. The project stays on the free **Spark** plan.
2. **Google sign-in:** sidebar → **Security → Authentication** → **Get started** → **Sign-in method**
   → **Google** → **Enable**, pick a support email, **Save**.
3. **Database:** sidebar → **Databases & Storage → Firestore Database** → **Create database**.
   Edition **Standard**, database ID `(default)`, location `asia-south1 (Mumbai)` (can't change
   later), **Start in production mode**. Production mode blocks everyone until the deploy publishes
   our own `firestore.rules`.
4. **Allowlist (who can sign in to the app):** Firestore → **Data** → **Start collection** →
   collection ID `access` → document ID `allowlist` (type it; not Auto-ID) → field `emails`, type
   **array**, one **string** per Google email, all lowercase. On TEST add the developer and the
   owner; on PROD only the people who run the gym.
5. **Web app config:** **Project Overview** → **+ Add app** → Web (`</>`) → nickname → leave
   **Firebase Hosting** unticked → **Register app**. Copy the `firebaseConfig` values into
   `env/test.js` (or `env/prod.js`), replacing `REPLACE_ME`, and update the expected project ID in
   `tests/branding.test.mjs`. Leave the `theme` block alone. These values are public, so they can go
   in git and in chat.
6. **Deploy key:** console.cloud.google.com, same project selected at the top → **IAM & Admin →
   Service accounts** → **Create service account** `github-deploy` with 4 roles: Firebase Hosting
   Admin, Firebase Rules Admin, API Keys Viewer, Service Usage Consumer → **Done** → open it →
   **Keys → Add key → Create new key → JSON**. This file is a real secret: never paste it in chat or
   commit it.
7. **GitHub secret:** github.com/aamirsalam/kratos-gym → **Settings → Environments** → `test` (or
   `prod`) → **Environment secrets** → `FIREBASE_SERVICE_ACCOUNT` = the whole JSON file. For `prod`
   also add **Required reviewers**. Then delete the downloaded JSON.
8. **Deploy:** push to `dev` (TEST) or merge to `main` (PROD). The workflow skips the deploy while the
   secret is missing or `projectId` is `REPLACE_ME`; after adding the secret, re-run the last run
   (GitHub → Actions → the run → **Re-run all jobs**, or `gh run rerun <id>`). Success shows
   "Deploy complete!" and the hosting URL in the deploy log.
9. **Fix Google sign-in for the web.app domain (required).** The app signs in through its own domain
   (`authDomain` = the site's host, see `public/app.js`, so sign-in works in Safari and the installed
   iPhone app). Google only knows the `firebaseapp.com` address, so without this step sign-in fails
   with **Error 400: redirect_uri_mismatch**. console.cloud.google.com, same project → **APIs &
   Services → Credentials** → **OAuth 2.0 Client IDs** → **Web client (auto created by Google
   Service)**:
   - **Authorized JavaScript origins:** add `https://<project-id>.web.app`
   - **Authorized redirect URIs:** add `https://<project-id>.web.app/__/auth/handler`

   PROD also has its own Hosting site, `kratosgym` (Hosting → **Add another site**, set as
   `hostingSite` in `env/prod.js`). Add `https://kratosgym.web.app` and
   `https://kratosgym.web.app/__/auth/handler` the same way.

   **Save**, wait about 5 minutes, then sign in from a fresh incognito window. If Firebase instead
   says the domain is not authorized, add it under **Security → Authentication → Settings →
   Authorized domains** (`web.app` and `firebaseapp.com` are usually there already). A custom domain
   later needs the same entries for that domain.
10. **First sign-in:** open the site, sign in with an allowlisted email, open **Settings → Plans** and
    check the plan prices before adding members. New projects start with Monthly, Quarterly, 6 months
    and 12 months. Projects set up before December 2026 (TEST) add the 6 and 12 month plans here. For members who paid before the app, type their
    "Already paid until" date when adding them.
11. **Join QR code:** the deploy also publishes `firestore.rules`, which let the public join page
    create join requests. Before printing the code, test it on TEST: open **Settings → Join QR code**,
    scan it with a phone that is not signed in, pick a plan, send a request, and check it appears in **To
    collect** with that plan. Then try the link with one character of the `k=` value changed: it must say the code
    is out of date. `tests/rules.emu.mjs` checks the rules in the emulator; this step checks the
    real project.

## Admission form scan

The Add member screen can read page 1 of a paper admission form from a photo. It uses Firebase AI Logic
with the Gemini Developer API (free tier, model `gemini-3.5-flash-lite`, built for fast simple extraction; `gemini-3.8-flash` took 54-90 s per form), protected by Firebase App Check.
On the free tier Google may use the photos to improve its products; the owner accepted this for TEST and
PROD. Until step 4 is done for a project, the Scan button does not appear there.

1. Firebase console, project **kratos-gym-test** > **AI Logic** > **Get started** > choose
   **Gemini Developer API**. It stays on the free Spark plan; no billing account is needed.
2. Google Cloud console for the same project > **Security** > **reCAPTCHA** > **Create key**:
   type **Website**, domains `kratos-gym-test.web.app` and `kratos-gym-test.firebaseapp.com`.
   Copy the key ID (the site key). It is public, like the Firebase config.
3. Firebase console > **App Check** > **Apps** > the web app > **reCAPTCHA Enterprise** > paste the
   site key > **Save**. Then under **APIs**, check that **Firebase AI Logic** is enforced.
4. In `env/test.js` replace `REPLACE_ME` in `scan.recaptchaKey` with the site key, commit to `dev`.
   `scan.thinking` sets how much the model thinks before answering: `'MINIMAL'` on TEST (`'LOW'` if unset). Models
   differ in the levels they accept (gemini-3.8-flash refuses `'MINIMAL'`); a level the model refuses is
   dropped automatically. On TEST the message after a scan shows how long each step took, and a failed
   scan shows the real error.
   After the TEST deploy, Members > Add member shows **Scan a paper form**.
5. Try it with `tests/fixtures/fake-form-1.jpg` .. `-3.jpg` (open one on a laptop screen and photograph
   it). Check that religion, caste, date of birth and measurements never appear.

PROD: repeat steps 1 to 3 for project **kratos-gym-e5cf4**, with the domains `kratosgym.web.app`,
`kratos-gym-e5cf4.web.app` and `kratos-gym-e5cf4.firebaseapp.com`. Then put the PROD site key in
`scan.recaptchaKey` in `env/prod.js` and release `dev` to `main`. PROD shows only the short messages: no
timings and no raw errors.

If a scan never finishes or says "Scanning isn't working", check the key's domain list first. A missing
domain makes reCAPTCHA answer "Invalid domain for site key", and no scan on that address can work.

## App Check on Firestore (stops spam join requests)

Every page starts App Check with the reCAPTCHA site key from the form scan setup (`scan.recaptchaKey`), so
do the Admission form scan steps 2 and 3 first (key created, web app registered in App Check). Then, for
each project (TEST first, PROD after a week of normal use):

1. Deploy the branch, open the app, a join page (QR code) and the check-in page once, and use them as usual.
2. Firebase console > **App Check** > **APIs** > **Cloud Firestore**. It shows **Unenforced** with a chart of
   requests. Wait a day or two and check that nearly all requests are **Verified**. Unverified ones are
   old cached copies of the pages or scripts; a few are fine.
3. Click **Enforce** on Cloud Firestore. From then on Firestore refuses any request without a valid App
   Check token, including scripts that copy the join or check-in key.
4. Test right away: send one join request from a phone, do one check-in, and add a payment in the app. If
   anything fails, click **Unenforce** (it takes effect within minutes) and check the reCAPTCHA key's
   domain list.

reCAPTCHA Enterprise checks are free up to a monthly allowance (see the reCAPTCHA page in the Cloud console);
the app, the join page and the check-in page each use about one check per visit, plus one an hour while
the app stays open.

## Gotchas we hit setting up TEST

- **Can't find Authentication:** it moved under **Security** in the sidebar.
- **Signed in to the console as the wrong account:** use an incognito window for the gym account, or
  do step 0 so the developer can use their own account.
- **Deploy "succeeded" but nothing published:** the secret was missing, so the job skipped. Check for
  "skipping deploy" in the log, add the secret, re-run.
- **`redirect_uri_mismatch` on sign-in:** step 9.
- **`gh` not found in Git Bash on Windows:** run `export PATH="$PATH:/c/Program Files/GitHub CLI"`.
