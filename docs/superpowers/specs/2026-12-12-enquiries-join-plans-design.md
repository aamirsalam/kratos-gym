# Enquiries, join-form plans, QR nav button, toast fix — design

Date: 2026-12-12. Branch `feature/enquiries` off `dev`. Status: approved 2026-12-12.

## Why

TEST is live and the owner tried it. Walk-in people scan the join QR code to ask about the gym, not
only to join, and the desk wants to follow up with them later on WhatsApp. New members should say
which plan they want so the desk doesn't have to ask. The join QR is the most-used front-desk action,
so it gets the most prominent button. One toast bug made the app look broken.

## Goals

1. **Plans.** New installs start with four plans: Monthly ₹1,000 / 30 days / join fee ₹1,000;
   Quarterly ₹3,000 / 90 days / no fee (both unchanged); **6 months ₹5,000 / 180 days / no fee**;
   **12 months ₹9,000 / 365 days / no fee**. Stored plans are not migrated: on TEST the owner adds the
   two new plans in Settings → Plans.
2. **Toast fix.** A hidden toast can never stay partly on screen, whatever its height (the bug: it
   was hidden by a fixed 140px slide, less than a two-line toast plus the gap above the bottom bar).
3. **Join form.** No WhatsApp consent checkbox. New **Plan** select, filled from a public plan list,
   plus the option "Not sure yet, just asking". The request carries the chosen plan id ('' for not
   sure).
4. **Join requests (To collect)** get three actions: **Approve**, **Enquiry**, **Delete**. Approve
   creates the member on the requested plan (falls back to the first plan if the id is gone/empty).
   Enquiry moves the request to the Enquiries list and deletes the request in the same batch.
5. **Enquiries page** (new tab). One row per enquiry: name, phone, plan of interest, date received,
   last messaged date. Row actions: **Make member** (same as Approve, removes the enquiry), **Delete**
   (confirm). A checkbox per row plus "Select all"; **Send message (n)** runs the existing
   one-chat-at-a-time WhatsApp queue with the marketing template and stamps `lastMessaged` (today) on
   each enquiry when the owner taps **Sent** after its chat (review fix; opening alone does not stamp).
6. **Marketing template** in Settings, below the reminder templates. Placeholder `{name}`. Default:
   "Hi {name}, this is Kratos Gym. You asked about joining us. Reply here or come to the desk and
   we'll get you started. Reply STOP if you'd rather not hear from us." Settings warns when `{name}` is missing.
7. **Bottom nav:** `To collect · Members · (QR) · Enquiries · Settings`. The QR button is round,
   larger, accent red, lifted slightly above the bar, with a QR glyph and accessible name
   "Join QR code"; it opens the existing QR dialog (it is an action, not a tab). Enquiries tab shows a
   count badge like the existing To collect badge when there are enquiries never messaged.

## Non-goals

- PT plan or monthly add-ons (later).
- Sending WhatsApp messages automatically or in bulk (WhatsApp only allows opening one chat per tap).
- Migrating stored plans in Firestore.
- Editing an enquiry's details (delete and re-add via Make member instead).

## Anti-goals

- The public plan list must not expose `joinKey` or anything else in `studios/kratos`.
- Join pages already open/cached on phones (old join.js sending `consent:true`) must keep working.

## Data and rules

- `studios/kratos/public/plans` (new, public-read, owner-write): `{plans:[{id,name,price,days}]}`,
  at most 20. The app rewrites it inside `save()` whenever the plans' public fields differ from the
  last written copy (also once after load, so existing installs get it). join.js `getDoc`s it; on any
  failure the select shows only "Not sure yet, just asking". (Decided in a side chat; rejected:
  public reads on `studios/kratos` — leaks joinKey; plans in the QR URL — goes stale on price change.)
- `joinRequests` create rule: keys `hasOnly([name, phone, planId, consent, key, createdAt])`, requires
  `name, phone, key, createdAt`; `planId` optional string ≤ 40; `consent` optional bool. Rest as today.
- `studios/kratos/enquiries/{id}` (new, owner only): `{name ≤100, phone ≤20, planId ≤40,
  received (YYYY-MM-DD), lastMessaged (date or null), notes ≤500}` validated by `validEnquiry`. Synced
  like members/payments by adding `'enquiries'` to `COLS`.
- Settings doc gains `marketingTemplate` (string ≤ 1000).
- `sanitizeBackup` keeps `enquiries` (max 5000, same field caps, invalid date fails like members) and
  `marketingTemplate`; tests in `tests/backup.test.mjs`.

## Approaches considered

- Enquiries as a flag on `joinRequests` vs **their own collection** (chosen): joinRequests are
  publicly creatable and owner-delete only, a status flag would need update rules on a public
  collection; a private collection reuses the members sync/save path and backup.
- Public plan list: see Data and rules.
- Nav QR button as a fifth tab vs **an action button** (chosen): the QR is a dialog over the current
  screen, so it must not change the selected tab.

## Constraints

- Vanilla JS ES modules, existing style, no new dependencies. Firebase SDK 10.14.1.
- Every stored field change updates `sanitizeBackup` and `firestore.rules`, with tests (unit, e2e
  with the fake SDK, rules emulator).
- Works at 375px and desktop; keyboard and screen reader names on all new controls.

## Left to the builder

Exact copy (via /build-ui copy pass), QR glyph drawing, badge rule details, row layout.
