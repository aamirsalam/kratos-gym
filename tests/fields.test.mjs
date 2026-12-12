// Run: node --test tests/*.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { normPhone, cleanProfile, pickScan, PROFILE, SCAN_KEYS, TERMS, TERMS_VERSION } from '../public/fields.js';

test('normPhone keeps 10 digits, strips +91, 0, spaces and dashes', () => {
  assert.equal(normPhone('+91 98765-43210'), '9876543210');
  assert.equal(normPhone('919876543210'), '9876543210');
  assert.equal(normPhone('09876543210'), '9876543210');
  assert.equal(normPhone(' 98765 43210 '), '9876543210');
  assert.equal(normPhone(''), '');
  assert.equal(normPhone(undefined), '');
});

test('normPhone rejects short, long and lettered numbers', () => {
  assert.equal(normPhone('98765'), null);
  assert.equal(normPhone('98765432101'), null);
  assert.equal(normPhone('abc9876543210'), null);
});

test('cleanProfile keeps known fields, normalises and caps them', () => {
  const r = cleanProfile({ age: '34', gender: 'Female', caste: 'x', religion: 'y', address: ' a'.repeat(400), phone2: '+91 98765 43210', admissionNo: ' 12 ' });
  assert.deepEqual(Object.keys(r).sort(), ['address', 'admissionNo', 'age', 'gender', 'phone2']);
  assert.equal(r.age, 34);
  assert.equal(r.gender, 'female');
  assert.equal(r.address.length, 300);
  assert.equal(r.phone2, '9876543210');
  assert.equal(r.admissionNo, '12');
});

test('cleanProfile drops empty and invalid values', () => {
  assert.deepEqual(cleanProfile({}), {});
  assert.deepEqual(cleanProfile({ age: 3 }), {});
  assert.deepEqual(cleanProfile({ age: 101 }), {});
  assert.deepEqual(cleanProfile({ age: '2x' }), {});
  assert.deepEqual(cleanProfile({ phone2: '123', guardianPhone: 'abc' }), {});
  assert.deepEqual(cleanProfile({ gender: 'unknown', goal: '   ' }), {});
  assert.deepEqual(cleanProfile(null), {});
});

test('cleanProfile keeps terms acceptance only when valid', () => {
  assert.deepEqual(cleanProfile({ termsAt: '2026-12-13', termsVersion: 1, termsHow: 'paper' }), { termsAt: '2026-12-13', termsVersion: 1, termsHow: 'paper' });
  assert.deepEqual(cleanProfile({ termsAt: '2026-02-30', termsVersion: 0, termsHow: 'email' }), {});
});

test('pickScan keeps only scannable fields and never sensitive ones', () => {
  const r = pickScan({ name: ' Test  Person ', religion: 'x', caste: 'y', dob: '2000-01-01', height: '170', health: 'asthma',
    phone: '+919876543210', joined: '2026-02-30', age: '27' });
  assert.deepEqual(r, { name: 'Test Person', phone: '9876543210', age: 27 });
  assert.equal(pickScan({ joined: '2026-03-04' }).joined, '2026-03-04');
  assert.ok(!SCAN_KEYS.includes('health'));
  assert.deepEqual(pickScan('not an object'), {});
});

test('profile field list and terms', () => {
  assert.deepEqual(PROFILE.map(f => f.key), ['admissionNo', 'address', 'phone2', 'gender', 'age', 'guardianName', 'guardianPhone', 'experience', 'goal', 'health']);
  assert.equal(TERMS.length, 12);
  assert.match(TERMS[8], /Kratos Gym/);
  assert.equal(TERMS_VERSION, 1);
});
