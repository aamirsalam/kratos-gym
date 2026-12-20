// Visit goals: the owner sets "n visits a week / fortnight / month" in Settings. The check-in page keeps one
// small record per member in studios/<id>/stats/<greetId> (see public/visits.js), so showing progress costs
// one read and one write per check-in, and nothing at all while goals are off.
//   t   total visits counted since goals were turned on
//   d   last day counted, YYYY-MM-DD (a second scan the same day counts once)
//   per period the record is counting in ('week' | 'fortnight' | 'month')
//   p   the current period's id, c visits in it
//   g   the last period whose goal was reached, s how many periods in a row reached it
export const PERIODS = { week: 7, fortnight: 14, month: 28 };
export const PERIOD_LABEL = { week: 'Every week', fortnight: 'Every 2 weeks', month: 'Every month' };
const THIS = { week: 'This week', fortnight: 'These 2 weeks', month: 'This month' };
const UNIT = { week: ['week', 'weeks'], fortnight: ['fortnight', 'fortnights'], month: ['month', 'months'] };
export const MILESTONES = [10, 25, 50, 100, 150, 200, 300, 400, 500, 750, 1000];
export const MAX_COUNT = 31, MAX_TOTAL = 100000, MAX_STREAK = 5000;

const ms = day => Date.UTC(+day.slice(0, 4), +day.slice(5, 7) - 1, +day.slice(8, 10));
const iso = t => new Date(t).toISOString().slice(0, 10);
const DAY = 86400000, EPOCH = ms('2024-01-01'); // a Monday: fortnights are counted from it
const isDay = d => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d);

// A goal as the owner set it, or null when goals are off or the setting is broken.
export function goalOf(g) {
  if (!g || g.on !== true || !PERIODS[g.per]) return null;
  const n = Math.round(Number(g.n));
  return n >= 1 && n <= PERIODS[g.per] ? { on: true, per: g.per, n } : null;
}

export function periodOf(day, per) {
  if (per === 'month') return day.slice(0, 7);
  const t = ms(day);
  if (per === 'week') return iso(t - ((new Date(t).getUTCDay() + 6) % 7) * DAY);
  return iso(EPOCH + Math.floor((t - EPOCH) / (14 * DAY)) * 14 * DAY);
}
export function prevPeriod(p, per) {
  if (per === 'month') { const y = +p.slice(0, 4), m = +p.slice(5, 7); return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`; }
  return iso(ms(p) - (per === 'week' ? 7 : 14) * DAY);
}

// The record after a visit on `day`. null when that day was already counted (or the goal is off).
// won: the goal was reached with this visit. milestone: the total visit count that was just reached, if any.
export function nextStats(old, day, no, goal) {
  goal = goalOf(goal);
  if (!goal || !isDay(day)) return null;
  const o = old && typeof old === 'object' ? old : null;
  if (o && o.d === day) return null;
  const cur = periodOf(day, goal.per), same = o && o.per === goal.per;
  const t = Math.min(MAX_TOTAL, (o && o.t | 0) + 1);
  let c = same && o.p === cur ? Math.min(MAX_COUNT, (o.c | 0) + 1) : 1;
  let g = same ? o.g || null : null, s = same ? o.s | 0 : 0, won = false;
  if (c === goal.n) { s = Math.min(MAX_STREAK, g === prevPeriod(cur, goal.per) ? s + 1 : 1); g = cur; won = true; }
  return { stats: { no, t, d: day, per: goal.per, p: cur, c, g, s }, won, milestone: MILESTONES.includes(t) ? t : null };
}

// What the member sees today. A streak counts while this period or the one before reached the goal.
export function progress(stats, day, goal) {
  goal = goalOf(goal);
  if (!goal || !isDay(day)) return null;
  const cur = periodOf(day, goal.per), same = stats && stats.per === goal.per;
  const c = same && stats.p === cur ? stats.c | 0 : 0;
  const alive = same && (stats.g === cur || stats.g === prevPeriod(cur, goal.per));
  return { c, n: goal.n, done: c >= goal.n, streak: alive ? stats.s | 0 : 0, total: stats ? stats.t | 0 : 0, label: THIS[goal.per], per: goal.per };
}

export const plural = (n, [one, many]) => `${n} ${n === 1 ? one : many}`;
export const streakText = (n, per) => n >= 2 ? `${plural(n, UNIT[per])} in a row` : '';
export function progressText(p) {
  if (!p) return '';
  return p.done ? `${p.label}: goal done, ${plural(p.c, ['visit', 'visits'])}` : `${p.label}: ${p.c} of ${p.n} visits`;
}
export const milestoneText = t => `Visit number ${t}. That's dedication.`;
