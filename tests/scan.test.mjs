import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const src = f => readFileSync(new URL('../public/' + f, import.meta.url), 'utf8');

// Desktop Chromium hides the capture attribute from tests, so this is checked in the source.
test('scan photo picker does not force the camera (gallery photos allowed)', () => {
  assert.doesNotMatch(src('app.js'), /\bcapture\s*=/);
});

test('scan.js asks the model for the shared SCAN_KEYS list, not its own copy', () => {
  const s = src('scan.js');
  assert.match(s, /import\s*\{[^}]*\bSCAN_KEYS\b[^}]*\}\s*from\s*'\.\/fields\.js'/);
  assert.doesNotMatch(s, /const KEYS\s*=\s*\[/);
});
