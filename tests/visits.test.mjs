import { test } from 'node:test';
import assert from 'node:assert/strict';
import { phone10, visitId, atMs, dayOf, todayVisits, memberVisits, keyHash, greetId, firstName, memberNoOf, assignNumbers, visitIdNo , addSeen, lastSeen, absenceOf, cleanAbsence } from '../public/visits.js';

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

test('greetId: SHA-256 of the check-in code and the member number', async () => {
  const k = 'K'.repeat(24);
  const a = await greetId(k, 12);
  assert.match(a, /^[0-9a-f]{64}$/);
  assert.equal(a, await keyHash(k + ':12'));
  assert.equal(await greetId(k, ' 012 '), a, 'typed with spaces and a leading zero');
  assert.notEqual(a, await greetId('Z'.repeat(24), 12), 'a new code changes every id');
  assert.equal(await greetId(k, 0), null);
  assert.equal(await greetId(k, 'abc'), null);
});

test('memberNoOf reads whole numbers 1 to 99999', () => {
  assert.equal(memberNoOf(' 012 '), 12);
  assert.equal(memberNoOf(7), 7);
  assert.equal(memberNoOf('99999'), 99999);
  for (const bad of [0, '0', 100000, 1.5, '1.5', 'abc', '', null, undefined, -3, '12a']) assert.equal(memberNoOf(bad), null, String(bad));
});

test('visitIdNo is the day and the member number', () => {
  assert.equal(visitIdNo('2026-12-18', 12), '2026-12-18_12');
  assert.equal(visitIdNo('2026-12-18', 'x'), null);
});

test('assignNumbers: first run numbers everyone by joining date, then name A-Z', () => {
  const ms = [{ id: 'b', name: 'bina', joined: '2024-03-01' }, { id: 'z', name: 'Zed', joined: '2024-01-05' },
    { id: 'a', name: 'arun', joined: '2024-01-05' }, { id: 'n', name: 'No date', joined: null }];
  assert.deepEqual(assignNumbers(ms), [{ id: 'a', memberNo: 1 }, { id: 'z', memberNo: 2 }, { id: 'b', memberNo: 3 }, { id: 'n', memberNo: 4 }]);
});

test('assignNumbers: keeps numbers, new members get the next one, a repeated number is replaced', () => {
  const ms = [{ id: 'a', name: 'A', joined: '2024-01-01', memberNo: 1 }, { id: 'b', name: 'B', joined: '2024-02-01', memberNo: 5 },
    { id: 'c', name: 'C', joined: '2024-03-01', memberNo: 5 }, { id: 'd', name: 'D', joined: '2023-01-01' }];
  assert.deepEqual(assignNumbers(ms), [{ id: 'd', memberNo: 6 }, { id: 'c', memberNo: 7 }]);
  assert.deepEqual(assignNumbers([{ id: 'a', memberNo: 3 }]), []);
});

test('todayVisits and memberVisits match new visits by member number and old ones by phone', () => {
  const members = [{ id: 'm1', name: 'Meera', phone: '98765 43210', memberNo: 12 }, { id: 'm2', name: 'Ravi', phone: '', memberNo: 3 }];
  const visits = [
    { id: '2026-12-18_9876543210', phone: '9876543210', at: at('2026-12-18', 6) },
    { id: '2026-12-18_3', no: 3, at: at('2026-12-18', 7) },
    { id: '2026-12-18_44', no: 44, at: at('2026-12-18', 8) },
  ];
  const t = todayVisits(visits, members, '2026-12-18');
  assert.deepEqual(t.map(v => v.member && v.member.id), [null, 'm2', 'm1']);
  assert.deepEqual(memberVisits(visits, members[1]).map(v => v.id), ['2026-12-18_3']);
  assert.deepEqual(memberVisits(visits, members[0]).map(v => v.id), ['2026-12-18_9876543210']);
});

test('assignNumbers never gives out an ID again, even after its member is deleted', () => {
  assert.deepEqual(assignNumbers([{ id: 'a', memberNo: 3 }, { id: 'n' }], 9), [{ id: 'n', memberNo: 10 }]);
  assert.deepEqual(assignNumbers([{ id: 'a', memberNo: 12 }, { id: 'n' }], 9), [{ id: 'n', memberNo: 13 }]);
  assert.deepEqual(assignNumbers([{ id: 'n' }], undefined), [{ id: 'n', memberNo: 1 }]);
});

test('addSeen keeps the last 3 days a member came, by ID or by phone for old visits', () => {
  const last = addSeen({ 12: ['2026-12-10'] }, [
    { no: 12, at: at('2026-12-14', 6) }, { no: 12, at: at('2026-12-14', 18) }, { no: 12, at: at('2026-12-12') }, { no: 12, at: at('2026-12-11') },
    { no: null, phone: '9876543210', at: at('2026-12-01') }, { no: 5, at: NaN }]);
  assert.deepEqual(last, { 12: ['2026-12-14', '2026-12-12', '2026-12-11'], 9876543210: ['2026-12-01'] });
});

test('lastSeen: newest of stored days and today’s visits, skipping removed ones; null when never checked in', () => {
  const m = { memberNo: 12, phone: '98765 43210' }, last = { 12: ['2026-12-14', '2026-12-10'], 9876543210: ['2026-12-01'] };
  assert.equal(lastSeen(m, last, []), '2026-12-14');
  assert.equal(lastSeen(m, last, [{ no: 12, at: at('2026-12-20') }]), '2026-12-20');
  assert.equal(lastSeen(m, last, [], new Set(['2026-12-14_12'])), '2026-12-10');
  assert.equal(lastSeen(m, { 9876543210: ['2026-12-01'] }, []), '2026-12-01');
  assert.equal(lastSeen({ memberNo: 3, phone: '' }, last, []), null);
});

test('absenceOf: absent after more than 5 days, stopped coming from 20 days, nothing for never checked in', () => {
  const s = { absent: 5, gone: 20 }, on = d => absenceOf(d, '2026-12-23', s);
  assert.equal(on('2026-12-23'), null);
  assert.equal(on('2026-12-18'), null);           // 5 days
  assert.equal(on('2026-12-17'), 'absent');       // 6 days
  assert.equal(on('2026-12-04'), 'absent');       // 19 days
  assert.equal(on('2026-12-03'), 'gone');         // 20 days
  assert.equal(on(null), null);
});

test('cleanAbsence keeps the two numbers sane and in order', () => {
  assert.deepEqual(cleanAbsence(undefined), { absent: 5, gone: 20 });
  assert.deepEqual(cleanAbsence({ absent: '7', gone: '15' }), { absent: 7, gone: 15 });
  assert.deepEqual(cleanAbsence({ absent: 10, gone: 4 }), { absent: 10, gone: 12 });
  assert.deepEqual(cleanAbsence({ absent: 0, gone: 999 }), { absent: 5, gone: 45 });
  assert.deepEqual(cleanAbsence({ absent: 99, gone: 'x' }), { absent: 30, gone: 32 });
});
