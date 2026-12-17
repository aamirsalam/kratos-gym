# Daily check-in (digital register) — design

## Why
Every member writes their own name in a paper register when they come in. Nobody reads it later; it is
kept for accountability. The owner asked for a digital version. The point is that **the member marks
themselves in**, so the record shows they did it, as their own line in the book does today.

## Goals
- A member marks themselves in from their own phone in a few seconds; one tap after the first visit.
- The owner can see who came today, and the visits of any member.
- One record per member per day, with the time it was made.

## Non-goals
- Attendance reports, charts, streaks or "who stopped coming" lists.
- Check-out times, member accounts or member sign-in.
- Any change to billing, reminders or the join page.

## Anti-goals (a failure even if it works)
- The public page shows any member's name or phone, or lets someone list members.
- Checking in takes longer than writing in the book.

## Approaches considered
1. **QR code at the door, member's own phone** (chosen by the owner). No hardware; same pattern as the
   join QR. Needs the member's phone and internet; anyone can type a friend's number, as anyone can
   write a friend's name in the book.
2. Shared tablet at the desk with a keypad. Works without a smartphone, but needs a spare device that
   is always on and signed in to the owner's account, which exposes member and payment data.
3. Member card scanned by the desk. The desk marks people in, which misses the point.

## Design

### Member: check-in page (`checkin.html?k=<checkinKey>`)
- Opened from a printed QR code at the door. No sign-in.
- One field: **Mobile number**, and one button: **I'm here**.
- The number is remembered on that phone, so later visits show it filled in: one tap.
- Success: "You're marked in" with the time and the last 4 digits of the number (••••0466).
  No name is shown, because the page cannot look up members.
- A second check-in the same day: "You're already marked in today."
- Wrong or old code: "Scan the code at the door." Offline: says it needs a connection.

### Owner: in the app
- **Settings → Check-in QR code**: the same dialog as the join QR (Copy link, Print, Make a new code),
  with its own key, so replacing one printed code does not break the other.
- **To collect** gets a row "In today: N" that opens today's list: time, name, and the member's
  status chip (so an expired plan is visible). A number that matches no member shows as
  "Not a member" with the number.
- **Member page** gets "Visits" (the last 30 days, newest first) and a **Mark in** button for the desk,
  for a member who has no phone with them. Desk entries are labelled "by desk".

### Data
- `studios/kratos/visits/{YYYY-MM-DD}_{10-digit phone}` → `{phone, at, how: 'qr'|'desk', key?}`.
  The id makes one visit per number per day without any lookup.
- Rules: anyone holding the current `checkinKey` may **create** a visit (never read, change or delete);
  `at` must equal the server time; the id's date must be within a day of the server time; the id's
  phone must equal `phone`. The owner (allowlist) may read and delete, and create desk visits.
- `checkinKey` is a new settings field, made the first time the dialog opens, like `joinKey`, and left
  out of backup files like `joinKey`.
- Visits are **not** in backups and not in the app's synced state (like join requests). The app loads
  only the last 30 days; older visits stay in the database untouched.
- Volume: about 100 visits a day is 3,000 small documents a month, well inside the free tier.

## Builder's calls (mine, open to change)
- Separate key and QR for check-in rather than reusing the join QR.
- "In today" lives on To collect, not a new tab.
- 30 days of visits on the member page; nothing older is shown.
- Status chip on today's list.
- Copy is final after /clean-copy and /wording.

## Left to the builder
Page styling (matches join.html), exact rule expressions, how the 30-day listener is set up, tests.
