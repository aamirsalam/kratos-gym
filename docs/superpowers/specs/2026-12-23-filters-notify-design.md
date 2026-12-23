# Three member filters and a morning notification

Approved in chat on 2026-12-23.

- **Members filters:** All, To pay, Active, on one row. To pay is everyone expired, ending today, ending within 3 days or
  not paid yet, most urgent first. Rows keep their own status label. The line above shows only the member count.
- **Morning notification:** one summary for the owner, on each phone that turns it on in Settings. Counts only, no names:
  ending today, ending soon, expired yesterday, join requests waiting. Nothing to report means nothing is sent.
- **How:** the phone's push token is kept in `studios/kratos/devices`. `tools/notify.mjs`, run by GitHub's scheduler,
  reads the paid-until dates and sends through Firebase Cloud Messaging with the deploy account. Free on the Spark plan.
- **Considered:** Cloud Functions (needs the paid plan); one message per member (noise, and names on the lock screen).
- **Limits:** GitHub's scheduler runs from `main` only, can be late or skip, and pauses after 60 days without changes.
  So the daily run is for PROD; on TEST a run happens when these files change, or by re-running it.
- **Not included:** messages to members. They do not have the app; WhatsApp reminders stay.
