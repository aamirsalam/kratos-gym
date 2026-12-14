import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// TEST reads forms with the fast Flash-Lite model: gemini-3.8-flash took 54-90 s per scan even at LOW thinking.
test('TEST scans with gemini-3.5-flash-lite at MINIMAL thinking', () => {
  const src = readFileSync(new URL('../env/test.js', import.meta.url), 'utf8');
  assert.match(src, /model: 'gemini-3\.5-flash-lite'/);
  assert.match(src, /thinking: 'MINIMAL'/);
});
