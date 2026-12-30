// Run: node --test tests/*.test.mjs
// Photo highlights after a form scan: the model's boxes, and where the strip puts the photo.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { toBox, pickBoxes, pickScan } from '../public/fields.js';
import { peekView } from '../public/peek.js';

test('toBox turns [ymin, xmin, ymax, xmax] out of 1000 into fractions of the photo', () => {
  assert.deepEqual(toBox([250, 100, 300, 900]), { x: 0.1, y: 0.25, w: 0.8, h: 0.05 });
});

test('toBox clamps a box that spills just past the edge', () => {
  assert.deepEqual(toBox([990, 0, 1004, 1002]), { x: 0, y: 0.99, w: 1, h: 0.01 });
});

test('toBox drops boxes of the wrong shape, back to front, empty, far off the page or most of the page', () => {
  for (const v of [null, 'top', {}, [1, 2, 3], [1, 2, 3, 4, 5], [300, 100, 250, 900], [300, 100, 300, 900],
    [0, 0, 1000, 1000], [0, 0, 700, 700], [1, 2, 'x', 4], [-400, 0, 50, 50], [10, 10, 20, NaN], [10, 10, 2000, 20]]) {
    assert.equal(toBox(v), undefined, JSON.stringify(v));
  }
});

test('pickBoxes keeps boxes only for fields the scan filled, and never for fields it may not read', () => {
  const raw = { name: 'Asha Menon', phone: 'not a number', caste: 'x',
    boxes: { name: [120, 200, 160, 700], phone: [180, 200, 210, 500], caste: [300, 100, 330, 400], religion: [1, 1, 50, 50], age: [400, 100, 430, 200] } };
  const got = pickScan(raw);
  assert.deepEqual(Object.keys(got), ['name']);
  assert.deepEqual(pickBoxes(raw.boxes, got), { name: { x: 0.2, y: 0.12, w: 0.5, h: 0.04 } });
});

test('pickBoxes survives a missing or broken boxes object', () => {
  const got = { name: 'A' };
  for (const b of [undefined, null, 'x', [], { name: 'here' }, { name: [1, 2] }]) assert.deepEqual(pickBoxes(b, got), {});
  assert.deepEqual(pickBoxes({ name: [100, 100, 150, 500] }, null), {});
});

const near = (a, b, msg) => assert.ok(Math.abs(a - b) < 0.6, `${msg}: ${a} vs ${b}`);

test('peekView puts the value in the middle of the strip, about 80% of its width', () => {
  // a phone strip 350 x 136, a portrait photo (height 1.4 x width), the name written across the middle
  const box = { x: 0.3, y: 0.4, w: 0.4, h: 0.03 }, sw = 350, sh = 136, a = 1.4;
  const v = peekView(box, sw, sh, a, 0);
  near(v.bw, sw * 0.8, 'box width');
  near(v.bx + v.bw / 2, sw / 2, 'centred across');
  near(v.by + v.bh / 2, sh / 2, 'centred down');
  near(v.bh / v.bw, (box.h * a) / box.w, 'box keeps the shape of the writing on the photo');
  // the box drawn is exactly where the value lands on the scaled photo
  near(v.bx, v.x + box.x * sw * v.scale, 'box x on the photo');
  near(v.by, v.y + box.y * sw * v.scale * a, 'box y on the photo');
});

test('peekView never zooms out past the whole photo, nor in more than 6 times', () => {
  const wide = peekView({ x: 0, y: 0.5, w: 1, h: 0.04 }, 350, 136, 1.4);
  assert.equal(wide.scale, 1);
  const tiny = peekView({ x: 0.5, y: 0.5, w: 0.006, h: 0.006 }, 350, 136, 1.4);
  assert.equal(tiny.scale, 6);
});

test('peekView keeps the photo covering the strip at the edges of the form', () => {
  const sw = 350, sh = 136, a = 1.4;
  for (const box of [{ x: 0, y: 0, w: 0.2, h: 0.03 }, { x: 0.8, y: 0.97, w: 0.2, h: 0.03 }]) {
    const v = peekView(box, sw, sh, a), pw = sw * v.scale, ph = pw * a;
    assert.ok(v.x <= 0 && v.x + pw >= sw - 0.5, `across ${JSON.stringify(v)}`);
    assert.ok(v.y <= 0 && v.y + ph >= sh - 0.5, `down ${JSON.stringify(v)}`);
    // and the box is still on the strip
    assert.ok(v.bx >= -5 && v.bx + v.bw <= sw + 5 && v.by >= -5 && v.by + v.bh <= sh + 5, JSON.stringify(v));
  }
});

test('peekView pads the box so the edge of the ink is not cut off', () => {
  const box = { x: 0.3, y: 0.4, w: 0.4, h: 0.03 };
  const a = peekView(box, 350, 136, 1.4, 0), b = peekView(box, 350, 136, 1.4);
  assert.equal(b.bw, a.bw + 8); assert.equal(b.bx, a.bx - 4);
});

test('scan.js asks for boxes and lists them in the reply schema', () => {
  const s = readFileSync(new URL('../public/scan.js', import.meta.url), 'utf8');
  assert.match(s, /\[ymin, xmin, ymax, xmax\] scaled 0 to 1000/);
  assert.match(s, /props\.boxes\s*=\s*Schema\.object/);
  assert.match(s, /optionalProperties: \[\.\.\.SCAN_KEYS, 'boxes'\]/);
});

test('the offline cache lists peek.js', () => {
  assert.match(readFileSync(new URL('../public/sw.js', import.meta.url), 'utf8'), /'\.\/peek\.js'/);
});
