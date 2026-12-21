// Visit goals: the owner sets "n visits a week / fortnight / month" in Settings. The check-in page keeps one
// small record per member in studios/<id>/stats/<greetId> (see public/visits.js), so showing progress costs
// one read and one write per check-in, and nothing at all while goals are off.
//   t   total visits counted since goals were turned on
//   d   last day counted, YYYY-MM-DD (a second scan the same day counts once)
//   per period the record is counting in ('week' | 'fortnight' | 'month')
//   p   the current period's id, c visits in it
//   g   the last period whose goal was reached, s how many periods in a row reached it
// The most visits a goal can ask for in each period: the gym is closed on Sundays.
export const PERIODS = { week: 6, fortnight: 12, month: 24 };
export const PERIOD_LABEL = { week: 'Every week', fortnight: 'Every 2 weeks', month: 'Every month' };
const THIS = { week: 'This week', fortnight: 'These 2 weeks', month: 'This month' };
const UNIT = { week: ['week', 'weeks'], fortnight: ['fortnight', 'fortnights'], month: ['month', 'months'] };
export const MILESTONES = [10, 25, 50, 100, 150, 200, 300, 400, 500, 750, 1000];
export const MAX_COUNT = 31, MAX_TOTAL = 100000, MAX_STREAK = 5000;

const ms = day => Date.UTC(+day.slice(0, 4), +day.slice(5, 7) - 1, +day.slice(8, 10));
const iso = t => new Date(t).toISOString().slice(0, 10);
const DAY = 86400000, EPOCH = ms('2024-01-01'); // a Monday: fortnights are counted from it
const isDay = d => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d);

const realDay = d => isDay(d) && iso(ms(d)) === d;
const HOLIDAY_KEEP = 100, MAX_HOLIDAYS = 60;
// Closed days the owner set: real dates, sorted, no repeats, none older than 100 days, at most 60.
export function cleanHolidays(list, today) {
  const from = isDay(today) ? iso(ms(today) - HOLIDAY_KEEP * DAY) : '';
  return [...new Set((Array.isArray(list) ? list : []).filter(realDay))].filter(d => d >= from).sort().slice(0, MAX_HOLIDAYS);
}

// A goal as the owner set it, or null when goals are off or the setting is broken. A goal above the period's
// open days is lowered to it. miles: the visit totals that are celebrated; grace: a streak survives one missed
// period; confetti: thrown at a win; holidays: closed days, which lower that period's goal.
export function goalOf(g) {
  if (!g || g.on !== true || !PERIODS[g.per]) return null;
  const n = Math.min(PERIODS[g.per], Math.round(Number(g.n)));
  if (!(n >= 1)) return null;
  const miles = Array.isArray(g.miles) ? MILESTONES.filter(m => g.miles.includes(m)) : MILESTONES;
  const holidays = Array.isArray(g.holidays) ? [...new Set(g.holidays.filter(realDay))].sort().slice(0, MAX_HOLIDAYS) : [];
  return { on: true, per: g.per, n, miles, grace: g.grace === true, confetti: g.confetti !== false, holidays };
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

const periodDays = (p, per) => {
  if (per === 'month') { const y = +p.slice(0, 4), m = +p.slice(5, 7), n = new Date(Date.UTC(y, m, 0)).getUTCDate();
    return Array.from({ length: n }, (_, i) => `${p}-${String(i + 1).padStart(2, '0')}`); }
  return Array.from({ length: per === 'week' ? 7 : 14 }, (_, i) => iso(ms(p) + i * DAY));
};
// Days the gym is open in a period: not a Sunday, not a holiday.
export function openDays(p, per, holidays = []) {
  const off = new Set(holidays);
  return periodDays(p, per).filter(d => new Date(ms(d)).getUTCDay() !== 0 && !off.has(d)).length;
}
const goalIn = (p, goal) => Math.min(goal.n, openDays(p, goal.per, goal.holidays));
// The period before p that the gym was open in (a fully closed period is skipped), looking back a year at most.
const lastOpen = (p, goal) => {
  let q = prevPeriod(p, goal.per);
  for (let i = 0; i < 26 && goalIn(q, goal) === 0; i++) q = prevPeriod(q, goal.per);
  return q;
};
// The streak carries on into p when the goal was last reached in the period before it, or, with grace,
// in the one before that.
const carries = (g, p, goal) => {
  if (!g) return false;
  const a = lastOpen(p, goal);
  return g === a || (goal.grace && g === lastOpen(a, goal));
};

// medal colour for a celebration: bronze for 10 and 25 visits, silver for 50 and 100, gold after that and for a goal
export const medalTier = t => !t || t >= 150 ? 'gold' : t >= 50 ? 'silver' : 'bronze';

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
  if (g !== cur && c >= goalIn(cur, goal)) { s = Math.min(MAX_STREAK, carries(g, cur, goal) ? s + 1 : 1); g = cur; won = true; }
  return { stats: { no, t, d: day, per: goal.per, p: cur, c, g, s }, won, milestone: goal.miles.includes(t) ? t : null };
}

// What the member sees today. A streak counts while this period, or the last open one before it (two back
// with grace), reached the goal. n is this period's goal after holidays.
export function progress(stats, day, goal) {
  goal = goalOf(goal);
  if (!goal || !isDay(day)) return null;
  const cur = periodOf(day, goal.per), same = stats && stats.per === goal.per;
  const c = same && stats.p === cur ? stats.c | 0 : 0;
  const n = goalIn(cur, goal), alive = same && (stats.g === cur || carries(stats.g, cur, goal));
  return { c, n, done: c >= n, streak: alive ? stats.s | 0 : 0, total: stats ? stats.t | 0 : 0, label: THIS[goal.per], per: goal.per };
}

export const plural = (n, [one, many]) => `${n} ${n === 1 ? one : many}`;
export const streakText = (n, per) => n >= 2 ? `${plural(n, UNIT[per])} in a row` : '';
export function progressText(p) {
  if (!p) return '';
  return p.done ? `${p.label}: goal done, ${plural(p.c, ['visit', 'visits'])}` : `${p.label}: ${p.c} of ${p.n} visits`;
}
export const milestoneText = t => `Visit number ${t}. That's dedication.`;
