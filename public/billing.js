// Rolling membership billing. Pure functions, no DOM, so Node tests can import them.
// Dates are 'YYYY-MM-DD' strings for the gym's local calendar day. No timezone maths: we only ever
// build local Date objects from y/m/d parts and read them back the same way.

export const SEED_PLANS = [
  { id: 'monthly', name: 'Monthly', price: 1000, days: 30, joinFee: 1000 },
  { id: 'quarterly', name: 'Quarterly', price: 3000, days: 90, joinFee: 0 },
  { id: 'half', name: '6 months', price: 5000, days: 180, joinFee: 0 },
  { id: 'year', name: '12 months', price: 9000, days: 365, joinFee: 0 },
];

// What the public join page may see about plans (no join fee, nothing else from settings).
export const publicPlans = plans => plans.map(({ id, name, price, days }) => ({ id, name, price, days }));

// Ticked enquiries that can get a WhatsApp message, in list order.
export const marketingQueue = (enquiries, ids) => { const want = new Set(ids); return enquiries.filter(e => want.has(e.id) && waNumber(e.phone)).map(e => e.id); };

const pad = n => String(n).padStart(2, '0');
const toDate = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
const fromDate = d => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());

// today's date on this device's calendar
export const todayStr = () => fromDate(new Date());
export const addDays = (s, n) => { const d = toDate(s); d.setDate(d.getDate() + n); return fromDate(d); };
// whole days from a to b (b later = positive); Math.round absorbs a DST hour
export const daysBetween = (a, b) => Math.round((toDate(b) - toDate(a)) / 864e5);
export const isRealDate = s => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && fromDate(toDate(s)) === s;

// Plans store days. 30-day steps and full years mean calendar months (30 = 1 month, 365 = 12), so the
// payment date stays the same every month. 0 = a plan counted in days, such as 15.
export const monthsOf = days => days % 365 === 0 ? days / 365 * 12 : days % 30 === 0 ? days / 30 : 0;
// The days stored for a plan of n months (1 to 60): the reverse of monthsOf.
export const planDays = n => n % 12 ? n * 30 : n / 12 * 365;
export const termLabel = days => { const m = monthsOf(days), n = m || days; return n + (m ? ' month' : ' day') + (n === 1 ? '' : 's'); };

// The same day n months later, or the last day of a shorter month. From a month's last day, `anchor`
// (the usual day, e.g. 31) brings the date back after a short month: 31 Jan, 28 Feb, 31 Mar.
export function nextDue(from, n, anchor = 0) {
  const [y, m, d] = from.split('-').map(Number), last = (yy, mm) => new Date(yy, mm, 0).getDate();
  const day = d === last(y, m) ? Math.max(d, anchor) : d;
  return fromDate(new Date(y, m - 1 + n, Math.min(day, last(y, m + n))));
}
const dayNo = s => s ? Number(s.slice(8)) : 0;

// Month plans: coverEnd is the next payment date. It stays the same when someone pays early or late, and
// restarts from the payment once they have been away a full month. A first payment counts from the joining
// date when that is less than a month back. Day plans: early renewals continue, late ones restart.
export function coverFor(paidUntil, payDate, days, joined) {
  const n = monthsOf(days), anchor = dayNo(joined);
  if (!n) {
    const next = paidUntil ? addDays(paidUntil, 1) : payDate, coverStart = next > payDate ? next : payDate;
    return { coverStart, coverEnd: addDays(coverStart, days - 1) };
  }
  if (paidUntil && payDate < nextDue(paidUntil, 1, anchor)) return { coverStart: addDays(paidUntil, 1), coverEnd: nextDue(paidUntil, n, anchor) };
  const coverStart = !paidUntil && joined && payDate < nextDue(joined, 1) ? joined : payDate;
  return { coverStart, coverEnd: nextDue(coverStart, n) };
}

// Records for one payment. A joining fee is charged only on the member's first plan payment, and only
// if the amount (prefilled from the plan, editable in the dialog) is above 0.
export function paymentRecords({ member, plan, payments, date, amount, joinFee, mode, newId }) {
  const first = !payments.some(p => p.memberId === member.id && p.kind === 'plan');
  const out = [];
  if (first && Number(joinFee) > 0) out.push({ id: newId(), memberId: member.id, kind: 'join', planId: plan.id, amount: Number(joinFee), date, mode });
  const prevPaidUntil = member.paidUntil || null;
  out.push({ id: newId(), memberId: member.id, kind: 'plan', planId: plan.id, amount: Number(amount), date, mode, ...coverFor(prevPaidUntil, date, plan.days, member.joined), prevPaidUntil });
  return out;
}

