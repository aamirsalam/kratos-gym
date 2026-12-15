import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const src = f => readFileSync(new URL('../public/' + f, import.meta.url), 'utf8');

test('scan.js asks the model for the shared SCAN_KEYS list, not its own copy', () => {
  const s = src('scan.js');
  assert.match(s, /import\s*\{[^}]*\bSCAN_KEYS\b[^}]*\}\s*from\s*'\.\/fields\.js'/);
  assert.doesNotMatch(s, /const KEYS\s*=\s*\[/);
});
