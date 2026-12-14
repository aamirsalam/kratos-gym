import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const hosting = JSON.parse(readFileSync(new URL('../firebase.json', import.meta.url))).hosting;

// Without this, Firebase Hosting serves JS with max-age=3600: a phone keeps old app.js or scan.js for up
// to an hour after a deploy, and can mix an old file with a new one.
test('every JS file is served with Cache-Control: no-cache', () => {
  const rule = hosting.headers.find(r => r.source === '**/*.js');
  assert.ok(rule, 'no header rule for **/*.js');
  assert.equal(rule.headers.find(h => h.key === 'Cache-Control')?.value, 'no-cache');
});
