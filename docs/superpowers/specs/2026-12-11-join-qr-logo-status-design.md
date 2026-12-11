# Join QR, new logo, status filter: design

Date: 2026-12-11. Branch: `feature/rolling-billing` (same branch, no merge, no remote).

## Why

The owner wants less typing at the front desk and an app that looks like their gym.

- New joinees should enter their own name and phone by scanning a QR code. The owner then approves them.
- The app icon still shows the old art. It should be a Kratos Gym mark.
- The owner wants to see members by status (expired, expiring soon and so on), not only alphabetically.

Already there, no change: bulk reminders ("Send reminders (N)" queue, one WhatsApp chat per tap) and Take payment.

## Goals

1. A QR code in the app. When scanned, it opens a public join form. The form creates a **join request**, not a member.
2. Join requests show up in the app. The owner can **Approve** one (it becomes a member with "Not paid yet") or **Delete** it.
3. A new Kratos Gym logo for the app icons, header, sign-in card and join page.
4. Status filter chips on the Members tab.

## Non-goals

- Payment on the join page. The owner still uses Take payment.
- Choosing a plan on the join page. The owner picks it at Take payment, so the join page needs no plan data.
- Photos, ID documents or address.
- WhatsApp Business API or automatic messages.
- Deploying. The join page needs a deployed URL to be usable on a phone; deploying stays the owner's step.

## Anti-goals (a failure even if it works)

- A stranger can read member data, or the join-request list, through the public page.
- A photo of the QR lets anyone flood the member list. Requests stay apart until approved.
- New npm/CDN dependencies or a framework.

## Approaches considered

- **A. Join form, then the owner approves (picked by the owner).** Strangers can only add requests. Only the owner turns them into members.
- B. Join form adds members directly. Rejected: anyone with the link can fill the list with junk.
- C. QR opens WhatsApp with a prefilled message. Rejected: saves the owner almost no typing.

## Design

### Join link and key

- Settings get a new field, `joinKey`: 24 random characters from `crypto.getRandomValues`. It is created the first time the owner opens the Join QR card.
- Join URL: `<app origin>/join.html?k=<joinKey>`.
- Settings → **Join QR** card shows:
  - the QR code (large, black on white so any camera reads it),
  - the link as text with a Copy button,
  - **Print** (a page with only the QR and "Scan to join Kratos Gym"),
  - **Make a new code**, which replaces the key. Old printed codes stop working. It asks for confirmation first.
- `joinKey` is **not** part of backups. Restoring a backup keeps the current key. `sanitizeBackup` ignores any `joinKey` in a file, and a test pins this.

### QR encoder

- `public/qr.js`: our own small encoder, because no dependencies are allowed.
  - Byte mode, error correction level M, versions 1 to 10 (up to about 213 bytes, plenty for the URL).
  - Picks the best of the 8 masks.
  - Returns a boolean matrix. The app draws it as an SVG `<rect>` path, so no canvas is needed.
- Throws a plain error when the text is too long.
- Unit tests check the encoder against reference matrices for fixed inputs, built once with a reference implementation at test-writing time and stored as fixtures. They also run a decode round trip if a decoder is available; that's the builder's call (see below).

### Join page (public)

- New files: `public/join.html` and `public/join.js`, using the same Firebase SDK, env config and CSP as the app.
- No sign-in. Fields:
  - Name (required, max 100),
  - Phone (required, max 20, same format check as `waNumber`),
  - a required checkbox: "Kratos Gym may message me on WhatsApp about my membership."
- A hidden honeypot field. If it is filled, the page shows success but writes nothing.
- On submit it writes `studios/kratos/joinRequests/{auto-id}` with `{name, phone, consent: true, key, createdAt: serverTimestamp()}`.
- After that: "Thanks, {name}. Show this screen at the desk." with the time.
- Errors in plain words:
  - "This code is out of date. Ask at the desk for the new one." (the key was rejected)
  - "No internet. Try again."
