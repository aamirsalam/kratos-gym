# Kratos Gym setup (TEST first, PROD later)

Do this once per environment. Use a **new** Firebase project; never reuse a customer's project.

1. console.firebase.google.com → Add project → e.g. `kratos-test` (the ID can't change later).
2. Build → Authentication → Get started → enable **Google**.
3. Build → Firestore Database → Create (production mode, region near India, e.g. asia-south1).
4. Firestore → Start collection `access`, document `allowlist`, field `emails` (array) with the
   lowercase Google emails allowed to sign in.
5. Project settings → Your apps → Web app (no Hosting) → copy the config into `env/test.js`
   (or `env/prod.js`).
6. Google Cloud console → IAM → Service accounts → create one named `github-deploy` with 4 roles: Firebase Hosting Admin,
   Firebase Rules Admin, API Keys Viewer, Service Usage Consumer → Keys → Add key → JSON.
7. GitHub → this repo → Settings → Environments → `test` (or `prod`) → secret
   `FIREBASE_SERVICE_ACCOUNT` = the JSON. For `prod` add required reviewers.
8. Push to `dev` (TEST) / merge to `main` (PROD). Add the deployed `*.web.app` domain to
   Authentication → Settings → Authorized domains if sign-in is refused.
