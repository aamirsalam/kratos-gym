# Admission form: new member fields, terms, and form scan

Date: 2026-12-13. Status: draft for owner approval.

## Why

Kratos Gym signs up members on a paper "Membership Form" (two pages: details, then
Terms and Conditions). The app holds only name, phone, plan and dates. The owner
wants each member profile to hold the useful parts of the paper form, new members to
fill the same details and accept the terms on the join page, and existing paper forms
to be brought in by photographing them instead of retyping.

## Goals

- Member profile holds the fields in the table below.
- The join page (QR code) asks new members for the same fields and for acceptance of
  the terms, in one quick step.
- The owner can scan page 1 of a paper form; the app fills the Add member form for
  the owner to check and save.

## Non-goals

- No storage of religion, caste, date of birth, height, weight, chest or arm size,
  even though the paper form has them.
- No member photo (Firebase Storage needs the paid plan).
- No automatic saving from a scan: the owner always confirms.
- No change to billing, plans or how paid-until is worked out.

## Anti-goals (failure even if it "works")

- A scan that silently stores data the owner did not see.
- Real member forms sent to the free Gemini tier before the owner chooses to (see Scan).

## Fields

| Paper form | App field (key) | Type and limit | Join page | Scan |
|---|---|---|---|---|
| Admin no. | Admission no. (`admissionNo`) | text, 20 | no (owner) | yes |
| Admin date | Joined on (`joined`, exists) | date | no (owner) | yes |
| Member name | Name (`name`, exists) | text, 100 | yes, required | yes |
| Address | Address (`address`) | text, 300 | yes | yes |
| Phone: Mob | Phone (`phone`, exists) | 10 digits | yes, required | yes |
| Phone: Res | Second phone (`phone2`) | 10 digits | yes | yes |
| Gender | Gender (`gender`) | male / female / other | yes | yes |
| Age | Age when joining (`age`) | whole number 5 to 100 | yes | yes |
| Guardian name & mob. | Guardian name (`guardianName`), guardian phone (`guardianPhone`) | text 100, 10 digits | yes | yes |
| Type of membership | Plan (`planId`, exists) | plan id | yes (exists) | no, owner picks |
| Previous experience (terms item 11) | Gym experience (`experience`) | text, 100 | yes | yes |
| Target | Goal (`goal`) | text, 200 | yes | yes |
| Illness before joining (terms item 15) | Health notes (`health`) | text, 500 | yes | no (it is on page 2, which is not scanned) |
| Terms acceptance | `termsAt` (date accepted), `termsVersion` (number), `termsHow` ('online' or 'paper') | | yes, required tick | owner ticks "Signed the paper terms" |

Rules for every field:
- Phones: digits only after removing spaces, dashes, a leading +91 or 0; must be 10 digits
  or empty (name and main phone stay required where they are today).
- All new fields are optional, so existing members stay valid.
- Every new field goes through `sanitizeBackup` (whitelist, length caps, tests),
  the Firestore rules (members and joinRequests, with emulator tests), the member page
  and the Excel download.

Admission no.: the Add member form suggests the next number (highest numeric
admission no. + 1); the owner can change it. Duplicate admission numbers get a warning.

## Terms (English, version 1)

Items 11 and 15 of the paper terms become the Gym experience and Health notes fields.
Item 14 becomes the tick box. The rest, translated from the Malayalam paper form, with
item 9 naming Kratos Gym:

1. Indiscipline is not allowed for any reason.
2. Exercise only as your trainer instructs. Otherwise the gym is not responsible for any accident.
3. Keep money, phones and other valuables safe yourself when you come to train.
4. Bring a T-shirt, tracksuit, towel, face mask and gloves every time you train.
5. Pay the fee every month on your admission date. Otherwise you cannot train.
6. If you pay monthly and stop for 3 months in a row, you must take a new admission when you return.
7. Fees paid are not refunded for any reason.
8. Put equipment back where it belongs after use.
9. Kratos Gym is not responsible for physical or mental injury, or death, during training.
10. You alone are responsible for any loss or damage caused by your carelessness while exercising.
11. Members under 15 must come with an adult.
12. If you are not happy with your progress, please tell the management.

Tick box: "I have read and agree to these terms." Submitting needs the tick.

The terms live in one place in the code with a version number; changing them bumps the
version, so the app can show who accepted which version.

## Join page

Same page as today, longer form, grouped:
- You: name, phone, second phone, gender, age, address.
- Guardian (optional): name, phone.
- Training: plan (exists), gym experience, goal, health notes.
- Terms: a short scrolling box with the 12 terms, then the required tick.

The join request then shows these details in To collect, and approving copies them onto
the new member.

## Scan (owner side)

Placement: a "Scan admission form" button at the top of the Add member dialog (with
a line camera icon), and next to "Add a member" on the empty Members screen.

Flow: tap, take or pick a photo of page 1, the app shrinks it (longest side 1600px,
JPEG) and sends it to Gemini through Firebase AI Logic (Gemini Developer API backend)
with a JSON schema listing only the scannable fields above. The app keeps only those
keys, validates them, and fills the form. Scanned fields are marked "From scan, check".
The photo is not kept. Duplicate warning when the phone or name matches an existing
member. Plan and paid-until are chosen by the owner as today.

Model: `gemini-3.8-flash` (free tier, image input, stable). Kept in one setting so it can
change without other edits.

Technical needs:
- Firebase JS SDK moves from 10.14.1 to 13.5.0 everywhere (app, join page, service worker
  cache, the test fake SDK), because AI Logic needs a newer SDK and all modules must match.
- App Check with reCAPTCHA Enterprise is required (Firebase enforces it for AI Logic).
  The owner creates the key and registers it for the TEST project; the site key is
  public and goes in `env/test.js`. Steps will be in docs/SETUP.md.
- The Content-Security-Policy in firebase.json allows the Gemini and App Check endpoints.

Free tier and privacy: Google's free tier says "Content used to improve our products".
The scan is switched on for TEST only (a flag in env/test.js) and is tried with fake
forms. PROD keeps it off until the owner decides, then it is one flag in env/prod.js.

## Testing

- e2e with a fake AI module returning canned fake-form data: scan fills the right fields,
  ignores extra keys (for example caste), phone validation, duplicate warning, "from scan"
  marks, nothing saved without Save.
- e2e for the join page: new fields, the terms tick blocks submit, approval copies fields.
- Unit tests for `sanitizeBackup` on every new field and for phone normalising.
- Rules emulator tests for the new member and join request fields.
- Three fake admission form images in tests/fixtures for trying the scan on TEST.

## Approaches considered

- AI scan in the cloud (chosen): reads handwriting; needs App Check and the SDK upgrade.
- Text recognition on the phone: free and private, but weak on handwriting.
- Photo beside a form, no reading: cheapest, saves little time.

## Left to the builder

Exact layout of the longer join form and member page, icon drawing, wording of hints.
