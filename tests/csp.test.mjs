import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const hosting = JSON.parse(readFileSync(new URL('../firebase.json', import.meta.url))).hosting;
const csps = hosting.headers.flatMap(r => r.headers).filter(h => h.key === 'Content-Security-Policy').map(h => h.value);
const dir = (csp, name) => (csp.split(';').map(s => s.trim()).find(s => s.startsWith(name + ' ')) || '').split(' ').slice(1);

test('CSP allows only the reCAPTCHA paths of google.com, not the whole host', () => {
  assert.ok(csps.length > 0);
  for (const csp of csps) {
    for (const d of ['script-src', 'frame-src']) {
      const src = dir(csp, d);
      assert.ok(!src.includes('https://www.google.com'), `${d} allows all of www.google.com`);
      assert.ok(!src.includes('https://recaptcha.google.com'), `${d} allows all of recaptcha.google.com`);
    }
    assert.ok(dir(csp, 'script-src').includes('https://www.google.com/recaptcha/'));
    assert.ok(dir(csp, 'frame-src').includes('https://www.google.com/recaptcha/'));
  }
});
