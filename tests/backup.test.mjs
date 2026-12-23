// Run: node --test tests/*.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { sanitizeBackup } from '../public/backup.js';
import { SEED_PLANS } from '../public/billing.js';

const defaults = { version: 4, members: [], payments: [], enquiries: [], plans: SEED_PLANS, lastBackup: null, waTemplate: 'wa', receiptTemplate: 'rc', marketingTemplate: 'mk', absentTemplate: 'ab' };

const good = () => ({
  version: 4,
  plans: [{ id: 'monthly', name: 'Monthly', price: 1000, days: 30, joinFee: 1000 },
          { id: 'quarterly', name: 'Quarterly', price: 3000, days: 90, joinFee: 0 }],
  members: [{ id: 'm1', name: 'Asha', phone: '98765 43210', joined: '2026-01-01', planId: 'monthly', paidUntil: '2026-01-30', notes: '', active: true },
            { id: 'm2', name: 'Ravi', phone: '', joined: '2026-01-01', planId: 'quarterly', paidUntil: null, notes: 'n', active: false, left: '2026-02-01' }],
  payments: [{ id: 'p1', memberId: 'm1', kind: 'join', planId: 'monthly', amount: 1000, date: '2026-01-01', mode: 'UPI' },
             { id: 'p2', memberId: 'm1', kind: 'plan', planId: 'monthly', amount: 1000, date: '2026-01-01', mode: 'UPI', coverStart: '2026-01-01', coverEnd: '2026-01-30', prevPaidUntil: null }],
  lastBackup: '2026-11-20T10:00:00.000Z', waTemplate: 'Hello {name}', receiptTemplate: 'Thanks {name}',
});

test('member numbers restore; bad and repeated numbers are dropped', () => {
  const d = good();
  d.members[0].memberNo = 12; d.members[1].memberNo = 12;
  d.members.push({ ...d.members[0], id: 'm3', memberNo: 'x' }, { ...d.members[0], id: 'm4', memberNo: 100000 }, { ...d.members[0], id: 'm5', memberNo: '7' });
  const out = sanitizeBackup(d, defaults).members;
  assert.deepEqual(out.map(m => m.memberNo), [12, undefined, undefined, undefined, 7]);
  assert.ok(!('memberNo' in out[1]), 'the repeat gets a new number from the app, not a copy');
});

test('the highest member ID ever given restores, so it is not given out again', () => {
  assert.equal(sanitizeBackup({ ...good(), lastMemberNo: 41 }, defaults).lastMemberNo, 41);
  assert.ok(!sanitizeBackup({ ...good(), lastMemberNo: 'x' }, defaults).lastMemberNo);
});

test('admission form fields restore; unknown and invalid ones are dropped', () => {
  const d = good();
  Object.assign(d.members[0], { admissionNo: '120', address: 'Kalady', phone2: '+91 98765 00000', gender: 'Female', age: 27, guardianName: 'Rao',
    guardianPhone: '12', experience: '1 year', goal: 'Strength', health: 'None', termsAt: '2026-12-13', termsVersion: 1, termsHow: 'paper', caste: 'x', religion: 'y' });
  const m = sanitizeBackup(d, defaults).members[0];
  assert.equal(m.phone2, '9876500000');
  assert.equal(m.gender, 'female');
  assert.equal(m.termsHow, 'paper');
  for (const k of ['caste', 'religion', 'guardianPhone']) assert.ok(!(k in m), k + ' kept');
  assert.deepEqual(Object.keys(sanitizeBackup(good(), defaults).members[1]).sort(), ['active', 'id', 'joined', 'left', 'name', 'notes', 'paidUntil', 'phone', 'planId']);
});

test('a normal backup restores unchanged, new fields kept', () => {
  const d = good(), out = sanitizeBackup(d, defaults);
  assert.deepEqual(out.members, d.members);
  assert.deepEqual(out.payments, d.payments);
  assert.deepEqual(out.plans, d.plans);
  assert.equal(out.waTemplate, 'Hello {name}');
  assert.equal(out.version, 4);
});

test('rejects bad and impossible dates on members and payments', () => {
  const cases = [
    d => { d.members[0].paidUntil = '2026-02-30'; },
    d => { d.members[0].paidUntil = '30/01/2026'; },
    d => { d.members[0].paidUntil = 20260130; },
    d => { d.members[1].left = '2026-13-01'; },
    d => { d.payments[1].coverEnd = '2026-02-31'; },
    d => { d.payments[1].prevPaidUntil = 'yesterday'; },
    d => { d.payments[0].date = '2026-1-1'; },
  ];
  for (const c of cases) { const d = good(); c(d); assert.throws(() => sanitizeBackup(d, defaults), /Invalid .*date/); }
});

test('a missing or bad joined date falls back to a real date', () => {
  const d = good(); delete d.members[0].joined; d.members[1].joined = '2026-02-30';
  const out = sanitizeBackup(d, defaults);
  assert.match(out.members[0].joined, /^\d{4}-\d{2}-\d{2}$/);
  assert.match(out.members[1].joined, /^\d{4}-\d{2}-\d{2}$/);
  assert.notEqual(out.members[1].joined, '2026-02-30');
});

