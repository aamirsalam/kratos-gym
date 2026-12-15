# Full-screen scan with a tick at the end

Date: 2026-12-16. Branch: feature/scan-screen from dev.

## Why
The owner wants the scan to feel like a scanner: the photo stays on screen, a line and a sound run over it,
and a tick confirms that it is done. The small card in the form does not give that.

## Approaches
- **A. Phone camera, then our own full-screen scan (picked by the owner).** No permission prompt, full photo
  quality, works for gallery photos too.
- B. Our own live camera in the app. Continuous from shutter to tick, but needs camera permission and may take
  softer photos, which risks the handwriting. Can be added later on top of A.

## Design
- **Reading:** once a photo is taken or picked, a full-screen dialog opens over Add member with the whole photo,
  the red line sweeping over it, a soft chirp and counter each second, and Cancel scan.
- **Complete:** the line goes, the photo dims, a green tick draws itself, two rising notes play and the text says
  "Scan complete" and how many details were found. After 1.2 s the filled form shows, with the fields marked as before.
- **Failed:** the reason, with Retake (reopens the camera or gallery that was used) and Type it instead. What was typed is kept.
- Escape or the phone's back button does the same as Cancel.
- Reduced motion: the line stays still, the photo pulses gently, the tick appears without drawing.
- TEST still shows timings after a scan and the real error on a failure. PROD shows neither.

## Not changed
The prompt, the fields read, what is stored, the 90 s limit. No libraries, no sound files.
