# Member ID, check-in by ID, check-out, removing visits

Date: 2026-12-18. Branch: `feature/member-id`.

## Why

The gym's members want to check in with a short member number instead of their mobile number, and
they want that number to start at 1. They also want to mark when they leave, and the desk needs a way
to undo a check-in made by mistake.

## Goals

1. **Member ID.** Every member has a whole number, starting at 1. Existing members (100+) are numbered
   once, in joining-date order; members who joined on the same date go in name order (A–Z). Every new
   member gets the next number. A member keeps their number for good. It is separate from the
   existing **Admission no.** (the number on the paper form), which stays as it is.
2. **Check in with the member ID.** The check-in page asks for the member ID instead of the mobile
   number. Success shows **"Hearty welcome <first name>"**, then "You're checked in." and the time.
3. **Check out.** The check-in page has a link to a separate check-out screen. The member types their
   ID again and is checked out. The owner app shows when each person left.
4. **Remove a visit.** In the owner app's "In today" list, each visit has a Remove button, with a
   confirm, so the desk can undo a mistake.

## Non-goals

- No protection against guessing. Decided with the owner: IDs 1–120 can be guessed, so someone with
  the door link could see a member's first name or check someone else in or out. To limit this, the
  public page only ever shows a first name, never other details.
- No "how long you stayed" on the public check-out screen: the page cannot read visits, and opening
  them up would show anyone's check-in times. The owner app shows the duration instead.
- No renumbering. Numbers never change after they are given out, even if a joining date is edited.
- No member cards or receipts.

## Anti-goals

- Two members with the same ID.
- A member's number changing after it has been given out.
- Losing old visits saved under mobile numbers.

## Design

### Data

- Member field `memberNo`: integer 1–99999. Added to `validMember` in `firestore.rules`,
  `sanitizeBackup` in `public/backup.js` (dropped if not a whole number in range, or if another member
  in the file already has it), the member CSV export and the member page.
- **Numbering** (`public/visits.js` or a small helper, unit tested):
  `assignNumbers(members)` returns the members that need a number, with their new number. Members
  without `memberNo` are sorted by `joined`, then by name (case-insensitive), and numbered from
  `max(existing memberNo) + 1`. On first run nobody has one, so they get 1, 2, 3… in joining order.
- The owner app runs it once data has loaded from the server (same point as `syncGreet`), and when a
  member is added (Add member, approving a join request, a scanned form). The number is shown, not
  edited.
- Known limit: two phones adding a member at the same moment while offline could pick the same
  number. The gym has one owner device in practice; the member page warns if a number is shared.

### Visits

- New visit id: `<day>_<memberNo>`, data `{no, at, how, key?, out?}`.
- Old visits (`<day>_<10-digit phone>`, `{phone, ...}`) stay readable; the owner app matches a visit
  to a member by `no`, or by phone for old ones. The rules keep accepting the old shape so a check-in
  page cached on someone's phone keeps working until it updates.
- `out`: server time of check-out. The rules let the public page add only `out` (and `key`), only
  with the current check-in key, only once, and only on a visit that exists.
- The owner can delete any visit (already allowed by the rules).

### Greeting list

- `greet/<id>` keeps the same shape `{n: first name}`. Its id becomes
  `SHA-256(checkinKey + ':' + memberNo)` instead of the phone number, for every active member (a phone
  number is no longer needed). The next sync replaces all the old ids.

### Check-in page (`checkin.html`)

- Field **Member ID**: digits only, `inputmode="numeric"`, 1–5 digits.
- On submit: look up the greeting doc first. No doc → "No member with ID 57. Check the number or ask
  at the desk." and nothing is saved. Then save the visit.
- Success: heading "Hearty welcome Arjun", "You're checked in.", the time, the daily line.
- Already in today: "Already checked in" screen, as now, with the first name.
- A personal phone remembers the member ID (not the phone number). Desk mode remembers nothing and
  resets after 8 seconds, as now.
- Success screens expire: on a personal phone the check-in and check-out success screens go back to
  the form (ID kept) after 30 seconds, so an old screen cannot be shown as today's. Desk: 8 seconds.
- Link under the form: **Check out**. It shows the check-out form: Member ID and a **Check out** button,
  plus a link back to check in.
- Check-out success: heading with the first name, "You're checked out." and the time. Not checked in
  today → "You haven't checked in today." Already out → "You've already checked out today."
- All final wording goes through the wording pass during the build.

### Owner app

- Member page: "Member ID 12" near the name. Members list shows the ID; search finds a member by ID.
- "In today": each row shows the member ID, name, time in, and "Left 7:40 pm · 1 h 20 m" or nothing
  if still in. The summary line says how many are in now. A **Remove** button on each row, with a
  confirm naming the member and the time.
- Member page Visits card: shows the left time too. Its **Check in** button uses the member ID, so it
  works for members without a phone.

## Approaches considered

1. **Member ID only (chosen by the owner).** Shortest to type. Guessable; accepted.
2. Member ID plus the last 4 digits of the phone. Not guessable, but slower to type and blocks
   members without a phone on file. Not chosen.
3. Replace Admission no. with the member ID. One number, but paper forms would stop matching. Not
   chosen; the member ID is a separate field.

## Left to the builder

- Exact layout and copy (via /build-ui and the wording pass), test names, where `assignNumbers` lives.

## Builder check (my own read)

- Members whose joining date is missing: the backup restore already fills it; numbering treats a
  missing date as last. My call.
- Inactive members get a number too (they may come back), but have no greeting, so they cannot check
  in from the page; the desk can still check them in. My call.
