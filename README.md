# Kratos Gym — Members & Renewals

A web app (PWA on Firebase) for Kratos Gym: members, rolling membership plans, renewal reminders on
WhatsApp, payment receipts and income reports. One gym per Firebase project. Vanilla JS, no build step.

| | TEST | PROD |
|---|---|---|
| Branch | `dev` | `main` |
| Firebase project | `kratos-gym-test`, config in `env/test.js`, live at https://kratos-gym-test.web.app | `kratos-gym-e5cf4`, config in `env/prod.js`, live at https://kratosgym.web.app |

Push to `dev` deploys TEST; push to `main` deploys PROD; pull requests to `dev` or `main` run the tests only.
Deploys are skipped while `env/*.js` still has `projectId: 'REPLACE_ME'` or the GitHub environment has
no `FIREBASE_SERVICE_ACCOUNT` secret. The code is on GitHub at aamirsalam/kratos-gym. To set up a
Firebase project (PROD next), follow `docs/SETUP.md`.

## How billing works

Billing is rolling, not by calendar month. Each member has a `paidUntil` date (the last covered day).

- Taking a payment moves `paidUntil`, the next payment date.
  A plan's length is set in months or days. Months are stored as days (30, 90, 180, 365) and read back as 1, 3, 6 and 12
  months, so older plans follow the same rule and the payment date stays the same: join and pay on
  28 Jan, due 28 Feb. A 31st falls on the last day of a shorter month. Paying early or late keeps the date; after a full
  month away it restarts from the payment. A first payment counts from the joining date if that is less than a month back.
  Plans of other lengths, such as 15 days, count days and restart when paid late.
- Add member has **Last paid on** for someone who paid before they were added: it records that payment on its own date,
  counts the plan from that day and adds no joining fee.
- The joining fee (Monthly plan: ₹1,000) is charged on a member's first payment only, as its own record.
- Status: **Active**, **Expires soon** (1 to 3 days left), **Expires today**, **Expired**, **Not paid yet** (never paid).
- Plans are edited in Settings. Seeded with Monthly (₹1,000, 1 month, joining fee ₹1,000) and
  Quarterly (₹3,000, 3 months, no joining fee).
- **Members** has three filters: All, To pay (expired, ending within 3 days or never paid, most urgent first) and Active.
- **Morning notification** (Settings, per phone): one summary with counts only. `tools/notify.mjs` sends it, run by
  `.github/workflows/notify.yml`. GitHub runs the schedule from `main` only, so daily sending is for PROD. It can be late,
  and GitHub pauses it after 60 days without a commit (Actions, Morning notification, Enable). On TEST, re-run its last run.
  Push tokens are in `studios/kratos/devices`, readable by the owner only.
- The Home screen shows join requests, who is in today, and To collect: members expiring in 3 days, expiring today, and expired (with days
  overdue). "Send reminders" opens one WhatsApp chat at a time with the message filled in.
- **Absent** and **Stopped coming** (Members filters, shown once the attendance code exists) count days since the last
  check-in: more than 5, and 20 or more. Both numbers are in Settings, Absent members. Checking in takes a member off either
  list. Members who never checked in are in neither. Absent members can be sent a WhatsApp message, one chat at a time;
  people who stopped coming are left out of "Send reminders". Each phone keeps the last days every member came
  (`kratos-seen` in localStorage), so it reads the past 60 days of check-ins once, then only the new days, once a day.
  A new phone doesn't know about anyone last seen more than 60 days ago.
- The Members screen has status chips: All, Expired, Expires today, Expires soon, Active and Not paid
  yet, each with a count. Expired lists the most recently expired first; the others list whoever runs
  out soonest first.

## Join QR code (new members add themselves)

The round QR button in the middle of the bottom bar (or Settings → Join QR code) shows a QR code, its
link (Copy) and a Print button. A new member scans it at the desk and opens `join.html?k=<joinKey>`, a
public page with no sign-in, where they send their name, mobile number and the plan they want (or
"Not sure yet, just asking"). The request appears at the top of Home (with a nav badge).
**Approve** adds them as a member on the plan they picked, with no payment yet, and opens Take payment;
**Enquiry** moves them to the Enquiries page; **Delete** removes the request. A request whose phone
matches a current member shows "Same phone as …".

The join page reads plan names and prices from `studios/kratos/public/plans`, the only public document.
The app rewrites it whenever plans change. If it can't load, the page still works with "Not sure yet".