- The page shows the Kratos logo and the same dark theme. It works at 320px.
- The service worker does not cache `join.html`, since it needs the network anyway.
- If the env config is `REPLACE_ME`, the page says the gym hasn't finished setup.

### Firestore rules

- `match /studios/{s}/joinRequests/{id}`:
  - `allow create` with **no sign-in**, only if:
    - the keys are exactly `name, phone, consent, key, createdAt`,
    - `name` is a string of 1 to 100 characters, `phone` a string of 1 to 20,
    - `consent == true`, `createdAt == request.time`,
    - `key == get(/databases/$(db)/documents/studios/$(s)).data.joinKey`.
  - `allow read, delete: if allowed()`. No update.
- Members and payments rules are unchanged.
- The rules can't be run here (no emulator). This is stated as unverified; the builder adds an emulator test file that runs when the emulator is present.

### Join requests in the app

- A listener on `joinRequests` (owner only), kept apart from `state.members`.
- **To collect:** when there are requests, a top section "Join requests (n)". Each row shows name, phone and how long ago, with **Approve** and **Delete**.
- **Approve:**
  - creates a member `{name, phone, joined: today, planId: first plan, paidUntil: null, notes: '', active: true}`,
  - deletes the request,
  - then opens Take payment for the new member. Cancel just leaves them as "Not paid yet".
- **Delete** asks first.
- A phone number that matches an existing member shows "Same phone as {name}" on the request row. It doesn't block the approval.
- The nav badge on To collect counts join requests too.

### Status filter (Members tab)

- A row of chips above the list, each with a count: **All, Expired, Expires today, Expiring soon (1–3 days), Active, Not paid yet**.
- Status uses the existing `statusOf`.
- The chosen chip is kept in `ui.status` for the session. Search applies inside the chosen status.
- Sorting:
  - Expired: most recently expired first.
  - Expires today, Expiring soon and Active: soonest end first.
  - Not paid yet and All: by name, as today.
- Archived members follow the existing "Show past members" toggle.
- The chips are buttons with `aria-pressed`. On a phone they scroll sideways if they don't fit.

### Logo

- A Kratos mark: a bold geometric K whose lower leg ends in a barbell plate. Red `#D7263D` on near-black `#121212`, flat, with no gradient or text inside the icon.
- Source: `public/logo.svg`. PNGs at 192 and 512, plus a maskable 512 with safe padding. They are rendered from the SVG by `tools/render-icons.py` (Playwright, already a dev tool) and committed.
- Used in: the manifest icons, `<link rel=icon>`, the header, the sign-in card and the join page.
- The owner sees it in the browser before it is committed.

## Stored-field changes

- `settings.joinKey` (string, 24 chars): not backed up, restore keeps the current one.
- New collection `joinRequests`: not backed up (temporary).
- Members created by Approve use the existing member fields, so the backup format is unchanged.

## Testing

- Unit:
  - QR encoder (fixtures, capacity error),
  - `sanitizeBackup` ignores `joinKey`,
  - status filter sort and count helper (in `billing.js`, next to `statusOf`).
- e2e (fake SDK):
  - the join page submits a request,
  - a wrong key is rejected (the fake checks the key like the rules do),
  - the honeypot writes nothing,
  - the request appears in To collect,
  - Approve creates the member and opens Take payment,
  - Delete removes the request,
  - the duplicate-phone hint shows,
  - each filter chip's members and order are correct,
  - the QR card renders an SVG,
  - Make a new code changes the key.
- Branding test: also scans `join.html` and `join.js`. Icons match the manifest.

## Left to the builder

- Exact QR fixtures and whether a decode round trip is possible without new dependencies.
- The exact logo geometry, within the brief above.
- Chip styling and the request-row layout, within the existing tokens.

## Unverified until deploy

- Firestore rules, and the join page on a real phone camera over a real URL.
