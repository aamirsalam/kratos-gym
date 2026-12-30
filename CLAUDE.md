# Notes for Claude Code

## Register form scan: open privacy issue (not fixed yet)

- The admission form scan (`public/scan.js`) sends the whole form photo to the Gemini Developer API free
  tier. On the free tier Google may use that content to improve its products, and the photo shows fields
  the app never stores (religion, caste, date of birth, measurements). Members can be minors.
- The owner needs every field on the form scanned, so masking parts of the photo is not an option.
- Free alternatives to evaluate next time (check current pricing and terms first):
  - **Google Cloud Vision**, `DOCUMENT_TEXT_DETECTION` for handwriting. Free tier of about 1,000 units a
    month; Google doesn't train on customer data. Needs billing enabled on the project.
  - **Azure AI Document Intelligence**, free F0 tier of about 500 pages a month.
- Nothing is implemented yet. Raise this before changing the scan or launching to more gyms.
- Photo highlights (Dec 2026): the scan also asks Gemini for a box per field (`boxes`, 0 to 1000) and Add
  member shows a strip of the photo that boxes the field in focus. Same photo, same request; nothing new is sent
  or stored. Box mapping is in `public/fields.js` (`toBox`, `pickBoxes`) and `public/peek.js`.

## Work log and handoff (updated 21 Dec 2026)

Written so a fresh Claude session (chat or Claude Code) knows what happened in Aamir's Claude Duet sessions.
Read `README.md` for how the app works and `docs/SETUP.md` for Firebase setup.

### Where things live
- Branches: `dev` = TEST (https://kratos-gym-test.web.app), `main` = PROD (https://kratosgym.web.app).
  Work goes in by PR to `dev`; `dev` goes to `main` by PR. `.github/workflows/deploy.yml` runs the tests on
  every PR and deploys on push. One gym = one Firebase project (`env/test.js`, `env/prod.js`, base path `studios/kratos`).
- Local copy: Aamir usually keeps projects in `~/Documents/Projects` on his computer.
- Plans and specs for each feature: `docs/superpowers/plans/` and `docs/superpowers/specs/`.

### What changed recently (all on `dev`/TEST only; PROD is still at `main` e627915, PR #31)
`main` is 13 merged PRs behind `dev`. Nothing below is on PROD until Aamir says to merge `dev` into `main`.
- #32 to #36: member check-in by QR at the door, "Hearty welcome <first name>" greeting, helmet logo variants.
- #37: red-filled helmet logo.
- #38: member IDs, check-in by ID, check-out, remove a visit.
- #39: fewer Firestore reads (today's visits live, past days on demand).
- #40: `{id}` placeholder in reminder and receipt messages.
- #41 (20 Dec): App Check on every page (`public/appcheck.js`) so only this site can write to Firestore.
- #42 (20 Dec): flaky receipt-preview browser test fixed (test only).
- #43 (20 Dec): design and motion polish from a design review: deletes use an Undo toast instead of a confirm box,
  sync redraws no longer steal focus or collapse Advanced, lighter tab slide, bigger small-button hit areas.
- #44 (20 Dec): visit goals and wins, plus read limits. Decisions Aamir made:
  - Payments: only the last 6 months load by default; older ones on tap ("Show payments before…").
  - Check-ins: the owner sees up to 60 days back, on tap only.
  - Visit goals: Settings > Visit goals, off by default; period is a week, 2 weeks or a month, with a target number of visits.
    Check-in screen shows goal progress, a streak, and milestones at 10, 25, 50 and 100 visits with medal,
    count-up and confetti (fast on cheap Androids, reduced motion respected). Progress is stored in
    `studios/kratos/stats/{sha256(code:no)}`, written in the same batch as the check-in.
  - Reason for the read limits: staying inside the Firebase Spark free tier as payments grow (owner app listens to whole collections).
- Tests at last run: 87 unit tests and 372 browser checks passing in CI.

### Still open
- Aamir to confirm "3 intervals" for visit goals means week / 2 weeks / month (that is how it was built).
- App Check: the token time-to-live change in the Firebase console is his to make, then turn on Enforce.
- Release: merge `dev` into `main` when he is happy with TEST. Check the TEST site loads real-looking data first.
- A pre-launch security review of this app was done on 20 Dec 2026. Its report is kept privately in Aamir's
  Claude account (Claude Doc "Kratos Gym pre-launch security report"), not in this public repo. Read it before
  launching to more gyms or touching the form scan, check-in or join pages.
- A design review report is also in his Claude account (Claude Doc from 20 Dec); its fixes shipped in #43.

### Rules for working here
- This repo is public. Never commit secrets, service account keys, member data or security findings.
- Don't merge to `main` (PROD) or change Firebase console settings without Aamir's go-ahead.
- Keep `public/sw.js` FILES in step when adding a JS file (offline start broke once when `goals.js` was missing).
