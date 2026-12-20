import { test } from 'node:test';
import assert from 'node:assert/strict';
import { goalOf, periodOf, prevPeriod, nextStats, progress, progressText, streakText, MILESTONES } from '../public/goals.js';

const week3 = { on: true, per: 'week', n: 3 };

test('goalOf keeps only a valid goal that is turned on', () => {
  assert.deepEqual(goalOf(week3), week3);
  assert.equal(goalOf({ ...week3, on: false }), null);
  assert.equal(goalOf({ on: true, per: 'year', n: 3 }), null);
  assert.equal(goalOf({ on: true, per: 'week', n: 8 }), null);
  assert.equal(goalOf({ on: true, per: 'week', n: 0 }), null);
  assert.deepEqual(goalOf({ on: true, per: 'month', n: '12' }), { on: true, per: 'month', n: 12 });
  assert.equal(goalOf(null), null);
});

test('periods: weeks start on Monday, fortnights are fixed 14-day blocks, months are calendar months', () => {
  assert.equal(periodOf('2026-12-20', 'week'), '2026-12-14'); // a Sunday
  assert.equal(periodOf('2026-12-21', 'week'), '2026-12-21'); // a Monday
  assert.equal(periodOf('2026-12-20', 'month'), '2026-12');
  const f = periodOf('2026-12-20', 'fortnight');
  assert.equal(periodOf('2026-12-14', 'fortnight') === f || periodOf('2026-12-27', 'fortnight') === f, true);
  assert.equal(new Date(f + 'T00:00:00Z').getUTCDay(), 1, 'fortnights start on a Monday');
  assert.equal(prevPeriod('2026-12-14', 'week'), '2026-12-07');
  assert.equal(prevPeriod('2027-01', 'month'), '2026-12');
  assert.equal(prevPeriod('2026-12', 'month'), '2026-11');
  assert.equal(prevPeriod(f, 'fortnight'), periodOf(new Date(Date.parse(f) - 86400000).toISOString().slice(0, 10), 'fortnight'));
});

test('nextStats counts one visit a day and reaches the goal once', () => {
  let r = nextStats(null, '2026-12-14', 7, week3);
  assert.deepEqual(r.stats, { no: 7, t: 1, d: '2026-12-14', per: 'week', p: '2026-12-14', c: 1, g: null, s: 0 });
  assert.equal(r.won, false);
  assert.equal(nextStats(r.stats, '2026-12-14', 7, week3), null, 'same day twice');
  r = nextStats(r.stats, '2026-12-15', 7, week3);
  r = nextStats(r.stats, '2026-12-17', 7, week3);
  assert.equal(r.won, true);
  assert.equal(r.stats.s, 1);
  r = nextStats(r.stats, '2026-12-18', 7, week3);
  assert.equal(r.won, false, 'a fourth visit does not win again');
  assert.equal(r.stats.c, 4);
});

test('the streak grows week on week and starts over after a missed week', () => {
  let s = null;
  const visit = d => { const r = nextStats(s, d, 1, week3); s = r.stats; return r; };
  ['2026-12-07', '2026-12-08', '2026-12-09'].forEach(visit);
  ['2026-12-14', '2026-12-15'].forEach(visit);
  assert.equal(visit('2026-12-16').stats.s, 2);
  assert.equal(progress(s, '2026-12-20', week3).streak, 2);
  assert.equal(progress(s, '2026-12-23', week3).streak, 2, 'still alive while this week is under way');
  assert.equal(progress(s, '2026-12-28', week3).streak, 0, 'a missed week ends it');
  ['2026-12-28', '2026-12-29'].forEach(visit);
  assert.equal(visit('2026-12-30').stats.s, 1);
});

test('changing the period starts the count again but keeps the total', () => {
  const a = nextStats(null, '2026-12-14', 1, week3).stats;
  const b = nextStats(a, '2026-12-15', 1, { on: true, per: 'month', n: 12 }).stats;
  assert.equal(b.t, 2);
  assert.equal(b.c, 1);
  assert.equal(b.s, 0);
});

test('milestones fire on the visit that reaches them', () => {
  assert.ok(MILESTONES.includes(10) && MILESTONES.includes(100));
  const r = nextStats({ no: 1, t: 9, d: '2026-12-01', per: 'week', p: '2026-11-30', c: 1, g: null, s: 0 }, '2026-12-02', 1, week3);
  assert.equal(r.milestone, 10);
  assert.equal(nextStats(r.stats, '2026-12-03', 1, week3).milestone, null);
});

test('goals off means nothing is written or shown', () => {
  assert.equal(nextStats(null, '2026-12-14', 1, { on: false, per: 'week', n: 3 }), null);
  assert.equal(progress(null, '2026-12-14', null), null);
});

test('progress text reads naturally', () => {
  assert.equal(progressText(progress(null, '2026-12-14', week3)), 'This week: 0 of 3 visits');
  assert.equal(progressText({ label: 'This month', c: 12, n: 12, done: true }), 'This month: goal done, 12 visits');
  assert.equal(streakText(1, 'week'), '');
  assert.equal(streakText(3, 'week'), '3 weeks in a row');
  assert.equal(streakText(2, 'fortnight'), '2 fortnights in a row');
});
