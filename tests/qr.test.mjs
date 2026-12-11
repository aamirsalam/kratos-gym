// Run: node --test tests/*.test.mjs
// Fixtures come from segno via tools/make-qr-fixtures.py, so qr.js is checked against a known-good encoder.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { encodeQR, qrSvg } from '../public/qr.js';

const fixtures = JSON.parse(readFileSync(new URL('./fixtures/qr.json', import.meta.url), 'utf-8'));
const rows = m => m.map(r => r.map(c => (c ? '1' : '0')).join(''));

// Mask choice is free in the standard (decoders read it from the format bits), and encoders score masks
// slightly differently, so compare with the reference's mask forced.
test('matches reference matrices', () => {
  for (const f of fixtures) assert.deepEqual(rows(encodeQR(f.text, f.mask)), f.rows, `${f.text.slice(0, 20)} (v${f.version}, mask ${f.mask})`);
});

test('automatic mask gives one of the eight valid symbols', () => {
  for (const f of fixtures) {
    const auto = rows(encodeQR(f.text));
    assert.ok([0, 1, 2, 3, 4, 5, 6, 7].some(k => rows(encodeQR(f.text, k)).join() === auto.join()), f.text.slice(0, 20));
  }
});

test('picks the smallest version', () => {
  assert.equal(encodeQR('A').length, 21);
});

test('throws when text is too long for version 10', () => {
  assert.throws(() => encodeQR('y'.repeat(300)), /too long/);
});

test('svg has quiet zone and one path', () => {
  const svg = qrSvg('A', 4);
  assert.match(svg, /viewBox="0 0 29 29"/);          // 21 modules + 4 on each side
  assert.equal(svg.match(/<path /g).length, 1);
  assert.match(svg, /shape-rendering="crispEdges"/);
});
