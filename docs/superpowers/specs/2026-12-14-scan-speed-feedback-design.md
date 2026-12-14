# Faster form scan, scanning animation and sound, tick fix

Date: 2026-12-14. Branch: feature/scan-speed from dev. Scope: TEST only (scan is off on PROD).

## Why
The first real scan on TEST took over 30 seconds with only the text "Reading the form…" on the button.
The desk needs it faster, and needs to see and hear that it is working so nobody taps twice or gives up.
On the same screen the "Signed the paper terms" tick is squashed and overlaps the duplicate warning.

## Goals
1. Cut scan time: lower model thinking, and start loading the scan code, reCAPTCHA and App Check on the
   Scan tap, while the camera or gallery is open.
2. Measure: on TEST, the toast after a scan shows how long it took and where the time went
   (for example "Took 6.1 s: setup 0.8 s, photo 0.3 s, model 5.0 s").
3. While scanning, show the photo with a sweeping red scanner line, a seconds counter and Cancel scan,
   with a soft chirp about every second. The existing beep plays on success.
4. Fix the tick: the label reuses the existing `.tickl` class instead of `.tick`, which the Enquiries
   checkboxes already use (that rule squeezed the whole label to 22 px).

## Non-goals
- No change to which fields are read, the prompt, the marks, or what is stored.
- Photo size stays 1600 px unless the timings show the upload or resize is slow (then a follow-up).
- No vibration, no sound files, no new libraries.

## Anti-goals
- Loading reCAPTCHA for gyms or users who never tap Scan.
- A chirp that keeps going after the scan ends, fails, is cancelled or the dialog closes.
- Motion for people who set "reduce motion".

## Approaches considered (user picked A, with Cancel)
- **A. Photo with scanner line (picked):** the scan button turns into a card with the photo thumbnail,
  a red line sweeping over it, "Reading the form…", a seconds counter and Cancel scan. Clearest
  "scanning" signal; shows which photo is being read.
- B. Button only: a bar sweeps across the dashed button. Smallest, easy to miss once scrolled.
- C. Fields shimmer: reads as loading, not scanning; weak on the dark theme.
Sound (user picked): soft scanner chirp about every second, then the success beep. Rejected: rising hum
(tiring over 10 s+), silent.

## Design
- **Thinking:** `generationConfig.thinkingConfig = { thinkingLevel: cfg.thinking || 'MINIMAL' }` in
  scan.js; `env/test.js` gets `thinking: 'MINIMAL'` so it can be changed to 'LOW' without code edits.
- **Warm-up:** the Scan tap imports scan.js and calls a new `warm(app, cfg)` that sets up App Check and
  the model once (the same setup readForm uses). Still nothing loads before the first Scan tap.
- **Timeout:** requests give up after 60 s (SDK default is 180 s) with "Couldn’t read the form. Try a
  clearer photo."
- **Cancel:** readForm takes an AbortSignal and passes it to generateContent. Cancel aborts, stops the
  chirp, restores the Scan button, leaves the form as typed, no toast error, no beep. Closing the dialog
  also cancels.
- **Card:** thumbnail from a local object URL of the chosen photo (revoked when done; never stored or
  sent anywhere else). Line moves with `transform` only, about 1.6 s per sweep down and back up, eased.
  `prefers-reduced-motion`: the line stays still and the card pulses its opacity instead.
  Counter updates once a second; screen readers get "Reading the form" once (aria-live polite), not
  every second.
- **Chirp:** Web Audio, short (about 40 ms) quiet high sine, one per second, started from the same
  AudioContext the Scan tap already primes. iPhone on silent: no sound.
- **Timing toast (TEST only):** shown only when `ENV.name === 'test'`, appended to the existing
  "Check the details, then tap Add" toast.

## Left to the builder
Exact chirp pitch and volume, line colour weight and glow, card layout spacing, counter format (0:04 vs
4 s), within the existing dark/red design system.

## Tests (e2e, fake AI with a delay)
Card with thumbnail, line and counter shows during a scan; chirps happen during the scan and stop after;
Cancel restores the form with no beep and no error; closing the dialog cancels; reduced motion uses the
static pulse; thinkingConfig is sent; App Check is set up on the Scan tap before a photo is chosen; the
tick label is wider than 100 px and does not overlap the duplicate warning; TEST toast shows timings.