## Attendance QR code (members check themselves in and out)

Settings → **Attendance QR code** shows a second QR code, with its own link, Copy, Print and **Make a new code**.
Put it at the door. A member scans it, types their **member ID** (the phone remembers it) and taps
**I'm here**. That saves one visit for that member for the day: `studios/kratos/visits/<day>_<member ID>`,
`{no, at, how, key}`. The page says **Hearty welcome <first name>**. **Check out** under the form opens the
check-out form: the member types their ID again and the visit gets the time they left (`out`), once.
A success screen goes back to the form after 30 seconds (8 on a desk phone), so an old screen can't pass as today's.

**After the first time, the scan is enough.** The phone keeps the member ID and first name, so the page opens on
**Hi <first name>** instead of the form. It waits 1.2 seconds, so **Not you?** on a borrowed phone is in time, then
checks them in and the same card shows a green tick. Locking the phone saves at once; a page that wakes up more
than a minute after the scan saves nothing. If it can't save, the card says why, with **Try again**. A second scan
the same day shows a **Check out** button. **Not you?** forgets the ID and name. Once used, the door code is
removed from the address bar, so a reload or a restored tab asks for a new scan. The desk phone always asks for
the ID.

**Member IDs.** Every member has a fixed number from 1, separate from the Admission no. The first time the app
loads, members are numbered by joining date, and members who joined the same day A–Z; each new member gets the
next number. Numbers never change. A backup keeps them; a repeated number is dropped and that member gets a new one.

**Greeting.** The owner app keeps one public doc per active member in `studios/kratos/greet/<id>`, holding only
`{n: first name}`. The id is a SHA-256 of the check-in key and the member ID, and the rules allow reading one doc
by its id but not listing them. An ID with no greeting doc is refused on the page ("No member has ID 57"), so
inactive members are checked in from their member page. **Make a new code** replaces every id.

**The trade-off, agreed with the owner:** member IDs are short, so someone with the door link could try numbers
to learn members' first names, or check someone else in or out. The page shows nothing but a first name.

A second check-in the same day says "Already checked in"; a second check-out says "Already checked out". An old
code says to scan the code at the door: the app publishes a SHA-256 hash of the current key in `public/checkin`,
so the page can tell without seeing the key. Visits saved before member IDs (`<day>_<10 digits>`, `{phone}`)
still show against the right member.

Home shows **In today: N**, which opens today's list with the time, member ID and name (or "Not a member"),
when they left and how long they stayed, the plan status, and **Remove** for a check-in made by mistake. Each
member page shows the member ID, lists their visits from the last 30 days and has a **Check in** button for the
desk, which works without a phone number. Visits and the check-in key are not in backup files.

**Reads.** The app listens to today's visits only, so a fresh start reads one day (about 100 documents), not a
month. The day picker in In today reads a past day once. Opening a member page reads that member's last 60
visits once, any age. That query uses the two `visits` indexes in `firestore.indexes.json` (`no` + `at`,
`phone` + `at`). The deploy workflow sends only hosting and rules, so deploy the indexes once by hand:
`firebase deploy --only firestore:indexes --project <test or prod>`. Until they are built, the member page
reads all of that member's visits without ordering and sorts them in the app, which works but reads more.

## Visit goals (Settings → Visit goals)

Off by default. When on, the check-in screen shows the member's progress toward a goal of some visits a week,
every 2 weeks or a month, their streak (periods in a row that reached the goal) and a medal at visit counts.

- **Sundays are off**, so a goal is at most 6 a week, 12 every 2 weeks or 24 a month.
- **Holidays**: add closed days in Settings. A period with holidays asks for no more visits than the days the gym
  is open, and a period closed throughout does not break a streak. Holidays older than 100 days are dropped.
- **Streak grace**: a tick lets a streak survive one missed period; two missed in a row end it.
- **Medals**: tick the visit counts that get one (10 to 1,000). 10 and 25 are bronze, 50 and 100 silver, 150 and up
  gold; reaching the goal is gold too. **Confetti** can be turned off; the medal still shows.
- **Welcome screen time**: Settings sets how long the welcome stays on a member's own phone (10 to 60 seconds,
  30 by default). The desk phone always uses 15 seconds.

All of these ride in the one `public/checkin` record the check-in page already reads, so they cost no extra
Firestore reads or writes.

## Admission details

