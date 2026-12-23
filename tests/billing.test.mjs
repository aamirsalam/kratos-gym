// Run: node --test tests/*.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { addDays, daysBetween, isRealDate, coverFor, paymentRecords, statusOf, undoPayment, canUndo, SEED_PLANS, chainCover, monthsOf, planDays, termLabel, nextDue, STATUS_FILTERS, filterByStatus, statusCounts, waNumber, fmtPhone, randomKey, publicPlans, marketingQueue } from '../public/billing.js';

const MONTHLY = SEED_PLANS.find(p => p.id === 'monthly');
const QUARTERLY = SEED_PLANS.find(p => p.id === 'quarterly');
let n = 0; const newId = () => 'p' + (++n);
const pay = (member, plan, payments, date, extra = {}) =>
  paymentRecords({ member, plan, payments, date, amount: plan.price, joinFee: plan.joinFee, mode: 'UPI', newId, ...extra });

test('seed plans match the spec', () => {
  assert.deepEqual(MONTHLY, { id: 'monthly', name: 'Monthly', price: 1000, days: 30, joinFee: 1000 });
  assert.deepEqual(QUARTERLY, { id: 'quarterly', name: 'Quarterly', price: 3000, days: 90, joinFee: 0 });
});

test('addDays crosses month, year and leap day without timezone drift', () => {
  assert.equal(addDays('2026-01-31', 1), '2026-02-01');
  assert.equal(addDays('2026-12-31', 1), '2027-01-01');
  assert.equal(addDays('2028-02-28', 1), '2028-02-29');
  assert.equal(addDays('2026-03-01', -1), '2026-02-28');
  assert.equal(addDays('2026-03-28', 7), '2026-04-04');   // across a DST change in many zones
  assert.equal(daysBetween('2026-01-30', '2026-02-10'), 11);
  assert.equal(daysBetween('2026-02-10', '2026-01-30'), -11);
});

test('isRealDate accepts real calendar dates only', () => {
  assert.equal(isRealDate('2026-01-30'), true);
  assert.equal(isRealDate('2028-02-29'), true);
  for (const bad of ['2026-02-30', '2026-13-01', '2026-1-1', '2026-01-30T00:00', '', null, 20260130]) assert.equal(isRealDate(bad), false, String(bad));
});

test('monthsOf: 30-day steps and full years are months, anything else stays days', () => {
  assert.deepEqual([30, 60, 90, 180, 330, 360, 365, 730].map(monthsOf), [1, 2, 3, 6, 11, 12, 12, 24]);
  assert.deepEqual([1, 7, 15, 45, 100].map(monthsOf), [0, 0, 0, 0, 0]);
  assert.deepEqual([30, 90, 365, 15, 1].map(termLabel), ['1 month', '3 months', '12 months', '15 days', '1 day']);
});

test('planDays stores 1 to 60 months so that monthsOf reads the same number back', () => {
  assert.deepEqual([1, 3, 6, 12, 24].map(planDays), [30, 90, 180, 365, 730]);
  for (let n = 1; n <= 60; n++) assert.equal(monthsOf(planDays(n)), n);
  assert.equal(monthsOf(10), 0);   // a 10-day plan stays in days
});

test('nextDue keeps the day of the month, and a 31st comes back after a short month', () => {
  assert.equal(nextDue('2026-01-28', 1), '2026-02-28');
  assert.equal(nextDue('2026-12-28', 1), '2027-01-28');
  assert.equal(nextDue('2026-01-31', 1), '2026-02-28');
  assert.equal(nextDue('2028-01-31', 1), '2028-02-29');
  assert.equal(nextDue('2026-02-28', 1, 31), '2026-03-31');
  assert.equal(nextDue('2026-02-28', 1, 30), '2026-03-30');
  assert.equal(nextDue('2026-03-15', 1, 31), '2026-04-15');  // not a month end: the anchor is not used
});

test('joined and paid on the 28th -> due on the next 28th', () => {
  assert.deepEqual(coverFor(null, '2026-01-28', 30, '2026-01-28'), { coverStart: '2026-01-28', coverEnd: '2026-02-28' });
});

