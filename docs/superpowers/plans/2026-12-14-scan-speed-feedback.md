# Faster scan, scanning card and chirp, tick fix: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make the TEST form scan faster and visibly/audibly in progress, with Cancel, and fix the squashed terms tick.

**Architecture:** scan.js gains `warm()`, a thinking level, a 60 s timeout, an AbortSignal and step timings. app.js warms on the Scan tap, swaps the Scan button for a scanner card during the request, chirps every second, and cancels on Cancel or dialog close. CSS in index.html.

**Tech Stack:** vanilla JS ES modules, Firebase JS SDK 13.5.0 (firebase-ai `singleRequestOptions {signal, timeout}`, `thinkingConfig.thinkingLevel`), Web Audio, Playwright e2e with the fake SDK.

**Spec:** docs/superpowers/specs/2026-12-14-scan-speed-feedback-design.md

## Global Constraints
- Vanilla JS, existing style, no new library, no sound files. public/app.js and public/index.html are CRLF; scan.js, e2e.py LF.
- Nothing for scanning loads before the first Scan tap.
- Motion uses `transform`/`opacity` only; `prefers-reduced-motion: reduce` → no moving line, opacity pulse instead.
- Chirp never outlives the scan (success, error, cancel, dialog close).
- Photo stays 1600 px. Nothing new is stored or sent.
- Copy: "Reading the form…", "Cancel scan"; timing toast only when `ENV.name === 'test'`.

## Review Focus
1. Owner taps Scan, then dismisses the photo picker without choosing: no card, no chirp, button stays usable (warm-up may have run; fine).
2. Scan finishes after the owner closed the dialog: no form reopens, no beep, chirp stopped (Task 2 close test).
3. Second scan after a cancelled one: works normally, App Check still set up once (Task 2 cancel test then rescan).
4. Object URL of the photo is revoked when the card goes (Task 2: `__revoked` count via URL.revokeObjectURL spy).
5. Model rejects `thinkingLevel` (unknown model support): shows the normal error, no crash; changeable via env `thinking` (documented in SETUP.md).

---

### Task 1: Terms tick fix
**Files:** Modify `public/app.js` (memberForm terms label), Test `tests/e2e.py` (admission).
- [ ] Test `tick label is not squashed`: in admission after opening Add member, `label:has([name=termsPaper])` width > 100 and its bottom <= `#mf-dupe` top + 1.
- [ ] Run e2e, expect that FAIL.
- [ ] Label `class="tickl"`, input `class="tick"` (existing Enquiries classes; drop the new `.tick` label rules from index.html lines 102-103 if unused elsewhere).
- [ ] e2e green; commit "fix: terms tick label squashed by the Enquiries .tick style".

### Task 2: Faster scan, card, chirp, cancel
**Files:** Modify `public/scan.js`, `public/app.js`, `public/index.html`, `env/test.js`, `docs/SETUP.md`, `tests/fake/firebase-ai.js`; Test `tests/e2e.py` (scan).

**Interfaces:**
- scan.js `export function warm(app, cfg): void` (sets up App Check + model once).
- scan.js `export async function readForm(app, cfg, file, {signal, times} = {}): object` — fills `times.photo`, `times.model` (ms); passes `{signal, timeout: 60000}` to generateContent; on abort throws Error with `cancelled: true` (no userMsg).
- model generationConfig adds `thinkingConfig: { thinkingLevel: cfg.thinking || 'MINIMAL' }`; env/test.js scan adds `thinking: 'MINIMAL'`.
- fake firebase-ai: `generateContent(parts, opts)` records `window.__aiReqOpts=opts`; waits `localStorage 'fake-scan-delay'` ms; rejects `DOMException('Aborted','AbortError')` when `opts.signal` aborts, setting `window.__aiAborted=true`.

- [ ] Tests (scan suite), using an OscillatorNode.start spy that records frequency: beep = 1800 Hz, chirp = 2400 Hz.
  - `Scan tap warms App Check before a photo is chosen`: `__appCheck == 1` while the chooser is open.
  - `thinking minimal, 60 s timeout`: `__aiModel.generationConfig.thinkingConfig.thinkingLevel == 'MINIMAL'` and `__aiReqOpts.timeout == 60000`.
  - With delay 1500: `scanner card shows photo, line, counter and Cancel` (`.scan-card img[src^=blob:]`, `.scan-line`, `.scan-time`, `[data-act=scan-cancel]` visible; `[data-act=scan]` hidden); `chirps while scanning, then stop` (>=1 chirp, none added 1.2 s after); beep count 1; card gone; `__revoked >= 1`.
  - `TEST toast shows timings`: toast contains `Took ` and `model `.
  - Cancel (delay 3000, cancel after 300 ms): `__aiAborted`, card gone, Scan enabled, typed name kept, no new beep, toast has no "read the form", chirps stop.
  - Rescan after cancel works; `__appCheck` still 1.
  - Close dialog mid-scan (Escape): after delay, dialog closed, no beep, no JS errors.
  - Reduced motion (`emulate_media(reduced_motion='reduce')`): `.scan-line` computed animation-name `none`, `.scan-card` animation-name not `none`.
  - Existing beep checks filter to 1800 Hz.
- [ ] Run e2e, expect the new checks FAIL.
- [ ] Implement scan.js interfaces; app.js: `startScan` calls `primeBeep()` and starts `scanReady = import('./scan.js').then(s => s.warm(fbApp, ENV.scan))` once; `runScan` awaits it (measures `times.setup`), builds the card (object URL thumbnail, counter `0:04`, aria-live text once), starts 1 s chirp interval (2400 Hz sine, ~40 ms, gain ~0.04), AbortController in module var; actions `scan-cancel`; dialog `close` aborts. Finally: clear intervals, revoke URL, remove card, restore button (unless dialog/form gone).
- [ ] CSS: `.scan-card` (photo 72×96 cover, rounded, line = 2px accent bar with glow, `transform: translateY` keyframes ~1.6 s ease-in-out alternate), reduced-motion block.
- [ ] SETUP.md: one line on `scan.thinking` ('MINIMAL' | 'LOW').
- [ ] Unit + e2e green; commit "feat: faster scan with scanner card, chirp and cancel".