Add member and Edit member have an **Admission details** group with the fields from the paper admission
form: admission no., age, gender, second phone, address, guardian, gym experience, goal, health notes
and a **Signed the paper terms** tick. The join page asks for the same details and requires the terms
tick; approving a request records the terms as accepted online. Date of birth, religion, caste and
body measurements are not stored.

Health notes are personal health data. They are included in the members CSV and in backup files, so
keep those files private and delete old copies you no longer need.

## Enquiries

The Enquiries tab lists people who asked but haven't joined, newest first, with the plan they asked
about and when they were last messaged (the tab badge counts people not messaged yet). Tick people
and tap **Send message** to open their WhatsApp chats one at a time with the message from
Settings → WhatsApp messages → Message to enquiries. After sending each one, tap **Sent** so it is
marked as messaged (**Not sent** leaves it unmarked). **Make member** adds them like Approve.

- `joinKey` is 24 random characters in the settings document, made the first time the QR card is
  opened. **Make a new code** replaces it, and old printed codes stop working.
- `joinKey` is never written to a backup file; restoring a backup or erasing all data keeps the
  current key.
- `firestore.rules` lets anyone create a join request only with name, phone, an optional `planId`,
  the optional admission details (see below), `terms`, the current `joinKey` and a server timestamp (`consent:true` is still accepted from join pages
  cached before the plan choice). Only allowlisted accounts can read or delete
  requests; nobody can change one. The page also has a hidden honeypot field for bots.
- Firebase App Check (reCAPTCHA Enterprise, `public/appcheck.js`) starts on every page before Firestore: the
  app, the join page and the check-in page. Once App Check is enforced on Firestore in the console, only
  this site can write, so a script holding the printed key can't flood join requests or check-ins. It uses
  the same site key as the form scan (`scan.recaptchaKey`); with no key set, App Check stays off. See
  `docs/SETUP.md` → App Check on Firestore.
- The join page needs the app deployed (it has no URL before that), and the service worker never
  caches it.
- `tests/rules.emu.mjs` runs `firestore.rules` in the Firestore emulator (see Tests). Still send one
  real request in TEST before printing the QR code.

## Data model (Firestore)

```
studios/kratos                 { plans:[{id,name,price,days,joinFee}], waTemplate, receiptTemplate,
                                 marketingTemplate, lastBackup, joinKey|null }
studios/kratos/public/plans    { plans:[{id,name,price,days}] }   (public: read by join.html)
studios/kratos/joinRequests/{id} { name, phone, planId?, key, createdAt }   (from join.html)
studios/kratos/enquiries/{id}  { name, phone, planId, received, lastMessaged|null, notes }
studios/kratos/members/{id}    { name, phone, joined, planId, paidUntil|null, active, notes, left? }
studios/kratos/payments/{id}   { memberId, kind:'join'|'plan', planId, amount, date, mode,
                                 coverStart?, coverEnd?, prevPaidUntil? }   (cover fields on plan payments)
access/allowlist               { emails:[...] }   (edited in the Firebase console only)
```

Dates are `YYYY-MM-DD` local dates. `paidUntil` is kept on the member document so a scheduled job
can query it later (for example, members expiring in 3 days).

## Theme

`env/*.js` holds a `theme` object (`name`, `accent`, `accentDark`, `accentText`, `logoText`). It is
applied at startup as CSS custom properties, the browser theme colour and the page title. If you
change the accent, also change `theme_color` in `public/manifest.json` (a test checks they match) and
keep the contrast tests in `tests/branding.test.mjs` passing.

The logo is `public/logo.svg` (a K whose leg ends in a weight plate, red on near-black). After changing
it, run `python tools/render-icons.py` to remake `icon-192.png`, `icon-512.png` and
`icon-maskable-512.png`.

## Tests

```
node --test tests/*.test.mjs
pip install playwright && python -m playwright install chromium && python tests/e2e.py
npx --yes firebase-tools@13 emulators:exec --only firestore --project demo-kratos "node --test tests/rules.emu.mjs"
```

The last line tests `firestore.rules` in the local Firestore emulator (needs Java 11+; `demo-kratos` is a
fake project, nothing real is touched). It covers the allowlist, member and payment field checks, and who
can create, read, edit or delete join requests. CI runs all three before any deploy.

`tests/qr.test.mjs` checks `public/qr.js` against reference QR codes in `tests/fixtures/qr.json`, made by
`python tools/make-qr-fixtures.py` (needs `pip install segno`; only to remake the fixtures).