test('first payment a few days after joining still counts from the joining date', () => {
  assert.deepEqual(coverFor(null, '2026-02-05', 30, '2026-01-28'), { coverStart: '2026-01-28', coverEnd: '2026-02-28' });
  assert.deepEqual(coverFor(null, '2026-01-25', 30, '2026-01-28'), { coverStart: '2026-01-28', coverEnd: '2026-02-28' });
  // joined long ago, first payment in the app: from the payment date
  assert.deepEqual(coverFor(null, '2026-06-05', 30, '2024-01-28'), { coverStart: '2026-06-05', coverEnd: '2026-07-05' });
});

test('early renewal continues on the same date', () => {
  assert.deepEqual(coverFor('2026-02-28', '2026-02-20', 30, '2026-01-28'), { coverStart: '2026-03-01', coverEnd: '2026-03-28' });
});

test('a 31st joiner goes 28 Feb, 31 Mar, 30 Apr, 31 May', () => {
  let until = null; const got = [];
  for (const d of ['2026-01-31', '2026-02-28', '2026-03-31', '2026-04-30']) got.push(until = coverFor(until, d, 30, '2026-01-31').coverEnd);
  assert.deepEqual(got, ['2026-02-28', '2026-03-31', '2026-04-30', '2026-05-31']);
});

test('late by less than a month keeps the date; a full month or more restarts it', () => {
  assert.deepEqual(coverFor('2026-03-28', '2026-04-05', 30), { coverStart: '2026-03-29', coverEnd: '2026-04-28' });
  assert.equal(coverFor('2026-03-28', '2026-04-27', 30).coverEnd, '2026-04-28');
  assert.deepEqual(coverFor('2026-03-28', '2026-04-28', 30), { coverStart: '2026-04-28', coverEnd: '2026-05-28' });
  assert.equal(coverFor('2026-03-28', '2026-06-10', 90).coverEnd, '2026-09-10');
});

test('back-dated payment never shortens cover', () => {
  assert.equal(coverFor('2026-03-01', '2026-01-05', 30).coverEnd, '2026-04-01');
});

test('a plan in days still counts days and restarts when late', () => {
  assert.deepEqual(coverFor(null, '2026-01-01', 15), { coverStart: '2026-01-01', coverEnd: '2026-01-15' });
  assert.deepEqual(coverFor('2026-01-15', '2026-01-20', 15), { coverStart: '2026-01-20', coverEnd: '2026-02-03' });
});

test('Quarterly -> 3 months and no joining fee record', () => {
  const recs = pay({ id: 'm1', paidUntil: null }, QUARTERLY, [], '2026-01-01');
  assert.equal(recs.length, 1);
  assert.deepEqual(recs[0], { id: recs[0].id, memberId: 'm1', kind: 'plan', planId: 'quarterly', amount: 3000, date: '2026-01-01', mode: 'UPI', coverStart: '2026-01-01', coverEnd: '2026-04-01', prevPaidUntil: null });
});

test('Monthly first payment -> two records (1000 + 1000), second payment -> one', () => {
  const m = { id: 'm1', paidUntil: null };
  const first = pay(m, MONTHLY, [], '2026-01-01');
  assert.deepEqual(first.map(r => [r.kind, r.amount]), [['join', 1000], ['plan', 1000]]);
  assert.equal('coverEnd' in first[0], false);
  assert.equal(first[1].coverEnd, '2026-02-01');
  const second = pay({ ...m, paidUntil: '2026-02-01' }, MONTHLY, first, '2026-01-25');
  assert.deepEqual(second.map(r => [r.kind, r.amount, r.coverEnd, r.prevPaidUntil]), [['plan', 1000, '2026-03-01', '2026-02-01']]);
});

test('joining fee set to 0 in the dialog adds no join record; edited amounts are kept', () => {
  const recs = pay({ id: 'm1', paidUntil: null }, MONTHLY, [], '2026-01-01', { joinFee: 0, amount: 900 });
  assert.deepEqual(recs.map(r => [r.kind, r.amount]), [['plan', 900]]);
});

test('member with a typed-in paidUntil but no payments still pays the joining fee once', () => {
  const recs = pay({ id: 'm1', paidUntil: '2026-01-10' }, MONTHLY, [], '2026-01-05');
  assert.deepEqual(recs.map(r => r.kind), ['join', 'plan']);
  assert.equal(recs[1].coverStart, '2026-01-11');
});

