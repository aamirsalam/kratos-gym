import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// TEST reads forms with the fast Flash-Lite model: gemini-3.8-flash took 54-90 s per scan even at LOW thinking.
test('TEST scans with gemini-3.5-flash-lite at MINIMAL thinking', () => {
  const src = readFileSync(new URL('../env/test.js', import.meta.url), 'utf8');
  assert.match(src, /model: 'gemini-3\.5-flash-lite'/);
  assert.match(src, /thinking: 'MINIMAL'/);
});

// PROD uses the same scan setup as TEST (owner chose the Gemini free tier for PROD too). The Scan button
// stays hidden until the PROD reCAPTCHA key replaces REPLACE_ME.
test('PROD scan is on with the same model and thinking as TEST', () => {
  const src = readFileSync(new URL('../env/prod.js', import.meta.url), 'utf8');
  assert.match(src, /scan: \{ enabled: true, model: 'gemini-3\.5-flash-lite', thinking: 'MINIMAL', recaptchaKey: '[^']+' \}/);
});

// The PROD site key is set, so the Scan button shows on PROD (it hides while the key is REPLACE_ME).
test('PROD has its reCAPTCHA site key', () => {
  const src = readFileSync(new URL('../env/prod.js', import.meta.url), 'utf8');
  assert.match(src, /recaptchaKey: '6LepJ0cuAAAAAHXWQMdqMLgW6Clxt5QLa62jBMG5'/);
});
