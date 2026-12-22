# Same payment date, back camera, paid-up button, new-member screen

Approved in chat on 2026-12-22.

## Goals
1. **Same date every month.** Plans of 30, 60, 90 ... 330 days count as 1, 2, 3 ... 11 months; 360 and 365 days as 12.
   Other lengths stay in days. `paidUntil` is the due date: join and pay on 28 Jan, due 28 Feb.
   - First payment counts from the joining date if that is less than a month before the payment.
   - Paid late: the date stays. Away a full month or more: it restarts from the day they pay.
   - A 31st falls on the last day of a shorter month and returns to the 31st after it.
   - Dates already saved stay and repeat from there.
2. **Back camera.** On Android, Scan a paper form opens a camera screen in the app, on the back camera.
   If the camera is refused or missing, the phone's own camera is one tap away. iPhone keeps its own menu.
   Hosting allows `camera=(self)`; it was blocked.
3. **Paid up.** With more than 3 days left, the member page shows a tick by Paid until and a quiet Pay in advance button.
4. **New member.** After adding, approving or converting someone, a screen shows the member ID, with
   Send welcome on WhatsApp and Take payment.

## Approaches
- Months from the plan's days (chosen): no new stored field, no rules change, old plans just work.
- A `months` field on plans and payments: clearer data, but needs new rules, backup and migration.

## Not included
- An editable welcome message. Moving existing members back to their joining date.

## Tasks
Each one test first: billing.js, app labels, member page and new-member screen, camera, README, full run, review.
