// Run: node --test tests/backup.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { sanitizeBackup } from '../public/backup.js';

const defaults = { version: 3, batches: [], students: [], attendance: {}, off: {}, makeup: {}, payments: [],
  lastBackup: null, defaultFee: 1000, dueDay: 15, waTemplate: 'wa', receiptTemplate: 'rc' };

const good = () => ({
  version: 3,
  batches: [{ id: 'b1', name: 'Beginners', days: [1, 4], time: '5 pm' }],
  students: [{ id: 's1', name: 'Asha', phone: '98765 43210', batchId: 'b1', fee: 1000, joined: '2026-06-01', notes: '', active: true },
             { id: 's2', name: 'Meera', phone: '', batchId: 'b1', fee: 800, joined: '2026-06-01', notes: 'n', active: false, left: '2026-10-01' }],
  payments: [{ id: 'p1', studentId: 's1', month: '2026-11', amount: 1000, date: '2026-11-05', mode: 'UPI' }],
  attendance: { '2026-11-03|b1': ['s1'] },
  off: { '2026-11-06|b1': 'Holiday' },
  makeup: { '2026-11-03|b1': { s2: { on: '2026-11-05', note: 'sick' } } },
  lastBackup: '2026-11-20T10:00:00.000Z', defaultFee: 1000, dueDay: 15, waTemplate: 'Hello {name}', receiptTemplate: 'Thanks {name}',
});

test('a normal backup restores unchanged', () => {
  const out = sanitizeBackup(good(), defaults);
  assert.deepEqual(out.students.map(s => s.id), ['s1', 's2']);
  assert.equal(out.students[1].left, '2026-10-01');
  assert.deepEqual(out.attendance, good().attendance);
  assert.deepEqual(out.makeup, good().makeup);
  assert.equal(out.payments.length, 1);
  assert.equal(out.waTemplate, 'Hello {name}');
});

test('rejects ids that could break out of an HTML attribute', () => {
  for (const bad of ['"><img src=x onerror=alert(1)>', "a'b", 'a b', '', 'x'.repeat(41), '<b>']) {
    const d = good(); d.students[0].id = bad;
    assert.throws(() => sanitizeBackup(d, defaults), /Invalid student id/);
  }
  const d = good(); d.batches[0].id = '"><script>'; assert.throws(() => sanitizeBackup(d, defaults));
});

test('rejects bad attendance keys, including __proto__', () => {
  const d = good(); d.attendance = JSON.parse('{"__proto__":["s1"]}');
  assert.throws(() => sanitizeBackup(d, defaults), /Invalid attendance key/);
  const e = good(); e.attendance = { 'not-a-date|b1': [] };
  assert.throws(() => sanitizeBackup(e, defaults));
});

test('drops unknown fields instead of copying them to the database', () => {
  const d = good(); d.students[0].isAdmin = true; d.evil = 'x'; d.batches[0].extra = { a: 1 };
  const out = sanitizeBackup(d, defaults);
  assert.equal('isAdmin' in out.students[0], false);
  assert.equal('evil' in out, false);
  assert.equal('extra' in out.batches[0], false);
});

test('clamps text length and numbers', () => {
  const d = good(); d.students[0].name = 'x'.repeat(5000); d.students[0].fee = -5; d.dueDay = 99;
  const out = sanitizeBackup(d, defaults);
  assert.equal(out.students[0].name.length, 100);
  assert.equal(out.students[0].fee, 0);
  assert.equal(out.dueDay, 15);
});

test('drops payments for unknown students and tolerates a missing joined date', () => {
  const d = good(); d.payments.push({ id: 'p2', studentId: 'gone', month: '2026-11', amount: 1, date: '2026-11-01', mode: 'Cash' });
  delete d.students[0].joined;
  const out = sanitizeBackup(d, defaults);
  assert.equal(out.payments.length, 1);
  assert.match(out.students[0].joined, /^\d{4}-\d{2}-\d{2}$/);
});

test('rejects files that are not backups or are far too large', () => {
  assert.throws(() => sanitizeBackup(null, defaults));
  assert.throws(() => sanitizeBackup({ students: [] }, defaults));
  const d = good(); d.students = Array.from({ length: 5001 }, (_, i) => ({ ...good().students[0], id: 's' + i }));
  assert.throws(() => sanitizeBackup(d, defaults), /Too many/);
});
