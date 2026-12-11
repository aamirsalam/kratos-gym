# Kratos Gym setup (TEST first, PROD later)

Do this once per environment. Use a **new** Firebase project for each environment.

1. console.firebase.google.com → Add project → e.g. `kratos-gym-test` (the ID can't change later).
2. Build → Authentication → Get started → enable **Google**.
3. Build → Firestore Database → Create (production mode, region near the gym, e.g. asia-south1).
4. Firestore → Start collection `access`, document `allowlist`, field `emails` (array) with the
   lowercase Google emails allowed to sign in.
5. Project settings → Your apps → Web app (no Hosting) → copy the config into `env/test.js`
   (or `env/prod.js`), replacing the `REPLACE_ME` values. Leave the `theme` block as it is.
6. Google Cloud console → IAM → Service accounts → create one named `github-deploy` with 4 roles:
   Firebase Hosting Admin, Firebase Rules Admin, API Keys Viewer, Service Usage Consumer → Keys →
   Add key → JSON.
7. Create a GitHub repository for this code and add it as the git remote (this repo has none yet).
   GitHub → the repo → Settings → Environments → `test` (or `prod`) → secret
   `FIREBASE_SERVICE_ACCOUNT` = the JSON. For `prod` add required reviewers.
8. Push to `dev` (TEST) / merge to `main` (PROD). Add the deployed `*.web.app` domain to
   Authentication → Settings → Authorized domains if sign-in is refused.
9. Sign in, open Settings → Plans, and check the plan prices before adding members. For members who
   paid before the app, type their "Already paid until" date when adding them.
10. Join QR code: the deploy also publishes `firestore.rules`, which allow the public join page to
    create join requests. Before printing the code, test it on TEST: open Settings → Join QR code,
    scan it with a phone that is not signed in, send a request, and check it appears in To collect.
    Then try the link with one character of the `k=` value changed: it must say the code is out of
    date. `tests/rules.emu.mjs` checks the rules in the emulator; this step checks the real project.