test('status buckets at the 3-day boundary, today and yesterday', () => {
  const today = '2026-01-30';
  assert.equal(statusOf(null, today), 'new');
  assert.equal(statusOf('2026-02-03', today), 'active');   // 4 days left
  assert.equal(statusOf('2026-02-02', today), 'soon');     // 3 days left
  assert.equal(statusOf('2026-01-31', today), 'soon');     // 1 day left
  assert.equal(statusOf('2026-01-30', today), 'today');
  assert.equal(statusOf('2026-01-29', today), 'expired');  // yesterday
});

test('undo of the latest payment restores the previous paidUntil and drops its joining fee', () => {
  const m = { id: 'm1', paidUntil: null };
  const first = pay(m, MONTHLY, [], '2026-01-01');
  const second = pay({ ...m, paidUntil: '2026-02-01' }, MONTHLY, first, '2026-01-25');
  const other = pay({ id: 'm2', paidUntil: null }, QUARTERLY, [], '2026-01-01');
  const all = [...first, ...second, ...other];
  assert.equal(canUndo(all, first[1].id), false, 'older plan payment cannot be undone');
  assert.equal(canUndo(all, second[0].id), true);
  let r = undoPayment(all, second[0].id);
  assert.equal(r.paidUntil, '2026-02-01');
  assert.deepEqual(r.payments.map(p => p.id), [...first, ...other].map(p => p.id));
  r = undoPayment(r.payments, first[1].id);
  assert.equal(r.paidUntil, null);
  assert.deepEqual(r.payments.map(p => p.id), other.map(p => p.id), 'same-day joining fee removed with it');
});

test('undo keeps a typed-in paidUntil that came before the first payment', () => {
  const recs = pay({ id: 'm1', paidUntil: '2026-01-10' }, QUARTERLY, [], '2026-01-05');
  assert.equal(undoPayment(recs, recs[0].id).paidUntil, '2026-01-10');
});

test('undo of a joining fee alone leaves paidUntil unchanged', () => {
  const recs = pay({ id: 'm1', paidUntil: null }, MONTHLY, [], '2026-01-01');
  const r = undoPayment(recs, recs[0].id);
  assert.equal(r.paidUntil, undefined);
  assert.deepEqual(r.payments.map(p => p.kind), ['plan']);
});

test('undo of a second same-day payment keeps the first payment\'s joining fee', () => {
  const m = { id: 'm9', paidUntil: null };
  const a = pay(m, MONTHLY, [], '2026-12-01');           // join + plan
  m.paidUntil = a[1].coverEnd;
  const b = pay(m, MONTHLY, a, '2026-12-01');            // second month, same day, no join
  const all = [...a, ...b];
  const r = undoPayment(all, b[0].id);
  assert.deepEqual(r.payments.map(p => p.kind), ['join', 'plan']);
  assert.equal(r.paidUntil, a[1].coverEnd);
});

test('chainCover re-chains two payments that two offline devices started from the same paidUntil', () => {
  const m = { id: 'm10', paidUntil: '2026-12-12' };
  const a = pay(m, MONTHLY, [{ memberId: 'm10', kind: 'plan' }], '2026-12-10')[0];
  const b = pay(m, MONTHLY, [{ memberId: 'm10', kind: 'plan' }], '2026-12-10')[0];
  assert.equal(a.coverStart, b.coverStart);              // the conflict
  const r = chainCover([a, b], 'm10', () => 30);
  assert.equal(r.paidUntil, '2027-02-12');               // two months on, same date
  assert.equal(r.changed.length, 1);
  assert.deepEqual(r.changed[0], { id: b.id, coverStart: '2027-01-13', coverEnd: '2027-02-12', prevPaidUntil: '2027-01-12' });
});

test('chainCover leaves normal early and late renewals alone', () => {
  const m = { id: 'm11', paidUntil: null };
  const a = pay(m, MONTHLY, [], '2026-10-01');
  m.paidUntil = a[1].coverEnd;
  const b = pay(m, QUARTERLY, a, '2026-12-20');          // late renewal, restarts on the payment date
  const r = chainCover([...a, ...b], 'm11');
  assert.deepEqual(r.changed, []);
  assert.equal(r.paidUntil, b[0].coverEnd);
  assert.equal(chainCover([], 'm11').paidUntil, undefined);
});