test('clamps oversize text and bad numbers', () => {
  const d = good();
  d.members[0].name = 'x'.repeat(5000); d.members[0].phone = '9'.repeat(100); d.members[0].notes = 'n'.repeat(5000);
  d.payments[0].mode = 'm'.repeat(500); d.payments[0].amount = -5;
  d.plans[0].name = 'p'.repeat(500); d.plans[0].price = 1e12; d.plans[1].days = 99999;
  d.waTemplate = 'w'.repeat(5000);
  const out = sanitizeBackup(d, defaults);
  assert.equal(out.members[0].name.length, 100);
  assert.equal(out.members[0].phone.length, 20);
  assert.equal(out.members[0].notes.length, 500);
  assert.equal(out.payments[0].mode.length, 30);
  assert.equal(out.payments[0].amount, 0);
  assert.equal(out.plans[0].name.length, 50);
  assert.equal(out.plans[0].price, 0);
  assert.equal(out.waTemplate.length, 1000);
  assert.equal(out.plans.length, 1, 'plan with days outside 1-3650 is dropped');
});

test('rejects ids that could break out of an HTML attribute', () => {
  for (const bad of ['"><img src=x onerror=alert(1)>', "a'b", 'a b', '', 'x'.repeat(41), '<b>']) {
    const d = good(); d.members[0].id = bad;
    assert.throws(() => sanitizeBackup(d, defaults), /Invalid member id/);
  }
  const d = good(); d.plans[0].id = '"><script>'; assert.throws(() => sanitizeBackup(d, defaults), /Invalid plan id/);
});

test('drops unknown fields instead of copying them to the database', () => {
  const d = good(); d.members[0].isAdmin = true; d.evil = 'x'; d.plans[0].extra = { a: 1 }; d.payments[0].hack = 1;
  const out = sanitizeBackup(d, defaults);
  assert.equal('isAdmin' in out.members[0], false);
  assert.equal('evil' in out, false);
  assert.equal('extra' in out.plans[0], false);
  assert.equal('hack' in out.payments[0], false);
});

test('payment kind is join or plan only; payments for unknown members are dropped', () => {
  const d = good(); d.payments[0].kind = 'refund';
  assert.throws(() => sanitizeBackup(d, defaults), /Invalid payment kind/);
  const e = good(); e.payments.push({ id: 'p3', memberId: 'gone', kind: 'plan', planId: 'monthly', amount: 1, date: '2026-01-01', mode: 'Cash', coverStart: '2026-01-01', coverEnd: '2026-01-30', prevPaidUntil: null });
  assert.equal(sanitizeBackup(e, defaults).payments.length, 2);
});

test('missing plans fall back to the seed plans', () => {
  const d = good(); delete d.plans;
  assert.deepEqual(sanitizeBackup(d, defaults).plans, SEED_PLANS);
});

test('rejects files that are not Kratos backups or are far too large', () => {
  assert.throws(() => sanitizeBackup(null, defaults));
  assert.throws(() => sanitizeBackup({ students: [], batches: [] }, defaults), /Not a Kratos Gym backup/);
  const d = good(); d.members = Array.from({ length: 5001 }, (_, i) => ({ ...good().members[0], id: 'm' + i }));
  assert.throws(() => sanitizeBackup(d, defaults), /Too many/);
  const e = good(); e.plans = Array.from({ length: 21 }, (_, i) => ({ ...good().plans[0], id: 'x' + i }));
  assert.throws(() => sanitizeBackup(e, defaults), /Too many/);
});

test('restore ignores joinKey', () => {
  const out = sanitizeBackup({ ...good(), joinKey: 'X'.repeat(24) }, defaults);
  assert.equal('joinKey' in out, false);
});

const enq = { id: 'e1', name: 'Asha', phone: '98765 43210', planId: 'half', received: '2026-12-12', lastMessaged: null, notes: '' };

test('enquiries and the marketing message restore', () => {
  const out = sanitizeBackup({ ...good(), enquiries: [enq, { ...enq, id: 'e2', lastMessaged: '2026-12-13' }], marketingTemplate: 'Come in {name}' }, defaults);
  assert.deepEqual(out.enquiries, [enq, { ...enq, id: 'e2', lastMessaged: '2026-12-13' }]);
  assert.equal(out.marketingTemplate, 'Come in {name}');
});

test('enquiry fields are clamped, bad dates and ids rejected', () => {
  const out = sanitizeBackup({ ...good(), enquiries: [{ ...enq, name: 'x'.repeat(200), phone: '9'.repeat(30), planId: '<b>', notes: 'n'.repeat(900), extra: 1 }] }, defaults);
  assert.deepEqual(out.enquiries[0], { ...enq, name: 'x'.repeat(100), phone: '9'.repeat(20), planId: '', notes: 'n'.repeat(500) });
  assert.throws(() => sanitizeBackup({ ...good(), enquiries: [{ ...enq, received: '2026-02-30' }] }, defaults), /Invalid enquiry date/);
  assert.throws(() => sanitizeBackup({ ...good(), enquiries: [{ ...enq, id: 'a"b' }] }, defaults), /Invalid enquiry id/);
  assert.throws(() => sanitizeBackup({ ...good(), enquiries: Array.from({ length: 5001 }, (_, i) => ({ ...enq, id: 'e' + i })) }, defaults), /Too many/);
});

test('an old backup without enquiries restores with an empty list and the default message', () => {
  const out = sanitizeBackup(good(), defaults);
  assert.deepEqual(out.enquiries, []);
  assert.equal(out.marketingTemplate, 'mk');
});

test('absent members: message and the two day counts are kept, bad ones fall back', () => {
  const out = sanitizeBackup({ ...good(), absentTemplate: 'Miss you {name}', absence: { absent: 7, gone: 25, x: 1 } }, defaults);
  assert.equal(out.absentTemplate, 'Miss you {name}');
  assert.deepEqual(out.absence, { absent: 7, gone: 25 });
  const bad = sanitizeBackup({ ...good(), absentTemplate: 5, absence: 'no' }, defaults);
  assert.equal(bad.absentTemplate, 'ab');
  assert.deepEqual(bad.absence, { absent: 5, gone: 20 });
});
