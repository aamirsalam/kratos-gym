import { test } from 'node:test';
import assert from 'node:assert/strict';
import { goalOf, periodOf, prevPeriod, nextStats, progress, progressText, streakText, MILESTONES, openDays, medalTier, cleanHolidays } from '../public/goals.js';

const week3 = { on: true, per: 'week', n: 3 };

test('goalOf keeps only a valid goal that is turned on', () => {
  assert.deepEqual(goalOf(week3), { ...week3, miles: MILESTONES, grace: false, confetti: true, holidays: [] });
  assert.equal(goalOf({ ...week3, on: false }), null);
  assert.equal(goalOf({ on: true, per: 'year', n: 3 }), null);
  assert.equal(goalOf({ on: true, per: 'week', n: 0 }), null);
  assert.equal(goalOf({ on: true, per: 'month', n: '12' }).n, 12);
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

test('Sundays are off: a goal is at most 6 a week, 12 a fortnight, 24 a month', () => {
  assert.equal(goalOf({ on: true, per: 'week', n: 7 }).n, 6, 'an old goal of 7 a week becomes 6');
  assert.equal(goalOf({ on: true, per: 'fortnight', n: 14 }).n, 12);
  assert.equal(goalOf({ on: true, per: 'month', n: 28 }).n, 24);
  assert.equal(openDays('2026-12-14', 'week', []), 6);
  assert.equal(openDays('2026-12', 'month', []), 27, 'December 2026 has 31 days and 4 Sundays');
  assert.equal(openDays('2026-12-14', 'week', ['2026-12-14', '2026-12-15', '2026-12-20']), 4, 'a holiday on a Sunday changes nothing');
});

test('holidays lower that period\'s goal to the open days, and reaching it keeps the streak', () => {
  const g = { on: true, per: 'week', n: 5, holidays: ['2026-12-14', '2026-12-15'] };
  let s = null;
  const visit = d => { const r = nextStats(s, d, 1, g); s = r.stats; return r; };
  ['2026-12-07', '2026-12-08', '2026-12-09', '2026-12-10'].forEach(visit);
  assert.equal(visit('2026-12-11').won, true);
  assert.equal(progress(s, '2026-12-16', g).n, 4, 'the week with two holidays asks for 4');
  ['2026-12-16', '2026-12-17', '2026-12-18'].forEach(visit);
  const r = visit('2026-12-19');
  assert.equal(r.won, true);
  assert.equal(r.stats.s, 2);
  assert.equal(progress(s, '2026-12-19', g).done, true);
});

test('a week the gym is closed all week does not break a streak', () => {
  const closed = ['2026-12-14', '2026-12-15', '2026-12-16', '2026-12-17', '2026-12-18', '2026-12-19'];
  const g = { on: true, per: 'week', n: 2, holidays: closed };
  let s = null;
  const visit = d => { const r = nextStats(s, d, 1, g); s = r.stats; return r; };
  ['2026-12-07', '2026-12-08'].forEach(visit);
  assert.equal(progress(s, '2026-12-22', g).streak, 1, 'alive across the closed week');
  visit('2026-12-21');
  assert.equal(visit('2026-12-22').stats.s, 2);
});

test('streak grace: one missed period is forgiven, two in a row are not', () => {
  const g = { on: true, per: 'week', n: 2, grace: true };
  let s = null;
  const visit = d => { const r = nextStats(s, d, 1, g); s = r.stats; return r; };
  ['2026-12-07', '2026-12-08'].forEach(visit);
  assert.equal(progress(s, '2026-12-22', g).streak, 1, 'missed the week of the 14th, still alive');
  assert.equal(progress(s, '2026-12-22', { ...g, grace: false }).streak, 0);
  visit('2026-12-21');
  assert.equal(visit('2026-12-22').stats.s, 2);
  assert.equal(progress(s, '2027-01-11', g).streak, 0, 'two missed weeks end it');
});

test('only the milestones the gym picked are celebrated', () => {
  const g = { ...week3, miles: [25, 100] };
  const at = t => nextStats({ no: 1, t: t - 1, d: '2026-12-01', per: 'week', p: '2026-11-30', c: 1, g: null, s: 0 }, '2026-12-02', 1, g).milestone;
  assert.equal(at(10), null);
  assert.equal(at(25), 25);
  assert.deepEqual(goalOf({ ...week3, miles: [100, 7, 25, 25] }).miles, [25, 100], 'unknown and repeated values dropped');
  assert.deepEqual(goalOf({ ...week3, miles: [] }).miles, [], 'none at all is allowed');
});

test('medal colours: bronze for 10 and 25, silver for 50 and 100, gold from 150 and for a goal', () => {
  assert.deepEqual([10, 25, 50, 100, 150, 1000, null].map(medalTier), ['bronze', 'bronze', 'silver', 'silver', 'gold', 'gold', 'gold']);
});

test('holiday lists are cleaned: real dates only, sorted, no repeats, old ones dropped, at most 60', () => {
  assert.deepEqual(cleanHolidays(['2026-12-25', 'x', '2026-12-25', '2026-02-30', '2026-01-01', '2026-12-20'], '2026-12-21'), ['2026-12-20', '2026-12-25']);
  const many = Array.from({ length: 90 }, (_, i) => new Date(Date.UTC(2027, 0, 1 + i)).toISOString().slice(0, 10));
  assert.equal(cleanHolidays(many, '2026-12-21').length, 60);
});