test('filters and sorts by status', () => {
  const T = '2026-06-10';
  const ms = [
    { id: 'e1', name: 'Zed', paidUntil: '2026-06-01' },      // expired 9 days ago
    { id: 'e2', name: 'Amy', paidUntil: '2026-06-08' },      // expired 2 days ago: newest first
    { id: 't', name: 'Tom', paidUntil: '2026-06-10' },
    { id: 's2', name: 'Sam', paidUntil: '2026-06-13' },
    { id: 's1', name: 'Ola', paidUntil: '2026-06-11' },
    { id: 'a', name: 'Ann', paidUntil: '2026-07-30' },
    { id: 'n', name: 'Ned', paidUntil: null },
  ];
  const ids = k => filterByStatus(ms, k, T).map(m => m.id);
  assert.deepEqual(STATUS_FILTERS, ['all', 'expired', 'today', 'soon', 'active', 'new']);
  assert.deepEqual(ids('expired'), ['e2', 'e1']);
  assert.deepEqual(ids('today'), ['t']);
  assert.deepEqual(ids('soon'), ['s1', 's2']);
  assert.deepEqual(ids('active'), ['a']);
  assert.deepEqual(ids('new'), ['n']);
  assert.deepEqual(ids('all'), ['e2', 'a', 'n', 's1', 's2', 't', 'e1']);   // by name
  assert.deepEqual(statusCounts(ms, T), { all: 7, expired: 2, today: 1, soon: 2, active: 1, new: 1 });
});

test('phone helpers', () => {
  assert.equal(waNumber('98765 43210'), '919876543210');
  assert.equal(waNumber('+91 98765-43210'), '919876543210');
  assert.equal(waNumber('12'), '');
  assert.equal(fmtPhone('9876543210'), '98765 43210');
  assert.equal(fmtPhone('+91 98765-43210'), '98765 43210');
  assert.equal(fmtPhone(' +1 415 555 0100 '), '+1 415 555 0100');
});

test('randomKey gives letters and digits of the asked length', () => {
  const k = randomKey(24);
  assert.match(k, /^[A-Za-z0-9]{24}$/);
  assert.notEqual(k, randomKey(24));
});

test('seed plans: monthly, quarterly, 6 months, 12 months', () => {
  assert.deepEqual(SEED_PLANS.map(p => [p.id, p.name, p.price, p.days, p.joinFee]), [
    ['monthly', 'Monthly', 1000, 30, 1000], ['quarterly', 'Quarterly', 3000, 90, 0],
    ['half', '6 months', 5000, 180, 0], ['year', '12 months', 9000, 365, 0]]);
});

test('public plan list keeps only id, name, price and days', () => {
  const out = publicPlans([...SEED_PLANS, { id: 'x', name: 'X', price: 1, days: 2, joinFee: 3, secret: 'no' }]);
  assert.equal(out.length, 5);
  assert.ok(out.every(p => Object.keys(p).sort().join() === 'days,id,name,price'));
  assert.deepEqual(out[2], { id: 'half', name: '6 months', price: 5000, days: 180 });
});

test('marketing queue keeps list order, drops unknown ids and people without a valid phone', () => {
  const list = [{ id: 'a', phone: '98765 43210' }, { id: 'b', phone: '' }, { id: 'c', phone: '12' }, { id: 'd', phone: '+91 98765 00000' }];
  assert.deepEqual(marketingQueue(list, ['d', 'x', 'b', 'a', 'c']), ['a', 'd']);
  assert.deepEqual(marketingQueue(list, []), []);
});

test('monthly plan: the joining fee is charged on the first month only', () => {
  const m = { id: 'mj', paidUntil: null }, all = [];
  for (const d of ['2026-01-01', '2026-01-31', '2026-03-02']) {
    const recs = pay(m, MONTHLY, all, d);
    all.push(...recs); m.paidUntil = recs[recs.length - 1].coverEnd;
  }
  assert.deepEqual(all.map(p => p.kind), ['join', 'plan', 'plan', 'plan']);
  assert.equal(all.reduce((t, p) => t + p.amount, 0), 1000 + 3 * 1000);
});