// new: never paid. today: last covered day is today. soon: 1-3 days left. expired: before today.
export function statusOf(paidUntil, today) {
  if (!paidUntil) return 'new';
  const left = daysBetween(today, paidUntil);
  return left < 0 ? 'expired' : left === 0 ? 'today' : left <= 3 ? 'soon' : 'active';
}

const latestPlan = (payments, memberId) => payments.filter(p => p.memberId === memberId && p.kind === 'plan')
  .reduce((a, p) => !a || p.coverEnd > a.coverEnd ? p : a, null);

// Only the latest plan payment (or any joining fee) can be undone, so paidUntil can be restored exactly.
export function canUndo(payments, id) {
  const p = payments.find(x => x.id === id);
  return !!p && (p.kind === 'join' || latestPlan(payments, p.memberId) === p);
}

// Returns the remaining payments and, for a plan payment, the paidUntil to put back on the member
// (undefined = leave paidUntil alone). Undoing a plan payment also drops a same-day joining fee.
export function undoPayment(payments, id) {
  if (!canUndo(payments, id)) throw new Error('Only the latest payment can be undone');
  const p = payments.find(x => x.id === id);
  if (p.kind === 'join') return { payments: payments.filter(x => x !== p), paidUntil: undefined };
  // the joining fee belongs to the first plan payment, so it goes only when no other plan payment is left
  const lastPlan = !payments.some(x => x !== p && x.memberId === p.memberId && x.kind === 'plan');
  return {
    payments: payments.filter(x => x !== p && !(lastPlan && x.kind === 'join' && x.memberId === p.memberId && x.date === p.date)),
    paidUntil: p.prevPaidUntil ?? null,
  };
}

// Two devices that take a payment offline both start from the same paidUntil, so their cover periods
// overlap. Normal renewals never overlap (they start the day after, or later).
// Walk the member's plan payments in order and move any overlapping one to start after the one before.
// Returns the payments that need new dates and the paidUntil the member should have
// (undefined when the member has no plan payments). daysOf(planId) gives a plan's days, if it still exists.
export function chainCover(payments, memberId, daysOf = () => 0) {
  const plans = payments.filter(p => p.memberId === memberId && p.kind === 'plan')
    .sort((a, b) => a.coverStart.localeCompare(b.coverStart) || a.date.localeCompare(b.date) || String(a.id).localeCompare(String(b.id)));
  const changed = [];
  let end;
  for (const p of plans) {
    if (end && p.coverStart <= end) {
      const coverStart = addDays(end, 1), n = monthsOf(daysOf(p.planId) || 1);
      const fix = { id: p.id, coverStart, prevPaidUntil: end,
        coverEnd: n ? nextDue(end, n, dayNo(p.coverEnd)) : addDays(coverStart, daysBetween(p.coverStart, p.coverEnd)) };
      changed.push(fix);
      end = fix.coverEnd;
    } else if (!end || p.coverEnd > end) end = p.coverEnd;
  }
  return { changed, paidUntil: end };
}

// Members tab filter chips. 'pay' is everyone to collect from: expired (most recent first), ending today,
// ending in 1-3 days, then never paid. 'active' shows whoever runs out soonest first, 'all' sorts by name.
export const STATUS_FILTERS = ['all', 'pay', 'active'];
const PAY_ORDER = ['expired', 'today', 'soon', 'new'];
const byName = (a, b) => a.name.localeCompare(b.name);
export function filterByStatus(members, key, today) {
  if (key === 'all') return [...members].sort(byName);
  const rank = m => PAY_ORDER.indexOf(statusOf(m.paidUntil, today)), until = m => m.paidUntil || '';
  return members.filter(m => (rank(m) < 0) === (key === 'active')).sort((a, b) =>
    rank(a) - rank(b) || (rank(a) === 0 ? until(b).localeCompare(until(a)) : until(a).localeCompare(until(b))) || byName(a, b));
}
export function statusCounts(members, today) {
  const active = members.filter(m => statusOf(m.paidUntil, today) === 'active').length;
  return { all: members.length, pay: members.length - active, active };
}

// WhatsApp number: digits only, 10-digit Indian numbers get the 91 prefix. '' when too short to be real.
export const waNumber = p => { let n = String(p || '').replace(/\D/g, '').replace(/^0+/, ''); if (n.length === 10) n = '91' + n; return n.length >= 11 ? n : ''; };
// Indian mobiles shown as "98765 43210"; anything else kept as typed, tidied.
export const fmtPhone = p => { const n = waNumber(p); return /^91\d{10}$/.test(n) ? n.slice(2, 7) + ' ' + n.slice(7) : String(p || '').trim().replace(/\s+/g, ' '); };
export const randomKey = len => { const a = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789'; return [...crypto.getRandomValues(new Uint8Array(len))].map(b => a[b % 62]).join(''); };
