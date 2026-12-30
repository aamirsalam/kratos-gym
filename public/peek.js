// The photo strip on Add member after a scan: where to place the form photo so one scanned value sits in
// the middle of the strip, big enough to read, with a box drawn round it. Pure maths, no DOM, so it can be tested.

// box: {x, y, w, h} as fractions of the photo (fields.js toBox). sw, sh: the strip's size in px.
// aspect: the photo's height / width. Returns the photo's scale (1 = as wide as the strip), its top-left
// offset (x, y) in px, and the box in strip px (bx, by, bw, bh), padded a little so the ink isn't cut off.
export function peekView(box, sw, sh, aspect, pad = 4) {
  // the value fills about 80% of the strip's width or 55% of its height, whichever is less, but never
  // smaller than the whole photo across the strip and never more than 6 times that
  const want = Math.min(sw * 0.8 / box.w, sh * 0.55 / (box.h * aspect));
  const pw = Math.max(sw, Math.min(sw * 6, want)), ph = pw * aspect;
  let x = sw / 2 - (box.x + box.w / 2) * pw, y = sh / 2 - (box.y + box.h / 2) * ph;
  x = Math.min(0, Math.max(sw - pw, x));                                    // never past the photo's edge
  y = ph > sh ? Math.min(0, Math.max(sh - ph, y)) : (sh - ph) / 2;
  const r = n => Math.round(n * 10) / 10;
  return { scale: r(pw / sw * 1000) / 1000, x: r(x), y: r(y),
    bx: r(x + box.x * pw - pad), by: r(y + box.y * ph - pad), bw: r(box.w * pw + 2 * pad), bh: r(box.h * ph + 2 * pad) };
}

