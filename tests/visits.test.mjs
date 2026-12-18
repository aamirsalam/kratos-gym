import { test } from 'node:test';
import assert from 'node:assert/strict';
import { phone10, visitId, atMs, dayOf, todayVisits, memberVisits, keyHash, greetId, firstName } from '../public/visits.js';

const at = (d, h = 9) => new Date(`${d}T${String(h).padStart(2, '0')}:00:00`).getTime();

test('phone10 keeps the 10-digit mobile number', () => {
  assert.equal(phone10('+91 98765 43210'), '9876543210');
  assert.equal(phone10('098765 43210'), '9876543210');
  assert.equal(phone10(''), '');
  assert.equal(phone10('12345'), '');
  assert.equal(phone10(undefined), '');
});

test('visitId is the day and the number, one per number per day', () => {
  assert.equal(visitId('2026-12-17', '98765 43210'), '2026-12-17_9876543210');
  assert.equal(visitId('2026-12-17', ''), null);
  assert.equal(visitId('2026-12-17', 'abc'), null);
});

test('atMs reads Firestore timestamps, numbers and ISO strings', () => {
  assert.equal(atMs({ toMillis: () => 5 }), 5);
  assert.equal(atMs(7), 7);
  assert.equal(atMs('1970-01-01T00:00:01Z'), 1000);
  assert.ok(Number.isNaN(atMs(null)));
});

test('dayOf is the local date, so a visit just after midnight counts for the new day', () => {
  assert.equal(dayOf(at('2026-12-17', 0) + 60000), '2026-12-17');
  assert.equal(dayOf(at('2026-12-16', 23) + 59 * 60000), '2026-12-16');
});

test('todayVisits: only today, newest first, matched to members by their 10 digits', () => {
  const members = [{ id: 'm1', name: 'Meera', phone: '98765 43210' }, { id: 'm2', name: 'Left', phone: '+91 9000000002', active: false }];
  const visits = [
    { id: '2026-12-16_9876543210', phone: '9876543210', at: at('2026-12-16', 18), how: 'qr' },
    { id: '2026-12-17_9876543210', phone: '9876543210', at: at('2026-12-17', 6), how: 'qr' },
    { id: '2026-12-17_9000000002', phone: '9000000002', at: at('2026-12-17', 8), how: 'desk' },
    { id: '2026-12-17_9111111111', phone: '9111111111', at: at('2026-12-17', 7), how: 'qr' },
  ];
  const t = todayVisits(visits, members, '2026-12-17');
  assert.deepEqual(t.map(v => v.id), ['2026-12-17_9000000002', '2026-12-17_9111111111', '2026-12-17_9876543210']);
  assert.equal(t[0].member.id, 'm2');
  assert.equal(t[1].member, null);
  assert.equal(t[2].member.id, 'm1');
});

test('memberVisits: newest first, and none for a member with no number', () => {
  const visits = [
    { id: 'a', phone: '9876543210', at: at('2026-12-15') },
    { id: 'b', phone: '9876543210', at: at('2026-12-17') },
    { id: 'c', phone: '9111111111', at: at('2026-12-17') },
  ];
  assert.deepEqual(memberVisits(visits, { phone: '98765 43210' }).map(v => v.id), ['b', 'a']);
  assert.deepEqual(memberVisits(visits, { phone: '' }), []);
});

test('keyHash is the hex SHA-256 of the key', async () => {
  assert.equal(await keyHash('abc'), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
});

test('firstName: the first word of a name, at most 30 characters', () => {
  assert.equal(firstName('  Meera   Iyer '), 'Meera');
  assert.equal(firstName('Arjun'), 'Arjun');
  assert.equal(firstName(''), '');
  assert.equal(firstName(undefined), '');
  assert.equal(firstName('A'.repeat(40)).length, 30);
});

test('greetId: SHA-256 of the check-in code and the 10-digit number', async () => {
  const k = 'K'.repeat(24);
  const a = await greetId(k, '+91 98765 43210');
  assert.match(a, /^[0-9a-f]{64}$/);
  assert.equal(a, await keyHash(k + ':9876543210'));
  assert.notEqual(a, await greetId('Z'.repeat(24), '9876543210'), 'a new code changes every id');
  assert.equal(await greetId(k, '12345'), null);
});
