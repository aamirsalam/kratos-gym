# ClassHQ — Attendance & Fees

A web app (PWA on Firebase) for small class owners: batches, students, attendance, monthly fees,
WhatsApp reminders and receipts. Product of Durlin.

This is a separate codebase from the single-class app it started from. It has its own Firebase
projects and its own deploys; nothing here touches any customer's existing site.

| | TEST | PROD |
|---|---|---|
| Branch | `dev` | `main` |
| Firebase project | to be created (`env/test.js`) | to be created (`env/prod.js`) |

Push to `dev` deploys TEST; push to `main` deploys PROD; PRs to `main` run tests only.
Deploys are skipped until `env/*.js` has a real project id and the GitHub environment has a
`FIREBASE_SERVICE_ACCOUNT` secret. Setup steps: `docs/SETUP.md`.

## Data model (Firestore, one academy per Firebase project)

```
studios/classhq                             { defaultFee, dueDay, waTemplate, receiptTemplate, lastBackup }
studios/classhq/batches/{id}                { name, days:[0-6], time }
studios/classhq/students/{id}               { name, phone, batchId, fee, joined, notes, active, left?, prevBatches? }
studios/classhq/payments/{id}               { studentId, month:'YYYY-MM', amount, date, mode }
studios/classhq/attendance/{date|batchId}   { date, batchId, present:[studentId,...] } or { off:true, reason }
access/allowlist                            { emails:[...] }   (edited in the Firebase console only)
```

## Tests

```
node --test tests/backup.test.mjs
pip install playwright && python -m playwright install chromium && python tests/e2e.py
```
